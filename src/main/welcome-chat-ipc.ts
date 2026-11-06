import { randomUUID } from "node:crypto";
import type { IpcMain, IpcMainInvokeEvent } from "electron";
import type { DemoProject } from "../shared/model.js";
import type { CreateProjectResult } from "../shared/ipc.js";
import {
  welcomeChatChannels,
  welcomeProjectSetupResponseSchema,
  validateWelcomeChatState,
  type WelcomeChatRequestDetails,
  type WelcomeChatSendResult
} from "../shared/welcome-chat.js";
import { welcomeProjectSetupInstructions, type CopilotService } from "./copilot.js";
import { ProjectCreationOutcomeError } from "./project-lifecycle-store.js";
import type { ProjectStore } from "./project-store.js";
import type { ProjectCreationAttempt } from "./project-lifecycle-ipc.js";
import type { WelcomeChatStore } from "./welcome-chat-store.js";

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
  attempt?: CreationAttemptState;
  invalidated?: boolean;
}

export interface WelcomeChatIpcOptions {
  ipcMain: Pick<IpcMain, "handle">;
  store: WelcomeChatStore;
  copilot: Pick<CopilotService,
    "generateWelcomeProject" | "abortCurrentRequest" | "isModelAvailable" |
    "isReasoningEffortAvailable" | "getModelChoice">;
  projectStore: Pick<ProjectStore, "hasOpenProject" | "onDidChange">;
  isProjectBusy(): boolean;
  requireTrustedWindow(event: IpcMainInvokeEvent): unknown;
  createProject(
    event: IpcMainInvokeEvent,
    project: DemoProject,
    attempt: ProjectCreationAttempt
  ): Promise<CreateProjectResult | null>;
}

export function registerWelcomeChatIpcHandlers(options: WelcomeChatIpcOptions): void {
  let contextId = randomUUID();
  let activeRequest: { requestId: string; contextId: string; cancelled: boolean } | undefined;
  const intents = new Map<string, CreationIntent>();

  const current = (expectedContextId: string): boolean =>
    !options.projectStore.hasOpenProject() && contextId === expectedContextId;
  const requireCurrent = (expectedContextId: unknown): string => {
    if (typeof expectedContextId !== "string" || !current(expectedContextId)) {
      throw new Error("Welcome Chat is no longer available in this project context.");
    }
    return expectedContextId;
  };
  const invalidate = (): void => {
    const retiredContextId = contextId;
    contextId = randomUUID();
    for (const [intentId, intent] of intents) {
      if (intent.contextId === retiredContextId && intent.status !== "creating") {
        intents.delete(intentId);
      } else if (intent.contextId === retiredContextId) {
        intent.invalidated = true;
      }
    }
    if (activeRequest?.contextId === retiredContextId) {
      void options.copilot.abortCurrentRequest().catch((error: unknown) =>
        console.error("Welcome Chat request cleanup failed:", error)
      );
    }
  };
  options.projectStore.onDidChange(invalidate);

  options.ipcMain.handle(welcomeChatChannels.load, (event) => {
    options.requireTrustedWindow(event);
    if (options.projectStore.hasOpenProject()) {
      throw new Error("Welcome Chat is only available when no project is open.");
    }
    const expected = contextId;
    return options.store.load().then(({ state, notice }) => {
      requireCurrent(expected);
      return {
      state,
      notice,
        contextId: expected
      };
    });
  });

  options.ipcMain.handle(welcomeChatChannels.save, async (event, expectedContextId: unknown, value: unknown) => {
    options.requireTrustedWindow(event);
    const expected = requireCurrent(expectedContextId);
    const state = validateWelcomeChatState(value);
    const saved = await options.store.save(state);
    requireCurrent(expected);
    return saved;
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
      try {
        event.sender.send(welcomeChatChannels.requestStarted, {
          contextId: expected,
          requestId
        });
        const response = await options.copilot.generateWelcomeProject(
          message,
          modelId,
          typeof reasoningEffort === "string" ? reasoningEffort : undefined
        );
        if (activeRequest?.requestId !== requestId || activeRequest.cancelled) {
          throw new Error("The Welcome Chat request was stopped.");
        }
        requireCurrent(expected);
        const details: WelcomeChatRequestDetails = {
          requestId,
          modelId,
          prompt: JSON.stringify({ message }),
          instructions: welcomeProjectSetupInstructions,
          responseSchema: welcomeProjectSetupResponseSchema.toJSONSchema() as Record<string, unknown>,
          ...(typeof reasoningEffort === "string" ? { reasoningEffort } : {})
        };
        const result: WelcomeChatSendResult = { requestId, response, details };
        if (response.project) {
          const creationIntentId = randomUUID();
          intents.set(creationIntentId, { contextId: expected, status: "ready" });
          result.creationIntentId = creationIntentId;
        }
        return result;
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
    welcomeChatChannels.discardProposal,
    (event, expectedContextId: unknown, value: unknown) => {
      options.requireTrustedWindow(event);
      const expected = requireCurrent(expectedContextId);
      if (typeof value !== "string") return;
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

      const normalizedName = name.trim();
      const normalizedDescription = description.trim();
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
        id: randomUUID(),
        project: {
          schemaVersion: 1 as const,
          id: randomUUID(),
          name: normalizedName,
          description: normalizedDescription,
          references: [],
          editions: []
        },
        fingerprint: JSON.stringify([normalizedName, normalizedDescription]),
        status: "running" as const
      };
      intent.attempt = projectAttempt;
      intent.status = "creating";
      projectAttempt.status = "running";
      const promise = options.createProject(event, projectAttempt.project, {
        creationId: projectAttempt.id,
        ...(projectAttempt.recoveryDirectory
          ? { recoveryDirectory: projectAttempt.recoveryDirectory }
          : {}),
        isCurrent: () => current(expected) && !intent.invalidated
      });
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
        } else if (projectAttempt.recoveryDirectory) {
          projectAttempt.status = "uncertain";
          intent.status = "uncertain";
        } else {
          delete intent.attempt;
          intent.status = "ready";
        }
        if (!current(expected)) intents.delete(intentId);
        throw error;
      } finally {
        delete projectAttempt.promise;
      }
    }
  );
}
