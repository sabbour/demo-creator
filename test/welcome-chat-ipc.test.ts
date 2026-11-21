import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { mkdir, readFile, rename } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import * as ts from "typescript";
import type { IpcMain, IpcMainInvokeEvent } from "electron";
import type { DemoProject } from "../src/shared/model.js";
import {
  a2uiCatalogId,
  welcomeProjectSetupTemplate
} from "../src/shared/a2ui.js";
import type { CreateProjectResult } from "../src/shared/ipc.js";
import {
  defaultWelcomeChatState,
  welcomeChatChannels,
  welcomeProjectSetupResponseSchema,
  validateWelcomeChatState,
  welcomeSetupHistory,
  welcomeSetupPrompt,
  type WelcomeChatSendResult,
  type WelcomeSetupTurn,
  type WelcomeProjectSetupResponse,
  type WelcomeChatState
} from "../src/shared/welcome-chat.js";
import {
  assembleAgentTaskRuntime,
  formatAgentDisclosure,
  resolveAgentRuntimeDirectory
} from "../src/main/agent-runtime.js";
import type { WelcomeChatIpcOptions } from "../src/main/welcome-chat-ipc.js";
import {
  bindWelcomeA2UIForm,
  validateWelcomeA2UIBatch,
  validateWelcomeA2UIForm
} from "../src/main/a2ui.js";
import type { ProjectCreationAttempt } from "../src/main/project-lifecycle-ipc.js";
import type { ProjectStore } from "../src/main/project-store.js";
import { WelcomeChatStore } from "../src/main/welcome-chat-store.js";
import { isTrustedAppWindow } from "../src/main/trusted-app-window.js";
import { chatStreamEventSchema } from "../src/shared/chat-stream.js";
import { copilotErrorMessage } from "../src/shared/copilot-errors.js";
import { makeTestDirectory } from "./helpers.js";

type InvokeHandler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;
type ProjectCreationOutcomeErrorConstructor = new (recoveryDirectory: string, cause: unknown) => Error;

let registerWelcomeChatIpcHandlers: (options: WelcomeChatIpcOptions) => void;
let ProjectCreationOutcomeError: ProjectCreationOutcomeErrorConstructor;
let welcomeSetupInstructionsForTest = "";

function projectSetupMessages(
  name = "Feature demo",
  description = "Show the feature."
): string[] {
  return [JSON.stringify({
    version: "1.0",
    createSurface: {
      surfaceId: "setup",
      catalogId: a2uiCatalogId,
      sendDataModel: false,
      components: [
        { id: "root", component: "Column", children: ["name", "description", "submit"] },
        {
          id: "name",
          component: "TextField",
          label: "Project name",
          value: { "@path": "/project/name" },
          variant: "shortText"
        },
        {
          id: "description",
          component: "TextField",
          label: "Project description",
          value: { "@path": "/project/description" },
          variant: "longText"
        },
        {
          id: "submit",
          component: "Button",
          child: "submit-label",
          action: {
            functionCall: {
              "@call": "submitProjectSetup",
              catalogId: a2uiCatalogId,
              args: {}
            }
          }
        },
        { id: "submit-label", component: "Text", text: "Create project" }
      ],
      dataModel: { project: { name, description } }
    }
  })];
}

function findFunctionSource(source: string, name: string): string {
  const file = ts.createSourceFile("source.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = file.statements.find((statement) =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === name
  );
  assert.ok(declaration && ts.isFunctionDeclaration(declaration), `Expected function ${name}.`);
  return declaration.getText(file).replace(/^export\s+/u, "");
}

function findClassSource(source: string, name: string): string {
  const file = ts.createSourceFile("source.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = file.statements.find((statement) =>
    ts.isClassDeclaration(statement) && statement.name?.text === name
  );
  assert.ok(declaration && ts.isClassDeclaration(declaration), `Expected class ${name}.`);
  return declaration.getText(file).replace(/^export\s+/u, "");
}

test.before(async () => {
  const sourceRoot = path.join(process.cwd(), "src", "main");
  const [ipcSource, lifecycleSource] = await Promise.all([
    readFile(path.join(sourceRoot, "welcome-chat-ipc.ts"), "utf8"),
    readFile(path.join(sourceRoot, "project-lifecycle-store.ts"), "utf8"),
  ]);
  const code = [
    findClassSource(lifecycleSource, "ProjectCreationOutcomeError"),
    findFunctionSource(ipcSource, "isProjectCreationRequest"),
    findFunctionSource(ipcSource, "registerWelcomeChatIpcHandlers"),
    "globalThis.__welcomeFixture = { ProjectCreationOutcomeError, registerWelcomeChatIpcHandlers };"
  ].join("\n");
  const javascript = ts.transpileModule(code, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  const context: Record<string, unknown> = {
    randomUUID,
    assembleAgentTaskRuntime,
    formatAgentDisclosure,
    resolveAgentRuntimeDirectory,
    defaultWelcomeChatState,
    welcomeProjectSetupTemplate,
    welcomeChatChannels,
    welcomeProjectSetupResponseSchema,
    validateWelcomeChatState,
    welcomeSetupHistory,
    welcomeSetupPrompt,
    bindWelcomeA2UIForm,
    validateWelcomeA2UIBatch,
    validateWelcomeA2UIForm,
    isTrustedAppWindow,
    chatStreamEventSchema,
    copilotErrorMessage,
    console
  };
  runInNewContext(javascript, context);
  const fixture = context.__welcomeFixture as {
    ProjectCreationOutcomeError: ProjectCreationOutcomeErrorConstructor;
    registerWelcomeChatIpcHandlers: (options: WelcomeChatIpcOptions) => void;
  };
  ProjectCreationOutcomeError = fixture.ProjectCreationOutcomeError;
  registerWelcomeChatIpcHandlers = fixture.registerWelcomeChatIpcHandlers;
  welcomeSetupInstructionsForTest = formatAgentDisclosure(assembleAgentTaskRuntime("demo-welcome-setup", {
    agentRuntimeDirectory: resolveAgentRuntimeDirectory()
  }));
});

const createdResult = {
  snapshot: {
    project: {
      schemaVersion: 1,
      id: "created-project",
      name: "Feature demo",
      description: "Show the feature.",
      references: [],
      editions: []
    },
    version: "version-1",
    layoutVersion: 2
  },
  projectFilePath: "C:\\projects\\feature-demo\\demo.yaml",
  warnings: []
} as CreateProjectResult;

function createHarness(options: {
  generateProject?: (
    message: string,
    modelId: string,
    reasoningEffort?: string,
    onDelta?: (delta: string) => void,
    onActivity?: (update: import("../src/shared/pack-chat-activity.js").PackChatActivityUpdate) => void,
  ) => Promise<WelcomeProjectSetupResponse>;
  onAbort?: () => void | Promise<void>;
  store?: WelcomeChatStore;
  createProject?: (
    event: IpcMainInvokeEvent,
    project: DemoProject,
    attempt: ProjectCreationAttempt
  ) => Promise<CreateProjectResult | null>;
  projectOpen?: boolean;
} = {}) {
  const handlers = new Map<string, InvokeHandler>();
  const startedEvents: Array<{ channel: string; value: unknown }> = [];
  const frame = { url: "file:///app/index.html" };
  const webContents = {
    mainFrame: frame,
    getURL: () => frame.url,
    send: (channel: string, value: unknown) => startedEvents.push({ channel, value })
  };
  const trustedWindow = { webContents };
  const trustedEvent = { sender: webContents, senderFrame: frame } as unknown as IpcMainInvokeEvent;
  const untrustedEvent = { sender: {}, senderFrame: frame } as unknown as IpcMainInvokeEvent;
  const ipcMain = {
    handle: (channel: string, handler: InvokeHandler) => handlers.set(channel, handler)
  } as unknown as Pick<IpcMain, "handle">;
  const storedState = defaultWelcomeChatState();
  const streamEvents: Array<import("../src/shared/chat-stream.js").ChatStreamEvent> = [];
  const replaceStoredState = (state: unknown): WelcomeChatState => {
    const next = validateWelcomeChatState(state);
    for (const key of Object.keys(storedState) as Array<keyof typeof storedState>) {
      if (!(key in next)) delete storedState[key];
    }
    Object.assign(storedState, structuredClone(next));
    return structuredClone(storedState);
  };
  let storeQueue: Promise<void> = Promise.resolve();
  const serializeStore = <T>(action: () => Promise<T> | T): Promise<T> => {
    const operation = storeQueue.then(action, action);
    storeQueue = operation.then(() => undefined, () => undefined);
    return operation;
  };
  const fakeStore = {
    load: async () => ({ state: structuredClone(storedState), notice: "" }),
    save: (state: typeof storedState) => serializeStore(() => replaceStoredState(state)),
    update: (update: (state: typeof storedState) => unknown) =>
      serializeStore(() => replaceStoredState(update(structuredClone(storedState))))
  } as unknown as WelcomeChatStore;
  const store = options.store ?? fakeStore;
  let projectOpen = options.projectOpen ?? false;
  const changeListeners: Array<(change: { kind: "opened" | "closed" }) => void> = [];
  const projectStore = {
    hasOpenProject: () => projectOpen,
    onDidChange: (listener: () => void) => {
      changeListeners.push(listener);
      return () => {};
    }
  } as unknown as ProjectStore;
  const calls: Array<{ message: string; modelId: string; reasoningEffort?: string }> = [];
  const histories: WelcomeSetupTurn[][] = [];
  let response: WelcomeProjectSetupResponse = {
    message: "I have enough detail to set up the project.",
    a2uiMessages: projectSetupMessages()
  };
  let generationError: Error | undefined;
  let abortCount = 0;
  const copilot = {
    generateWelcomeProject: async (
      message: string,
      modelId: string,
      reasoningEffort?: string,
      history: WelcomeSetupTurn[] = [],
      onDelta?: (delta: string) => void,
      onActivity?: (update: import("../src/shared/pack-chat-activity.js").PackChatActivityUpdate) => void,
    ) => {
      histories.push(structuredClone(history));
      calls.push({ message, modelId, ...(reasoningEffort ? { reasoningEffort } : {}) });
      if (generationError) throw generationError;
      return options.generateProject
        ? options.generateProject(message, modelId, reasoningEffort, onDelta, onActivity)
        : structuredClone(response);
    },
    abortCurrentRequest: async () => {
      abortCount += 1;
      await options.onAbort?.();
    },
    isModelAvailable: (modelId: string) => modelId === "model-live",
    isReasoningEffortAvailable: (modelId: string, effort: string) =>
      modelId === "model-live" && effort === "medium",
    getModelChoice: () => ({
      id: "model-live",
      name: "Live model",
      vendorGroup: "Other" as const,
      supportsReasoningEffort: false,
      supportedReasoningEfforts: []
    })
  };
  const attempts: ProjectCreationAttempt[] = [];
  let createCount = 0;
  const createProject = options.createProject ?? (async (
    _event: IpcMainInvokeEvent,
    _project: DemoProject,
    _attempt: ProjectCreationAttempt
  ) => {
    return createdResult;
  });
  const requireTrustedWindow = (event: IpcMainInvokeEvent): unknown => {
    if (!isTrustedAppWindow(event, trustedWindow as never)) {
      throw new Error("This operation is only available to the Demo Creator window.");
    }
    return trustedWindow;
  };

  registerWelcomeChatIpcHandlers({
    ipcMain,
    store,
    copilot,
    projectStore,
    onStream: (event) => streamEvents.push(event),
    isProjectBusy: () => false,
    requireTrustedWindow,
    createProject: async (event, project, attempt) => {
      createCount += 1;
      attempts.push(attempt);
      return createProject(event, project, attempt);
    }
  });

  const invoke = async (channel: string, ...args: unknown[]): Promise<unknown> => {
    const handler = handlers.get(channel);
    assert.ok(handler, `Missing handler for ${channel}`);
    return await handler(trustedEvent, ...args);
  };

  return {
    abortCount: () => abortCount,
    attempts,
    calls,
    createCount: () => createCount,
    handlers,
    histories,
    invoke,
    setGenerationError: (error?: Error) => { generationError = error; },
    setProjectOpen: (value: boolean) => { projectOpen = value; },
    setResponse: (value: WelcomeProjectSetupResponse) => { response = value; },
    storedState,
    startedEvents,
    streamEvents,
    trustedEvent,
    untrustedEvent,
    notifyProjectChange: () => changeListeners.forEach((listener) =>
      listener({ kind: projectOpen ? "opened" : "closed" }))
  };
}

async function loadContext(harness: ReturnType<typeof createHarness>): Promise<string> {
  const loaded = await harness.invoke(welcomeChatChannels.load) as { contextId: string };
  return loaded.contextId;
}

async function waitFor(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 20 && !predicate(); attempt += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

async function requestProposal(
  harness: ReturnType<typeof createHarness>,
  contextId: string
): Promise<WelcomeChatSendResult> {
  const proposal = await harness.invoke(
    welcomeChatChannels.send,
    contextId,
    "Create a feature demo.",
    "model-live"
  ) as WelcomeChatSendResult;
  if (proposal.surface) {
    harness.storedState.projectName = proposal.surface.dataModel.project.name;
    harness.storedState.projectDescription = proposal.surface.dataModel.project.description;
    harness.storedState.a2uiForm = { components: proposal.surface.components };
  }
  return proposal;
}

async function beginCreation(
  harness: ReturnType<typeof createHarness>,
  contextId: string,
  proposal: WelcomeChatSendResult,
  name: string,
  description: string
): Promise<{ creationId: string; projectId: string }> {
  const creationId = randomUUID();
  const projectId = randomUUID();
  harness.storedState.projectName = name;
  harness.storedState.projectDescription = description;
  await harness.invoke(
    welcomeChatChannels.beginCreation,
    contextId,
    proposal.creationIntentId,
    creationId,
    projectId,
    name,
    description
  );
  return { creationId, projectId };
}

test("the project setup instruction template passes Welcome A2UI validation", () => {
  const template = JSON.stringify(welcomeProjectSetupTemplate);
  assert.ok(welcomeSetupInstructionsForTest.includes(template));
  const result = validateWelcomeA2UIBatch([template], randomUUID(), "welcome-context");
  assert.equal(result.form?.components.find((component) => component.id === "root")?.component, "Column");
  assert.equal(result.surface?.root, "root");
});

test("startup project context blocks Welcome Chat until Home is selected", async () => {
  const harness = createHarness({ projectOpen: true });

  await assert.rejects(
    harness.invoke(welcomeChatChannels.load),
    /Select Home before loading Welcome Chat/
  );
  await harness.invoke(welcomeChatChannels.enterHome);
  const loaded = await harness.invoke(welcomeChatChannels.load) as {
    contextId: string;
    state: WelcomeChatState;
  };

  assert.ok(loaded.contextId);
  assert.deepEqual(loaded.state, defaultWelcomeChatState());
});

test("a project opening during initial Home restoration rejects the stale result", async () => {
  let signalLoadStarted!: () => void;
  let releaseLoad!: () => void;
  const loadStarted = new Promise<void>((resolve) => { signalLoadStarted = resolve; });
  const loadGate = new Promise<void>((resolve) => { releaseLoad = resolve; });
  const store = {
    load: async () => {
      signalLoadStarted();
      await loadGate;
      return { state: defaultWelcomeChatState(), notice: "" };
    },
    save: async (state: WelcomeChatState) => state,
    update: async () => defaultWelcomeChatState()
  } as unknown as WelcomeChatStore;
  const harness = createHarness({ store });

  const pendingLoad = harness.invoke(welcomeChatChannels.load);
  await loadStarted;
  harness.setProjectOpen(true);
  harness.notifyProjectChange();
  releaseLoad();

  await assert.rejects(pendingLoad, /no longer available in this project context/);
  await assert.rejects(
    harness.invoke(welcomeChatChannels.load),
    /Select Home before loading Welcome Chat/
  );
});

test("Welcome clear discards saved setup and rotates the context", async () => {
  const harness = createHarness();
  const contextId = await loadContext(harness);
  const form = validateWelcomeA2UIBatch(
    [JSON.stringify(welcomeProjectSetupTemplate)],
    randomUUID(),
    contextId
  ).form;
  await harness.invoke(welcomeChatChannels.save, contextId, {
    ...defaultWelcomeChatState(),
    messages: [{
      id: "message-1",
      role: "user",
      text: "Create a project.",
      createdAt: new Date().toISOString(),
      outcome: "sent"
    }],
    draft: "A draft.",
    projectName: "Feature demo",
    projectDescription: "Show the feature.",
    a2uiForm: form
  });
  await assert.rejects(
    async () => harness.handlers.get(welcomeChatChannels.clear)?.(
      harness.untrustedEvent,
      contextId
    ),
    /only available to the Demo Creator window/
  );

  const cleared = await harness.invoke(welcomeChatChannels.clear, contextId) as {
    contextId: string;
  };
  assert.notEqual(cleared.contextId, contextId);
  assert.deepEqual(harness.storedState, defaultWelcomeChatState());
  await assert.rejects(
    harness.invoke(welcomeChatChannels.save, contextId, defaultWelcomeChatState()),
    /no longer available in this project context/
  );
});

test("Welcome clear preserves a pending project creation", async () => {
  const harness = createHarness();
  const contextId = await loadContext(harness);
  const attempt = {
    creationId: randomUUID(),
    projectId: randomUUID(),
    projectName: "Feature demo",
    projectDescription: "Show the feature."
  };
  harness.storedState.creationAttempt = attempt;

  await assert.rejects(
    harness.invoke(welcomeChatChannels.clear, contextId),
    /Retry or resolve the saved project creation/
  );
  assert.deepEqual(harness.storedState.creationAttempt, attempt);
});

test("a project-creation request fails when the response has no A2UI form", async () => {
  const harness = createHarness();
  harness.setResponse({ message: "I can help with that.", a2uiMessages: [] });
  const contextId = await loadContext(harness);

  await assert.rejects(
    harness.invoke(welcomeChatChannels.send, contextId, "Create a project for Acme.", "model-live"),
    /project setup form is missing/
  );
  assert.equal(harness.createCount(), 0);
});

test("Welcome setup sends one message and requires an explicit, validated creation gesture", async () => {
  const harness = createHarness();
  const contextId = await loadContext(harness);
  const proposal = await requestProposal(harness, contextId);

  assert.deepEqual(harness.calls, [{ message: "Create a feature demo.", modelId: "model-live" }]);
  assert.equal(harness.startedEvents.length, 1);
  assert.equal(harness.startedEvents[0]?.channel, welcomeChatChannels.requestStarted);
  assert.ok(proposal.creationIntentId);
  assert.equal(proposal.surface?.components.filter((component) => component.component === "TextField").length, 2);
  assert.deepEqual(proposal.surface?.dataModel.project, {
    name: "Feature demo",
    description: "Show the feature."
  });

  assert.equal(harness.createCount(), 0, "A model response must not create a project.");

  await assert.rejects(
    harness.invoke(
      welcomeChatChannels.createProject,
      contextId,
      proposal.creationIntentId,
      randomUUID(),
      " ",
      "Description"
    ),
    /project name/
  );
  await assert.rejects(
    harness.invoke(
      welcomeChatChannels.createProject,
      contextId,
      proposal.creationIntentId,
      randomUUID(),
      "Name",
      " "
    ),
    /project description/
  );
  assert.equal(harness.createCount(), 0);
  const attempt = await beginCreation(harness, contextId, proposal, "Author name", "Author description");

  const result = await harness.invoke(
    welcomeChatChannels.createProject,
    contextId,
    proposal.creationIntentId,
    attempt.creationId,
    "Author name",
    "Author description"
  );
  assert.deepEqual(result, createdResult);
  assert.equal(harness.createCount(), 1);
  assert.deepEqual(harness.calls.map((call) => call.message), ["Create a feature demo."]);

  const duplicate = await harness.invoke(
    welcomeChatChannels.createProject,
    contextId,
    proposal.creationIntentId,
    attempt.creationId,
    "Author name",
    "Author description"
  );
  assert.deepEqual(duplicate, createdResult);
  assert.equal(harness.createCount(), 1);
});

test("Welcome streams ordered text and tool activity and suppresses late callbacks after cancellation", async () => {
  let delta: ((value: string) => void) | undefined;
  let activity: ((update: import("../src/shared/pack-chat-activity.js").PackChatActivityUpdate) => void) | undefined;
  let resolveResponse!: (response: WelcomeProjectSetupResponse) => void;
  const responseGate = new Promise<WelcomeProjectSetupResponse>((resolve) => {
    resolveResponse = resolve;
  });
  const harness = createHarness({
    generateProject: async (_message, _model, _effort, onDelta, onActivity) => {
      delta = onDelta;
      activity = onActivity;
      return responseGate;
    },
  });
  const contextId = await loadContext(harness);
  const pending = requestProposal(harness, contextId);
  await waitFor(() => Boolean(delta && activity));
  activity?.({ type: "intent", intent: "Reviewing project details" });
  activity?.({ type: "tool-start", toolCallId: "tool-1", label: "Inspecting shared page" });
  delta?.("Ready");
  activity?.({ type: "tool-complete", toolCallId: "tool-1", success: true });
  assert.deepEqual(harness.streamEvents.map((event) => event.type), [
    "start", "intent", "tool-start", "delta", "tool-complete",
  ]);
  const requestId = harness.streamEvents[0]!.requestId;
  assert.ok(harness.streamEvents.every((event) =>
    event.requestId === requestId && event.agent === "Demo" &&
    event.binding.kind === "demo-welcome" &&
    event.binding.contextId === contextId));

  await harness.invoke(welcomeChatChannels.cancel, contextId, requestId);
  activity?.({ type: "tool-start", toolCallId: "late", label: "Late tool" });
  delta?.(" late");
  resolveResponse({ message: "Ready", a2uiMessages: projectSetupMessages() });
  await assert.rejects(pending, /stopped/u);
  assert.deepEqual(harness.streamEvents.map((event) => event.type), [
    "start", "intent", "tool-start", "delta", "tool-complete", "cancelled",
  ]);
});

test("Welcome rejects invalid forms and keeps partial project values without creating", async () => {
  const invalidHarness = createHarness();
  const invalidContext = await loadContext(invalidHarness);
  const invalid = JSON.parse(projectSetupMessages()[0]!) as {
    createSurface: { components: Array<Record<string, unknown>> };
  };
  invalid.createSurface.components[1]!.placeholder = "Invented property";
  invalidHarness.setResponse({
    message: "Ready.",
    a2uiMessages: [JSON.stringify(invalid)]
  });
  await assert.rejects(requestProposal(invalidHarness, invalidContext), /Welcome A2UI/);
  assert.equal(invalidHarness.createCount(), 0);
  assert.equal(invalidHarness.storedState.projectName, "");
  assert.equal(invalidHarness.storedState.projectDescription, "");

  const partialHarness = createHarness({
    generateProject: async () => ({
      message: "Ready.",
      a2uiMessages: projectSetupMessages("", "")
    })
  });
  const partialContext = await loadContext(partialHarness);
  const partial = await requestProposal(partialHarness, partialContext);
  assert.equal(partial.surface?.dataModel.project.name, "");
  assert.equal(partial.surface?.dataModel.project.description, "");
  assert.equal(partialHarness.storedState.projectName, "");
  assert.equal(partialHarness.storedState.projectDescription, "");
  await assert.rejects(
    beginCreation(partialHarness, partialContext, partial, "", ""),
    /project name/
  );
  assert.equal(partialHarness.createCount(), 0);
  assert.equal(partialHarness.calls.length, 1);
});

test("a restored Welcome form stays inert until Continue revalidates and rebinds it", async () => {
  const harness = createHarness();
  const contextId = await loadContext(harness);
  const generated = JSON.parse(projectSetupMessages("Model suggestion", "Model description")[0]!) as {
    createSurface: { components: unknown[] };
  };
  await harness.invoke(welcomeChatChannels.save, contextId, {
    ...defaultWelcomeChatState(),
    projectName: "Saved edit",
    projectDescription: "",
    a2uiForm: { components: generated.createSurface.components }
  });

  const loaded = await harness.invoke(welcomeChatChannels.load) as {
    state: WelcomeChatState;
    contextId: string;
  };
  assert.equal(loaded.state.projectName, "Saved edit");
  assert.equal(loaded.state.projectDescription, "");
  assert.equal(harness.createCount(), 0);
  await assert.rejects(
    harness.invoke(welcomeChatChannels.send, loaded.contextId, "Continue this setup.", "model-live"),
    /Continue, create, or discard the saved project setup/
  );
  await assert.rejects(
    harness.invoke(welcomeChatChannels.createProject, loaded.contextId, randomUUID(), randomUUID(),
      randomUUID(), "Saved edit", ""),
    /current project proposal/
  );

  const continued = await harness.invoke(welcomeChatChannels.continueProposal, loaded.contextId) as {
    surface?: { dataModel: { project: { name: string; description: string } } };
  };
  assert.deepEqual(continued.surface?.dataModel.project, {
    name: "Saved edit",
    description: ""
  });
  assert.equal(harness.calls.length, 0, "Continue must not call the model.");
  assert.equal(harness.createCount(), 0, "Continue must not create a project.");
});

test("saved setup resumes explicitly and retry keeps its captured attempt separate from later edits", async () => {
  let resolveCreate!: (result: CreateProjectResult | null) => void;
  const createGate = new Promise<CreateProjectResult | null>((resolve) => { resolveCreate = resolve; });
  let createdProject: DemoProject | undefined;
  const harness = createHarness({
    createProject: async (_event, project) => {
      createdProject = structuredClone(project);
      return createGate;
    }
  });
  const contextId = await loadContext(harness);
  harness.storedState.messages.push({
    id: "saved-proposal",
    role: "assistant",
    text: "Saved setup details.",
    createdAt: new Date().toISOString(),
    outcome: "sent"
  });
  harness.storedState.projectName = "Saved project";
  harness.storedState.projectDescription = "Saved project description.";
  harness.storedState.proposalMessageId = "saved-proposal";

  const restored = await harness.invoke(welcomeChatChannels.load) as {
    state: typeof harness.storedState;
    contextId: string;
  };
  assert.equal(restored.state.projectName, "Saved project");
  assert.equal(harness.createCount(), 0, "Loading saved setup must not create a project.");
  const continued = await harness.invoke(welcomeChatChannels.continueProposal, restored.contextId) as {
    creationIntentId: string;
    messageId: string;
  };
  assert.equal(continued.messageId, "saved-proposal");
  assert.equal(harness.createCount(), 0, "Continue restores review authority, not project creation.");

  const savedAttempt = {
    creationId: randomUUID(),
    projectId: randomUUID(),
    projectName: "Saved project",
    projectDescription: "Saved project description.",
    recoveryDirectory: "C:\\projects\\saved-project-attempt"
  };
  harness.storedState.creationAttempt = savedAttempt;
  harness.storedState.projectName = "Later edit";
  harness.storedState.projectDescription = "New details for a later setup.";
  await assert.rejects(
    harness.invoke(welcomeChatChannels.send, restored.contextId, "Continue this setup.", "model-live"),
    /Retry or resolve the saved project creation/
  );
  await harness.invoke(welcomeChatChannels.save, restored.contextId, {
    ...harness.storedState,
    creationAttempt: {
      ...savedAttempt,
      recoveryDirectory: undefined
    }
  });
  assert.equal(
    harness.storedState.creationAttempt?.recoveryDirectory,
    savedAttempt.recoveryDirectory,
    "A stale renderer save must not erase the saved retry target."
  );

  const firstRetry = harness.invoke(welcomeChatChannels.retryCreation, restored.contextId, savedAttempt.creationId);
  const duplicateRetry = harness.invoke(welcomeChatChannels.retryCreation, restored.contextId, savedAttempt.creationId);
  await waitFor(() => harness.createCount() > 0);
  assert.equal(harness.createCount(), 1, "Concurrent retry gestures must join the saved operation.");
  assert.equal(harness.attempts[0]?.creationId, savedAttempt.creationId);
  assert.equal(harness.attempts[0]?.recoveryDirectory, savedAttempt.recoveryDirectory);
  assert.equal(createdProject?.id, savedAttempt.projectId);
  assert.equal(createdProject?.name, savedAttempt.projectName);
  assert.equal(createdProject?.description, savedAttempt.projectDescription);
  resolveCreate(createdResult);
  assert.deepEqual(await firstRetry, createdResult);
  assert.deepEqual(await duplicateRetry, createdResult);
  assert.equal(harness.createCount(), 1);
  assert.equal(harness.storedState.creationAttempt, undefined);
  assert.equal(harness.storedState.projectName, "Later edit");
  assert.equal(harness.storedState.projectDescription, "New details for a later setup.");
});

test("continued setup reuses and retires its review intent before Send", async () => {
  const harness = createHarness();
  const contextId = await loadContext(harness);
  harness.storedState.draft = "Keep this draft.";
  harness.storedState.projectName = "Saved project";
  harness.storedState.projectDescription = "Saved description.";
  harness.storedState.proposalMessageId = "saved-proposal";

  const first = await harness.invoke(welcomeChatChannels.continueProposal, contextId) as {
    creationIntentId: string;
    messageId: string;
  };
  const repeated = await harness.invoke(welcomeChatChannels.continueProposal, contextId) as {
    creationIntentId: string;
    messageId: string;
  };
  assert.equal(repeated.creationIntentId, first.creationIntentId);

  await harness.invoke(welcomeChatChannels.retireProposal, contextId, first.creationIntentId);
  await harness.invoke(welcomeChatChannels.retireProposal, contextId, first.creationIntentId);
  assert.equal(harness.storedState.projectName, "Saved project");
  assert.equal(harness.storedState.projectDescription, "Saved description.");
  assert.equal(harness.storedState.draft, "Keep this draft.");

  await assert.rejects(
    harness.invoke(welcomeChatChannels.send, contextId, "Continue the saved setup.", "model-live"),
    /Continue, create, or discard the saved project setup/
  );
  const resumed = await harness.invoke(welcomeChatChannels.continueProposal, contextId) as {
    creationIntentId: string;
  };
  await harness.invoke(welcomeChatChannels.discardProposal, contextId, resumed.creationIntentId);
  await harness.invoke(welcomeChatChannels.save, contextId, {
    ...harness.storedState,
    projectName: "",
    projectDescription: "",
    proposalMessageId: undefined
  });
  const sent = await harness.invoke(welcomeChatChannels.send, contextId, "Continue the saved setup.", "model-live") as WelcomeChatSendResult;
  assert.equal(sent.response.message, "I have enough detail to set up the project.");
  assert.deepEqual(harness.calls, [{
    message: "Continue the saved setup.",
    modelId: "model-live"
  }]);
});

test("target persistence and renderer saves preserve the selected folder and later edits", async () => {
  const directory = await makeTestDirectory();
  let releaseRename!: () => void;
  let targetRenameStarted!: () => void;
  let completeCreation!: (result: CreateProjectResult | null) => void;
  const renameGate = new Promise<void>((resolve) => { releaseRename = resolve; });
  const targetStarted = new Promise<void>((resolve) => { targetRenameStarted = resolve; });
  const creationGate = new Promise<CreateProjectResult | null>((resolve) => { completeCreation = resolve; });
  let pauseRename = false;
  let renameReached = false;
  try {
    const userDataDirectory = path.join(directory.path, "user-data");
    await mkdir(userDataDirectory);
    const store = new WelcomeChatStore(userDataDirectory, async (source, destination) => {
      if (pauseRename) {
        pauseRename = false;
        renameReached = true;
        targetRenameStarted();
        await renameGate;
      }
      await rename(source, destination);
    });
    await store.save({
      ...defaultWelcomeChatState(),
      draft: "Original draft.",
      projectName: "Saved project",
      projectDescription: "Saved description.",
      proposalMessageId: "saved-proposal",
      messages: [{
        id: "saved-proposal",
        role: "assistant",
        text: "Saved setup.",
        createdAt: new Date().toISOString(),
        outcome: "sent"
      }]
    });
    const recoveryDirectory = path.join(directory.path, "saved-project-attempt");
    const harness = createHarness({
      store,
      createProject: async (_event, _project, attempt) => {
        await attempt.onTargetChosen?.(recoveryDirectory);
        return creationGate;
      }
    });
    const contextId = await loadContext(harness);
    const proposal = await harness.invoke(welcomeChatChannels.continueProposal, contextId) as {
      creationIntentId: string;
    };
    const creationId = randomUUID();
    const projectId = randomUUID();
    await harness.invoke(
      welcomeChatChannels.beginCreation,
      contextId,
      proposal.creationIntentId,
      creationId,
      projectId,
      "Saved project",
      "Saved description."
    );

    pauseRename = true;
    const creation = harness.invoke(
      welcomeChatChannels.createProject,
      contextId,
      proposal.creationIntentId,
      creationId,
      "Saved project",
      "Saved description."
    );
    await Promise.race([
      targetStarted,
      new Promise<never>((_resolve, reject) =>
        setTimeout(() => reject(new Error("The target save did not reach its rename.")), 2_000)
      )
    ]);

    const staleRendererState = (await store.load()).state;
    assert.equal(staleRendererState.creationAttempt?.recoveryDirectory, undefined);
    const rendererSave = harness.invoke(welcomeChatChannels.save, contextId, {
      ...staleRendererState,
      draft: "Later draft.",
      projectName: "Later edit",
      projectDescription: "Later description."
    });
    releaseRename();
    await rendererSave;

    const saved = (await store.load()).state;
    assert.equal(saved.creationAttempt?.recoveryDirectory, recoveryDirectory);
    assert.equal(saved.projectName, "Later edit");
    assert.equal(saved.projectDescription, "Later description.");
    assert.equal(saved.draft, "Later draft.");

    completeCreation(null);
    await creation;
  } finally {
    releaseRename();
    completeCreation(null);
    if (renameReached) await new Promise((resolve) => setImmediate(resolve));
    await directory.cleanup();
  }
});

test("Welcome creation joins duplicate gestures and retries an uncertain attempt at the same target", async () => {
  let resolveCreate!: (result: CreateProjectResult | null) => void;
  const createGate = new Promise<CreateProjectResult | null>((resolve) => { resolveCreate = resolve; });
  const duplicateHarness = createHarness({ createProject: async () => createGate });
  const contextId = await loadContext(duplicateHarness);
  const proposal = await requestProposal(duplicateHarness, contextId);
  const savedAttempt = await beginCreation(duplicateHarness, contextId, proposal, "Feature demo", "Show the feature.");
  const first = duplicateHarness.invoke(
    welcomeChatChannels.createProject,
    contextId,
    proposal.creationIntentId,
    savedAttempt.creationId,
    "Feature demo",
    "Show the feature."
  );
  const duplicate = duplicateHarness.invoke(
    welcomeChatChannels.createProject,
    contextId,
    proposal.creationIntentId,
    savedAttempt.creationId,
    "Feature demo",
    "Show the feature."
  );
  await waitFor(() => duplicateHarness.createCount() > 0);
  assert.equal(duplicateHarness.createCount(), 1, "Duplicate gestures must join one creation.");
  assert.equal(duplicateHarness.attempts.length, 1);
  resolveCreate(createdResult);
  assert.deepEqual(await first, createdResult);
  assert.deepEqual(await duplicate, createdResult);
  assert.equal(duplicateHarness.createCount(), 1);
  assert.equal(duplicateHarness.calls.length, 1, "Creation must not request another model turn.");

  const attempts: ProjectCreationAttempt[] = [];
  let failOnce = true;
  const recoveryHarness = createHarness({
    createProject: async (_event, _project, attempt) => {
      attempts.push(attempt);
      if (failOnce) {
        failOnce = false;
        throw new ProjectCreationOutcomeError("C:\\projects\\feature-demo-attempt", new Error("uncertain"));
      }
      return createdResult;
    }
  });
  const recoveryContext = await loadContext(recoveryHarness);
  const recoveryProposal = await requestProposal(recoveryHarness, recoveryContext);
  const recoveryAttempt = await beginCreation(
    recoveryHarness,
    recoveryContext,
    recoveryProposal,
    "Feature demo",
    "Show the feature."
  );
  await assert.rejects(
    recoveryHarness.invoke(
      welcomeChatChannels.createProject,
      recoveryContext,
      recoveryProposal.creationIntentId,
      recoveryAttempt.creationId,
      "Feature demo",
      "Show the feature."
    ),
    /Project creation needs recovery/
  );
  await assert.rejects(
    recoveryHarness.invoke(
      welcomeChatChannels.createProject,
      recoveryContext,
      recoveryProposal.creationIntentId,
      recoveryAttempt.creationId,
      "Different name",
      "Show the feature."
    ),
    /saved project creation attempt does not match/
  );
  assert.deepEqual(await recoveryHarness.invoke(
    welcomeChatChannels.retryCreation,
    recoveryContext,
    recoveryAttempt.creationId
  ), createdResult);
  assert.equal(attempts[1]?.creationId, attempts[0]?.creationId);
  assert.equal(attempts[0]?.recoveryDirectory, undefined);
  assert.equal(attempts[1]?.recoveryDirectory, "C:\\projects\\feature-demo-attempt");
  assert.equal(recoveryHarness.calls.length, 1);
});

test("Welcome cancellation allows a new attempt, and stale contexts cannot accept a response", async () => {
  const cancellationHarness = createHarness({
    createProject: async () => null
  });
  const contextId = await loadContext(cancellationHarness);
  const proposal = await requestProposal(cancellationHarness, contextId);
  const firstAttempt = await beginCreation(cancellationHarness, contextId, proposal, "Feature demo", "Show the feature.");
  assert.equal(await cancellationHarness.invoke(
    welcomeChatChannels.createProject,
    contextId,
    proposal.creationIntentId,
    firstAttempt.creationId,
    "Feature demo",
    "Show the feature."
  ), null);
  assert.equal(cancellationHarness.attempts.length, 1);
  const secondAttempt = await beginCreation(cancellationHarness, contextId, proposal, "Feature demo", "Show the feature.");
  assert.equal(await cancellationHarness.invoke(
    welcomeChatChannels.createProject,
    contextId,
    proposal.creationIntentId,
    secondAttempt.creationId,
    "Feature demo",
    "Show the feature."
  ), null);
  assert.equal(cancellationHarness.attempts.length, 2);
  assert.notEqual(
    cancellationHarness.attempts[0]?.creationId,
    cancellationHarness.attempts[1]?.creationId,
    "A cancelled folder choice must use a new attempt identity."
  );

  let resolveResponse!: (response: WelcomeProjectSetupResponse) => void;
  const responseGate = new Promise<WelcomeProjectSetupResponse>((resolve) => { resolveResponse = resolve; });
  const staleHarness = createHarness({ generateProject: async () => responseGate });
  const staleContextId = await loadContext(staleHarness);
  const staleRequest = requestProposal(staleHarness, staleContextId);
  while (staleHarness.calls.length === 0) await new Promise((resolve) => setImmediate(resolve));
  staleHarness.setProjectOpen(true);
  staleHarness.notifyProjectChange();
  resolveResponse({
    message: "Ready.",
    a2uiMessages: projectSetupMessages()
  });
  await assert.rejects(staleRequest, /no longer available in this project context/);
  assert.equal(staleHarness.calls.length, 1);
  assert.equal(staleHarness.abortCount(), 1);
  await assert.rejects(
    requestProposal(staleHarness, staleContextId),
    /no longer available in this project context/
  );
  assert.equal(staleHarness.calls.length, 1);
});

test("Welcome Stop cancels only the active request", async () => {
  let rejectResponse!: (error: Error) => void;
  const responseGate = new Promise<WelcomeProjectSetupResponse>((_resolve, reject) => {
    rejectResponse = reject;
  });
  const harness = createHarness({
    generateProject: async () => responseGate,
    onAbort: () => rejectResponse(new Error("The Copilot request was stopped."))
  });
  const contextId = await loadContext(harness);
  const pendingRequest = requestProposal(harness, contextId);
  await waitFor(() => harness.startedEvents.length > 0);
  const started = harness.startedEvents[0]?.value as { requestId: string };
  assert.ok(started?.requestId);

  await harness.invoke(welcomeChatChannels.cancel, contextId, "different-request");
  assert.equal(harness.abortCount(), 0);
  await harness.invoke(welcomeChatChannels.cancel, contextId, started.requestId);
  assert.equal(harness.abortCount(), 1);
  await assert.rejects(pendingRequest, /request was stopped/);
});

test("Welcome Stop fences a successful response during abort cleanup and permits a fresh Send", async () => {
  let resolveFirstResponse!: (response: WelcomeProjectSetupResponse) => void;
  const firstResponse = new Promise<WelcomeProjectSetupResponse>((resolve) => {
    resolveFirstResponse = resolve;
  });
  let releaseAbort!: () => void;
  const abortGate = new Promise<void>((resolve) => { releaseAbort = resolve; });
  let generation = 0;
  const harness = createHarness({
    generateProject: async () => {
      generation += 1;
      return generation === 1
        ? firstResponse
        : { message: "The fresh request succeeded.", a2uiMessages: [] };
    },
    onAbort: () => abortGate
  });
  const contextId = await loadContext(harness);
  const pendingRequest = requestProposal(harness, contextId);
  await waitFor(() => harness.startedEvents.length > 0);
  const started = harness.startedEvents[0]?.value as { requestId: string };
  assert.ok(started?.requestId);

  const cancellation = harness.invoke(welcomeChatChannels.cancel, contextId, started.requestId);
  resolveFirstResponse({
    message: "The stopped request must not be accepted.",
    a2uiMessages: projectSetupMessages()
  });
  const outcome = await pendingRequest.then(
    (value) => ({ accepted: true as const, value }),
    (error: unknown) => ({ accepted: false as const, error })
  );
  releaseAbort();
  await cancellation;

  if (outcome.accepted) {
    assert.fail("Stop must reject a response that completes during abort cleanup.");
  }
  assert.match(String(outcome.error), /stopped/);
  assert.equal(harness.createCount(), 0, "A stopped response must not create a project intent.");

  const freshResult = await requestProposal(harness, contextId);
  assert.equal(freshResult.response.message, "The fresh request succeeded.");
  assert.equal(freshResult.creationIntentId, undefined);
  assert.equal(harness.calls.length, 2, "A fresh Send must reach Copilot after Stop completes.");
});

test("Welcome IPC rejects untrusted, malformed, and stale operations without changing saved metadata", async () => {
  const harness = createHarness();
  const contextId = await loadContext(harness);
  await assert.rejects(
    async () => harness.handlers.get(welcomeChatChannels.send)?.(
      harness.untrustedEvent,
      contextId,
      "Create a project.",
      "model-live"
    ),
    /only available to the Demo Creator window/
  );

  const saved = {
    ...defaultWelcomeChatState(),
    draft: "Keep this draft."
  };
  await harness.invoke(welcomeChatChannels.save, contextId, saved);
  await assert.rejects(
    harness.invoke(welcomeChatChannels.save, contextId, { ...saved, unexpected: true }),
    /Unrecognized key/
  );
  harness.setGenerationError(new Error("Fixture model failure."));
  await assert.rejects(requestProposal(harness, contextId), /Fixture model failure/);
  assert.equal(harness.storedState.draft, "Keep this draft.");

  harness.setProjectOpen(true);
  harness.notifyProjectChange();
  await assert.rejects(
    harness.invoke(welcomeChatChannels.save, contextId, saved),
    /no longer available in this project context/
  );
});

test("Welcome follow-up includes the earlier setup conversation and skips incomplete turns", async () => {
  const harness = createHarness();
  harness.setResponse({ message: "Which audience is this for?", a2uiMessages: [] });
  const contextId = await loadContext(harness);
  const now = new Date().toISOString();
  await harness.invoke(welcomeChatChannels.save, contextId, {
    ...defaultWelcomeChatState(),
    messages: [
      { id: "u1", role: "user", text: "Demo the billing export feature.", createdAt: now, outcome: "sent" },
      { id: "a1", role: "assistant", text: "Which audience is this for?", createdAt: now, outcome: "sent" },
      { id: "u2", role: "user", text: "Lost request.", createdAt: now, outcome: "failed" },
      { id: "a2", role: "assistant", text: "Fixture error.", createdAt: now, outcome: "failed" },
      { id: "u3", role: "user", text: "Finance admins.", createdAt: now, outcome: "pending" }
    ]
  });

  const result = await harness.invoke(
    welcomeChatChannels.send,
    contextId,
    "Finance admins.",
    "model-live"
  ) as WelcomeChatSendResult;

  const expectedHistory = [
    { role: "user", text: "Demo the billing export feature." },
    { role: "assistant", text: "Which audience is this for?" }
  ];
  assert.deepEqual(harness.histories.at(-1), expectedHistory);
  assert.deepEqual(JSON.parse(result.details.prompt), {
    history: expectedHistory,
    message: "Finance admins."
  });
});
