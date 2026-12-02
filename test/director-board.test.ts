import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { DirectorBoardQueue } from "../src/main/director-board.js";
import { DirectorBoardStore } from "../src/main/director-board-store.js";
import type { DirectorBoardRuntimeControl } from "../src/main/director-board.js";
import type {
  DirectorProjection,
  DirectorWorkRow,
  DirectorWorkState,
} from "../src/shared/director.js";

function row(
  ownerId: string,
  id: string,
  state: DirectorWorkState,
  taskId = `runtime-${id}`,
): DirectorWorkRow {
  return {
    id,
    ownerId,
    source: ownerId.startsWith("pack") ? "packs" : "projects",
    taskId,
    parentLogicalConversationId: ownerId,
    editionIds: [],
    state,
    lastUpdatedAt: "2026-01-01T10:00:00.000Z",
    routeKey: `${ownerId}:${id}`,
  };
}

function projection(rows: DirectorWorkRow[]): DirectorProjection {
  const owners = [...new Map(rows.map((item) => [item.ownerId, item.ownerId])).keys()]
    .map((id) => ({
      id,
      kind: id.startsWith("pack") ? "pack" as const : "project" as const,
      label: id,
      routeKey: id,
      source: id.startsWith("pack") ? "packs" as const : "projects" as const,
      lifecycle: "open" as const,
      state: "idle" as const,
      availability: "current" as const,
      lastUpdatedAt: "2026-01-01T10:00:00.000Z",
    }));
  return { revision: 1, owners, work: rows, coverage: [] };
}

function controls() {
  const calls: string[] = [];
  const values = new Map<string, DirectorBoardRuntimeControl>();
  const add = (
    ownerId: string,
    ticketId: string,
    options: {
      stop?: "stopped" | "failed" | "not-found";
    } = {},
  ) => {
    values.set(`${ownerId}:${ticketId}`, {
      ownerId,
      ticketId,
      stopRuntime: async (id) => {
        calls.push(`stop:${ownerId}:${id}`);
        return options.stop ?? "stopped";
      },
    });
  };
  return {
    calls,
    add,
    resolve: (ownerId: string, ticketId: string) =>
      values.get(`${ownerId}:${ticketId}`) ?? null,
  };
}

async function workspace(t: { after(callback: () => Promise<void>): void }) {
  await mkdir("test-artifacts", { recursive: true });
  const directory = await mkdtemp(path.join("test-artifacts", "director-board-"));
  t.after(async () => { await rm(directory, { recursive: true, force: true }); });
  return directory;
}

test("equal-time eligible tickets use a deterministic next order", async (t) => {
  const directory = await workspace(t);
  const runtime = controls();
  runtime.add("project-a", "a");
  runtime.add("project-a", "c");
  const queue = new DirectorBoardQueue({
    store: new DirectorBoardStore(directory),
    runtimeControl: runtime.resolve,
  });
  const board = await queue.list(projection([
    row("project-a", "b", "idle"),
    row("project-a", "c", "idle"),
    row("project-a", "a", "idle"),
  ]));
  const eligible = board.tickets.filter((ticket) => ticket.controllable)
    .sort((left, right) => left.creationOrder - right.creationOrder ||
      left.id.localeCompare(right.id));
  assert.deepEqual(eligible.map((ticket) => ticket.id), ["a", "c"]);
  assert.equal(board.tickets.find((ticket) => ticket.id === "b")?.controllable, false);
});

test("move next preserves the active runtime and persists across reload", async (t) => {
  const directory = await workspace(t);
  const runtime = controls();
  for (const id of ["active", "one", "two"]) runtime.add("project-a", id);
  const queue = new DirectorBoardQueue({
    store: new DirectorBoardStore(directory),
    runtimeControl: runtime.resolve,
  });
  const source = projection([
    row("project-a", "active", "running", "run-active"),
    row("project-a", "one", "idle"),
    row("project-a", "two", "idle"),
  ]);
  const initial = await queue.list(source);
  const active = initial.tickets.find((ticket) => ticket.id === "active")!;
  const two = initial.tickets.find((ticket) => ticket.id === "two")!;
  const moved = await queue.moveNext(source, {
    ownerId: "project-a",
    ticketId: "two",
    expectedRevision: two.revision,
    queueRevision: initial.revision,
  });
  assert.equal(moved.tickets.find((ticket) => ticket.id === "active")?.runtimeRequestId,
    active.runtimeRequestId);
  const reopened = new DirectorBoardQueue({
    store: new DirectorBoardStore(directory),
    runtimeControl: runtime.resolve,
  });
  const restored = await reopened.list(source);
  assert.equal(
    restored.tickets.find((ticket) => ticket.id === "two")?.priorityOverride,
    moved.tickets.find((ticket) => ticket.id === "two")?.priorityOverride,
  );
});

test("changing Bug to Request leaves queue order unchanged", async (t) => {
  const directory = await workspace(t);
  const runtime = controls();
  runtime.add("project-a", "one");
  const source = projection([row("project-a", "one", "idle")]);
  const queue = new DirectorBoardQueue({
    store: new DirectorBoardStore(directory),
    runtimeControl: runtime.resolve,
  });
  const initial = await queue.list(source);
  await queue.updateTicketKind(source, {
    ownerId: "project-a",
    ticketId: "one",
    expectedRevision: initial.tickets[0]!.revision,
    kind: "Bug",
  });
  const bug = (await queue.list(source)).tickets[0]!;
  const changed = await queue.updateTicketKind(source, {
    ownerId: "project-a",
    ticketId: "one",
    expectedRevision: bug.revision,
    kind: "Request",
  });
  assert.equal(changed.tickets[0]!.creationOrder, bug.creationOrder);
  assert.equal(changed.tickets[0]!.kind, "Request");
});

test("unreadable board is not replaced by an empty board", async (t) => {
  const directory = await workspace(t);
  await writeFile(path.join(directory, "director-board.json"), "{bad");
  const store = new DirectorBoardStore(directory);
  const before = await readFile(path.join(directory, "director-board.json"), "utf8");
  const queue = new DirectorBoardQueue({ store });
  const board = await queue.list(projection([row("project-a", "one", "idle")]));
  assert.match(board.error ?? "", /could not be read/);
  assert.equal(board.tickets.length, 0);
  assert.equal(await readFile(path.join(directory, "director-board.json"), "utf8"), before);
});

test("write failure retains the previous committed board for retry", async (t) => {
  const directory = await workspace(t);
  const runtime = controls();
  runtime.add("project-a", "one");
  const source = projection([row("project-a", "one", "idle")]);
  const queue = new DirectorBoardQueue({
    store: new DirectorBoardStore(directory),
    runtimeControl: runtime.resolve,
  });
  const initial = await queue.list(source);
  const store = new DirectorBoardStore(directory, async () => {
    throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
  });
  const failingQueue = new DirectorBoardQueue({ store, runtimeControl: runtime.resolve });
  await failingQueue.list(source);
  const failed = await failingQueue.updateTicketKind(source, {
    ownerId: "project-a",
    ticketId: "one",
    expectedRevision: initial.tickets[0]!.revision,
    kind: "Bug",
  });
  assert.match(failed.error ?? "", /could not be saved/);
  assert.equal(failed.tickets[0]!.kind, "Request");
  assert.equal(failed.retryable, true);
});

