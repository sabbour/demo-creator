import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { IpcMain, IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import {
  directorCreationConfirmRequestSchema,
  directorCreationEditRequestSchema,
  directorCreationIpcChannels,
  directorCreationNeedsDetailsSchema,
  directorCreationPrepareRequestSchema,
  directorCreationSendRequestSchema,
  directorCreationStopRequestSchema,
  directorCreationStateSchema,
  directorPackProposalSchema,
  directorProjectProposalSchema,
  directorCreationCurrentValues,
  directorPackReferenceSchema,
  MAX_DIRECTOR_CREATION_MESSAGES,
  type DirectorCreationKind,
  type DirectorCreationMode,
  type DirectorCreationNeedsDetails,
  type DirectorCreationPrepareResult,
  type DirectorCreationProposal,
  type DirectorCreationSetupData,
  type DirectorCreationState,
  type DirectorCreationRoute,
  type DirectorCreationRouteResult,
  type DirectorPackReference,
} from "../shared/director-creation.js";
import type { CreateProjectResult } from "../shared/ipc.js";
import type { DemoProject } from "../shared/model.js";
import { directorSetupData, validateDirectorProposal } from "./director-creation-setup.js";
import { sanitizeCopilotUpstreamMessage } from "./copilot-diagnostics.js";

function plainDirectorProposalError(error: unknown): unknown {
  if (!(error instanceof z.ZodError)) return error;
  const issue = error.issues[0];
  const field = [...(issue?.path ?? [])].reverse().find((part): part is string => typeof part === "string");
  const messages: Record<string, string> = {
    references: "Enter valid http or https URLs in Reference URLs, one per line.",
    packKind: 'Enter "icons" or "components" for Pack type.',
    productName: "Enter a collection name.",
    name: "Enter a Project name.",
  };
  return new Error((field && messages[field]) || issue?.message || "Check the proposal details and try again.");
}

interface PendingCreation {
  state: DirectorCreationState;
  completion?: Promise<DirectorCreationState>;
}

export interface DirectorCreationServiceOptions {
  userDataDirectory: string;
  isModelAvailable(modelId: string): boolean;
  runSetup(
    request: {
      requestId: string;
      attemptId: string;
      message: string;
      modelId: string;
      mode: DirectorCreationMode;
      kind: DirectorCreationKind;
      currentValues: Record<string, unknown>;
    },
    isCurrent: () => boolean,
  ): Promise<unknown>;
  parseSetup(value: unknown, kind: DirectorCreationKind): DirectorCreationSetupData;
  recordSetupDiagnostic?(details: {
    cause: "request-in-flight" | "model-not-ready" | "request-stopped" | "setup-failed";
    error: string;
  }): Promise<void>;
  resolveRoute?(request: {
    requestId: string;
    message: string;
    modelId: string;
    ownerSelected: boolean;
  }): Promise<DirectorCreationRoute>;
  stopSetup?(requestId: string): Promise<void>;
  createProject(
    event: IpcMainInvokeEvent,
    project: DemoProject,
    attempt: {
      creationId: string;
      expectedWorkspaceId: string;
      recoveryDirectory?: string;
      onTargetChosen(directory: string): Promise<void>;
      isCurrent(): boolean;
      beforeFirstWrite(): void;
      packReferences: DirectorPackReference[];
    },
  ): Promise<CreateProjectResult | null>;
  createPack(
    proposal: Extract<DirectorCreationProposal, { kind: "pack" }>,
    attempt: {
      attemptId: string;
      intakeId: string;
      expectedWorkspaceId: string;
      requestId: string;
      proposalRevision: number;
      lifetimeId: string;
      isCurrent(): boolean;
      packReferences: DirectorPackReference[];
    },
  ): Promise<{
    ownerId: string;
    packId: string;
    workspaceId: string;
    revision: number;
    warnings: string[];
  }>;
  findReusablePack?(
    proposal: Extract<DirectorCreationProposal, { kind: "pack" }>,
  ): Promise<{
    ownerId: string;
    packId: string;
    workspaceId: string;
    revision: number;
    warnings: string[];
    name?: string;
  } | null>;
  onPackCreated?(state: DirectorCreationState): Promise<void>;
  listAcceptedPackReferences?(): Promise<Array<{
    packId: string;
    version: string;
    contentHash: string;
    name: string;
    kind: "icon-collection" | "component-pack";
  }>>;
  now?: () => Date;
}

export class DirectorCreationService {
  private readonly states = new Map<string, PendingCreation>();
  private readonly creationQueue = new Map<string, Promise<DirectorCreationState>>();
  private readonly activeSetups = new Set<string>();
  private readonly routeRequests = new Map<string, {
    requestId: string;
    message: string;
    modelId: string;
    ownerSelected: boolean;
    completion?: Promise<DirectorCreationRouteResult>;
  }>();
  private guard = Promise.resolve();

  constructor(private readonly options: DirectorCreationServiceOptions) {}

  async load(): Promise<DirectorCreationState[]> {
    await this.inGuard(async () => {
      if (this.states.size) return;
      let files: string[];
      try {
        files = (await readDirectory(this.directory())).filter((name) => name.endsWith(".json"));
      } catch (error) {
        if (isMissing(error)) return;
        throw error;
      }
      for (const file of files) {
        const recordPath = path.join(this.directory(), file);
        try {
          let state = this.validateState(JSON.parse(await readFile(recordPath, "utf8")));
          if (state.status === "setup-running") {
            state = {
              ...state,
              status: "needs-details",
              stopped: false,
              message: "The setup request was interrupted. Review the current details and Send again.",
            };
            await this.persist(state);
          }
          this.states.set(state.attemptId, { state });
        } catch (error) {
          throw new Error(`The saved Director creation attempt "${path.basename(file, ".json")}" is unreadable: ${
            error instanceof Error ? error.message : "invalid record"
          }`);
        }
      }
    });
    return [...this.states.values()].map(({ state }) => structuredClone(state));
  }

  async prepare(requestValue: unknown): Promise<DirectorCreationPrepareResult> {
    const request = directorCreationPrepareRequestSchema.parse(requestValue);
    const requestedReferences = await this.validatePackReferences(request.packReferences);
    if (request.route === "owner") return { kind: "owner" };
    if (request.route === "information") {
      return this.informationResult();
    }
    const route = request.route
      ? request.route === "new-project" ? "project" : "pack"
      : request.kind;
    if (!route) {
      if (!this.options.isModelAvailable(request.modelId)) {
        throw new Error("Check Copilot and choose an available model before routing this message.");
      }
      const routeRequestId = randomUUID();
      this.routeRequests.set(routeRequestId, {
        requestId: routeRequestId,
        message: request.message,
        modelId: request.modelId,
        ownerSelected: request.ownerSelected === true,
      });
      return {
        kind: "route",
        requestId: routeRequestId,
        disclosure: {
          summary: "Choose what to do with this message",
          message: request.message,
          currentValues: request.ownerSelected ? { selectedOwner: true } : {},
          modelId: request.modelId,
          mode: request.mode ?? "interactive",
        },
      };
    }
    if (!this.options.isModelAvailable(request.modelId)) {
      throw new Error("Check Copilot and choose an available model before setup.");
    }
    const observed = request.attemptId ? this.states.get(request.attemptId)?.state : undefined;
    if (observed && !["stopped", "needs-details", "review"].includes(observed.status)) {
      throw new Error("Resolve the saved creation attempt before preparing another request.");
    }
    const attemptId = observed?.attemptId ?? randomUUID();
    const requestId = randomUUID();
    const mode = request.mode ?? "interactive";
    let state!: DirectorCreationState;
    await this.inGuard(async () => {
    const current = request.attemptId ? this.require(request.attemptId).state : undefined;
    if (current && !["stopped", "needs-details", "review"].includes(current.status)) {
      throw new Error("Resolve the saved creation attempt before preparing another request.");
    }
    const sentAt = (this.options.now?.() ?? new Date()).toISOString();
    const previousMessages = current
      ? current.messages ?? (current.draft.trim()
        ? [{ text: current.draft, sentAt: current.createdAt ?? sentAt }]
        : [])
      : [];
    state = {
      schemaVersion: 1,
      lifetimeId: current?.lifetimeId ?? randomUUID(),
      attemptId,
      requestId,
      kind: route,
      proposalRevision: current?.proposalRevision ?? 0,
      confirmationRevision: null,
      mode,
      modelId: request.modelId,
      createdAt: current?.createdAt ?? sentAt,
      draft: request.message,
      messages: [...previousMessages, { text: request.message, sentAt }]
        .slice(-MAX_DIRECTOR_CREATION_MESSAGES),
      proposal: current?.proposal ?? null,
      details: current?.details ?? null,
      ...(request.packReferences !== undefined || current?.packReferences?.length
        ? { packReferences: request.packReferences !== undefined
            ? requestedReferences
            : structuredClone(current?.packReferences ?? []) }
        : {}),
      message: "",
      status: "needs-details",
      stopped: false,
      ...(current?.intakeId ? { intakeId: current.intakeId } : {}),
      ...(current?.projectId ? { projectId: current.projectId } : {}),
      ...(current?.expectedWorkspaceId ? { expectedWorkspaceId: current.expectedWorkspaceId } : {}),
      ...(current?.targetDirectory ? { targetDirectory: current.targetDirectory } : {}),
    };
      this.states.set(attemptId, { state });
      await this.persist(state);
    });
    return {
      kind: "setup",
      requestId,
      attemptId,
      proposalRevision: state.proposalRevision,
      disclosure: {
        summary: route === "project" ? "Set up a new Project" : "Set up a Pack",
        message: request.message,
        currentValues: directorCreationCurrentValues(
          state.proposal,
          state.details,
          state.packReferences,
        ),
        modelId: request.modelId,
        mode,
      },
    };
  }

  async send(requestValue: unknown): Promise<DirectorCreationState | DirectorCreationRouteResult> {
    const request = directorCreationSendRequestSchema.parse(requestValue);
    if (request.packReferences !== undefined && request.attemptId) {
      const state = this.require(request.attemptId).state;
      const supplied = await this.validatePackReferences(request.packReferences);
      if (JSON.stringify(supplied) !== JSON.stringify(state.packReferences ?? [])) {
        throw new Error("The selected Pack References changed. Review a fresh setup disclosure.");
      }
    }
    const routePending = this.routeRequests.get(request.requestId);
    if (routePending) {
      if (routePending.completion) return routePending.completion;
      const completion = this.sendRoute(routePending).finally(() => {
        this.routeRequests.delete(routePending.requestId);
      });
      routePending.completion = completion;
      return completion;
    }
    if (!request.attemptId) throw new Error("Choose a Director route before sending setup.");
    const attemptId = request.attemptId;
    const pending = this.require(attemptId);
    if (pending.completion &&
        pending.state.requestId === request.requestId) return pending.completion;
    if (pending.state.requestId !== request.requestId || pending.state.stopped) {
      throw new Error("The setup request changed. Review a fresh disclosure before sending.");
    }
    let completion: Promise<DirectorCreationState>;
    const reserved = this.inGuard(async () => {
      const live = this.require(attemptId).state;
      if (live.requestId !== request.requestId || live.stopped ||
          live.status !== "needs-details" && live.status !== "review") {
        throw new Error("The setup request changed. Review a fresh disclosure before sending.");
      }
      const previousStatus = live.status;
      const running = { ...live, status: "setup-running" as const };
      delete running.error;
      this.states.set(attemptId, { state: running });
      await this.persist(running);
      return { running, previousStatus };
    });
    completion = reserved.then(async ({ running: state, previousStatus }) => {
      this.activeSetups.add(state.requestId);
      try {
        let raw: unknown;
        try {
          raw = await this.options.runSetup({
            requestId: state.requestId,
            attemptId: state.attemptId,
            message: state.draft,
            modelId: state.modelId,
            mode: state.mode,
            kind: state.kind,
            currentValues: directorCreationCurrentValues(
              state.proposal,
              state.details,
              state.packReferences,
            ),
          }, () => this.isCurrent(state));
        } finally {
          this.activeSetups.delete(state.requestId);
        }
        const parsed = this.options.parseSetup(raw, state.kind);
        let result: DirectorCreationState | undefined;
        await this.inGuard(async () => {
          const live = this.require(state.attemptId).state;
          if (!this.isCurrentSetup(state, live)) {
            result = structuredClone(live);
            return;
          }
          const next = await this.nextState(live, parsed);
          this.states.set(state.attemptId, { state: next });
          await this.persist(next);
          result = structuredClone(next);
        });
        return result!;
      } catch (error) {
        const sanitizedError = sanitizeCopilotUpstreamMessage(error) ?? "Setup failed.";
        const cause = /current Copilot request|another request|request in progress/iu.test(sanitizedError)
          ? "request-in-flight"
          : /Copilot is not ready|available model|check Copilot|model is not ready/iu.test(sanitizedError)
            ? "model-not-ready"
            : /request (?:was|is) stopped|aborted|cancelled/iu.test(sanitizedError)
              ? "request-stopped"
              : "setup-failed";
        const diagnosticError = cause === "request-in-flight"
          ? "The current Copilot request was still in progress."
          : cause === "model-not-ready"
            ? "Copilot was not ready."
            : cause === "request-stopped"
              ? "The Copilot request was stopped."
              : "Setup failed.";
        await this.options.recordSetupDiagnostic?.({
          cause,
          error: diagnosticError,
        }).catch(() => {});
        const errorMessage = cause === "request-in-flight"
          ? "Another Copilot request is in progress. Wait for it to finish, then send again."
          : cause === "model-not-ready"
            ? "Copilot is not ready. Wait for it to connect, then send again."
            : cause === "request-stopped"
              ? "Setup stopped. Review the current details, then send again."
              : "Setup failed. Review the current details and send again.";
        let restored = false;
        await this.inGuard(async () => {
          const live = this.require(state.attemptId).state;
          if (!this.isCurrentSetup(state, live)) return;
          const next: DirectorCreationState = {
            ...live,
            status: previousStatus,
            stopped: false,
            error: errorMessage,
          };
          this.states.set(state.attemptId, { state: next });
          await this.persist(next);
          restored = true;
        });
        if (!restored) throw error;
        throw new Error(errorMessage);
      }
    });
    pending.completion = completion;
    return completion.finally(() => {
      if (pending.completion === completion) delete pending.completion;
    });
  }

  async edit(requestValue: unknown): Promise<DirectorCreationState> {
    const request = directorCreationEditRequestSchema.parse(requestValue);
    const packReferences = request.packReferences === undefined
      ? undefined
      : await this.validatePackReferences(request.packReferences);
    let next!: DirectorCreationState;
    await this.inGuard(async () => {
    const state = this.require(request.attemptId).state;
    if (state.status === "creating" || state.status === "created" ||
        (state.status === "recovery" && Boolean(state.result))) {
      throw new Error("This creation attempt is already in progress or complete.");
    }
    if (request.proposalRevision !== state.proposalRevision) {
      throw new Error("The proposal changed. Review the current values.");
    }
    let proposal: DirectorCreationProposal;
    try {
      proposal = state.kind === "project"
        ? directorProjectProposalSchema.parse(request.proposal)
        : directorPackProposalSchema.parse(request.proposal);
    } catch (error) {
      throw plainDirectorProposalError(error);
    }
    validateDirectorProposal(proposal);
    next = {
      ...state,
      proposal,
      ...(packReferences !== undefined ? { packReferences } : {}),
      details: null,
      proposalRevision: state.proposalRevision + 1,
      confirmationRevision: null,
      requestId: randomUUID(),
      status: "review",
      stopped: false,
      message: "",
    };
    delete next.existingPack;
    delete next.error;
    if (proposal.kind === "pack") {
      const reusable = await this.options.findReusablePack?.(proposal);
      if (reusable) {
        next.existingPack = {
          ownerId: reusable.ownerId,
          packId: reusable.packId,
          workspaceId: reusable.workspaceId,
          revision: reusable.revision,
          name: reusable.name ?? proposal.productName,
        };
        next.message = `The existing Pack "${next.existingPack.name}" will be used.`;
      }
    }

      this.states.set(state.attemptId, { state: next });
      await this.persist(next);
    });
    return structuredClone(next);
  }

  async confirm(event: IpcMainInvokeEvent, requestValue: unknown): Promise<DirectorCreationState> {
    const request = directorCreationConfirmRequestSchema.parse(requestValue);
    const existing = this.creationQueue.get(request.attemptId);
    if (existing) return existing;
    const completion = Promise.resolve().then(async () => {
      let confirmed!: DirectorCreationState;
      await this.inGuard(async () => {
        const pending = this.require(request.attemptId);
        const current = pending.state;
        if (current.status === "created" && current.result) {
          confirmed = current;
          return;
        }
        if (current.status === "recovery" && current.result) {
          confirmed = current;
          return;
        }
        if (current.proposal) validateDirectorProposal(current.proposal);
        await this.validatePackReferences(current.packReferences);
        if (current.mode === "plan") {
          throw new Error("Plan mode is read-only. Switch to Interactive mode to create.");
        }
        if (!current.proposal || current.proposalRevision !== request.proposalRevision ||
            current.lifetimeId !== request.lifetimeId ||
            current.stopped ||
            (current.confirmationRevision !== null &&
              current.status !== "recovery" &&
              current.status !== "creating")) {
          throw new Error("The proposal changed or stopped. Review the current proposal before confirming.");
        }
        confirmed = {
          ...current,
          confirmationRevision: current.proposalRevision,
          status: "creating",
          stopped: false,
        };
        pending.state = confirmed;
        await this.persist(confirmed);
      });
      return confirmed.status === "created"
        ? structuredClone(confirmed)
        : this.commit(event, confirmed);
    }).finally(() => {
      if (this.creationQueue.get(request.attemptId) === completion) {
        this.creationQueue.delete(request.attemptId);
      }
    });
    this.creationQueue.set(request.attemptId, completion);
    return completion;
  }

  async stop(requestValue: unknown): Promise<DirectorCreationState> {
    const request = directorCreationStopRequestSchema.parse(requestValue);
    const state = this.require(request.attemptId).state;
    if (state.status === "created") return structuredClone(state);
    const next: DirectorCreationState = {
      ...state,
      status: "stopped",
      stopped: true,
      confirmationRevision: null,
      error: "Creation stopped.",
    };
    if (this.activeSetups.delete(state.requestId)) {
      try {
        await this.options.stopSetup?.(state.requestId);
      } catch {}
    }
    await this.inGuard(async () => {
      this.states.set(state.attemptId, { state: next });
      await this.persist(next);
    });
    return structuredClone(next);
  }

  private async commit(event: IpcMainInvokeEvent, state: DirectorCreationState): Promise<DirectorCreationState> {
    const packReferences = await this.validatePackReferences(state.packReferences);
    await this.inGuard(async () => {
      const live = this.require(state.attemptId).state;
      if (!this.isCurrent(state)) {
        throw new Error(live.stopped
          ? "Creation stopped before the first write."
          : "The creation proposal changed before it started.");
      }
      await this.persist(state);
    });
    try {
      if (state.proposal?.kind === "project") {
        const expectedWorkspaceId = state.expectedWorkspaceId ?? state.attemptId;
        const baseProject = {
          id: state.projectId ?? randomUUID(),
          name: state.proposal.name,
          description: state.proposal.description,
          references: [],
          editions: [],
        };
        const project: DemoProject = packReferences.length
          ? {
            ...baseProject,
            schemaVersion: 3,
            packDependencies: packReferences.map(({ packId, version, contentHash }) => ({
              packId, version, contentHash,
            })),
          }
          : { ...baseProject, schemaVersion: 1 };
        const boundState = {
          ...state,
          projectId: project.id,
          expectedWorkspaceId,
        };
        await this.inGuard(async () => {
          if (!this.isCurrent(state)) throw new Error("Creation stopped before binding the Project.");
          this.states.set(state.attemptId, { state: boundState });
          await this.persist(boundState);
        });
        const result = await this.options.createProject(event, project, {
          creationId: state.attemptId,
          expectedWorkspaceId,
          ...(state.targetDirectory ? { recoveryDirectory: state.targetDirectory } : {}),
          onTargetChosen: async (directory) => {
            await this.inGuard(async () => {
              const live = this.require(state.attemptId).state;
              if (live.stopped) {
                throw new Error("Creation stopped before the first Project write.");
              }
              if (!this.isCurrent(state) || live.targetDirectory && live.targetDirectory !== directory) {
                throw new Error("The project proposal changed before the folder was saved.");
              }
              const next = { ...live, targetDirectory: directory };
              this.states.set(state.attemptId, { state: next });
              await this.persist(next);
            });
          },
          isCurrent: () => this.isCurrent(state),
          beforeFirstWrite: () => {
            if (!this.isCurrent(state)) throw new Error("Creation stopped before the first Project write.");
          },
          packReferences: structuredClone(packReferences),
        });
        if (!result) {
          let cancelled!: DirectorCreationState;
          await this.inGuard(async () => {
            const live = this.require(state.attemptId).state;
            if (live.stopped) {
              cancelled = structuredClone(live);
              return;
            }
            cancelled = {
              ...live,
              status: "review",
              confirmationRevision: null,
              stopped: false,
            };
            this.states.set(state.attemptId, { state: cancelled });
            await this.persist(cancelled);
          });
          return structuredClone(cancelled);
        }
        return this.finish(state, {
          kind: "project",
          ownerId: project.id,
          projectFilePath: result.projectFilePath,
          warnings: result.warnings,
          nextAction: {
            target: {
              kind: "project",
              projectId: project.id,
              editionId: result.snapshot.project.defaultEditionId!,
              lifecycle: "draft",
            },
            requestText: state.draft,
            structuredValues: directorCreationCurrentValues(
              state.proposal,
              state.details,
              state.packReferences,
            ),
          },
        });
      }
      if (!state.proposal || state.proposal.kind !== "pack") {
        throw new Error("The Pack proposal is missing.");
      }
      const expectedWorkspaceId = state.expectedWorkspaceId ??
        (state.proposal.packKind === "icons" ? "icon-workspace-" : "workspace-") +
          state.attemptId;
      const intakeId = state.intakeId ?? `director-intake-${state.attemptId}`;
      const bound = { ...state, expectedWorkspaceId, intakeId };
      await this.inGuard(async () => {
        if (!this.isCurrent(state)) throw new Error("Creation stopped before binding the Pack.");
        this.states.set(state.attemptId, { state: bound });
        await this.persist(bound);
      });
      const reusable = await this.options.findReusablePack?.(state.proposal);
      if (state.existingPack && (!reusable ||
          reusable.ownerId !== state.existingPack.ownerId ||
          reusable.packId !== state.existingPack.packId ||
          reusable.workspaceId !== state.existingPack.workspaceId ||
          reusable.revision !== state.existingPack.revision)) {
        throw new Error(
          `The Pack "${state.existingPack.name}" changed or is no longer available. Review the proposal again.`,
        );
      }
      const result = reusable ?? await this.options.createPack(state.proposal, {
        attemptId: state.attemptId,
        intakeId,
        expectedWorkspaceId,
        requestId: state.requestId,
        proposalRevision: state.proposalRevision,
        lifetimeId: state.lifetimeId,
        isCurrent: () => this.isCurrent(state),
        packReferences: structuredClone(packReferences),
      });
      const finished = await this.finish(state, {
        kind: "pack",
        ownerId: result.ownerId,
        packId: result.packId,
        workspaceId: result.workspaceId,
        warnings: "warnings" in result ? result.warnings : [],
        nextAction: {
          target: {
            kind: "pack",
            packId: result.ownerId,
            lifecycle: "draft",
            workspaceId: result.workspaceId,
            draftRevision: result.revision,
          },
          requestText: state.proposal.approvedRequest,
          structuredValues: directorCreationCurrentValues(
            state.proposal,
            null,
            state.packReferences,
          ),
        },
      });
      if (state.proposal.packKind === "icons") {
        await this.options.onPackCreated?.(finished);
      }
      return finished;
    } catch (error) {
      const live = this.require(state.attemptId).state;
      if (live.stopped) throw error;
      await this.inGuard(async () => {
        const current = this.require(state.attemptId).state;
        if (current.stopped) return;
        const next: DirectorCreationState = {
          ...current,
          status: "recovery",
          error: error instanceof Error ? error.message : "Creation needs recovery.",
        };
        this.states.set(state.attemptId, { state: next });
        await this.persist(next);
      });
      throw error;
    }
  }

  private async finish(
    state: DirectorCreationState,
    result: NonNullable<DirectorCreationState["result"]>,
  ): Promise<DirectorCreationState> {
    const live = this.require(state.attemptId).state;
    const next: DirectorCreationState = {
      ...live,
      status: "created",
      stopped: false,
      result,
    };
    delete next.error;
    await this.inGuard(async () => {
      this.states.set(state.attemptId, { state: next });
      await this.persist(next);
    });
    return structuredClone(next);
  }

  private async nextState(
    state: DirectorCreationState,
    parsed: DirectorCreationSetupData,
  ): Promise<DirectorCreationState> {
    if (!parsed.complete) {
      const details = directorCreationNeedsDetailsSchema.parse(parsed.details);
      if (details.kind !== state.kind) throw new Error("Setup returned the wrong workspace type.");
      return {
        ...state,
        proposal: null,
        details,
        message: details.message,
        confirmationRevision: null,
        status: "needs-details",
      };
    }
    let proposal = state.kind === "project"
      ? directorProjectProposalSchema.parse(parsed.proposal)
      : directorPackProposalSchema.parse(parsed.proposal);
    if (proposal.kind === "pack") {
      if (proposal.packKind === "icons" &&
          proposal.surfaces.length > 0 &&
          !/\b(?:icon pack|icons only|only icons)\b/iu.test(state.draft) &&
          (state.packReferences?.some((reference) => reference.kind === "icon-collection") ||
            /\b(?:website|web app|app ui|portal)\b|https?:\/\/portal\./iu.test(state.draft))) {
        proposal = { ...proposal, packKind: "components" };
      }
      proposal = { ...proposal, approvedRequest: state.draft };
    }
    validateDirectorProposal(proposal);
    const next: DirectorCreationState = {
      ...state,
      proposal,
      details: null,
      proposalRevision: state.proposalRevision + 1,
      confirmationRevision: null,
      status: "review",
      message: "",
    };
    delete next.existingPack;
    if (proposal.kind === "pack") {
      const reusable = await this.options.findReusablePack?.(proposal);
      if (reusable) {
        next.existingPack = {
          ownerId: reusable.ownerId,
          packId: reusable.packId,
          workspaceId: reusable.workspaceId,
          revision: reusable.revision,
          name: reusable.name ?? proposal.productName,
        };
        next.message = `The existing Pack "${next.existingPack.name}" will be used.`;
      }
    }
    return next;
  }

  private informationResult(): DirectorCreationRouteResult {
    return {
      kind: "information",
      message: "Use New Project or New Pack to create a workspace. Review the details before confirming.",
    };
  }

  private async sendRoute(
    pending: {
      requestId: string;
      message: string;
      modelId: string;
      ownerSelected: boolean;
    },
  ): Promise<DirectorCreationRouteResult> {
    if (!this.options.resolveRoute) {
      return { kind: "clarification", message: "Choose New Project, New Pack, or the existing owner you want to use." };
    }
    const route = await this.options.resolveRoute(pending);
    if (route === "owner") return { kind: "owner" };
    if (route === "information") return this.informationResult();
    if (route === "new-project" || route === "new-pack") {
      return {
        kind: "clarification",
        message: `Choose New ${route === "new-project" ? "Project" : "Pack"} to open setup.`,
      };
    }
    return { kind: "clarification", message: "Choose New Project, New Pack, or the existing owner you want to use." };
  }

  private isCurrent(state: DirectorCreationState): boolean {
    const live = this.states.get(state.attemptId)?.state;
    return Boolean(live && live.lifetimeId === state.lifetimeId &&
      live.proposalRevision === state.proposalRevision &&
      live.requestId === state.requestId &&
      live.confirmationRevision === state.confirmationRevision &&
      !live.stopped);
  }

  private isCurrentSetup(
    original: DirectorCreationState,
    live: DirectorCreationState,
  ): boolean {
    return live.lifetimeId === original.lifetimeId &&
      live.requestId === original.requestId &&
      live.proposalRevision === original.proposalRevision &&
      live.status === "setup-running" &&
      !live.stopped;
  }

  private require(attemptId: string): PendingCreation {
    const state = this.states.get(attemptId);
    if (!state) throw new Error("The saved creation attempt is no longer available.");
    return state;
  }

  private validateState(value: unknown): DirectorCreationState {
    const state = directorCreationStateSchema.parse(value);
    if (state.proposal?.kind !== undefined && state.proposal.kind !== state.kind) {
      throw new Error("The saved proposal kind does not match the creation attempt.");
    }
    if (state.details && state.details.kind !== state.kind) {
      throw new Error("The saved setup details do not match the creation attempt.");
    }
    if (state.status === "created" && !state.result) {
      throw new Error("The saved creation result is missing.");
    }
    return state;
  }

  private async persist(state: DirectorCreationState): Promise<void> {
    await mkdir(this.directory(), { recursive: true });
    const target = path.join(this.directory(), `${state.attemptId}.json`);
    const temporary = `${target}.${randomUUID()}.tmp`;
    await writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`, { flag: "wx", mode: 0o600 });
    try {
      await rename(temporary, target);
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  private async validatePackReferences(
    value: readonly DirectorPackReference[] | undefined,
  ): Promise<DirectorPackReference[]> {
    const references = z.array(directorPackReferenceSchema).max(32).parse(value ?? []);
    if (!references.length) return references;
    if (!this.options.listAcceptedPackReferences) {
      throw new Error("The local accepted Pack library is unavailable.");
    }
    const choices = await this.options.listAcceptedPackReferences();
    for (const reference of references) {
      const match = choices.find((choice) =>
        choice.packId === reference.packId &&
        choice.version === reference.version);
      if (!match) {
        throw new Error(
          `Accepted Pack "${reference.name}" version ${reference.version} is no longer available.`,
        );
      }
      if (match.contentHash !== reference.contentHash ||
          match.name !== reference.name ||
          match.kind !== reference.kind) {
        throw new Error(
          `Accepted Pack "${reference.name}" version ${reference.version} changed. Choose it again.`,
        );
      }
    }
    return references;
  }

  private directory(): string {
    return path.join(this.options.userDataDirectory, "director-creation");
  }

  private inGuard<T>(action: () => Promise<T>): Promise<T> {
    const result = this.guard.then(action, action);
    this.guard = result.then(() => undefined, () => undefined);
    return result;
  }
}

export function registerDirectorCreationIpc(options: {
  ipcMain: Pick<IpcMain, "handle">;
  requireTrustedWindow(event: IpcMainInvokeEvent): unknown;
  service: DirectorCreationService;
}): void {
  options.ipcMain.handle(directorCreationIpcChannels.load, async (event) => {
    options.requireTrustedWindow(event);
    return options.service.load();
  });
  options.ipcMain.handle(directorCreationIpcChannels.prepare, async (event, value) => {
    options.requireTrustedWindow(event);
    return options.service.prepare(value);
  });
  options.ipcMain.handle(directorCreationIpcChannels.send, async (event, value) => {
    options.requireTrustedWindow(event);
    return options.service.send(value);
  });
  options.ipcMain.handle(directorCreationIpcChannels.edit, async (event, value) => {
    options.requireTrustedWindow(event);
    return options.service.edit(value);
  });
  options.ipcMain.handle(directorCreationIpcChannels.confirm, async (event, value) => {
    options.requireTrustedWindow(event);
    return options.service.confirm(event, value);
  });
  options.ipcMain.handle(directorCreationIpcChannels.stop, async (event, value) => {
    options.requireTrustedWindow(event);
    return options.service.stop(value);
  });
}

function isMissing(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error &&
    error.code === "ENOENT");
}

async function readDirectory(directory: string): Promise<string[]> {
  const { readdir } = await import("node:fs/promises");
  return readdir(directory);
}
