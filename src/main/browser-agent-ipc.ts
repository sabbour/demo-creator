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

  return () => {
    for (const channel of Object.values(browserAgentChannels)) {
      if (channel !== browserAgentChannels.stateChanged) options.ipcMain.removeHandler(channel);
    }
  };
}
