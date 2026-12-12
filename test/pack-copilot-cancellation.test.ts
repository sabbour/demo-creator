import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { DraftClient, DraftSession } from "../src/main/copilot.js";

const moduleMock = mock as unknown as {
  module(specifier: string, options: { exports: Record<string, unknown> }): unknown;
};

class UnusedSdkExport {}

moduleMock.module("@microsoft/copilot-sdk", {
  exports: {
    CopilotClient: class { constructor() { throw new Error("The real SDK client must not be used."); } },
    RuntimeConnection: { forStdio() { throw new Error("The SDK runtime must not be used."); } },
    CanvasError: UnusedSdkExport,
    createCanvas() { throw new Error("The SDK canvas must not be used."); },
  },
});
moduleMock.module("node:fs/promises", {
  exports: {
    async mkdir() {},
    async readdir() { return []; },
    async rm() {},
  },
});

const copilotModule = import("../src/main/copilot.js");

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => { resolve = settle; });
  return { promise, resolve };
}

function harness(createSession: DraftClient["createSession"]) {
  let sends = 0;
  let aborts = 0;
  let disconnects = 0;
  const client: DraftClient = {
    async start() {},
    async stop() { return []; },
    async getAuthStatus() { throw new Error("No auth call expected."); },
    async listModels() { throw new Error("No model call expected."); },
    createSession,
  };
  const session: DraftSession = {
    async getSelectedAgent() { return "pack-component"; },
    async sendAndWait() {
      sends++;
      throw new Error("No model request is allowed in this fixture.");
    },
    async disconnect() { disconnects++; },
    async abort() { aborts++; },
  };
  return copilotModule.then(({ CopilotService }) => {
    const service = new CopilotService("unused-test-path", () => client);
    const internal = service as unknown as {
      client: DraftClient | undefined;
      readyModels: Set<string>;
      recheckImageModelBeforeSend(
        modelId: string,
        attachments: unknown[],
        session: DraftSession,
      ): Promise<(() => Promise<void>) | undefined>;
    };
    internal.client = client;
    internal.readyModels.add("model-live");
    return {
      service,
      session,
      sends: () => sends,
      aborts: () => aborts,
      disconnects: () => disconnects,
      internal,
    };
  });
}

async function tick(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

test("does not create an SDK session for an already-cancelled Pack request", async () => {
  const controller = new AbortController();
  controller.abort();
  let creates = 0;
  const { service, sends } = await harness(async () => {
    creates++;
    throw new Error("A cancelled request must not create a session.");
  });

  await assert.rejects(
    service.generatePackCandidate("fixture prompt", "model-live", [], controller.signal),
    /stopped/i,
  );
  assert.equal(creates, 0);
  assert.equal(sends(), 0);
});

test("interrupts pending session creation and disconnects a late session", async () => {
  const controller = new AbortController();
  const creating = deferred<DraftSession>();
  const createStarted = deferred<void>();
  let creates = 0;
  const { service, session, sends, disconnects } = await harness(async () => {
    creates++;
    createStarted.resolve();
    return creating.promise;
  });
  const request = service.generatePackCandidate("fixture prompt", "model-live", [], controller.signal);
  await createStarted.promise;
  controller.abort();
  await assert.rejects(request, /stopped/i);
  assert.equal(creates, 1);
  assert.equal(sends(), 0);

  creating.resolve(session);
  await tick();
  assert.equal(disconnects(), 1);
});

test("aborts and disconnects a created session before any model request", async () => {
  const controller = new AbortController();
  const beforeSend = deferred<(() => Promise<void>) | undefined>();
  const beforeSendStarted = deferred<void>();
  const { service, session, sends, aborts, disconnects, internal } = await harness(async () => session);
  internal.recheckImageModelBeforeSend = async () => {
    beforeSendStarted.resolve();
    return beforeSend.promise;
  };

  const request = service.generatePackCandidate("fixture prompt", "model-live", [], controller.signal);
  await beforeSendStarted.promise;
  controller.abort();
  await assert.rejects(request, /stopped/i);
  beforeSend.resolve(undefined);
  await tick();
  assert.equal(sends(), 0);
  assert.equal(aborts(), 1);
  assert.equal(disconnects(), 1);
});

test.after(() => mock.restoreAll());
