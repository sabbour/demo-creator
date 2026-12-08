import { createHash, randomUUID } from "node:crypto";
import { cp, lstat, mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { ArchiveReaderError, type ArchiveErrorCode } from "./archive-reader.js";
import {
  MxcProcessIsolation,
  quoteWindowsArgument,
  type MxcProcessRuntimePathsV1,
} from "./mxc-process-isolation.js";

const ARCHIVE_ERROR_CODES = new Set<ArchiveErrorCode>([
  "ARCHIVE_INVALID",
  "ARCHIVE_UNSAFE_PATH",
  "ARCHIVE_DUPLICATE_PATH",
  "ARCHIVE_ENCRYPTED",
  "ARCHIVE_LIMIT",
  "ARCHIVE_DEPTH_LIMIT",
  "FILE_TYPE_UNSUPPORTED",
  "CANCELLED",
]);

export interface SandboxOriginApprovalRequest {
  readonly url: string;
  readonly origin: string;
  readonly hostname: string;
  readonly redirect: boolean;
}

export interface SandboxDownloadInput {
  readonly url: string;
  readonly format: "zip" | "tgz" | "svg" | "png" | "webp" | "jpeg";
  readonly maxBytes: number;
  readonly destinationPath: string;
  readonly signal: AbortSignal;
  authorizeOrigin(request: SandboxOriginApprovalRequest): Promise<void>;
  onProgress?(progress: SandboxDownloadProgress): void;
  onExecutionStarted?(): void;
}

export interface SandboxDownloadProgress {
  phase: "starting" | "approval" | "downloading" | "indexing" | "extracting" | "complete";
  bytes?: number;
  totalBytes?: number;
  percent?: number;
}

export interface SandboxDownloadResult {
  readonly finalUrl: string;
  readonly sizeBytes: number;
  readonly sha256: string;
}

export interface FileDownloadSandbox {
  download(input: SandboxDownloadInput): Promise<SandboxDownloadResult>;
  inspectArchive?(input: {
    sourcePath: string;
    format: "zip" | "tgz";
    signal: AbortSignal;
    onExecutionStarted?(): void;
  }): Promise<{
    entries: Array<{
      entryId: string;
      path: string;
      normalizedKey: string;
      normalizedSegments: string[];
      folderSegments: string[];
      fileName: string;
      stem: string;
      sizeBytes: number;
      compressedSizeBytes: number;
      crc32: number;
      type: "directory" | "zip" | "svg" | "png" | "webp" | "jpeg" | "other";
      isDirectory: boolean;
    }>;
    entriesUsed: number;
    declaredExpandedBytesUsed: number;
    streamedBytesUsed: number;
  }>;
  extractArchiveEntries?(input: {
    sourcePath: string;
    format: "zip" | "tgz";
    paths: readonly string[];
    signal: AbortSignal;
    onExecutionStarted?(): void;
  }): Promise<Array<{ path: string; bytes: Uint8Array }>>;
}

export interface MxcFileDownloadSandboxOptions {
  getRuntimePaths(): MxcProcessRuntimePathsV1 & {
    workerScriptPath: string;
  };
  platform?: NodeJS.Platform;
  nodeVersion?: string;
}

async function writePipeLine(
  stream: NodeJS.WritableStream & { destroyed?: boolean; writableEnded?: boolean },
  text: string,
): Promise<void> {
  if (stream.destroyed || stream.writableEnded) {
    throw new Error("The sandbox input pipe closed.");
  }
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    let writeDone = false;
    let drained = false;
    const cleanup = () => {
      stream.off("drain", onDrain);
      stream.off("error", onError);
      stream.off("close", onClosed);
    };
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (error) reject(error);
      else resolve();
    };
    const onDrain = () => {
      drained = true;
      if (writeDone) finish();
    };
    const onError = (err: unknown) => {
      finish(err instanceof Error ? err : new Error("The sandbox input pipe closed."));
    };
    const onClosed = () => finish(new Error("The sandbox input pipe closed."));
    stream.once("error", onError);
    stream.once("close", onClosed);
    try {
      const ok = stream.write(text, (err?: Error | null) => {
        if (err) {
          finish(err);
          return;
        }
        writeDone = true;
        if (drained) finish();
      });
      if (ok) {
        drained = true;
        if (writeDone) finish();
      } else {
        stream.once("drain", onDrain);
      }
    } catch (error) {
      finish(error instanceof Error ? error : new Error("The sandbox input pipe closed."));
    }
  });
}

export interface ArchiveOutputManifestItem {
  readonly path: string;
  readonly file: string;
  readonly sizeBytes: number;
}

// Electron's runtime limits open files to about 8,000. A full icon
// repository extracts more than 20,000 files, so read them in a fixed window.
export const ARCHIVE_OUTPUT_READ_CONCURRENCY = 64;

export async function readArchiveOutputs(
  directory: string,
  manifest: readonly ArchiveOutputManifestItem[],
  readOutputFile: (filePath: string) => Promise<Uint8Array> = readFile,
): Promise<Array<{ path: string; bytes: Uint8Array }>> {
  const outputs = new Array<{ path: string; bytes: Uint8Array }>(manifest.length);
  let next = 0;
  const readNext = async (): Promise<void> => {
    while (next < manifest.length) {
      const index = next++;
      const item = manifest[index]!;
      const bytes = await readOutputFile(path.join(directory, item.file));
      if (bytes.byteLength !== item.sizeBytes) {
        throw new Error("The archive sandbox output size is invalid.");
      }
      outputs[index] = { path: item.path, bytes: new Uint8Array(bytes) };
    }
  };
  await Promise.all(Array.from(
    { length: Math.min(ARCHIVE_OUTPUT_READ_CONCURRENCY, manifest.length) },
    () => readNext(),
  ));
  return outputs;
}

type WorkerMessage =
  | { kind: "started"; operationId?: string }
  | { kind: "origin"; request: SandboxOriginApprovalRequest }
  | { kind: "progress"; progress: SandboxDownloadProgress }
  | { kind: "result"; result: SandboxDownloadResult }
  | { kind: "failure"; message: string; code?: string };

export class MxcFileDownloadSandbox implements FileDownloadSandbox {
  constructor(private readonly options: MxcFileDownloadSandboxOptions) {}

  async download(input: SandboxDownloadInput): Promise<SandboxDownloadResult> {
    input.signal.throwIfAborted();
    const paths = this.options.getRuntimePaths();
    let scratch = "";
    const isolation = new MxcProcessIsolation({
      ...(this.options.platform ? { platform: this.options.platform } : {}),
      ...(this.options.nodeVersion ? { nodeVersion: this.options.nodeVersion } : {}),
      getRuntimePaths: () => paths,
      makeScratchDirectory: async (parent) => {
        scratch = path.join(parent, `demo-creator-file-download-${randomUUID()}`);
        await mkdir(scratch, { recursive: true, mode: 0o700 });
        return scratch;
      },
      // The service removes retained output only after the host has validated
      // and moved it into the feature's private scratch area.
      removeScratchDirectory: async () => {},
      createPolicy: ({ scratchDirectory }) => ({
        network: {
          egress: { default: "allow" },
          ingress: { default: "deny", hostLoopback: "deny" },
        },
        ui: { disable: false, clipboard: "none", allowInputInjection: false },
        filesystem: { readonlyPaths: [paths.workerScriptPath], readwritePaths: [], deniedPaths: [] },
        environment: {
          SystemRoot: paths.systemRoot,
          TEMP: scratchDirectory,
          TMP: scratchDirectory,
          USERPROFILE: scratchDirectory,
          APPDATA: scratchDirectory,
          LOCALAPPDATA: scratchDirectory,
          ELECTRON_RUN_AS_NODE: "1",
        },
        timeoutMs: 24 * 60 * 60 * 1000,
      }),
    });
    const command = [
      quoteWindowsArgument(paths.executablePath),
      "--preserve-symlinks",
      "--preserve-symlinks-main",
      quoteWindowsArgument(paths.workerScriptPath),
      "download",
    ].join(" ");

    let result: SandboxDownloadResult | undefined;
    let failure: unknown;
    let approvalFailure: unknown;
    let cleanupConfirmed = true;
    let lease: Awaited<ReturnType<MxcProcessIsolation["launch"]>> | undefined;
    try {
      input.onProgress?.({ phase: "starting" });
      lease = await isolation.launch(command, input.signal);
      if (!lease.standardInput || !lease.standardOutput) {
        throw new Error("The file download sandbox did not provide its required pipes.");
      }
      const stdin = lease.standardInput;
      stdin.on("error", () => {});
      lease.standardError?.resume();
      const outputPath = path.join(scratch, "download.bin");
      const operationId = randomUUID();
      const request = JSON.stringify({
        operationId,
        url: input.url,
        format: input.format,
        maxBytes: input.maxBytes,
        outputPath: "download.bin",
      }) + "\n";
      await writePipeLine(stdin, request);

      let executionStarted = false;
      const markExecutionStarted = (): void => {
        if (executionStarted) return;
        executionStarted = true;
        input.onExecutionStarted?.();
      };
      const handleLine = async (rawLine: string): Promise<boolean> => {
        const line = rawLine.trim();
        if (!line) return false;
        const message = JSON.parse(line) as WorkerMessage;
        if (message.kind === "started") {
          if (message.operationId === operationId) {
            markExecutionStarted();
          }
          return false;
        }
        if (message.kind === "origin") {
          input.onProgress?.({ phase: "approval" });
          let approved = false;
          try {
            await input.authorizeOrigin(message.request);
            approved = true;
          } catch (error) {
            approvalFailure = error;
            approved = false;
          }
          if (!stdin.destroyed && !stdin.writableEnded) {
            try {
              await writePipeLine(stdin, `${JSON.stringify({ approved })}\n`);
              if (!approved) stdin.end();
            } catch (error) {
              if (!approvalFailure) approvalFailure = error;
            }
          }
          return false;
        }
        if (message.kind === "result") {
          result = message.result;
          input.onProgress?.({ phase: "complete", bytes: result.sizeBytes, totalBytes: result.sizeBytes, percent: 100 });
          return true;
        }
        if (message.kind === "progress") {
          input.onProgress?.(message.progress);
          return false;
        }
        failure = Object.assign(new Error(message.message), {
          ...(message.code ? { code: message.code } : {}),
        });
        return true;
      };

      let buffered: Buffer = Buffer.alloc(0);
      let stopped = false;
      // After a result, close stdin so the worker exits, then drain stdout to its
      // end. Breaking out of this loop destroys the stream, which makes
      // lease.wait() reject with an AbortError.
      for await (const chunk of lease.standardOutput) {
        input.signal.throwIfAborted();
        if (stopped) continue;
        buffered = Buffer.concat([buffered, Buffer.from(chunk)]);
        for (;;) {
          const newline = buffered.indexOf("\n");
          if (newline < 0) break;
          const line = buffered.subarray(0, newline).toString("utf8");
          buffered = buffered.subarray(newline + 1);
          if (await handleLine(line)) {
            stopped = true;
            break;
          }
        }
        if (failure || approvalFailure) break;
        if (stopped && !stdin.destroyed && !stdin.writableEnded) {
          stdin.end();
        }
      }
      if (!stopped && buffered.byteLength > 0) {
        await handleLine(buffered.toString("utf8"));
      }
      if (!stdin.destroyed && !stdin.writableEnded) {
        stdin.end();
      }
      if (approvalFailure) {
        if (!(await lease.terminateAndWait())) {
          cleanupConfirmed = false;
          throw new Error("The file download sandbox did not stop.");
        }
        throw approvalFailure;
      }
      if (failure) {
        if (!(await lease.terminateAndWait())) {
          cleanupConfirmed = false;
          throw new Error("The file download sandbox did not stop.");
        }
        throw failure;
      }
      await lease.wait();
      if (!result) throw new Error("The file download sandbox returned no result.");
      const stat = await lstat(outputPath);
      if (!stat.isFile() || stat.isSymbolicLink()) {
        throw new Error("The file download sandbox did not produce a regular file.");
      }
      const bytes = await readFile(outputPath);
      if (bytes.byteLength !== result.sizeBytes ||
          createHash("sha256").update(bytes).digest("hex") !== result.sha256) {
        throw new Error("The file download sandbox output failed its integrity check.");
      }
      await mkdir(path.dirname(input.destinationPath), { recursive: true });
      await cp(outputPath, input.destinationPath);
      return result;
    } catch (error) {
      if (lease && cleanupConfirmed) {
        if (!(await lease.terminateAndWait())) {
          cleanupConfirmed = false;
          throw new Error("The file download sandbox did not stop.");
        }
      }
      throw error;
    } finally {
      if (scratch && cleanupConfirmed) await rm(scratch, { recursive: true, force: true });
    }
  }

  async inspectArchive(input: {
    sourcePath: string;
    format: "zip" | "tgz";
    signal: AbortSignal;
    onExecutionStarted?(): void;
  }) {
    const result = await this.runArchiveWorker(
      "inspect-archive", input.sourcePath, input.format, input.signal, undefined, input.onExecutionStarted,
    );
    return result.archive;
  }

  async extractArchiveEntries(input: {
    sourcePath: string;
    format: "zip" | "tgz";
    paths: readonly string[];
    signal: AbortSignal;
    onExecutionStarted?(): void;
  }) {
    const result = await this.runArchiveWorker(
      "extract-archive", input.sourcePath, input.format, input.signal, input.paths, input.onExecutionStarted,
    );
    return result.outputs.map((item: { path: string; bytes: Uint8Array }) => ({
      path: item.path,
      bytes: item.bytes,
    }));
  }

  private async runArchiveWorker(
    action: "inspect-archive" | "extract-archive",
    sourcePath: string,
    format: "zip" | "tgz",
    signal: AbortSignal,
    paths?: readonly string[],
    onExecutionStarted?: () => void,
  ): Promise<any> {
    signal.throwIfAborted();
    const pathsConfig = this.options.getRuntimePaths();
    let scratch = "";
    const isolation = new MxcProcessIsolation({
      ...(this.options.platform ? { platform: this.options.platform } : {}),
      ...(this.options.nodeVersion ? { nodeVersion: this.options.nodeVersion } : {}),
      getRuntimePaths: () => pathsConfig,
      makeScratchDirectory: async (parent) => {
        scratch = path.join(parent, `demo-creator-file-archive-${randomUUID()}`);
        await mkdir(scratch, { recursive: true, mode: 0o700 });
        await cp(sourcePath, path.join(scratch, "source.bin"));
        return scratch;
      },
      removeScratchDirectory: async () => {},
      createPolicy: ({ scratchDirectory }) => ({
        network: { egress: { default: "deny" }, ingress: { default: "deny", hostLoopback: "deny" } },
        ui: { disable: false, clipboard: "none", allowInputInjection: false },
        filesystem: { readonlyPaths: [pathsConfig.workerScriptPath], readwritePaths: [], deniedPaths: [] },
        environment: {
          SystemRoot: pathsConfig.systemRoot,
          TEMP: scratchDirectory,
          TMP: scratchDirectory,
          USERPROFILE: scratchDirectory,
          APPDATA: scratchDirectory,
          LOCALAPPDATA: scratchDirectory,
          ELECTRON_RUN_AS_NODE: "1",
        },
        timeoutMs: 24 * 60 * 60 * 1000,
      }),
    });
    const command = [
      quoteWindowsArgument(pathsConfig.executablePath),
      "--preserve-symlinks",
      "--preserve-symlinks-main",
      quoteWindowsArgument(pathsConfig.workerScriptPath),
      action,
    ].join(" ");
    let lease: Awaited<ReturnType<MxcProcessIsolation["launch"]>> | undefined;
    try {
      lease = await isolation.launch(command, signal);
      if (!lease.standardInput || !lease.standardOutput) throw new Error("The archive sandbox pipes are unavailable.");
      const stdin = lease.standardInput;
      stdin.on("error", () => {});
      lease.standardError?.resume();
      const operationId = randomUUID();
      const payload = `${JSON.stringify({ operationId, format, ...(paths ? { paths } : {}) })}\n`;
      await writePipeLine(stdin, payload);
      stdin.end();

      let executionStarted = false;
      const markExecutionStarted = (): void => {
        if (executionStarted) return;
        executionStarted = true;
        onExecutionStarted?.();
      };
      const pendingChunks: Buffer[] = [];
      let resultMessage: any;
      let failure: Error | undefined;
      let stopped = false;
      const handleLine = (rawLine: string): boolean => {
        const line = rawLine.trim();
        if (!line) return false;
        const parsed = JSON.parse(line) as {
          kind?: string;
          operationId?: string;
          message?: string;
          code?: string;
          entryPath?: string;
          limit?: number;
          limitBytes?: number;
        };
        if (parsed.kind === "started") {
          if (parsed.operationId === operationId) {
            markExecutionStarted();
          }
          return false;
        }
        if (parsed.kind === "result") {
          resultMessage = parsed;
          return true;
        }
        if (parsed.kind === "failure") {
          const message = parsed.message ?? "The archive sandbox failed.";
          if (parsed.code && ARCHIVE_ERROR_CODES.has(parsed.code as ArchiveErrorCode)) {
            failure = new ArchiveReaderError(parsed.code as ArchiveErrorCode, message, {
              ...(typeof parsed.entryPath === "string" ? { entryPath: parsed.entryPath } : {}),
              ...(typeof parsed.limit === "number" ? { limit: parsed.limit } : {}),
              ...(typeof parsed.limitBytes === "number" ? { limitBytes: parsed.limitBytes } : {}),
            });
          } else {
            failure = Object.assign(new Error(message), {
              ...(parsed.code ? { code: parsed.code } : {}),
            });
          }
          return true;
        }
        return false;
      };
      // Drain stdout to its end. Breaking out of this loop destroys the stream,
      // which makes lease.wait() reject with an AbortError.
      for await (const chunk of lease.standardOutput) {
        signal.throwIfAborted();
        if (stopped) continue;
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        let start = 0;
        for (;;) {
          const newline = buf.indexOf(0x0a, start);
          if (newline < 0) break;
          const tail = buf.subarray(start, newline);
          const line = pendingChunks.length > 0
            ? Buffer.concat([...pendingChunks, tail]).toString("utf8")
            : tail.toString("utf8");
          pendingChunks.length = 0;
          start = newline + 1;
          if (handleLine(line)) {
            stopped = true;
            break;
          }
        }
        if (failure) break;
        if (stopped) continue;
        if (start < buf.byteLength) {
          pendingChunks.push(buf.subarray(start));
        }
      }
      if (!stopped && pendingChunks.length > 0) {
        handleLine(Buffer.concat(pendingChunks).toString("utf8"));
      }
      if (failure) {
        if (!(await lease.terminateAndWait())) {
          throw new Error("The archive sandbox did not stop.");
        }
        throw failure;
      }
      await lease.wait();
      if (!resultMessage || resultMessage.kind !== "result") {
        throw new Error("The archive sandbox failed.");
      }
      if (action === "inspect-archive") return resultMessage;
      const manifest = JSON.parse(await readFile(path.join(scratch, "manifest.json"), "utf8")) as
        ArchiveOutputManifestItem[];
      const outputs = await readArchiveOutputs(scratch, manifest);
      return {
        ...resultMessage,
        outputs,
      };
    } finally {
      if (lease && !(await lease.terminateAndWait())) {
        throw new Error("The archive sandbox did not stop.");
      }
      if (scratch) await rm(scratch, { recursive: true, force: true });
    }
  }
}
