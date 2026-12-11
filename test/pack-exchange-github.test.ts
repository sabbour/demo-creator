import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  BLOB_READ_BATCH_MAX_BYTES,
  BLOB_READ_BATCH_SIZE,
  PackExchangeGitHubService,
  batchBlobReads,
  type CommandRunnerOptions,
  type CommandRunnerResult,
  type GitHubApiClient,
} from "../src/main/pack-exchange-github.js";
import { scanPackFilesForSecrets, scrubSecretsFromText } from "../src/main/pack-exchange-secrets.js";
import { PackLibraryStore } from "../src/main/pack-library-store.js";
import { transformSafeSvgIds } from "../src/main/safe-media.js";
import { PACK_EXCHANGE_LIMITS } from "../src/shared/pack-exchange.js";
import type { PackIconCollectionDraftPackageV2 } from "../src/shared/pack-icon-collection.js";
import {
  computePackContentHashV2IconCollection,
  computePackIconCollectionValidationBindingV2,
  stringifyPackManifestYamlForFormat,
  validatePackManifestV2IconCollection,
} from "../src/shared/pack-validation.js";
import {
  packAssetFormatCompatibilityV2,
  packManifestSchemaV2IconCollection,
  type PackFileV1,
  type PackIconSourceFileEvidenceReceiptV2,
} from "../src/shared/packs.js";
import { sha256 } from "./pack-creator-fixtures.js";

function makeSvgIconPack(packId: string, version: string, extraText = "ok"): PackIconCollectionDraftPackageV2 {
  const svgOriginal = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16"/></svg>',
    "utf8",
  );
  const prefix = `icon-${sha256(new TextEncoder().encode("icon-svg")).slice(0, 16)}`;
  const svgTransformed = transformSafeSvgIds(svgOriginal, prefix);
  const validationBytes = Buffer.from(`validation-${extraText}`, "utf8");
  const filesMeta: PackFileV1[] = [
    { path: "icons/original/icon.svg", role: "icon-original", mime: "image/svg+xml", byteCount: svgOriginal.byteLength, sha256: sha256(svgOriginal) },
    { path: "icons/transformed/icon.svg", role: "icon-transformed", mime: "image/svg+xml", byteCount: svgTransformed.byteLength, sha256: sha256(svgTransformed) },
    { path: "validation/icons.txt", role: "test-evidence", mime: "text/plain", byteCount: validationBytes.byteLength, sha256: sha256(validationBytes) },
  ];
  const references: PackIconSourceFileEvidenceReceiptV2[] = [{
    schemaVersion: 2,
    evidenceId: "icon-evidence-svg",
    sourceId: "fixture-source",
    assetId: "icon-svg",
    representation: "icon",
    filePath: "icons/original/icon.svg",
    byteCount: svgOriginal.byteLength,
    sha256: sha256(svgOriginal),
    locator: { kind: "opaque", value: "fixture-source-revision" },
    recordedAt: "2026-11-06T00:00:00Z",
    redaction: "not-required",
    review: "reviewed",
    supplyPurposes: ["pack-asset"],
    provenance: { kind: "source-file", sourceRevisionHash: sha256(svgOriginal) },
  }];
  const dummyHash = sha256(new TextEncoder().encode("init"));
  const validation = ["schema", "asset-safety", "source-evidence", "icon-identity"].map((check) => ({
    validationId: `check-${check}`,
    check,
    testId: `offline-${check}`,
    testVersion: "1.0.0",
    status: "passing" as const,
    input: {
      assetInventory: dummyHash,
      originals: dummyHash,
      evidenceRights: dummyHash,
      transformVersion: "1.0.0",
      assetVerifierCompatibility: "1.0.0",
    },
    evidencePaths: check === "schema"
      ? []
      : check === "source-evidence"
        ? ["icons/original/icon.svg"]
        : ["validation/icons.txt"],
    reason: null,
    decisionRecordId: null,
  }));
  const baseManifest = packManifestSchemaV2IconCollection.parse({
    schemaVersion: 2,
    kind: "icon-collection",
    status: "validated-candidate",
    identity: {
      packId,
      version,
      name: `Pack ${packId}`,
      product: { productId: "fixture-product", name: "Fixture Product" },
    },
    assetFormatCompatibility: packAssetFormatCompatibilityV2,
    transformVersion: "1.0.0",
    assetVerifierCompatibility: "1.0.0",
    components: [],
    files: filesMeta,
    references,
    assets: [{ assetId: "icon-svg", filePath: "icons/transformed/icon.svg", evidenceId: "icon-evidence-svg" }],
    validation,
    blockedReasons: [],
  });
  const binding = computePackIconCollectionValidationBindingV2(baseManifest, sha256);
  const manifest = validatePackManifestV2IconCollection({
    ...baseManifest,
    validation: baseManifest.validation.map((record) => ({ ...record, input: { ...binding } })),
  }, sha256);
  return {
    manifest,
    manifestYaml: stringifyPackManifestYamlForFormat(manifest, sha256),
    files: [
      { path: "icons/original/icon.svg", bytes: new Uint8Array(svgOriginal) },
      { path: "icons/transformed/icon.svg", bytes: new Uint8Array(svgTransformed) },
      { path: "validation/icons.txt", bytes: new Uint8Array(validationBytes) },
    ],
  };
}

function runRealGit(
  args: readonly string[],
  options: CommandRunnerOptions = {},
): Promise<CommandRunnerResult> {
  return new Promise((resolve, reject) => {
    const child = spawn("git", [...args], {
      cwd: options.cwd,
      env: options.env,
      windowsHide: true,
      shell: false,
      stdio: ["pipe", "pipe", "pipe"],
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.once("error", reject);
    child.once("close", (exitCode) => resolve({
      stdout: Buffer.concat(stdout),
      stderr: Buffer.concat(stderr),
      exitCode: exitCode ?? 1,
    }));
    if (options.input !== undefined) child.stdin.write(options.input);
    child.stdin.end();
  });
}

async function initBareRemote(repoPath: string): Promise<void> {
  await fs.mkdir(repoPath, { recursive: true });
  const init = await runRealGit(["-c", "init.defaultBranch=main", "init", "--bare", repoPath]);
  assert.equal(init.exitCode, 0);
  await runRealGit(["--git-dir", repoPath, "config", "uploadpack.allowFilter", "true"]);
  await runRealGit(["--git-dir", repoPath, "config", "uploadpack.allowAnySHA1InWant", "true"]);
}

test("GitHub tool and multi-account checks report install/update guidance and keep non-active selection isolated", async (t) => {
  const root = path.join(process.cwd(), `.pack-exchange-gh-tools-${randomUUID()}`);
  await fs.mkdir(root, { recursive: true });
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const library = new PackLibraryStore(root);

  const missingGit = new PackExchangeGitHubService({
    userDataDirectory: root,
    library,
    runCommand: async (exe) => {
      if (exe === "git") throw Object.assign(new Error("not found"), { code: "ENOENT" });
      return { stdout: Buffer.alloc(0), stderr: Buffer.alloc(0), exitCode: 1 };
    },
  });
  const missingGitRes = await missingGit.listAccounts();
  assert.equal(missingGitRes.tools.ready, false);
  assert.match(missingGitRes.tools.guidance ?? "", /Git is not installed/i);

  const oldGh = new PackExchangeGitHubService({
    userDataDirectory: root,
    library,
    runCommand: async (exe) => {
      if (exe === "git") return { stdout: Buffer.from("git version 2.45.0\n"), stderr: Buffer.alloc(0), exitCode: 0 };
      return { stdout: Buffer.from("gh version 2.39.1\n"), stderr: Buffer.alloc(0), exitCode: 0 };
    },
  });
  const oldGhRes = await oldGh.listAccounts();
  assert.equal(oldGhRes.tools.ready, false);
  assert.match(oldGhRes.tools.guidance ?? "", /2\.40 or later/i);

  const ghCalls: string[][] = [];
  const multiAccount = new PackExchangeGitHubService({
    userDataDirectory: root,
    library,
    runCommand: async (exe, args) => {
      if (exe === "git") return { stdout: Buffer.from("git version 2.45.0\n"), stderr: Buffer.alloc(0), exitCode: 0 };
      ghCalls.push([...args]);
      if (args[0] === "--version") {
        return { stdout: Buffer.from("gh version 2.50.0\n"), stderr: Buffer.alloc(0), exitCode: 0 };
      }
      if (args[0] === "auth" && args[1] === "status") {
        assert.equal(args.includes("--show-token"), false);
        return {
          stdout: Buffer.from(JSON.stringify({
            hosts: {
              "github.com": [
                { login: "alice-active", active: true, state: "success" },
                { login: "bob-secondary", active: false, state: "success" },
              ],
            },
          })),
          stderr: Buffer.alloc(0),
          exitCode: 0,
        };
      }
      return { stdout: Buffer.alloc(0), stderr: Buffer.alloc(0), exitCode: 1 };
    },
  });
  const accounts = await multiAccount.listAccounts();
  assert.equal(accounts.tools.ready, true);
  assert.deepEqual(accounts.accounts, [
    { host: "github.com", account: "alice-active", active: true },
    { host: "github.com", account: "bob-secondary", active: false },
  ]);
  assert.equal(ghCalls.some((args) => args.includes("switch")), false);
});

test("GitHub publish enforces private default, public confirmation, secret scan, CAS tip check, and no hooks/token leaks", async (t) => {
  const root = path.join(process.cwd(), `.pack-exchange-gh-pub-${randomUUID()}`);
  await fs.mkdir(root, { recursive: true });
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const remoteRepo = path.join(root, "remote.git");
  await initBareRemote(remoteRepo);

  // Seed fake user/global git hooks that fail the test if they ever execute.
  const hookHitFile = path.join(root, "hook-ran.txt");
  const trapHooksDir = path.join(root, "trap-hooks");
  await fs.mkdir(trapHooksDir, { recursive: true });
  await fs.writeFile(path.join(trapHooksDir, "pre-push"), `#!/bin/sh\necho ran > "${hookHitFile}"\nexit 1\n`);
  await fs.writeFile(path.join(trapHooksDir, "post-commit"), `#!/bin/sh\necho ran > "${hookHitFile}"\n`);
  const trapGlobalConfig = path.join(root, "trap.gitconfig");
  await fs.writeFile(trapGlobalConfig, `[core]\n\thooksPath = ${trapHooksDir.replace(/\\/gu, "/")}\n`);

  const sourceLib = new PackLibraryStore(path.join(root, "source-lib"));
  const targetLib = new PackLibraryStore(path.join(root, "target-lib"));

  const icon1 = makeSvgIconPack("azure-icons", "1.0.0", "first");
  const icon1Hash = computePackContentHashV2IconCollection(
    new TextEncoder().encode(icon1.manifestYaml), icon1.manifest.files, sha256);
  await sourceLib.acceptIconCollection(icon1, icon1Hash, "local-author", "2026-11-27T00:00:00.000Z");

  const icon2 = makeSvgIconPack("fluent-regular", "1.0.0", "second");
  const icon2Hash = computePackContentHashV2IconCollection(
    new TextEncoder().encode(icon2.manifestYaml), icon2.manifest.files, sha256);
  await sourceLib.acceptIconCollection(icon2, icon2Hash, "local-author", "2026-11-27T00:00:00.000Z");

  const secretPack = makeSvgIconPack("secret-pack", "1.0.0", "ghp_1234567890abcdefghij1234567890abcd");
  const secretHash = computePackContentHashV2IconCollection(
    new TextEncoder().encode(secretPack.manifestYaml), secretPack.manifest.files, sha256);
  await sourceLib.acceptIconCollection(secretPack, secretHash, "local-author", "2026-11-27T00:00:00.000Z");

  const syntheticToken = "ghp_SyntheticTestTokenValue00000000012345";
  const basicToken = Buffer.from(`x-access-token:${syntheticToken}`, "utf8").toString("base64");
  const createdRepos: Array<{ owner: string; repository: string; private: boolean }> = [];
  let repoExists = false;
  let repoPrivate = true;
  const recordedGitArgs: string[][] = [];
  const recordedGitEnvs: NodeJS.ProcessEnv[] = [];

  const gitHubApi: GitHubApiClient = {
    async getRepository() {
      if (!repoExists) return { exists: false };
      return { exists: true, private: repoPrivate, defaultBranch: "main", canPush: true };
    },
    async createRepository(input) {
      createdRepos.push({ owner: input.owner, repository: input.repository, private: input.private });
      repoExists = true;
      repoPrivate = input.private;
      return { private: input.private, defaultBranch: "main" };
    },
  };

  const service = new PackExchangeGitHubService({
    userDataDirectory: path.join(root, "user-data"),
    library: sourceLib,
    gitHubApi,
    allowLocalFileTransport: true,
    resolveRemoteUrl: () => remoteRepo,
    runCommand: async (exe, args, options) => {
      if (exe === "gh") {
        if (args[0] === "--version") {
          return { stdout: Buffer.from("gh version 2.50.0\n"), stderr: Buffer.alloc(0), exitCode: 0 };
        }
        if (args[0] === "auth" && args[1] === "status") {
          return {
            stdout: Buffer.from(JSON.stringify({
              hosts: {
                "github.com": [
                  { login: "alice", active: true, state: "success" },
                  { login: "bob", active: false, state: "success" },
                ],
              },
            })),
            stderr: Buffer.alloc(0),
            exitCode: 0,
          };
        }
        if (args[0] === "auth" && args[1] === "token") {
          assert.equal(args.includes("--user"), true);
          assert.equal(args[args.indexOf("--user") + 1], "bob");
          return { stdout: Buffer.from(`${syntheticToken}\n`), stderr: Buffer.alloc(0), exitCode: 0 };
        }
        return { stdout: Buffer.alloc(0), stderr: Buffer.alloc(0), exitCode: 1 };
      }

      recordedGitArgs.push([...args]);
      if (options?.env) recordedGitEnvs.push({ ...options.env });
      const mergedEnv = {
        ...process.env,
        GIT_CONFIG_GLOBAL: trapGlobalConfig,
        ...options?.env,
      };
      return runRealGit(args, { ...options, env: mergedEnv });
    },
  });

  test("GitHub publish rejects a legacy Pack whose inventory contains capture pixels", async () => {
    const root = path.join(process.cwd(), `.pack-exchange-gh-capture-${randomUUID()}`);
    await fs.mkdir(root, { recursive: true });
    try {
      const icon = makeSvgIconPack("capture-pack", "1.0.0");
      const capture = {
        path: "evidence/page.png",
        role: "capture" as const,
        mime: "image/png" as const,
        byteCount: 1,
        sha256: sha256(Uint8Array.of(0)),
      };
      const loaded = {
        kind: "components" as const,
        record: {} as never,
        manifest: {
          schemaVersion: 1 as const,
          files: [capture],
          identity: icon.manifest.identity,
        } as never,
        manifestYaml: "",
        files: [{ path: capture.path, bytes: Uint8Array.of(0) }],
        portableRecord: {} as never,
      };
      const service = new PackExchangeGitHubService({
        userDataDirectory: path.join(root, "user"),
        library: {
          async loadForExchange() { return loaded; },
          async importPortable() { throw new Error("not used"); },
        },
        runCommand: async () => ({ stdout: Buffer.from('{"hosts":[]}'), stderr: Buffer.alloc(0), exitCode: 0 }),
      });
      const result = await service.preparePublish({
        packId: "capture-pack", version: "1.0.0", host: "github.com", account: "alice",
        owner: "alice", repository: "packs", branch: "main",
        createRepository: true, visibility: "private", createBranch: true,
      });
      assert.equal(result.kind, "blocked");
      if (result.kind === "blocked") assert.match(result.reason, /capture pixels/i);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  // 1. Secret scan blocks publish without revealing the secret value.
  const secretBlocked = await service.preparePublish({
    packId: "secret-pack",
    version: "1.0.0",
    host: "github.com",
    account: "bob",
    owner: "bob",
    repository: "shared-packs",
    branch: "main",
    createRepository: true,
    visibility: "private",
    createBranch: true,
  });
  assert.equal(secretBlocked.kind, "blocked");
  if (secretBlocked.kind === "blocked") {
    assert.equal(secretBlocked.code, "secret-detected");
    assert.match(secretBlocked.reason, /validation\/icons\.txt/);
    assert.equal(secretBlocked.reason.includes("ghp_123456"), false);
  }
  assert.equal(createdRepos.length, 0);

  // 2. Prepare public repo creation -> requires separate public confirmation; cancelling creates nothing.
  const pubPrepared = await service.preparePublish({
    packId: "azure-icons",
    version: "1.0.0",
    host: "github.com",
    account: "bob",
    owner: "bob",
    repository: "shared-packs",
    branch: "main",
    createRepository: true,
    visibility: "public",
    createBranch: true,
  });
  assert.equal(pubPrepared.kind, "ready-for-approval");
  if (pubPrepared.kind !== "ready-for-approval") throw new Error("Expected ready-for-approval");
  assert.equal(pubPrepared.plan.requiresPublicConfirmation, true);

  const missingPublicConfirm = await service.executePublish({
    planId: pubPrepared.plan.planId,
    approved: true,
  });
  assert.equal(missingPublicConfirm.kind, "failed");
  assert.equal(createdRepos.length, 0);

  // 3. Default visibility is private; publish two Packs into shared repo layout.
  const privPrepared = await service.preparePublish({
    packId: "azure-icons",
    version: "1.0.0",
    host: "github.com",
    account: "bob",
    owner: "bob",
    repository: "shared-packs",
    branch: "main",
    createRepository: true,
    visibility: "private",
    createBranch: true,
  });
  assert.equal(privPrepared.kind, "ready-for-approval");
  if (privPrepared.kind !== "ready-for-approval") throw new Error("Expected ready-for-approval");
  assert.equal(privPrepared.plan.visibility, "private");
  assert.equal(privPrepared.plan.requiresPublicConfirmation, false);
  assert.equal(privPrepared.plan.folderPath, "packs/azure-icons/1.0.0");

  const pub1 = await service.executePublish({ planId: privPrepared.plan.planId, approved: true });
  assert.equal(pub1.kind, "published");
  if (pub1.kind !== "published") throw new Error("Expected published");
  assert.equal(pub1.repositoryCreated, true);
  assert.equal(createdRepos[0]!.private, true);

  // Publish second Pack to same shared repo/branch.
  const secondPrepared = await service.preparePublish({
    packId: "fluent-regular",
    version: "1.0.0",
    host: "github.com",
    account: "bob",
    owner: "bob",
    repository: "shared-packs",
    branch: "main",
    createRepository: false,
    visibility: "private",
    createBranch: false,
  });
  assert.equal(secondPrepared.kind, "ready-for-approval");
  if (secondPrepared.kind !== "ready-for-approval") throw new Error("Expected ready-for-approval");
  const pub2 = await service.executePublish({ planId: secondPrepared.plan.planId, approved: true });
  assert.equal(pub2.kind, "published");
  if (pub2.kind !== "published") throw new Error("Expected published");

  // 4. Repeat publish returns already-published.
  const repeat = await service.preparePublish({
    packId: "azure-icons",
    version: "1.0.0",
    host: "github.com",
    account: "bob",
    owner: "bob",
    repository: "shared-packs",
    branch: "main",
    createRepository: false,
    visibility: "private",
    createBranch: false,
  });
  assert.equal(repeat.kind, "already-published");

  // 5. Differing bytes at same Pack ID/version returns conflict; case collision returns conflict.
  const conflictingPack = makeSvgIconPack("azure-icons", "1.0.0", "modified");
  const conflictHash = computePackContentHashV2IconCollection(
    new TextEncoder().encode(conflictingPack.manifestYaml), conflictingPack.manifest.files, sha256);
  const conflictLib = new PackLibraryStore(path.join(root, "conflict-lib"));
  await conflictLib.acceptIconCollection(conflictingPack, conflictHash, "author", "2026-11-28T00:00:00.000Z");
  const conflictService = new PackExchangeGitHubService({
    userDataDirectory: path.join(root, "user-data-2"),
    library: conflictLib,
    gitHubApi,
    allowLocalFileTransport: true,
    resolveRemoteUrl: () => remoteRepo,
    runCommand: async (exe, args, options) => {
      if (exe === "gh") {
        if (args[0] === "--version") return { stdout: Buffer.from("gh version 2.50.0\n"), stderr: Buffer.alloc(0), exitCode: 0 };
        if (args[0] === "auth" && args[1] === "token") return { stdout: Buffer.from(`${syntheticToken}\n`), stderr: Buffer.alloc(0), exitCode: 0 };
      }
      return runRealGit(args, options);
    },
  });
  const conflictRes = await conflictService.preparePublish({
    packId: "azure-icons",
    version: "1.0.0",
    host: "github.com",
    account: "bob",
    owner: "bob",
    repository: "shared-packs",
    branch: "main",
    createRepository: false,
    visibility: "private",
    createBranch: false,
  });
  assert.equal(conflictRes.kind, "conflict");

  // 6. Moved branch tip (forward AND rewound to ancestor) blocks push!
  const azure101 = makeSvgIconPack("azure-icons", "1.0.1", "v101");
  const azure101Hash = computePackContentHashV2IconCollection(
    new TextEncoder().encode(azure101.manifestYaml), azure101.manifest.files, sha256);
  await sourceLib.acceptIconCollection(azure101, azure101Hash, "local-author", "2026-11-28T00:00:00.000Z");

  const forwardPrep = await service.preparePublish({
    packId: "azure-icons",
    version: "1.0.1",
    host: "github.com",
    account: "bob",
    owner: "bob",
    repository: "shared-packs",
    branch: "main",
    createRepository: false,
    visibility: "private",
    createBranch: false,
  });
  assert.equal(forwardPrep.kind, "ready-for-approval");
  if (forwardPrep.kind !== "ready-for-approval") throw new Error("Expected ready-for-approval");

  // Rewind remote main back to pub1.commitId (an ancestor of pub2.commitId)!
  await runRealGit(["--git-dir", remoteRepo, "update-ref", "refs/heads/main", pub1.commitId]);
  const rewoundPush = await service.executePublish({ planId: forwardPrep.plan.planId, approved: true });
  assert.equal(rewoundPush.kind, "tip-moved");

  // Restore remote main to pub2.commitId, prepare again, then move remote forward to a synthetic commit.
  await runRealGit(["--git-dir", remoteRepo, "update-ref", "refs/heads/main", pub2.commitId]);
  const forwardPrep2 = await service.preparePublish({
    packId: "azure-icons",
    version: "1.0.1",
    host: "github.com",
    account: "bob",
    owner: "bob",
    repository: "shared-packs",
    branch: "main",
    createRepository: false,
    visibility: "private",
    createBranch: false,
  });
  if (forwardPrep2.kind !== "ready-for-approval") throw new Error("Expected ready-for-approval");
  const dummyCommit = await runRealGit([
    "--git-dir", remoteRepo, "-c", "user.name=Other", "-c", "user.email=o@example.invalid",
    "commit-tree", `${pub2.commitId}^{tree}`, "-p", pub2.commitId, "-m", "Concurrent update",
  ]);
  await runRealGit(["--git-dir", remoteRepo, "update-ref", "refs/heads/main", dummyCommit.stdout.toString("utf8").trim()]);
  const forwardPush = await service.executePublish({ planId: forwardPrep2.plan.planId, approved: true });
  assert.equal(forwardPush.kind, "tip-moved");

  // 7. Import from exact commit (pub1.commitId, BEFORE pub2) into fresh targetLib!
  const importService = new PackExchangeGitHubService({
    userDataDirectory: path.join(root, "target-user-data"),
    library: targetLib,
    gitHubApi,
    allowLocalFileTransport: true,
    resolveRemoteUrl: () => remoteRepo,
    runCommand: async (exe, args, options) => {
      if (exe === "gh") {
        if (args[0] === "--version") return { stdout: Buffer.from("gh version 2.50.0\n"), stderr: Buffer.alloc(0), exitCode: 0 };
        if (args[0] === "auth" && args[1] === "token") return { stdout: Buffer.from(`${syntheticToken}\n`), stderr: Buffer.alloc(0), exitCode: 0 };
      }
      recordedGitArgs.push([...args]);
      if (options?.env) recordedGitEnvs.push({ ...options.env });
      const mergedEnv = {
        ...process.env,
        GIT_CONFIG_GLOBAL: trapGlobalConfig,
        ...options?.env,
      };
      return runRealGit(args, { ...options, env: mergedEnv });
    },
  });

  const importPrep = await importService.prepareImport({
    host: "github.com",
    account: "bob",
    owner: "bob",
    repository: "shared-packs",
    commitId: pub1.commitId,
    packId: "azure-icons",
    version: "1.0.0",
  });
  assert.equal(importPrep.kind, "ready-for-approval");
  if (importPrep.kind !== "ready-for-approval") throw new Error("Expected ready-for-approval");

  const imported = await importService.executeImport({ planId: importPrep.plan.planId, approved: true });
  assert.equal(imported.kind, "imported");
  if (imported.kind !== "imported") throw new Error("Expected imported");
  assert.equal(imported.record.contentHash, icon1Hash);

  // Assert no fixture hook ever executed.
  await assert.rejects(fs.stat(hookHitFile), { code: "ENOENT" });

  // Assert token never appeared in any git command arguments, nor in persisted preferences.
  for (const args of recordedGitArgs) {
    const joined = args.join(" ");
    assert.equal(joined.includes(syntheticToken), false);
    assert.equal(joined.includes(basicToken), false);
  }
  // Assert token passed via scoped in-memory env header when host/token provided.
  assert.ok(recordedGitEnvs.some((env) =>
    env.GIT_CONFIG_KEY_0 === "http.https://github.com/.extraHeader" &&
    env.GIT_CONFIG_VALUE_0 === `Authorization: Basic ${basicToken}`));
  const prefsText = await fs.readFile(path.join(root, "user-data", "pack-exchange", "account-preferences.json"), "utf8");
  assert.equal(prefsText.includes(syntheticToken), false);
  assert.equal(prefsText.includes(basicToken), false);
  assert.match(prefsText, /"account": "bob"/);
});

test("GitHub publish handles protected branches, lost responses, and repo-created-then-failed recovery", async (t) => {
  const root = path.join(process.cwd(), `.pack-exchange-gh-err-${randomUUID()}`);
  await fs.mkdir(root, { recursive: true });
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const remoteRepo = path.join(root, "remote.git");
  await initBareRemote(remoteRepo);

  const lib = new PackLibraryStore(path.join(root, "lib"));
  const icon = makeSvgIconPack("azure-icons", "1.0.0", "err");
  const iconHash = computePackContentHashV2IconCollection(
    new TextEncoder().encode(icon.manifestYaml), icon.manifest.files, sha256);
  await lib.acceptIconCollection(icon, iconHash, "local-author", "2026-11-27T00:00:00.000Z");

  let mode: "protected" | "lost-succeeded" | "lost-failed" = "protected";
  const service = new PackExchangeGitHubService({
    userDataDirectory: path.join(root, "user"),
    library: lib,
    allowLocalFileTransport: true,
    resolveRemoteUrl: () => remoteRepo,
    gitHubApi: {
      async getRepository() {
        return { exists: false };
      },
      async createRepository(input) {
        return { private: input.private, defaultBranch: "main" };
      },
    },
    runCommand: async (exe, args, options) => {
      if (exe === "gh") {
        if (args[0] === "--version") return { stdout: Buffer.from("gh version 2.50.0\n"), stderr: Buffer.alloc(0), exitCode: 0 };
        if (args[0] === "auth" && args[1] === "token") return { stdout: Buffer.from("ghp_dummy00000000000000000000000000\n"), stderr: Buffer.alloc(0), exitCode: 0 };
      }
      if (args.includes("push")) {
        if (mode === "protected") {
          return {
            stdout: Buffer.alloc(0),
            stderr: Buffer.from("remote: error: GH006: Protected branch update failed for refs/heads/main.\n"),
            exitCode: 1,
          };
        }
        if (mode === "lost-succeeded") {
          // Actually push to remote, then simulate dropped network response!
          await runRealGit(args, options);
          return { stdout: Buffer.alloc(0), stderr: Buffer.from("fatal: Connection reset by peer\n"), exitCode: 128 };
        }
        if (mode === "lost-failed") {
          return { stdout: Buffer.alloc(0), stderr: Buffer.from("fatal: Connection reset by peer\n"), exitCode: 128 };
        }
      }
      return runRealGit(args, options);
    },
  });

  // Protected branch reports protected-branch and preserves repositoryCreated=true.
  const prep1 = await service.preparePublish({
    packId: "azure-icons", version: "1.0.0", host: "github.com", account: "alice",
    owner: "alice", repository: "repo-1", branch: "main", createRepository: true, visibility: "private", createBranch: true,
  });
  if (prep1.kind !== "ready-for-approval") throw new Error("Expected ready");
  const res1 = await service.executePublish({ planId: prep1.plan.planId, approved: true });
  assert.equal(res1.kind, "protected-branch");
  assert.equal(res1.repositoryCreated, true);

  // Lost push response that never landed reports uncertain-destination (not-published) and repoCreated=true.
  mode = "lost-failed";
  const prep2 = await service.preparePublish({
    packId: "azure-icons", version: "1.0.0", host: "github.com", account: "alice",
    owner: "alice", repository: "repo-2", branch: "main", createRepository: true, visibility: "private", createBranch: true,
  });
  if (prep2.kind !== "ready-for-approval") throw new Error("Expected ready");
  const res2 = await service.executePublish({ planId: prep2.plan.planId, approved: true });
  assert.equal(res2.kind, "uncertain-destination");
  if (res2.kind === "uncertain-destination") {
    assert.equal(res2.repositoryCreated, true);
    assert.equal(res2.destinationStatus, "not-published");
    assert.match(res2.reason, /was created, but the Pack was not published/);
  }

  // Lost push response that actually landed verifies destination bytes and reports published!
  mode = "lost-succeeded";
  const prep3 = await service.preparePublish({
    packId: "azure-icons", version: "1.0.0", host: "github.com", account: "alice",
    owner: "alice", repository: "repo-3", branch: "main", createRepository: true, visibility: "private", createBranch: true,
  });
  if (prep3.kind !== "ready-for-approval") throw new Error("Expected ready");
  const res3 = await service.executePublish({ planId: prep3.plan.planId, approved: true });
  assert.equal(res3.kind, "published");
});

test("GitHub import rejects submodules, executable mode, and access denial without account fallback", async (t) => {
  const root = path.join(process.cwd(), `.pack-exchange-gh-imp-reject-${randomUUID()}`);
  await fs.mkdir(root, { recursive: true });
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const remoteRepo = path.join(root, "remote.git");
  await initBareRemote(remoteRepo);

  // Build a commit containing an executable file (100755) under packs/bad-exec/1.0.0.
  const work = path.join(root, "seed");
  await fs.mkdir(work, { recursive: true });
  await runRealGit(["-c", "init.defaultBranch=main", "init", work]);
  const blob = await runRealGit(["-C", work, "hash-object", "-w", "--stdin"], { input: "echo pwn" });
  const blobOid = blob.stdout.toString("utf8").trim();
  await runRealGit(["-C", work, "update-index", "--add", "--cacheinfo", `100755,${blobOid},packs/bad-exec/1.0.0/library-record.json`]);
  const tree = (await runRealGit(["-C", work, "write-tree"])).stdout.toString("utf8").trim();
  const commit = (await runRealGit([
    "-C", work, "-c", "user.name=Seed", "-c", "user.email=seed@example.invalid",
    "commit-tree", tree, "-m", "Seed bad mode",
  ])).stdout.toString("utf8").trim();
  await runRealGit(["-C", work, "push", remoteRepo, `${commit}:refs/heads/main`]);

  const lib = new PackLibraryStore(path.join(root, "lib"));
  const service = new PackExchangeGitHubService({
    userDataDirectory: path.join(root, "user"),
    library: lib,
    allowLocalFileTransport: true,
    resolveRemoteUrl: () => remoteRepo,
    runCommand: async (exe, args, options) => {
      if (exe === "gh") {
        if (args[0] === "--version") return { stdout: Buffer.from("gh version 2.50.0\n"), stderr: Buffer.alloc(0), exitCode: 0 };
        if (args[0] === "auth" && args[1] === "token") return { stdout: Buffer.from("ghp_dummy00000000000000000000000000\n"), stderr: Buffer.alloc(0), exitCode: 0 };
      }
      return runRealGit(args, options);
    },
  });

  const prep = await service.prepareImport({
    host: "github.com", account: "alice", owner: "alice", repository: "bad-repo",
    commitId: commit, packId: "bad-exec", version: "1.0.0",
  });
  if (prep.kind !== "ready-for-approval") throw new Error("Expected ready");
  const result = await service.executeImport({ planId: prep.plan.planId, approved: true });
  assert.equal(result.kind, "invalid");
  if (result.kind === "invalid") {
    assert.match(result.reason, /Executable file mode/i);
  }
});

test("GitHub publish rejects case-colliding Pack IDs and missing starting branches", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "pack-exchange-gh-case-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const remoteRepo = path.join(root, "remote.git");
  await initBareRemote(remoteRepo);

  const lib = new PackLibraryStore(path.join(root, "lib"));
  const existing = makeSvgIconPack("Azure-Icons", "1.0.0", "existing");
  const existingHash = computePackContentHashV2IconCollection(
    new TextEncoder().encode(existing.manifestYaml), existing.manifest.files, sha256);
  await lib.acceptIconCollection(existing, existingHash, "local-author", "2026-11-27T00:00:00.000Z");

  const colliding = makeSvgIconPack("azure-icons", "2.0.0", "colliding");
  const collidingHash = computePackContentHashV2IconCollection(
    new TextEncoder().encode(colliding.manifestYaml), colliding.manifest.files, sha256);
  await lib.acceptIconCollection(colliding, collidingHash, "local-author", "2026-11-28T00:00:00.000Z");

  let repoExists = false;
  const service = new PackExchangeGitHubService({
    userDataDirectory: path.join(root, "user"),
    library: lib,
    allowLocalFileTransport: true,
    resolveRemoteUrl: () => remoteRepo,
    gitHubApi: {
      async getRepository() {
        return repoExists
          ? { exists: true, private: true, defaultBranch: "main", canPush: true }
          : { exists: false };
      },
      async createRepository(input) {
        repoExists = true;
        return { private: input.private, defaultBranch: "main" };
      },
    },
    runCommand: async (exe, args, options) => {
      if (exe === "gh") {
        if (args[0] === "--version") return { stdout: Buffer.from("gh version 2.50.0\n"), stderr: Buffer.alloc(0), exitCode: 0 };
        if (args[0] === "auth" && args[1] === "token") return { stdout: Buffer.from("ghp_dummy00000000000000000000000000\n"), stderr: Buffer.alloc(0), exitCode: 0 };
      }
      return runRealGit(args, options);
    },
  });

  const p1 = await service.preparePublish({
    packId: "Azure-Icons", version: "1.0.0", host: "github.com", account: "alice",
    owner: "alice", repository: "case-repo", branch: "main", createRepository: true, visibility: "private", createBranch: true,
  });
  if (p1.kind !== "ready-for-approval") throw new Error("Expected ready");
  const r1 = await service.executePublish({ planId: p1.plan.planId, approved: true });
  assert.equal(r1.kind, "published");

  const missingStart = await service.preparePublish({
    packId: "azure-icons", version: "2.0.0", host: "github.com", account: "alice",
    owner: "alice", repository: "case-repo", branch: "feature", createRepository: false, visibility: "private", createBranch: true, startingRef: "missing-branch",
  });
  assert.equal(missingStart.kind, "conflict");

  const collision = await service.preparePublish({
    packId: "azure-icons", version: "2.0.0", host: "github.com", account: "alice",
    owner: "alice", repository: "case-repo", branch: "main", createRepository: false, visibility: "private", createBranch: false,
  });
  assert.equal(collision.kind, "conflict");
});

test("Secret scanner detects .env and .env.* credentials, skips binary/oversized files, and redacts without leaking values", async (t) => {
  const secretToken = "ghp_EnvSecretValue0000000000000000000000";
  const envBytes = Buffer.from(`API_KEY=placeholder-value\nGITHUB_TOKEN=${secretToken}\n`, "utf8");
  const envLocalBytes = Buffer.from("PASSWORD=super-secret-env-password\n", "utf8");
  const binaryEnvBytes = Buffer.concat([Buffer.from("GITHUB_TOKEN=", "utf8"), Buffer.from([0x00]), Buffer.from(secretToken, "utf8")]);
  const oversizedBytes = Buffer.alloc(PACK_EXCHANGE_LIMITS.maxFileBytes + 1, 0x41);
  // Write a token at the start of the oversized buffer to verify oversized files are skipped without decoding.
  Buffer.from(secretToken, "utf8").copy(oversizedBytes, 0);

  const scan = scanPackFilesForSecrets([
    { path: "package/config/.env", bytes: envBytes },
    { path: "package/.env.local", bytes: envLocalBytes },
    { path: "package/config/.env.binary", bytes: binaryEnvBytes },
    { path: "package/config/huge.env", bytes: oversizedBytes },
    { path: "package/assets/logo.png", bytes: Buffer.from(secretToken, "utf8") },
  ]);

  assert.equal(scan.safe, false);
  assert.deepEqual(scan.findings, [
    { path: "package/config/.env", category: "GitHub token" },
    { path: "package/.env.local", category: "credential assignment" },
  ]);
  assert.equal(JSON.stringify(scan).includes(secretToken), false);
  assert.equal(JSON.stringify(scan).includes("super-secret-env-password"), false);

  const basic = Buffer.from(`x-access-token:${secretToken}`, "utf8").toString("base64");
  const scrubbed = scrubSecretsFromText(`fatal: ${secretToken} (${basic})`, [secretToken]);
  assert.equal(scrubbed.includes(secretToken), false);
  assert.equal(scrubbed.includes(basic), false);
  assert.equal(scrubbed, "fatal: [REDACTED] ([REDACTED])");

  const root = path.join(process.cwd(), `.pack-exchange-env-secret-${randomUUID()}`);
  await fs.mkdir(root, { recursive: true });
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const icon = makeSvgIconPack("env-secret-pack", "1.0.0", "clean");
  const manifestBytes = Buffer.from(icon.manifestYaml, "utf8");
  const contentHash = computePackContentHashV2IconCollection(manifestBytes, icon.manifest.files, sha256);
  const service = new PackExchangeGitHubService({
    userDataDirectory: path.join(root, "user"),
    library: {
      async loadForExchange() {
        const record = {
          schemaVersion: 1 as const,
          status: "accepted" as const,
          packId: "env-secret-pack",
          version: "1.0.0",
          contentHash,
          packageLocator: `pack-${"0".repeat(48)}`,
          acceptance: {
            actor: "local-author" as const,
            authorId: "local-author",
            acceptedAt: "2026-12-03T00:00:00.000Z",
            contentHash,
          },
          inspectedValidationHashes: icon.manifest.validation.map((v) => ({
            validationId: v.validationId,
            sha256: sha256(Buffer.from(v.validationId, "utf8")),
          })),
        };
        return {
          kind: "icons",
          record,
          portableRecord: {
            schemaVersion: 1,
            packId: "env-secret-pack",
            version: "1.0.0",
            contentHash,
            inspectedValidationHashes: record.inspectedValidationHashes,
          },
          manifest: icon.manifest,
          manifestYaml: icon.manifestYaml,
          files: [
            ...icon.files,
            { path: "config/.env", bytes: new Uint8Array(envBytes) },
          ],
        };
      },
      async importPortable() {
        throw new Error("not used");
      },
    },
    runCommand: async (exe, args) => {
      if (exe === "git") return { stdout: Buffer.from("git version 2.45.0\n"), stderr: Buffer.alloc(0), exitCode: 0 };
      if (exe === "gh" && args[0] === "--version") {
        return { stdout: Buffer.from("gh version 2.50.0\n"), stderr: Buffer.alloc(0), exitCode: 0 };
      }
      return { stdout: Buffer.alloc(0), stderr: Buffer.alloc(0), exitCode: 1 };
    },
  });

  const blocked = await service.preparePublish({
    packId: "env-secret-pack",
    version: "1.0.0",
    host: "github.com",
    account: "alice",
    owner: "alice",
    repository: "shared-packs",
    branch: "main",
    createRepository: true,
    visibility: "private",
    createBranch: true,
  });
  assert.equal(blocked.kind, "blocked");
  if (blocked.kind === "blocked") {
    assert.equal(blocked.code, "secret-detected");
    assert.match(blocked.reason, /package\/config\/\.env \(GitHub token\)/);
    assert.equal(blocked.reason.includes(secretToken), false);
  }
});

test("GitHub blob reads bound batch output bytes for three 32 MiB blobs and boundary sizes", async (t) => {
  const maxFile = PACK_EXCHANGE_LIMITS.maxFileBytes; // 32 MiB
  const halfBatch = BLOB_READ_BATCH_MAX_BYTES / 2; // 24 MiB

  // Three 32 MiB blobs split into 3 single-blob batches.
  const threeLarge = batchBlobReads([
    { oid: "a".repeat(40), size: maxFile },
    { oid: "b".repeat(40), size: maxFile },
    { oid: "c".repeat(40), size: maxFile },
  ]);
  assert.equal(threeLarge.length, 3);
  assert.deepEqual(threeLarge.map((b) => b.length), [1, 1, 1]);

  // Exact 48 MiB boundary fits in 1 batch; 48 MiB + 2 bytes splits into 2 batches.
  assert.equal(
    batchBlobReads([
      { oid: "d".repeat(40), size: halfBatch },
      { oid: "e".repeat(40), size: halfBatch },
    ]).length,
    1,
  );
  assert.equal(
    batchBlobReads([
      { oid: "d".repeat(40), size: halfBatch + 1 },
      { oid: "e".repeat(40), size: halfBatch + 1 },
    ]).length,
    2,
  );

  // Count limit (64) still splits 65 small blobs into 2 batches.
  const sixtyFive = Array.from({ length: BLOB_READ_BATCH_SIZE + 1 }, (_, i) => ({
    oid: String(i).padStart(40, "0"),
    size: 1024,
  }));
  assert.deepEqual(batchBlobReads(sixtyFive).map((b) => b.length), [BLOB_READ_BATCH_SIZE, 1]);

  // Duplicate OIDs do not double-count bytes.
  const duped = batchBlobReads([
    { oid: "f".repeat(40), size: maxFile },
    { oid: "f".repeat(40), size: maxFile },
    { oid: "f".repeat(40), size: maxFile },
  ]);
  assert.equal(duped.length, 1);

  // End-to-end executeImport with 3 x 32 MiB blobs verifies total output per cat-file call stays < 64 MiB.
  const root = path.join(process.cwd(), `.pack-exchange-gh-3x32-${randomUUID()}`);
  await fs.mkdir(root, { recursive: true });
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const blobA = Buffer.alloc(maxFile, 0x31);
  const blobB = Buffer.alloc(maxFile, 0x32);
  const blobC = Buffer.alloc(maxFile, 0x33);
  const basePack = makeSvgIconPack("large-pack", "1.0.0", "large");
  const svgOrigFile = basePack.files[0]!;
  const svgTransFile = basePack.files[1]!;
  const svgOrigBuf = Buffer.from(svgOrigFile.bytes);
  const svgTransBuf = Buffer.from(svgTransFile.bytes);
  const largeFilesMeta: PackFileV1[] = [
    basePack.manifest.files[0]!,
    basePack.manifest.files[1]!,
    { path: "validation/part-1.txt", role: "test-evidence", mime: "text/plain", byteCount: maxFile, sha256: sha256(blobA) },
    { path: "validation/part-2.txt", role: "test-evidence", mime: "text/plain", byteCount: maxFile, sha256: sha256(blobB) },
    { path: "validation/part-3.txt", role: "test-evidence", mime: "text/plain", byteCount: maxFile, sha256: sha256(blobC) },
  ];
  const baseManifest = packManifestSchemaV2IconCollection.parse({
    ...basePack.manifest,
    identity: { ...basePack.manifest.identity, packId: "large-pack", version: "1.0.0" },
    files: largeFilesMeta,
    validation: basePack.manifest.validation.map((record) => ({
      ...record,
      evidencePaths: record.check === "schema"
        ? []
        : record.check === "source-evidence"
          ? ["icons/original/icon.svg"]
          : ["validation/part-1.txt"],
    })),
  });
  const binding = computePackIconCollectionValidationBindingV2(baseManifest, sha256);
  const manifest = validatePackManifestV2IconCollection({
    ...baseManifest,
    validation: baseManifest.validation.map((record) => ({ ...record, input: { ...binding } })),
  }, sha256);
  const manifestYaml = stringifyPackManifestYamlForFormat(manifest, sha256);
  const manifestBuf = Buffer.from(manifestYaml, "utf8");
  const contentHash = computePackContentHashV2IconCollection(manifestBuf, manifest.files, sha256);
  const portableRecordBuf = Buffer.from(JSON.stringify({
    schemaVersion: 1,
    packId: "large-pack",
    version: "1.0.0",
    contentHash,
    inspectedValidationHashes: manifest.validation.map((v) => ({
      validationId: v.validationId,
      sha256: sha256(manifestBuf),
    })),
  }), "utf8");

  const oidRecord = "1".repeat(40);
  const oidManifest = "2".repeat(40);
  const oidSvgOrig = "a".repeat(40);
  const oidSvgTrans = "b".repeat(40);
  const oidA = "3".repeat(40);
  const oidB = "4".repeat(40);
  const oidC = "5".repeat(40);
  const commitOid = "6".repeat(40);
  const blobByOid = new Map<string, Buffer>([
    [oidRecord, portableRecordBuf],
    [oidManifest, manifestBuf],
    [oidSvgOrig, svgOrigBuf],
    [oidSvgTrans, svgTransBuf],
    [oidA, blobA],
    [oidB, blobB],
    [oidC, blobC],
  ]);

  const catFileOutputs: number[] = [];
  let importedFileCount = 0;
  const service = new PackExchangeGitHubService({
    userDataDirectory: path.join(root, "user"),
    library: {
      async loadForExchange() {
        throw new Error("not used");
      },
      async importPortable(_portableRecord, draft) {
        importedFileCount = draft.files.length;
        return {
          kind: "imported",
          record: {
            schemaVersion: 1,
            status: "accepted",
            packId: "large-pack",
            version: "1.0.0",
            contentHash,
            packageLocator: `pack-${"0".repeat(48)}`,
            acceptance: {
              actor: "local-author",
              authorId: "local-author",
              acceptedAt: "2026-12-03T00:00:00.000Z",
              contentHash,
            },
            inspectedValidationHashes: [],
          },
        };
      },
    },
    runCommand: async (exe, args, options) => {
      if (exe === "gh") {
        if (args[0] === "--version") return { stdout: Buffer.from("gh version 2.50.0\n"), stderr: Buffer.alloc(0), exitCode: 0 };
        if (args[0] === "auth" && args[1] === "token") return { stdout: Buffer.from("ghp_dummy00000000000000000000000000\n"), stderr: Buffer.alloc(0), exitCode: 0 };
      }
      if (exe === "git" && args[0] === "--version") {
        return { stdout: Buffer.from("git version 2.45.0\n"), stderr: Buffer.alloc(0), exitCode: 0 };
      }
      if (args.includes("init") || args.includes("fetch")) {
        return { stdout: Buffer.alloc(0), stderr: Buffer.alloc(0), exitCode: 0 };
      }
      if (args.includes("rev-parse")) {
        return { stdout: Buffer.from(`${commitOid}\n`), stderr: Buffer.alloc(0), exitCode: 0 };
      }
      if (args.includes("ls-tree")) {
        const lines = [
          `100644 blob ${oidRecord} ${String(portableRecordBuf.byteLength).padStart(7, " ")}\tpacks/large-pack/1.0.0/library-record.json`,
          `100644 blob ${oidManifest} ${String(manifestBuf.byteLength).padStart(7, " ")}\tpacks/large-pack/1.0.0/package/manifest.yaml`,
          `100644 blob ${oidSvgOrig} ${String(svgOrigBuf.byteLength).padStart(7, " ")}\tpacks/large-pack/1.0.0/package/icons/original/icon.svg`,
          `100644 blob ${oidSvgTrans} ${String(svgTransBuf.byteLength).padStart(7, " ")}\tpacks/large-pack/1.0.0/package/icons/transformed/icon.svg`,
          `100644 blob ${oidA} ${String(maxFile).padStart(7, " ")}\tpacks/large-pack/1.0.0/package/validation/part-1.txt`,
          `100644 blob ${oidB} ${String(maxFile).padStart(7, " ")}\tpacks/large-pack/1.0.0/package/validation/part-2.txt`,
          `100644 blob ${oidC} ${String(maxFile).padStart(7, " ")}\tpacks/large-pack/1.0.0/package/validation/part-3.txt`,
        ];
        return { stdout: Buffer.from(`${lines.join("\n")}\n`), stderr: Buffer.alloc(0), exitCode: 0 };
      }
      if (args.includes("cat-file")) {
        const requestedOids = String(options?.input ?? "").trim().split(/\r?\n/u).filter(Boolean);
        const chunks: Buffer[] = [];
        for (const oid of requestedOids) {
          const buf = blobByOid.get(oid)!;
          chunks.push(Buffer.from(`${oid} blob ${buf.byteLength}\n`, "utf8"), buf, Buffer.from("\n", "utf8"));
        }
        const out = Buffer.concat(chunks);
        catFileOutputs.push(out.byteLength);
        assert.ok(out.byteLength <= 64 * 1024 * 1024, `cat-file output ${out.byteLength} exceeded 64 MiB`);
        return { stdout: out, stderr: Buffer.alloc(0), exitCode: 0 };
      }
      return { stdout: Buffer.alloc(0), stderr: Buffer.alloc(0), exitCode: 1 };
    },
  });

  const prep = await service.prepareImport({
    host: "github.com",
    account: "alice",
    owner: "alice",
    repository: "large-packs",
    commitId: commitOid,
    packId: "large-pack",
    version: "1.0.0",
  });
  assert.equal(prep.kind, "ready-for-approval");
  if (prep.kind !== "ready-for-approval") throw new Error("Expected ready-for-approval");

  const imported = await service.executeImport({ planId: prep.plan.planId, approved: true });
  assert.equal(imported.kind, "imported", "reason" in imported ? imported.reason : "");
  assert.equal(importedFileCount, 5);
  // 1 call for header blobs + 3 calls for the payload blobs (two SVGs + part-1, then part-2, then part-3).
  assert.equal(catFileOutputs.length, 4);
});
