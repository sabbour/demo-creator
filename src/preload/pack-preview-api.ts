import {
  packPreviewChannels,
  packPreviewCommandSchemaV1,
  packPreviewEventSchemaV1,
  type PackPreviewBridgeV1,
  type PackPreviewCommandV1,
  type PackPreviewEventV1,
} from "../shared/pack-runtime.js";

export interface PackPreviewIpcPort {
  on(channel: string, listener: (event: unknown, ...args: unknown[]) => void): void;
  off(channel: string, listener: (event: unknown, ...args: unknown[]) => void): void;
  send(channel: string, value: unknown): void;
}

export interface PackPreviewDomPort {
  addEventListener(
    type: "click" | "dragenter" | "dragover" | "drop",
    listener: (event: { target: unknown; preventDefault(): void; stopImmediatePropagation(): void }) => void,
    options: { capture: true },
  ): void;
}

export function createPackPreviewBridge(ipc: PackPreviewIpcPort): PackPreviewBridgeV1 {
  const bridge: PackPreviewBridgeV1 = {
    onCommand(listener: (command: PackPreviewCommandV1) => void) {
      const receive = (_event: unknown, value: unknown) => {
        const command = packPreviewCommandSchemaV1.safeParse(value);
        if (command.success) listener(command.data);
      };
      ipc.on(packPreviewChannels.command, receive);
      return () => ipc.off(packPreviewChannels.command, receive);
    },
    emitEvent(value: PackPreviewEventV1) {
      const event = packPreviewEventSchemaV1.safeParse(value);
      if (!event.success) throw new Error("The Pack preview event is invalid.");
      ipc.send(packPreviewChannels.event, event.data);
    },
  };
  return Object.freeze(bridge);
}

export function installPackPreviewDomFence(dom: PackPreviewDomPort): void {
  const stop = (event: { preventDefault(): void; stopImmediatePropagation(): void }) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  for (const type of ["dragenter", "dragover", "drop"] as const) {
    dom.addEventListener(type, stop, { capture: true });
  }
  dom.addEventListener("click", (event) => {
    const target = event.target as { closest?: (selector: string) => unknown } | null;
    if (typeof target?.closest === "function" && target.closest('input[type="file"]')) stop(event);
  }, { capture: true });
}
