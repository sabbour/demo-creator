import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { deflateRawSync } from "node:zlib";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { getLocalVoiceSetupStatusForUserData } from "../src/main/voice-runtime-manifest.js";
import {
  InstalledVoiceRuntimeProvider,
  areLocalVoiceFilesPresent,
  getLocalVoiceSetupPaths,
  isExactVoiceFileSet,
  pinnedVoiceRuntimeFiles
} from "../src/main/voice-runtime.js";
import {
  buildVoiceProcessSpec,
  ProductionWhisperAdapter,
  type VoiceProcessExecution,
  type VoiceProcessOutcome,
  type VoiceProcessSpec,
  type VoiceProcessSupervisor,
  type VerifiedVoiceRuntime
} from "../src/main/voice-process-adapter.js";
import {
  getVoiceSupervisorManifestPath,
  getVoiceSupervisorPath,
  isVoiceProcessSpecEligible,
  verifyVoiceSupervisorFiles,
  WindowsVoiceProcessSupervisor,
  voiceSupervisorManifestMatchesBytes
} from "../src/main/voice-process-supervisor.js";
import {
  downloadVerifiedArtifact,
  extractPinnedVoiceArchive,
  provisionVoiceFiles,
  LocalVoiceSetupService,
  VoiceSetupFailure,
  type VoiceSetupManifest
} from "../src/main/voice-setup.js";

import { makeTestDirectory } from "./helpers.js";
const userDataDirectory = "C:\\Users\\author\\AppData\\Roaming\\Demo Creator";
const runtime: VerifiedVoiceRuntime = {
  manifestVerified: true,
  productionEligible: true,
  modelBytes: 147_951_465,
  executablePath: `${userDataDirectory}\\local-voice\\runtime\\Release\\whisper-cli.exe`,
  modelPath: `${userDataDirectory}\\local-voice\\model\\ggml-base.bin`,
  workingDirectory: `${userDataDirectory}\\local-voice\\runtime\\Release`,
  controlledEnvironment: { SystemRoot: "C:\\Windows" }
};

test("production setup uses one app-owned user-data folder", () => {
  assert.deepEqual(getLocalVoiceSetupPaths(userDataDirectory), {
    root: `${userDataDirectory}\\local-voice`,
    runtimeDirectory: `${userDataDirectory}\\local-voice\\runtime\\Release`,
    executablePath: `${userDataDirectory}\\local-voice\\runtime\\Release\\whisper-cli.exe`,
    modelPath: `${userDataDirectory}\\local-voice\\model\\ggml-base.bin`
  });
  assert.throws(() => getLocalVoiceSetupPaths("relative"));

  const status = getLocalVoiceSetupStatusForUserData(userDataDirectory);
  assert.equal(status.policy.destination, `${userDataDirectory}\\local-voice`);
  assert.equal(status.downloadEnabled, false);
  assert.equal(status.executionEnabled, false);
  assert.equal(status.ready, false);
});

test("voice setup requires fresh one-use consent and keeps the production gate closed", async () => {
  const fixtureRoot = (await makeTestDirectory(undefined, "voice-consent-")).path;
  let baseStatus = getLocalVoiceSetupStatusForUserData(fixtureRoot);
  const service = new LocalVoiceSetupService({
    userDataDirectory: fixtureRoot,
    getBaseStatus: () => baseStatus,
    manifest: {
      runtime: {
        url: baseStatus.candidate.engine.archiveUrl,
        bytes: baseStatus.candidate.engine.archiveBytes,
        sha256: baseStatus.candidate.engine.archiveSha256,
        files: []
      },
      model: {
        url: baseStatus.candidate.model.downloadUrl,
        name: "ggml-base.bin",
        bytes: baseStatus.candidate.model.bytes,
        sha256: baseStatus.candidate.model.sha256
      }
    },
    allowedOrigins: new Set(),
    publish: () => undefined
  });
  try {
    const stale = await service.getStatus("window");
    baseStatus = { ...baseStatus, downloadEnabled: true };
    assert.deepEqual(service.start("window", {
      schemaVersion: 1,
      disclosureId: stale.disclosureId
    }), { schemaVersion: 1, kind: "error", code: "stale-consent" });
    baseStatus = getLocalVoiceSetupStatusForUserData(fixtureRoot);
    const fresh = await service.getStatus("window");
    assert.deepEqual(service.start("window", {
      schemaVersion: 1,
      disclosureId: fresh.disclosureId
    }), { schemaVersion: 1, kind: "error", code: "not-ready" });
    assert.deepEqual(service.start("window", {
      schemaVersion: 1,
      disclosureId: fresh.disclosureId
    }), { schemaVersion: 1, kind: "error", code: "stale-consent" });
  } finally {
    await rm(fixtureRoot, { recursive: true, force: true });
  }
});

test("production runtime remains blocked until approval gates pass", async () => {
  const provider = new InstalledVoiceRuntimeProvider(userDataDirectory, () => true);
  assert.equal(await provider.refresh(), false);
  assert.equal(provider.current(), null);
});

test("runtime verification rejects extra files and directories", () => {
  const expected = ["whisper-cli.exe", "whisper.dll"];
  assert.equal(isExactVoiceFileSet([
    { name: "whisper-cli.exe", isFile: true },
    { name: "whisper.dll", isFile: true }
  ], expected), true);
  assert.equal(isExactVoiceFileSet([
    { name: "whisper-cli.exe", isFile: true },
    { name: "whisper.dll", isFile: true },
    { name: "unexpected.dll", isFile: true }
  ], expected), false);
  assert.equal(isExactVoiceFileSet([
    { name: "whisper-cli.exe", isFile: true },
    { name: "whisper.dll", isFile: false }
  ], expected), false);
});

test("supervisor path follows the development and packaged app layouts", () => {
  assert.equal(getVoiceSupervisorPath({
    appPath: "C:\\app",
    resourcesPath: "C:\\app\\resources",
    isPackaged: false
  }), "C:\\app\\dist\\native\\voice-process-supervisor.exe");
  assert.equal(getVoiceSupervisorPath({
    appPath: "C:\\app\\resources\\app.asar",
    resourcesPath: "C:\\app\\resources",
    isPackaged: true
  }), "C:\\app\\resources\\app.asar.unpacked\\dist\\native\\voice-process-supervisor.exe");
  assert.equal(getVoiceSupervisorManifestPath({
    appPath: "C:\\app\\resources\\app.asar",
    resourcesPath: "C:\\app\\resources",
    isPackaged: true
  }), "C:\\app\\resources\\app.asar\\dist\\native\\voice-process-supervisor.manifest.json");
});

test("supervisor verification fails closed on a missing or mismatched helper pin", () => {
  const bytes = Buffer.from("helper bytes");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const manifest = {
    schemaVersion: 1,
    fileName: "voice-process-supervisor.exe",
    byteLength: bytes.byteLength,
    sha256
  };
  assert.equal(voiceSupervisorManifestMatchesBytes(bytes, manifest), true);
  assert.equal(voiceSupervisorManifestMatchesBytes(Buffer.from("different"), manifest), false);
  assert.equal(voiceSupervisorManifestMatchesBytes(bytes, { ...manifest, sha256: "0".repeat(64) }), false);
  assert.equal(voiceSupervisorManifestMatchesBytes(bytes, { ...manifest, byteLength: bytes.byteLength + 1 }), false);
  assert.equal(voiceSupervisorManifestMatchesBytes(bytes, { ...manifest, extra: true }), false);
});

test("supervisor refuses a helper whose packaged hash manifest does not match", async () => {
  const fixtureRoot = (await makeTestDirectory(undefined, "manifest-")).path;
  const helperPath = path.join(fixtureRoot, "voice-process-supervisor.exe");
  const manifestPath = path.join(fixtureRoot, "voice-process-supervisor.manifest.json");
  const bytes = Buffer.from("helper fixture");
  const validManifest = {
    schemaVersion: 1,
    fileName: "voice-process-supervisor.exe",
    byteLength: bytes.byteLength,
    sha256: createHash("sha256").update(bytes).digest("hex")
  };
  try {
    await writeFile(helperPath, bytes);
    await writeFile(manifestPath, JSON.stringify(validManifest));
    assert.equal(verifyVoiceSupervisorFiles(helperPath, manifestPath), true);
    const supervisor = new WindowsVoiceProcessSupervisor(helperPath, manifestPath);
    assert.equal(supervisor.verified, process.platform === "win32" && process.arch === "x64");
    await writeFile(manifestPath, JSON.stringify({ ...validManifest, sha256: "0".repeat(64) }));
    assert.equal(verifyVoiceSupervisorFiles(helperPath, manifestPath), false);
    await assert.rejects(() => supervisor.launch(buildVoiceProcessSpec(runtime), new AbortController().signal));
    await rm(manifestPath);
    assert.equal(verifyVoiceSupervisorFiles(helperPath, manifestPath), false);
  } finally {
    await rm(fixtureRoot, { recursive: true, force: true });
  }
});

test("voice supervisor accepts only the pinned executable contract", () => {
  const spec = buildVoiceProcessSpec(runtime);
  assert.equal(isVoiceProcessSpecEligible(spec), true);
  assert.equal(isVoiceProcessSpecEligible({
    ...spec,
    args: [...spec.args.slice(0, -1), "--translate"]
  }), false);
  assert.equal(isVoiceProcessSpecEligible({
    ...spec,
    env: { ...spec.env, PATH: "C:\\unexpected" }
  }), false);
});

test("production adapter refuses to launch without a checked runtime", async () => {
  let launches = 0;
  const supervisor: VoiceProcessSupervisor = {
    verified: true,
    launch: async (): Promise<never> => {
      launches += 1;
      throw new Error("The runtime must not launch.");
    }
  };
  const adapter = new ProductionWhisperAdapter(() => null, supervisor, async () => null);
  assert.equal(adapter.ready, false);
  const execution: VoiceProcessExecution = adapter.run(new Uint8Array());
  const outcome: VoiceProcessOutcome = await execution.result;
  assert.deepEqual(outcome, {
    kind: "error",
    code: "not-ready",
    cleanupConfirmed: true
  });
  assert.equal(launches, 0);
});

test("production adapter rejects a replaced runtime file before launch", async () => {
  const fixtureRoot = (await makeTestDirectory(undefined, "voice-runtime-replaced-")).path;
  const paths = getLocalVoiceSetupPaths(fixtureRoot);
  await mkdir(paths.runtimeDirectory, { recursive: true });
  await mkdir(path.dirname(paths.modelPath), { recursive: true });
  for (const file of pinnedVoiceRuntimeFiles) {
    await writeFile(
      path.join(paths.runtimeDirectory, file.name),
      file.name === "whisper-cli.exe" ? Buffer.alloc(file.bytes, 0x41) : Buffer.alloc(0)
    );
  }
  await writeFile(paths.modelPath, Buffer.alloc(0));
  const cachedRuntime = {
    ...runtime,
    executablePath: paths.executablePath,
    modelPath: paths.modelPath,
    workingDirectory: paths.runtimeDirectory
  };
  let launches = 0;
  const supervisor: VoiceProcessSupervisor = {
    verified: true,
    launch: async (): Promise<never> => {
      launches += 1;
      throw new Error("A replaced runtime file must not launch.");
    }
  };
  const adapter = new ProductionWhisperAdapter(
    () => cachedRuntime,
    supervisor,
    async () => await areLocalVoiceFilesPresent(fixtureRoot) ? cachedRuntime : null
  );
  try {
    assert.equal(adapter.ready, true);
    assert.equal(await areLocalVoiceFilesPresent(fixtureRoot), false);
    assert.deepEqual(await adapter.run(new Uint8Array()).result, {
      kind: "error",
      code: "not-ready",
      cleanupConfirmed: true
    });
    assert.equal(launches, 0);
  } finally {
    await rm(fixtureRoot, { recursive: true, force: true });
  }
});

test("voice setup verifies downloads and installs only the pinned runtime files and model", async () => {
  const fixtureRoot = (await makeTestDirectory(undefined, "voice-setup-")).path;
  const executable = Buffer.from("pinned executable");
  const library = Buffer.from("pinned library");
  const model = Buffer.from("pinned model");
  const runtimeFiles = [
    { name: "whisper-cli.exe", bytes: executable.byteLength, sha256: digest(executable) },
    { name: "whisper.dll", bytes: library.byteLength, sha256: digest(library) }
  ];
  const archive = makeZip([
    { name: "Release/", data: Buffer.alloc(0) },
    { name: "Release/whisper-cli.exe", data: executable },
    { name: "Release/whisper.dll", data: library },
    { name: "Release/unused-backend.dll", data: Buffer.from("not installed") }
  ]);
  const manifest: VoiceSetupManifest = {
    runtime: {
      url: "https://example.test/whisper.zip",
      bytes: archive.byteLength,
      sha256: digest(archive),
      files: runtimeFiles
    },
    model: {
      url: "https://example.test/model.bin",
      name: "ggml-base.bin",
      bytes: model.byteLength,
      sha256: digest(model)
    }
  };
  const bytesByUrl = new Map([[manifest.runtime.url, archive], [manifest.model.url, model]]);
  const fetchArtifact = async (
    url: string,
    destination: string,
    expectedBytes: number,
    expectedSha256: string,
    _allowedOrigins: ReadonlySet<string>,
    signal: AbortSignal,
    onProgress: (receivedBytes: number) => void
  ) => {
    if (signal.aborted) throw new VoiceSetupFailure("cancelled");
    const bytes = bytesByUrl.get(url);
    if (!bytes || bytes.byteLength !== expectedBytes || digest(bytes) !== expectedSha256) {
      throw new VoiceSetupFailure("digest");
    }
    await writeFile(destination, bytes, { flag: "wx" });
    onProgress(bytes.byteLength);
  };
  try {
    await provisionVoiceFiles({
      userDataDirectory: fixtureRoot,
      manifest,
      signal: new AbortController().signal,
      allowedOrigins: new Set(["https://example.test"]),
      fetchArtifact
    });
    const paths = getLocalVoiceSetupPaths(fixtureRoot);
    assert.deepEqual(await readdir(paths.runtimeDirectory), ["whisper-cli.exe", "whisper.dll"]);
    assert.deepEqual(await readFile(paths.executablePath), executable);
    assert.deepEqual(await readFile(path.join(paths.runtimeDirectory, "whisper.dll")), library);
    assert.deepEqual(await readFile(paths.modelPath), model);
    assert.deepEqual(await readdir(paths.root), ["model", "runtime"]);
    assert.deepEqual(Buffer.from(extractPinnedVoiceArchive(archive, runtimeFiles).get("whisper-cli.exe")!), executable);
  } finally {
    await rm(fixtureRoot, { recursive: true, force: true });
  }
});

test("failed voice setup preserves unrelated setup directories", async () => {
  const fixtureRoot = (await makeTestDirectory(undefined, "voice-setup-cleanup-")).path;
  const paths = getLocalVoiceSetupPaths(fixtureRoot);
  const backupDirectory = path.join(paths.root, ".setup-user-backup");
  await mkdir(backupDirectory, { recursive: true });
  await writeFile(path.join(backupDirectory, "keep.txt"), "keep");
  const baseStatus = {
    ...getLocalVoiceSetupStatusForUserData(fixtureRoot),
    downloadEnabled: true
  };
  let resolveFailure!: () => void;
  const failurePublished = new Promise<void>((resolve) => {
    resolveFailure = resolve;
  });
  const service = new LocalVoiceSetupService({
    userDataDirectory: fixtureRoot,
    getBaseStatus: () => baseStatus,
    manifest: {
      runtime: {
        url: baseStatus.candidate.engine.archiveUrl,
        bytes: 1,
        sha256: "0".repeat(64),
        files: [{ name: "whisper-cli.exe", bytes: 1, sha256: "0".repeat(64) }]
      },
      model: {
        url: baseStatus.candidate.model.downloadUrl,
        name: "ggml-base.bin",
        bytes: 1,
        sha256: "0".repeat(64)
      }
    },
    allowedOrigins: new Set(),
    fetchArtifact: async () => {
      throw new VoiceSetupFailure("network");
    },
    publish: (progress) => {
      if (progress.phase === "error") resolveFailure();
    }
  });
  try {
    const status = await service.getStatus("window");
    assert.equal(service.start("window", {
      schemaVersion: 1,
      disclosureId: status.disclosureId
    }).kind, "started");
    await failurePublished;
    assert.deepEqual(await readdir(backupDirectory), ["keep.txt"]);
    assert.equal(await readFile(path.join(backupDirectory, "keep.txt"), "utf8"), "keep");
  } finally {
    await rm(fixtureRoot, { recursive: true, force: true });
  }
});

test("voice setup rejects a corrupt model and preserves an existing pinned runtime", async () => {
  const fixtureRoot = (await makeTestDirectory(undefined, "voice-setup-failure-")).path;
  const executable = Buffer.from("pinned executable");
  const library = Buffer.from("pinned library");
  const model = Buffer.from("pinned model");
  const runtimeFiles = [
    { name: "whisper-cli.exe", bytes: executable.byteLength, sha256: digest(executable) },
    { name: "whisper.dll", bytes: library.byteLength, sha256: digest(library) }
  ];
  const archive = makeZip([
    { name: "Release/whisper-cli.exe", data: executable },
    { name: "Release/whisper.dll", data: library }
  ]);
  const manifest: VoiceSetupManifest = {
    runtime: {
      url: "https://example.test/whisper.zip",
      bytes: archive.byteLength,
      sha256: digest(archive),
      files: runtimeFiles
    },
    model: {
      url: "https://example.test/model.bin",
      name: "ggml-base.bin",
      bytes: model.byteLength,
      sha256: digest(model)
    }
  };
  const paths = getLocalVoiceSetupPaths(fixtureRoot);
  await import("node:fs/promises").then(({ mkdir }) => mkdir(paths.runtimeDirectory, { recursive: true }));
  await writeFile(paths.executablePath, executable);
  await writeFile(path.join(paths.runtimeDirectory, "whisper.dll"), library);
  const fetchArtifact = async (
    url: string,
    destination: string,
    expectedBytes: number,
    expectedSha256: string,
    _allowedOrigins: ReadonlySet<string>,
    _signal: AbortSignal,
    onProgress: (receivedBytes: number) => void
  ) => {
    const bytes = url === manifest.runtime.url ? archive : Buffer.from("corrupt model");
    if (bytes.byteLength !== expectedBytes || digest(bytes) !== expectedSha256) {
      throw new VoiceSetupFailure("digest");
    }
    await writeFile(destination, bytes, { flag: "wx" });
    onProgress(bytes.byteLength);
  };
  try {
    await assert.rejects(() => provisionVoiceFiles({
      userDataDirectory: fixtureRoot,
      manifest,
      signal: new AbortController().signal,
      allowedOrigins: new Set(["https://example.test"]),
      fetchArtifact
    }), (error: unknown) => error instanceof VoiceSetupFailure && error.code === "digest");
    assert.deepEqual(await readFile(paths.executablePath), executable);
    assert.deepEqual(await readFile(path.join(paths.runtimeDirectory, "whisper.dll")), library);
    await assert.rejects(readFile(paths.modelPath));
    assert.deepEqual((await readdir(paths.root)).sort(), ["runtime"]);
  } finally {
    await rm(fixtureRoot, { recursive: true, force: true });
  }
});

test("voice download checks exact length, SHA-256, and approved redirect origins", async () => {
  const fixtureRoot = (await makeTestDirectory(undefined, "voice-download-")).path;
  const destination = path.join(fixtureRoot, "artifact.bin");
  const bytes = Buffer.from("pinned bytes");
  const progress: number[] = [];
  try {
    await downloadVerifiedArtifact(
      "https://example.test/artifact.bin",
      destination,
      bytes.byteLength,
      digest(bytes),
      new Set(["https://example.test"]),
      new AbortController().signal,
      (count) => progress.push(count),
      async () => new Response(bytes)
    );
    assert.deepEqual(await readFile(destination), bytes);
    assert.deepEqual(progress, [bytes.byteLength]);

    await assert.rejects(() => downloadVerifiedArtifact(
      "https://example.test/redirect",
      path.join(fixtureRoot, "redirect.bin"),
      bytes.byteLength,
      digest(bytes),
      new Set(["https://example.test"]),
      new AbortController().signal,
      () => undefined,
      async () => new Response(null, { status: 302, headers: { location: "https://cdn.example.test/artifact.bin" } })
    ), (error: unknown) => error instanceof VoiceSetupFailure && error.code === "network");
    const invalidDigestPath = path.join(fixtureRoot, "invalid-digest.bin");
    await assert.rejects(() => downloadVerifiedArtifact(
      "https://example.test/wrong-hash",
      invalidDigestPath,
      bytes.byteLength,
      "0".repeat(64),
      new Set(["https://example.test"]),
      new AbortController().signal,
      () => undefined,
      async () => new Response(bytes)
    ), (error: unknown) => error instanceof VoiceSetupFailure && error.code === "digest");
    await assert.rejects(readFile(invalidDigestPath));
    await assert.rejects(() => downloadVerifiedArtifact(
      "https://example.test/no-space",
      path.join(fixtureRoot, "missing-directory", "artifact.bin"),
      bytes.byteLength,
      digest(bytes),
      new Set(["https://example.test"]),
      new AbortController().signal,
      () => undefined,
      async () => new Response(bytes)
    ), (error: unknown) => error instanceof VoiceSetupFailure && error.code === "disk");
  } finally {
    await rm(fixtureRoot, { recursive: true, force: true });
  }
});

function digest(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function makeZip(entries: Array<{ name: string; data: Buffer }>): Buffer {
  const localRecords: Buffer[] = [];
  const centralRecords: Buffer[] = [];
  let localOffset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const compressed = entry.data.length ? deflateRawSync(entry.data) : Buffer.alloc(0);
    const crc = zipCrc32(entry.data);
    const local = Buffer.alloc(30 + name.length + compressed.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    name.copy(local, 30);
    compressed.copy(local, 30 + name.length);
    localRecords.push(local);

    const central = Buffer.alloc(46 + name.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x0314, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(localOffset, 42);
    name.copy(central, 46);
    centralRecords.push(central);
    localOffset += local.length;
  }
  const directory = Buffer.concat(centralRecords);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(localOffset, 16);
  return Buffer.concat([...localRecords, directory, end]);
}

function zipCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
