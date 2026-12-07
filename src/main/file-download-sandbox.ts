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
}

export interface SandboxDownloadResult {
  readonly finalUrl: string;
  readonly sizeBytes: number;
  readonly sha256: string;
}

export interface FileDownloadSandbox {
  download(input: SandboxDownloadInput): Promise<SandboxDownloadResult>;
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
}
