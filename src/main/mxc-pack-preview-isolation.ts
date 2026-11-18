import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type { Readable, Writable } from "node:stream";
import type {
  ContainerRequest,
  MxcProcess,
  ProbeOutput,
  SpawnOptions,
} from "@microsoft/mxc-sdk/v1";
import {
  type PackPreviewProcessLeaseV1,
  type PackPreviewProcessPipeV1,
} from "../shared/pack-preview-process.js";
import {
  packPreviewBindingSchemaV1,
  type PackPreviewBindingV1,
} from "../shared/pack-runtime.js";
import { packLimitsV1 } from "../shared/packs.js";
import { packPreviewHelperSwitchV1 } from "./pack-preview-dispatch.js";

export const packPreviewHelperIdentityV1 = "dist/main/pack-preview-helper.js";
export const packBuildWorkerIdentityV1 = "dist/main/pack-build-worker.js";
export type PackPreviewProcessIdentityV1 =
  | typeof packPreviewHelperIdentityV1
  | typeof packBuildWorkerIdentityV1;

export type PackPreviewIsolationFailureCodeV1 =
  | "sdk-unavailable"
  | "runtime-acceptance-pending"
  | "sdk-runtime-unsupported"
  | "enforcement-unverifiable"
  | "unsupported-backend"
  | "unsupported-mode"
  | "network-not-denied"
  | "loopback-not-denied"
  | "filesystem-not-confined"
  | "tree-not-owned"
  | "pipe-not-anonymous"
  | "stdio-unavailable"
  | "telemetry-required"
  | "probe-failed"
  | "unsupported-capability"
  | "inspection-unknown"
  | "cleanup-unconfirmed"
  | "stale-binding"
  | "cancelled";

export class PackPreviewIsolationUnavailableError extends Error {
  override name = "PackPreviewIsolationUnavailableError";

  constructor(
    readonly code: PackPreviewIsolationFailureCodeV1,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

export interface PackPreviewIsolationRequestV1 {
  binding: PackPreviewBindingV1;
  generation: number;
  signal: AbortSignal;
}

export interface PackPreviewIsolationPortV1 {
  ensureReady?(): Promise<void>;
  launch(request: PackPreviewIsolationRequestV1): Promise<PackPreviewProcessLeaseV1>;
}

export interface MxcOwnedHelperProcessPortV1 {
  readonly processId: number;
  readonly identity: string;
  readonly pipe: PackPreviewProcessPipeV1;
  readonly policy: MxcRequestedPolicyV1;
}

export interface MxcRequestedPolicyV1 {
  readonly basis: "sdk-request-and-platform-probe";
  readonly platform: NodeJS.Platform;
  readonly request: ContainerRequest;
  readonly probe: ProbeOutput;
  readonly spawnOptions: SpawnOptions;
  readonly appRuntimePaths: readonly string[];
  readonly executablePath: string;
  readonly entryIdentity?: PackPreviewProcessIdentityV1;
  processId: number;
  identity: string;
}

export interface MxcReviewedBackendPortV1 {
  ensureReady?(): Promise<void>;
  checkCapability?(): Promise<{ state: "supported" | "unsupported" | "failed"; reason: string }>;
  launchHelper(input: {
    helperIdentity: PackPreviewProcessIdentityV1;
    signal: AbortSignal;
  }): Promise<MxcOwnedHelperProcessPortV1>;
  inspectRequestedPolicy(
    process: MxcOwnedHelperProcessPortV1,
    signal: AbortSignal,
  ): Promise<MxcRequestedPolicyV1>;
  terminateTreeAndWait(process: MxcOwnedHelperProcessPortV1): Promise<boolean>;
}

export interface MxcPackPreviewRuntimePathsV1 {
  appRuntimePaths: readonly string[];
  helperAppDirectory: string;
  helperScriptPath: string;
  buildWorkerScriptPath?: string;
  appPackagePath?: string;
  appRuntimeDirectory?: string;
  executablePath: string;
  tempDirectory: string;
  systemRoot: string;
}

export function createPackPreviewHelperCommandV1(
  paths: Pick<MxcPackPreviewRuntimePathsV1, "executablePath" | "helperAppDirectory">,
): string {
  return [
    quoteWindowsArgument(paths.executablePath),
    quoteWindowsArgument(paths.helperAppDirectory),
    quoteWindowsArgument(packPreviewHelperSwitchV1),
  ].join(" ");
}

export function createPackBuildWorkerCommandV1(
  paths: Pick<MxcPackPreviewRuntimePathsV1, "executablePath" | "buildWorkerScriptPath">,
): string {
  if (!paths.buildWorkerScriptPath) {
    throw new PackPreviewIsolationUnavailableError("unsupported-capability", "The fixed Pack build worker is not packaged.");
  }
  return [
    quoteWindowsArgument(paths.executablePath),
    "--preserve-symlinks",
    "--preserve-symlinks-main",
    quoteWindowsArgument(paths.buildWorkerScriptPath),
  ].join(" ");
}

export function createMxcPackPreviewRequestV1(
  command: string,
  paths: MxcPackPreviewRuntimePathsV1,
  scratchDirectory: string,
  nodeMode = false,
): ContainerRequest {
  const runtimePaths = paths.appRuntimePaths.map((path) => resolve(path));
  const executablePath = resolve(paths.executablePath);
  const scratchPath = resolve(scratchDirectory);
  if (!command || runtimePaths.length === 0 || runtimePaths.some((path) => !path) ||
      !executablePath || !scratchPath || !paths.systemRoot) {
    throw new PackPreviewIsolationUnavailableError("filesystem-not-confined", "The MXC runtime paths are incomplete.");
  }
  if (dirname(scratchPath) !== resolve(paths.tempDirectory)) {
    throw new PackPreviewIsolationUnavailableError("filesystem-not-confined", "The MXC scratch path is outside its owned temporary directory.");
  }
  const environment: Record<string, string> = {
    SystemRoot: paths.systemRoot,
    TEMP: scratchPath,
    TMP: scratchPath,
    USERPROFILE: scratchPath,
    APPDATA: scratchPath,
    LOCALAPPDATA: scratchPath,
  };
  if (nodeMode) {
    if (!paths.appPackagePath || !paths.appRuntimeDirectory ||
        resolve(paths.appRuntimeDirectory) !== runtimePaths[0]) {
      throw new PackPreviewIsolationUnavailableError("unsupported-capability", "The Pack build worker runtime paths are not configured.");
    }
    environment.ELECTRON_RUN_AS_NODE = "1";
    environment.DEMO_CREATOR_APP_PACKAGE_PATH = resolve(paths.appPackagePath);
    environment.DEMO_CREATOR_APP_RUNTIME_DIRECTORY = resolve(paths.appRuntimeDirectory);
  }
  return {
    command,
    containment: {
      type: "processcontainer",
      config: { learningMode: false, capabilities: [] },
    },
    filesystem: {
      readonlyPaths: [...new Set([...runtimePaths, executablePath])],
      readwritePaths: [scratchPath],
      clearPolicyOnExit: true,
    },
    network: {
      egress: { default: "deny" },
      ingress: { default: "deny", hostLoopback: "deny" },
    },
    ui: { disable: false, clipboard: "none", allowInputInjection: false },
    timeoutMs: nodeMode ? packLimitsV1.buildDeadlineMs : packLimitsV1.previewDeadlineMs,
    workingDirectory: scratchPath,
    environment,
    inheritDefaultEnvironment: false,
  };
}

type MxcProcessHandleV1 = Pick<
  MxcProcess,
  "id" | "standardInput" | "standardOutput" | "warnings" | "kill" | "wait" | "dispose"
>;

interface MxcSdkPortV1 {
  getPlatformSupport(): { isSupported: boolean };
  probe(request: ContainerRequest): ProbeOutput;
  spawn(request: ContainerRequest, options: SpawnOptions): Promise<MxcProcessHandleV1>;
}

interface MxcOwnedProcessRecordV1 {
  readonly process: MxcProcessHandleV1;
  readonly scratchDirectory: string;
  readonly owner?: MxcOwnedHelperProcessPortV1;
  terminated: boolean;
}

export interface MxcSdkPackPreviewBackendOptionsV1 {
  getRuntimePaths(): MxcPackPreviewRuntimePathsV1;
  runtimeAcceptance: "pending" | "accepted";
  helperIdentity?: PackPreviewProcessIdentityV1;
  platform?: NodeJS.Platform;
  nodeVersion?: string;
  loadSdk?: () => Promise<MxcSdkPortV1>;
  makeScratchDirectory?: (parent: string) => Promise<string>;
  removeScratchDirectory?: (path: string) => Promise<void>;
}

export class MxcSdkPackPreviewBackend implements MxcReviewedBackendPortV1 {
  private readonly records = new WeakMap<object, MxcOwnedProcessRecordV1>();
  private orphan: MxcOwnedProcessRecordV1 | undefined;
  private launching = false;
  private readonly platform: NodeJS.Platform;
  private readonly nodeVersion: string;
  private readonly loadSdk: () => Promise<MxcSdkPortV1>;
  private readonly makeScratchDirectory: (parent: string) => Promise<string>;
  private readonly removeScratchDirectory: (path: string) => Promise<void>;
  private orphanScratch: string | undefined;
  private readonly helperIdentity: PackPreviewProcessIdentityV1;

  constructor(private readonly options: MxcSdkPackPreviewBackendOptionsV1) {
    this.platform = options.platform ?? process.platform;
    this.nodeVersion = options.nodeVersion ?? process.versions.node;
    this.loadSdk = options.loadSdk ?? (async () => import("@microsoft/mxc-sdk/v1"));
    this.makeScratchDirectory = options.makeScratchDirectory ??
      ((parent) => mkdtemp(join(parent, "demo-creator-pack-preview-")));
    this.removeScratchDirectory = options.removeScratchDirectory ??
      ((path) => rm(path, { recursive: true, force: true }));
    this.helperIdentity = options.helperIdentity ?? packPreviewHelperIdentityV1;
  }

  async ensureReady(): Promise<void> {
    if (this.launching) {
      throw new PackPreviewIsolationUnavailableError("inspection-unknown", "An MXC process launch is already active.");
    }
    this.launching = true;
    try {
      await this.cleanOrphans();
    } finally {
      this.launching = false;
    }
  }

  async launchHelper(input: {
    helperIdentity: PackPreviewProcessIdentityV1;
    signal: AbortSignal;
  }): Promise<MxcOwnedHelperProcessPortV1> {
    if (this.options.runtimeAcceptance !== "accepted") {
      throw new PackPreviewIsolationUnavailableError(
        "runtime-acceptance-pending",
        "MXC preview launch remains disabled until runtime acceptance is complete.",
      );
    }

    if (this.platform !== "win32") {
      throw new PackPreviewIsolationUnavailableError("unsupported-backend", "MXC processcontainer preview requires Windows.");
    }
    if (!supportsMxcWindowsStdio(this.nodeVersion)) {
      throw new PackPreviewIsolationUnavailableError(
        "sdk-runtime-unsupported",
        "The MXC SDK requires Node.js 24.21 or later in the 24.x line, or 26.8 or later in the 26.x line for Windows stdio.",
      );
    }
    if (input.signal.aborted) {
      throw new PackPreviewIsolationUnavailableError("cancelled", "The Pack preview launch was cancelled.");
    }
    if (this.launching) {
      throw new PackPreviewIsolationUnavailableError("inspection-unknown", "An MXC process launch is already active.");
    }
    this.launching = true;
    let scratchDirectory: string | undefined;
    let process: MxcProcessHandleV1 | undefined;
    let record: MxcOwnedProcessRecordV1 | undefined;
    try {
      await this.cleanOrphans();
      if (input.signal.aborted) throw new PackPreviewIsolationUnavailableError("cancelled", "The Pack preview launch was cancelled.");
      const paths = this.options.getRuntimePaths();
      const tempDirectory = resolve(paths.tempDirectory);
      const appRuntimeRoot = paths.appRuntimePaths[0];
      const entryPath = input.helperIdentity === packBuildWorkerIdentityV1
        ? paths.buildWorkerScriptPath
        : paths.helperScriptPath;
      if (!appRuntimeRoot || !entryPath ||
          resolve(entryPath) !== resolve(appRuntimeRoot, input.helperIdentity)) {
        throw new PackPreviewIsolationUnavailableError("unsupported-capability", "The MXC helper path does not match the private helper entry.");
      }
      scratchDirectory = await this.makeScratchDirectory(tempDirectory);
      if (dirname(resolve(scratchDirectory)) !== tempDirectory) {
        throw new PackPreviewIsolationUnavailableError("filesystem-not-confined", "MXC created scratch space outside its owned temporary directory.");
      }
      const nodeMode = input.helperIdentity === packBuildWorkerIdentityV1;
      const command = nodeMode ? createPackBuildWorkerCommandV1(paths) : createPackPreviewHelperCommandV1(paths);
      const request = createMxcPackPreviewRequestV1(command, paths, scratchDirectory, nodeMode);
      const sdk = await this.loadSdk();
      if (input.signal.aborted) throw new PackPreviewIsolationUnavailableError("cancelled", "The Pack preview launch was cancelled.");
      if (!sdk.getPlatformSupport().isSupported) {
        throw new PackPreviewIsolationUnavailableError("unsupported-backend", "The MXC SDK does not support this host.");
      }
      const probe = sdk.probe(request);
      this.requireProbe(probe);
      if (input.signal.aborted) throw new PackPreviewIsolationUnavailableError("cancelled", "The Pack preview launch was cancelled.");
      const spawnOptions: SpawnOptions = { telemetry: { enabled: false } };
      process = await sdk.spawn(request, spawnOptions);
      if (process.warnings.length > 0) {
        record = { process, scratchDirectory, terminated: false };
        this.orphan = record;
        if (!await this.terminateRecord(record)) {
          throw new PackPreviewIsolationUnavailableError("cleanup-unconfirmed", "The warned MXC process may still be running.");
        }
        throw new PackPreviewIsolationUnavailableError("unsupported-capability", "The MXC process reported a launch warning.");
      }
      const processId = process.id;
      const identity = randomUUID();
      const stdout = process.standardOutput;
      const stdin = process.standardInput;
      const policy: MxcRequestedPolicyV1 = {
        basis: "sdk-request-and-platform-probe",
        platform: this.platform,
        request,
        probe,
        spawnOptions,
        appRuntimePaths: paths.appRuntimePaths.map((path) => resolve(path)),
        executablePath: paths.executablePath,
        entryIdentity: input.helperIdentity,
        processId,
        identity,
      };
      const owner = makeMxcProcessPort(process, policy, stdin, stdout);
      record = { process, scratchDirectory, owner, terminated: false };
      this.records.set(owner, record);
      if (!Number.isSafeInteger(processId) || processId < 1 || !stdout || !stdin) {
        if (!await this.terminateRecord(record)) {
          throw new PackPreviewIsolationUnavailableError("cleanup-unconfirmed", "The incomplete MXC process may still be running.");
        }
        throw new PackPreviewIsolationUnavailableError("stdio-unavailable", "MXC did not provide the required standard input and output pipes.");
      }
      return owner;
    } catch (error) {
      if (record) {
        if (!record.terminated && !await this.terminateRecord(record)) {
          throw new PackPreviewIsolationUnavailableError("cleanup-unconfirmed", "The rejected MXC process may still be running.");
        }
      } else if (process && scratchDirectory) {
        record = { process, scratchDirectory, terminated: false };
        this.orphan = record;
        if (!await this.terminateRecord(record)) {
          throw new PackPreviewIsolationUnavailableError("cleanup-unconfirmed", "The rejected MXC process may still be running.");
        }
      } else if (scratchDirectory) {
        try {
          await this.removeScratchDirectory(scratchDirectory);
        } catch {
          this.orphanScratch = scratchDirectory;
          throw new PackPreviewIsolationUnavailableError("cleanup-unconfirmed", "The unused MXC scratch directory could not be removed.");
        }
      }
      if (error instanceof PackPreviewIsolationUnavailableError) throw error;
      throw new PackPreviewIsolationUnavailableError("sdk-unavailable", "The MXC SDK could not prepare the process-container preview.");
    } finally {
      this.launching = false;
    }
  }

  async checkCapability(): Promise<{ state: "supported" | "unsupported" | "failed"; reason: string }> {
    if (this.platform !== "win32") {
      return { state: "unsupported", reason: "MXC processcontainer preview is supported only on Windows." };
    }
    if (!supportsMxcWindowsStdio(this.nodeVersion)) {
      return {
        state: "unsupported",
        reason: "The app's embedded Node.js runtime does not meet the MXC Windows stdio requirement.",
      };
    }
    if (this.launching) {
      return { state: "failed", reason: "An MXC process launch is already active." };
    }
    this.launching = true;
    try {
      let scratchDirectory: string | undefined;
      let result: { state: "supported" | "unsupported" | "failed"; reason: string };
      try {
        await this.cleanOrphans();
        const paths = this.options.getRuntimePaths();
        scratchDirectory = await this.makeScratchDirectory(resolve(paths.tempDirectory));
        const nodeMode = this.helperIdentity === packBuildWorkerIdentityV1;
        const request = createMxcPackPreviewRequestV1(
          nodeMode ? createPackBuildWorkerCommandV1(paths) : createPackPreviewHelperCommandV1(paths),
          paths,
          scratchDirectory,
          nodeMode,
        );
        const sdk = await this.loadSdk();
        if (!sdk.getPlatformSupport().isSupported) {
          result = { state: "unsupported", reason: "The MXC SDK does not support this host." };
        } else {
          const probe = sdk.probe(request);
          this.requireProbe(probe);
          result = {
            state: "supported",
            reason: this.options.runtimeAcceptance === "pending"
              ? "MXC requested; capability checked. Runtime acceptance is pending."
              : "MXC requested; capability checked.",
          };
        }
      } catch (error) {
        const reason = error instanceof PackPreviewIsolationUnavailableError
          ? error.message
          : "The MXC capability check failed.";
        result = { state: "failed", reason };
      }
      if (scratchDirectory) {
        try { await this.removeScratchDirectory(scratchDirectory); }
        catch {
          this.orphanScratch = scratchDirectory;
          result = { state: "failed", reason: "The MXC capability check could not remove its scratch directory." };
        }
      }
      return result;
    } finally {
      this.launching = false;
    }
  }

  async inspectRequestedPolicy(
    process: MxcOwnedHelperProcessPortV1,
    signal: AbortSignal,
  ): Promise<MxcRequestedPolicyV1> {
    if (signal.aborted) throw new PackPreviewIsolationUnavailableError("cancelled", "The Pack preview launch was cancelled.");
    return process.policy;
  }

  async terminateTreeAndWait(process: MxcOwnedHelperProcessPortV1): Promise<boolean> {
    const record = this.records.get(process);
    if (!record) return false;
    return this.terminateRecord(record);
  }

  private async cleanOrphans(): Promise<void> {
    if (this.orphan && !await this.terminateRecord(this.orphan)) {
      throw new PackPreviewIsolationUnavailableError(
        "cleanup-unconfirmed",
        "A previous MXC process may still be running.",
      );
    }
    if (this.orphanScratch) {
      try {
        await this.removeScratchDirectory(this.orphanScratch);
        this.orphanScratch = undefined;
      } catch {
        throw new PackPreviewIsolationUnavailableError("cleanup-unconfirmed", "A previous MXC scratch directory could not be removed.");
      }
    }
  }

  private requireProbe(probe: ProbeOutput): void {
    if (probe.error || !probe.tier || probe.warnings.length > 0) {
      throw new PackPreviewIsolationUnavailableError("probe-failed", "The MXC request probe failed or reported a tier warning.");
    }
    if (probe.tier === "appcontainer-dacl" || probe.needsDaclAugmentation) {
      throw new PackPreviewIsolationUnavailableError(
        "unsupported-capability",
        "The MXC request requires DACL augmentation instead of a supported processcontainer tier.",
      );
    }
  }

  private async terminateRecord(record: MxcOwnedProcessRecordV1): Promise<boolean> {
    if (!record.terminated) {
      try {
        record.process.kill();
        const result = await record.process.wait();
        if (result.timedOut) {
          this.orphan = record;
          return false;
        }
        record.terminated = true;
        record.process.dispose();
      } catch {
        this.orphan = record;
        return false;
      }
    }
    try {
      await this.removeScratchDirectory(record.scratchDirectory);
      if (this.orphan === record) this.orphan = undefined;
      return true;
    } catch {
      this.orphan = record;
      return false;
    }
  }
}

export function supportsMxcWindowsStdio(version: string): boolean {
  const [major, minor] = version.replace(/^v/, "").split(".").map(Number);
  return minor !== undefined && ((major === 24 && minor >= 21) || (major === 26 && minor >= 8));
}

export function quoteWindowsArgument(value: string): string {
  let quoted = '"';
  let backslashes = 0;
  for (const character of value) {
    if (character === "\\") {
      backslashes += 1;
    } else if (character === '"') {
      quoted += "\\".repeat(backslashes * 2 + 1) + '"';
      backslashes = 0;
    } else {
      quoted += "\\".repeat(backslashes) + character;
      backslashes = 0;
    }
  }
  return quoted + "\\".repeat(backslashes * 2) + '"';
}

function makeMxcProcessPort(
  process: MxcProcessHandleV1,
  policy: MxcRequestedPolicyV1,
  stdin: Writable | null,
  stdout: Readable | null,
): MxcOwnedHelperProcessPortV1 {
  let pipeOpen = true;
  const stdoutIterator = stdout?.[Symbol.asyncIterator]();
  const pipe: PackPreviewProcessPipeV1 = Object.freeze({
    read: (signal: AbortSignal) => {
      if (!pipeOpen || !stdoutIterator) return Promise.reject(new Error("The MXC standard output pipe is closed."));
      return readFromMxc(stdoutIterator, signal);
    },
    write: (bytes: Uint8Array, signal: AbortSignal) => {
      if (!pipeOpen || !stdin) return Promise.reject(new Error("The MXC standard input pipe is closed."));
      return writeToMxc(stdin, bytes, signal);
    },
    close: async () => {
      if (!pipeOpen) return;
      pipeOpen = false;
      stdin?.end();
    },
  });
  return Object.freeze({ processId: process.id, identity: policy.identity, pipe, policy });
}

function readFromMxc(iterator: AsyncIterator<Uint8Array>, signal: AbortSignal): Promise<Uint8Array | null> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (action: () => void) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      action();
    };
    const onAbort = () => finish(() => reject(makeAbortError()));
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener("abort", onAbort, { once: true });
    void iterator.next().then(
      (result) => finish(() => resolve(result.done ? null : Uint8Array.from(result.value))),
      (error: unknown) => finish(() => reject(error)),
    );
  });
}

function writeToMxc(stream: Writable, bytes: Uint8Array, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (action: () => void) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      stream.off("error", onError);
      action();
    };
    const onAbort = () => finish(() => reject(makeAbortError()));
    const onError = (error: Error) => finish(() => reject(error));
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener("abort", onAbort, { once: true });
    stream.once("error", onError);
    try {
      stream.write(bytes, (error?: Error | null) => {
        finish(() => error ? reject(error) : resolve());
      });
    } catch (error) {
      finish(() => reject(error));
    }
  });
}

function makeAbortError(): Error {
  const error = new Error("The MXC process pipe operation was aborted.");
  error.name = "AbortError";
  return error;
}

export class MxcPackPreviewIsolation implements PackPreviewIsolationPortV1 {
  private orphan: MxcOwnedHelperProcessPortV1 | undefined;
  private activeProcess: MxcOwnedHelperProcessPortV1 | undefined;
  private launching = false;
  private readonly usedProcessHandles = new WeakSet<object>();

  constructor(
    private readonly backend?: MxcReviewedBackendPortV1,
    private readonly helperIdentity: PackPreviewProcessIdentityV1 = packPreviewHelperIdentityV1,
  ) {}

  async ensureReady(): Promise<void> {
    if (this.launching) {
      throw new PackPreviewIsolationUnavailableError("inspection-unknown", "A Pack preview process lease is already active.");
    }
    this.launching = true;
    try {
      await this.prepareLaunch();
    } finally {
      this.launching = false;
    }
  }

  async launch(request: PackPreviewIsolationRequestV1): Promise<PackPreviewProcessLeaseV1> {
    const binding = packPreviewBindingSchemaV1.parse(request.binding);
    if (!Number.isSafeInteger(request.generation) || request.generation < 1) {
      throw new PackPreviewIsolationUnavailableError("stale-binding", "The Pack preview generation is invalid.");
    }
    if (request.signal.aborted) {
      throw new PackPreviewIsolationUnavailableError("cancelled", "The Pack preview launch was cancelled.");
    }
    if (this.launching) {
      throw new PackPreviewIsolationUnavailableError("inspection-unknown", "A Pack preview process lease is already active.");
    }
    this.launching = true;
    let process: MxcOwnedHelperProcessPortV1 | undefined;
    try {
      await this.prepareLaunch();
      if (!this.backend) {
        throw new PackPreviewIsolationUnavailableError(
          "enforcement-unverifiable",
          "A verified MXC Windows process-container backend is unavailable.",
        );
      }
      if (request.signal.aborted) {
        throw new PackPreviewIsolationUnavailableError("cancelled", "The Pack preview launch was cancelled.");
      }
      process = await this.backend.launchHelper({
        helperIdentity: this.helperIdentity,
        signal: request.signal,
      });
      if (this.usedProcessHandles.has(process)) {
        process = undefined;
        throw new PackPreviewIsolationUnavailableError(
          "inspection-unknown",
          "The MXC backend reused a process handle from an earlier preview lease.",
        );
      }
      this.usedProcessHandles.add(process);
      if (request.signal.aborted) throw new PackPreviewIsolationUnavailableError("cancelled", "The Pack preview launch was cancelled.");
      const policy = await this.backend.inspectRequestedPolicy(process, request.signal);
      this.requireRequestedPolicy(policy, process);
      if (request.signal.aborted) throw new PackPreviewIsolationUnavailableError("cancelled", "The Pack preview launch was cancelled.");
      this.activeProcess = process;
      const identity = randomUUID();
      let closing: Promise<boolean> | undefined;
      let pipeOpen = true;
      const pipe: PackPreviewProcessPipeV1 = Object.freeze({
        read: (signal: AbortSignal) => {
          if (!pipeOpen) return Promise.reject(new Error("The Pack preview process lease is closed."));
          return process!.pipe.read(signal);
        },
        write: (bytes: Uint8Array, signal: AbortSignal) => {
          if (!pipeOpen) return Promise.reject(new Error("The Pack preview process lease is closed."));
          return process!.pipe.write(bytes, signal);
        },
        close: async () => {
          if (!pipeOpen) return;
          pipeOpen = false;
          await process!.pipe.close();
        },
      });
      return Object.freeze({
        binding: Object.freeze({ ...binding }),
        generation: request.generation,
        identity,
        pipe,
        terminateAndWait: () => {
          if (!closing) {
            const attempt = (async () => {
              try { await pipe.close(); } catch { /* Continue whole-tree termination. */ }
              let confirmed = false;
              try { confirmed = await this.backend!.terminateTreeAndWait(process!); } catch { /* Fail closed below. */ }
              if (!confirmed) this.orphan = process;
              else {
                if (this.orphan === process) this.orphan = undefined;
                if (this.activeProcess === process) this.activeProcess = undefined;
              }
              return confirmed;
            })();
            closing = attempt;
            void attempt.then((confirmed) => {
              if (!confirmed && closing === attempt) closing = undefined;
            });
          }
          return closing;
        },
      });
    } catch (error) {
      if (process && !await this.terminate(process)) {
        this.orphan = process;
        throw new PackPreviewIsolationUnavailableError(
          "cleanup-unconfirmed",
          "The rejected Pack preview process tree did not confirm termination.",
        );
      }
      if (error instanceof PackPreviewIsolationUnavailableError) throw error;
      throw new PackPreviewIsolationUnavailableError(
        "inspection-unknown",
        "The MXC backend did not provide verifiable enforcement evidence.",
      );
    } finally {
      this.launching = false;
    }
  }

  private async prepareLaunch(): Promise<void> {
    if (this.orphan && !await this.cleanOrphan()) {
      throw new PackPreviewIsolationUnavailableError(
        "cleanup-unconfirmed",
        "The previous Pack preview may still be running.",
      );
    }
    if (this.activeProcess) {
      throw new PackPreviewIsolationUnavailableError("inspection-unknown", "A Pack preview process lease is already active.");
    }
    await this.backend?.ensureReady?.();
  }

  private requireRequestedPolicy(
    policy: MxcRequestedPolicyV1,
    process: MxcOwnedHelperProcessPortV1,
  ): void {
    if (!policy || policy.platform !== "win32" ||
        policy.basis !== "sdk-request-and-platform-probe" ||
        policy.request.containment?.type !== "processcontainer") {
      throw new PackPreviewIsolationUnavailableError("unsupported-backend", "The MXC backend is not processcontainer.");
    }
    const containment = policy.request.containment;
    const config = containment.config;
    if (!config || Object.getPrototypeOf(config) !== Object.prototype ||
        config.learningMode !== false || !Array.isArray(config.capabilities) ||
        config.capabilities.length !== 0 ||
        Reflect.ownKeys(config).some((key) => key !== "learningMode" && key !== "capabilities")) {
      throw new PackPreviewIsolationUnavailableError("unsupported-mode", "The MXC request does not match the Pack process-container policy.");
    }
    if (policy.spawnOptions.telemetry?.enabled !== false) {
      throw new PackPreviewIsolationUnavailableError("telemetry-required", "The MXC runtime requires telemetry.");
    }
    const network = policy.request.network;
    if (network?.egress?.default !== "deny" || network.egress.allow?.length ||
        network.ingress?.default !== "deny" ||
        network.runtimeConfig !== undefined || containment.config?.network?.allowedProxyPeer !== undefined) {
      throw new PackPreviewIsolationUnavailableError("network-not-denied", "The MXC request does not deny external egress and inbound access.");
    }
    if (network.ingress.hostLoopback !== "deny") {
      throw new PackPreviewIsolationUnavailableError("loopback-not-denied", "The MXC request does not deny host-loopback access.");
    }
    if (!policy.probe || policy.probe.error || !policy.probe.tier ||
        policy.probe.warnings.length > 0 || policy.probe.tier === "appcontainer-dacl" ||
        policy.probe.needsDaclAugmentation) {
      throw new PackPreviewIsolationUnavailableError("probe-failed", "The MXC request probe did not select a supported processcontainer tier.");
    }
    const filesystem = policy.request.filesystem;
    const scratchDirectory = policy.request.workingDirectory;
    const readwritePath = filesystem?.readwritePaths?.[0];
    const readonlyPaths = filesystem?.readonlyPaths;
    const allowedReadonlyPaths = new Set([...policy.appRuntimePaths, resolve(policy.executablePath)]);
    if (!filesystem || !scratchDirectory ||
        filesystem.readwritePaths?.length !== 1 ||
        !readwritePath ||
        resolve(readwritePath) !== resolve(scratchDirectory) ||
        !readonlyPaths ||
        readonlyPaths.length !== allowedReadonlyPaths.size ||
        readonlyPaths.some((path) => !allowedReadonlyPaths.has(resolve(path))) ||
        filesystem.clearPolicyOnExit !== true ||
        policy.request.inheritDefaultEnvironment !== false) {
      throw new PackPreviewIsolationUnavailableError("filesystem-not-confined", "The MXC request does not confine files to runtime and scratch paths.");
    }
    if (policy.request.ui?.disable !== false ||
        policy.request.ui.clipboard !== "none" ||
        policy.request.ui.allowInputInjection !== false) {
      throw new PackPreviewIsolationUnavailableError("unsupported-capability", "The MXC request does not keep clipboard and input access denied.");
    }
    const expectedDeadline = policy.entryIdentity === packBuildWorkerIdentityV1
      ? packLimitsV1.buildDeadlineMs
      : packLimitsV1.previewDeadlineMs;
    if (policy.request.timeoutMs !== expectedDeadline) {
      throw new PackPreviewIsolationUnavailableError("tree-not-owned", "The MXC process lifetime does not match its operation deadline.");
    }
    if (!Number.isSafeInteger(process.processId) || process.processId < 1 ||
        policy.processId !== process.processId || policy.identity !== process.identity ||
        typeof process.identity !== "string" || process.identity.length === 0 ||
        !process.pipe || typeof process.pipe.read !== "function" ||
        typeof process.pipe.write !== "function" || typeof process.pipe.close !== "function") {
      throw new PackPreviewIsolationUnavailableError("inspection-unknown", "The MXC request review does not match the launched helper.");
    }
  }

  private async terminate(process: MxcOwnedHelperProcessPortV1): Promise<boolean> {
    try {
      return await this.backend!.terminateTreeAndWait(process);
    } catch {
      return false;
    }
  }

  private async cleanOrphan(): Promise<boolean> {
    if (!this.orphan) return true;
    if (!await this.terminate(this.orphan)) return false;
    if (this.activeProcess === this.orphan) this.activeProcess = undefined;
    this.orphan = undefined;
    return true;
  }
}
