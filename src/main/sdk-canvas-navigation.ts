import { sdkCanvasNavigationChannel } from "../shared/sdk-canvas.js";
import type { SdkCanvasNavigation } from "../shared/sdk-canvas.js";

export interface SdkCanvasNavigationWebContents {
  isDestroyed(): boolean;
  send(channel: string, navigation: SdkCanvasNavigation): void;
  once(event: "destroyed", listener: () => void): unknown;
  removeListener(event: "destroyed", listener: () => void): unknown;
}

interface PendingNavigation {
  webContents: SdkCanvasNavigationWebContents;
  finish(error?: Error): void;
}

export class SdkCanvasNavigationBroker {
  private readonly pending = new Map<string, PendingNavigation>();

  constructor(private readonly timeoutMs = 10_000) {}

  navigate(
    webContents: SdkCanvasNavigationWebContents,
    navigation: SdkCanvasNavigation,
    signal: AbortSignal
  ): Promise<void> {
    if (signal.aborted) {
      return Promise.reject(new Error("The SDK canvas owner changed before the renderer applied navigation."));
    }
    if (webContents.isDestroyed()) {
      return Promise.reject(new Error("The Demo Creator renderer is not available for SDK canvas navigation."));
    }
    if (this.pending.has(navigation.navigationId)) {
      return Promise.reject(new Error("The SDK canvas navigation ID is already pending."));
    }

    return new Promise((resolve, reject) => {
      let pending!: PendingNavigation;
      const finish = (error?: Error) => {
        if (this.pending.get(navigation.navigationId) !== pending) return;
        this.pending.delete(navigation.navigationId);
        clearTimeout(timeout);
        signal.removeEventListener("abort", onAbort);
        webContents.removeListener("destroyed", onDestroyed);
        if (error) reject(error);
        else resolve();
      };
      const onAbort = () => finish(
        new Error("The SDK canvas owner changed before the renderer applied navigation.")
      );
      const onDestroyed = () => finish(
        new Error("The Demo Creator renderer closed before it applied SDK canvas navigation.")
      );
      const timeout = setTimeout(() => finish(
        new Error("The Demo Creator renderer did not apply SDK canvas navigation in time.")
      ), this.timeoutMs);
      pending = { webContents, finish };
      this.pending.set(navigation.navigationId, pending);
      signal.addEventListener("abort", onAbort, { once: true });
      webContents.once("destroyed", onDestroyed);

      if (signal.aborted) {
        onAbort();
        return;
      }
      if (webContents.isDestroyed()) {
        onDestroyed();
        return;
      }
      try {
        webContents.send(sdkCanvasNavigationChannel, navigation);
      } catch (error) {
        finish(error instanceof Error ? error : new Error("Could not send SDK canvas navigation."));
      }
    });
  }

  acknowledge(
    webContents: SdkCanvasNavigationWebContents,
    navigationId: string,
    applied: boolean
  ): boolean {
    const pending = this.pending.get(navigationId);
    if (!pending || pending.webContents !== webContents) return false;
    pending.finish(applied ? undefined : new Error("The renderer refused SDK canvas navigation."));
    return true;
  }

  cancelWindow(
    webContents: SdkCanvasNavigationWebContents,
    error = new Error("The Demo Creator window changed before SDK canvas navigation completed.")
  ): void {
    for (const pending of this.pending.values()) {
      if (pending.webContents === webContents) pending.finish(error);
    }
  }
}
