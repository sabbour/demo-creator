import { randomUUID } from "node:crypto";
import type { BrowserWindow, IpcMain, IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import {
  browserAgentChannels,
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
  return resolution.approved
    ? { approved: true }
    : { approved: false, reason: resolution.reason };
}

export class BrowserOriginApprovalManager {
  private readonly pending = new Map<string, {
    window: BrowserWindow;
    finish: (result: BrowserOriginApprovalResult, notifyRenderer?: boolean) => void;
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
      this.pending.set(requestId, { window, finish });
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

  resolve(
    window: BrowserWindow,
    requestId: string,
    resolution: BrowserOriginApprovalResolution,
  ): void {
    const entry = this.pending.get(requestId);
    if (!entry || entry.window !== window) return;
    entry.finish(normalizeResolution(resolution), false);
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
