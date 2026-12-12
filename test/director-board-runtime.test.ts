import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { DirectorBoardQueue } from "../src/main/director-board.js";
import { DirectorBoardStore } from "../src/main/director-board-store.js";
import { ProjectBoardRuntime } from "../src/main/director-board-runtime.js";
import { ProjectStore } from "../src/main/project-store.js";
import type { DraftClient, DraftClientFactory, DraftSession } from "../src/main/copilot.js";
import type { SessionEvent } from "@microsoft/copilot-sdk";
import { sampleProject, makeTestDirectory } from "./helpers.js";

interface FakeBehavior {
  results: unknown[];
  prompts: string[];
  disconnectErrors: Error[];
  stopErrors: Error[][];
  createError?: Error | undefined;
  startError?: Error | undefined;
  resumeEvents?: SessionEvent[] | undefined;
  sendError?: Error | undefined;
}

function fakeFactory(behavior: FakeBehavior): DraftClientFactory {
  return () => {
    const client: DraftClient = {
      async start() {
        if (behavior.startError) throw behavior.startError;
      },
      async stop() {
        return behavior.stopErrors.shift() ?? [];
      },
      async getAuthStatus() { return {} as never; },
      async listModels() { return []; },
      async createSession(config) {
        if (behavior.createError) throw behavior.createError;
        const result = behavior.results.shift();
        const session: DraftSession = {
          async sendAndWait(prompt, schema) {
            behavior.prompts.push(String(prompt));
            if (behavior.sendError) throw behavior.sendError;
            return schema.parse(result);
          },
          async disconnect() {
            const error = behavior.disconnectErrors.shift();
            if (error) throw error;
          },
          abort: async () => undefined,
        };
        return session;
      },
      async resumeSession(sessionId) {
        return {
          async sendAndWait() { throw new Error("Recovery must not send."); },
          async disconnect() {
            const error = behavior.disconnectErrors.shift();
            if (error) throw error;
          },
          agentTaskSession: {
            sessionId,
            rpc: {} as never,
            getEvents: async () => behavior.resumeEvents ?? [],
          },
        } as DraftSession;
      },
    };
    return client;
  };
}

async function workspace(t: { after(callback: () => Promise<void>): void }) {
  await mkdir("test-artifacts", { recursive: true });
  const directory = (await makeTestDirectory(undefined, "director-board-runtime-")).path;
  t.after(async () => { await rm(directory, { recursive: true, force: true }); });
  return directory;
}

async function project(t: { after(callback: () => Promise<void>): void }) {
  const root = await workspace(t);
  const projectDirectory = path.join(root, "Project");
  await mkdir(projectDirectory);
  const value = sampleProject();
  value.id = "project-runtime";
  value.defaultEditionId = value.editions[0]!.id;
  const store = new ProjectStore();
  await store.create(projectDirectory, value);
  return { root, projectDirectory, store, value };
}

function runtime(
  root: string,
  store: ProjectStore,
  factory: DraftClientFactory,
  authorizeStart?: () => Promise<void>,
): ProjectBoardRuntime {
  return new ProjectBoardRuntime({
    userDataDirectory: root,
    projectStore: store,
    clientFactory: factory,
    model: async () => ({ modelId: "test-model" }),
    ...(authorizeStart ? { authorizeStart: async () => authorizeStart() } : {}),
  });
}

function enqueue(operation: "draft-narration" | "draft-captions", extra = {}) {
  return {
    actionId: randomUUID(),
    ownerId: "project-runtime",
    editionId: "edition",
    operation,
    title: operation === "draft-narration" ? "Draft narration" : "Add captions",
    ...extra,
  };
}

test("caption dispatch uses the exact bound narration output", async (t) => {
  const { root, store, value } = await project(t);
  const narration = {
    cues: [{ id: "cue-b", narration: "Narration B", actions: [], componentRef: null }],
  };
  const behavior: FakeBehavior = {
    results: [narration, { captions: [{ cueId: "cue-b", text: "Caption B" }] }],
    prompts: [],
    disconnectErrors: [],
    stopErrors: [[], []],
  };
  const board = new DirectorBoardQueue({
    store: new DirectorBoardStore(root),
    runtime: runtime(root, store, fakeFactory(behavior)),
  });
  const producer = await board.enqueue({
    ...enqueue("draft-narration"),
    editionId: value.editions[0]!.id,
  });
  const producerTicket = producer.snapshot.tickets[0]!;
  const started = await board.start({
    actionId: randomUUID(),
    ownerId: producerTicket.owner.id,
    ticketId: producerTicket.id,
    expectedRevision: producerTicket.revision,
    frozenInputId: producerTicket.frozenInput.id,
  });
  await waitFor(async () => (await board.list()).runs[0]?.state === "completed");
  const dependent = await board.enqueue({
    ...enqueue("draft-captions"),
    editionId: value.editions[0]!.id,
    dependency: {
      producerRunId: started.runId!,
      outputRef: `director-result:${started.runId}`,
    },
  });
  const dependentTicket = dependent.snapshot.tickets.at(-1)!;
  await board.start({
    actionId: randomUUID(),
    ownerId: dependentTicket.owner.id,
    ticketId: dependentTicket.id,
    expectedRevision: dependentTicket.revision,
    frozenInputId: dependentTicket.frozenInput.id,
  });
  await waitFor(async () => behavior.prompts.length === 2);
  assert.match(behavior.prompts[1]!, /Narration B/u);
  assert.doesNotMatch(behavior.prompts[1]!, /Narration A/u);
  await waitFor(async () =>
    (await board.list()).runs.every((run) => run.state === "completed"));
});

test("start and create failures remain unknown when cleanup is unresolved", async (t) => {
  const { root, store, value } = await project(t);
  const behavior: FakeBehavior = {
    results: [],
    prompts: [],
    disconnectErrors: [],
    stopErrors: [[new Error("runtime still owned")]],
    createError: new Error("create failed"),
  };
  const board = new DirectorBoardQueue({
    store: new DirectorBoardStore(root),
    runtime: runtime(root, store, fakeFactory(behavior)),
  });
  const queued = await board.enqueue({
    ...enqueue("draft-narration"),
    editionId: value.editions[0]!.id,
  });
  const ticket = queued.snapshot.tickets[0]!;
  const result = await board.start({
    actionId: randomUUID(),
    ownerId: ticket.owner.id,
    ticketId: ticket.id,
    expectedRevision: ticket.revision,
    frozenInputId: ticket.frozenInput.id,
  });
  await waitFor(async () => (await board.list()).runs[0]?.state === "unknown");
  const run = (await board.list()).runs[0]!;
  assert.equal(result.outcome, "started");
  assert.equal(run.state, "unknown");
  assert.match(run.cleanupError ?? "", /Runtime stop failed/u);
});

test("send rejection before acknowledgement releases the Project lock and run slot", async (t) => {
  const { root, store, value } = await project(t);
  const behavior: FakeBehavior = {
    results: [],
    prompts: [],
    disconnectErrors: [],
    stopErrors: [[]],
    sendError: new Error("transport failed before acknowledgement"),
  };
  const board = new DirectorBoardQueue({
    store: new DirectorBoardStore(root),
    runtime: runtime(root, store, fakeFactory(behavior)),
  });
  const first = await board.enqueue({
    ...enqueue("draft-narration"),
    editionId: value.editions[0]!.id,
  });
  const ticket = first.snapshot.tickets[0]!;
  await board.start({
    actionId: randomUUID(),
    ownerId: ticket.owner.id,
    ticketId: ticket.id,
    expectedRevision: ticket.revision,
    frozenInputId: ticket.frozenInput.id,
  });
  await waitFor(async () => (await board.list()).runs[0]?.state === "unknown");
  const next = board.enqueue({
    ...enqueue("draft-narration"),
    editionId: value.editions[0]!.id,
  });
  await within(next, 500);
  assert.equal((await board.list()).runs.length, 1);
});

test("started commit waits outside the Project write lock", async (t) => {
  const { root, store, value } = await project(t);
  const behavior: FakeBehavior = {
    results: [{
      cues: [{ id: "cue", narration: "Narration", actions: [], componentRef: null }],
    }],
    prompts: [],
    disconnectErrors: [],
    stopErrors: [[]],
  };
  let authorizationCalls = 0;
  let releaseDispatch!: () => void;
  let dispatchEntered!: () => void;
  const entered = new Promise<void>((resolve) => { dispatchEntered = resolve; });
  const release = new Promise<void>((resolve) => { releaseDispatch = resolve; });
  const adapter = runtime(root, store, fakeFactory(behavior), async () => {
    authorizationCalls += 1;
    if (authorizationCalls === 2) {
      dispatchEntered();
      await release;
    }
  });
  const board = new DirectorBoardQueue({
    store: new DirectorBoardStore(root),
    runtime: adapter,
  });
  const queued = await board.enqueue({
    ...enqueue("draft-narration"),
    editionId: value.editions[0]!.id,
  });
  const ticket = queued.snapshot.tickets[0]!;
  await board.start({
    actionId: randomUUID(),
    ownerId: ticket.owner.id,
    ticketId: ticket.id,
    expectedRevision: ticket.revision,
    frozenInputId: ticket.frozenInput.id,
  });
  await entered;
  const enqueueNext = board.enqueue({
    ...enqueue("draft-narration"),
    editionId: value.editions[0]!.id,
  });
  releaseDispatch();
  const enqueued = await within(enqueueNext, 500);
  await waitFor(async () =>
    (await board.list()).runs[0]?.state === "completed");
  assert.equal(enqueued.snapshot.tickets.length, 2);
});

test("completed journal data does not release claims without exact idle recovery", async (t) => {
  const { root, store, value } = await project(t);
  const behavior: FakeBehavior = {
    results: [{
      cues: [{ id: "cue-b", narration: "Narration B", actions: [], componentRef: null }],
    }],
    prompts: [],
    disconnectErrors: [new Error("disconnect failed")],
    stopErrors: [[], []],
  };
  const first = new DirectorBoardQueue({
    store: new DirectorBoardStore(root),
    runtime: runtime(root, store, fakeFactory(behavior)),
  });
  const queued = await first.enqueue({
    ...enqueue("draft-narration"),
    editionId: value.editions[0]!.id,
  });
  const ticket = queued.snapshot.tickets[0]!;
  await first.start({
    actionId: randomUUID(),
    ownerId: ticket.owner.id,
    ticketId: ticket.id,
    expectedRevision: ticket.revision,
    frozenInputId: ticket.frozenInput.id,
  });
  await waitFor(async () => (await first.list()).runs[0]?.state === "unknown");
  const reopenedStore = new ProjectStore();
  await reopenedStore.open(path.join(root, "Project", "demo.yaml"));
  const resumed = new DirectorBoardQueue({
    store: new DirectorBoardStore(root),
    runtime: runtime(root, reopenedStore, fakeFactory({
      results: [],
      prompts: [],
      disconnectErrors: [],
      stopErrors: [[]],
    })),
  });
  await resumed.recover();
  assert.equal((await resumed.list()).runs[0]?.state, "unknown");
});

test("recovery reconciles exact originating output only after terminal idle", async (t) => {
  const { root, store, value } = await project(t);
  const narration = {
    cues: [{ id: "cue-b", narration: "Narration B", actions: [], componentRef: null }],
  };
  const initialBehavior: FakeBehavior = {
    results: [narration],
    prompts: [],
    disconnectErrors: [new Error("disconnect failed")],
    stopErrors: [[], []],
  };
  const first = new DirectorBoardQueue({
    store: new DirectorBoardStore(root),
    runtime: runtime(root, store, fakeFactory(initialBehavior)),
  });
  const queued = await first.enqueue({
    ...enqueue("draft-narration"),
    editionId: value.editions[0]!.id,
  });
  const ticket = queued.snapshot.tickets[0]!;
  await first.start({
    actionId: randomUUID(),
    ownerId: ticket.owner.id,
    ticketId: ticket.id,
    expectedRevision: ticket.revision,
    frozenInputId: ticket.frozenInput.id,
  });
  await waitFor(async () => (await first.list()).runs[0]?.state === "unknown");
  const savedRun = (await first.list()).runs[0]!;
  const events = [
    {
      id: savedRun.runtimeMessageId,
      type: "user.message",
      timestamp: "2026-01-01T10:00:00.000Z",
      data: { content: "draft" },
    },
    {
      id: "foreign",
      type: "assistant.message",
      timestamp: "2026-01-01T10:00:01.000Z",
      data: { content: JSON.stringify({ cues: [] }), originatingMessageId: "foreign-message" },
    },
    {
      id: "exact",
      type: "assistant.message",
      timestamp: "2026-01-01T10:00:02.000Z",
      data: { content: JSON.stringify(narration), originatingMessageId: savedRun.runtimeMessageId },
    },
    {
      id: "idle",
      type: "session.idle",
      timestamp: "2026-01-01T10:00:03.000Z",
      data: { aborted: false },
    },
  ] as SessionEvent[];
  const reopened = new ProjectStore();
  await reopened.open(path.join(root, "Project", "demo.yaml"));
  const resumed = new DirectorBoardQueue({
    store: new DirectorBoardStore(root),
    runtime: runtime(root, reopened, fakeFactory({
      results: [],
      prompts: [],
      resumeEvents: events,
      disconnectErrors: [],
      stopErrors: [[]],
    })),
  });
  await resumed.recover();
  const run = (await resumed.list()).runs[0]!;
  assert.equal(run.state, "completed");
  assert.ok(run.resultHash);
});

test("real Project reopen keeps owner epoch stable and fresh review preserves the ticket", async (t) => {
  const { root, store, value, projectDirectory } = await project(t);
  const behavior: FakeBehavior = {
    results: [],
    prompts: [],
    disconnectErrors: [],
    stopErrors: [],
  };
  const board = new DirectorBoardQueue({
    store: new DirectorBoardStore(root),
    runtime: runtime(root, store, fakeFactory(behavior)),
  });
  const queued = await board.enqueue({
    ...enqueue("draft-narration"),
    editionId: value.editions[0]!.id,
  });
  const original = queued.snapshot.tickets[0]!;
  store.closeIfCurrentPath(path.join(projectDirectory, "demo.yaml"));
  await store.open(path.join(projectDirectory, "demo.yaml"));
  const reopened = await board.list();
  assert.notEqual(reopened.tickets[0]!.blocker?.code, "owner-changed");

  const projectValue = store.getSavedProject();
  projectValue.name = "Reviewed name";
  await store.save(projectValue, store.getOpenProjectContext().version);
  const stale = (await board.list()).tickets[0]!;
  assert.equal(stale.blocker?.code, "input-changed");
  const reviewed = await board.review({
    actionId: randomUUID(),
    ownerId: stale.owner.id,
    ticketId: stale.id,
    editionId: stale.editionId,
    expectedRevision: stale.revision,
  });
  assert.equal(reviewed.snapshot.tickets[0]!.id, original.id);
  assert.equal(reviewed.snapshot.tickets[0]!.creationOrder, original.creationOrder);
  assert.equal(reviewed.snapshot.tickets[0]!.owner.epoch, original.owner.epoch);
  assert.equal(reviewed.snapshot.tickets[0]!.wait, undefined);
});

test("fresh review never queues a terminal ticket", async (t) => {
  const { root, store, value } = await project(t);
  const behavior: FakeBehavior = {
    results: [{
      cues: [{ id: "cue", narration: "Narration", actions: [], componentRef: null }],
    }],
    prompts: [],
    disconnectErrors: [],
    stopErrors: [[]],
  };
  const board = new DirectorBoardQueue({
    store: new DirectorBoardStore(root),
    runtime: runtime(root, store, fakeFactory(behavior)),
  });
  const queued = await board.enqueue({
    ...enqueue("draft-narration"),
    editionId: value.editions[0]!.id,
  });
  const ticket = queued.snapshot.tickets[0]!;
  await board.start({
    actionId: randomUUID(),
    ownerId: ticket.owner.id,
    ticketId: ticket.id,
    expectedRevision: ticket.revision,
    frozenInputId: ticket.frozenInput.id,
  });
  await waitFor(async () => (await board.list()).runs[0]?.state === "completed");
  const terminal = (await board.list()).tickets[0]!;
  await assert.rejects(board.review({
    actionId: randomUUID(),
    ownerId: terminal.owner.id,
    ticketId: terminal.id,
    editionId: terminal.editionId,
    expectedRevision: terminal.revision,
  }), /explicit restart/u);
  assert.equal((await board.list()).tickets[0]!.runState, "completed");
});

async function waitFor(check: () => Promise<boolean>): Promise<void> {
  for (let index = 0; index < 200; index += 1) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail("The expected Task board state did not arrive.");
}

async function within<T>(promise: Promise<T>, milliseconds: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("Operation timed out.")), milliseconds);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
