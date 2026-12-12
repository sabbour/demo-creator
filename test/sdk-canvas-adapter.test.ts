import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { Canvas } from "@microsoft/copilot-sdk";
import type { CanvasSessionTransport, SdkCanvasAdapterCallbacks } from "../src/main/sdk-canvas-adapter.js";
import {
  SdkCanvasAdapter,
  editionEditorCanvasId,
  sdkCanvasProvider,
  type EditionCanvasOwnerContext,
  type EditionCanvasRegistration
} from "../src/main/sdk-canvas-adapter.js";
import {
  SdkCanvasNavigationBroker,
  type SdkCanvasNavigationWebContents
} from "../src/main/sdk-canvas-navigation.js";
import type { SdkCanvasNavigation, SdkCanvasStatus, SdkSessionEventFact } from "../src/shared/sdk-canvas.js";
import type { Story } from "../src/shared/model.js";
import type { SessionEvent } from "@microsoft/copilot-sdk";
import { sampleProject } from "./helpers.js";
import { z } from "zod";

class MockCanvasTransport implements CanvasSessionTransport {
  readonly sessionId = "sdk-session-1";
  readonly calls: string[] = [];
  readonly sendCount = 0;
  openCanvases: Awaited<ReturnType<CanvasSessionTransport["rpc"]["canvas"]["listOpen"]>>["openCanvases"] = [];
  discoveryExtensionId = sdkCanvasProvider.id;
  returnedExtensionId: string | undefined;
  openGate: Promise<void> | undefined;
  openStarted: (() => void) | undefined;

  readonly rpc: CanvasSessionTransport["rpc"];

  constructor(private readonly registration: EditionCanvasRegistration) {
    const canvas = registration.canvas;
    this.rpc = {
      canvas: {
        list: async () => {
          this.calls.push("list");
          return {
            canvases: [{
              ...canvas.declaration,
              extensionId: this.discoveryExtensionId,
              canvasId: canvas.declaration.id
            }]
          };
        },
        listOpen: async () => {
          this.calls.push("listOpen");
          return { openCanvases: structuredClone(this.openCanvases) };
        },
        open: async (request) => {
          this.calls.push("open");
          const extensionId = request.extensionId ?? sdkCanvasProvider.id;
          const result = await registration.providerHandlers.open({
            session: this as never,
            sessionId: this.sessionId,
            extensionId,
            canvasId: request.canvasId,
            instanceId: request.instanceId,
            ...(request.input === undefined ? {} : { input: request.input })
          });
          this.openStarted?.();
          await this.openGate;
          const instance = {
            instanceId: request.instanceId,
            extensionId: this.returnedExtensionId ?? extensionId,
            canvasId: request.canvasId,
            ...(result.title ? { title: result.title } : {}),
            ...(result.status ? { status: result.status } : {}),
            ...(request.input === undefined ? {} : { input: request.input })
          };
          const index = this.openCanvases.findIndex((item) => item.instanceId === request.instanceId);
          if (index >= 0) this.openCanvases[index] = instance;
          else this.openCanvases.push(instance);
          return instance;
        },
        close: async ({ instanceId }) => {
          this.calls.push("close");
          const index = this.openCanvases.findIndex((item) => item.instanceId === instanceId);
          if (index < 0) throw new Error("The fake SDK canvas is not open.");
          const [instance] = this.openCanvases.splice(index, 1);
          await registration.providerHandlers.close({
            session: this as never,
            sessionId: this.sessionId,
            extensionId: instance!.extensionId,
            canvasId: instance!.canvasId,
            instanceId
          });
        },
        action: {
          invoke: async (request) => {
            this.calls.push("action.invoke");
            const result = await registration.providerHandlers.select({
              session: this as never,
              sessionId: this.sessionId,
              extensionId: sdkCanvasProvider.id,
              canvasId: editionEditorCanvasId,
              instanceId: request.instanceId,
              actionName: request.actionName,
              ...(request.input === undefined ? {} : { input: request.input })
            });
            return z.object({ status: z.literal("selected") }).strict().parse(result);
          }
        }
      }
    };
  }
}

function createOwnerContext(overrides: Partial<EditionCanvasOwnerContext> = {}): EditionCanvasOwnerContext {
  const project = sampleProject();
  const sourceStory: Story = structuredClone(project.editions[0]!.story);
  return {
    requestId: "request-1",
    projectId: project.id,
    projectVersion: "a".repeat(64),
    editionId: project.editions[0]!.id,
    sourceStory,
    isCurrent: () => true,
    ...overrides
  };
}

function createAdapter(
  context = createOwnerContext(),
  navigate?: SdkCanvasAdapterCallbacks["navigate"]
) {
  const navigation: SdkCanvasNavigation[] = [];
  const statuses: SdkCanvasStatus[] = [];
  const events: SdkSessionEventFact[] = [];
  const adapter = new SdkCanvasAdapter({
    navigate: async (event, signal) => {
      navigation.push(event);
      await navigate?.(event, signal);
    },
    status: (status) => statuses.push(status),
    event: (fact) => events.push(fact)
  });
  const registration = adapter.prepare(context);
  const transport = new MockCanvasTransport(registration);
  registration.attach(transport);
  return { adapter, registration, transport, navigation, statuses, events, context };
}

class MockWebContents extends EventEmitter implements SdkCanvasNavigationWebContents {
  destroyed = false;
  navigations: SdkCanvasNavigation[] = [];

  isDestroyed(): boolean {
    return this.destroyed;
  }

  send(channel: string, navigation: SdkCanvasNavigation): void {
    assert.equal(channel, "sdk-canvas:navigation");
    this.navigations.push(navigation);
    this.emit("navigation", navigation);
  }
}

function canvasEvent(
  type: "session.canvas.opened" | "session.canvas.unavailable" | "session.canvas.closed",
  instanceId: string
): SessionEvent {
  const base = {
    id: `event-${type}`,
    timestamp: "2026-11-06T12:00:00.000Z",
    parentId: null,
    ephemeral: true as const
  };
  if (type === "session.canvas.opened") {
    return {
      ...base,
      type,
      data: {
        extensionId: sdkCanvasProvider.id,
        canvasId: editionEditorCanvasId,
        instanceId,
        title: "Edition editor"
      }
    };
  }
  if (type === "session.canvas.unavailable") {
    return {
      ...base,
      type,
      data: {
        extensionId: sdkCanvasProvider.id,
        canvasId: editionEditorCanvasId,
        instanceId
      }
    };
  }
  return {
    ...base,
    type,
    data: {
      extensionId: sdkCanvasProvider.id,
      canvasId: editionEditorCanvasId,
      instanceId
    }
  };
}

test("SDK canvas registration uses the installed factory and provider identity", async () => {
  const { adapter, registration, transport, context } = createAdapter();
  assert.ok(registration.canvas instanceof Canvas);
  assert.equal(registration.canvas.declaration.id, editionEditorCanvasId);
  assert.equal(registration.canvas.declaration.displayName, "Edition editor");
  assert.deepEqual(registration.canvas.declaration.actions?.map(({ name }) => name), ["select"]);
  assert.deepEqual((await adapter.list()).canvases.map(({ extensionId, canvasId }) => ({ extensionId, canvasId })), [
    { extensionId: sdkCanvasProvider.id, canvasId: editionEditorCanvasId }
  ]);
  assert.equal(context.requestId, "request-1");
  assert.deepEqual(transport.calls, ["list"]);
});

test("native open, select action, and close use typed SDK RPCs and keep raw action results", async () => {
  const { adapter, registration, transport, navigation, statuses, context } = createAdapter();
  const opened = await adapter.open("request-1", "a".repeat(64), "canvas-instance-1");
  const sdkInstanceId = opened.instanceId;
  assert.deepEqual(
    { extensionId: opened.extensionId, canvasId: opened.canvasId, instanceId: opened.instanceId },
    { extensionId: sdkCanvasProvider.id, canvasId: editionEditorCanvasId, instanceId: sdkInstanceId }
  );
  assert.notEqual(sdkInstanceId, "canvas-instance-1");
  assert.equal(navigation[0]?.type, "open");
  assert.equal(navigation[0]?.instanceId, "canvas-instance-1");
  assert.equal(statuses.at(-1)?.status, "available");
  assert.equal(statuses.at(-1)?.instanceId, "canvas-instance-1");
  const focused = await adapter.open("request-1", "a".repeat(64), "canvas-instance-1");
  assert.equal(focused.instanceId, sdkInstanceId);
  assert.equal(transport.openCanvases.length, 1);
  const cue = context.sourceStory.cues[0]!;
  const action = cue.actions[0]!;
  const selected = await adapter.select(
    "canvas-instance-1",
    "a".repeat(64),
    context.editionId,
    cue.id,
    action.id
  );
  assert.deepEqual(selected, { status: "selected" });
  assert.equal(JSON.stringify(selected).includes('"result"'), false);
  assert.equal(transport.sendCount, 0);
  const openedEvent = canvasEvent("session.canvas.opened", sdkInstanceId);
  registration.onEvent(openedEvent);
  assert.equal(statuses.some((status) => status.status === "available"), true);
  assert.equal(statuses.at(-1)?.instanceId, "canvas-instance-1");
  assert.deepEqual(await adapter.listOpen().then(({ openCanvases }) =>
    openCanvases.map(({ instanceId }) => instanceId)), [sdkInstanceId]);
  await adapter.close("canvas-instance-1");
  assert.equal(transport.openCanvases.length, 0);
  assert.deepEqual(transport.calls, [
    "open", "open", "listOpen", "action.invoke", "listOpen", "listOpen", "close"
  ]);
  assert.equal(navigation.at(-1)?.type, "close");
  assert.equal(statuses.at(-1)?.status, "closed");
});

test("SDK open and select wait for renderer apply/refuse acknowledgements", async () => {
  const broker = new SdkCanvasNavigationBroker();
  const webContents = new MockWebContents();
  const { adapter, context } = createAdapter(undefined, (navigation, signal) =>
    broker.navigate(webContents, navigation, signal)
  );
  const openNavigationSent = new Promise<SdkCanvasNavigation>((resolve) =>
    webContents.once("navigation", resolve)
  );
  const opening = adapter.open("request-1", "a".repeat(64), "canvas-instance-1");
  const openNavigation = await openNavigationSent;
  assert.equal(broker.acknowledge(webContents, openNavigation.navigationId, true), true);
  await opening;

  const cue = context.sourceStory.cues[0]!;
  const selectNavigationSent = new Promise<SdkCanvasNavigation>((resolve) =>
    webContents.once("navigation", resolve)
  );
  const selection = adapter.select("canvas-instance-1", "a".repeat(64), context.editionId, cue.id);
  const selectNavigation = await selectNavigationSent;
  assert.equal(selectNavigation.type, "open");
  assert.equal(selectNavigation.selectedCueId, cue.id);

  const refusedNavigationSent = new Promise<SdkCanvasNavigation>((resolve) =>
    webContents.once("navigation", resolve)
  );
  assert.equal(broker.acknowledge(webContents, selectNavigation.navigationId, true), true);
  assert.deepEqual(await selection, { status: "selected" });
  const refusedSelection = adapter.select("canvas-instance-1", "a".repeat(64), context.editionId, cue.id);
  const refusedNavigation = await refusedNavigationSent;
  assert.equal(broker.acknowledge(webContents, refusedNavigation.navigationId, false), true);
  await assert.rejects(refusedSelection, /renderer refused/);
  assert.equal(broker.acknowledge(webContents, refusedNavigation.navigationId, true), false);
});

test("retiring an owner cancels pending renderer transport and rejects a late acknowledgement", async () => {
  const broker = new SdkCanvasNavigationBroker();
  const webContents = new MockWebContents();
  const { adapter, registration } = createAdapter(undefined, (navigation, signal) =>
    broker.navigate(webContents, navigation, signal)
  );
  const opening = adapter.open("request-1", "a".repeat(64), "canvas-instance-1");
  const [navigation] = webContents.navigations;
  assert.ok(navigation);

  registration.invalidate();
  await assert.rejects(opening, /owner changed/);
  assert.equal(broker.acknowledge(webContents, navigation.navigationId, true), false);
  assert.equal(webContents.listenerCount("destroyed"), 0);
});

test("renderer refusal, timeout, and window destruction reject and clear pending transport", async () => {
  const navigation: SdkCanvasNavigation = {
    type: "open",
    navigationId: "navigation-1",
    requestId: "request-1",
    projectId: "project-1",
    projectVersion: "a".repeat(64),
    editionId: "edition-1",
    instanceId: "editor-1",
    ownerEpoch: 1
  };
  const webContents = new MockWebContents();
  const controller = new AbortController();
  const broker = new SdkCanvasNavigationBroker(5);

  const refused = broker.navigate(webContents, navigation, controller.signal);
  assert.equal(broker.acknowledge(webContents, navigation.navigationId, false), true);
  await assert.rejects(refused, /renderer refused/);
  assert.equal(webContents.listenerCount("destroyed"), 0);

  const timeoutNavigation = { ...navigation, navigationId: "navigation-timeout" };
  const timedOut = broker.navigate(webContents, timeoutNavigation, controller.signal);
  await assert.rejects(timedOut, /did not apply.*in time/);
  assert.equal(broker.acknowledge(webContents, timeoutNavigation.navigationId, true), false);

  const destroyedNavigation = { ...navigation, navigationId: "navigation-destroyed" };
  const destroyed = broker.navigate(webContents, destroyedNavigation, controller.signal);
  webContents.destroyed = true;
  webContents.emit("destroyed");
  await assert.rejects(destroyed, /renderer closed/);
  assert.equal(webContents.listenerCount("destroyed"), 0);
});

test("SDK events retain their real identity and unavailable events keep the local instance bound", async () => {
  const { adapter, registration, transport, statuses, events, navigation } = createAdapter();
  const opened = await adapter.open("request-1", "a".repeat(64), "canvas-instance-1");
  const unavailable = canvasEvent("session.canvas.unavailable", opened.instanceId);
  registration.onEvent(unavailable);
  assert.equal(statuses.at(-1)?.status, "unavailable");
  assert.equal(statuses.at(-1)?.instanceId, "canvas-instance-1");
  assert.equal(events.at(-1)?.event.id, unavailable.id);
  assert.equal(events.at(-1)?.event.timestamp, unavailable.timestamp);
  assert.equal(events.at(-1)?.sessionId, transport.sessionId);
  assert.equal((await adapter.listOpen()).openCanvases.length, 1);
  assert.equal(navigation.some((item) => item.type === "close"), false);
});

test("SDK event projection drops reasoning, arguments, and nested context before and after attach", () => {
  const events: SdkSessionEventFact[] = [];
  const adapter = new SdkCanvasAdapter({
    navigate: async () => {},
    status: () => {},
    event: (fact) => events.push(fact)
  });
  const registration = adapter.prepare(createOwnerContext());
  const reasoningData = {
    content: "hidden-reasoning-sentinel",
    reasoningId: "reasoning-1",
    nestedContext: { value: "nested-context-sentinel" }
  };
  const reasoning: SessionEvent = {
    id: "reasoning-event",
    type: "assistant.reasoning",
    timestamp: "2026-11-06T12:00:00.000Z",
    parentId: null,
    agentId: "agent-1",
    ephemeral: false,
    data: reasoningData
  };
  registration.onEvent(reasoning);
  assert.deepEqual(events, []);

  const transport = new MockCanvasTransport(registration);
  registration.attach(transport);
  const toolArguments = {
    nested: { value: "tool-arguments-sentinel" }
  };
  const toolRequest: SessionEvent = {
    id: "tool-request-event",
    type: "tool.user_requested",
    timestamp: "2026-11-06T12:00:01.000Z",
    parentId: "reasoning-event",
    ephemeral: true,
    data: {
      toolName: "tool-1",
      toolCallId: "tool-call-1",
      arguments: toolArguments
    }
  };
  registration.onEvent(toolRequest);

  assert.deepEqual(events.map(({ event }) => event), [
    {
      id: reasoning.id,
      type: reasoning.type,
      timestamp: reasoning.timestamp,
      parentId: reasoning.parentId,
      agentId: reasoning.agentId,
      ephemeral: reasoning.ephemeral
    },
    {
      id: toolRequest.id,
      type: toolRequest.type,
      timestamp: toolRequest.timestamp,
      parentId: toolRequest.parentId,
      ephemeral: toolRequest.ephemeral
    }
  ]);
  const deliveredFacts = JSON.stringify(events);
  for (const sentinel of [
    "hidden-reasoning-sentinel",
    "nested-context-sentinel",
    "tool-arguments-sentinel"
  ]) {
    assert.equal(deliveredFacts.includes(sentinel), false);
  }
});

test("closing an editor while SDK open is pending closes the native instance without remounting", async () => {
  const { adapter, transport, navigation, statuses } = createAdapter();
  let releaseOpen!: () => void;
  let markOpenStarted!: () => void;
  const openStarted = new Promise<void>((resolve) => {
    markOpenStarted = resolve;
  });
  transport.openGate = new Promise<void>((resolve) => {
    releaseOpen = resolve;
  });
  transport.openStarted = markOpenStarted;

  const opening = adapter.open("request-1", "a".repeat(64), "editor-instance-1");
  await openStarted;
  await adapter.close("editor-instance-1");
  releaseOpen();

  await assert.rejects(opening, /closed before the SDK canvas opened/);
  assert.equal(transport.openCanvases.length, 0);
  assert.equal(navigation.at(-1)?.type, "close");
  assert.equal(navigation.at(-1)?.instanceId, "editor-instance-1");
  assert.equal(statuses.at(-1)?.status, "closed");
});

test("provider, canvas type, session, and instance mismatches are rejected", async () => {
  const { adapter, registration, transport } = createAdapter();
  await assert.rejects(() => adapter.close("foreign-instance"), /not bound/);
  await assert.rejects(() => adapter.select(
    "foreign-instance", "a".repeat(64), "edition-1", "cue-1"
  ), /not bound/);
  await assert.rejects(() => registration.providerHandlers.open({
    session: {} as never,
    sessionId: transport.sessionId,
    extensionId: "other-provider",
    canvasId: editionEditorCanvasId,
    instanceId: "canvas-instance-1"
  }), /identity/);
  await assert.rejects(() => registration.providerHandlers.open({
    session: {} as never,
    sessionId: transport.sessionId,
    extensionId: sdkCanvasProvider.id,
    canvasId: "other-canvas",
    instanceId: "canvas-instance-1"
  }), /identity/);
  await assert.rejects(() => registration.providerHandlers.open({
    session: {} as never,
    sessionId: "other-session",
    extensionId: sdkCanvasProvider.id,
    canvasId: editionEditorCanvasId,
    instanceId: "canvas-instance-1"
  }), /identity/);
  await assert.rejects(() => registration.providerHandlers.select({
    session: {} as never,
    sessionId: transport.sessionId,
    extensionId: sdkCanvasProvider.id,
    canvasId: editionEditorCanvasId,
    instanceId: "canvas-instance-1",
    actionName: "unexpected-action",
    input: {}
  }), /registered selection action/);
  await assert.rejects(async () => {
    await registration.providerHandlers.close({
      session: {} as never,
      sessionId: transport.sessionId,
      extensionId: sdkCanvasProvider.id,
      canvasId: editionEditorCanvasId,
      instanceId: "unbound-instance"
    });
  }, /not bound/);
  transport.discoveryExtensionId = "other-provider";
  await assert.rejects(() => adapter.list(), /did not return the registered/);
  transport.discoveryExtensionId = sdkCanvasProvider.id;
  transport.returnedExtensionId = "other-provider";
  await assert.rejects(() => adapter.open("request-1", "a".repeat(64), "canvas-instance-1"), /different canvas identity/);
});

test("stale request, project, edition, story revision, and selection inputs are rejected", async () => {
  const { adapter, registration, transport, context } = createAdapter();
  await assert.rejects(() => adapter.open("old-request", "a".repeat(64), "canvas-instance-1"), /no longer current/);
  await assert.rejects(() => adapter.open("request-1", "b".repeat(64), "canvas-instance-1"), /no longer current/);
  const opened = await adapter.open("request-1", context.projectVersion, "canvas-instance-1");
  const staleInput = {
    projectId: "another-project",
    projectVersion: "a".repeat(64),
    editionId: context.editionId,
    storyRevision: "a".repeat(64)
  };
  await assert.rejects(() => registration.providerHandlers.open({
    session: {} as never,
    sessionId: transport.sessionId,
    extensionId: sdkCanvasProvider.id,
    canvasId: editionEditorCanvasId,
    instanceId: opened.instanceId,
    input: staleInput
  }), /does not match this request/);
  await assert.rejects(() => registration.providerHandlers.open({
    session: {} as never,
    sessionId: transport.sessionId,
    extensionId: sdkCanvasProvider.id,
    canvasId: editionEditorCanvasId,
    instanceId: opened.instanceId,
    input: {
      projectId: context.projectId,
      projectVersion: "b".repeat(64),
      editionId: context.editionId,
      storyRevision: "a".repeat(64)
    }
  }), /does not match this request/);
  await assert.rejects(() => registration.providerHandlers.open({
    session: {} as never,
    sessionId: transport.sessionId,
    extensionId: sdkCanvasProvider.id,
    canvasId: editionEditorCanvasId,
    instanceId: opened.instanceId,
    input: {
      projectId: context.projectId,
      projectVersion: context.projectVersion,
      editionId: "another-edition",
      storyRevision: "a".repeat(64)
    }
  }), /does not match this request/);
  await assert.rejects(() => adapter.select(
    "canvas-instance-1",
    context.projectVersion,
    context.editionId,
    "deleted-cue"
  ), /selected cue or action is no longer/);

  let current = true;
  const notCurrent = createAdapter({ ...context, isCurrent: () => current });
  current = false;
  await assert.rejects(() => notCurrent.adapter.open(
    "request-1", "a".repeat(64), "canvas-instance-1"
  ), /project or edition changed/);
});

test("retiring an owner rejects late callbacks and marks open panels unavailable", async () => {
  const { adapter, registration, transport, statuses } = createAdapter();
  await adapter.open("request-1", "a".repeat(64), "canvas-instance-1");
  registration.invalidate();
  assert.equal(statuses.at(-1)?.status, "unavailable");
  await assert.rejects(() => adapter.list(), /not available/);
  await assert.rejects(() => registration.providerHandlers.select({
    session: {} as never,
    sessionId: transport.sessionId,
    extensionId: sdkCanvasProvider.id,
    canvasId: editionEditorCanvasId,
    instanceId: "canvas-instance-1",
    actionName: "select",
    input: {
      projectId: "project",
      projectVersion: "a".repeat(64),
      editionId: "edition",
      storyRevision: "a".repeat(64),
      selectedCueId: "cue"
    }
  }), /no longer active/);
});
