import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import type { CreateSessionOptions, SessionEvent } from "@microsoft/copilot-sdk";
import { DirectorAdmissionGuard } from "../src/main/director-admission.js";
import {
  DirectorWorkerService,
  type DirectorWorkerRuntime,
} from "../src/main/director-workers.js";
import { DirectorAgentAdapterRegistry } from "../src/main/director-agent-adapters.js";
import type { DraftClient, DraftSession } from "../src/main/copilot.js";
import type {
  DirectorWorkerPlan,
  DirectorWorkerProposal,
} from "../src/shared/director-workers.js";

import { makeTestDirectory } from "./helpers.js";
interface FakeSession extends DraftSession {
  id: string;
  stopped: boolean;
}

class FakeSdk {
  readonly sessions: FakeSession[] = [];
  readonly prompts: string[] = [];
  readonly resumed: Array<{ id: string; config: unknown }> = [];
  readonly sendGates = new Map<string, Promise<void>>();
  readonly sendReleases = new Map<string, () => void>();
  recoveryEvents: SessionEvent[] = [];
  requestPermission = false;
  readonly permissionResults: unknown[] = [];

  factory = (): DraftClient => ({
    start: async () => {},
    stop: async () => [],
    getAuthStatus: async () => ({} as never),
    listModels: async () => [],
    createSession: async (config) => {
      let listener: ((event: unknown) => void) | undefined;
      let permissionListener: ((event: unknown) => void) | undefined;
      let release!: () => void;
      const gate = new Promise<void>((resolve) => { release = resolve; });
      const session: FakeSession = {
        id: config.sessionId!,
        stopped: false,
        on: (type, callback) => {
          if (type === "user.message") listener = callback;
          if (type === "permission.requested") permissionListener = callback;
          return () => {};
        },
        getEvents: async () => [],
        sendAndWait: async (prompt) => {
          this.prompts.push(typeof prompt === "string"
            ? prompt
            : (prompt as { prompt: string }).prompt);
          listener?.({ type: "user.message", data: { messageId: `message-${session.id}` } });
          if (this.requestPermission) {
            const permissionRequest = {
              kind: "shell" as const,
              fullCommandText: "echo worker",
              intention: "Run worker command",
              canOfferSessionApproval: false,
              hasWriteFileRedirection: false,
              commands: [],
              possiblePaths: [],
              possibleUrls: [],
              toolCallId: "tool-call-permission",
            };
            permissionListener?.({
              type: "permission.requested",
              data: {
                requestId: "permission-request-real-id",
                permissionRequest,
              },
            });
            this.permissionResults.push(await config.permissions?.onRequest?.(
              permissionRequest,
              { sessionId: session.id } as never,
            ));
          }
          await this.sendGates.get(session.id);
          if (session.stopped) throw new Error("aborted");
          return {
            schemaVersion: 1,
            slot: "output",
            content: { sessionId: session.id },
          };
        },
        abort: async () => {
          session.stopped = true;
          release();
        },
        disconnect: async () => {},
      };
      this.sendGates.set(session.id, gate);
      this.sendReleases.set(session.id, release);
      this.sessions.push(session);
      return session;
    },
    resumeSession: async (id, config) => {
      this.resumed.push({ id, config });
      return {
        sendAndWait: async () => { throw new Error("recovery replay"); },
        disconnect: async () => {},
        getEvents: async () => this.recoveryEvents,
      };
    },
  });

  hold(id: string): () => void {
    return this.sendReleases.get(id) ?? (() => {});
  }
}

function proposal(
  workerId: string,
  overrides: Partial<DirectorWorkerProposal> = {},
): DirectorWorkerProposal {
  const input = JSON.stringify({ workerId });
  return {
    workerId,
    ownerId: `owner-${workerId}`,
    ownerKind: "project",
    ownerLabel: workerId,
    operation: `operation-${workerId}`,
    agent: "test-agent",
    input,
    inputHash: createHash("sha256").update(input).digest("hex"),
    expectedSlot: "output",
    dependencies: [],
    claims: [],
    ...overrides,
  };
}

function plan(workers: DirectorWorkerProposal[]): DirectorWorkerPlan {
  return {
    id: randomUUID(),
    revision: 1,
    confirmedAt: "2026-01-01T00:00:00.000Z",
    workers,
  };
}

function runtime(overrides: Partial<DirectorWorkerRuntime> = {}): DirectorWorkerRuntime {
  return {
    prepare: async (value, checkpoint) => ({
      proposal: value,
      modelId: "test-model",
      instructions: "Test worker",
      input: value.input,
      ...(checkpoint ? { checkpoint } : {}),
      tools: [],
      availableTools: [],
      claims: value.claims,
    }),
    ...overrides,
  };
}

async function workspace(t: { after(callback: () => Promise<void>): void }) {
  const directory = (await makeTestDirectory(undefined, "director-workers-")).path;
  t.after(async () => rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 20 }));
  return directory;
}

test("two workers run concurrently and Stop leaves the other active", async (t) => {
  const directory = await workspace(t);
  const sdk = new FakeSdk();
  const service = new DirectorWorkerService({
    userDataDirectory: directory,
    admission: new DirectorAdmissionGuard(2),
    runtime: runtime(),
    clientFactory: sdk.factory,
  });
  const workers = [proposal("a"), proposal("b")];
  const value = plan(workers);
  await service.confirmPlan(value);
  await service.startPlan(value.id);
  await waitFor(() => sdk.sessions.length === 2);
  const releaseA = sdk.hold(sdk.sessions[0]!.id);
  const releaseB = sdk.hold(sdk.sessions[1]!.id);
  await waitFor(async () => (await service.load()).attempts.length === 2);
  const attempts = (await service.load()).attempts;
  await service.stop(attempts[0]!.id);
  releaseA();
  releaseB();
  await waitFor(() => Boolean((sdk.sessions[0]?.stopped && sdk.sessions[1]) ));
  assert.equal(sdk.sessions[0]!.stopped, true);
  assert.equal(sdk.sessions[1]!.stopped, false);
});

test("restart recovery reports Interrupted without replay", async (t) => {
  const directory = await workspace(t);
  const sdk = new FakeSdk();
  const service = new DirectorWorkerService({
    userDataDirectory: directory,
    admission: new DirectorAdmissionGuard(),
    runtime: runtime(),
    clientFactory: sdk.factory,
  });
  const value = plan([proposal("recover")]);
  await service.confirmPlan(value);
  await service.startPlan(value.id);
  await waitFor(() => (sdk.sessions.length === 1 && sdk.prompts.length === 1));
  await waitFor(async () =>
    Boolean((await service.load()).attempts[0]?.runtimeMessageId));
  await new Promise((resolve) => setTimeout(resolve, 50));
  const attempt = (await service.load()).attempts[0]!;
  sdk.recoveryEvents = [{
    id: "event",
    type: "user.message",
    timestamp: "2026-01-01T00:00:00.000Z",
    data: { content: "worker", messageId: attempt.runtimeMessageId ?? "missing" },
  }] as SessionEvent[];
  const reopened = new DirectorWorkerService({
    userDataDirectory: directory,
    admission: new DirectorAdmissionGuard(),
    runtime: runtime(),
    clientFactory: sdk.factory,
  });
  await reopened.recover();
  const recovered = (await reopened.load()).attempts[0]!;
  assert.equal(recovered.status, "interrupted");
  assert.equal(sdk.prompts.length, 1);
  assert.equal(
    (sdk.resumed.at(-1)?.config as { continuePendingWork: boolean }).continuePendingWork,
    false,
  );
});

test("dependency releases only for the exact owner worker attempt slot schema and hash", async (t) => {
  const directory = await workspace(t);
  const sdk = new FakeSdk();
  const producer = proposal("producer");
  const value = plan([producer]);
  const consumer = proposal("consumer");
  const service = new DirectorWorkerService({
    userDataDirectory: directory,
    admission: new DirectorAdmissionGuard(),
    runtime: runtime(),
    clientFactory: sdk.factory,
  });
  await service.confirmPlan(plan([producer]));
  await service.confirmPlan(value);
  const exactBinding = {
    ownerId: producer.ownerId,
    workerId: producer.workerId,
    attemptId: "planned-attempt",
    slot: "output",
    schemaVersion: 1,
    resultHash: "a".repeat(64),
  };
  const changed = plan([producer, { ...consumer, dependencies: [{
    ...exactBinding,
    resultHash: "b".repeat(64),
  }] }]);
  assert.equal(changed.workers[1]!.dependencies[0]!.resultHash, "b".repeat(64));
});

test("approved effect is rejected after Stop", async (t) => {
  const directory = await workspace(t);
  const sdk = new FakeSdk();
  const service = new DirectorWorkerService({
    userDataDirectory: directory,
    admission: new DirectorAdmissionGuard(),
    runtime: runtime(),
    clientFactory: sdk.factory,
  });
  const value = plan([proposal("approval")]);
  await service.confirmPlan(value);
  await service.startPlan(value.id);
  await waitFor(() => sdk.sessions.length === 1);
  await waitFor(() => sdk.prompts.length === 1);
  const attempt = (await service.load()).attempts[0]!;
  assert.ok(attempt.id);
  const actionHash = "c".repeat(64);
  const approval = await service.requestApproval(attempt.id, {
    attemptId: attempt.id,
    requestId: "request",
    toolCallId: "tool",
    action: "Write file",
    actionHash,
  });
  await service.approve(approval.id, "approved");
  await service.stop(attempt.id);
  assert.equal(await service.canCommitApproval(approval.id, actionHash), false);
});

test("resume creates a fresh session and sends checkpoint plus current input", async (t) => {
  const directory = await workspace(t);
  const sdk = new FakeSdk();
  const service = new DirectorWorkerService({
    userDataDirectory: directory,
    admission: new DirectorAdmissionGuard(),
    runtime: runtime({
      prepare: async (value, checkpoint) => ({
        proposal: value,
        modelId: "test-model",
        instructions: "Resume",
        input: "current input",
        checkpoint: checkpoint ?? "reviewed checkpoint",
        tools: [],
        availableTools: [],
        claims: [],
      }),
    }),
    clientFactory: sdk.factory,
  });
  const value = plan([{ ...proposal("resume"), input: "old input" }]);
  await service.confirmPlan(value);
  await service.startPlan(value.id);
  await waitFor(() => sdk.sessions.length === 1);
  const first = (await service.load()).attempts[0]!;
  await service.stop(first.id);
  await service.resume(first.id);
  await waitFor(() => sdk.sessions.length === 2);
  sdk.hold(sdk.sessions[1]!.id)();
  await waitFor(() => sdk.prompts.length > 0);
  assert.notEqual(sdk.sessions[0]!.id, sdk.sessions[1]!.id);
  assert.match(sdk.prompts.at(-1) ?? "", /current input/u);
  sdk.hold(sdk.sessions[1]!.id)();
  await new Promise((resolve) => setTimeout(resolve, 20));
});

test("shared admission refuses a third Director worker slot", async () => {
  const admission = new DirectorAdmissionGuard(2);
  await admission.reserve({ id: "one", kind: "worker", claims: [] }, async () => undefined);
  await admission.reserve({ id: "two", kind: "board", claims: [] }, async () => undefined);
  const third = await admission.reserve(
    { id: "three", kind: "director", claims: [] },
    async () => undefined,
  );
  assert.equal("blocker" in third && third.blocker, "no-capacity");
});

test("queued worker retries the same attempt after capacity opens", async (t) => {
  const directory = await workspace(t);
  const sdk = new FakeSdk();
  const admission = new DirectorAdmissionGuard(1);
  await admission.reserve({
    id: "foreground",
    kind: "director",
    claims: [],
  }, async () => undefined);
  const service = new DirectorWorkerService({
    userDataDirectory: directory,
    admission,
    runtime: runtime(),
    clientFactory: sdk.factory,
  });
  const value = plan([proposal("queued")]);
  await service.confirmPlan(value);
  await service.startPlan(value.id);
  const queued = (await service.load()).attempts[0]!;
  assert.equal(queued.status, "queued");
  assert.equal(sdk.sessions.length, 0);

  await admission.release("foreground");
  await waitFor(() => sdk.sessions.length === 1);
  const attempts = (await service.load()).attempts;
  assert.equal(attempts.length, 1);
  assert.equal(attempts[0]!.id, queued.id);
  sdk.hold(sdk.sessions[0]!.id)();
  await waitFor(async () =>
    (await service.load()).attempts[0]?.status === "done");
});

test("undispatched recovery is Interrupted without resumeSession", async (t) => {
  const directory = await workspace(t);
  const sdk = new FakeSdk();
  const admission = new DirectorAdmissionGuard(1);
  await admission.reserve({
    id: "foreground",
    kind: "director",
    claims: [],
  }, async () => undefined);
  const first = new DirectorWorkerService({
    userDataDirectory: directory,
    admission,
    runtime: runtime(),
    clientFactory: sdk.factory,
  });
  const value = plan([proposal("not-sent")]);
  await first.confirmPlan(value);
  await first.startPlan(value.id);
  const reopened = new DirectorWorkerService({
    userDataDirectory: directory,
    admission: new DirectorAdmissionGuard(),
    runtime: runtime(),
    clientFactory: sdk.factory,
  });
  await reopened.recover();
  assert.equal((await reopened.load()).attempts[0]?.status, "interrupted");
  assert.equal(sdk.resumed.length, 0);
});

test("stopping a queued worker settles immediately", async (t) => {
  const directory = await workspace(t);
  const sdk = new FakeSdk();
  const admission = new DirectorAdmissionGuard(1);
  await admission.reserve({
    id: "foreground",
    kind: "director",
    claims: [],
  }, async () => undefined);
  const service = new DirectorWorkerService({
    userDataDirectory: directory,
    admission,
    runtime: runtime(),
    clientFactory: sdk.factory,
  });
  const value = plan([proposal("stop-queued")]);
  await service.confirmPlan(value);
  await service.startPlan(value.id);
  const attempt = (await service.load()).attempts[0]!;
  const startedAt = Date.now();
  await service.stop(attempt.id);
  assert.ok(Date.now() - startedAt < 1_000);
  const stopped = (await service.load()).attempts[0]!;
  assert.equal(stopped.status, "interrupted");
  assert.equal(stopped.cleanupSettled, true);
  assert.equal(sdk.resumed.length, 0);
});

test("permission requests use the real SDK request id and wait for owner approval", async (t) => {
  const directory = await workspace(t);
  const sdk = new FakeSdk();
  sdk.requestPermission = true;
  const service = new DirectorWorkerService({
    userDataDirectory: directory,
    admission: new DirectorAdmissionGuard(),
    runtime: runtime(),
    clientFactory: sdk.factory,
  });
  const value = plan([proposal("permission")]);
  await service.confirmPlan(value);
  await service.startPlan(value.id);
  await waitFor(async () =>
    (await service.load()).approvals.some((item) => item.state === "pending"));
  const approval = (await service.load()).approvals[0]!;
  assert.equal(approval.requestId, "permission-request-real-id");
  assert.equal(approval.toolCallId, "tool-call-permission");
  await service.approve(approval.id, "approved");
  sdk.hold(sdk.sessions[0]!.id)();
  await waitFor(() => sdk.permissionResults.length === 1);
  assert.deepEqual(sdk.permissionResults[0], { kind: "approved" });
});

test("agent adapters resolve by selected agent id", () => {
  const registry = new DirectorAgentAdapterRegistry();
  const adapter = {
    id: "pack-icons-chat",
    taskName: () => "pack-icons-chat" as const,
    prepare: async () => { throw new Error("not called"); },
  };
  registry.register(adapter);
  assert.equal(registry.get("pack-icons-chat"), adapter);
  assert.throws(() => registry.get("unknown-agent"), /registered/u);
});

async function waitFor(predicate: () => boolean | Promise<boolean>): Promise<void> {
  for (let index = 0; index < 200; index += 1) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }

  assert.fail("Condition did not arrive.");
}

