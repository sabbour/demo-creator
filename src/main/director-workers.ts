import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { IpcMain, IpcMainInvokeEvent } from "electron";
import type { CreateSessionOptions, Tool } from "@microsoft/copilot-sdk";
import type {
  DirectorWorkerAttempt,
  DirectorWorkerPlan,
  DirectorWorkerProposal,
  DirectorWorkerSnapshot,
} from "../shared/director-workers.js";
import type { DirectorDecisionRecord, DirectorDecisionState } from "../shared/director-decisions.js";
import {
  directorWorkerApprovalSchema,
  directorWorkerAttemptSchema,
  directorWorkerPlanSchema,
  directorWorkerOutputSchema,
  directorWorkerIpcChannels,
} from "../shared/director-workers.js";
import type { DraftClientFactory, DraftSession } from "./copilot.js";
import { clientOptions, prepareRuntimePaths, runtimePaths, sessionOptions } from "./copilot.js";
import type { AssembledAgentTaskRuntime } from "./agent-runtime.js";
import { DirectorAdmissionGuard } from "./director-admission.js";
import type { DirectorBoardResourceClaim } from "./director-board.js";

export const directorWorkerResultSchema = z.strictObject({
  schemaVersion: z.number().int().positive(),
  slot: z.string().min(1),
  content: z.unknown(),
});

interface PreparedWorker {
  proposal: DirectorWorkerProposal;
  modelId: string;
  reasoningEffort?: NonNullable<CreateSessionOptions["inference"]>["reasoningEffort"];
  instructions: string;
  input: unknown;
  checkpoint?: string;
  tools: Tool[];
  availableTools: string[];
  claims: DirectorBoardResourceClaim[];
  agentRuntime?: AssembledAgentTaskRuntime;
}

export interface DirectorWorkerRuntime {
  prepare(
    proposal: DirectorWorkerProposal,
    checkpoint?: string,
  ): Promise<PreparedWorker>;
  model?(): Promise<{ modelId: string; reasoningEffort?: string }>;
  effectApproved?(approval: DirectorWorkerApproval): boolean | Promise<boolean>;
  settled?(attempt: DirectorWorkerAttempt, output?: z.infer<typeof directorWorkerOutputSchema>): Promise<void>;
}

export interface DirectorWorkerServiceOptions {
  userDataDirectory: string;
  admission: DirectorAdmissionGuard;
  runtime: DirectorWorkerRuntime;
  clientFactory: DraftClientFactory;
  packagedResourcesPath?: string;
  onChanged?(): void;
  modelSessionOptions?(
    prepared: PreparedWorker,
    workingDirectory: string,
    configDirectory: string,
    instructions: string,
  ): Promise<{ options: CreateSessionOptions; revoke(): void }>;
}

type DirectorWorkerApproval = z.infer<typeof directorWorkerApprovalSchema>;
interface WorkerStore {
  schemaVersion: 1;
  plans: DirectorWorkerPlan[];
  attempts: DirectorWorkerAttempt[];
  approvals: DirectorWorkerApproval[];
}

const storeSchema = z.strictObject({
  schemaVersion: z.literal(1),
  plans: z.array(directorWorkerPlanSchema).max(1_000),
  attempts: z.array(directorWorkerAttemptSchema).max(100_000),
  approvals: z.array(directorWorkerApprovalSchema).max(100_000),
});

interface LiveWorker {
  session: DraftSession;
  execution: Promise<void>;
  stopped: boolean;
}

export class DirectorWorkerService {
  private state: WorkerStore = { schemaVersion: 1, plans: [], attempts: [], approvals: [] };
  private loaded = false;
  private guard = Promise.resolve();
  private readonly live = new Map<string, LiveWorker>();
  private readonly approvalWaiters = new Map<string, () => void>();
  private rechecking: Promise<void> | null = null;

  constructor(private readonly options: DirectorWorkerServiceOptions) {
    options.admission.onReleased(() => {
      this.rechecking ??= this.recheckPlans()
        .catch(() => undefined)
        .finally(() => { this.rechecking = null; });
    });
  }

  async load(): Promise<DirectorWorkerSnapshot> {
    await this.ensureLoaded();
    return structuredClone(this.state);
  }

  async confirmPlan(plan: DirectorWorkerPlan): Promise<DirectorWorkerSnapshot> {
    const parsed = directorWorkerPlanSchema.parse(plan);
    validatePlan(parsed);
    await this.inGuard(async () => {
      await this.ensureLoaded();
      const existing = this.state.plans.find((item) => item.id === parsed.id);
      if (existing) {
        if (JSON.stringify(existing) !== JSON.stringify(parsed)) {
          throw new Error("The worker plan revision changed after review.");
        }
        return;
      }
      this.state.plans.push(parsed);
      await this.persist();
    });
    this.emit();
    return this.load();
  }

  async startPlan(planId: string): Promise<DirectorWorkerSnapshot> {
    await this.ensureLoaded();
    const plan = this.state.plans.find((item) => item.id === planId);
    if (!plan) throw new Error("The reviewed worker plan is unavailable.");
    await this.startReady(plan);
    return this.load();
  }

  private async recheckPlans(): Promise<void> {
    await this.ensureLoaded();
    for (const plan of this.state.plans) await this.startReady(plan);
  }

  async stop(attemptId: string): Promise<DirectorWorkerSnapshot> {
    let live: LiveWorker | undefined;
    live = this.live.get(attemptId);
    await this.inGuard(async () => {
      const attempt = this.requireAttempt(attemptId);
      if (!isActive(attempt.status) && !live) {
        attempt.stopRequested = true;
        attempt.updatedAt = now();
        await this.persist();
        return;
      }
      if (attempt.status === "queued") {
        attempt.status = "interrupted";
        attempt.stopRequested = true;
        attempt.cleanupSettled = true;
        attempt.terminalJournaled = true;
        attempt.updatedAt = now();
        for (const approval of this.state.approvals) {
          if (approval.attemptId === attemptId &&
              (approval.state === "pending" || approval.state === "approved")) {
            approval.state = "invalidated";
            this.approvalWaiters.get(approval.id)?.();
          }
        }
        await this.persist();
        return;
      }
      attempt.status = "stopping";
      attempt.stopRequested = true;
      attempt.updatedAt = now();
      for (const approval of this.state.approvals) {
        if (approval.attemptId === attemptId &&
            (approval.state === "pending" || approval.state === "approved")) {
          approval.state = "invalidated";
          this.approvalWaiters.get(approval.id)?.();
        }
      }
      await this.persist();
      live ??= this.live.get(attemptId);
    });
    this.emit();
    if (live) {
      live.stopped = true;
      await live.session.abort?.();
      await live.execution.catch(() => undefined);
    } else if ((await this.load()).attempts.find((item) => item.id === attemptId)?.status !== "interrupted") {
      const deadline = Date.now() + 5_000;
      while (!live && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 5));
        live = this.live.get(attemptId);
      }
      if (live) {
        live.stopped = true;
        await live.session.abort?.();
        await live.execution.catch(() => undefined);
      } else {
        await this.reconcile(attemptId);
      }
    }
    await this.inGuard(async () => {
      const attempt = this.requireAttempt(attemptId);
      if (attempt.status === "stopping") {
        attempt.status = "interrupted";
        attempt.cleanupSettled = true;
        attempt.terminalJournaled = true;
        attempt.updatedAt = now();
        await this.persist();
        await this.options.admission.release(attemptId);
      }
    });
    this.emit();
    return this.load();
  }

  async resume(attemptId: string): Promise<DirectorWorkerSnapshot> {
    const source = await this.inGuard(async () => {
      const attempt = this.requireAttempt(attemptId);
      if (["interrupted", "failed"].includes(attempt.status) === false) {
        throw new Error("Only a settled interrupted or failed worker can resume.");
      }
      if (!attempt.cleanupSettled) {
        throw new Error("Settle the previous worker attempt before resuming it.");
      }
      return structuredClone(attempt);
    });
    const plan = this.state.plans.find((item) => item.id === source.planId);
    if (!plan) throw new Error("The worker plan is unavailable.");
    const proposal = plan.workers.find((item) => item.workerId === source.workerId);
    if (!proposal) throw new Error("The worker definition is unavailable.");
    const prepared = await this.options.runtime.prepare(proposal, source.checkpoint);
    await this.createAttempt(plan, proposal, prepared, source.attemptNumber + 1, true);
    return this.load();
  }

  async requestApproval(
    attemptId: string,
    request: Omit<DirectorWorkerApproval, "id" | "state" | "approvedAt" | "ownerId" | "ownerEpoch" | "workerId" | "inputHash">,
  ): Promise<DirectorWorkerApproval> {
    return this.inGuard(async () => {
      const attempt = this.requireAttempt(attemptId);
      const approval: DirectorWorkerApproval = {
        ...request,
        id: randomUUID(),
        ownerId: attempt.ownerId,
        ownerEpoch: attempt.ownerEpoch,
        workerId: attempt.workerId,
        inputHash: attempt.inputHash,
        attemptId,
        state: "pending",
        approvedAt: now(),
      };
      this.state.approvals.push(approval);
      await this.persist();
      this.emit();
      return structuredClone(approval);
    });
  }

  async approve(approvalId: string, decision: "approved" | "denied"): Promise<DirectorWorkerSnapshot> {
    await this.inGuard(async () => {
      const approval = this.state.approvals.find((item) => item.id === approvalId);
      if (!approval || approval.state !== "pending") throw new Error("The approval is no longer pending.");
      approval.state = decision;
      approval.approvedAt = now();
      await this.persist();
      this.approvalWaiters.get(approval.id)?.();
    });
    this.emit();
    return this.load();
  }

  async listDecisions(): Promise<DirectorDecisionRecord[]> {
    const snapshot = await this.load();
    return snapshot.approvals.map((approval) =>
      this.toDecisionRecord(approval, snapshot));
  }

  async resolveDecision(request: {
    approvalId: string;
    ownerId: string;
    expectedRevision: number;
    actionId: string;
  }): Promise<DirectorDecisionRecord> {
    const current = (await this.listDecisions()).find((item) =>
      item.sourceId === request.approvalId);
    if (!current) throw new Error("The worker approval was not found.");
    if (current.owner.id !== request.ownerId) {
      throw new Error("The worker approval belongs to another workspace.");
    }
    if (current.revision !== request.expectedRevision) {
      throw new Error("The worker approval changed. Refresh and try again.");
    }
    if (request.actionId !== "approve" && request.actionId !== "deny") {
      throw new Error("The selected action is not valid for this worker approval.");
    }
    await this.approve(
      request.approvalId,
      request.actionId === "approve" ? "approved" : "denied",
    );
    const updated = (await this.listDecisions()).find((item) =>
      item.sourceId === request.approvalId);
    if (!updated) throw new Error("The worker approval could not be read after answering.");
    return updated;
  }

  async canCommitApproval(approvalId: string, actionHash: string): Promise<boolean> {
    return this.inGuard(async () => {
      const approval = this.state.approvals.find((item) => item.id === approvalId);
      if (!approval || approval.state !== "approved" || approval.actionHash !== actionHash) return false;
      const attempt = this.state.attempts.find((item) => item.id === approval.attemptId);
      if (!attempt || attempt.stopRequested || attempt.status === "stopping" ||
          attempt.status === "interrupted" || attempt.status !== "running" ||
          attempt.ownerId !== approval.ownerId ||
          attempt.ownerEpoch !== approval.ownerEpoch ||
          attempt.inputHash !== approval.inputHash) {
        if (approval.state === "approved") approval.state = "invalidated";
        await this.persist();
        return false;
      }
      if (this.options.runtime.effectApproved &&
          !(await this.options.runtime.effectApproved(approval))) return false;
      approval.state = "consumed";
      await this.persist();
      return true;
    });
  }

  activeClaims(excludeId?: string): DirectorBoardResourceClaim[] {
    return this.options.admission.claims(excludeId);
  }

  async recover(): Promise<void> {
    await this.ensureLoaded();
    await this.options.admission.restore(this.state.attempts
      .filter((item) => isActive(item.status))
      .map((item) => ({
        id: item.id,
        kind: "worker" as const,
        claims: item.claims.map((saved) => savedClaim(saved)),
      })));
    for (const attempt of [...this.state.attempts].filter((item) => isActive(item.status))) {
      if (!attempt.dispatchIntent || attempt.status === "queued") {
        await this.settleUndispatched(attempt.id);
      } else {
        await this.reconcile(attempt.id);
      }
    }
    for (const approval of this.state.approvals) {
      if (approval.state === "pending" || approval.state === "approved") {
        approval.state = "invalidated";
      }
    }
    await this.inGuard(() => this.persist());
    this.emit();
  }

  private async startReady(plan: DirectorWorkerPlan): Promise<void> {
    for (const proposal of plan.workers) {
      const existing = this.state.attempts.find((item) =>
        item.workerId === proposal.workerId && item.planId === plan.id);
      if (existing && existing.status !== "queued") continue;
      const dependencies = this.dependenciesFor(plan, proposal);
      if (!dependencies.every((item) => item)) continue;
      const prepared = await this.options.runtime.prepare(proposal);
      if (existing) {
        await this.retryAttempt(plan, proposal, prepared, existing, false);
      } else {
        await this.createAttempt(plan, proposal, prepared, 1, false);
      }
    }
  }

  private dependenciesFor(plan: DirectorWorkerPlan, proposal: DirectorWorkerProposal) {
    return proposal.dependencies.map((binding) =>
      this.state.attempts.find((attempt) =>
        attempt.planId === plan.id &&
        attempt.ownerId === binding.ownerId &&
        attempt.workerId === binding.workerId &&
        attempt.id === binding.attemptId &&
        attempt.status === "done" &&
        attempt.cleanupSettled &&
        attempt.result?.slot === binding.slot &&
        attempt.result.schemaVersion === binding.schemaVersion &&
        attempt.result.hash === binding.resultHash));
  }

  private async createAttempt(
    plan: DirectorWorkerPlan,
    proposal: DirectorWorkerProposal,
    prepared: PreparedWorker,
    attemptNumber: number,
    resumed: boolean,
  ): Promise<void> {
    const attempt: DirectorWorkerAttempt = {
      id: attemptNumber === 1
        ? directorWorkerFirstAttemptId(plan.id, proposal.workerId)
        : randomUUID(),
      planId: plan.id,
      planRevision: plan.revision,
      workerId: proposal.workerId,
      ownerId: proposal.ownerId,
      ownerEpoch: `${proposal.ownerId}:${plan.revision}`,
      attemptNumber,
      sdkSessionId: randomUUID(),
      dispatchIntent: false,
      status: "queued",
      inputHash: proposal.inputHash,
      claims: prepared.claims.map((claim) => `${claim.access}:${claim.id}`),
      dependencyBindings: proposal.dependencies,
      stopRequested: false,
      cleanupSettled: false,
      terminalJournaled: false,
      ...(prepared.checkpoint ? { checkpoint: prepared.checkpoint } : {}),
      createdAt: now(),
      updatedAt: now(),
    };
    await this.inGuard(async () => {
      this.state.attempts.push(attempt);
      await this.persist();
    });
    await this.retryAttempt(plan, proposal, prepared, attempt, resumed);
  }

  private async retryAttempt(
    plan: DirectorWorkerPlan,
    proposal: DirectorWorkerProposal,
    prepared: PreparedWorker,
    attempt: DirectorWorkerAttempt,
    resumed: boolean,
  ): Promise<void> {
    const savedClaims = prepared.claims.map((claim) => `${claim.access}:${claim.id}`);
    const reservation = await this.options.admission.reserve({
      id: attempt.id,
      kind: "worker",
      claims: prepared.claims,
    }, async () => {
      await this.inGuard(async () => {
        const saved = this.requireAttempt(attempt.id);
        saved.status = "starting";
        saved.error = undefined;
        saved.claims = savedClaims;
        saved.updatedAt = now();
        await this.persist();
      });
      return attempt.id;
    });
    if ("blocker" in reservation) {
      await this.inGuard(async () => {
        const saved = this.requireAttempt(attempt.id);
        saved.status = "queued";
        saved.claims = savedClaims;
        saved.error = reservation.blocker === "no-capacity"
          ? "All two worker slots are in use."
          : "A required resource is held by another operation.";
        saved.updatedAt = now();
        await this.persist();
      });
      this.emit();
      return;
    }
    this.emit();
    void this.dispatch(plan, proposal, prepared, attempt, resumed);
  }

  private async dispatch(
    plan: DirectorWorkerPlan,
    proposal: DirectorWorkerProposal,
    prepared: PreparedWorker,
    attempt: DirectorWorkerAttempt,
    resumed: boolean,
  ): Promise<void> {
    const runId = `director-worker-${attempt.id}`;
    const paths = runtimePaths(this.options.userDataDirectory, runId);
    const work = path.join(this.options.userDataDirectory, "director-workers", proposal.ownerId, attempt.id, "work");
    const config = path.join(this.options.userDataDirectory, "director-workers", proposal.ownerId, attempt.id, "config");
    await Promise.all([prepareRuntimePaths(paths), mkdir(work, { recursive: true })]);
    const client = this.options.clientFactory(clientOptions(
      this.options.userDataDirectory,
      process.env,
      runId,
      this.options.packagedResourcesPath,
    ));
    let session: DraftSession | undefined;
    let revokeModelBinding = () => {};
    let unsubscribe: (() => void) | undefined;
    const permissionRequestIds = new Map<string, string[]>();
    const permissionWaiters = new Map<string, Array<(value: string | undefined) => void>>();
    const finish = async (
      status: DirectorWorkerAttempt["status"],
      result?: z.infer<typeof directorWorkerOutputSchema>,
      error?: string,
    ) => {
      await this.inGuard(async () => {
        const saved = this.requireAttempt(attempt.id);
        saved.status = status;
        saved.cleanupSettled = true;
        saved.terminalJournaled = true;
        saved.updatedAt = now();
        if (result) saved.result = result;
        if (error) saved.error = error;
        await this.persist();
      });
      await this.options.runtime.settled?.(attempt, result);
      await this.options.admission.release(attempt.id);
      this.live.delete(attempt.id);
      this.emit();
      await this.startReady(plan).catch(() => undefined);
    };
    let execution!: Promise<void>;
    try {
      await client.start();
      const modelSession = this.options.modelSessionOptions
        ? await this.options.modelSessionOptions(prepared, work, config, prepared.instructions)
        : {
            options: sessionOptions(
          prepared.modelId,
          work,
          config,
          prepared.instructions,
          prepared.reasoningEffort,
          undefined,
          prepared.tools,
          prepared.agentRuntime,
            ),
            revoke: () => {},
          };
      revokeModelBinding = modelSession.revoke;
      session = await client.createSession({
        ...modelSession.options,
        sessionId: attempt.sdkSessionId,
        name: `Demo Creator ${proposal.operation}`,
        tools: {
          ...modelSession.options.tools,
          availableTools: prepared.availableTools,
        },
        permissions: {
          ...modelSession.options.permissions,
          onRequest: async (request) => {
          const actionHash = sha256(JSON.stringify(request));
          const requestId = await this.waitForPermissionRequestId(
            actionHash,
            permissionRequestIds,
            permissionWaiters,
          );
          if (!requestId) return { kind: "denied-interactively-by-user" as const };
          const approval = await this.requestApproval(attempt.id, {
            attemptId: attempt.id,
            requestId,
            toolCallId: "toolCallId" in request && typeof request.toolCallId === "string"
              ? request.toolCallId
              : `permission:${requestId}`,
            action: permissionAction(request),
            actionHash,
          });
          await this.waitForApprovalDecision(approval.id, attempt.id);
          return await this.canCommitApproval(approval.id, actionHash)
            ? { kind: "approved" as const }
            : { kind: "denied-interactively-by-user" as const };
          },
        },
      });
      const exact = session;
      unsubscribe = exact.on?.("user.message", (event) => {
        const messageId = event?.data?.messageId;
        if (typeof messageId !== "string") return;
        void this.inGuard(async () => {
          const saved = this.requireAttempt(attempt.id);
          if (saved.stopRequested || saved.dispatchIntent === false) return;
          saved.runtimeMessageId = messageId;
          saved.status = "running";
          saved.updatedAt = now();
          await this.persist();
          this.emit();
        });
      });
      const unsubscribePermission = exact.on?.("permission.requested", (event) => {
        const permissionRequest = event?.data?.permissionRequest;
        const requestId = event?.data?.requestId;
        if (!permissionRequest || typeof requestId !== "string") return;
        const key = sha256(JSON.stringify(permissionRequest));
        const values = permissionRequestIds.get(key) ?? [];
        values.push(requestId);
        permissionRequestIds.set(key, values);
        permissionWaiters.get(key)?.shift()?.(requestId);
      });
      await this.inGuard(async () => {
        const saved = this.requireAttempt(attempt.id);
        if (saved.stopRequested || saved.inputHash !== proposal.inputHash) return;
        saved.dispatchIntent = true;
        await this.persist();
      });
      const current = this.state.attempts.find((item) => item.id === attempt.id)!;
      if (current.stopRequested) {
        await exact.disconnect();
        await finish("interrupted", undefined, "Stopped before the worker was sent.");
        return;
      }
      execution = (async () => {
        try {
          const response = await exact.sendAndWait(
            {
              prompt: resumed
                ? `Resume from this owner-approved checkpoint:\n${prepared.checkpoint ?? ""}\n\nCurrent input:\n${JSON.stringify(prepared.input)}`
                : JSON.stringify(prepared.input),
              mode: "enqueue",
              agentMode: "autopilot",
            } as never,
            directorWorkerResultSchema as never,
            2_147_483_647,
          );
          const parsed = directorWorkerResultSchema.parse(response);
          const output = directorWorkerOutputSchema.parse({
            ownerId: proposal.ownerId,
            workerId: proposal.workerId,
            attemptId: attempt.id,
            slot: parsed.slot,
            schemaVersion: parsed.schemaVersion,
            ref: `director-worker-output:${attempt.id}`,
            hash: sha256(JSON.stringify(parsed.content)),
          });
          await finish(this.live.get(attempt.id)?.stopped ? "interrupted" : "done", output);
        } catch (error) {
          const stopped = this.live.get(attempt.id)?.stopped ?? attempt.stopRequested;
          await finish(stopped ? "interrupted" : "failed", undefined, error instanceof Error ? error.message : "The worker failed.");
        } finally {
          unsubscribe?.();
          unsubscribePermission?.();
          await exact.disconnect().catch(() => undefined);
          await client.stop().catch(() => []);
        }
      })();
      this.live.set(attempt.id, { session: exact, execution, stopped: false });
      await execution;
    } catch (error) {
      await client.stop().catch(() => []);
      await finish("failed", undefined, error instanceof Error ? error.message : "The worker could not start.");
    } finally {
      revokeModelBinding();
    }
  }

  private async reconcile(attemptId: string): Promise<void> {
    const attempt = this.requireAttempt(attemptId);
    const client = this.options.clientFactory(clientOptions(
      this.options.userDataDirectory,
      process.env,
      `director-worker-recovery-${attempt.id}`,
      this.options.packagedResourcesPath,
    ));
    let session: DraftSession | undefined;
    let revokeModelBinding = () => {};
    try {
      await client.start();
      if (!client.resumeSession) throw new Error("The runtime cannot attach to the saved worker.");
      const prepared = await this.options.runtime.prepare(
        this.requireProposal(attempt),
        attempt.checkpoint,
      );
      const modelSession = this.options.modelSessionOptions
        ? await this.options.modelSessionOptions(
            prepared,
            path.join(this.options.userDataDirectory, "director-workers", attempt.ownerId, attempt.id, "recovery"),
            path.join(this.options.userDataDirectory, "director-workers", attempt.ownerId, attempt.id, "recovery-config"),
            "Read this exact worker history without sending or allowing effects.",
          )
        : {
            options: sessionOptions(
          prepared.modelId,
          path.join(this.options.userDataDirectory, "director-workers", attempt.ownerId, attempt.id, "recovery"),
          path.join(this.options.userDataDirectory, "director-workers", attempt.ownerId, attempt.id, "recovery-config"),
          "Read this exact worker history without sending or allowing effects.",
          prepared.reasoningEffort,
            ),
            revoke: () => {},
          };
      revokeModelBinding = modelSession.revoke;
      session = await client.resumeSession(attempt.sdkSessionId, {
        ...modelSession.options,
        continuePendingWork: false,
        tools: {
          ...modelSession.options.tools,
          availableTools: [],
        },
        permissions: {
          ...modelSession.options.permissions,
          onRequest: async () => ({ kind: "denied-interactively-by-user" }),
        },
      });
      const events = session.getEvents
        ? await session.getEvents()
        : session.agentTaskSession
          ? await session.agentTaskSession.getEvents()
          : [];
      const identity = attempt.runtimeMessageId &&
        events.some((event) => event.type === "user.message" &&
          event.data.messageId === attempt.runtimeMessageId);
      const terminal = identity && attempt.terminalJournaled;
      await this.inGuard(async () => {
        const saved = this.requireAttempt(attemptId);
        if (terminal) {
          saved.status = attempt.status === "done" ? "done" : "interrupted";
          saved.cleanupSettled = true;
        } else {
          saved.status = "interrupted";
          saved.cleanupSettled = true;
          saved.terminalJournaled = true;
        }

        saved.updatedAt = now();
        await this.persist();
      });
      await this.options.admission.release(attemptId);
    } catch (error) {
      await this.inGuard(async () => {
        const saved = this.requireAttempt(attemptId);
        saved.status = "recovery-required";
        saved.error = error instanceof Error ? error.message : "Worker recovery is unresolved.";
        saved.updatedAt = now();
        await this.persist();
      });
    } finally {
      await session?.disconnect().catch(() => undefined);
      revokeModelBinding();
      await client.stop().catch(() => []);
      this.emit();
    }
  }

  private async settleUndispatched(attemptId: string): Promise<void> {
    await this.inGuard(async () => {
      const attempt = this.requireAttempt(attemptId);
      attempt.status = "interrupted";
      attempt.cleanupSettled = true;
      attempt.terminalJournaled = true;
      attempt.updatedAt = now();
      await this.persist();
    });
    await this.options.admission.release(attemptId);
    this.emit();
  }

  private async waitForPermissionRequestId(
    key: string,
    ids: Map<string, string[]>,
    waiters: Map<string, Array<(value: string | undefined) => void>>,
  ): Promise<string | undefined> {
    const queued = ids.get(key);
    if (queued?.length) return queued.shift();
    return new Promise((resolve) => {
      const values = waiters.get(key) ?? [];
      values.push(resolve);
      waiters.set(key, values);
      setTimeout(() => resolve(undefined), 5_000);
    });
  }

  private async waitForApprovalDecision(
    approvalId: string,
    attemptId: string,
  ): Promise<void> {
    while (true) {
      const approval = this.state.approvals.find((item) => item.id === approvalId);
      const attempt = this.state.attempts.find((item) => item.id === attemptId);
      if (!approval || ["approved", "denied", "invalidated", "consumed"].includes(approval.state) ||
          attempt?.stopRequested) return;
      await new Promise<void>((resolve) => this.approvalWaiters.set(approvalId, resolve));
    }
  }

  private requireAttempt(id: string): DirectorWorkerAttempt {
    const attempt = this.state.attempts.find((item) => item.id === id);
    if (!attempt) throw new Error("The exact worker attempt is unavailable.");
    return attempt;
  }

  private requireProposal(attempt: DirectorWorkerAttempt): DirectorWorkerProposal {
    const plan = this.state.plans.find((item) => item.id === attempt.planId);
    const proposal = plan?.workers.find((item) => item.workerId === attempt.workerId);
    if (!proposal) throw new Error("The worker proposal is unavailable.");
    return proposal;
  }

  private toDecisionRecord(
    approval: DirectorWorkerApproval,
    snapshot: DirectorWorkerSnapshot,
  ): DirectorDecisionRecord {
    const attempt = snapshot.attempts.find((item) => item.id === approval.attemptId);
    const proposal = attempt
      ? snapshot.plans.find((item) => item.id === attempt.planId)?.workers.find((item) =>
        item.workerId === attempt.workerId)
      : undefined;
    const state: DirectorDecisionState =
      approval.state === "pending" ? "pending"
        : approval.state === "invalidated" ? "cancelled"
          : "answered";
    const pending = state === "pending";
    return {
      id: `worker-approval:${approval.id}`,
      sourceKind: "worker-approval",
      sourceId: approval.id,
      owner: {
        id: approval.ownerId,
        kind: proposal?.ownerKind ?? "project",
        label: proposal?.ownerLabel ?? approval.ownerId,
        routeKey: `${proposal?.ownerKind ?? "project"}:${approval.ownerId}`,
      },
      question: `Allow this worker action? ${approval.action}`,
      reason: "A Director worker requested approval before it changes the workspace.",
      actions: pending ? [
        { id: "approve", label: "Approve", tone: "positive" },
        { id: "deny", label: "Deny", tone: "negative" },
      ] : [],
      state,
      revision: pending ? 1 : 2,
      createdAt: attempt?.createdAt ?? approval.approvedAt,
      updatedAt: approval.approvedAt,
      actionable: pending,
      ...(pending ? {} : {
        redactedOutcome: approval.state === "denied"
          ? "Denied"
          : approval.state === "invalidated" ? "Cancelled" : "Approved",
        selectedActionId: approval.state === "denied" ? "deny" : "approve",
      }),
    };
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    try {
      this.state = storeSchema.parse(JSON.parse(await readFile(this.filePath(), "utf8")));
    } catch {
      this.state = { schemaVersion: 1, plans: [], attempts: [], approvals: [] };
    }
  }

  private async persist(): Promise<void> {
    const file = this.filePath();
    await mkdir(path.dirname(file), { recursive: true });
    const temporary = `${file}.${randomUUID()}.tmp`;
    let handle;
    try {
      handle = await open(temporary, "wx", 0o600);
      await handle.writeFile(`${JSON.stringify(storeSchema.parse(this.state), null, 2)}\n`, "utf8");
      await handle.sync();
      await handle.close();
      handle = undefined;
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          await rename(temporary, file);
          break;
        } catch (error) {
          if (!["EPERM", "EACCES", "EBUSY"].includes(
            (error as NodeJS.ErrnoException).code ?? "",
          ) || attempt === 4) throw error;
          await new Promise((resolve) => setTimeout(resolve, 25 * (attempt + 1)));
        }
      }
    } finally {
      if (handle) await handle.close().catch(() => undefined);
      await rm(temporary, { force: true }).catch(() => undefined);
    }
  }

  private filePath(): string {
    return path.join(this.options.userDataDirectory, "director-workers.json");
  }

  private async inGuard<T>(work: () => Promise<T>): Promise<T> {
    const next = this.guard.then(work, work);
    this.guard = next.then(() => undefined, () => undefined);
    return next;
  }

  private emit(): void {
    this.options.onChanged?.();
  }
}

export function registerDirectorWorkerIpc(options: {
  ipcMain: Pick<IpcMain, "handle">;
  requireTrustedWindow(event: IpcMainInvokeEvent): unknown;
  service: DirectorWorkerService;
}): void {
  options.ipcMain.handle(directorWorkerIpcChannels.list, async (event) => {
    options.requireTrustedWindow(event);
    return options.service.load();
  });
  options.ipcMain.handle(directorWorkerIpcChannels.startPlan, async (event, plan) => {
    options.requireTrustedWindow(event);
    const parsed = directorWorkerPlanSchema.parse(plan);
    await options.service.confirmPlan(parsed);
    return options.service.startPlan(parsed.id);
  });
  options.ipcMain.handle(directorWorkerIpcChannels.stop, async (event, request) => {
    options.requireTrustedWindow(event);
    const parsed = z.strictObject({ attemptId: z.string().min(1) }).parse(request);
    return options.service.stop(parsed.attemptId);
  });
  options.ipcMain.handle(directorWorkerIpcChannels.resume, async (event, request) => {
    options.requireTrustedWindow(event);
    const parsed = z.strictObject({ attemptId: z.string().min(1) }).parse(request);
    return options.service.resume(parsed.attemptId);
  });
  options.ipcMain.handle(directorWorkerIpcChannels.approve, async (event, request) => {
    options.requireTrustedWindow(event);
    const parsed = z.strictObject({
      approvalId: z.string().min(1),
      decision: z.enum(["approved", "denied"]),
    }).parse(request);
    return options.service.approve(parsed.approvalId, parsed.decision);
  });
}

function validatePlan(plan: DirectorWorkerPlan): void {
  const workers = new Map(plan.workers.map((worker) => [worker.workerId, worker]));
  if (workers.size !== plan.workers.length) throw new Error("Worker identifiers must be unique.");
  for (const worker of plan.workers) {
    for (const dependency of worker.dependencies) {
      if (!workers.has(dependency.workerId)) {
        throw new Error("A worker dependency names an unknown worker.");
      }
      const producer = workers.get(dependency.workerId)!;
      if (producer.ownerId !== dependency.ownerId ||
          producer.expectedSlot !== dependency.slot) {
        throw new Error("A worker dependency does not match its producer output.");
      }
    }
  }
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (id: string) => {
    if (visiting.has(id)) throw new Error("The worker plan contains a dependency cycle.");
    if (visited.has(id)) return;
    visiting.add(id);
    for (const dependency of workers.get(id)!.dependencies) visit(dependency.workerId);
    visiting.delete(id);
    visited.add(id);
  };
  for (const id of workers.keys()) visit(id);
}

function isActive(status: DirectorWorkerAttempt["status"]): boolean {
  return ["queued", "starting", "running", "needs-input", "stopping"].includes(status);
}

function now(): string {
  return new Date().toISOString();
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function savedClaim(value: string): DirectorBoardResourceClaim {
  const [access, ...parts] = value.split(":");
  return {
    id: parts.join(":"),
    access: access === "read" || access === "exclusive" ? access : "write",
  };
}

function permissionAction(request: unknown): string {
  if (!request || typeof request !== "object") return "Permit worker action";
  const value = request as Record<string, unknown>;
  return typeof value.intention === "string"
    ? value.intention
    : typeof value.fileName === "string"
      ? `Write ${value.fileName}`
      : `Permit ${typeof value.kind === "string" ? value.kind : "worker"} action`;
}


export function directorWorkerFirstAttemptId(planId: string, workerId: string): string {
  return `attempt-${sha256(`${planId}\0${workerId}`)}`;
}
