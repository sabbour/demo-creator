import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { buildSync } from "esbuild";
import type { DesktopApi } from "../src/shared/ipc.js";
import { copilotRequestFailedMessage, copilotRequestFormatMessage, unsupportedModelMessage } from "../src/shared/copilot-errors.js";
import { chatStreamChannel, type ChatStreamEvent } from "../src/shared/chat-stream.js";
import { resourcePreviewChannels } from "../src/shared/reference-preview.js";
import { projectIpcChannels } from "../src/shared/project-ipc.js";
import { prototypeIpcChannels } from "../src/shared/prototype-ipc.js";
import { prototypeIpcChannels as legacyPrototypeIpcChannels } from "../src/shared/prototype.js";

test("real preload exposes the Prototype API without Node built-ins and forwards every channel", async () => {
  assert.equal(legacyPrototypeIpcChannels, prototypeIpcChannels);
  assert.deepEqual(prototypeIpcChannels, {
    load: "prototype:load",
    create: "prototype:create",
    start: "prototype:start",
    refresh: "prototype:refresh",
    apply: "prototype:apply",
    discard: "prototype:discard",
    edit: "prototype:edit",
    stop: "prototype:stop",
    applied: "prototype:applied",
    confirmStage: "prototype:confirm-stage",
    closeStage: "prototype:close-stage",
  });
  const source = buildSync({
    entryPoints: ["src\\preload\\index.ts"],
    bundle: true, write: false, platform: "node", format: "cjs", target: "node20.19",
    define: { "process.env.NODE_ENV": "\"production\"" }, external: ["electron"],
  }).outputFiles[0]!.text;
  let api!: DesktopApi;
  const exposures: string[] = [];
  const calls: unknown[][] = [];
  const requires: string[] = [];
  const response = {};
  runInNewContext(source, {
    require: (name: string) => {
      requires.push(name);
      if (name !== "electron") throw new Error(`Forbidden preload require: ${name}`);
      return {
        contextBridge: { exposeInMainWorld: (key: string, value: DesktopApi) => {
          exposures.push(key);
          api = value;
        } },
        ipcRenderer: { invoke: async (...args: unknown[]) => { calls.push(args); return response; } },
      };
    },
  });
  assert.deepEqual(exposures, ["demoCreator"]);
  assert.deepEqual(requires, ["electron"]);
  assert.equal(Object.isFrozen(api), true);
  assert.equal(await api.loadPrototypes(), response);
  assert.deepEqual(calls.pop(), [prototypeIpcChannels.load]);
  const request = { name: "Prototype", scenario: "Open the demo.", referenceIds: ["reference"] };
  assert.equal(await api.createPrototype(request), response);
  assert.deepEqual(calls.pop(), [prototypeIpcChannels.create, request]);
  const hash = "a".repeat(64);
  assert.equal(await api.startPrototype("prototype", "Build it", "edition"), response);
  assert.deepEqual(calls.pop(), [prototypeIpcChannels.start, "prototype", "Build it", "edition"]);
  assert.equal(await api.startPrototype("prototype", "Build it"), response);
  assert.deepEqual(calls.pop(), [prototypeIpcChannels.start, "prototype", "Build it", undefined]);
  assert.equal(await api.refreshPrototype("prototype"), response);
  assert.deepEqual(calls.pop(), [prototypeIpcChannels.refresh, "prototype"]);
  assert.equal(await api.applyPrototype("prototype", "candidate", hash, "instance"), response);
  assert.deepEqual(calls.pop(), [prototypeIpcChannels.apply, "prototype", "candidate", hash, "instance"]);
  assert.equal(await api.applyPrototype("prototype", "candidate", hash), response);
  assert.deepEqual(calls.pop(), [prototypeIpcChannels.apply, "prototype", "candidate", hash, undefined]);
  assert.equal(await api.discardPrototype("prototype", "candidate"), response);
  assert.deepEqual(calls.pop(), [prototypeIpcChannels.discard, "prototype", "candidate"]);
  assert.equal(await api.editPrototype("prototype", 2, "src/index.ts", "content"), response);
  assert.deepEqual(calls.pop(), [prototypeIpcChannels.edit, "prototype", 2, "src/index.ts", "content"]);
  assert.equal(await api.stopPrototype("prototype"), response);
  assert.deepEqual(calls.pop(), [prototypeIpcChannels.stop, "prototype"]);
  assert.equal(await api.loadAppliedPrototype("prototype", 2, hash), response);
  assert.deepEqual(calls.pop(), [prototypeIpcChannels.applied, "prototype", 2, hash]);
  const snapshot = { activeScreenId: "home", settled: true };
  const goalSnapshots = [{ activeScreenId: "details", settled: true }];
  assert.equal(await api.confirmPrototypeStage("prototype", "candidate", hash, "instance", snapshot, goalSnapshots), response);
  assert.deepEqual(calls.pop(), [prototypeIpcChannels.confirmStage, "prototype", "candidate", hash, "instance", snapshot, goalSnapshots]);
  assert.equal(await api.confirmPrototypeStage("prototype", "candidate", hash, "instance", snapshot), response);
  assert.deepEqual(calls.pop(), [prototypeIpcChannels.confirmStage, "prototype", "candidate", hash, "instance", snapshot, undefined]);
  assert.equal(await api.closePrototypeStage("prototype", "candidate", "instance"), response);
  assert.deepEqual(calls.pop(), [prototypeIpcChannels.closeStage, "prototype", "candidate", "instance"]);
  assert.deepEqual(calls, []);
});

test("real preload maps Copilot IPC errors and forwards the description-only draft contract", async () => {
  const source = buildSync({
    entryPoints: ["src\\preload\\index.ts"],
    bundle: true, write: false, platform: "node", format: "cjs", external: ["electron"]
  }).outputFiles[0]!.text;
  let api!: DesktopApi;
  const calls: unknown[][] = [];
  const listeners = new Map<string, (...args: unknown[]) => void>();
  let failure: Error | undefined;
  const response = { candidate: { candidateId: "trusted-candidate" }, details: { prompt: "Description only." } };
  runInNewContext(source, {
    Error,
    require: (name: string) => {
      assert.equal(name, "electron");
      return {
        contextBridge: { exposeInMainWorld: (_key: string, value: DesktopApi) => { api = value; } },
        ipcRenderer: {
          on: (channel: string, handler: (...args: unknown[]) => void) => { listeners.set(channel, handler); },
          removeListener: (channel: string, handler: (...args: unknown[]) => void) => {
            assert.equal(listeners.get(channel), handler);
            listeners.delete(channel);
          },
          invoke: async (...args: unknown[]) => {
            calls.push(args);
            if (failure) throw failure;
            return response;
          }
        }
      };
    }
  });
  assert.equal(await api.generateDescriptionDraft("edition-1", "gpt-6.1-sol", "version", "session", "user"), response);
  assert.deepEqual(calls.pop(), ["copilot:generate-description-draft", "edition-1", "gpt-6.1-sol", "version", "session", "user"]);
  const quickStartRequest = {
    requestId: "00000000-0000-4000-8000-000000000101",
    modelId: "gpt-6.1-sol",
  };
  await api.generateDirectorQuickStarts(quickStartRequest);
  assert.deepEqual(calls.pop(), ["director:generate-quick-starts", quickStartRequest]);
  await api.cancelDirectorQuickStarts({ requestId: quickStartRequest.requestId });
  assert.deepEqual(calls.pop(), ["director:cancel-quick-starts", { requestId: quickStartRequest.requestId }]);
  const received: ChatStreamEvent[] = [];
  const unsubscribe = api.onChatStream((event) => received.push(event));
  const streamEvent: ChatStreamEvent = {
    type: "delta",
    agent: "Demo",
    requestId: "request",
    binding: {
      kind: "demo-project",
      projectId: "project",
      projectVersion: "version",
      editionIds: ["edition-1"],
    },
    sequence: 2,
    delta: "**Markdown**",
  };
  listeners.get(chatStreamChannel)!({}, streamEvent);
  assert.deepEqual(JSON.parse(JSON.stringify(received)), [streamEvent]);
  unsubscribe();
  assert.equal(listeners.size, 0);
  await api.openExternalLink("https://example.test/guide");
  assert.deepEqual(calls.pop(), ["external:open-url", "https://example.test/guide"]);
  await api.getResourcePreview("reference", "version");
  assert.deepEqual(calls.pop(), [resourcePreviewChannels.preview, "reference", "version"]);
  await api.refreshResourceLink("reference", "version", true);
  assert.deepEqual(calls.pop(), [resourcePreviewChannels.refreshLink, "reference", "version", true]);
  await api.readAuthenticatedReference("reference");
  assert.deepEqual(calls.pop(), [resourcePreviewChannels.authenticatedRead, "reference"]);
  await api.getImageAnnotations("reference", "version");
  assert.deepEqual(calls.pop(), [resourcePreviewChannels.annotationsGet, "reference", "version"]);
  await api.stageImageAnnotations("reference", "version", "source", []);
  assert.deepEqual(calls.pop(), [resourcePreviewChannels.annotationsStage, "reference", "version", "source", []]);
  await api.reviewImageAnnotations("reference", "version", "revision", "rendered");
  assert.deepEqual(calls.pop(), [resourcePreviewChannels.annotationsReview, "reference", "version", "revision", "rendered"]);
  const dependency = {
    packId: "accepted-icons",
    version: "1.2.3",
    contentHash: "a".repeat(64)
  };
  await api.m2ProjectPacks.inspect("project-version");
  assert.deepEqual(calls.pop(), [projectIpcChannels.projectPackInspect, "project-version"]);
  await api.m2ProjectPacks.add("project-version", dependency);
  assert.deepEqual(calls.pop(), [projectIpcChannels.projectPackAdd, "project-version", dependency]);
  await api.m2ProjectPacks.remove("project-version", dependency);
  assert.deepEqual(calls.pop(), [projectIpcChannels.projectPackRemove, "project-version", dependency]);
  await api.enrichResources("batch", "gpt-6.1-sol", "a".repeat(64), true);
  assert.deepEqual(calls.pop(), ["resource:enrich", "batch", "gpt-6.1-sol", "a".repeat(64), true]);
  const operations = [
    () => api.generateDraft("auto"),
    () => api.generateDescriptionDraft("edition-1", "auto", "version", "session", "user"),
    () => api.sendChatRequest("message", "edition-1", "auto"),
    () => api.sendChatBatchRequest("message", ["edition-1"], "auto", "version"),
    () => api.enrichResources("batch", "auto", "version")
  ];
  failure = new Error("Error invoking remote method 'copilot:generate': Error: Execution failed: 400 The requested model is not supported. Request ID: private-id");
  for (const operation of operations) {
    await assert.rejects(operation, { message: unsupportedModelMessage });
  }
  failure = new Error("Error invoking remote method 'chat:send-message': Error: Save the project first.");
  await assert.rejects(() => api.sendChatRequest("message", "edition-1", "model"), { message: "Save the project first." });
  failure = new Error("Error invoking remote method 'copilot:generate': Error: Execution failed: 503 Request ID: private-id");
  await assert.rejects(() => api.generateDraft("model"), { message: copilotRequestFailedMessage });
  failure = new Error("Error invoking remote method 'chat:send-message': Error: Execution failed: 400 Invalid schema for response_format 'response': schema must have a 'type' key. Request ID: private-id");
  await assert.rejects(() => api.sendChatRequest("message", "edition-1", "gpt-6.1-sol"), { message: copilotRequestFormatMessage });
});
