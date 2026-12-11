import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import type { IpcMainInvokeEvent } from "electron";
import {
  DirectorBoardQueue,
  type DirectorBoardAdmission,
  type DirectorBoardDispatch,
  type DirectorBoardPreparedOwner,
  type DirectorBoardRuntimeAdapter,
} from "../src/main/director-board.js";
import { registerDirectorBoardIpc } from "../src/main/director-board-ipc.js";
import { DirectorBoardStore } from "../src/main/director-board-store.js";
import {
  directorBoardIpcChannels,
  type DirectorBoardEnqueueRequest,
  type DirectorBoardRun,
  type DirectorBoardStartRequest,
} from "../src/shared/director-board.js";
import type { DirectorBoardRecord, DirectorBoardRunRecord } from "../src/main/director-board-store.js";
import { makeTestDirectory } from "./helpers.js";

type RuntimeTerminal = {
  outcome: "completed" | "failed" | "interrupted";
  result?: unknown;
  error?: string;
};

class RecordingRuntime implements DirectorBoardRuntimeAdapter {
  readyValue = true;
  maxCapacity = 2;
  stopOutcome: "stopped" | "failed" | "not-found" = "stopped";
  stopGate?: Promise<void>;
  admission: DirectorBoardAdmission = { claims: [] };
  readonly starts: DirectorBoardDispatch[] = [];
  readonly stopped: string[] = [];
  readonly recovered: string[] = [];
  readonly applies: string[] = [];
  readonly recoverOutcome = new Map<string, "running" | "completed" | "failed" | "interrupted" | "unknown">();
  private readonly terminals = new Map<string, (value: RuntimeTerminal) => void>();

  ready(): boolean { return this.readyValue; }
  capacity(): number { return this.maxCapacity; }

  async prepare(request: DirectorBoardEnqueueRequest): Promise<DirectorBoardPreparedOwner> {
    const content = JSON.stringify({
      operation: request.operation,
      editionId: request.editionId,
      reviewed: 1,
    });
    return {
      owner: {
        id: request.ownerId,
        kind: "project",
        label: request.ownerId,
        routeKey: `project:${request.ownerId}`,
        epoch: `${request.ownerId}:epoch`,
      },
      input: {
        id: randomUUID(),
        ownerId: request.ownerId,
        ownerEpoch: `${request.ownerId}:epoch`,
        editionId: request.editionId,
        projectVersion: "version-1",
        packPins: [{ packId: "pack-a", packVersion: "1.0.0" }],
        operation: request.operation,
        hash: "a".repeat(64),
        reviewedAt: "2026-01-01T10:00:00.000Z",
        inputRef: `director-input:${randomUUID()}`,
        ...(request.dependency ? { dependency: request.dependency } : {}),
      },
    };
  }

  async admit(ticket: DirectorBoardRecord, _active: readonly DirectorBoardRunRecord[]) {
    return {
      ...structuredClone(this.admission),
      ...(ticket.frozenInput.dependency
        ? { dependencyOutputHash: "b".repeat(64) }
        : {}),
    };
  }

  dispatch(request: DirectorBoardDispatch): Promise<RuntimeTerminal> {
    this.starts.push(request);
    void request.onStarted(`message-${request.run.id}`);
    return new Promise((resolve) => this.terminals.set(request.run.id, (outcome) => {
      const persist = outcome.outcome === "completed"
        ? request.onResult(`director-result:${request.run.id}`, "b".repeat(64))
        : Promise.resolve();
      void persist.then(() => resolve(outcome));
    }));
  }

  async details(run: DirectorBoardRunRecord, ticket: DirectorBoardRecord) {
    return {
      runId: run.id,
      ownerId: run.ownerId,
      operation: ticket.operation,
      input: { ref: ticket.frozenInput.inputRef, hash: ticket.frozenInput.hash },
      ...(run.resultRef ? {
        result: {
          ref: run.resultRef,
          hash: run.resultHash!,
          value: { review: true },
        },
      } : {}),
    };
  }

  async apply(run: DirectorBoardRunRecord): Promise<void> {
    this.applies.push(run.id);
  }

  async stop(run: DirectorBoardRunRecord) {
    this.stopped.push(run.id);
    await this.stopGate;
    if (this.stopOutcome !== "stopped") return this.stopOutcome;
    const terminal = this.terminals.get(run.id);
    if (!terminal) return "not-found" as const;
    terminal({ outcome: "interrupted" });
    this.terminals.delete(run.id);
    return "stopped" as const;
  }

  finish(runId: string, outcome: RuntimeTerminal): void {
    this.terminals.get(runId)?.(outcome);
    this.terminals.delete(runId);
  }

  async recover(run: DirectorBoardRunRecord) {
    this.recovered.push(run.id);
    return { outcome: this.recoverOutcome.get(run.id) ?? "unknown" as const };
  }
}

async function workspace(t: { after(callback: () => Promise<void>): void }) {
  await mkdir("test-artifacts", { recursive: true });
  const directory = (await makeTestDirectory(undefined, "director-board-")).path;
  t.after(async () => { await rm(directory, { recursive: true, force: true }); });
  return directory;
}

function enqueue(
  ownerId = "project-a",
  operation: DirectorBoardEnqueueRequest["operation"] = "draft-narration",
  actionId = randomUUID(),
): DirectorBoardEnqueueRequest {
  return {
    actionId,
    ownerId,
    editionId: "edition-a",
    operation,
    title: operation === "draft-narration" ? "Draft narration" : "Add captions",
  };
}

function startRequest(
  result: Awaited<ReturnType<DirectorBoardQueue["enqueue"]>>,
  actionId: string = randomUUID(),
): DirectorBoardStartRequest {
  const ticket = result.snapshot.tickets.find((item) => item.id === result.snapshot.tickets.at(-1)?.id)!;
  return {
    actionId,
    ownerId: ticket.owner.id,
    ticketId: ticket.id,
    expectedRevision: ticket.revision,
    frozenInputId: ticket.frozenInput.id,
  };
}

async function waitFor(
  predicate: () => boolean | Promise<boolean>,
  message = "condition did not become true",
): Promise<void> {
  for (let index = 0; index < 100; index += 1) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail(message);
}

test("list is read-only and creates no ticket or store file", async (t) => {
  const directory = await workspace(t);
  const queue = new DirectorBoardQueue({
    store: new DirectorBoardStore(directory),
    runtime: new RecordingRuntime(),
  });
  const board = await queue.list();
  assert.deepEqual(board.tickets, []);
  await assert.rejects(access(path.join(directory, "director-board.json")), /ENOENT/u);
});

test("explicit enqueue survives reopen and supports exact action deduplication", async (t) => {
  const directory = await workspace(t);
  const runtime = new RecordingRuntime();
  const queue = new DirectorBoardQueue({ store: new DirectorBoardStore(directory), runtime });
  const request = enqueue();
  const first = await queue.enqueue(request);
  const repeated = await queue.enqueue(request);
  assert.equal(first.snapshot.tickets.length, 1);
  assert.equal(repeated.outcome, "queued");
  const reopened = new DirectorBoardQueue({
    store: new DirectorBoardStore(directory),
    runtime: new RecordingRuntime(),
  });
  const board = await reopened.list();
  assert.equal(board.tickets.length, 1);
  assert.equal(board.tickets[0]!.owner.id, "project-a");
  assert.equal(board.tickets[0]!.operation, "draft-narration");
});

test("same-Project starts overlap with distinct sessions and Stop is run-specific", async (t) => {
  const directory = await workspace(t);
  const runtime = new RecordingRuntime();
  const queue = new DirectorBoardQueue({
    store: new DirectorBoardStore(directory),
    runtime,
  });
  const narration = await queue.enqueue(enqueue("project-a", "draft-narration"));
  const captions = await queue.enqueue(enqueue("project-a", "draft-captions"));
  const narrationStart = await queue.start(startRequest(narration));
  const captionsStart = await queue.start(startRequest(captions));
  await waitFor(() => runtime.starts.length === 2);
  assert.equal(narrationStart.outcome, "started");
  assert.equal(captionsStart.outcome, "started");
  assert.notEqual(narrationStart.runId, captionsStart.runId);
  const sessions = runtime.starts.map((item) => item.run.runtimeSessionId);
  assert.equal(new Set(sessions).size, 2);
  assert.equal((await queue.list()).runs.filter((run) => run.state !== "completed").length, 2);
  for (const activeTicket of (await queue.list()).tickets.filter((item) =>
    item.runState === "starting" || item.runState === "running")) {
    assert.equal(activeTicket.eligible, false);
    assert.equal(activeTicket.blocker, undefined);
  }

  const stop = await queue.stop({
    actionId: randomUUID(),
    ownerId: "project-a",
    runId: captionsStart.runId!,
    expectedRunState: "running",
  });
  assert.equal(stop.outcome, "stopped");
  const interrupted = (await queue.list()).tickets.find((item) =>
    item.operation === "draft-captions")!;
  assert.equal(interrupted.eligible, false);
  assert.equal(interrupted.blocker, undefined);
  assert.deepEqual(runtime.stopped, [captionsStart.runId]);
  const afterStop = await queue.list();
  assert.equal(afterStop.runs.find((run) => run.id === narrationStart.runId)?.state, "running");
  runtime.finish(narrationStart.runId!, { outcome: "completed", result: { cues: [] } });
  let completed = false;
  for (let index = 0; index < 100; index += 1) {
    completed = (await queue.list()).runs.find((run) => run.id === narrationStart.runId)
      ?.state === "completed";
    if (completed) break;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(completed, true);
});

test("queued tickets without admission evidence fail closed with an explicit blocker", async (t) => {
  const directory = await workspace(t);
  const runtime = new RecordingRuntime();
  runtime.readyValue = false;
  const queue = new DirectorBoardQueue({
    store: new DirectorBoardStore(directory),
    runtime,
  });
  await queue.enqueue(enqueue());
  const ticket = (await queue.list()).tickets[0]!;
  assert.equal(ticket.runState, "queued");
  assert.equal(ticket.canStart, false);
  assert.equal(ticket.eligible, false);
  assert.equal(ticket.blocker?.code, "runtime-unavailable");
  assert.equal(
    ticket.blocker?.message,
    "The isolated Project runtime is unavailable.",
  );
});

test("last slot and exclusive claims produce explicit blockers", async (t) => {
  const directory = await workspace(t);
  const runtime = new RecordingRuntime();
  runtime.maxCapacity = 1;
  const queue = new DirectorBoardQueue({
    store: new DirectorBoardStore(directory),
    runtime,
  });
  const one = await queue.enqueue(enqueue("project-a"));
  const two = await queue.enqueue(enqueue("project-a", "draft-captions"));
  await queue.start(startRequest(one));
  const blocked = await queue.start(startRequest(two));
  assert.equal(blocked.outcome, "blocked");
  assert.equal(blocked.blocker?.code, "no-capacity");
  assert.equal(runtime.starts.length, 1);

  runtime.admission = {
    claims: [{ id: "capture:shared", access: "exclusive" }],
  };
  const secondRuntime = new RecordingRuntime();
  secondRuntime.admission = runtime.admission;
  const secondQueue = new DirectorBoardQueue({
    store: new DirectorBoardStore(path.join(directory, "claims")),
    runtime: secondRuntime,
  });
  const firstClaim = await secondQueue.enqueue(enqueue());
  const secondClaim = await secondQueue.enqueue(enqueue("project-b"));
  await secondQueue.start(startRequest(firstClaim));
  const conflict = await secondQueue.start(startRequest(secondClaim));
  assert.equal(conflict.blocker?.code, "claim-conflict");
});

test("foreground physical claims and unknown resource claims block admission", async (t) => {
  const directory = await workspace(t);
  const runtime = new RecordingRuntime();
  runtime.admission = {
    claims: [{ id: "project-file:C:\\demo\\demo.yaml", access: "read" }],
  };
  const externalClaims: { id: string; access: "write" | "exclusive" | "read"; unknown?: true }[] = [];
  const queue = new DirectorBoardQueue({
    store: new DirectorBoardStore(directory),
    runtime,
    externalClaims: () => externalClaims,
  });
  const ticket = await queue.enqueue(enqueue());
  externalClaims.push({
    id: "project-root:C:\\demo",
    access: "write",
  });
  const blocked = await queue.start(startRequest(ticket));
  assert.equal(blocked.blocker?.code, "claim-conflict");
  externalClaims.splice(0);
  externalClaims.push({ id: "unknown", access: "exclusive", unknown: true });
  const unknown = await queue.start(startRequest(
    ticket,
    randomUUID(),
  ));
  assert.equal(unknown.blocker?.code, "claim-conflict");
});

test("Start when available reserves no slot and releases once after blockers clear", async (t) => {
  const directory = await workspace(t);
  const runtime = new RecordingRuntime();
  runtime.admission = {
    claims: [{ id: "capture:shared", access: "exclusive" }],
    blocker: { code: "dependency", message: "Narration output is unfinished.", relatedRunId: "run-narration" },
  };
  const queue = new DirectorBoardQueue({ store: new DirectorBoardStore(directory), runtime });
  const ticket = await queue.enqueue(enqueue("project-a", "draft-captions"));
  const waitAction = randomUUID();
  const waiting = await queue.wait(startRequest(ticket, waitAction));
  assert.equal(waiting.outcome, "queued");
  assert.equal(runtime.starts.length, 0);
  const wait = waiting.snapshot.tickets[0]!.wait!;
  assert.equal(wait.actionId, waitAction);
  runtime.admission = { claims: [{ id: "capture:shared", access: "exclusive" }] };
  await queue.recheckWaits();
  await queue.recheckWaits();
  assert.equal(runtime.starts.length, 1);
});

test("permission and runtime blockers never create waits", async (t) => {
  const directory = await workspace(t);
  const runtime = new RecordingRuntime();
  runtime.admission = {
    claims: [],
    blocker: { code: "permission", message: "Required start permission was revoked." },
  };
  const queue = new DirectorBoardQueue({ store: new DirectorBoardStore(directory), runtime });
  const ticket = await queue.enqueue(enqueue());
  const result = await queue.wait(startRequest(ticket));
  assert.equal(result.outcome, "blocked");
  assert.equal(result.snapshot.tickets[0]!.wait, undefined);
  runtime.admission = { claims: [] };
  await queue.recheckWaits();
  assert.equal(runtime.starts.length, 0);
});

test("waits release only from the exact completed producer output", async (t) => {
  const directory = await workspace(t);
  const runtime = new RecordingRuntime();
  runtime.maxCapacity = 3;
  const queue = new DirectorBoardQueue({
    store: new DirectorBoardStore(directory),
    runtime,
  });
  const producer = await queue.enqueue(enqueue("project-a", "draft-narration"));
  const unrelated = await queue.enqueue(enqueue("project-a", "draft-narration"));
  const producerStart = await queue.start(startRequest(producer));
  const unrelatedStart = await queue.start(startRequest(unrelated));
  const captions = await queue.enqueue({
    ...enqueue("project-a", "draft-captions"),
    dependency: {
      producerRunId: producerStart.runId!,
      outputRef: `director-result:${producerStart.runId}`,
    },
  });
  const waiting = await queue.wait(startRequest(captions));
  assert.equal(waiting.outcome, "queued");
  assert.equal(waiting.blocker?.code, "dependency");

  runtime.finish(unrelatedStart.runId!, { outcome: "completed", result: { cues: [] } });
  await waitFor(async () =>
    (await queue.list()).runs.find((run) => run.id === unrelatedStart.runId)?.state === "completed");
  assert.equal(runtime.starts.length, 2);

  runtime.finish(producerStart.runId!, { outcome: "completed", result: { cues: [] } });
  await waitFor(() => runtime.starts.length === 3);
  const admitted = runtime.starts.find((item) =>
    item.ticket.id === waiting.snapshot.tickets.find((ticket) =>
      ticket.operation === "draft-captions")?.id);
  assert.equal(admitted?.run.ownerId, "project-a");
  const retry = await queue.wait(startRequest(captions, waiting.actionId));
  assert.equal(retry.outcome, "started");
  assert.equal(retry.runId, admitted?.run.id);
  runtime.finish(admitted!.run.id, { outcome: "completed", result: { captions: [] } });
  await waitFor(async () =>
    (await queue.list()).runs.find((run) => run.id === admitted!.run.id)?.state === "completed");
});

test("foreign and revised dependency outputs are rejected", async (t) => {
  const directory = await workspace(t);
  const runtime = new RecordingRuntime();
  const queue = new DirectorBoardQueue({ store: new DirectorBoardStore(directory), runtime });
  const other = await queue.enqueue(enqueue("project-b"));
  const otherStart = await queue.start(startRequest(other));
  await assert.rejects(queue.enqueue({
    ...enqueue("project-a", "draft-captions"),
    dependency: {
      producerRunId: otherStart.runId!,
      outputRef: `director-result:${otherStart.runId}`,
    },
  }), /same Project/u);
  const local = await queue.enqueue(enqueue("project-a"));
  const localStart = await queue.start(startRequest(local));
  await assert.rejects(queue.enqueue({
    ...enqueue("project-a", "draft-captions"),
    dependency: {
      producerRunId: localStart.runId!,
      outputRef: "director-result:another-run",
    },
  }), /does not belong/u);
});

test("list exposes only bounded references and authoritative per-Project Up next", async (t) => {
  const directory = await workspace(t);
  const runtime = new RecordingRuntime();
  const queue = new DirectorBoardQueue({
    store: new DirectorBoardStore(directory),
    runtime,
  });
  const first = await queue.enqueue(enqueue("project-a"));
  await queue.enqueue(enqueue("project-a", "draft-captions"));
  await queue.enqueue(enqueue("project-b"));
  const board = await queue.list();
  assert.equal(board.tickets.find((ticket) => ticket.id === first.snapshot.tickets[0]!.id)?.upNext, true);
  assert.equal(board.tickets.filter((ticket) => ticket.upNext).length, 2);
  const json = JSON.stringify(board);
  assert.doesNotMatch(json, /"content":|"result":/u);
  assert.match(json, /inputRef/u);
});

test("cancel wait deduplicates and a cancelled action never dispatches", async (t) => {
  const directory = await workspace(t);
  const runtime = new RecordingRuntime();
  runtime.admission = {
    claims: [],
    blocker: { code: "no-capacity", message: "No slot." },
  };
  const queue = new DirectorBoardQueue({ store: new DirectorBoardStore(directory), runtime });
  const ticket = await queue.enqueue(enqueue());
  const actionId = randomUUID();
  const request = startRequest(ticket, actionId);
  await queue.wait(request);
  const cancelled = await queue.cancelWait({
    ownerId: "project-a",
    ticketId: request.ticketId,
    actionId,
  });
  assert.equal(cancelled.outcome, "cancelled");
  const duplicate = await queue.cancelWait({
    ownerId: "project-a",
    ticketId: request.ticketId,
    actionId,
  });
  assert.equal(duplicate.outcome, "cancelled");
  runtime.admission = { claims: [] };
  await queue.recheckWaits();
  assert.equal(runtime.starts.length, 0);
});

test("completed result read and Apply are exact and action-bound", async (t) => {
  const directory = await workspace(t);
  const runtime = new RecordingRuntime();
  const queue = new DirectorBoardQueue({ store: new DirectorBoardStore(directory), runtime });
  const ticket = await queue.enqueue(enqueue());
  const started = await queue.start(startRequest(ticket));
  runtime.finish(started.runId!, { outcome: "completed", result: { cues: [] } });
  let completed: DirectorBoardRun | undefined;
  for (let index = 0; index < 100; index += 1) {
    completed = (await queue.list()).runs.find((run) => run.id === started.runId);
    if (completed?.state === "completed") break;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(completed?.state, "completed");
  const details = await queue.getRun({ ownerId: "project-a", runId: started.runId! });
  assert.equal(details.snapshot.details?.result?.hash, "b".repeat(64));
  const actionId = randomUUID();
  const applied = await queue.apply({
    ownerId: "project-a",
    runId: started.runId!,
    actionId,
    expectedResultHash: "b".repeat(64),
    expectedProjectVersion: "version-1",
  });

  assert.equal(applied.outcome, "applied");
  const retried = await queue.apply({
    ownerId: "project-a",
    runId: started.runId!,
    actionId,
    expectedResultHash: "b".repeat(64),
    expectedProjectVersion: "version-1",
  });
  assert.equal(retried.outcome, "applied");
  assert.equal(runtime.applies.length, 1);
  await assert.rejects(queue.apply({
    ownerId: "project-a",
    runId: started.runId!,
    actionId,
    expectedResultHash: "c".repeat(64),
    expectedProjectVersion: "version-1",
  }), /binding changed/u);
});

test("failed Stop restores the active run and retains its claim", async (t) => {
  const directory = await workspace(t);
  const runtime = new RecordingRuntime();
  runtime.admission = {
    claims: [{ id: "project-file:C:\\demo.yaml", access: "read" }],
  };
  const queue = new DirectorBoardQueue({ store: new DirectorBoardStore(directory), runtime });
  const ticket = await queue.enqueue(enqueue());
  const started = await queue.start(startRequest(ticket));
  await waitFor(() => runtime.starts.length === 1);
  runtime.stopOutcome = "failed";
  const failed = await queue.stop({
    ownerId: "project-a",
    runId: started.runId!,
    actionId: randomUUID(),
    expectedRunState: "running",
  });

  assert.equal(failed.outcome, "blocked");
  const run = (await queue.list()).runs[0]!;
  assert.equal(run.state, "running");
  assert.deepEqual(run.resourceClaims, ["read:project-file:C:\\demo.yaml"]);
  runtime.finish(started.runId!, { outcome: "completed", result: { cues: [] } });
  await waitFor(async () =>
    (await queue.list()).runs.find((item) => item.id === started.runId)?.state === "completed");
});

test("Stop cleanup runs outside the admission guard", async (t) => {
  const directory = await workspace(t);
  const runtime = new RecordingRuntime();
  let release!: () => void;
  runtime.stopGate = new Promise<void>((resolve) => { release = resolve; });
  const queue = new DirectorBoardQueue({ store: new DirectorBoardStore(directory), runtime });
  const active = await queue.enqueue(enqueue());
  const next = await queue.enqueue(enqueue("project-a", "draft-captions"));
  const started = await queue.start(startRequest(active));
  await waitFor(() => runtime.starts.length === 1);
  const stopping = queue.stop({
    ownerId: "project-a",
    runId: started.runId!,
    actionId: randomUUID(),
    expectedRunState: "running",
  });
  await waitFor(() => runtime.stopped.length === 1);
  const parallel = await queue.start(startRequest(next));
  assert.equal(parallel.outcome, "started");
  release();
  assert.equal((await stopping).outcome, "stopped");
  runtime.finish(parallel.runId!, { outcome: "completed", result: { captions: [] } });
  await waitFor(async () =>
    (await queue.list()).runs.find((run) => run.id === parallel.runId)?.state === "completed");
});

test("terminal Start is rejected and restart retry returns its admitted attempt", async (t) => {
  const directory = await workspace(t);
  const runtime = new RecordingRuntime();
  const queue = new DirectorBoardQueue({
    store: new DirectorBoardStore(directory),
    runtime,
  });
  const queued = await queue.enqueue(enqueue());
  const ticket = queued.snapshot.tickets[0]!;
  const first = await queue.start(startRequest(queued));
  await waitFor(() => runtime.starts.length === 1);
  await queue.stop({
    ownerId: ticket.owner.id,
    runId: first.runId!,
    actionId: randomUUID(),
    expectedRunState: "running",
  });
  const interrupted = (await queue.list()).tickets[0]!;
  await assert.rejects(queue.start({
    actionId: randomUUID(),
    ownerId: interrupted.owner.id,
    ticketId: interrupted.id,
    expectedRevision: interrupted.revision,
    frozenInputId: interrupted.frozenInput.id,
  }), /explicit restart/u);
  const restartAction = randomUUID();
  const request = {
    actionId: restartAction,
    ownerId: interrupted.owner.id,
    ticketId: interrupted.id,
    expectedRevision: interrupted.revision,
    frozenInputId: interrupted.frozenInput.id,
  };
  const restarted = await queue.restart(request);
  const retry = await queue.restart(request);
  assert.equal(retry.outcome, "started");
  assert.equal(retry.runId, restarted.runId);
  runtime.finish(restarted.runId!, { outcome: "completed", result: { cues: [] } });
  await waitFor(async () =>
    (await queue.list()).runs.find((run) => run.id === restarted.runId)?.state === "completed");
});

test("changed input expires a wait and restart creates a new attempt", async (t) => {
  const directory = await workspace(t);
  const runtime = new RecordingRuntime();
  runtime.admission = {
    claims: [],
    blocker: { code: "no-capacity", message: "No slot." },
  };
  const queue = new DirectorBoardQueue({
    store: new DirectorBoardStore(directory),
    runtime,
  });
  const ticket = await queue.enqueue(enqueue());
  const waitRequestValue = startRequest(ticket);
  await queue.wait(waitRequestValue);
  runtime.admission = {
    claims: [],
    blocker: { code: "input-changed", message: "The saved Project version changed." },
  };
  await queue.recheckWaits();
  assert.equal(runtime.starts.length, 0);

  runtime.admission = { claims: [] };
  const current = (await queue.list()).tickets[0]!;
  const started = await queue.start({
    actionId: randomUUID(),
    ownerId: "project-a",
    ticketId: current.id,
    expectedRevision: current.revision,
    frozenInputId: current.frozenInput.id,
  });
  await waitFor(() => runtime.starts.length === 1);
  await queue.stop({
    actionId: randomUUID(),
    ownerId: "project-a",
    runId: started.runId!,
    expectedRunState: "running",
  });
  const interrupted = (await queue.list()).tickets[0]!;
  const restarted = await queue.restart({
    actionId: randomUUID(),
    ownerId: "project-a",
    ticketId: interrupted.id,
    expectedRevision: interrupted.revision,
    frozenInputId: interrupted.frozenInput.id,
  });
  assert.equal(restarted.outcome, "started");
  const attempts = (await queue.list()).runs
    .filter((run) => run.ticketId === interrupted.id)
    .map((run) => run.attempt);
  assert.deepEqual(attempts, [1, 2]);
  runtime.finish(restarted.runId!, { outcome: "completed", result: { captions: [] } });
  await waitFor(async () =>
    (await queue.list()).runs.find((run) => run.id === restarted.runId)?.state === "completed");
});

test("kind and move reject stale and foreign owners without mutation", async (t) => {
  const directory = await workspace(t);
  const queue = new DirectorBoardQueue({
    store: new DirectorBoardStore(directory),
    runtime: new RecordingRuntime(),
  });
  const ticket = (await queue.enqueue(enqueue())).snapshot.tickets[0]!;
  await assert.rejects(queue.updateTicketKind({
    ownerId: "project-b",
    ticketId: ticket.id,
    expectedRevision: ticket.revision,
    kind: "Bug",
  }), /does not belong/u);
  await queue.updateTicketKind({
    ownerId: "project-a",
    ticketId: ticket.id,
    expectedRevision: ticket.revision,
    kind: "Bug",
  });
  await assert.rejects(queue.moveNext({
    ownerId: "project-a",
    ticketId: ticket.id,
    expectedRevision: ticket.revision,
    queueRevision: (await queue.list()).queueRevisions["project-a"]!,
  }), /ticket changed/u);
});

test("write failure retains committed state and never dispatches", async (t) => {
  const directory = await workspace(t);
  const store = new DirectorBoardStore(directory);
  const runtime = new RecordingRuntime();
  const queue = new DirectorBoardQueue({ store, runtime });
  const source = await queue.enqueue(enqueue());
  const failingStore = new DirectorBoardStore(directory, async () => {
    throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
  });
  const failingQueue = new DirectorBoardQueue({ store: failingStore, runtime });
  await failingQueue.list();
  const result = await failingQueue.start(startRequest(source));
  assert.equal(result.outcome, "blocked");
  assert.match(result.snapshot.error ?? "", /could not be saved/u);
  assert.equal(runtime.starts.length, 0);
  assert.equal(result.snapshot.tickets[0]!.runState, "queued");
});

test("corrupt and unsupported stores remain untouched", async (t) => {
  const directory = await workspace(t);
  const file = path.join(directory, "director-board.json");
  await writeFile(file, "{bad");
  const board = await new DirectorBoardQueue({
    store: new DirectorBoardStore(directory),
    runtime: new RecordingRuntime(),
  }).list();
  assert.match(board.error ?? "", /could not be read/u);
  assert.equal(await readFile(file, "utf8"), "{bad");
});

test("legacy v1 bytes are copied for rollback before the managed store replaces them", async (t) => {
  const directory = await workspace(t);
  const legacy = JSON.stringify({
    schemaVersion: 1,
    revision: 3,
    tickets: [{ id: "legacy-row" }],
  });
  await writeFile(path.join(directory, "director-board.json"), legacy);
  const queue = new DirectorBoardQueue({
    store: new DirectorBoardStore(directory),
    runtime: new RecordingRuntime(),
  });
  const first = await queue.list();
  assert.deepEqual(first.tickets, []);
  await queue.enqueue(enqueue());
  assert.equal(
    await readFile(path.join(directory, "director-board-v1.rollback.json"), "utf8"),
    `${JSON.stringify(JSON.parse(legacy), null, 2)}\n`,
  );
});

test("recovery preserves uncertain claims and never replays send", async (t) => {
  const directory = await workspace(t);
  const firstRuntime = new RecordingRuntime();
  const queue = new DirectorBoardQueue({
    store: new DirectorBoardStore(directory),
    runtime: firstRuntime,
  });
  const ticket = await queue.enqueue(enqueue());
  const started = await queue.start(startRequest(ticket));
  await waitFor(() => firstRuntime.starts.length === 1);
  const stored = JSON.parse(await readFile(path.join(directory, "director-board.json"), "utf8")) as {
    runs: DirectorBoardRunRecord[];
  };
  assert.equal(stored.runs.length, 1);

  const secondRuntime = new RecordingRuntime();
  secondRuntime.recoverOutcome.set(started.runId!, "unknown");
  const reopened = new DirectorBoardQueue({
    store: new DirectorBoardStore(directory),
    runtime: secondRuntime,
  });
  secondRuntime.maxCapacity = 1;
  await reopened.recover();
  const restored = await reopened.list();
  assert.equal(restored.runs[0]!.state, "starting");
  assert.deepEqual(secondRuntime.recovered, [started.runId]);
  assert.equal(secondRuntime.starts.length, 0);
  const blocked = await reopened.enqueue(enqueue("project-a", "draft-captions"));
  const attempt = await reopened.start(startRequest(blocked));
  assert.equal(attempt.blocker?.code, "no-capacity");
});

test("IPC validates trust before owner or board lookup", async () => {
  const handlers = new Map<string, (event: IpcMainInvokeEvent, value?: unknown) => unknown>();
  const queue = {
    enqueue: async () => { throw new Error("must not run"); },
  } as unknown as DirectorBoardQueue;
  let trusted = 0;
  registerDirectorBoardIpc({
    ipcMain: {
      handle: (channel: string, handler: (event: IpcMainInvokeEvent, value?: unknown) => unknown) =>
        handlers.set(channel, handler),
    } as never,
    board: queue,
    requireTrustedWindow: () => { trusted += 1; throw new Error("untrusted"); },
    onChanged: () => undefined,
  });
  await assert.rejects(
    Promise.resolve(handlers.get(directorBoardIpcChannels.enqueue)!(
      {} as IpcMainInvokeEvent, enqueue())),
    /untrusted/u,
  );
  assert.equal(trusted, 1);
});
