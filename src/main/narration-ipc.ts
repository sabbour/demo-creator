import type { IpcMain, IpcMainInvokeEvent } from "electron";
import {
  speechRequestIdSchema,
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
  let active: { requestId: string | null; controller: AbortController } | undefined;

  async function run<T>(event: IpcMainInvokeEvent, requestId: string | null, operation: (signal: AbortSignal) => Promise<T>) {
    if (active) throw new Error("A Narration request is already running.");
    const controller = new AbortController();
    active = { requestId, controller };
    const cancel = () => controller.abort();
    event.sender.once("destroyed", cancel);
    event.sender.once("render-process-gone", cancel);
    try {
      return await operation(controller.signal);
    } finally {
      event.sender.off("destroyed", cancel);
      event.sender.off("render-process-gone", cancel);
      active = undefined;
    }
  }

  ipc.handle(narrationChannels.get, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length) throw new Error("Narration settings do not accept a payload.");
    return speechSettingsStateSchema.parse(await service.getSettingsState());
  });
  ipc.handle(narrationChannels.checkAccount, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length !== 1) throw new Error("Checking the Narration account needs a request ID.");
    const { requestId } = speechRequestIdSchema.parse(args[0]);
    return run(event, requestId, async signal => speechSettingsStateSchema.parse(await service.checkAccount(signal, requestId)));
  });
  ipc.handle(narrationChannels.test, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length !== 1) throw new Error("Narration tests need one payload.");
    const request = testSpeechRequestSchema.parse(args[0]);
    return run(event, request.requestId, async signal => {
      const result = await service.test(request, signal);
      return speechTestResultSchema.parse({
        testRevision: result.testRevision,
        requiresSave: result.requiresSave,
        tested: result.tested,
        wavBase64: result.wav.toString("base64"),
        durationMs: result.durationMs,
        words: result.words,
      });
    });
  });
  ipc.handle(narrationChannels.cancelTest, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length !== 1) throw new Error("Cancelling a Narration test needs one payload.");
    const { requestId } = speechRequestIdSchema.parse(args[0]);
    if (active?.requestId === requestId) active.controller.abort();
    service.cancelRequest(requestId);
  });
  ipc.handle(narrationChannels.save, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length !== 1) throw new Error("Saving Narration needs one payload.");
    const { testRevision } = saveSpeechRequestSchema.parse(args[0]);
    return run(event, null, async signal => speechSettingsStateSchema.parse(await service.save(testRevision, signal)));
  });

  return () => {
    active?.controller.abort();
    ipc.removeHandler(narrationChannels.get);
    ipc.removeHandler(narrationChannels.checkAccount);
    ipc.removeHandler(narrationChannels.test);
    ipc.removeHandler(narrationChannels.cancelTest);
    ipc.removeHandler(narrationChannels.save);
  };
}
