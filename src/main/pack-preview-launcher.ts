import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import type { ChildProcessByStdio } from "node:child_process";
import type { Readable, Writable } from "node:stream";
import type {
  PackPreviewProcessLeaseV1,
  PackPreviewProcessPipeV1,
} from "../shared/pack-preview-process.js";
import type { PackPreviewIsolationPortV1 } from "./mxc-pack-preview-isolation.js";
import {
  PackPreviewIsolationUnavailableError,
  type PackPreviewIsolationRequestV1,
} from "./mxc-pack-preview-isolation.js";
import { packPreviewHelperSwitchV1 } from "./pack-preview-dispatch.js";
import { PackPreviewSettingsStore } from "./pack-preview-settings-store.js";

export interface PackPreviewElectronRuntimeV1 {
  platform: NodeJS.Platform;
  executablePath: string;
  helperAppDirectory: string;
  tempDirectory: string;
  systemRoot: string;
}

export interface PackPreviewOrdinaryProcessPortV1 {
  ensureReady?(): Promise<void>;
  launch(request: PackPreviewIsolationRequestV1): Promise<PackPreviewProcessLeaseV1>;
}

export interface PackBuildWorkerReadinessV1 {
  ensureReady(): Promise<void>;
}

type HelperChild = ChildProcessByStdio<Writable, Readable, Readable>;

export class PackSplitPreviewIsolationV1 implements PackPreviewIsolationPortV1 {
  constructor(
    private readonly worker: PackBuildWorkerReadinessV1,
    private readonly display: PackPreviewOrdinaryProcessPortV1,
    private readonly runtimeAcceptance: "pending" | "accepted" = "pending",
  ) {}

  async ensureReady(): Promise<void> {
    await this.worker.ensureReady();
    await this.display.ensureReady?.();
  }

  async launch(request: PackPreviewIsolationRequestV1): Promise<PackPreviewProcessLeaseV1> {
    this.requireAcceptance();
    if (request.signal.aborted) {
      throw new PackPreviewIsolationUnavailableError("cancelled", "The Pack preview launch was cancelled.");
    }
    await this.ensureReady();
    const lease = await this.display.launch(request);
    if (request.signal.aborted) {
      if (!await lease.terminateAndWait()) {
        throw new PackPreviewIsolationUnavailableError("cleanup-unconfirmed", "The Pack preview process tree did not stop.");
      }
      throw new PackPreviewIsolationUnavailableError("cancelled", "The Pack preview launch was cancelled.");
    }
    return { ...lease, mode: "split-sandboxed" };
  }

  private requireAcceptance(): void {
    if (this.runtimeAcceptance !== "accepted") {
      throw new PackPreviewIsolationUnavailableError(
        "runtime-acceptance-pending",
        "The split Pack preview remains disabled until its acceptance gate is approved.",
      );
    }
  }
}

export class PackPreviewLauncherV1 implements PackPreviewIsolationPortV1 {
  constructor(
    private readonly settings: PackPreviewSettingsStore,
    private readonly split: PackPreviewIsolationPortV1,
    private readonly ordinary: PackPreviewOrdinaryProcessPortV1,
  ) {}

  launch(request: PackPreviewIsolationRequestV1): Promise<PackPreviewProcessLeaseV1> {
    return this.settings.withLaunchAdmission(async (status) => {
      if (request.signal.aborted) {
        throw new PackPreviewIsolationUnavailableError("cancelled", "The Pack preview launch was cancelled.");
      }
      if (!status.effectiveMode) {
        throw new PackPreviewIsolationUnavailableError(
          status.capability.state === "unsupported" ? "sdk-runtime-unsupported" : "probe-failed",
          status.capability.reason,
        );
      }
      if (status.effectiveMode === "split-sandboxed" && status.capability.state !== "supported") {
        throw new PackPreviewIsolationUnavailableError(
          status.capability.state === "unsupported" ? "sdk-runtime-unsupported" : "probe-failed",
          status.capability.reason,
        );
      }
      await this.split.ensureReady?.();
      await this.ordinary.ensureReady?.();
      if (request.signal.aborted) {
        throw new PackPreviewIsolationUnavailableError("cancelled", "The Pack preview launch was cancelled.");
      }
      const lease = await (status.effectiveMode === "split-sandboxed"
        ? this.split.launch(request)
        : this.ordinary.launch(request));
      if (request.signal.aborted) {
        const cleaned = await lease.terminateAndWait();
        if (!cleaned) {
          throw new PackPreviewIsolationUnavailableError("cleanup-unconfirmed", "The Pack preview process tree did not stop.");
        }
        throw new PackPreviewIsolationUnavailableError("cancelled", "The Pack preview launch was cancelled.");
      }
      return {
        ...lease,
        mode: status.effectiveMode,
        preferenceRevision: status.revision,
      };
    }, request.signal);
  }
}

export class ElectronPackPreviewProcessLauncherV1 implements PackPreviewOrdinaryProcessPortV1 {
  private orphanCleanup: (() => Promise<boolean>) | undefined;

  constructor(
    private readonly runtime: () => PackPreviewElectronRuntimeV1,
    private readonly spawnProcess: typeof spawn = spawn,
    private readonly makeScratch: (parent: string) => Promise<string> =
      async (parent) => {
        await mkdir(parent, { recursive: true });
        return mkdtemp(path.join(parent, "demo-creator-pack-preview-"));
      },
    private readonly removeScratch: (directory: string) => Promise<void> =
      (directory) => rm(directory, { recursive: true, force: true }),
    private readonly makeProfileDirectory: (directory: string) => Promise<unknown> =
      (directory) => mkdir(directory, { recursive: true }),
  ) {}

  async launch(request: PackPreviewIsolationRequestV1): Promise<PackPreviewProcessLeaseV1> {
    await this.ensureReady();
    const runtime = this.runtime();
    if (runtime.platform !== "win32") {
      throw new PackPreviewIsolationUnavailableError("unsupported-backend", "The Pack preview helper requires Windows.");
    }
    if (request.signal.aborted) {
      throw new PackPreviewIsolationUnavailableError("cancelled", "The Pack preview launch was cancelled.");
    }
    const scratch = await this.makeScratch(runtime.tempDirectory);
    let child: HelperChild | undefined;
    let terminateAndWait: (() => Promise<boolean>) | undefined;
    let stderrText = "";
    try {
      await this.makeProfileDirectory(path.join(scratch, "AppData", "Roaming"));
      await this.makeProfileDirectory(path.join(scratch, "AppData", "Local"));
      if (request.signal.aborted) {
        throw new PackPreviewIsolationUnavailableError("cancelled", "The Pack preview launch was cancelled.");
      }
      child = this.spawnProcess(runtime.executablePath, [runtime.helperAppDirectory, packPreviewHelperSwitchV1], {
        cwd: scratch,
        env: {
          SystemRoot: runtime.systemRoot,
          TEMP: scratch,
          TMP: scratch,
          USERPROFILE: scratch,
          APPDATA: scratch,
          LOCALAPPDATA: scratch,
        },
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
        shell: false,
      }) as unknown as HelperChild;
      child.stderr.on("data", (chunk: Uint8Array) => {
        stderrText = `${stderrText}${Buffer.from(chunk).toString("utf8")}`.slice(-8192);
      });
      const processId = child.pid;
      if (!Number.isSafeInteger(processId) || !processId) {
        throw new Error("The Pack preview helper did not return a process identity.");
      }
      const exited = waitForChild(child);
      const pipe = createPipe(child, () => stderrText);
      const treeState = { confirmed: false };
      let cleanup: Promise<boolean> | undefined;
      terminateAndWait = (): Promise<boolean> => {
        if (!cleanup) {
          cleanup = terminateWindowsTree(
            processId,
            runtime.systemRoot,
            child!,
            exited,
            () => this.removeScratch(scratch),
            this.spawnProcess,
            treeState,
          ).then((confirmed) => {
            if (!confirmed) {
              cleanup = undefined;
              this.orphanCleanup = terminateAndWait;
            } else if (this.orphanCleanup === terminateAndWait) {
              this.orphanCleanup = undefined;
            }
            return confirmed;
          });
        }
        return cleanup;
      };
      const lease: PackPreviewProcessLeaseV1 = {
        binding: request.binding,
        generation: request.generation,
        identity: `electron-helper:${processId}`,
        mode: "non-sandboxed",
        pipe,
        terminateAndWait,
      };
      if (request.signal.aborted) {
        await terminateAndWait();
        throw new PackPreviewIsolationUnavailableError("cancelled", "The Pack preview launch was cancelled.");
      }
      request.signal.addEventListener("abort", () => { void terminateAndWait?.(); }, { once: true });
      return lease;
    } catch (error) {
      if (terminateAndWait) {
        const stopped = await terminateAndWait();
        if (!stopped) {
          throw new PackPreviewIsolationUnavailableError("cleanup-unconfirmed", "The Pack preview process tree did not stop.");
        }
      } else {
        if (child?.pid) {
          child.kill();
          await waitForChild(child);
        }
        await this.removeScratch(scratch);
      }
      throw error;
    }
  }

  async ensureReady(): Promise<void> {
    if (this.orphanCleanup) {
      if (!await this.orphanCleanup()) {
        throw new PackPreviewIsolationUnavailableError("cleanup-unconfirmed", "The previous Pack preview may still be running.");
      }
      this.orphanCleanup = undefined;
    }
  }
}

function createPipe(child: HelperChild, stderrText: () => string): PackPreviewProcessPipeV1 {
  const iterator = child.stdout[Symbol.asyncIterator]();
  let childClosed = false;
  let stdinFailure: Error | undefined;
  child.once("close", () => { childClosed = true; });
  child.stdin.on("error", (error: Error) => { stdinFailure ??= error; });
  return {
    async read(signal) {
      if (signal.aborted) throw new Error("The Pack preview helper stopped.");
      return new Promise<Uint8Array | null>((resolve, reject) => {
        let settled = false;
        const settle = (action: () => void) => {
          if (settled) return;
          settled = true;
          signal.removeEventListener("abort", abort);
          child.off("close", finish);
          action();
        };
        const abort = () => settle(() => reject(new Error("The Pack preview helper stopped.")));
        const finish = () => settle(() => {
          const details = stderrText().trim();
          const status = child.signalCode
            ? `signal ${child.signalCode}`
            : `exit code ${child.exitCode ?? "unknown"}`;
          reject(new Error(
            `The Pack preview helper exited with ${status}.${details ? `\n${details}` : ""}`,
          ));
        });
        signal.addEventListener("abort", abort, { once: true });
        void iterator.next().then((result) => {
          if (result.done) {
            if (settled) return;
            if (childClosed) finish();
            else child.once("close", finish);
            return;
          }
          settle(() => resolve(new Uint8Array(result.value)));
        }, (error: unknown) => {
          settle(() => {
            const details = stderrText().trim();
            reject(new Error(
              `The Pack preview helper output failed.${details ? `\n${details}` : ""}`,
              { cause: error },
            ));
          });
        });
      });
    },
    write(bytes, signal) {
      if (signal.aborted || child.stdin.destroyed) return Promise.reject(new Error("The Pack preview helper stopped."));
      if (stdinFailure) return Promise.reject(stdinFailure);
      return new Promise<void>((resolve, reject) => {
        let settled = false;
        const finish = (error?: Error | null) => {
          if (settled) return;
          settled = true;
          child.stdin.off("error", onError);
          if (error ?? stdinFailure) reject(error ?? stdinFailure);
          else resolve();
        };
        const onError = (error: Error) => finish(error);
        child.stdin.once("error", onError);
        try {
          child.stdin.write(Buffer.from(bytes), finish);
        } catch (error) {
          finish(error instanceof Error ? error : new Error(String(error)));
        }
      });
    },
    async close() {
      if (!child.stdin.destroyed) child.stdin.end();
    },
  };
}

function waitForChild(child: HelperChild): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    child.once("exit", () => resolve());
    child.once("error", () => resolve());
  });
}

async function terminateWindowsTree(
  processId: number,
  systemRoot: string,
  child: HelperChild,
  exited: Promise<void>,
  removeScratch: () => Promise<void>,
  spawnProcess: typeof spawn,
  treeState: { confirmed: boolean },
): Promise<boolean> {
  try {
    if (!treeState.confirmed) {
      if (child.exitCode !== null || child.signalCode !== null) return false;
      const taskkill = spawnProcess(path.join(systemRoot, "System32", "taskkill.exe"), [
        "/PID", String(processId), "/T", "/F",
      ], {
        env: { SystemRoot: systemRoot },
        stdio: "ignore",
        windowsHide: true,
        shell: false,
      });
      let code: number | null;
      try {
        code = await withTimeout(new Promise<number | null>((resolve) => {
        taskkill.once("error", () => resolve(null));
        taskkill.once("exit", (exitCode) => resolve(exitCode));
        }), 10_000);
      } catch {
        taskkill.kill();
        return false;
      }
      if (code !== 0) return false;
      treeState.confirmed = true;
    }
    await withTimeout(exited, 10_000);
    await removeScratch();
    return true;
  } catch {
    return false;
  }

  function withTimeout<T>(promise: Promise<T>, milliseconds: number): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("process-timeout")), milliseconds);
      promise.then(
        (value) => { clearTimeout(timer); resolve(value); },
        (error: unknown) => { clearTimeout(timer); reject(error); },
      );
    });
  }
}
