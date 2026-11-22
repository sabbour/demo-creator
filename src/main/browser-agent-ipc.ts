import { randomUUID } from "node:crypto";
import type { BrowserWindow, IpcMain, IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import { browserAgentChannels } from "../shared/browser-agent.js";
import { BrowserAgentControl } from "./browser-agent-control.js";

type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;

export interface BrowserAgentIpcOptions {
  ipcMain: Pick<IpcMain, "handle" | "removeHandler">;
  requireTrustedWindow(event: IpcMainInvokeEvent): BrowserWindow;
  getControl(window: BrowserWindow): BrowserAgentControl;
  cancelChatWork(window: BrowserWindow): Promise<void>;
  /** Returns the browser from manual control to app control before a new share. */
  prepareShare?(window: BrowserWindow, browserId: string): Promise<void>;
  resolveOriginApproval?(window: BrowserWindow, requestId: string, approved: boolean): void;
}

export class BrowserOriginApprovalManager {
  private readonly pending = new Map<string, {
    window: BrowserWindow;
    finish: (approved: boolean, notifyRenderer?: boolean) => void;
  }>();

  requestApproval(
    window: BrowserWindow,
    origin: string,
    signal?: AbortSignal,
  ): Promise<boolean> {
    if (signal?.aborted || window.isDestroyed() || window.webContents.isDestroyed()) {
      return Promise.resolve(false);
    }
    const requestId = randomUUID();
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (approved: boolean, notifyRenderer = true) => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener("abort", onAbort);
        window.removeListener("closed", onClosed);
        this.pending.delete(requestId);
        if (notifyRenderer && !approved && !window.isDestroyed() &&
            !window.webContents.isDestroyed()) {
          window.webContents.send(browserAgentChannels.originApprovalCancelled, requestId);
        }
        resolve(approved);
      };
      const onAbort = () => finish(false);
      const onClosed = () => finish(false);
      this.pending.set(requestId, { window, finish });
      signal?.addEventListener("abort", onAbort, { once: true });
      window.once("closed", onClosed);
      try {
        window.webContents.send(browserAgentChannels.originApprovalRequested, {
          requestId,
          origin,
        });
      } catch {
        finish(false);
      }
    });
  }

  resolve(window: BrowserWindow, requestId: string, approved: boolean): void {
    const entry = this.pending.get(requestId);
    if (!entry || entry.window !== window) return;
    entry.finish(approved, false);
  }
}

const browserIdSchema = z.string().uuid();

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
    const approved = z.boolean().parse(args[1]);
    options.resolveOriginApproval?.(window, requestId, approved);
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
