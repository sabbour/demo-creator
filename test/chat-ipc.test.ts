import assert from "node:assert/strict";
import test from "node:test";
import type { IpcMain, IpcMainInvokeEvent } from "electron";
import { chatBatchIpcChannels } from "../src/shared/ipc.js";
import { registerChatBatchIpcHandlers } from "../src/main/chat-ipc.js";
import type { ChatService } from "../src/main/chat-service.js";
import { isTrustedAppWindow } from "../src/main/trusted-app-window.js";

type InvokeHandler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;

function createBatchIpcHarness(failSave = false) {
  const handlers = new Map<string, InvokeHandler>();
  const events: unknown[][] = [];
  const ipcMain = {
    handle: (channel: string, handler: InvokeHandler) => handlers.set(channel, handler)
  } as unknown as Pick<IpcMain, "handle">;
  const mainFrame = { url: "file:///app/index.html" };
  const trustedWindow = {
    webContents: {
      mainFrame,
      getURL: () => "file:///app/index.html"
    }
  };
  const trustedEvent = {
    sender: trustedWindow.webContents,
    senderFrame: mainFrame
  } as unknown as IpcMainInvokeEvent;
  const untrustedEvent = {
    sender: {},
    senderFrame: mainFrame
  } as unknown as IpcMainInvokeEvent;
  const requireTrusted = (event: IpcMainInvokeEvent) => {
    if (!isTrustedAppWindow(event, trustedWindow)) {
      throw new Error("This operation is only available to the Demo Creator window.");
    }
  };
  const chat = {
    sendBatchMessage: async (...args: unknown[]) => {
      events.push(["send", ...args]);
      return { kind: "sent" };
    },
    refreshBatchCandidate: async (candidateId: unknown) => {
      events.push(["refresh", candidateId]);
      return { id: candidateId };
    },
    discardBatchCandidate: (candidateId: unknown) => {
      events.push(["discard", candidateId]);
    },
    applyBatchCandidate: async (candidateId: unknown) => {
      events.push(["apply", candidateId]);
      return { kind: "applied" };
    },
    undoBatchChange: async (undoId: unknown) => {
      events.push(["undo", undoId]);
      return { kind: "undone" };
    }
  } as unknown as Pick<
    ChatService,
    | "sendBatchMessage"
    | "refreshBatchCandidate"
    | "discardBatchCandidate"
    | "applyBatchCandidate"
    | "undoBatchChange"
  >;

  registerChatBatchIpcHandlers(ipcMain, chat, requireTrusted, async () => {
    events.push(["save"]);
    if (failSave) {
      throw new Error("The save guard failed.");
    }
  });

  return { handlers, events, trustedEvent, untrustedEvent };
}

test("batch chat IPC rejects untrusted callers before service or save operations", async () => {
  const { handlers, events, untrustedEvent } = createBatchIpcHarness();
  const argsByChannel = new Map<string, unknown[]>([
    [chatBatchIpcChannels.send, ["Edit the selected editions", ["a", "b"], "model", "revision"]],
    [chatBatchIpcChannels.refresh, ["candidate"]],
    [chatBatchIpcChannels.discard, ["candidate"]],
    [chatBatchIpcChannels.apply, ["candidate"]],
    [chatBatchIpcChannels.undo, ["undo"]]
  ]);

  for (const [channel, args] of argsByChannel) {
    const handler = handlers.get(channel);
    assert.ok(handler, `Missing IPC handler for ${channel}`);
    await assert.rejects(
      async () => handler(untrustedEvent, ...args),
      /only available to the Demo Creator window/
    );
  }
  assert.deepEqual(events, []);
});

test("batch chat IPC forwards all arguments and waits before Apply and Undo", async () => {
  const { handlers, events, trustedEvent } = createBatchIpcHarness();
  const invoke = async (channel: string, ...args: unknown[]) => {
    const handler = handlers.get(channel);
    assert.ok(handler, `Missing IPC handler for ${channel}`);
    return handler(trustedEvent, ...args);
  };
  const references = [{
    referenceId: "reference-1",
    representation: { type: "text", content: "Reference context" }
  }];

  assert.deepEqual(
    await invoke(chatBatchIpcChannels.send, "Edit both", ["edition-a", "edition-b"], "model", "revision", "high", references),
    { kind: "sent" }
  );
  assert.deepEqual(
    await invoke(chatBatchIpcChannels.send, "Edit edition A", ["edition-a"], "model", "revision", "high", references),
    { kind: "sent" }
  );
  assert.deepEqual(
    await invoke(chatBatchIpcChannels.send, "Edit edition A", ["edition-a"], "model", "revision", "high", references, undefined, undefined, "autopilot"),
    { kind: "sent" }
  );
  assert.deepEqual(await invoke(chatBatchIpcChannels.refresh, "candidate"), { id: "candidate" });
  await invoke(chatBatchIpcChannels.discard, "candidate");
  assert.deepEqual(await invoke(chatBatchIpcChannels.apply, "candidate"), { kind: "applied" });
  assert.deepEqual(await invoke(chatBatchIpcChannels.undo, "undo"), { kind: "undone" });

  assert.deepEqual(events, [
    ["send", "Edit both", ["edition-a", "edition-b"], "model", "revision", "high", references],
    ["send", "Edit edition A", ["edition-a"], "model", "revision", "high", references],
    ["send", "Edit edition A", ["edition-a"], "model", "revision", "high", references, undefined, "autopilot"],
    ["refresh", "candidate"],
    ["discard", "candidate"],
    ["save"],
    ["apply", "candidate"],
    ["save"],
    ["undo", "undo"]
  ]);
});

test("batch Apply and Undo stop when the save guard fails", async () => {
  const { handlers, events, trustedEvent } = createBatchIpcHarness(true);

  for (const [channel, args] of [
    [chatBatchIpcChannels.apply, ["candidate"]],
    [chatBatchIpcChannels.undo, ["undo"]]
  ] as const) {
    const handler = handlers.get(channel);
    assert.ok(handler, `Missing IPC handler for ${channel}`);
    await assert.rejects(
      async () => handler(trustedEvent, ...args),
      /The save guard failed/
    );
  }
  assert.deepEqual(events, [["save"], ["save"]]);
});
