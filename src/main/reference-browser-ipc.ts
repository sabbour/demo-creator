import type { BrowserWindow, IpcMain, IpcMainInvokeEvent } from "electron";
import {
  referenceBrowserChannels,
  referenceBrowserFixtureIds,
  type ReferenceBrowserLayout
} from "../shared/reference-browser.js";
import {
  ReferenceBrowserController,
  type ReferenceBrowserWindow
} from "./reference-browser.js";

type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;

export interface ReferenceBrowserIpcOptions {
  ipcMain: Pick<IpcMain, "handle" | "removeHandler">;
  controller: ReferenceBrowserController;
  requireTrustedWindow(event: IpcMainInvokeEvent): BrowserWindow;
}

export function registerReferenceBrowserIpc(options: ReferenceBrowserIpcOptions): () => void {
  const handle = (
    channel: string,
    count: number,
    operation: (window: ReferenceBrowserWindow, args: unknown[]) => unknown
  ) => {
    const handler: Handler = async (event, ...args) => {
      const window = options.requireTrustedWindow(event);
      if (args.length !== count) throw new Error("The browser operation has invalid arguments.");
      return operation(window as ReferenceBrowserWindow, args);
    };
    options.ipcMain.handle(channel, handler);
  };

  handle(referenceBrowserChannels.open, 1, (window, args) => {
    const fixtureId = args[0];
    if (!isFixtureId(fixtureId)) throw new Error("This browser fixture is not registered.");
    return options.controller.open(window, fixtureId);
  });
  handle(referenceBrowserChannels.layout, 2, (window, args) => {
    const browserId = requireBrowserId(args[0]);
    return options.controller.layout(window, browserId, requireLayout(args[1]));
  });
  handle(referenceBrowserChannels.focus, 1, (window, args) =>
    options.controller.focus(window, requireBrowserId(args[0])));
  handle(referenceBrowserChannels.captureLocal, 1, (window, args) =>
    options.controller.captureLocal(window, requireBrowserId(args[0])));
  handle(referenceBrowserChannels.cancel, 1, (window, args) =>
    options.controller.cancel(window, requireBrowserId(args[0])));
  handle(referenceBrowserChannels.close, 1, (window, args) =>
    options.controller.close(window, requireBrowserId(args[0])));
  handle(referenceBrowserChannels.state, 1, (window, args) =>
    options.controller.state(window, requireBrowserId(args[0])));
  handle(referenceBrowserChannels.takeOver, 2, (window, args) =>
    options.controller.takeOver(
      window,
      requireBrowserId(args[0]),
      requireEpoch(args[1], "control")
    ));
  handle(referenceBrowserChannels.giveControlBack, 2, (window, args) =>
    options.controller.giveControlBack(
      window,
      requireBrowserId(args[0]),
      requireEpoch(args[1], "control")
    ));
  handle(referenceBrowserChannels.hideForOverlay, 2, (window, args) =>
    options.controller.hideForOverlay(
      window,
      requireBrowserId(args[0]),
      requireEpoch(args[1], "overlay")
    ));
  handle(referenceBrowserChannels.releaseOverlay, 2, (window, args) =>
    options.controller.releaseOverlay(
      window,
      requireBrowserId(args[0]),
      requireEpoch(args[1], "overlay")
    ));

  const removeTabOutListener = options.controller.onTabOut((window, event) => {
    if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
      window.webContents.send(referenceBrowserChannels.tabOut, event);
    }
  });
  const removeStateChangedListener = options.controller.onStateChanged((window, state) => {
    if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
      window.webContents.send(referenceBrowserChannels.stateChanged, state);
    }
  });

  return () => {
    for (const channel of Object.values(referenceBrowserChannels)) {
      if (channel !== referenceBrowserChannels.tabOut &&
          channel !== referenceBrowserChannels.stateChanged) {
        options.ipcMain.removeHandler(channel);
      }
    }
    removeTabOutListener();
    removeStateChangedListener();
  };
}

function isFixtureId(value: unknown): value is (typeof referenceBrowserFixtureIds)[number] {
  return typeof value === "string" &&
    (referenceBrowserFixtureIds as readonly string[]).includes(value);
}

function requireBrowserId(value: unknown): string {
  if (typeof value !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw new Error("The browser ID is invalid.");
  }
  return value;
}

function requireLayout(value: unknown): ReferenceBrowserLayout {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("The browser layout is invalid.");
  }
  const layout = value as Record<string, unknown>;
  const keys = Object.keys(layout).sort();
  if (keys.join(",") !== "height,overlayEpoch,sequence,width,x,y" ||
      typeof layout.x !== "number" ||
      typeof layout.y !== "number" ||
      typeof layout.width !== "number" ||
      typeof layout.height !== "number" ||
      typeof layout.sequence !== "number" ||
      typeof layout.overlayEpoch !== "number" ||
      !Number.isSafeInteger(layout.sequence) ||
      layout.sequence < 1 ||
      !Number.isSafeInteger(layout.overlayEpoch) ||
      layout.overlayEpoch < 0) {
    throw new Error("The browser layout is invalid.");
  }
  return {
    x: layout.x,
    y: layout.y,
    width: layout.width,
    height: layout.height,
    sequence: layout.sequence,
    overlayEpoch: layout.overlayEpoch
  };
}

function requireEpoch(value: unknown, kind: "control" | "overlay"): number {
  if (typeof value !== "number" ||
      !Number.isSafeInteger(value) ||
      value < 0) {
    throw new Error(`The browser ${kind} epoch is invalid.`);
  }
  return value;
}
