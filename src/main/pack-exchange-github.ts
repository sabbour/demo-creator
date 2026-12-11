import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  PACK_EXCHANGE_LIMITS,
  packExchangeFolderPath,
  packExchangeGitCommitSchema,
  packExchangeGitHubAccountSchema,
  packExchangeGitHubBranchSchema,
  packExchangeGitHubHostSchema,
  packExchangeGitHubOwnerSchema,
  packExchangeGitHubPublishExecuteRequestSchema,
  packExchangeGitHubPublishPrepareRequestSchema,
  packExchangeGitHubImportExecuteRequestSchema,
  packExchangeGitHubImportPrepareRequestSchema,
  packExchangeGitHubRepoSchema,
  type PackExchangeAccountsResult,
  type PackExchangeGitHubAccount,
  type PackExchangeGitHubImportExecuteRequest,
  type PackExchangeGitHubImportPlan,
  type PackExchangeGitHubImportPrepareRequest,
  type PackExchangeGitHubImportPrepareResult,
  type PackExchangeGitHubPublishExecuteRequest,
  type PackExchangeGitHubPublishExecuteResult,
  type PackExchangeGitHubPublishPlan,
  type PackExchangeGitHubPublishPrepareRequest,
  type PackExchangeGitHubPublishPrepareResult,
  type PackExchangeStep,
  type PackExchangeToolStatus,
} from "../shared/pack-exchange.js";
import type { PackImportResult } from "../shared/pack-workspace-ipc.js";
import { parsePackManifestYamlForFormat } from "../shared/pack-validation.js";
import { classifyPackManifestCompatibility } from "../shared/packs.js";
import { validateArchiveEntryPath } from "./archive-reader.js";
import { validatePackExchangeEnvelopeAndPayload } from "./pack-import.js";
import { scanPackFilesForSecrets, scrubSecretsFromText } from "./pack-exchange-secrets.js";
import type { PackLibraryStore } from "./pack-library-store.js";

const MAX_TOOL_OUTPUT_BYTES = 64 * 1024 * 1024;
export const BLOB_READ_BATCH_SIZE = 64;
export const BLOB_READ_BATCH_MAX_BYTES = 48 * 1024 * 1024;
const UPDATE_INDEX_BATCH_SIZE = 50;

export function batchBlobReads<T extends { oid: string; size: number }>(
  items: readonly T[],
  maxCount = BLOB_READ_BATCH_SIZE,
  maxBytes = BLOB_READ_BATCH_MAX_BYTES,
): T[][] {
  const batches: T[][] = [];
  let current: T[] = [];
  const seenOids = new Set<string>();
  let currentUniqueBytes = 0;

  for (const item of items) {
    const isNewOid = !seenOids.has(item.oid);
    const addedBytes = isNewOid ? item.size : 0;
    const wouldExceedCount = current.length >= maxCount;
    const wouldExceedBytes = current.length > 0 && isNewOid && currentUniqueBytes + addedBytes > maxBytes;
    if (wouldExceedCount || wouldExceedBytes) {
      batches.push(current);
      current = [];
      seenOids.clear();
      currentUniqueBytes = 0;
    }
    current.push(item);
    if (isNewOid) {
      seenOids.add(item.oid);
      currentUniqueBytes += item.size;
    }
  }
  if (current.length > 0) {
    batches.push(current);
  }
  return batches;
}

export interface CommandRunnerResult {
  stdout: Buffer;
  stderr: Buffer;
  exitCode: number;
}

export interface CommandRunnerOptions {
  cwd?: string | undefined;
  env?: NodeJS.ProcessEnv | undefined;
  input?: Buffer | string | undefined;
  signal?: AbortSignal | undefined;
}

export type ExchangeCommandRunner = (
  executable: string,
  args: readonly string[],
  options?: CommandRunnerOptions,
) => Promise<CommandRunnerResult>;

export interface GitHubApiResponse {
  status: number;
  json: unknown;
}

export interface GitHubApiClient {
  getRepository(input: {
    host: string;
    token: string;
    owner: string;
    repository: string;
    signal?: AbortSignal;
  }): Promise<
    | { exists: false }
    | {
        exists: true;
        private: boolean;
        defaultBranch: string;
        canPush: boolean;
      }
  >;
  createRepository(input: {
    host: string;
    token: string;
    owner: string;
    repository: string;
    private: boolean;
    signal?: AbortSignal;
  }): Promise<{
    private: boolean;
    defaultBranch: string;
  }>;
}

export interface PackExchangeGitHubOptions {
  userDataDirectory: string;
  library: Pick<PackLibraryStore, "loadForExchange" | "importPortable">;
  runCommand?: ExchangeCommandRunner;
  gitHubApi?: GitHubApiClient;
  resolveRemoteUrl?: (input: {
    host: string;
    owner: string;
    repository: string;
  }) => string;
  allowLocalFileTransport?: boolean;
}

interface AccountPreferenceDocument {
  schemaVersion: 1;
  lastSelectedByRepo: Record<string, { host: string; account: string }>;
}

interface PendingPublishPlan {
  plan: PackExchangeGitHubPublishPlan;
  remoteUrl: string;
  outgoingFiles: Array<{ path: string; bytes: Uint8Array }>;
  fitsZipLimits: boolean;
  createdAt: number;
}

interface PendingImportPlan {
  plan: PackExchangeGitHubImportPlan;
  remoteUrl: string;
  createdAt: number;
}

interface ParsedTreeEntry {
  mode: string;
  type: string;
  oid: string;
  size: number;
  repoPath: string;
  envelopePath: string;
}

export interface ExchangeProgressCallback {
  (progress: {
    step: PackExchangeStep;
    label: string;
    filesCompleted: number;
    filesTotal: number | null;
    bytesCompleted: number;
    bytesTotal: number | null;
  }): void;
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function defaultRunCommand(
  executable: string,
  args: readonly string[],
  options: CommandRunnerOptions = {},
): Promise<CommandRunnerResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, [...args], {
      cwd: options.cwd,
      env: options.env,
      windowsHide: true,
      shell: false,
      stdio: ["pipe", "pipe", "pipe"],
    });
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    const finish = (err?: unknown, code?: number | null) => {
      if (settled) return;
      settled = true;
      options.signal?.removeEventListener("abort", onAbort);
      if (err !== undefined) {
        reject(err);
      } else {
        resolve({
          stdout: Buffer.concat(stdoutChunks),
          stderr: Buffer.concat(stderrChunks),
          exitCode: code ?? 1,
        });
      }
    };

    const onAbort = () => {
      child.kill();
      finish(new Error("The Pack exchange operation was cancelled."));
    };
    if (options.signal?.aborted) {
      onAbort();
      return;
    }
    options.signal?.addEventListener("abort", onAbort, { once: true });

    child.stdout.on("data", (chunk: Buffer) => {
      totalBytes += chunk.byteLength;
      if (totalBytes > MAX_TOOL_OUTPUT_BYTES) {
        child.kill();
        finish(new Error("The command output exceeded the safety limit."));
        return;
      }
      stdoutChunks.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      totalBytes += chunk.byteLength;
      if (totalBytes > MAX_TOOL_OUTPUT_BYTES) {
        child.kill();
        finish(new Error("The command output exceeded the safety limit."));
        return;
      }
      stderrChunks.push(chunk);
    });
    child.once("error", (error) => finish(error));
    child.once("close", (code) => finish(undefined, code));

    if (options.input !== undefined) {
      child.stdin.write(options.input);
    }
    child.stdin.end();
  });
}

function githubApiBaseUrl(host: string): string {
  const normalized = host.toLowerCase();
  if (normalized === "github.com") return "https://api.github.com";
  if (normalized.endsWith(".ghe.com")) return `https://api.${normalized}`;
  return `https://${normalized}/api/v3`;
}

function createDefaultGitHubApiClient(): GitHubApiClient {
  async function requestJson(
    url: string,
    token: string,
    init: { method: "GET" | "POST"; body?: unknown; signal?: AbortSignal },
  ): Promise<GitHubApiResponse> {
    const response = await fetch(url, {
      method: init.method,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "DemoCreator-PackExchange",
        ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      ...(init.signal ? { signal: init.signal } : {}),
    });
    let json: unknown = null;
    try {
      json = await response.json();
    } catch {
      json = null;
    }
    return { status: response.status, json };
  }

  return {
    async getRepository(input) {
      const base = githubApiBaseUrl(input.host);
      const url = `${base}/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repository)}`;
      const res = await requestJson(url, input.token, {
        method: "GET",
        ...(input.signal ? { signal: input.signal } : {}),
      });
      if (res.status === 404) return { exists: false };
      if (res.status === 401) {
        throw Object.assign(
          new Error(`Sign in to ${input.host} with: gh auth login --hostname ${input.host}`),
          { code: "AUTH_REQUIRED" },
        );
      }
      if (res.status === 403) {
        throw Object.assign(
          new Error(`GitHub denied access to ${input.owner}/${input.repository} for the selected account.`),
          { code: "ACCESS_DENIED" },
        );
      }
      if (res.status < 200 || res.status >= 300 || !res.json || typeof res.json !== "object") {
        throw new Error(`GitHub could not inspect ${input.owner}/${input.repository} (HTTP ${res.status}).`);
      }
      const data = res.json as Record<string, unknown>;
      const permissions = data.permissions as Record<string, unknown> | undefined;
      return {
        exists: true,
        private: data.private === true,
        defaultBranch: typeof data.default_branch === "string" ? data.default_branch : "main",
        canPush: permissions ? permissions.push === true || permissions.admin === true : true,
      };
    },

    async createRepository(input) {
      const base = githubApiBaseUrl(input.host);
      const ownerRes = await requestJson(`${base}/users/${encodeURIComponent(input.owner)}`, input.token, {
        method: "GET",
        ...(input.signal ? { signal: input.signal } : {}),
      });
      if (ownerRes.status === 401) {
        throw Object.assign(
          new Error(`Sign in to ${input.host} with: gh auth login --hostname ${input.host}`),
          { code: "AUTH_REQUIRED" },
        );
      }
      if (ownerRes.status === 403 || ownerRes.status === 404) {
        throw Object.assign(
          new Error(`GitHub denied repository creation under ${input.owner} for the selected account.`),
          { code: "ACCESS_DENIED" },
        );
      }
      const ownerType =
        ownerRes.json && typeof ownerRes.json === "object" && "type" in ownerRes.json
          ? (ownerRes.json as { type?: unknown }).type
          : "User";
      if (ownerType !== "Organization") {
        const meRes = await requestJson(`${base}/user`, input.token, {
          method: "GET",
          ...(input.signal ? { signal: input.signal } : {}),
        });
        const meLogin =
          meRes.json && typeof meRes.json === "object" && "login" in meRes.json
            ? String((meRes.json as { login: unknown }).login)
            : "";
        if (!meLogin || meLogin.toLowerCase() !== input.owner.toLowerCase()) {
          throw Object.assign(
            new Error(`GitHub denied repository creation under ${input.owner} for the selected account.`),
            { code: "ACCESS_DENIED" },
          );
        }
      }
      const createUrl = ownerType === "Organization"
        ? `${base}/orgs/${encodeURIComponent(input.owner)}/repos`
        : `${base}/user/repos`;
      const created = await requestJson(createUrl, input.token, {
        method: "POST",
        body: {
          name: input.repository,
          private: input.private,
          auto_init: false,
        },
        ...(input.signal ? { signal: input.signal } : {}),
      });
      if (created.status === 401) {
        throw Object.assign(
          new Error(`Sign in to ${input.host} with: gh auth login --hostname ${input.host}`),
          { code: "AUTH_REQUIRED" },
        );
      }
      if (created.status === 403 || created.status === 422) {
        const apiMessage =
          created.json && typeof created.json === "object" && "message" in created.json
            ? String((created.json as { message: unknown }).message)
            : "";
        throw Object.assign(
          new Error(
            apiMessage
              ? `GitHub blocked repository creation: ${apiMessage}`
              : `GitHub denied repository creation for ${input.owner}/${input.repository}.`,
          ),
          { code: "ACCESS_DENIED" },
        );
      }
      if (created.status < 200 || created.status >= 300 || !created.json || typeof created.json !== "object") {
        throw new Error(`GitHub could not create ${input.owner}/${input.repository} (HTTP ${created.status}).`);
      }
      const repoData = created.json as Record<string, unknown>;
      return {
        private: repoData.private === true,
        defaultBranch: typeof repoData.default_branch === "string" ? repoData.default_branch : "main",
      };
    },
  };
}

function parseSemverTuple(raw: string): [number, number, number] | null {
  const match = /(\d+)\.(\d+)\.(\d+)/u.exec(raw);
  if (!match) return null;
  return [
    Number.parseInt(match[1]!, 10),
    Number.parseInt(match[2]!, 10),
    Number.parseInt(match[3]!, 10),
  ];
}

function isVersionAtLeast(actual: [number, number, number], minimum: [number, number, number]): boolean {
  if (actual[0] !== minimum[0]) return actual[0] > minimum[0];
  if (actual[1] !== minimum[1]) return actual[1] > minimum[1];
  return actual[2] >= minimum[2];
}

function isMissingCommandError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

function parseGitHubAuthHosts(rawJson: string): PackExchangeGitHubAccount[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== "object" || !("hosts" in parsed)) return [];
  const hosts = (parsed as { hosts: unknown }).hosts;
  if (!hosts || typeof hosts !== "object" || Array.isArray(hosts)) return [];

  const accounts: PackExchangeGitHubAccount[] = [];
  for (const [hostKey, entries] of Object.entries(hosts as Record<string, unknown>)) {
    const safeHost = packExchangeGitHubHostSchema.safeParse(hostKey);
    if (!safeHost.success || !Array.isArray(entries)) continue;
    for (const entry of entries) {
      if (!entry || typeof entry !== "object") continue;
      const item = entry as Record<string, unknown>;
      if (item.state !== undefined && item.state !== "success") continue;
      const safeAccount = packExchangeGitHubAccountSchema.safeParse(item.login);
      if (!safeAccount.success) continue;
      accounts.push({
        host: safeHost.data,
        account: safeAccount.data,
        active: item.active === true,
      });
    }
  }
  return accounts;
}

function parseLsTreeOutput(output: Buffer, folderPath: string): ParsedTreeEntry[] {
  const text = output.toString("utf8");
  const lines = text.split(/\r?\n/u).filter((line) => line.length > 0);
  const prefix = `${folderPath}/`;
  const entries: ParsedTreeEntry[] = [];
  for (const line of lines) {
    const tabIndex = line.indexOf("\t");
    if (tabIndex < 0) {
      throw new Error("The Git tree listing returned an invalid entry.");
    }
    const header = line.slice(0, tabIndex).trim();
    const repoPath = line.slice(tabIndex + 1);
    const parts = header.split(/\s+/u);
    if (parts.length < 4) {
      throw new Error("The Git tree listing entry is incomplete.");
    }
    const [mode, type, oid, rawSize] = parts as [string, string, string, string];
    if (mode === "160000" || type === "commit") {
      throw new Error("Git submodules are not allowed in Pack Exchange.");
    }
    if (mode === "120000") {
      throw new Error("Symbolic links are not allowed in Pack Exchange.");
    }
    if (type !== "blob" || (mode !== "100644" && mode !== "100755")) {
      throw new Error(`Unsupported Git entry mode "${mode}" for "${repoPath}".`);
    }
    if (mode === "100755") {
      throw new Error(`Executable file mode is not allowed for "${repoPath}".`);
    }
    const size = Number.parseInt(rawSize, 10);
    if (!Number.isSafeInteger(size) || size < 0) {
      throw new Error(`Invalid Git blob size for "${repoPath}".`);
    }
    if (!repoPath.startsWith(prefix)) {
      throw new Error(`Git tree entry "${repoPath}" is outside "${folderPath}".`);
    }
    const envelopePath = repoPath.slice(prefix.length);
    entries.push({ mode, type, oid, size, repoPath, envelopePath });
  }
  return entries;
}

function parseCatFileBatchOutput(
  output: Buffer,
  expectedOids: readonly string[],
): Map<string, Buffer> {
  const blobs = new Map<string, Buffer>();
  let offset = 0;
  let index = 0;
  while (offset < output.byteLength && index < expectedOids.length) {
    const lineEnd = output.indexOf(0x0a, offset);
    if (lineEnd < 0) {
      throw new Error("Git returned an incomplete object header.");
    }
    const header = output.subarray(offset, lineEnd).toString("utf8").replace(/\r$/u, "");
    const expectedOid = expectedOids[index]!;
    if (header.endsWith(" missing")) {
      throw new Error(`Required Git object "${expectedOid}" is missing.`);
    }
    const parts = header.split(" ");
    if (parts.length !== 3 || parts[0] !== expectedOid || parts[1] !== "blob") {
      throw new Error("Git returned an unexpected object header.");
    }
    const size = Number.parseInt(parts[2]!, 10);
    if (!Number.isSafeInteger(size) || size < 0 || size > PACK_EXCHANGE_LIMITS.maxComponentManifestBytes) {
      throw new Error("Git object size exceeds Pack Exchange limits.");
    }
    const dataStart = lineEnd + 1;
    const dataEnd = dataStart + size;
    if (dataEnd > output.byteLength) {
      throw new Error("Git object content was truncated.");
    }
    blobs.set(expectedOid, Buffer.from(output.subarray(dataStart, dataEnd)));
    offset = dataEnd + (output[dataEnd] === 0x0a ? 1 : 0);
    index += 1;
  }
  if (index !== expectedOids.length) {
    throw new Error("Git did not return every requested Pack object.");
  }
  return blobs;
}

export class PackExchangeGitHubService {
  private readonly exchangeRoot: string;
  private readonly stagingRoot: string;
  private readonly preferencesPath: string;
  private readonly runCommand: ExchangeCommandRunner;
  private readonly gitHubApi: GitHubApiClient;
  private readonly resolveRemoteUrl: (input: { host: string; owner: string; repository: string }) => string;
  private readonly allowLocalFileTransport: boolean;
  private readonly pendingPublishPlans = new Map<string, PendingPublishPlan>();
  private readonly pendingImportPlans = new Map<string, PendingImportPlan>();
  private preferenceQueue: Promise<void> = Promise.resolve();

  constructor(private readonly options: PackExchangeGitHubOptions) {
    this.exchangeRoot = path.resolve(options.userDataDirectory, "pack-exchange");
    this.stagingRoot = path.join(this.exchangeRoot, "git-staging");
    this.preferencesPath = path.join(this.exchangeRoot, "account-preferences.json");
    this.runCommand = options.runCommand ?? defaultRunCommand;
    this.gitHubApi = options.gitHubApi ?? createDefaultGitHubApiClient();
    this.resolveRemoteUrl = options.resolveRemoteUrl ?? (({ host, owner, repository }) =>
      `https://${host}/${owner}/${repository}.git`);
    this.allowLocalFileTransport = options.allowLocalFileTransport === true;
  }

  async checkTools(signal?: AbortSignal): Promise<PackExchangeToolStatus> {
    let gitInstalled = false;
    let gitVersion: string | null = null;
    try {
      const gitResult = await this.runCommand("git", ["--version"], { signal });
      if (gitResult.exitCode === 0) {
        const tuple = parseSemverTuple(gitResult.stdout.toString("utf8"));
        if (tuple) {
          gitInstalled = true;
          gitVersion = tuple.join(".");
        }
      }
    } catch (error) {
      if (!isMissingCommandError(error)) throw error;
    }

    if (!gitInstalled) {
      return {
        gitInstalled: false,
        gitVersion: null,
        ghInstalled: false,
        ghVersion: null,
        ghSupported: false,
        ready: false,
        guidance: "Git is not installed. Install Git (https://git-scm.com/downloads) and try again.",
      };
    }

    let ghInstalled = false;
    let ghVersion: string | null = null;
    let ghSupported = false;
    try {
      const ghResult = await this.runCommand("gh", ["--version"], { signal });
      if (ghResult.exitCode === 0) {
        const tuple = parseSemverTuple(ghResult.stdout.toString("utf8"));
        if (tuple) {
          ghInstalled = true;
          ghVersion = tuple.join(".");
          ghSupported = isVersionAtLeast(tuple, [2, 40, 0]);
        }
      }
    } catch (error) {
      if (!isMissingCommandError(error)) throw error;
    }

    if (!ghInstalled) {
      return {
        gitInstalled: true,
        gitVersion,
        ghInstalled: false,
        ghVersion: null,
        ghSupported: false,
        ready: false,
        guidance: "GitHub CLI (gh) is not installed. Install GitHub CLI 2.40 or later (https://cli.github.com/) and try again.",
      };
    }

    if (!ghSupported) {
      return {
        gitInstalled: true,
        gitVersion,
        ghInstalled: true,
        ghVersion,
        ghSupported: false,
        ready: false,
        guidance: `GitHub CLI ${ghVersion} does not support multi-account selection. Update GitHub CLI to 2.40 or later and try again.`,
      };
    }

    return {
      gitInstalled: true,
      gitVersion,
      ghInstalled: true,
      ghVersion,
      ghSupported: true,
      ready: true,
      guidance: null,
    };
  }

  async listAccounts(signal?: AbortSignal): Promise<PackExchangeAccountsResult> {
    const tools = await this.checkTools(signal);
    const prefs = await this.readPreferences();
    if (!tools.ready) {
      return {
        tools,
        accounts: [],
        lastSelectedByRepo: prefs.lastSelectedByRepo,
        loginCommandTemplate: "gh auth login --hostname <host>",
      };
    }
    const statusResult = await this.runCommand("gh", ["auth", "status", "--json", "hosts"], {
      signal,
      env: { ...process.env, GH_PROMPT_DISABLED: "1" },
    });
    const accounts = parseGitHubAuthHosts(statusResult.stdout.toString("utf8"));
    return {
      tools,
      accounts,
      lastSelectedByRepo: prefs.lastSelectedByRepo,
      loginCommandTemplate: "gh auth login --hostname <host>",
    };
  }

  async preparePublish(
    rawRequest: PackExchangeGitHubPublishPrepareRequest,
    signal?: AbortSignal,
    onProgress?: ExchangeProgressCallback,
  ): Promise<PackExchangeGitHubPublishPrepareResult> {
    const request = packExchangeGitHubPublishPrepareRequestSchema.parse(rawRequest);
    const folderPath = packExchangeFolderPath(request.packId, request.version);

    const loaded = await this.options.library.loadForExchange(request.packId, request.version);
    const compatibility = classifyPackManifestCompatibility(loaded.manifest);
    if (compatibility.exportReason === "capture-pixels") {
      return {
        kind: "blocked",
        code: "invalid-pack",
        reason: "This Pack version contains capture pixels. Create and accept a clean version before publishing.",
      };
    }
    if (!compatibility.exportAllowed) {
      return {
        kind: "blocked",
        code: "invalid-pack",
        reason: "This Pack format cannot be published.",
      };
    }
    const tools = await this.checkTools(signal);
    if (!tools.ready) {
      return { kind: "blocked", code: "tools-missing", reason: tools.guidance!, guidance: tools.guidance! };
    }

    onProgress?.({
      step: "checking-files",
      label: "Checking files",
      filesCompleted: 0,
      filesTotal: null,
      bytesCompleted: 0,
      bytesTotal: null,
    });

    const portableRecordBytes = Buffer.from(JSON.stringify(loaded.portableRecord, null, 2), "utf8");
    const manifestBytes = Buffer.from(loaded.manifestYaml, "utf8");
    const outgoingFiles: Array<{ path: string; bytes: Uint8Array }> = [
      { path: "library-record.json", bytes: portableRecordBytes },
      { path: "package/manifest.yaml", bytes: manifestBytes },
      ...loaded.files.map((file) => ({
        path: `package/${file.path}`,
        bytes: file.bytes,
      })),
    ];

    if (1 + loaded.files.length + 1 > PACK_EXCHANGE_LIMITS.maxEntries) {
      return {
        kind: "blocked",
        code: "limit-exceeded",
        reason: "The Pack exceeds the 65,536-entry exchange limit.",
      };
    }
    const packageBytes = manifestBytes.byteLength +
      loaded.files.reduce((sum, file) => sum + file.bytes.byteLength, 0);
    if (packageBytes > PACK_EXCHANGE_LIMITS.maxExpandedPackageBytes) {
      return {
        kind: "blocked",
        code: "limit-exceeded",
        reason: "The Pack exceeds the 512 MiB expanded package limit.",
      };
    }

    const secretScan = scanPackFilesForSecrets(outgoingFiles);
    if (!secretScan.safe) {
      const affected = secretScan.findings.map((item) => `${item.path} (${item.category})`).join(", ");
      return {
        kind: "blocked",
        code: "secret-detected",
        reason: `Publish blocked because known secret material was found in: ${affected}.`,
      };
    }

    let token: string | null = null;
    try {
      token = await this.readToken(request.host, request.account, signal);
    } catch (error) {
      return {
        kind: "blocked",
        code: "auth-required",
        reason: error instanceof Error ? error.message : `Sign in to ${request.host} first.`,
        guidance: `gh auth login --hostname ${request.host}`,
      };
    }

    try {
      onProgress?.({
        step: "checking-github",
        label: "Checking GitHub",
        filesCompleted: 0,
        filesTotal: outgoingFiles.length,
        bytesCompleted: 0,
        bytesTotal: packageBytes,
      });

      const remoteUrl = this.resolveRemoteUrl({
        host: request.host,
        owner: request.owner,
        repository: request.repository,
      });

      let repoPrivate = request.visibility !== "public";
      let defaultBranch = request.branch;
      let repoExists = false;
      if (!remoteUrl.startsWith("file://")) {
        try {
          const repoInfo = await this.gitHubApi.getRepository({
            host: request.host,
            token,
            owner: request.owner,
            repository: request.repository,
            ...(signal ? { signal } : {}),
          });
          repoExists = repoInfo.exists;
          if (request.createRepository && repoInfo.exists) {
            return {
              kind: "blocked",
              code: "repository-exists",
              reason: `Repository ${request.owner}/${request.repository} already exists on ${request.host}.`,
            };
          }
          if (!request.createRepository && !repoInfo.exists) {
            return {
              kind: "blocked",
              code: "repository-missing",
              reason: `Repository ${request.owner}/${request.repository} was not found on ${request.host}.`,
            };
          }
          if (repoInfo.exists) {
            if (!repoInfo.canPush) {
              return {
                kind: "blocked",
                code: "access-denied",
                reason: `Account ${request.account} cannot push to ${request.owner}/${request.repository}.`,
              };
            }
            repoPrivate = repoInfo.private;
            defaultBranch = repoInfo.defaultBranch;
          }
        } catch (error) {
          const code = typeof error === "object" && error !== null && "code" in error
            ? String(error.code)
            : "";
          if (code === "AUTH_REQUIRED") {
            return {
              kind: "blocked",
              code: "auth-required",
              reason: scrubSecretsFromText(
                error instanceof Error ? error.message : `Sign in to ${request.host}.`,
                [token],
              ),
              guidance: `gh auth login --hostname ${request.host}`,
            };
          }
          if (code === "ACCESS_DENIED") {
            return {
              kind: "blocked",
              code: "access-denied",
              reason: scrubSecretsFromText(
                error instanceof Error ? error.message : "GitHub denied repository access.",
                [token],
              ),
            };
          }
          throw error;
        }
      } else {
        repoExists = !request.createRepository;
      }

      let reviewedTipOid: string | null = null;
      let startingCommitOid: string | null = null;
      if (repoExists) {
        const inspect = await this.inspectRemoteBranchForPublish({
          host: request.host,
          token,
          remoteUrl,
          branch: request.branch,
          createBranch: request.createBranch,
          startingRef: request.startingRef ?? defaultBranch,
          folderPath,
          outgoingFiles,
          signal,
        });
        if (inspect.kind === "already-published") {
          await this.saveRepoPreference(request.host, request.owner, request.repository, request.account);
          return {
            kind: "already-published",
            packId: loaded.record.packId,
            version: loaded.record.version,
            contentHash: loaded.record.contentHash,
            folderPath,
            commitId: inspect.commitId,
          };
        }
        if (inspect.kind === "conflict") {
          return {
            kind: "conflict",
            reason: inspect.reason,
            folderPath,
            commitId: inspect.commitId,
          };
        }
        reviewedTipOid = inspect.reviewedTipOid;
        startingCommitOid = inspect.startingCommitOid;
      }

      await this.saveRepoPreference(request.host, request.owner, request.repository, request.account);

      const planId = randomUUID();
      const totalBytes = outgoingFiles.reduce((sum, file) => sum + file.bytes.byteLength, 0);
      const plan: PackExchangeGitHubPublishPlan = {
        planId,
        host: request.host,
        account: request.account,
        owner: request.owner,
        repository: request.repository,
        visibility: repoPrivate ? "private" : "public",
        createRepository: request.createRepository,
        branch: request.branch,
        createBranch: request.createBranch,
        reviewedTipOid,
        startingCommitOid,
        folderPath,
        packId: loaded.record.packId,
        version: loaded.record.version,
        contentHash: loaded.record.contentHash,
        fileCount: outgoingFiles.length,
        totalBytes,
        files: outgoingFiles.map((file) => ({ path: file.path, byteCount: file.bytes.byteLength })),
        requiresPublicConfirmation: !repoPrivate,
      };
      if (this.pendingPublishPlans.size >= 64) {
        const oldestKey = this.pendingPublishPlans.keys().next().value;
        if (oldestKey) this.pendingPublishPlans.delete(oldestKey);
      }
      this.pendingPublishPlans.set(planId, {
        plan,
        remoteUrl,
        outgoingFiles,
        fitsZipLimits: totalBytes <= PACK_EXCHANGE_LIMITS.maxZipBytes,
        createdAt: Date.now(),
      });
      return { kind: "ready-for-approval", plan };
    } finally {
      token = null;
    }
  }

  async executePublish(
    rawRequest: PackExchangeGitHubPublishExecuteRequest,
    signal?: AbortSignal,
    onProgress?: ExchangeProgressCallback,
  ): Promise<PackExchangeGitHubPublishExecuteResult> {
    const request = packExchangeGitHubPublishExecuteRequestSchema.parse(rawRequest);
    const pending = this.pendingPublishPlans.get(request.planId);
    if (!pending) {
      return {
        kind: "failed",
        repositoryCreated: false,
        reason: "The publish approval expired or was already used. Review the publish details again.",
      };
    }
    if (pending.plan.requiresPublicConfirmation && request.publicConfirmed !== true) {
      return {
        kind: "failed",
        repositoryCreated: false,
        reason: "Confirm public repository publishing before writing to GitHub.",
      };
    }
    this.pendingPublishPlans.delete(request.planId);

    if (signal?.aborted) {
      return { kind: "cancelled" };
    }

    let token: string | null = null;
    try {
      token = await this.readToken(pending.plan.host, pending.plan.account, signal);
    } catch (error) {
      return {
        kind: "failed",
        repositoryCreated: false,
        reason: error instanceof Error ? error.message : `Sign in to ${pending.plan.host} first.`,
        guidance: `gh auth login --hostname ${pending.plan.host}`,
      };
    }

    let repositoryCreated = false;
    try {
      if (pending.plan.createRepository && !pending.remoteUrl.startsWith("file://")) {
        await this.gitHubApi.createRepository({
          host: pending.plan.host,
          token,
          owner: pending.plan.owner,
          repository: pending.plan.repository,
          private: pending.plan.visibility !== "public",
          ...(signal ? { signal } : {}),
        });
        repositoryCreated = true;
      }

      onProgress?.({
        step: "publishing-github",
        label: "Publishing to GitHub",
        filesCompleted: 0,
        filesTotal: pending.outgoingFiles.length,
        bytesCompleted: 0,
        bytesTotal: pending.plan.totalBytes,
      });

      return await this.withIsolatedGitEnv(async (gitEnv) => {
        const parentCommitOid = pending.plan.reviewedTipOid ?? pending.plan.startingCommitOid;
        if (parentCommitOid) {
          await this.runGit(
            gitEnv,
            ["fetch", "--filter=blob:none", "--depth=1", pending.remoteUrl, parentCommitOid],
            { host: pending.plan.host, token: token!, signal },
          );
          await this.runGit(
            gitEnv,
            ["read-tree", parentCommitOid],
            { signal },
          );
        }

        // Write blobs via flat numeric staging files so no Pack-controlled names touch disk.
        const blobInputsDir = path.join(gitEnv.stagingDir, "blob-inputs");
        await mkdir(blobInputsDir, { recursive: true, mode: 0o700 });
        const tempInputPaths: string[] = [];
        for (let offset = 0; offset < pending.outgoingFiles.length; offset += 32) {
          if (signal?.aborted) throw new Error("The Pack publish was cancelled.");
          const end = Math.min(pending.outgoingFiles.length, offset + 32);
          await Promise.all(
            pending.outgoingFiles.slice(offset, end).map(async (file, localIdx) => {
              const index = offset + localIdx;
              const inputFile = path.join(blobInputsDir, String(index));
              await writeFile(inputFile, file.bytes, { mode: 0o600 });
              tempInputPaths[index] = inputFile;
            }),
          );
        }

        const hashOut = await this.runGit(
          gitEnv,
          ["hash-object", "-w", "--stdin-paths"],
          {
            input: `${tempInputPaths.join("\n")}\n`,
            signal,
          },
        );
        const oids = hashOut.stdout.toString("utf8").trim().split(/\r?\n/u).filter(Boolean);
        if (oids.length !== pending.outgoingFiles.length) {
          throw new Error("Git did not store every Pack file object.");
        }

        let bytesCompleted = 0;
        for (let offset = 0; offset < pending.outgoingFiles.length; offset += UPDATE_INDEX_BATCH_SIZE) {
          if (signal?.aborted) throw new Error("The Pack publish was cancelled.");
          const args = ["update-index", "--add"];
          const batchEnd = Math.min(pending.outgoingFiles.length, offset + UPDATE_INDEX_BATCH_SIZE);
          for (let index = offset; index < batchEnd; index++) {
            const file = pending.outgoingFiles[index]!;
            const oid = oids[index]!;
            args.push("--cacheinfo", `100644,${oid},${pending.plan.folderPath}/${file.path}`);
            bytesCompleted += file.bytes.byteLength;
          }
          await this.runGit(gitEnv, args, { signal });
          onProgress?.({
            step: "publishing-github",
            label: "Publishing to GitHub",
            filesCompleted: batchEnd,
            filesTotal: pending.outgoingFiles.length,
            bytesCompleted,
            bytesTotal: pending.plan.totalBytes,
          });
        }

        const treeResult = await this.runGit(gitEnv, ["write-tree"], { signal });
        const treeOid = treeResult.stdout.toString("utf8").trim();

        const commitArgs = ["commit-tree", treeOid];
        if (parentCommitOid) commitArgs.push("-p", parentCommitOid);
        commitArgs.push("-m", `Publish Pack ${pending.plan.packId} ${pending.plan.version}`);
        const commitResult = await this.runGit(
          gitEnv,
          commitArgs,
          {
            signal,
            extraConfig: {
              "user.name": pending.plan.account,
              "user.email": `${pending.plan.account}@users.noreply.${pending.plan.host}`,
            },
          },
        );
        const commitOid = commitResult.stdout.toString("utf8").trim();

        const expectedOldOid = pending.plan.reviewedTipOid ?? "";
        const pushRes = await this.runGit(
          gitEnv,
          [
            "push",
            "--atomic",
            `--force-with-lease=refs/heads/${pending.plan.branch}:${expectedOldOid}`,
            pending.remoteUrl,
            `${commitOid}:refs/heads/${pending.plan.branch}`,
          ],
          {
            host: pending.plan.host,
            token: token!,
            signal,
            allowNonZeroExit: true,
          },
        );

        if (pushRes.exitCode === 0) {
          return {
            kind: "published",
            host: pending.plan.host,
            owner: pending.plan.owner,
            repository: pending.plan.repository,
            branch: pending.plan.branch,
            folderPath: pending.plan.folderPath,
            commitId: commitOid,
            packId: pending.plan.packId,
            version: pending.plan.version,
            contentHash: pending.plan.contentHash,
            repositoryCreated,
          };
        }

        const stderrText = scrubSecretsFromText(pushRes.stderr.toString("utf8"), [token!]);
        if (/protected branch|GH006|declined by hook|permission|403/iu.test(stderrText)) {
          return {
            kind: "protected-branch",
            repositoryCreated,
            reason: "GitHub blocked the write to this branch. Select a branch you can write to.",
          };
        }
        if (/stale info|rejected|failed to push some refs|already exists/iu.test(stderrText)) {
          return {
            kind: "tip-moved",
            repositoryCreated,
            reason: "The remote branch changed after review. Review the branch again and approve a fresh publish.",
          };
        }
        if (/exceeds|too large|size limit|GH001|HTTP 413/iu.test(stderrText)) {
          return {
            kind: "failed",
            repositoryCreated,
            offerZipExport: pending.fitsZipLimits,
            reason: pending.fitsZipLimits
              ? "GitHub rejected the publish because of repository size limits. Use Export ZIP instead."
              : "GitHub rejected the publish because of repository size limits.",
          };
        }

        // Lost or uncertain push response: verify the destination before reporting an outcome.
        const verified = await this.verifyPublishedCommitOnRemote({
          gitEnv,
          remoteUrl: pending.remoteUrl,
          host: pending.plan.host,
          token: token!,
          branch: pending.plan.branch,
          commitOid,
          folderPath: pending.plan.folderPath,
          outgoingFiles: pending.outgoingFiles,
          signal,
        });
        if (verified === "published") {
          return {
            kind: "published",
            host: pending.plan.host,
            owner: pending.plan.owner,
            repository: pending.plan.repository,
            branch: pending.plan.branch,
            folderPath: pending.plan.folderPath,
            commitId: commitOid,
            packId: pending.plan.packId,
            version: pending.plan.version,
            contentHash: pending.plan.contentHash,
            repositoryCreated,
          };
        }
        return {
          kind: "uncertain-destination",
          repositoryCreated,
          destinationStatus: verified,
          reason: verified === "not-published"
            ? (repositoryCreated
                ? `Repository ${pending.plan.owner}/${pending.plan.repository} was created, but the Pack was not published.`
                : "The Pack publish did not reach the remote branch. Check the branch and approve again.")
            : "The GitHub response was lost and the destination could not be confirmed. Check the repository before retrying.",
        };
      });
    } catch (error) {
      if (signal?.aborted) {
        return { kind: "cancelled" };
      }
      const message = scrubSecretsFromText(
        error instanceof Error ? error.message : "The Pack could not be published to GitHub.",
        token ? [token] : [],
      );
      return {
        kind: "failed",
        repositoryCreated,
        reason: repositoryCreated
          ? `Repository ${pending.plan.owner}/${pending.plan.repository} was created, but the Pack was not published: ${message}`
          : message,
      };
    } finally {
      token = null;
    }
  }

  async prepareImport(
    rawRequest: PackExchangeGitHubImportPrepareRequest,
    signal?: AbortSignal,
  ): Promise<PackExchangeGitHubImportPrepareResult> {
    const request = packExchangeGitHubImportPrepareRequestSchema.parse(rawRequest);
    const folderPath = packExchangeFolderPath(request.packId, request.version);

    const tools = await this.checkTools(signal);
    if (!tools.ready) {
      return { kind: "blocked", code: "tools-missing", reason: tools.guidance!, guidance: tools.guidance! };
    }

    try {
      let token: string | null = await this.readToken(request.host, request.account, signal);
      token = null;
      void token;
    } catch (error) {
      return {
        kind: "blocked",
        code: "auth-required",
        reason: error instanceof Error ? error.message : `Sign in to ${request.host} first.`,
        guidance: `gh auth login --hostname ${request.host}`,
      };
    }

    await this.saveRepoPreference(request.host, request.owner, request.repository, request.account);

    const planId = randomUUID();
    const remoteUrl = this.resolveRemoteUrl({
      host: request.host,
      owner: request.owner,
      repository: request.repository,
    });
    const plan: PackExchangeGitHubImportPlan = {
      planId,
      host: request.host,
      account: request.account,
      owner: request.owner,
      repository: request.repository,
      commitId: request.commitId,
      folderPath,
      packId: request.packId,
      version: request.version,
    };
    if (this.pendingImportPlans.size >= 64) {
      const oldestKey = this.pendingImportPlans.keys().next().value;
      if (oldestKey) this.pendingImportPlans.delete(oldestKey);
    }
    this.pendingImportPlans.set(planId, {
      plan,
      remoteUrl,
      createdAt: Date.now(),
    });
    return { kind: "ready-for-approval", plan };
  }

  async executeImport(
    rawRequest: PackExchangeGitHubImportExecuteRequest,
    signal?: AbortSignal,
    onProgress?: ExchangeProgressCallback,
  ): Promise<PackImportResult> {
    const request = packExchangeGitHubImportExecuteRequestSchema.parse(rawRequest);
    const pending = this.pendingImportPlans.get(request.planId);
    if (!pending) {
      return {
        kind: "retryable",
        reason: "The GitHub read approval expired or was already used. Review the source again.",
      };
    }
    this.pendingImportPlans.delete(request.planId);

    if (signal?.aborted) {
      return { kind: "cancelled" };
    }

    let token: string | null = null;
    try {
      token = await this.readToken(pending.plan.host, pending.plan.account, signal);
    } catch (error) {
      return {
        kind: "blocked",
        reason: error instanceof Error ? error.message : `Sign in to ${pending.plan.host} first.`,
        guidance: `gh auth login --hostname ${pending.plan.host}`,
      };
    }

    try {
      onProgress?.({
        step: "reading-github",
        label: "Reading GitHub",
        filesCompleted: 0,
        filesTotal: null,
        bytesCompleted: 0,
        bytesTotal: null,
      });

      const inspected = await this.withIsolatedGitEnv(async (gitEnv) => {
        const fetchResult = await this.runGit(
          gitEnv,
          ["fetch", "--filter=blob:none", "--depth=1", pending.remoteUrl, pending.plan.commitId],
          { host: pending.plan.host, token: token!, signal, allowNonZeroExit: true },
        );
        if (fetchResult.exitCode !== 0) {
          const stderrText = scrubSecretsFromText(fetchResult.stderr.toString("utf8"), [token!]);
          if (/401|authentication/iu.test(stderrText)) {
            throw Object.assign(
              new Error(`Sign in to ${pending.plan.host} with: gh auth login --hostname ${pending.plan.host}`),
              { exchangeKind: "blocked" },
            );
          }
          if (/403|denied|not found|repository.*not found/iu.test(stderrText)) {
            throw Object.assign(
              new Error(`GitHub denied access to ${pending.plan.owner}/${pending.plan.repository} for account ${pending.plan.account}.`),
              { exchangeKind: "blocked" },
            );
          }
          throw new Error(`Could not fetch commit ${pending.plan.commitId}: ${stderrText || "fetch failed"}`);
        }

        const revResult = await this.runGit(gitEnv, ["rev-parse", "FETCH_HEAD"], { signal });
        const fetchedOid = revResult.stdout.toString("utf8").trim();
        if (fetchedOid !== pending.plan.commitId) {
          throw new Error("The fetched Git commit ID does not match the approved commit.");
        }

        const treeResult = await this.runGit(
          gitEnv,
          ["ls-tree", "-r", "--long", pending.plan.commitId, "--", pending.plan.folderPath],
          { signal },
        );
        const entries = parseLsTreeOutput(treeResult.stdout, pending.plan.folderPath);
        if (entries.length === 0) {
          throw new Error(`Pack folder "${pending.plan.folderPath}" was not found in commit ${pending.plan.commitId}.`);
        }
        if (entries.length > PACK_EXCHANGE_LIMITS.maxEntries) {
          throw new Error("The Pack exceeds the 65,536-entry exchange limit.");
        }

        const normalizedSeen = new Set<string>();
        for (const entry of entries) {
          const validated = validateArchiveEntryPath(entry.envelopePath);
          if (normalizedSeen.has(validated.normalizedKey)) {
            throw new Error(`The Pack contains a duplicate or case-colliding path "${entry.envelopePath}".`);
          }
          normalizedSeen.add(validated.normalizedKey);
        }

        const recordEntry = entries.find((entry) => entry.envelopePath === "library-record.json");
        const manifestEntry = entries.find((entry) => entry.envelopePath === "package/manifest.yaml");
        if (!recordEntry || !manifestEntry ||
            entries.some((entry) =>
              entry.envelopePath !== "library-record.json" && !entry.envelopePath.startsWith("package/"))) {
          throw new Error("The GitHub Pack folder envelope is invalid.");
        }
        if (recordEntry.size > PACK_EXCHANGE_LIMITS.maxPortableRecordBytes) {
          throw new Error("The portable Pack record exceeds the 1 MiB limit.");
        }

        let packageDeclaredBytes = 0;
        for (const entry of entries) {
          if (!entry.envelopePath.startsWith("package/")) continue;
          packageDeclaredBytes += entry.size;
          if (packageDeclaredBytes > PACK_EXCHANGE_LIMITS.maxExpandedPackageBytes) {
            throw new Error("The Pack exceeds the 512 MiB expanded package limit.");
          }
          if (entry.envelopePath !== "package/manifest.yaml" &&
              entry.size > PACK_EXCHANGE_LIMITS.maxFileBytes) {
            throw new Error(`The Pack file "${entry.envelopePath.slice("package/".length)}" exceeds the 32 MiB file limit.`);
          }
        }

        const headerBatches = batchBlobReads([
          { oid: recordEntry.oid, size: recordEntry.size },
          { oid: manifestEntry.oid, size: manifestEntry.size },
        ]);
        const headerBlobs = new Map<string, Buffer>();
        for (const batch of headerBatches) {
          const blobs = await this.readBlobsSparse(
            gitEnv,
            pending.remoteUrl,
            pending.plan.host,
            token!,
            [...new Set(batch.map((entry) => entry.oid))],
            signal,
          );
          for (const [oid, buf] of blobs) headerBlobs.set(oid, buf);
        }
        const recordBuffer = headerBlobs.get(recordEntry.oid)!;
        const manifestBuffer = headerBlobs.get(manifestEntry.oid)!;
        if (recordBuffer.byteLength !== recordEntry.size ||
            manifestBuffer.byteLength !== manifestEntry.size) {
          throw new Error("The GitHub Pack header size changed.");
        }

        let portableRecord: unknown;
        try {
          portableRecord = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(recordBuffer));
        } catch {
          throw new Error("The portable Pack record is not valid JSON.");
        }
        const manifestYaml = new TextDecoder("utf-8", { fatal: true }).decode(manifestBuffer);
        const manifest = parsePackManifestYamlForFormat(manifestYaml, sha256);

        const expectedEntries = new Map<string, ParsedTreeEntry>();
        for (const entry of entries) {
          expectedEntries.set(entry.envelopePath, entry);
        }
        const expectedPaths = new Set(manifest.files.map((file) => `package/${file.path}`));
        expectedPaths.add("library-record.json");
        expectedPaths.add("package/manifest.yaml");
        if (entries.length !== expectedPaths.size ||
            entries.some((entry) => !expectedPaths.has(entry.envelopePath))) {
          throw new Error("The GitHub Pack folder contains missing or undeclared files.");
        }

        const payloadFiles: Array<{ path: string; bytes: Uint8Array }> = [];
        const payloadTargets = manifest.files.map((item) => {
          const entry = expectedEntries.get(`package/${item.path}`);
          if (!entry) throw new Error(`The Pack file "${item.path}" is missing.`);
          if (entry.size !== item.byteCount) {
            throw new Error(`The Pack file "${item.path}" size changed.`);
          }
          return { item, entry };
        });

        const totalBytes = payloadTargets.reduce((sum, target) => sum + target.item.byteCount, 0);
        let bytesCompleted = 0;
        let filesCompleted = 0;
        const payloadBatches = batchBlobReads(
          payloadTargets.map((target) => ({
            target,
            oid: target.entry.oid,
            size: target.entry.size,
          })),
        );
        for (const batch of payloadBatches) {
          if (signal?.aborted) throw new Error("Pack import was cancelled.");
          const uniqueOids = [...new Set(batch.map((entry) => entry.oid))];
          const blobs = await this.readBlobsSparse(
            gitEnv,
            pending.remoteUrl,
            pending.plan.host,
            token!,
            uniqueOids,
            signal,
          );
          for (const { target } of batch) {
            const bytes = blobs.get(target.entry.oid);
            if (!bytes || bytes.byteLength !== target.item.byteCount ||
                sha256(bytes) !== target.item.sha256) {
              throw new Error(`The Pack file "${target.item.path}" failed its byte check.`);
            }
            payloadFiles.push({ path: target.item.path, bytes: new Uint8Array(bytes) });
            bytesCompleted += bytes.byteLength;
            filesCompleted += 1;
          }
          onProgress?.({
            step: "reading-github",
            label: "Reading GitHub",
            filesCompleted,
            filesTotal: payloadTargets.length,
            bytesCompleted,
            bytesTotal: totalBytes,
          });
        }

        return validatePackExchangeEnvelopeAndPayload({
          portableRecord,
          manifestBytes: new Uint8Array(manifestBuffer),
          files: payloadFiles,
          ...(signal ? { signal } : {}),
        });
      });

      onProgress?.({
        step: "installing",
        label: "Installing Pack",
        filesCompleted: inspected.draft.files.length,
        filesTotal: inspected.draft.files.length,
        bytesCompleted: 0,
        bytesTotal: null,
      });

      const installed = await this.options.library.importPortable(
        inspected.portableRecord,
        inspected.draft,
        signal,
      );
      return {
        kind: installed.kind,
        record: installed.record,
        binding: {
          ownerId: installed.record.packId,
          packId: installed.record.packId,
          version: installed.record.version,
          contentHash: installed.record.contentHash,
        },
        warnings: [],
      };
    } catch (error) {
      if (signal?.aborted) {
        return { kind: "cancelled" };
      }
      const reason = scrubSecretsFromText(
        error instanceof Error ? error.message : "The Pack could not be imported from GitHub.",
        token ? [token] : [],
      );
      const exchangeKind = typeof error === "object" && error !== null && "exchangeKind" in error
        ? String(error.exchangeKind)
        : "";
      if (exchangeKind === "blocked") {
        return { kind: "blocked", reason };
      }
      if (/different Pack version/iu.test(reason)) {
        return { kind: "conflict", reason };
      }
      if (/dependency|expected hash|not.*installed/iu.test(reason)) {
        return { kind: "dependency", reason };
      }
      if (/envelope|path|file|record|manifest|hash|changed|validation|inventory|schema|unsupported|submodule|symbolic link|executable|limit/iu.test(reason)) {
        return { kind: "invalid", reason };
      }
      return { kind: "retryable", reason };
    } finally {
      token = null;
    }
  }

  private async readToken(host: string, account: string, signal?: AbortSignal): Promise<string> {
    const result = await this.runCommand(
      "gh",
      ["auth", "token", "--hostname", host, "--user", account],
      {
        signal,
        env: { ...process.env, GH_PROMPT_DISABLED: "1" },
      },
    );
    const token = result.stdout.toString("utf8").replace(/[\r\n]+$/u, "");
    if (result.exitCode !== 0 || !token) {
      throw new Error(
        `Account "${account}" is not signed in on ${host}. Run: gh auth login --hostname ${host}`,
      );
    }
    return token;
  }

  private async withIsolatedGitEnv<T>(
    operation: (env: {
      stagingDir: string;
      repoDir: string;
      hooksDir: string;
      emptyConfigPath: string;
      indexPath: string;
    }) => Promise<T>,
  ): Promise<T> {
    await mkdir(this.stagingRoot, { recursive: true, mode: 0o700 });
    const stagingDir = path.join(this.stagingRoot, randomUUID());
    const repoDir = path.join(stagingDir, "repo");
    const hooksDir = path.join(stagingDir, "empty-hooks");
    const emptyConfigPath = path.join(stagingDir, "empty.gitconfig");
    const indexPath = path.join(stagingDir, "work.index");
    await mkdir(repoDir, { recursive: true, mode: 0o700 });
    await mkdir(hooksDir, { recursive: true, mode: 0o700 });
    await writeFile(emptyConfigPath, "", { mode: 0o600 });

    const gitEnv = { stagingDir, repoDir, hooksDir, emptyConfigPath, indexPath };
    try {
      await this.runGit(gitEnv, ["init"], {});
      return await operation(gitEnv);
    } finally {
      await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private async runGit(
    gitEnv: {
      repoDir: string;
      hooksDir: string;
      emptyConfigPath: string;
      indexPath: string;
    },
    args: readonly string[],
    options: {
      host?: string | undefined;
      token?: string | undefined;
      input?: Buffer | string | undefined;
      signal?: AbortSignal | undefined;
      extraConfig?: Record<string, string> | undefined;
      allowNonZeroExit?: boolean | undefined;
    },
  ): Promise<CommandRunnerResult> {
    const configArgs: string[] = [
      "-c", `core.hooksPath=${gitEnv.hooksDir}`,
      "-c", "init.defaultBranch=main",
      "-c", "filter.lfs.process=",
      "-c", "filter.lfs.clean=",
      "-c", "filter.lfs.smudge=",
      "-c", "filter.lfs.required=false",
      "-c", "submodule.recurse=false",
      "-c", "protocol.ext.allow=never",
      "-c", "protocol.fd.allow=never",
      "-c", `protocol.file.allow=${this.allowLocalFileTransport ? "always" : "never"}`,
    ];
    if (options.extraConfig) {
      for (const [key, value] of Object.entries(options.extraConfig)) {
        configArgs.push("-c", `${key}=${value}`);
      }
    }

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      GIT_TERMINAL_PROMPT: "0",
      GCM_INTERACTIVE: "never",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: gitEnv.emptyConfigPath,
      GIT_INDEX_FILE: gitEnv.indexPath,
    };

    if (options.host && options.token) {
      const basicAuth = Buffer.from(`x-access-token:${options.token}`, "utf8").toString("base64");
      env.GIT_CONFIG_COUNT = "1";
      env.GIT_CONFIG_KEY_0 = `http.https://${options.host}/.extraHeader`;
      env.GIT_CONFIG_VALUE_0 = `Authorization: Basic ${basicAuth}`;
    }

    const result = await this.runCommand("git", ["-C", gitEnv.repoDir, ...configArgs, ...args], {
      env,
      ...(options.input !== undefined ? { input: options.input } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
    });
    if (!options.allowNonZeroExit && result.exitCode !== 0) {
      const rawErr = result.stderr.toString("utf8").trim() || `git ${args[0]} failed.`;
      throw new Error(scrubSecretsFromText(rawErr, options.token ? [options.token] : []));
    }
    return result;
  }

  private async readBlobsSparse(
    gitEnv: {
      repoDir: string;
      hooksDir: string;
      emptyConfigPath: string;
      indexPath: string;
    },
    remoteUrl: string,
    host: string,
    token: string,
    oids: readonly string[],
    signal?: AbortSignal,
  ): Promise<Map<string, Buffer>> {
    if (oids.length === 0) return new Map();
    const out = await this.runGit(
      gitEnv,
      ["cat-file", "--batch"],
      {
        host,
        token,
        input: `${oids.join("\n")}\n`,
        signal,
        extraConfig: {
          "remote.origin.url": remoteUrl,
          "remote.origin.promisor": "true",
          "remote.origin.partialclonefilter": "blob:none",
        },
      },
    );
    return parseCatFileBatchOutput(out.stdout, oids);
  }

  private async inspectRemoteBranchForPublish(input: {
    host: string;
    token: string;
    remoteUrl: string;
    branch: string;
    createBranch: boolean;
    startingRef: string;
    folderPath: string;
    outgoingFiles: ReadonlyArray<{ path: string; bytes: Uint8Array }>;
    signal?: AbortSignal | undefined;
  }): Promise<
    | { kind: "already-published"; commitId: string }
    | { kind: "conflict"; reason: string; commitId: string | null }
    | { kind: "ready"; reviewedTipOid: string | null; startingCommitOid: string | null }
  > {
    return this.withIsolatedGitEnv(async (gitEnv) => {
      const lsRemote = await this.runGit(
        gitEnv,
        ["ls-remote", "--heads", input.remoteUrl],
        { host: input.host, token: input.token, signal: input.signal },
      );
      const remoteHeads = new Map<string, string>();
      for (const line of lsRemote.stdout.toString("utf8").split(/\r?\n/u)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const [oid, ref] = trimmed.split(/\s+/u);
        if (oid && ref?.startsWith("refs/heads/")) {
          remoteHeads.set(ref.slice("refs/heads/".length), oid);
        }
      }

      const existingTip = remoteHeads.get(input.branch) ?? null;
      if (input.createBranch && existingTip) {
        return {
          kind: "conflict",
          reason: `Branch "${input.branch}" already exists on the repository.`,
          commitId: existingTip,
        };
      }
      if (!input.createBranch && !existingTip && remoteHeads.size > 0) {
        return {
          kind: "conflict",
          reason: `Branch "${input.branch}" does not exist on the repository. Select an existing branch or choose to create it.`,
          commitId: null,
        };
      }
      if (input.createBranch && !existingTip && remoteHeads.size > 0 && !remoteHeads.has(input.startingRef)) {
        return {
          kind: "conflict",
          reason: `Starting branch "${input.startingRef}" was not found on the repository.`,
          commitId: null,
        };
      }

      const inspectCommit = existingTip ?? (input.createBranch ? remoteHeads.get(input.startingRef) ?? null : null);
      if (!inspectCommit) {
        return { kind: "ready", reviewedTipOid: null, startingCommitOid: null };
      }

      await this.runGit(
        gitEnv,
        ["fetch", "--filter=blob:none", "--depth=1", input.remoteUrl, inspectCommit],
        { host: input.host, token: input.token, signal: input.signal },
      );

      // Check segment-level case collisions against existing paths under packs/.
      const packsTree = await this.runGit(
        gitEnv,
        ["ls-tree", "-r", "--name-only", inspectCommit, "--", "packs"],
        { signal: input.signal },
      );
      const targetSegments = input.folderPath.split("/");
      const targetPackId = targetSegments[1]!;
      const targetVersion = targetSegments[2]!;
      for (const existingPath of packsTree.stdout.toString("utf8").split(/\r?\n/u).filter(Boolean)) {
        const parts = existingPath.split("/");
        const rootCollision = parts[0] && parts[0].toLowerCase() === "packs" && parts[0] !== "packs";
        const packCollision = parts[1] &&
          parts[1].toLowerCase() === targetPackId.toLowerCase() &&
          parts[1] !== targetPackId;
        const versionCollision = parts[1] === targetPackId && parts[2] &&
          parts[2].toLowerCase() === targetVersion.toLowerCase() &&
          parts[2] !== targetVersion;
        if (rootCollision || packCollision || versionCollision) {
          return {
            kind: "conflict",
            reason: `A case-colliding folder already exists at "${existingPath}".`,
            commitId: inspectCommit,
          };
        }
      }

      const existingFolderTree = await this.runGit(
        gitEnv,
        ["ls-tree", "-r", "--long", inspectCommit, "--", input.folderPath],
        { signal: input.signal },
      );
      const existingEntries = parseLsTreeOutput(existingFolderTree.stdout, input.folderPath);
      if (existingEntries.length === 0) {
        return {
          kind: "ready",
          reviewedTipOid: existingTip,
          startingCommitOid: existingTip ? null : inspectCommit,
        };
      }

      if (!existingTip) {
        return {
          kind: "conflict",
          reason: `The starting commit for new branch "${input.branch}" already contains "${input.folderPath}".`,
          commitId: inspectCommit,
        };
      }

      const outgoingMap = new Map(input.outgoingFiles.map((file) => [file.path, file.bytes]));
      if (existingEntries.length !== outgoingMap.size ||
          existingEntries.some((entry) => !outgoingMap.has(entry.envelopePath))) {
        return {
          kind: "conflict",
          reason: "This version is already published with different files. Select a different version.",
          commitId: existingTip,
        };
      }

      for (const entry of existingEntries) {
        if (entry.size !== outgoingMap.get(entry.envelopePath)!.byteLength) {
          return {
            kind: "conflict",
            reason: "This version is already published with different files. Select a different version.",
            commitId: existingTip,
          };
        }
      }

      const uniqueExistingEntries: Array<{ oid: string; size: number }> = [];
      const seenExistingOids = new Set<string>();
      for (const entry of existingEntries) {
        if (seenExistingOids.has(entry.oid)) continue;
        seenExistingOids.add(entry.oid);
        uniqueExistingEntries.push({ oid: entry.oid, size: entry.size });
      }
      for (const batch of batchBlobReads(uniqueExistingEntries)) {
        const blobs = await this.readBlobsSparse(
          gitEnv,
          input.remoteUrl,
          input.host,
          input.token,
          batch.map((entry) => entry.oid),
          input.signal,
        );
        for (const entry of existingEntries) {
          if (!blobs.has(entry.oid)) continue;
          const expectedBytes = Buffer.from(outgoingMap.get(entry.envelopePath)!);
          if (!blobs.get(entry.oid)!.equals(expectedBytes)) {
            return {
              kind: "conflict",
              reason: "This version is already published with different files. Select a different version.",
              commitId: existingTip,
            };
          }
        }
      }

      return { kind: "already-published", commitId: existingTip };
    });
  }

  private async verifyPublishedCommitOnRemote(input: {
    gitEnv: {
      repoDir: string;
      hooksDir: string;
      emptyConfigPath: string;
      indexPath: string;
    };
    remoteUrl: string;
    host: string;
    token: string;
    branch: string;
    commitOid: string;
    folderPath: string;
    outgoingFiles: ReadonlyArray<{ path: string; bytes: Uint8Array }>;
    signal?: AbortSignal | undefined;
  }): Promise<"published" | "not-published" | "unknown"> {
    try {
      const ls = await this.runGit(
        input.gitEnv,
        ["ls-remote", "--heads", input.remoteUrl, `refs/heads/${input.branch}`],
        { host: input.host, token: input.token, signal: input.signal },
      );
      const line = ls.stdout.toString("utf8").trim();
      if (!line) return "not-published";
      const remoteOid = line.split(/\s+/u)[0];
      if (!remoteOid) return "unknown";
      if (remoteOid === input.commitOid) return "published";

      await this.runGit(
        input.gitEnv,
        ["fetch", "--filter=blob:none", "--depth=1", input.remoteUrl, remoteOid],
        { host: input.host, token: input.token, signal: input.signal },
      );
      const tree = await this.runGit(
        input.gitEnv,
        ["ls-tree", "-r", "--long", remoteOid, "--", input.folderPath],
        { signal: input.signal },
      );
      const entries = parseLsTreeOutput(tree.stdout, input.folderPath);
      if (entries.length === 0) return "not-published";
      const outgoingMap = new Map(input.outgoingFiles.map((file) => [file.path, file.bytes]));
      if (entries.length !== outgoingMap.size) return "not-published";
      const uniqueEntries: Array<{ oid: string; size: number }> = [];
      const seenOids = new Set<string>();
      for (const entry of entries) {
        if (seenOids.has(entry.oid)) continue;
        seenOids.add(entry.oid);
        uniqueEntries.push({ oid: entry.oid, size: entry.size });
      }
      const blobs = new Map<string, Buffer>();
      for (const batch of batchBlobReads(uniqueEntries)) {
        const batchBlobs = await this.readBlobsSparse(
          input.gitEnv,
          input.remoteUrl,
          input.host,
          input.token,
          batch.map((entry) => entry.oid),
          input.signal,
        );
        for (const [key, value] of batchBlobs) blobs.set(key, value);
      }
      for (const entry of entries) {
        const expected = outgoingMap.get(entry.envelopePath);
        const actual = blobs.get(entry.oid);
        if (!expected || !actual || !actual.equals(Buffer.from(expected))) {
          return "not-published";
        }
      }
      return "published";
    } catch {
      return "unknown";
    }
  }

  private async readPreferences(): Promise<AccountPreferenceDocument> {
    try {
      const info = await lstat(this.preferencesPath);
      if (info.isSymbolicLink() || !info.isFile() || info.size > 1024 * 1024) {
        return { schemaVersion: 1, lastSelectedByRepo: {} };
      }
      const parsed = JSON.parse(await readFile(this.preferencesPath, "utf8")) as unknown;
      if (!parsed || typeof parsed !== "object" || (parsed as { schemaVersion?: unknown }).schemaVersion !== 1) {
        return { schemaVersion: 1, lastSelectedByRepo: {} };
      }
      const rawMap = (parsed as { lastSelectedByRepo?: unknown }).lastSelectedByRepo;
      if (!rawMap || typeof rawMap !== "object" || Array.isArray(rawMap)) {
        return { schemaVersion: 1, lastSelectedByRepo: {} };
      }
      const cleaned: Record<string, { host: string; account: string }> = {};
      for (const [repoKey, value] of Object.entries(rawMap as Record<string, unknown>)) {
        if (!value || typeof value !== "object") continue;
        const host = packExchangeGitHubHostSchema.safeParse((value as { host?: unknown }).host);
        const account = packExchangeGitHubAccountSchema.safeParse((value as { account?: unknown }).account);
        if (host.success && account.success) {
          cleaned[repoKey] = { host: host.data, account: account.data };
        }
      }
      return { schemaVersion: 1, lastSelectedByRepo: cleaned };
    } catch {
      return { schemaVersion: 1, lastSelectedByRepo: {} };
    }
  }

  private saveRepoPreference(
    host: string,
    owner: string,
    repository: string,
    account: string,
  ): Promise<void> {
    const run = this.preferenceQueue.then(async () => {
      const repoKey = `${host.toLowerCase()}/${owner}/${repository}`;
      const current = await this.readPreferences();
      const next: AccountPreferenceDocument = {
        schemaVersion: 1,
        lastSelectedByRepo: {
          ...current.lastSelectedByRepo,
          [repoKey]: { host, account },
        },
      };
      await mkdir(this.exchangeRoot, { recursive: true, mode: 0o700 });
      const canonicalRoot = await realpath(this.exchangeRoot);
      const rootInfo = await stat(canonicalRoot);
      if (!rootInfo.isDirectory()) return;
      const tempPath = `${this.preferencesPath}.${randomUUID()}.tmp`;
      await writeFile(tempPath, JSON.stringify(next, null, 2), { flag: "wx", mode: 0o600 });
      await rename(tempPath, this.preferencesPath);
    });
    this.preferenceQueue = run.catch(() => undefined);
    return run;
  }
}
