import assert from "node:assert/strict";
import test from "node:test";
import { DirectorQuickStartService, registerDirectorQuickStartIpc } from "../src/main/director-quick-starts.js";
import {
  directorIpcChannels,
  directorQuickStartExamplesSchema,
  type DirectorQuickStartExample,
} from "../src/shared/director.js";

const examples: DirectorQuickStartExample[] = [
  { category: "icons", prompt: "Build an icon Pack from Fluent UI System Icons." },
  { category: "website", prompt: "Build a Component Pack from portal navigation and tables." },
  { category: "project", prompt: "Show a developer deploying an app and handling an alert." },
];

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

test("quick-start examples require exactly one usable prompt for every category", () => {
  assert.deepEqual(directorQuickStartExamplesSchema.parse(examples), examples);
  assert.throws(() => directorQuickStartExamplesSchema.parse([
    examples[0],
    examples[0],
    examples[2],
  ]));
  assert.throws(() => directorQuickStartExamplesSchema.parse([
    examples[0],
    examples[1],
    { ...examples[2], prompt: " " },
  ]));
});

test("quick-start service supersedes and cancels requests without accepting late results", async () => {
  const firstStarted = deferred();
  const firstGate = deferred();
  const secondStarted = deferred();
  const secondGate = deferred();
  const signals: AbortSignal[] = [];
  const models: string[] = [];
  let calls = 0;
  const copilot = {
    generateDirectorQuickStarts: async (modelId: string, signal: AbortSignal) => {
      models.push(modelId);
      signals.push(signal);
      const call = ++calls;
      if (call === 1) {
        firstStarted.resolve();
        await firstGate.promise;
      } else {
        secondStarted.resolve();
        await secondGate.promise;
      }
      return examples;
    },
  };
  const service = new DirectorQuickStartService(copilot);
  const first = service.generate({
    requestId: "00000000-0000-4000-8000-000000000001",
    modelId: "model-first",
  });
  await firstStarted.promise;
  const second = service.generate({
    requestId: "00000000-0000-4000-8000-000000000002",
    modelId: "model-selected",
  });
  assert.equal(signals[0]?.aborted, true);
  firstGate.resolve();
  await assert.rejects(first, /stopped/u);
  await secondStarted.promise;
  assert.equal(signals[1]?.aborted, false);
  await service.cancel({ requestId: "00000000-0000-4000-8000-000000000099" });
  const cancellation = service.cancel({ requestId: "00000000-0000-4000-8000-000000000002" });
  secondGate.resolve();
  await cancellation;
  await assert.rejects(second, /stopped/u);
  assert.deepEqual(models, ["model-first", "model-selected"]);
});

test("quick-start service rejects wrong-sender cancellation and stale requestId reuse", async () => {
  const gate = deferred();
  const signals: AbortSignal[] = [];
  const service = new DirectorQuickStartService({
    generateDirectorQuickStarts: async (_modelId, signal) => {
      signals.push(signal);
      signal.addEventListener("abort", () => gate.resolve(), { once: true });
      await gate.promise;
      return examples;
    },
  });
  const requestId = "00000000-0000-4000-8000-000000000055";
  const running = service.generate({ requestId, modelId: "model-live" }, 10);

  await assert.rejects(
    service.cancel({ requestId }, 20),
    /requesting window/i,
  );
  assert.equal(signals[0]?.aborted, false);

  await service.cancel({ requestId }, 10);
  assert.equal(signals[0]?.aborted, true);
  gate.resolve();
  await assert.rejects(running, /stopped/u);

  await assert.rejects(
    service.generate({ requestId, modelId: "model-live" }, 10),
    /stale or already in use/i,
  );
});

test("quick-start IPC validates requests and binds cancellation to one request", async () => {
  const handlers = new Map<string, (...args: never[]) => unknown>();
  let trusted = 0;
  const generated: Array<{ modelId: string; signal: AbortSignal }> = [];
  const copilot = {
    generateDirectorQuickStarts: async (modelId: string, signal: AbortSignal) => {
      generated.push({ modelId, signal });
      return examples;
    },
  };
  registerDirectorQuickStartIpc({
    ipcMain: { handle: (channel: string, handler: (...args: never[]) => unknown) =>
      handlers.set(channel, handler) } as never,
    requireTrustedWindow: () => { trusted += 1; },
    copilot,
  });
  const request = {
    requestId: "00000000-0000-4000-8000-000000000010",
    modelId: "selected-model",
  };
  const result = await handlers.get(directorIpcChannels.generateQuickStarts)!(
    {} as never,
    request as never,
  );
  assert.deepEqual(result, { requestId: request.requestId, examples });
  assert.equal(generated[0]?.modelId, "selected-model");
  assert.equal(generated[0]?.signal.aborted, false);
  await assert.rejects(() => handlers.get(directorIpcChannels.generateQuickStarts)!(
    {} as never,
    { requestId: "bad", modelId: "model" } as never,
  ) as Promise<unknown>);
  await handlers.get(directorIpcChannels.cancelQuickStarts)!(
    {} as never,
    { requestId: request.requestId } as never,
  );
  assert.equal(trusted, 3);
});
