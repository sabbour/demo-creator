import { randomUUID } from "node:crypto";
import type { IpcMain, IpcMainInvokeEvent } from "electron";
import type { DemoProject } from "../shared/model.js";
import type { CreateProjectResult } from "../shared/ipc.js";
import {
  defaultWelcomeChatState,
  welcomeChatChannels,
  welcomeProjectSetupResponseSchema,
  validateWelcomeChatState,
  welcomeSetupHistory,
  welcomeSetupPrompt,
  type WelcomeChatRequestDetails,
  type WelcomeChatSendResult,
  type WelcomeProjectSetupForm,
  type WelcomeProjectSetupContinuation
} from "../shared/welcome-chat.js";
import {
  assembleAgentTaskRuntime,
  formatAgentDisclosure,
  resolveAgentRuntimeDirectory
} from "./agent-runtime.js";
import type { CopilotService } from "./copilot.js";
import {
  bindWelcomeA2UIForm,
  validateWelcomeA2UIBatch,
  validateWelcomeA2UIForm
} from "./a2ui.js";
import { ProjectCreationOutcomeError } from "./project-lifecycle-store.js";
import type { ProjectStore } from "./project-store.js";
import type { ProjectCreationAttempt } from "./project-lifecycle-ipc.js";
import type { WelcomeChatStore } from "./welcome-chat-store.js";
import { chatStreamEventSchema, type ChatStreamEvent, type ChatStreamPayload } from "../shared/chat-stream.js";
import { copilotErrorMessage } from "../shared/copilot-errors.js";

interface CreationAttemptState {
  id: string;
  project: DemoProject;
  fingerprint: string;
  status: "running" | "uncertain" | "created";
  recoveryDirectory?: string;
  promise?: Promise<CreateProjectResult | null>;
  result?: CreateProjectResult;
}

interface CreationIntent {
  contextId: string;
  status: "ready" | "creating" | "uncertain" | "created";
  resumed?: boolean;
  form?: WelcomeProjectSetupForm;
  attempt?: CreationAttemptState;
  invalidated?: boolean;
}

export interface WelcomeChatIpcOptions {
  ipcMain: Pick<IpcMain, "handle">;
  store: WelcomeChatStore;
  copilot: Pick<CopilotService,
    "generateWelcomeProject" | "abortCurrentRequest" | "isModelAvailable" |
    "isReasoningEffortAvailable" | "getModelChoice"> & Partial<Pick<CopilotService, "getTaskInstructions">>;
  projectStore: Pick<ProjectStore, "hasOpenProject" | "onDidChange">;
  isProjectBusy(): boolean;
  requireTrustedWindow(event: IpcMainInvokeEvent): unknown;
  createProject(
    event: IpcMainInvokeEvent,
    project: DemoProject,
    attempt: ProjectCreationAttempt
  ): Promise<CreateProjectResult | null>;
  onStream?(event: ChatStreamEvent): void;
}

export function registerWelcomeChatIpcHandlers(options: WelcomeChatIpcOptions): void {
  let contextId = randomUUID();
  let destination: "home" | "project" = options.projectStore.hasOpenProject() ? "project" : "home";
  let activeRequest: { requestId: string; contextId: string; cancelled: boolean } | undefined;
  const intents = new Map<string, CreationIntent>();
  const creationPromises = new Map<string, Promise<CreateProjectResult | null>>();

  const current = (expectedContextId: string): boolean =>
    destination === "home" && contextId === expectedContextId;
  const requireCurrent = (expectedContextId: unknown): string => {
    if (typeof expectedContextId !== "string" || !current(expectedContextId)) {
      throw new Error("Welcome Chat is no longer available in this project context.");
    }
    return expectedContextId;
  };
  const saveAttemptTarget = async (
    expectedContextId: string,
    creationId: string,
    recoveryDirectory: string
  ): Promise<void> => {
    await options.store.update((state) => {
      requireCurrent(expectedContextId);
      if (state.creationAttempt?.creationId !== creationId) {
        throw new Error("The saved project creation attempt changed.");
      }
      return {
        ...state,
        creationAttempt: { ...state.creationAttempt, recoveryDirectory }
      };
    });
    requireCurrent(expectedContextId);
  };
  const clearSavedAttempt = async (
    savedAttempt: NonNullable<Awaited<ReturnType<WelcomeChatStore["load"]>>["state"]["creationAttempt"]>,
    created: boolean
  ): Promise<void> => {
    await options.store.update((state) => {
      if (state.creationAttempt?.creationId !== savedAttempt.creationId) return state;
      const { creationAttempt: _creationAttempt, ...withoutAttempt } = state;
      if (created &&
          state.projectName.trim() === savedAttempt.projectName &&
          state.projectDescription.trim() === savedAttempt.projectDescription) {
        withoutAttempt.projectName = "";
        withoutAttempt.projectDescription = "";
        delete withoutAttempt.a2uiForm;
        delete withoutAttempt.proposalMessageId;
      }
      return withoutAttempt;
    });
  };
  const runCreation = (
    event: IpcMainInvokeEvent,
    expectedContextId: string,
    savedAttempt: NonNullable<Awaited<ReturnType<WelcomeChatStore["load"]>>["state"]["creationAttempt"]>
  ): Promise<CreateProjectResult | null> => {
    const currentCreation = creationPromises.get(savedAttempt.creationId);
    if (currentCreation) return currentCreation;
    const project: DemoProject = {
      schemaVersion: 1,
      id: savedAttempt.projectId,
      name: savedAttempt.projectName,
      description: savedAttempt.projectDescription,
      references: [],
      editions: []
    };
    const promise = options.createProject(event, project, {
      creationId: savedAttempt.creationId,
      ...(savedAttempt.recoveryDirectory
        ? { recoveryDirectory: savedAttempt.recoveryDirectory }
        : {}),
      onTargetChosen: (recoveryDirectory) =>
        saveAttemptTarget(expectedContextId, savedAttempt.creationId, recoveryDirectory),
      isCurrent: () => current(expectedContextId)
    }).then(async (result) => {
      await clearSavedAttempt(savedAttempt, result !== null);
      return result;
    }).catch(async (error: unknown) => {
      if (error instanceof ProjectCreationOutcomeError) {
        await saveAttemptTarget(expectedContextId, savedAttempt.creationId, error.recoveryDirectory);
      }
      throw error;
    }).finally(() => {
      creationPromises.delete(savedAttempt.creationId);
    });
    creationPromises.set(savedAttempt.creationId, promise);
    return promise;
  };
  const invalidate = (nextDestination = destination): Promise<void> => {
    const retiredContextId = contextId;
    contextId = randomUUID();
    destination = nextDestination;
    for (const [intentId, intent] of intents) {
      if (intent.contextId === retiredContextId && intent.status !== "creating") {
        intents.delete(intentId);
      } else if (intent.contextId === retiredContextId) {
        intent.invalidated = true;
      }
    }
    if (activeRequest?.contextId === retiredContextId) {
      return options.copilot.abortCurrentRequest().catch((error: unknown) => {
        console.error("Welcome Chat request cleanup failed:", error);
      });
    }
    return Promise.resolve();
  };
  options.projectStore.onDidChange((change) => {
    if (change.kind === "opened" || change.kind === "closed") {
      void invalidate(change.kind === "opened" ? "project" : "home");
    }
  });

  options.ipcMain.handle(welcomeChatChannels.load, (event) => {
    options.requireTrustedWindow(event);
    if (destination !== "home") {
      throw new Error("Select Home before loading Welcome Chat.");
    }
    return invalidate("home").then(async () => {
      const expected = contextId;
      requireCurrent(expected);
      const { state, notice } = await options.store.load();
      requireCurrent(expected);
      return {
        state,
        notice,
        contextId: expected
      };
    });
  });

  options.ipcMain.handle(welcomeChatChannels.enterHome, async (event) => {
    options.requireTrustedWindow(event);
    if (options.isProjectBusy()) {
      throw new Error("Wait for the current operation to finish.");
    }
    await invalidate("home");
  });

  options.ipcMain.handle(welcomeChatChannels.leave, (event) => {
    options.requireTrustedWindow(event);
    return invalidate("project");
  });

  options.ipcMain.handle(welcomeChatChannels.save, async (event, expectedContextId: unknown, value: unknown) => {
    options.requireTrustedWindow(event);
    const expected = requireCurrent(expectedContextId);
    const state = validateWelcomeChatState(value);
    if (state.a2uiForm) validateWelcomeA2UIForm(state.a2uiForm);
    const saved = await options.store.update((currentState) => {
      requireCurrent(expected);
      const { creationAttempt: _creationAttempt, ...rendererState } = state;
      return currentState.creationAttempt
        ? { ...rendererState, creationAttempt: currentState.creationAttempt }
        : rendererState;
    });
    requireCurrent(expected);
    return saved;
  });

  options.ipcMain.handle(welcomeChatChannels.clear, async (event, expectedContextId: unknown) => {
    options.requireTrustedWindow(event);
    const expected = requireCurrent(expectedContextId);
    if (options.isProjectBusy()) throw new Error("Wait for the current operation to finish.");
    const { state } = await options.store.load();
    requireCurrent(expected);
    if (state.creationAttempt) {
      throw new Error("Retry or resolve the saved project creation before clearing Welcome Chat.");
    }
    await options.store.update((currentState) => {
      requireCurrent(expected);
      if (currentState.creationAttempt) {
        throw new Error("Retry or resolve the saved project creation before clearing Welcome Chat.");
      }
      return defaultWelcomeChatState();
    });
    requireCurrent(expected);
    await invalidate();
    if (activeRequest?.contextId === expected) activeRequest = undefined;
    return { contextId };
  });

  options.ipcMain.handle(
    welcomeChatChannels.send,
    async (
      event,
      expectedContextId: unknown,
      message: unknown,
      modelId: unknown,
      reasoningEffort: unknown
    ): Promise<WelcomeChatSendResult> => {
      options.requireTrustedWindow(event);
      const expected = requireCurrent(expectedContextId);
      if (options.isProjectBusy() || activeRequest) {
        throw new Error("Wait for the current operation to finish.");
      }
      const { state: savedState } = await options.store.load();
      requireCurrent(expected);
      if (savedState.creationAttempt) {
        throw new Error("Retry or resolve the saved project creation before sending another message.");
      }
      if (savedState.a2uiForm || savedState.proposalMessageId ||
          savedState.projectName.trim() || savedState.projectDescription.trim()) {
        throw new Error("Continue, create, or discard the saved project setup before sending another message.");
      }
      if ([...intents.values()].some((intent) =>
        intent.contextId === expected && intent.status !== "created")) {
        throw new Error("Review or discard the current project proposal before sending another message.");
      }
      if (typeof message !== "string" || !message.trim() || message.length > 12_000) {
        throw new Error("Enter a message of 1 to 12,000 characters.");
      }
      if (typeof modelId !== "string" || !options.copilot.isModelAvailable(modelId)) {
        throw new Error("Check Copilot and choose an available model before you send.");
      }
      if (reasoningEffort !== undefined &&
          (typeof reasoningEffort !== "string" ||
            !options.copilot.isReasoningEffortAvailable(modelId, reasoningEffort))) {
        throw new Error("Choose a reasoning effort reported for the selected model.");
      }

      const requestId = randomUUID();
      activeRequest = { requestId, contextId: expected, cancelled: false };
      let sequence = 0;
      let terminal = false;
      const stream = (payload: ChatStreamPayload) => {
        if (terminal) return;
        if (activeRequest?.requestId === requestId && activeRequest.cancelled &&
            payload.type !== "complete" && payload.type !== "error" &&
            payload.type !== "cancelled") return;
        if (payload.type === "complete" || payload.type === "error" || payload.type === "cancelled") {
          terminal = true;
        }
        options.onStream?.(chatStreamEventSchema.parse({
          agent: "Demo",
          requestId,
          sequence: ++sequence,
          binding: { kind: "demo-welcome", contextId: expected },
          ...payload,
        }));
      };
      try {
        event.sender.send(welcomeChatChannels.requestStarted, {
          contextId: expected,
          requestId
        });
        stream({ type: "start" });
        const history = welcomeSetupHistory(savedState.messages);
        const generated = await options.copilot.generateWelcomeProject(
          message,
          modelId,
          typeof reasoningEffort === "string" ? reasoningEffort : undefined,
          history,
          (delta) => stream({ type: "delta", delta }),
          (update) => stream(update)
        );
        const response = welcomeProjectSetupResponseSchema.parse(generated);
        if (typeof message === "string" && isProjectCreationRequest(message) &&
            response.a2uiMessages.length === 0) {
          throw new Error("The project setup form is missing. Retry the request.");
        }
        if (activeRequest?.requestId !== requestId || activeRequest.cancelled) {
          throw new Error("The Welcome Chat request was stopped.");
        }
        requireCurrent(expected);
        const instructions = options.copilot.getTaskInstructions?.("demo-welcome-setup") ??
          formatAgentDisclosure(assembleAgentTaskRuntime("demo-welcome-setup", {
            agentRuntimeDirectory: resolveAgentRuntimeDirectory()
          }));
        const details: WelcomeChatRequestDetails = {
          requestId,
          modelId,
          prompt: welcomeSetupPrompt(message, history),
          instructions,
          responseSchema: welcomeProjectSetupResponseSchema.toJSONSchema() as Record<string, unknown>,
          ...(typeof reasoningEffort === "string" ? { reasoningEffort } : {})
        };
        const result: WelcomeChatSendResult = { requestId, response, details };
        const a2ui = validateWelcomeA2UIBatch(response.a2uiMessages, requestId, expected);
        if (response.a2uiMessages.length && (!a2ui.form || !a2ui.surface)) {
          throw new Error("The project setup form is incomplete.");
        }
        if (a2ui.form && a2ui.surface) {
          const creationIntentId = randomUUID();
          intents.set(creationIntentId, {
            contextId: expected,
            status: "ready",
            form: a2ui.form
          });
          result.surface = a2ui.surface;
          result.creationIntentId = creationIntentId;
        }
        stream({ type: "complete", message: response.message });
        return result;
      } catch (error) {
        stream(activeRequest?.cancelled
          ? { type: "cancelled" }
          : { type: "error", message: copilotErrorMessage(error) });
        throw error;
      } finally {
        if (activeRequest?.requestId === requestId) activeRequest = undefined;
      }
    }
  );

  options.ipcMain.handle(
    welcomeChatChannels.cancel,
    async (event, expectedContextId: unknown, requestId: unknown) => {
      options.requireTrustedWindow(event);
      const expected = requireCurrent(expectedContextId);
      if (typeof requestId === "string" &&
          activeRequest?.requestId === requestId &&
          activeRequest.contextId === expected) {
        activeRequest.cancelled = true;
        await options.copilot.abortCurrentRequest();
      }
    }
  );

  options.ipcMain.handle(
    welcomeChatChannels.continueProposal,
    async (event, expectedContextId: unknown): Promise<WelcomeProjectSetupContinuation> => {
      options.requireTrustedWindow(event);
      const expected = requireCurrent(expectedContextId);
      if (options.isProjectBusy()) throw new Error("Wait for the current operation to finish.");
      const { state } = await options.store.load();
      requireCurrent(expected);
      if (!state.a2uiForm && !state.proposalMessageId &&
          !state.projectName.trim() && !state.projectDescription.trim()) {
        throw new Error("Saved project details are not ready to review.");
      }
      const form = state.a2uiForm ? validateWelcomeA2UIForm(state.a2uiForm) : undefined;
      const messageId = state.proposalMessageId ??
        [...state.messages].reverse().find((message) => message.role === "assistant")?.id ?? "";
      const existing = [...intents.entries()].find(([, intent]) =>
        intent.contextId === expected && intent.resumed && intent.status !== "created"
      );
      if (existing) {
        if (existing[1].status === "creating") {
          throw new Error("Wait for the current operation to finish.");
        }
        const surface = existing[1].form
          ? bindWelcomeA2UIForm(
            existing[1].form,
            randomUUID(),
            expected,
            state.projectName,
            state.projectDescription
          )
          : undefined;
        return {
          creationIntentId: existing[0],
          messageId,
          ...(surface ? { surface } : {})
        };
      }
      const intentId = randomUUID();
      intents.set(intentId, {
        contextId: expected,
        status: "ready",
        resumed: true,
        ...(form ? { form } : {})
      });
      const surface = form
        ? bindWelcomeA2UIForm(form, randomUUID(), expected, state.projectName, state.projectDescription)
        : undefined;
      return {
        creationIntentId: intentId,
        messageId,
        ...(surface ? { surface } : {})
      };
    }
  );

  options.ipcMain.handle(
    welcomeChatChannels.retireProposal,
    async (event, expectedContextId: unknown, intentId: unknown): Promise<void> => {
      options.requireTrustedWindow(event);
      const expected = requireCurrent(expectedContextId);
      if (typeof intentId !== "string") {
        throw new Error("Choose a saved project review to leave.");
      }
      const intent = intents.get(intentId);
      if (!intent) return;
      if (intent.contextId !== expected || !intent.resumed ||
          intent.status === "creating" || intent.status === "created") {
        throw new Error("The saved project review is no longer available.");
      }
      intents.delete(intentId);
    }
  );

  options.ipcMain.handle(
    welcomeChatChannels.beginCreation,
    async (
      event,
      expectedContextId: unknown,
      intentId: unknown,
      creationId: unknown,
      projectId: unknown,
      name: unknown,
      description: unknown
    ) => {
      options.requireTrustedWindow(event);
      const expected = requireCurrent(expectedContextId);
      const intent = typeof intentId === "string" ? intents.get(intentId) : undefined;
      if (!intent || intent.contextId !== expected || intent.status !== "ready") {
        throw new Error("Review a current project proposal first.");
      }
      if (typeof creationId !== "string" || typeof projectId !== "string") {
        throw new Error("The project creation attempt is invalid.");
      }
      if (typeof name !== "string" || !name.trim() || name.length > 120) {
        throw new Error("Enter a project name of 1 to 120 characters.");
      }
      if (typeof description !== "string" || !description.trim() || description.length > 12_000) {
        throw new Error("Enter a project description of 1 to 12,000 characters.");
      }
      if (options.isProjectBusy()) throw new Error("Wait for the current operation to finish.");
      const creationAttempt = {
        creationId,
        projectId,
        projectName: name.trim(),
        projectDescription: description.trim()
      };
      const nextState = await options.store.update((state) => {
        requireCurrent(expected);
        if (state.creationAttempt) {
          throw new Error("Retry or resolve the saved project creation before starting another.");
        }
        if (state.projectName.trim() !== name.trim() ||
            state.projectDescription.trim() !== description.trim()) {
          throw new Error("Save the reviewed project details before creation.");
        }
        if (intent.form &&
            (!state.a2uiForm ||
              JSON.stringify(validateWelcomeA2UIForm(state.a2uiForm)) !== JSON.stringify(intent.form))) {
          throw new Error("Continue project setup again before creating this project.");
        }
        return validateWelcomeChatState({ ...state, creationAttempt });
      });
      requireCurrent(expected);
      return nextState.creationAttempt;
    }
  );

  options.ipcMain.handle(
    welcomeChatChannels.discardProposal,
    async (event, expectedContextId: unknown, value: unknown) => {
      options.requireTrustedWindow(event);
      const expected = requireCurrent(expectedContextId);
      if (typeof value !== "string") return;
      const { state } = await options.store.load();
      requireCurrent(expected);
      if (state.creationAttempt) {
        throw new Error("Retry or resolve the saved project creation before discarding these details.");
      }
      const intent = intents.get(value);
      if (!intent || intent.contextId !== expected || intent.status !== "ready") {
        throw new Error("Resolve the current project creation before sending another message.");
      }
      intents.delete(value);
    }
  );

  options.ipcMain.handle(
    welcomeChatChannels.createProject,
    async (
      event,
      expectedContextId: unknown,
      intentId: unknown,
      creationId: unknown,
      name: unknown,
      description: unknown
    ): Promise<CreateProjectResult | null> => {
      options.requireTrustedWindow(event);
      if (typeof intentId !== "string") throw new Error("Review a current project proposal first.");
      const intent = intents.get(intentId);
      if (intent?.status === "created" && intent.attempt?.result) {
        return intent.attempt.result;
      }
      const expected = requireCurrent(expectedContextId);
      if (!intent || intent.contextId !== expected) {
        throw new Error("Review a current project proposal first.");
      }
      if (options.isProjectBusy()) throw new Error("Wait for the current operation to finish.");
      if (typeof name !== "string" || !name.trim() || name.length > 120) {
        throw new Error("Enter a project name of 1 to 120 characters.");
      }
      if (typeof description !== "string" || !description.trim() || description.length > 12_000) {
        throw new Error("Enter a project description of 1 to 12,000 characters.");
      }
      if (typeof creationId !== "string") {
        throw new Error("Save this project creation attempt before you continue.");
      }

      const normalizedName = name.trim();
      const normalizedDescription = description.trim();
      const { state } = await options.store.load();
      requireCurrent(expected);
      const savedAttempt = state.creationAttempt;
      if (!savedAttempt ||
          savedAttempt.creationId !== creationId ||
          savedAttempt.projectName !== normalizedName ||
          savedAttempt.projectDescription !== normalizedDescription) {
        throw new Error("The saved project creation attempt does not match these details.");
      }
      if (intent.form &&
          (!state.a2uiForm ||
            JSON.stringify(validateWelcomeA2UIForm(state.a2uiForm)) !== JSON.stringify(intent.form))) {
        throw new Error("Continue project setup again before creating this project.");
      }
      const attempt = intent.attempt;
      if (attempt?.status === "uncertain" &&
          (attempt.project.name !== normalizedName ||
            attempt.project.description !== normalizedDescription)) {
        throw new Error("Project creation needs recovery. Keep the saved project details unchanged and retry.");
      }
      if (attempt?.promise) {
        return attempt.fingerprint === JSON.stringify([normalizedName, normalizedDescription])
          ? attempt.promise
          : Promise.reject(new Error("A different project creation is already in progress."));
      }
      if (attempt?.status === "created" && attempt.result) return attempt.result;

      const projectAttempt = attempt ?? {
        id: savedAttempt.creationId,
        project: {
          schemaVersion: 1 as const,
          id: savedAttempt.projectId,
          name: normalizedName,
          description: normalizedDescription,
          references: [],
          editions: []
        },
        fingerprint: JSON.stringify([normalizedName, normalizedDescription]),
        status: "running" as const,
        ...(savedAttempt.recoveryDirectory ? { recoveryDirectory: savedAttempt.recoveryDirectory } : {})
      };
      intent.attempt = projectAttempt;
      intent.status = "creating";
      projectAttempt.status = "running";
      const promise = runCreation(event, expected, savedAttempt);
      projectAttempt.promise = promise;
      try {
        const created = await promise;
        if (created === null) {
          delete intent.attempt;
          intent.status = "ready";
          return null;
        }
        projectAttempt.status = "created";
        projectAttempt.result = created;
        intent.status = "created";
        return created;
      } catch (error) {
        if (error instanceof ProjectCreationOutcomeError) {
          projectAttempt.status = "uncertain";
          projectAttempt.recoveryDirectory = error.recoveryDirectory;
          intent.status = "uncertain";
        } else {
          projectAttempt.status = "uncertain";
          intent.status = "uncertain";
        }
        if (!current(expected)) intents.delete(intentId);
        throw error;
      } finally {
        delete projectAttempt.promise;
      }
    }
  );

  options.ipcMain.handle(
    welcomeChatChannels.retryCreation,
    async (
      event,
      expectedContextId: unknown,
      creationId: unknown
    ): Promise<CreateProjectResult | null> => {
      options.requireTrustedWindow(event);
      const expected = requireCurrent(expectedContextId);
      if (options.isProjectBusy()) throw new Error("Wait for the current operation to finish.");
      if (typeof creationId !== "string") throw new Error("Choose a saved project creation attempt to retry.");
      const { state } = await options.store.load();
      requireCurrent(expected);
      if (state.creationAttempt?.creationId !== creationId) {
        throw new Error("This saved project creation attempt is no longer available.");
      }
      return runCreation(event, expected, state.creationAttempt);
    }
  );
}

function isProjectCreationRequest(message: string): boolean {
  return /\b(?:create|make|start|set up)\b[\s\S]{0,80}\bproject\b/i.test(message);
}
