import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { access, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { PassThrough } from "node:stream";
import { after, before, mock, test } from "node:test";
import { crc32, deflateRawSync } from "node:zlib";
import { build } from "esbuild";

const moduleMock = mock as unknown as {
  module(specifier: string, options: { exports: Record<string, unknown> }): unknown;
};

let builtWorkerRoot = "";
let workerPath = "";

before(async () => {
  builtWorkerRoot = path.join(process.cwd(), "test", `.test-worker-build-${randomUUID()}`);
  await mkdir(builtWorkerRoot, { recursive: true });
  workerPath = path.join(builtWorkerRoot, "file-download-worker.js");
  await build({
    entryPoints: ["src/main/file-download-worker.ts"],
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node20.19",
    outfile: workerPath,
  });
});

after(async () => {
  if (builtWorkerRoot) {
    await rm(builtWorkerRoot, { recursive: true, force: true });
  }
});

function buildMinimalZip(name: string, data: Buffer): Buffer {
  return buildMinimalZipFromEntries([{ name, data }]);
}

function buildMinimalZipFromEntries(
  entries: Array<{ name: string; data: Buffer; externalAttributes?: number }>,
): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const compressed = deflateRawSync(entry.data);
    const crc = crc32(entry.data) >>> 0;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.byteLength, 18);
    localHeader.writeUInt32LE(entry.data.byteLength, 22);
    localHeader.writeUInt16LE(nameBuf.byteLength, 26);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(0x031e, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.byteLength, 20);
    centralHeader.writeUInt32LE(entry.data.byteLength, 24);
    centralHeader.writeUInt16LE(nameBuf.byteLength, 28);
    centralHeader.writeUInt32LE((entry.externalAttributes ?? 0) >>> 0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    localParts.push(localHeader, nameBuf, compressed);
    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.byteLength + nameBuf.byteLength + compressed.byteLength;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocdr = Buffer.alloc(22);
  eocdr.writeUInt32LE(0x06054b50, 0);
  eocdr.writeUInt16LE(entries.length, 8);
  eocdr.writeUInt16LE(entries.length, 10);
  eocdr.writeUInt32LE(centralBuf.byteLength, 12);
  eocdr.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, centralBuf, eocdr]);
}

function spawnBuiltWorker(mode: "download" | "inspect-archive" | "extract-archive", cwd: string) {
  return spawn(process.execPath, [workerPath, mode], {
    cwd,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
}

async function waitForExit(child: ReturnType<typeof spawn>, timeoutMs = 5000): Promise<number | null> {
  if (child.exitCode !== null) return child.exitCode;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`Worker PID ${child.pid} did not exit within ${timeoutMs}ms.`));
    }, timeoutMs);
    child.once("exit", (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });
}

test("built worker starts in download mode, processes failure, and exits while stdin remains open", async () => {
  const workDir = path.join(process.cwd(), "test", `.test-worker-${randomUUID()}`);
  await mkdir(workDir, { recursive: true });
  try {
    const child = spawnBuiltWorker("download", workDir);
    const messages: Array<Record<string, unknown>> = [];
    let stderr = "";
    let stdoutBuf = "";
    child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString("utf8"); });
    child.stdout.on("data", (chunk: Buffer) => {
      stdoutBuf += chunk.toString("utf8");
      for (;;) {
        const idx = stdoutBuf.indexOf("\n");
        if (idx < 0) break;
        const line = stdoutBuf.slice(0, idx).trim();
        stdoutBuf = stdoutBuf.slice(idx + 1);
        if (line) messages.push(JSON.parse(line) as Record<string, unknown>);
      }
    });

    child.stdin.write(JSON.stringify({
      operationId: "op-download-1",
      url: "https://example.com/icons.zip",
      format: "zip",
      maxBytes: 1024,
      outputPath: "download.bin",
    }) + "\n");

    await new Promise<void>((resolve, reject) => {
      const deadline = setTimeout(() => reject(new Error("Timed out waiting for origin message.")), 5000);
      const check = () => {
        if (messages.some((m) => m.kind === "origin" || m.kind === "failure")) {
          clearTimeout(deadline);
          resolve();
        } else {
          setTimeout(check, 20);
        }
      };
      check();
    });

    assert.equal(stderr, "");
    assert.equal(messages[0]?.kind, "started");
    assert.equal(messages[0]?.operationId, "op-download-1");
    assert.equal(messages[1]?.kind, "origin");

    // Deny origin while keeping stdin open; worker must emit failure and exit promptly.
    child.stdin.write(JSON.stringify({ approved: false }) + "\n");
    const exitCode = await waitForExit(child);
    assert.equal(exitCode, 1);
    const failure = messages.find((m) => m.kind === "failure");
    assert.equal(failure?.message, "The download origin was not approved.");
    assert.equal(failure?.code, "SOURCE_NOT_APPROVED");
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});

test("built worker handles multiple lines sent before waiters without dropping data", async () => {
  const workDir = path.join(process.cwd(), "test", `.test-worker-${randomUUID()}`);
  await mkdir(workDir, { recursive: true });
  try {
    const child = spawnBuiltWorker("download", workDir);
    const messages: Array<Record<string, unknown>> = [];
    let stdoutBuf = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdoutBuf += chunk.toString("utf8");
      for (;;) {
        const idx = stdoutBuf.indexOf("\n");
        if (idx < 0) break;
        const line = stdoutBuf.slice(0, idx).trim();
        stdoutBuf = stdoutBuf.slice(idx + 1);
        if (line) messages.push(JSON.parse(line) as Record<string, unknown>);
      }
    });

    // Send both request and origin decision in a single chunk before any waiter is registered for line 2.
    child.stdin.write(
      JSON.stringify({
        url: "https://example.com/icons.zip",
        format: "zip",
        maxBytes: 1024,
        outputPath: "download.bin",
      }) + "\n" + JSON.stringify({ approved: false }) + "\n",
    );

    const exitCode = await waitForExit(child);
    assert.equal(exitCode, 1);
    assert.deepEqual(messages.map((m) => m.kind), ["started", "origin", "failure"]);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});

test("built worker completes inspect-archive and extract-archive with exit code 0 while stdin stays open", async () => {
  const workDir = path.join(process.cwd(), "test", `.test-worker-${randomUUID()}`);
  await mkdir(workDir, { recursive: true });
  const svgBytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"/>', "utf8");
  await writeFile(path.join(workDir, "source.bin"), buildMinimalZip("icons/app.svg", svgBytes));

  try {
    // 1. inspect-archive with stdin kept open
    const inspectChild = spawnBuiltWorker("inspect-archive", workDir);
    const inspectMessages: Array<Record<string, unknown>> = [];
    let inspectBuf = "";
    inspectChild.stdout.on("data", (chunk: Buffer) => {
      inspectBuf += chunk.toString("utf8");
      for (;;) {
        const idx = inspectBuf.indexOf("\n");
        if (idx < 0) break;
        const line = inspectBuf.slice(0, idx).trim();
        inspectBuf = inspectBuf.slice(idx + 1);
        if (line) inspectMessages.push(JSON.parse(line) as Record<string, unknown>);
      }
    });
    inspectChild.stdin.write(JSON.stringify({ format: "zip" }) + "\n");
    const inspectExit = await waitForExit(inspectChild);
    assert.equal(inspectExit, 0);
    assert.deepEqual(inspectMessages.map((m) => m.kind), ["started", "result"]);
    const archive = inspectMessages[1]?.archive as { entries: Array<{ path: string }> };
    assert.equal(archive.entries[0]?.path, "icons/app.svg");

    // 2. extract-archive with stdin kept open
    const extractChild = spawnBuiltWorker("extract-archive", workDir);
    const extractMessages: Array<Record<string, unknown>> = [];
    let extractBuf = "";
    extractChild.stdout.on("data", (chunk: Buffer) => {
      extractBuf += chunk.toString("utf8");
      for (;;) {
        const idx = extractBuf.indexOf("\n");
        if (idx < 0) break;
        const line = extractBuf.slice(0, idx).trim();
        extractBuf = extractBuf.slice(idx + 1);
        if (line) extractMessages.push(JSON.parse(line) as Record<string, unknown>);
      }
    });
    extractChild.stdin.write(JSON.stringify({ format: "zip", paths: ["icons/app.svg"] }) + "\n");
    const extractExit = await waitForExit(extractChild);
    assert.equal(extractExit, 0);
    assert.deepEqual(extractMessages.map((m) => m.kind), ["started", "result"]);
    const extracted = await readFile(path.join(workDir, "output-0.bin"));
    assert.deepEqual(extracted, svgBytes);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});

test("MxcFileDownloadSandbox settles on success and failure while worker stdin stays open, and emits executionStarted only after worker acknowledgment", async () => {
  const workDir = path.join(process.cwd(), "test", `.test-sandbox-${randomUUID()}`);
  const tempRoot = path.join(workDir, "tmp");
  const destPath = path.join(workDir, "out", "icon.svg");
  await mkdir(tempRoot, { recursive: true });

  const svgBytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"/>', "utf8");
  const svgHash = createHash("sha256").update(svgBytes).digest("hex");

  let mode:
    | "success"
    | "fail-before-ack"
    | "fail-after-ack"
    | "unconfirmed-stop"
    | "stdin-error-before-drain"
    | "stdin-async-write-error"
    | "unacked-progress-and-result"
    | "mismatched-ack"
    | "archive-reader-error" = "success";
  let killed = false;
  let lastScratchDir = "";

  moduleMock.module("@microsoft/mxc-sdk/v1", {
    exports: {
      getPlatformSupport: () => ({ isSupported: true }),
      probe: () => ({
        tier: "base-container",
        needsDaclAugmentation: false,
        warnings: [],
        probes: {
          baseContainerApiPresent: true,
          nativeCaptureAvailable: false,
          guardedCaptureAvailable: false,
          bfscfgPresent: false,
          bfsCompiledIn: false,
          baseContainerSupportsDenyPaths: true,
          baseContainerSupportsEnumeratePaths: true,
          baseContainerSupportsIngressHostLoopbackAllow: true,
          baseContainerSupportsIdentitylessLoopbackProxy: true,
          isolationSessionAvailable: false,
          hyperlightAvailable: false,
          uiCapabilities: {
            canBlockClipboardRead: true,
            canBlockClipboardWrite: true,
            canBlockInputInjection: true,
            canBlockInputMethodChanges: true,
            canBlockExternalUiObjects: true,
            canBlockGlobalUiNamespace: true,
            canBlockDesktopSwitching: true,
            canBlockLogoffOrShutdown: true,
            canBlockSystemParameterChanges: true,
            canBlockDisplaySettingsChanges: true,
          },
        },
      }),
      spawn: async (request: { workingDirectory: string }) => {
        killed = false;
        lastScratchDir = request.workingDirectory;
        const standardInput = mode === "stdin-error-before-drain"
          ? new PassThrough({ highWaterMark: 1 })
          : mode === "stdin-async-write-error"
            ? new PassThrough({
                write(_chunk, _encoding, callback) {
                  setTimeout(() => callback(new Error("Async write failure")), 10);
                },
              })
            : new PassThrough();
        const standardOutput = new PassThrough();
        const standardError = new PassThrough();
        const emitter = new EventEmitter();
        let exited = false;
        let exitResolve!: (result: { exitCode: number }) => void;
        let exitReject!: (error: Error) => void;
        const waitPromise = new Promise<{ exitCode: number }>((resolve, reject) => {
          exitResolve = resolve;
          exitReject = reject;
        });

        const finishProcess = (exitCode: number) => {
          if (exited) return;
          exited = true;
          standardOutput.end();
          standardError.end();
          exitResolve({ exitCode });
        };

        if (mode === "stdin-error-before-drain") {
          standardInput.pause();
          setTimeout(() => {
            standardInput.destroy(new Error("Broken pipe"));
          }, 10);
        }

        // Simulate a worker that keeps running until stdin closes or it is killed.
        standardInput.on("data", (chunk: Buffer) => {
          const text = chunk.toString("utf8");
          if (text.includes('"url"') || text.includes('"format"')) {
            const parsedReq = JSON.parse(text.trim().split("\n")[0]!) as { operationId?: string };
            if (mode === "fail-before-ack") {
              standardOutput.write(JSON.stringify({ kind: "failure", message: "Startup failed.", code: "DOWNLOAD_FAILED" }) + "\n");
              return;
            }
            if (mode === "unconfirmed-stop") {
              standardOutput.write(JSON.stringify({ kind: "failure", message: "Worker failed.", code: "DOWNLOAD_FAILED" }) + "\n");
              return;
            }
            if (mode === "archive-reader-error") {
              standardOutput.write(JSON.stringify({ kind: "started", operationId: parsedReq.operationId }) + "\n");
              standardOutput.write(JSON.stringify({
                kind: "failure",
                code: "ARCHIVE_UNSAFE_PATH",
                message: "The archive contains a path traversal or empty segment.",
                entryPath: "../escape.svg",
              }) + "\n");
              return;
            }
            if (mode === "mismatched-ack") {
              standardOutput.write(JSON.stringify({ kind: "started", operationId: "wrong-op-id" }) + "\n");
              standardOutput.write(JSON.stringify({ kind: "started" }) + "\n");
            } else if (mode !== "unacked-progress-and-result") {
              standardOutput.write(JSON.stringify({ kind: "started", operationId: parsedReq.operationId }) + "\n");
            }
            if (text.includes('"url"')) {
              standardOutput.write(JSON.stringify({
                kind: "origin",
                request: { url: "https://example.com/icon.svg", origin: "https://example.com", hostname: "example.com", redirect: false },
              }) + "\n");
            }
          } else if (text.includes('"approved"')) {
            if (mode === "fail-after-ack") {
              standardOutput.write(JSON.stringify({ kind: "failure", message: "The download origin was not approved.", code: "SOURCE_NOT_APPROVED" }) + "\n");
              return;
            }
            void writeFile(path.join(request.workingDirectory, "download.bin"), svgBytes).then(() => {
              standardOutput.write(JSON.stringify({
                kind: "progress",
                progress: { phase: "downloading", bytes: svgBytes.byteLength },
              }) + "\n");
              standardOutput.write(JSON.stringify({
                kind: "result",
                result: { finalUrl: "https://example.com/icon.svg", sizeBytes: svgBytes.byteLength, sha256: svgHash },
              }) + "\n");
            });
          }
        });
        standardInput.on("end", () => {
          if (mode !== "unconfirmed-stop") finishProcess(0);
        });

        return {
          id: 12345,
          standardInput,
          standardOutput,
          standardError,
          warnings: [],
          kill: () => {
            killed = true;
            if (mode === "unconfirmed-stop") {
              exitReject(new Error("Still running"));
              return;
            }
            finishProcess(1);
          },
          wait: () => waitPromise,
          dispose: () => emitter.removeAllListeners(),
        };
      },
    },
  });

  const { MxcFileDownloadSandbox } = await import("../src/main/file-download-sandbox.js");
  const sandbox = new MxcFileDownloadSandbox({
    platform: "win32",
    nodeVersion: "24.21.0",
    getRuntimePaths: () => ({
      appRuntimePaths: [path.join(workDir, "app")],
      executablePath: path.join(workDir, "app", "node.exe"),
      tempDirectory: tempRoot,
      systemRoot: "C:\\Windows",
      workerScriptPath: workerPath,
    }),
  });

  try {
    // 1. Success settles even if worker waits on stdin, and triggers onExecutionStarted.
    mode = "success";
    let ackCount = 0;
    const phases: string[] = [];
    const result = await sandbox.download({
      url: "https://example.com/icon.svg",
      format: "svg",
      maxBytes: 1024,
      destinationPath: destPath,
      signal: new AbortController().signal,
      authorizeOrigin: async () => {},
      onProgress: (p) => phases.push(p.phase),
      onExecutionStarted: () => { ackCount += 1; },
    });
    assert.equal(result.sizeBytes, svgBytes.byteLength);
    assert.equal(ackCount, 1);
    assert.deepEqual(phases, ["starting", "approval", "downloading", "complete"]);
    assert.deepEqual(await readFile(destPath), svgBytes);
    await assert.rejects(access(lastScratchDir));

    // 2. Failure before acknowledgment: no executionStarted, worker terminated, scratch cleaned.
    mode = "fail-before-ack";
    ackCount = 0;
    await assert.rejects(
      sandbox.download({
        url: "https://example.com/icon.svg",
        format: "svg",
        maxBytes: 1024,
        destinationPath: destPath,
        signal: new AbortController().signal,
        authorizeOrigin: async () => {},
        onExecutionStarted: () => { ackCount += 1; },
      }),
      (err: Error & { code?: string }) => err.message === "Startup failed." && err.code === "DOWNLOAD_FAILED",
    );
    assert.equal(ackCount, 0);
    assert.equal(killed, true);
    await assert.rejects(access(lastScratchDir));

    // 3. Failure after acknowledgment: preserves code and message, cleans scratch.
    mode = "fail-after-ack";
    ackCount = 0;
    await assert.rejects(
      sandbox.download({
        url: "https://example.com/icon.svg",
        format: "svg",
        maxBytes: 1024,
        destinationPath: destPath,
        signal: new AbortController().signal,
        authorizeOrigin: async () => {},
        onExecutionStarted: () => { ackCount += 1; },
      }),
      (err: Error & { code?: string }) =>
        err.message === "The download origin was not approved." && err.code === "SOURCE_NOT_APPROVED",
    );
    assert.equal(ackCount, 1);
    assert.equal(killed, true);
    await assert.rejects(access(lastScratchDir));

    // 4. Stdin pipe error/closure before draining settles promptly instead of hanging.
    mode = "stdin-error-before-drain";
    await assert.rejects(
      sandbox.download({
        url: "https://example.com/icon.svg",
        format: "svg",
        maxBytes: 1024,
        destinationPath: destPath,
        signal: new AbortController().signal,
        authorizeOrigin: async () => {},
      }),
      /pipe closed|Broken pipe/u,
    );

    // 4b. Stdin write returning true whose callback fails asynchronously propagates the error.
    mode = "stdin-async-write-error";
    await assert.rejects(
      sandbox.download({
        url: "https://example.com/icon.svg",
        format: "svg",
        maxBytes: 1024,
        destinationPath: destPath,
        signal: new AbortController().signal,
        authorizeOrigin: async () => {},
      }),
      /Async write failure/u,
    );

    // 5. Unconfirmed termination preserves scratch for both download and archive workers.
    mode = "unconfirmed-stop";
    await assert.rejects(
      sandbox.download({
        url: "https://example.com/icon.svg",
        format: "svg",
        maxBytes: 1024,
        destinationPath: destPath,
        signal: new AbortController().signal,
        authorizeOrigin: async () => {},
      }),
      /did not stop/u,
    );
    await access(lastScratchDir);

    const archiveSandbox = new MxcFileDownloadSandbox({
      platform: "win32",
      nodeVersion: "24.21.0",
      getRuntimePaths: () => ({
        appRuntimePaths: [path.join(workDir, "app")],
        executablePath: path.join(workDir, "app", "node.exe"),
        tempDirectory: tempRoot,
        systemRoot: "C:\\Windows",
        workerScriptPath: workerPath,
      }),
    });
    const zipSource = path.join(workDir, "source.zip");
    await writeFile(zipSource, buildMinimalZip("icons/app.svg", svgBytes));
    await assert.rejects(
      archiveSandbox.inspectArchive({
        sourcePath: zipSource,
        format: "zip",
        signal: new AbortController().signal,
      }),
      /did not stop/u,
    );
    await access(lastScratchDir);

    // 6. Early progress/result without a matching started ack does not trigger onExecutionStarted.
    mode = "unacked-progress-and-result";
    ackCount = 0;
    await sandbox.download({
      url: "https://example.com/icon.svg",
      format: "svg",
      maxBytes: 1024,
      destinationPath: destPath,
      signal: new AbortController().signal,
      authorizeOrigin: async () => {},
      onExecutionStarted: () => { ackCount += 1; },
    });
    assert.equal(ackCount, 0);

    // 7. Mismatched or missing operationId in started ack does not trigger onExecutionStarted.
    mode = "mismatched-ack";
    ackCount = 0;
    await sandbox.download({
      url: "https://example.com/icon.svg",
      format: "svg",
      maxBytes: 1024,
      destinationPath: destPath,
      signal: new AbortController().signal,
      authorizeOrigin: async () => {},
      onExecutionStarted: () => { ackCount += 1; },
    });
    assert.equal(ackCount, 0);

    // 8. Archive worker failures surface as ArchiveReaderError with code and entryPath.
    const { ArchiveReaderError } = await import("../src/main/archive-reader.js");
    mode = "archive-reader-error";
    await assert.rejects(
      archiveSandbox.inspectArchive({
        sourcePath: zipSource,
        format: "zip",
        signal: new AbortController().signal,
      }),
      (err: unknown) =>
        err instanceof ArchiveReaderError &&
        err.code === "ARCHIVE_UNSAFE_PATH" &&
        err.message === "The archive contains a path traversal or empty segment." &&
        err.entryPath === "../escape.svg",
    );
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});

test("built worker skips symbolic links in ZIP archives while indexing regular SVG entries", async () => {
  const workDir = path.join(process.cwd(), "test", `.test-worker-symlink-${randomUUID()}`);
  await mkdir(workDir, { recursive: true });
  const svgBytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"/>', "utf8");
  await writeFile(
    path.join(workDir, "source.bin"),
    buildMinimalZipFromEntries([
      { name: "FluentIcons.podspec", data: Buffer.from("ios/FluentIcons.podspec"), externalAttributes: 0xa1ff << 16 },
      { name: "icons/app.svg", data: svgBytes, externalAttributes: 0x81a4 << 16 },
    ]),
  );

  try {
    const child = spawnBuiltWorker("inspect-archive", workDir);
    const messages: Array<Record<string, unknown>> = [];
    let stdoutBuf = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdoutBuf += chunk.toString("utf8");
      for (;;) {
        const idx = stdoutBuf.indexOf("\n");
        if (idx < 0) break;
        const line = stdoutBuf.slice(0, idx).trim();
        stdoutBuf = stdoutBuf.slice(idx + 1);
        if (line) messages.push(JSON.parse(line) as Record<string, unknown>);
      }
    });
    child.stdin.write(JSON.stringify({ operationId: "op-sym-1", format: "zip" }) + "\n");
    const exitCode = await waitForExit(child);
    assert.equal(exitCode, 0);
    assert.deepEqual(messages.map((m) => m.kind), ["started", "result"]);
    const archive = messages[1]?.archive as { entries: Array<{ path: string }>; entriesUsed: number };
    assert.deepEqual(archive.entries.map((entry) => entry.path), ["icons/app.svg"]);
    assert.equal(archive.entriesUsed, 2);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});
