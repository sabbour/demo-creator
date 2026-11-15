import assert from "node:assert/strict";
import test from "node:test";
import type { BrowserWindow, IpcMain } from "electron";
import { getFoundryVoiceSetupStatus } from "../src/main/voice-runtime-manifest.js";
import { registerLocalVoiceIpc } from "../src/main/voice-ipc.js";
import { voiceIpcChannels } from "../src/shared/voice.js";
import type { LocalVoiceService } from "../src/main/voice-service.js";

test("voice IPC rejects untrusted senders and binds each job call to its trusted window", async () => {
  const handlers = new Map<string, (event: Electron.IpcMainInvokeEvent, ...args: unknown[]) => unknown>();
  const serviceCalls: string[] = [];
  let openedMicrophonePreferences = 0;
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
        handlers.set(channel, handler);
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
    getSetupStatus: async () => getFoundryVoiceSetupStatus(
      "C:\\Users\\author\\AppData\\Roaming\\Code\\chatDictationModels",
      true
    ),
    openMicrophonePreferences: async () => { openedMicrophonePreferences += 1; }
  });

  const invoke = (channel: string, trusted: boolean, ...args: unknown[]) =>
    handlers.get(channel)!({ trusted } as unknown as Electron.IpcMainInvokeEvent, ...args);

  await assert.rejects(async () => invoke(voiceIpcChannels.setupStatus, false));
  await assert.rejects(async () => invoke(voiceIpcChannels.start, false, {}));
  assert.deepEqual(serviceCalls, []);
  assert.equal(
    (await invoke(voiceIpcChannels.setupStatus, true) as { available: boolean }).available,
    true
  );
  assert.equal(handlers.has(voiceIpcChannels.setupStart), false);
  assert.equal(handlers.has(voiceIpcChannels.setupCancel), false);
  assert.equal(invoke(voiceIpcChannels.start, true, {}), "started");
  assert.equal(invoke(voiceIpcChannels.appendAudio, true, {}), "ack");
  assert.equal(invoke(voiceIpcChannels.finishInput, true, {}), "transcript");
  assert.equal(invoke(voiceIpcChannels.cancel, true, {}), "cancelled");
  await assert.rejects(async () => invoke(voiceIpcChannels.openMicrophonePreferences, false));
  await assert.rejects(async () => invoke(voiceIpcChannels.openMicrophonePreferences, true, "https://example.com"));
  await invoke(voiceIpcChannels.openMicrophonePreferences, true);
  assert.equal(openedMicrophonePreferences, 1);
  assert.deepEqual(serviceCalls, [
    "start:owner-17",
    "append:owner-17",
    "finish:owner-17",
    "cancel:owner-17"
  ]);
});
