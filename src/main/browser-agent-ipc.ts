import { randomUUID } from "node:crypto";
import type { BrowserWindow, IpcMain, IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import {
  browserAgentChannels,
  type BrowserComponentActionApprovalPayload,
  type BrowserComponentActionApprovalResult,
  type BrowserOriginApprovalResolution,
  type BrowserOriginApprovalResult,
} from "../shared/browser-agent.js";
import { BrowserAgentControl } from "./browser-agent-control.js";
import { normalizePackScopeKey } from "./browser-owner-adapters.js";

type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;

export interface BrowserAgentIpcOptions {
  ipcMain: Pick<IpcMain, "handle" | "removeHandler">;
  requireTrustedWindow(event: IpcMainInvokeEvent): BrowserWindow;
  getControl(window: BrowserWindow): BrowserAgentControl;
  cancelChatWork(window: BrowserWindow): Promise<void>;
  /** Returns the browser from manual control to app control before a new share. */
  prepareShare?(window: BrowserWindow, browserId: string): Promise<void>;
  resolveOriginApproval?(
    window: BrowserWindow,
    requestId: string,
    resolution: BrowserOriginApprovalResolution,
  ): void;
}

function normalizeResolution(
  resolution: BrowserOriginApprovalResolution,
): { approved: true } | { approved: false; reason: "denied" | "ui-unavailable" } {
  if (typeof resolution === "boolean") {
    return resolution ? { approved: true } : { approved: false, reason: "denied" };
  }
  if ("choice" in resolution) {
    return { approved: false, reason: "denied" };
  }
  return resolution.approved
    ? { approved: true }
    : { approved: false, reason: resolution.reason };
}

export class BrowserOriginApprovalManager {
  private readonly pending = new Map<string, {
    window: BrowserWindow;
    kind: "origin" | "component-action";
    resolveRaw: (resolution: BrowserOriginApprovalResolution) => void;
    cancel: (reason: "ui-unavailable" | "request-ended" | "timeout") => void;
  }>();

  requestApproval(
    window: BrowserWindow,
    origin: string,
    signal?: AbortSignal,
    ownerKind?: "pack" | "resource" | "reference",
    packScopeKey?: string,
  ): Promise<BrowserOriginApprovalResult> {
    if (signal?.aborted) {
      return Promise.resolve({ approved: false, reason: "request-ended" });
    }
    if (window.isDestroyed() || window.webContents.isDestroyed()) {
      return Promise.resolve({ approved: false, reason: "ui-unavailable" });
    }
    const requestId = randomUUID();
    return new Promise<BrowserOriginApprovalResult>((resolve) => {
      let settled = false;
      const finish = (result: BrowserOriginApprovalResult, notifyRenderer = true) => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener("abort", onAbort);
        window.removeListener("closed", onClosed);
        this.pending.delete(requestId);
        if (notifyRenderer && !result.approved && !window.isDestroyed() &&
            !window.webContents.isDestroyed()) {
          window.webContents.send(browserAgentChannels.originApprovalCancelled, requestId);
        }
        resolve(result);
      };
      const onAbort = () => finish({ approved: false, reason: "request-ended" });
      const onClosed = () => finish({ approved: false, reason: "ui-unavailable" });
      this.pending.set(requestId, {
        window,
        kind: "origin",
        resolveRaw: (resolution) => {
          if ("choice" in (typeof resolution === "object" && resolution ? resolution : {})) {
            finish({ approved: false, reason: "denied" }, false);
            return;
          }
          finish(normalizeResolution(resolution), false);
        },
        cancel: (reason) => finish({ approved: false, reason: reason === "timeout" ? "ui-unavailable" : reason }),
      });
      signal?.addEventListener("abort", onAbort, { once: true });
      window.once("closed", onClosed);
      try {
        window.webContents.send(browserAgentChannels.originApprovalRequested, {
          requestId,
          origin,
          ...(ownerKind ? { ownerKind } : {}),
          ...(packScopeKey ? { packScopeKey } : {}),
        });
      } catch {
        finish({ approved: false, reason: "ui-unavailable" });
      }
    });
  }

  requestComponentActionApproval(
    window: BrowserWindow,
    origin: string,
    componentAction: BrowserComponentActionApprovalPayload,
    signal?: AbortSignal,
    ownerKind?: "pack" | "resource" | "reference",
    packScopeKey?: string,
    timeoutMs = 120_000,
  ): Promise<BrowserComponentActionApprovalResult> {
    if (signal?.aborted) {
      return Promise.resolve({ decision: "cancelled", reason: "request-ended" });
    }
    if (window.isDestroyed() || window.webContents.isDestroyed()) {
      return Promise.resolve({ decision: "cancelled", reason: "ui-unavailable" });
    }
    const requestId = randomUUID();
    return new Promise<BrowserComponentActionApprovalResult>((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (result: BrowserComponentActionApprovalResult, notifyRenderer = true) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        window.removeListener("closed", onClosed);
        this.pending.delete(requestId);
        if (notifyRenderer && result.decision === "cancelled" && !window.isDestroyed() &&
            !window.webContents.isDestroyed()) {
          window.webContents.send(browserAgentChannels.originApprovalCancelled, requestId);
        }
        resolve(result);
      };
      const onAbort = () => finish({ decision: "cancelled", reason: "request-ended" });
      const onClosed = () => finish({ decision: "cancelled", reason: "ui-unavailable" });
      if (timeoutMs > 0 && Number.isFinite(timeoutMs)) {
        timer = setTimeout(() => finish({ decision: "cancelled", reason: "timeout" }), timeoutMs);
      }
      this.pending.set(requestId, {
        window,
        kind: "component-action",
        resolveRaw: (resolution) => {
          if (typeof resolution === "object" && resolution !== null && "choice" in resolution) {
            finish({ decision: resolution.choice }, false);
            return;
          }
          const normalized = normalizeResolution(resolution);
          if (normalized.approved) {
            finish({ decision: "cancelled", reason: "ui-unavailable" }, false);
            return;
          }
          finish(
            normalized.reason === "ui-unavailable"
              ? { decision: "cancelled", reason: "ui-unavailable" }
              : { decision: "skip" },
            false,
          );
        },
        cancel: (reason) => finish({ decision: "cancelled", reason }),
      });
      signal?.addEventListener("abort", onAbort, { once: true });
      window.once("closed", onClosed);
      try {
        window.webContents.send(browserAgentChannels.originApprovalRequested, {
          requestId,
          origin,
          kind: "component-action",
          componentAction,
          ...(ownerKind ? { ownerKind } : {}),
          ...(packScopeKey ? { packScopeKey } : {}),
        });
      } catch {
        finish({ decision: "cancelled", reason: "ui-unavailable" });
      }
    });
  }

  resolve(
    window: BrowserWindow,
    requestId: string,
    resolution: BrowserOriginApprovalResolution,
  ): void {
    const entry = this.pending.get(requestId);
    if (!entry || entry.window !== window) return;
    entry.resolveRaw(resolution);
  }
}

const browserIdSchema = z.string().uuid();
const browserOriginApprovalResolutionSchema = z.union([
  z.boolean(),
  z.discriminatedUnion("approved", [
    z.object({ approved: z.literal(true) }).strict(),
    z.object({
      approved: z.literal(false),
      reason: z.enum(["denied", "ui-unavailable"]),
    }).strict(),
  ]),
  z.object({
    choice: z.enum(["approve-once", "open-myself", "skip"]),
  }).strict(),
]);

export function registerBrowserAgentIpc(options: BrowserAgentIpcOptions): () => void {
  const handle = (channel: string, count: number, operation: (window: BrowserWindow, args: unknown[]) => unknown) => {
    const handler: Handler = async (event, ...args) => {
      const window = options.requireTrustedWindow(event);
      if (args.length !== count) throw new Error("The browser agent request has invalid arguments.");
      return operation(window, args);
    };
    options.ipcMain.handle(channel, handler);
  };

  handle(browserAgentChannels.share, 2, async (window, args) => {
    const browserId = browserIdSchema.parse(args[0]);
    const enabled = z.boolean().parse(args[1]);
    const control = options.getControl(window);
    const current = control.state();
    if (!enabled) {
      if (current.sharing && current.browserId === browserId) {
        const [result] = await Promise.all([
          control.share(browserId, false),
          options.cancelChatWork(window)
        ]);
        return result;
      }
      return control.share(browserId, false);
    }
    if (current.sharing && current.browserId !== browserId) {
      await Promise.all([
        control.stop("The author shared another browser page."),
        options.cancelChatWork(window)
      ]);
    }
    if (!(current.sharing && current.browserId === browserId)) {
      await options.prepareShare?.(window, browserId);
    }
    return control.share(browserId, true);
  });
  handle(browserAgentChannels.state, 0, (window) => options.getControl(window).state());
  handle(browserAgentChannels.selectTab, 1, async (window, args) => {
    const tabId = z.string().min(1).max(128).parse(args[0]);
    return options.getControl(window).selectTab(tabId);
  });
  handle(browserAgentChannels.selectViewport, 1, async (window, args) => {
    const presetId = z.string().min(1).max(64).parse(args[0]);
    return options.getControl(window).selectViewport(presetId);
  });
  handle(browserAgentChannels.resolveOriginApproval, 2, (window, args) => {
    const requestId = browserIdSchema.parse(args[0]);
    const resolution = browserOriginApprovalResolutionSchema.parse(args[1]);
    options.resolveOriginApproval?.(window, requestId, resolution);
  });
  handle(browserAgentChannels.allowPackSite, 2, async (window, args) => {
    const origin = z.string().min(1).max(2048).parse(args[0]);
    const packScopeKey = normalizePackScopeKey(z.string().min(1).max(160).parse(args[1]));
    const control = options.getControl(window);
    const currentScopeKey = control.currentPackScopeKey();
    if (!currentScopeKey || currentScopeKey !== packScopeKey) {
      throw new Error("The Pack browser owner changed or does not match this site approval.");
    }
    await control.approvePackOrigin(origin, currentScopeKey);
  });

  return () => {
    for (const channel of Object.values(browserAgentChannels)) {
      if (channel !== browserAgentChannels.stateChanged &&
          channel !== browserAgentChannels.originApprovalRequested) {
        options.ipcMain.removeHandler(channel);
      }
    }
  };
}
