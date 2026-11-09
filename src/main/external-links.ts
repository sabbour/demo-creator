import type { IpcMain, IpcMainInvokeEvent } from "electron";

export function registerExternalLinks(
  ipc: Pick<IpcMain, "handle">,
  requireTrustedWindow: (event: IpcMainInvokeEvent) => unknown,
  openExternal: (url: string) => Promise<void>,
  authorize: (origin: string) => Promise<void> = async () => {}
): void {
  ipc.handle("external:open-url", async (event, value: unknown) => {
    requireTrustedWindow(event);
    if (typeof value !== "string" || value.length > 4096 || /[\u0000-\u0020\\]/.test(value)) {
      throw new Error("Open an HTTP or HTTPS link without sign-in details.");
    }
    let url: URL;
    try { url = new URL(value); } catch { throw new Error("Open a valid HTTP or HTTPS link."); }
    if (!["http:", "https:"].includes(url.protocol) || !url.hostname || url.username || url.password) {
      throw new Error("Open an HTTP or HTTPS link without sign-in details.");
    }
    await authorize(url.origin);
    requireTrustedWindow(event);
    await openExternal(url.href);
  });
}
