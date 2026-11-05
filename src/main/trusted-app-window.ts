interface TrustedFrame {
  url: string;
}

interface TrustedWindow {
  webContents: {
    mainFrame: TrustedFrame;
    getURL(): string;
  };
}

interface IpcSender {
  sender: unknown;
  senderFrame: TrustedFrame | null;
}

export function isTrustedAppWindow(event: IpcSender, window: TrustedWindow | null): boolean {
  return Boolean(
    window &&
    event.sender === window.webContents &&
    event.senderFrame === window.webContents.mainFrame &&
    event.senderFrame.url === window.webContents.getURL()
  );
}
