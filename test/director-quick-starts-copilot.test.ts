import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { CreateSessionOptions } from "@microsoft/copilot-sdk";
import type { DraftClient, DraftSession } from "../src/main/copilot.js";
import { directorQuickStartInstructions } from "../src/main/director-quick-starts.js";
import {
  directorQuickStartExamplesSchema,
  type DirectorQuickStartExample,
} from "../src/shared/director.js";

const moduleMock = mock as unknown as {
  module(specifier: string, options: { exports: Record<string, unknown> }): unknown;
};

class UnusedSdkExport {}

const rmCalls: string[] = [];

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
    async rm(targetPath: string) { rmCalls.push(targetPath); },
  },
});

const copilotModule = import("../src/main/copilot.js");

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
}

function validExamples(): DirectorQuickStartExample[] {
  return [
    {
      category: "icons",
      prompt: "Build an icon Pack of Fluent UI System Icons in Regular and Filled weights.",
    },
    {
      category: "website",
      prompt: "Build a Component Pack from Azure Monitor navigation, metric cards, and alert tables.",
    },
    {
      category: "project",
      prompt: "Show an engineer deploying a release, checking latency charts, and triaging a spike with realistic error rates.",
    },
  ];
}

async function createHarness(options: {
  sendError?: Error;
  customSession?: Partial<DraftSession>;
} = {}) {
  let disconnects = 0;
  let aborts = 0;
  let createdConfig: CreateSessionOptions | undefined;
  let sentPrompt: string | undefined;
  let sentSchema: { toJSONSchema(): Record<string, unknown>; parse(value: unknown): unknown } | undefined;

  const session: DraftSession = {
    async sendAndWait(prompt, schema) {
      sentPrompt = prompt;
      if (typeof schema !== "number") sentSchema = schema;
      if (options.sendError) throw options.sendError;
      return { examples: validExamples() };
    },
    async disconnect() { disconnects++; },
    async abort() { aborts++; },
    ...options.customSession,
  };

  const client: DraftClient = {
    async start() {},
    async stop() { return []; },
    async getAuthStatus() { throw new Error("No auth call expected."); },
    async listModels() { throw new Error("No model call expected."); },
    async createSession(config) {
      createdConfig = config;
      return session;
    },
  };

  const { CopilotService } = await copilotModule;
  const service = new CopilotService("unused-test-path", () => client);
  const internal = service as unknown as {
    client: DraftClient | undefined;
    readyModels: Set<string>;
  };
  internal.client = client;
  internal.readyModels.add("model-live");

  return {
    service,
    createdConfig: () => createdConfig,
    sentPrompt: () => sentPrompt,
    sentSchema: () => sentSchema,
    disconnects: () => disconnects,
    aborts: () => aborts,
  };
}

test("generateDirectorQuickStarts disables SDK built-in tools, sends generic guidance only, and cleans up", async () => {
  rmCalls.length = 0;
  const harness = await createHarness();
  const result = await harness.service.generateDirectorQuickStarts(
    "model-live",
    new AbortController().signal,
    directorQuickStartInstructions,
  );

  assert.deepEqual(result, validExamples());
  const config = harness.createdConfig();
  assert.ok(config);
  assert.equal((config.systemMessage as { content?: string } | undefined)?.content, directorQuickStartInstructions);
  assert.deepEqual(config.tools?.availableTools, []);
  assert.deepEqual(config.tools?.definitions, []);
  assert.ok(Array.isArray(config.tools?.excludedTools));
  assert.ok(config.tools?.excludedTools.includes("builtin:*"));
  assert.ok(config.tools?.excludedTools.includes("mcp:*"));
  assert.ok(config.tools?.excludedTools.includes("custom:*"));
  assert.deepEqual(config.mcp?.servers, {});
  assert.equal(config.mcp?.enableApps, false);
  assert.equal(config.skills?.enabled, false);
  assert.deepEqual(config.skills?.disabledSkills, ["*"]);
  assert.equal(config.state?.enableCrossSessionStore, false);
  assert.equal(config.filesystem?.trackFileChanges, false);
  assert.equal(config.canvases?.definitions, undefined);
  assert.equal(config.canvases?.provider, undefined);
  assert.equal(config.agents?.selected, undefined);

  const prompt = harness.sentPrompt() ?? "";
  assert.equal(prompt, JSON.stringify({ categories: ["icons", "website", "project"] }));
  assert.doesNotMatch(prompt, /draft|history|author|projectFilePath/iu);

  const schema = harness.sentSchema();
  assert.ok(schema);
  const wire = schema.toJSONSchema();
  assert.equal(wire.type, "object");
  assert.deepEqual(Object.keys(wire.properties as object), ["examples"]);
  assert.equal((wire.properties as Record<string, Record<string, unknown>>).examples?.type, "array");
  assert.throws(() => schema.parse(validExamples()), /expected object|Invalid input/u);
  const generated = schema.parse({ examples: validExamples() }) as {
    examples: DirectorQuickStartExample[];
  };
  assert.deepEqual(directorQuickStartExamplesSchema.parse(generated.examples), validExamples());

  assert.equal(harness.disconnects(), 1);
  assert.equal(rmCalls.length, 1);
});

test("generateDirectorQuickStarts sends the provider-compatible object response format", async () => {
  rmCalls.length = 0;
  const harness = await createHarness({
    customSession: {
      sendAndWait(_prompt, schema) {
        if (typeof schema === "number" || schema.toJSONSchema().type !== "object") {
          throw new Error("Invalid schema for response_format 'response': schema must be an object.");
        }
        return Promise.resolve({ examples: validExamples() });
      },
    },
  });

  await assert.doesNotReject(
    harness.service.generateDirectorQuickStarts(
      "model-live",
      new AbortController().signal,
      directorQuickStartInstructions,
    ),
  );
  assert.equal(harness.disconnects(), 1);
});

test("generateDirectorQuickStarts cleans up on error and rejects router model", async () => {
  rmCalls.length = 0;
  const harness = await createHarness({
    sendError: new Error("Model failed."),
  });

  await assert.rejects(
    harness.service.generateDirectorQuickStarts(
      "model-live",
      new AbortController().signal,
      directorQuickStartInstructions,
    ),
    /Copilot could not complete the request/i,
  );
  assert.equal(harness.disconnects(), 1);
  assert.equal(rmCalls.length, 1);

  await assert.rejects(
    harness.service.generateDirectorQuickStarts(
      "auto",
      new AbortController().signal,
      directorQuickStartInstructions,
    ),
    /selected model/i,
  );
});

test("generateDirectorQuickStarts aborts SDK session and cleans up when cancelled", async () => {
  rmCalls.length = 0;
  const pendingSend = deferred<unknown>();
  const harness = await createHarness({
    customSession: {
      sendAndWait() {
        return pendingSend.promise;
      },
    },
  });
  const controller = new AbortController();

  const running = harness.service.generateDirectorQuickStarts(
    "model-live",
    controller.signal,
    directorQuickStartInstructions,
  );
  await new Promise<void>((resolve) => setTimeout(resolve, 10));
  controller.abort();

  await assert.rejects(running, /stopped/i);
  assert.equal(harness.aborts(), 1);
  assert.equal(harness.disconnects(), 1);
  assert.equal(rmCalls.length, 1);
  pendingSend.resolve(validExamples());
});
