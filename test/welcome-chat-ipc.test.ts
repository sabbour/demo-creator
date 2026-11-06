import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import * as ts from "typescript";
import type { IpcMain, IpcMainInvokeEvent } from "electron";
import type { DemoProject } from "../src/shared/model.js";
import type { CreateProjectResult } from "../src/shared/ipc.js";
import {
  defaultWelcomeChatState,
  welcomeChatChannels,
  welcomeProjectSetupResponseSchema,
  validateWelcomeChatState,
  type WelcomeChatSendResult,
  type WelcomeProjectSetupResponse
} from "../src/shared/welcome-chat.js";
import type { WelcomeChatIpcOptions } from "../src/main/welcome-chat-ipc.js";
import type { ProjectCreationAttempt } from "../src/main/project-lifecycle-ipc.js";
import type { ProjectStore } from "../src/main/project-store.js";
import type { WelcomeChatStore } from "../src/main/welcome-chat-store.js";
import { isTrustedAppWindow } from "../src/main/trusted-app-window.js";

type InvokeHandler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;
type ProjectCreationOutcomeErrorConstructor = new (recoveryDirectory: string, cause: unknown) => Error;

let registerWelcomeChatIpcHandlers: (options: WelcomeChatIpcOptions) => void;
let ProjectCreationOutcomeError: ProjectCreationOutcomeErrorConstructor;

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

function findVariableStatementSource(source: string, name: string): string {
  const file = ts.createSourceFile("source.ts", source, ts.ScriptTarget.Latest, true);
  const statement = file.statements.find((candidate) =>
    ts.isVariableStatement(candidate) && candidate.declarationList.declarations.some((declaration) =>
      ts.isIdentifier(declaration.name) && declaration.name.text === name
    )
  );
  assert.ok(statement && ts.isVariableStatement(statement), `Expected variable ${name}.`);
  return statement.getText(file).replace(/^export\s+/u, "");
}

test.before(async () => {
  const sourceRoot = path.join(process.cwd(), "src", "main");
  const [ipcSource, lifecycleSource, copilotSource] = await Promise.all([
    readFile(path.join(sourceRoot, "welcome-chat-ipc.ts"), "utf8"),
    readFile(path.join(sourceRoot, "project-lifecycle-store.ts"), "utf8"),
    readFile(path.join(sourceRoot, "copilot.ts"), "utf8")
  ]);
  const code = [
    findClassSource(lifecycleSource, "ProjectCreationOutcomeError"),
    findVariableStatementSource(copilotSource, "welcomeProjectSetupInstructions"),
    findFunctionSource(ipcSource, "registerWelcomeChatIpcHandlers"),
    "globalThis.__welcomeFixture = { ProjectCreationOutcomeError, registerWelcomeChatIpcHandlers };"
  ].join("\n");
  const javascript = ts.transpileModule(code, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  const context: Record<string, unknown> = {
    randomUUID,
    welcomeChatChannels,
    welcomeProjectSetupResponseSchema,
    validateWelcomeChatState,
    isTrustedAppWindow,
    console
  };
  runInNewContext(javascript, context);
  const fixture = context.__welcomeFixture as {
    ProjectCreationOutcomeError: ProjectCreationOutcomeErrorConstructor;
    registerWelcomeChatIpcHandlers: (options: WelcomeChatIpcOptions) => void;
  };
  ProjectCreationOutcomeError = fixture.ProjectCreationOutcomeError;
  registerWelcomeChatIpcHandlers = fixture.registerWelcomeChatIpcHandlers;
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
    reasoningEffort?: string
  ) => Promise<WelcomeProjectSetupResponse>;
  onAbort?: () => void | Promise<void>;
  createProject?: (
    event: IpcMainInvokeEvent,
    project: DemoProject,
    attempt: ProjectCreationAttempt
  ) => Promise<CreateProjectResult | null>;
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
  const store = {
    load: async () => ({ state: structuredClone(storedState), notice: "" }),
    save: async (state: typeof storedState) => {
      Object.assign(storedState, structuredClone(state));
      return structuredClone(storedState);
    }
  } as unknown as WelcomeChatStore;
  let projectOpen = false;
  const changeListeners: Array<() => void> = [];
  const projectStore = {
    hasOpenProject: () => projectOpen,
    onDidChange: (listener: () => void) => {
      changeListeners.push(listener);
      return () => {};
    }
  } as unknown as ProjectStore;
  const calls: Array<{ message: string; modelId: string; reasoningEffort?: string }> = [];
  let response: WelcomeProjectSetupResponse = {
    message: "I have enough detail to set up the project.",
    project: { name: "Feature demo", description: "Show the feature." }
  };
  let generationError: Error | undefined;
  let abortCount = 0;
  const copilot = {
    generateWelcomeProject: async (message: string, modelId: string, reasoningEffort?: string) => {
      calls.push({ message, modelId, ...(reasoningEffort ? { reasoningEffort } : {}) });
      if (generationError) throw generationError;
      return options.generateProject
        ? options.generateProject(message, modelId, reasoningEffort)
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
    invoke,
    setGenerationError: (error?: Error) => { generationError = error; },
    setProjectOpen: (value: boolean) => { projectOpen = value; },
    setResponse: (value: WelcomeProjectSetupResponse) => { response = value; },
    storedState,
    startedEvents,
    trustedEvent,
    untrustedEvent,
    notifyProjectChange: () => changeListeners.forEach((listener) => listener())
  };
}

async function loadContext(harness: ReturnType<typeof createHarness>): Promise<string> {
  const loaded = await harness.invoke(welcomeChatChannels.load) as { contextId: string };
  return loaded.contextId;
}

async function requestProposal(
  harness: ReturnType<typeof createHarness>,
  contextId: string
): Promise<WelcomeChatSendResult> {
  return await harness.invoke(
    welcomeChatChannels.send,
    contextId,
    "Create a feature demo.",
    "model-live"
  ) as WelcomeChatSendResult;
}

test("Welcome setup sends one message and requires an explicit, validated creation gesture", async () => {
  const harness = createHarness();
  const contextId = await loadContext(harness);
  const proposal = await requestProposal(harness, contextId);

  assert.deepEqual(harness.calls, [{ message: "Create a feature demo.", modelId: "model-live" }]);
  assert.equal(harness.startedEvents.length, 1);
  assert.equal(harness.startedEvents[0]?.channel, welcomeChatChannels.requestStarted);
  assert.ok(proposal.creationIntentId);
  assert.equal(harness.createCount(), 0, "A model response must not create a project.");

  await assert.rejects(
    harness.invoke(welcomeChatChannels.createProject, contextId, proposal.creationIntentId, " ", "Description"),
    /project name/
  );
  await assert.rejects(
    harness.invoke(welcomeChatChannels.createProject, contextId, proposal.creationIntentId, "Name", " "),
    /project description/
  );
  assert.equal(harness.createCount(), 0);

  const result = await harness.invoke(
    welcomeChatChannels.createProject,
    contextId,
    proposal.creationIntentId,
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
    "Author name",
    "Author description"
  );
  assert.deepEqual(duplicate, createdResult);
  assert.equal(harness.createCount(), 1);
});

test("Welcome creation joins duplicate gestures and retries an uncertain attempt at the same target", async () => {
  let resolveCreate!: (result: CreateProjectResult | null) => void;
  const createGate = new Promise<CreateProjectResult | null>((resolve) => { resolveCreate = resolve; });
  const duplicateHarness = createHarness({ createProject: async () => createGate });
  const contextId = await loadContext(duplicateHarness);
  const proposal = await requestProposal(duplicateHarness, contextId);
  const first = duplicateHarness.invoke(
    welcomeChatChannels.createProject,
    contextId,
    proposal.creationIntentId,
    "Feature demo",
    "Show the feature."
  );
  const duplicate = duplicateHarness.invoke(
    welcomeChatChannels.createProject,
    contextId,
    proposal.creationIntentId,
    "Feature demo",
    "Show the feature."
  );
  await Promise.resolve();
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
  await assert.rejects(
    recoveryHarness.invoke(
      welcomeChatChannels.createProject,
      recoveryContext,
      recoveryProposal.creationIntentId,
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
      "Different name",
      "Show the feature."
    ),
    /Keep the saved project details unchanged/
  );
  assert.deepEqual(await recoveryHarness.invoke(
    welcomeChatChannels.createProject,
    recoveryContext,
    recoveryProposal.creationIntentId,
    "Feature demo",
    "Show the feature."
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
  assert.equal(await cancellationHarness.invoke(
    welcomeChatChannels.createProject,
    contextId,
    proposal.creationIntentId,
    "Feature demo",
    "Show the feature."
  ), null);
  assert.equal(cancellationHarness.attempts.length, 1);
  assert.equal(await cancellationHarness.invoke(
    welcomeChatChannels.createProject,
    contextId,
    proposal.creationIntentId,
    "Feature demo",
    "Show the feature."
  ), null);
  assert.equal(cancellationHarness.attempts.length, 2);
  assert.notEqual(
    cancellationHarness.attempts[0]?.creationId,
    cancellationHarness.attempts[1]?.creationId,
    "A cancelled folder choice must not reuse a target that was never selected."
  );

  let resolveResponse!: (response: WelcomeProjectSetupResponse) => void;
  const responseGate = new Promise<WelcomeProjectSetupResponse>((resolve) => { resolveResponse = resolve; });
  const staleHarness = createHarness({ generateProject: async () => responseGate });
  const staleContextId = await loadContext(staleHarness);
  const staleRequest = requestProposal(staleHarness, staleContextId);
  await Promise.resolve();
  staleHarness.setProjectOpen(true);
  staleHarness.notifyProjectChange();
  resolveResponse({
    message: "Ready.",
    project: { name: "Feature demo", description: "Show the feature." }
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
        : { message: "The fresh request succeeded.", project: null };
    },
    onAbort: () => abortGate
  });
  const contextId = await loadContext(harness);
  const pendingRequest = requestProposal(harness, contextId);
  const started = harness.startedEvents[0]?.value as { requestId: string };
  assert.ok(started?.requestId);

  const cancellation = harness.invoke(welcomeChatChannels.cancel, contextId, started.requestId);
  resolveFirstResponse({
    message: "The stopped request must not be accepted.",
    project: { name: "Feature demo", description: "Show the feature." }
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
