import path from "node:path";
import type { BrowserWindow } from "electron";
import {
  agentCursorOverlayPoint,
  type AgentCursorAction,
  type AgentCursorEvent,
  type AgentCursorViewBounds,
} from "../shared/agent-cursor.js";

export interface AgentCursorOverlayOptions {
  createWindow: () => BrowserWindow;
  getBounds(browserId: string): AgentCursorViewBounds | null;
  htmlPath?: string;
}

export class AgentCursorOverlay {
  private view: BrowserWindow | null = null;
  private ready: Promise<void> | null = null;
  private activeBrowserId: string | null = null;
  private lastEvent: AgentCursorEvent | null = null;
  private closed = false;

  constructor(
    private readonly window: BrowserWindow,
    private readonly options: AgentCursorOverlayOptions,
  ) {}

  show(event: AgentCursorEvent): void {
    if (this.closed || this.window.isDestroyed()) return;
    this.lastEvent = event;
    this.activeBrowserId = event.browserId;
    const view = this.ensureWindow();
    const bounds = this.options.getBounds(event.browserId);
    if (!bounds || bounds.width <= 0 || bounds.height <= 0) return;
    this.attachAndPosition(view, event.browserId, bounds);
    void this.send("show", {
      action: event.action,
      point: agentCursorOverlayPoint(event.point, bounds),
    });
  }

  sync(browserId: string): void {
    if (this.closed || !this.activeBrowserId) return;
    if (this.activeBrowserId !== browserId) {
      this.hide();
      return;
    }
    if (!this.view) return;
    const bounds = this.options.getBounds(browserId);
    if (!bounds || bounds.width <= 0 || bounds.height <= 0) {
      this.hide();
      return;
    }
    this.attachAndPosition(this.view, browserId, bounds);
    if (this.lastEvent) {
      void this.send("show", {
        action: this.lastEvent.action,
        point: agentCursorOverlayPoint(this.lastEvent.point, bounds),
      });
    }
  }

  hide(): void {
    this.activeBrowserId = null;
    this.lastEvent = null;
    if (this.view) {
      this.view.hide();
      void this.send("hide");
    }
  }

  dispose(): void {
    this.closed = true;
    const view = this.view;
    this.view = null;
    this.ready = null;
    if (!view) return;
    try {
      view.setParentWindow(null);
    } catch {
      // The child window may already be detached during application shutdown.
    }
    if (!view.isDestroyed()) view.close();
  }

  private ensureWindow(): BrowserWindow {
    if (this.view) return this.view;
    const view = this.options.createWindow();
    view.setBackgroundColor("#00000000");
    view.setIgnoreMouseEvents(true, { forward: false });
    view.webContents.on("destroyed", () => {
      if (this.view === view) {
        this.view = null;
        this.ready = null;
      }
    });
    this.view = view;
    this.ready = view.loadFile(
      this.options.htmlPath ??
        path.join(__dirname, "..", "renderer", "agent-cursor-overlay.html"),
    );
    return view;
  }

  private attachAndPosition(
    view: BrowserWindow,
    browserId: string,
    bounds: AgentCursorViewBounds,
  ): void {
    if (this.activeBrowserId !== browserId || this.window.isDestroyed()) return;
    try {
      view.setParentWindow(this.window);
    } catch {
      view.hide();
      return;
    }
    const content = this.window.getContentBounds();
    view.setBounds({
      x: Math.round(content.x + bounds.x),
      y: Math.round(content.y + bounds.y),
      width: Math.max(0, Math.round(bounds.width)),
      height: Math.max(0, Math.round(bounds.height)),
    });
    view.showInactive();
    view.moveTop();
  }

  private async send(
    command: "show" | "hide",
    value?: { action: AgentCursorAction; point: { x: number; y: number } },
  ): Promise<void> {
    const view = this.view;
    const ready = this.ready;
    if (!view || !ready || view.webContents.isDestroyed()) return;
    try {
      await ready;
      if (this.view !== view || view.webContents.isDestroyed()) return;
      const payload = value ? JSON.stringify(value) : "null";
      await view.webContents.executeJavaScript(
        `window.agentCursorOverlay?.(${JSON.stringify(command)}, ${payload});`,
        true,
      );
    } catch {
      view.hide();
    }
  }
}
