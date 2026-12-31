import type { IpcMain, IpcMainInvokeEvent } from "electron";
import {
  cancelSpeechTestRequestSchema,
  narrationChannels,
  saveSpeechRequestSchema,
  speechSettingsStateSchema,
  speechTestResultSchema,
  testSpeechRequestSchema,
} from "../shared/narration.js";
import type { SpeechNarrationService } from "./speech-service.js";

export function registerNarrationIpc(
  ipc: Pick<IpcMain, "handle" | "removeHandler">,
  requireTrustedWindow: (event: IpcMainInvokeEvent) => unknown,
  service: SpeechNarrationService,
): () => void {
  const tests = new Map<string, AbortController>();

  ipc.handle(narrationChannels.get, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length) throw new Error("Narration settings do not accept a payload.");
    return speechSettingsStateSchema.parse(await service.getSettingsState());
  });
  ipc.handle(narrationChannels.test, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length !== 1) throw new Error("Narration tests need one payload.");
    const request = testSpeechRequestSchema.parse(args[0]);
    if (tests.size) throw new Error("A Narration test is already running.");
    tests.get(request.requestId)?.abort();
    const controller = new AbortController();
    tests.set(request.requestId, controller);
    try {
      const result = await service.test({
        resourceId: request.resourceId,
        region: request.region,
        voice: request.voice,
      }, controller.signal);
      return speechTestResultSchema.parse({
        testRevision: result.testRevision,
        requiresSave: result.requiresSave,
        tested: result.tested,
        wavBase64: result.wav.toString("base64"),
        durationMs: result.durationMs,
        words: result.words,
      });
    } finally {
      if (tests.get(request.requestId) === controller) tests.delete(request.requestId);
    }
  });
  ipc.handle(narrationChannels.cancelTest, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length !== 1) throw new Error("Cancelling a Narration test needs one payload.");
    const { requestId } = cancelSpeechTestRequestSchema.parse(args[0]);
    tests.get(requestId)?.abort();
    tests.delete(requestId);
    service.invalidateTest();
  });
  ipc.handle(narrationChannels.save, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length !== 1) throw new Error("Saving Narration needs one payload.");
    const { testRevision } = saveSpeechRequestSchema.parse(args[0]);
    return speechSettingsStateSchema.parse(await service.save(testRevision));
  });

  return () => {
    for (const controller of tests.values()) controller.abort();
    tests.clear();
    ipc.removeHandler(narrationChannels.get);
    ipc.removeHandler(narrationChannels.test);
    ipc.removeHandler(narrationChannels.cancelTest);
    ipc.removeHandler(narrationChannels.save);
  };
}
