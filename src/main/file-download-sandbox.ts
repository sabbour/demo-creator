import { createHash, randomUUID } from "node:crypto";
import { cp, lstat, mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import {
  MxcProcessIsolation,
  quoteWindowsArgument,
  type MxcProcessRuntimePathsV1,
} from "./mxc-process-isolation.js";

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
  }): Promise<Array<{ path: string; bytes: Uint8Array }>>;
}

export interface MxcFileDownloadSandboxOptions {
  getRuntimePaths(): MxcProcessRuntimePathsV1 & {
    workerScriptPath: string;
  };
  platform?: NodeJS.Platform;
  nodeVersion?: string;
}

type WorkerMessage =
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
    let lease: Awaited<ReturnType<MxcProcessIsolation["launch"]>> | undefined;
    try {
      input.onProgress?.({ phase: "starting" });
      lease = await isolation.launch(command, input.signal);
      if (!lease.standardInput || !lease.standardOutput) {
        throw new Error("The file download sandbox did not provide its required pipes.");
      }
      lease.standardError?.resume();
      const outputPath = path.join(scratch, "download.bin");
      const request = JSON.stringify({
        url: input.url,
        format: input.format,
        maxBytes: input.maxBytes,
        outputPath: "download.bin",
      }) + "\n";
      if (!lease.standardInput.write(request)) {
        await new Promise<void>((resolve) => lease!.standardInput!.once("drain", resolve));
      }

      let buffered = "";
      for await (const chunk of lease.standardOutput) {
        input.signal.throwIfAborted();
        buffered += Buffer.from(chunk).toString("utf8");
        for (;;) {
          const newline = buffered.indexOf("\n");
          if (newline < 0) break;
          const line = buffered.slice(0, newline).trim();
          buffered = buffered.slice(newline + 1);
          if (!line) continue;
          const message = JSON.parse(line) as WorkerMessage;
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
            lease.standardInput.write(`${JSON.stringify({ approved })}\n`);
          } else if (message.kind === "result") {
            result = message.result;
            input.onProgress?.({ phase: "complete", bytes: result.sizeBytes, totalBytes: result.sizeBytes, percent: 100 });
          } else if (message.kind === "progress") {
            input.onProgress?.(message.progress);
          } else {
            failure = Object.assign(new Error(message.message), { code: message.code });
          }

        }
      }
      await lease.wait();
      if (approvalFailure) throw approvalFailure;
      if (failure) throw failure;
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
      if (lease) await lease.terminateAndWait();
      throw error;
    } finally {
      if (scratch) await rm(scratch, { recursive: true, force: true });
    }
  }

  async inspectArchive(input: {
    sourcePath: string;
    format: "zip" | "tgz";
    signal: AbortSignal;
  }) {
    const result = await this.runArchiveWorker("inspect-archive", input.sourcePath, input.format, input.signal);
    return result.archive;
  }

  async extractArchiveEntries(input: {
    sourcePath: string;
    format: "zip" | "tgz";
    paths: readonly string[];
    signal: AbortSignal;
  }) {
    const result = await this.runArchiveWorker(
      "extract-archive", input.sourcePath, input.format, input.signal, input.paths,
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
  ): Promise<any> {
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
      lease.standardError?.resume();
      lease.standardInput.write(`${JSON.stringify({ format, ...(paths ? { paths } : {}) })}\n`);
      let text = "";
      for await (const chunk of lease.standardOutput) text += Buffer.from(chunk).toString("utf8");
      await lease.wait();
      const message = JSON.parse(text.trim().split("\n").at(-1) ?? "{}");
      if (message.kind !== "result") throw new Error(message.message ?? "The archive sandbox failed.");
      if (action === "inspect-archive") return message;
      const manifest = JSON.parse(await readFile(path.join(scratch, "manifest.json"), "utf8")) as
        Array<{ path: string; file: string; sizeBytes: number }>;
      const outputs = await Promise.all(manifest.map(async (item) => {
        const bytes = await readFile(path.join(scratch, item.file));
        if (bytes.byteLength !== item.sizeBytes) {
          throw new Error("The archive sandbox output size is invalid.");
        }
        return { path: item.path, bytes: new Uint8Array(bytes) };
      }));
      return {
        ...message,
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
