import assert from "node:assert/strict";
import test from "node:test";
import type { BrowserWindow, IpcMain } from "electron";
import { getLocalVoiceSetupStatus } from "../src/main/voice-runtime-manifest.js";
import { registerLocalVoiceIpc } from "../src/main/voice-ipc.js";
import { voiceIpcChannels } from "../src/shared/voice.js";
import type { LocalVoiceService } from "../src/main/voice-service.js";

test("voice IPC rejects untrusted senders and binds each job call to its trusted window", async () => {
  const handlers = new Map<string, (event: Electron.IpcMainInvokeEvent, request?: unknown) => unknown>();
  const serviceCalls: string[] = [];
  const fakeService = {
    start: (owner: string) => {
      serviceCalls.push(`start:${owner}`);
      return "started";
    },
    append: (owner: string) => {
      serviceCalls.push(`append:${owner}`);
      return "ack";
    },
    finish: (owner: string) => {
      serviceCalls.push(`finish:${owner}`);
      return "transcript";
    },
    cancel: (owner: string) => {
      serviceCalls.push(`cancel:${owner}`);
      return "cancelled";
    }
  } as unknown as LocalVoiceService;
  const trustedWindow = { id: 17 } as BrowserWindow;

  registerLocalVoiceIpc({
    ipcMain: {
      handle: (
        channel: string,
        handler: (event: Electron.IpcMainInvokeEvent, ...args: unknown[]) => unknown
      ) => {
        handlers.set(channel, handler as (event: Electron.IpcMainInvokeEvent, request?: unknown) => unknown);
      }
    } as unknown as IpcMain,
    requireTrustedWindow: (event) => {
      if ((event as unknown as { trusted?: boolean }).trusted !== true) {
        throw new Error("Untrusted sender.");
      }
      return trustedWindow;
    },
    ownerForWindow: (window) => `owner-${window.id}`,
    service: fakeService,
    getSetupStatus: getLocalVoiceSetupStatus
  });

  const invoke = (channel: string, trusted: boolean, request?: unknown) =>
    handlers.get(channel)!({ trusted } as unknown as Electron.IpcMainInvokeEvent, request);

  await assert.rejects(async () => invoke(voiceIpcChannels.setupStatus, false));
  await assert.rejects(async () => invoke(voiceIpcChannels.start, false, {}));
  assert.deepEqual(serviceCalls, []);
  assert.equal((invoke(voiceIpcChannels.setupStatus, true) as { downloadEnabled: boolean }).downloadEnabled, false);
  assert.equal(invoke(voiceIpcChannels.start, true, {}), "started");
  assert.equal(invoke(voiceIpcChannels.appendAudio, true, {}), "ack");
  assert.equal(invoke(voiceIpcChannels.finishInput, true, {}), "transcript");
  assert.equal(invoke(voiceIpcChannels.cancel, true, {}), "cancelled");
  assert.deepEqual(serviceCalls, [
    "start:owner-17",
    "append:owner-17",
    "finish:owner-17",
    "cancel:owner-17"
  ]);
});
