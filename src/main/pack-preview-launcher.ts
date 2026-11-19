import { randomUUID } from "node:crypto";
import type {
  PackPreviewProcessLeaseV1,
} from "../shared/pack-preview-process.js";
import type { PackPreviewIsolationPortV1, PackPreviewIsolationRequestV1 } from "./mxc-pack-preview-isolation.js";
import {
  PackPreviewIsolationUnavailableError,
} from "./mxc-pack-preview-isolation.js";
import { PackPreviewSettingsStore } from "./pack-preview-settings-store.js";
import {
  runPackPreviewSessionV1,
  type PackPreviewRendererFactory,
  type PackPreviewSessionCleanupV1,
} from "./pack-preview-session.js";
import { createPackPreviewProcessPipePairV1 } from "./pack-preview-memory-pipe.js";

export interface PackPreviewOrdinaryProcessPortV1 {
  ensureReady?(): Promise<void>;
  launch(request: PackPreviewIsolationRequestV1): Promise<PackPreviewProcessLeaseV1>;
}

export interface PackBuildWorkerReadinessV1 {
  ensureReady(): Promise<void>;
}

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
        throw new PackPreviewIsolationUnavailableError("cleanup-unconfirmed", "The Pack preview view did not close.");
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
          throw new PackPreviewIsolationUnavailableError("cleanup-unconfirmed", "The Pack preview view did not close.");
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

export class PackPreviewWebContentsViewLauncherV1 implements PackPreviewOrdinaryProcessPortV1 {
  constructor(
    private readonly rendererFactory: PackPreviewRendererFactory,
    private readonly cleanupTimeoutMs = 10_000,
  ) {}

  async launch(request: PackPreviewIsolationRequestV1): Promise<PackPreviewProcessLeaseV1> {
    if (request.signal.aborted) {
      throw new PackPreviewIsolationUnavailableError("cancelled", "The Pack preview launch was cancelled.");
    }
    const [mainPipe, rendererPipe] = createPackPreviewProcessPipePairV1();
    const controller = new AbortController();
    const cleanupState: PackPreviewSessionCleanupV1 = {
      viewConfirmed: false,
      pipeConfirmed: false,
    };
    const run = runPackPreviewSessionV1(
      rendererPipe,
      this.rendererFactory,
      controller.signal,
      cleanupState,
    );
    const cleanupConfirmed = () =>
      cleanupState.viewConfirmed && cleanupState.pipeConfirmed;
    let sessionSettled = false;
    const settled = run.then(cleanupConfirmed, cleanupConfirmed).finally(() => {
      sessionSettled = true;
    });
    let cleanup: Promise<boolean> | undefined;
    const onAbort = () => { void terminateAndWait(); };
    const terminateAndWait = (): Promise<boolean> => {
      if (!cleanup) {
        cleanup = (async () => {
          request.signal.removeEventListener("abort", onAbort);
          controller.abort();
          try { await mainPipe.close(); } catch { return false; }
          let timer: ReturnType<typeof setTimeout> | undefined;
          const retry = sessionSettled && cleanupState.retry
            ? cleanupState.retry().then(cleanupConfirmed, cleanupConfirmed)
            : settled;
          const stopped = await Promise.race([
            retry,
            new Promise<boolean>((resolve) => {
              timer = setTimeout(() => resolve(false), this.cleanupTimeoutMs);
            }),
          ]);
          if (timer) clearTimeout(timer);
          return stopped;
        })().then((stopped) => {
          if (!stopped) cleanup = undefined;
          return stopped;
        }, () => {
          cleanup = undefined;
          return false;
        });
      }
      return cleanup;
    };
    const lease: PackPreviewProcessLeaseV1 = {
      binding: request.binding,
      generation: request.generation,
      identity: `web-contents-view:${randomUUID()}`,
      mode: "non-sandboxed",
      pipe: mainPipe,
      terminateAndWait,
    };
    request.signal.addEventListener("abort", onAbort, { once: true });
    if (request.signal.aborted) {
      await terminateAndWait();
      throw new PackPreviewIsolationUnavailableError("cancelled", "The Pack preview launch was cancelled.");
    }
    return lease;
  }
}
