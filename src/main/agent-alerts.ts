import type { IpcMain, IpcMainInvokeEvent, BrowserWindow } from "electron";
import { Notification } from "electron";
import {
  agentAlertChannels,
  agentAlertPopupRequestSchema,
  type AgentAlertNavigation,
} from "../shared/agent-alerts.js";

export interface AgentAlertServiceOptions {
  ipcMain: Pick<IpcMain, "handle" | "removeHandler">;
  requireTrustedWindow(event: IpcMainInvokeEvent): BrowserWindow;
  notificationSupported?(): boolean;
  createNotification?(options: Electron.NotificationConstructorOptions): Notification;
}

export function registerAgentAlerts(options: AgentAlertServiceOptions): () => void {
  options.ipcMain.handle(agentAlertChannels.show, (event, raw) => {
    const window = options.requireTrustedWindow(event);
    const request = agentAlertPopupRequestSchema.parse(raw);
    const supported = options.notificationSupported ?? Notification.isSupported;
    if (!supported()) throw new Error("Desktop notifications are unavailable on this platform.");
    const create = options.createNotification ?? ((settings) => new Notification(settings));
    const notification = create({
      title: request.title,
      body: request.body,
      silent: true,
    });
    const open = (navigation: AgentAlertNavigation) => {
      if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
        window.show();
        window.focus();
        window.webContents.send(agentAlertChannels.clicked, navigation);
      }
    };
    notification.once("click", () => open(request.navigation));
    notification.show();
  });
  return () => options.ipcMain.removeHandler(agentAlertChannels.show);
}
