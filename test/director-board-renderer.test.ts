import assert from "node:assert/strict";
import test from "node:test";
import {
  acceptDirectorBoardSnapshot,
  renderDirectorBoardQueue,
  requestDirectorBoardStart,
  type DirectorBoardRendererActions,
} from "../src/renderer/director-board.js";
import type {
  DirectorBoardRun,
  DirectorBoardSnapshot,
  DirectorBoardTicket,
} from "../src/shared/director-board.js";

class Element {
  tagName: string;
  className = "";
  textContent = "";
  children: Element[] = [];
  dataset: Record<string, string> = {};
  attributes = new Map<string, string>();
  disabled = false;
  value = "";
  selected = false;
  listeners = new Map<string, () => void>();
  constructor(tagName: string) { this.tagName = tagName.toUpperCase(); }
  append(...children: Element[]) { this.children.push(...children); }
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  addEventListener(name: string, listener: () => void) { this.listeners.set(name, listener); }
  click() { if (!this.disabled) this.listeners.get("click")?.(); }
  get childElementCount() { return this.children.length; }
  walk(): Element[] {
    return [this, ...this.children.flatMap((child) => child.walk())];
  }
  findText(value: string): Element | undefined {
    return this.walk().find((element) => element.textContent === value);
  }
}

function installDocument(t: { after(callback: () => void): void }): void {
  const previous = globalThis.document;
  Object.assign(globalThis, {
    document: { createElement: (tag: string) => new Element(tag) },
  });
  t.after(() => {
    Object.assign(globalThis, { document: previous });
  });
}

function ticket(
  id: string,
  ownerId = "project-a",
  overrides: Partial<DirectorBoardTicket> = {},
): DirectorBoardTicket {
  return {
    id,
    owner: {
      id: ownerId,
      kind: "project",
      label: ownerId === "project-a" ? "Checkout demo" : "Another demo",
      routeKey: `project:${ownerId}`,
      epoch: `${ownerId}:open`,
    },
    editionId: "edition-main",
    operation: "draft-narration",
    title: id,
    detail: "Saved Project draft",
    routeKey: `project:${ownerId}:task-board:${id}`,
    kind: "Request",
    creationOrder: 1,
    createdAt: "2026-12-02T10:00:00.000Z",
    frozenInput: {
      id: `input-${id}`,
      ownerId,
      ownerEpoch: `${ownerId}:open`,
      editionId: "edition-main",
      projectVersion: "version-1",
      packPins: [],
      operation: "draft-narration",
      hash: "a".repeat(64),
      reviewedAt: "2026-12-02T10:00:00.000Z",
      inputRef: `director-input:${id}`,
    },
    runState: "queued",
    revision: 1,
    controllable: true,
    canStart: true,
    canStop: false,
    eligible: true,
    upNext: false,
    ...overrides,
  };
}

function run(
  id: string,
  ticketId: string,
  ownerId = "project-a",
  state: DirectorBoardRun["state"] = "running",
): DirectorBoardRun {
  return {
    id,
    ticketId,
    ownerId,
    ownerEpoch: `${ownerId}:open`,
    attempt: 1,
    actionId: `action-${id}`,
    frozenInputId: `input-${ticketId}`,
    runtimeSessionId: `session-${id}`,
    resourceClaims: [],
    state,
    createdAt: "2026-12-02T10:00:00.000Z",
  };
}

function board(
  tickets: DirectorBoardTicket[],
  runs: DirectorBoardRun[],
  revision = 1,
): DirectorBoardSnapshot {
  return {
    revision,
    queueRevisions: { "project-a": revision },
    tickets,
    runs,
  };
}

function actions(overrides: Partial<DirectorBoardRendererActions> = {}): DirectorBoardRendererActions {
  return {
    open() {},
    start() {},
    restart() {},
    wait() {},
    cancelWait() {},
    review() {},
    updateKind() {},
    moveNext() {},
    retry() {},
    ...overrides,
  };
}

function fixture(element: HTMLElement): Element {
  return element as unknown as Element;
}

test("renders two same-Project runs without replacing either card", (t) => {
  installDocument(t);
  const narration = ticket("Draft narration", "project-a", { runState: "starting" });
  const captions = ticket("Add captions", "project-a", {
    operation: "draft-captions",
    runState: "running",
  });
  const root = fixture(renderDirectorBoardQueue(board(
    [narration, captions],
    [run("run-1", narration.id, "project-a", "running"),
      run("run-2", captions.id, "project-a", "starting")],
  ), actions()));
  assert.equal(root.walk().filter((node) => node.className === "ticket").length, 2);
  assert.ok(root.findText("Running"));
  assert.ok(root.findText("Starting"));
  assert.equal(root.findText("Start now"), undefined);
});

test("cancelled parallel confirmation dispatches nothing", async () => {
  const one = ticket("Narration", "project-a", { runState: "running" });
  let starts = 0;
  requestDirectorBoardStart(
    board([one], [run("run-1", one.id)]),
    ticket("Captions"),
    async () => false,
    () => { starts += 1; },
    () => "action-new",
  );
  await Promise.resolve();
  assert.equal(starts, 0);
});

test("explicit wait and cancel use rendered ticket actions", (t) => {
  installDocument(t);
  const blocked = ticket("Captions", "project-a", {
    canStart: false,
    blocker: { code: "no-capacity", message: "No runtime slot is available." },
  });
  const actionIds: string[] = [];
  const root = fixture(renderDirectorBoardQueue(board([blocked], []), actions({
    wait: (item) => actionIds.push(`wait:${item.id}`),
    cancelWait: (item) => actionIds.push(`cancel:${item.id}`),
  })));
  root.findText("Start when available")?.click();
  assert.deepEqual(actionIds, ["wait:Captions"]);

  const waiting = { ...blocked, wait: {
    actionId: "wait-1",
    ownerId: "project-a",
    ticketId: blocked.id,
    ticketRevision: blocked.revision,
    frozenInputId: blocked.frozenInput.id,
    blocker: blocked.blocker!,
    createdAt: "2026-12-02T10:00:00.000Z",
  } };
  const waitingRoot = fixture(renderDirectorBoardQueue(board([waiting], []), actions({
    cancelWait: (item) => actionIds.push(`cancel:${item.id}`),
  })));
  waitingRoot.findText("Cancel wait")?.click();
  assert.deepEqual(actionIds, ["wait:Captions", "cancel:Captions"]);
});

test("shows Main Up next for each Project and rejects an older refresh", (t) => {
  installDocument(t);
  const first = ticket("Project A", "project-a", { upNext: true });
  const second = ticket("Project B", "project-b", { upNext: true });
  const root = fixture(renderDirectorBoardQueue(board([first, second], [], 3), actions()));
  assert.equal(root.walk().filter((node) => node.textContent === "Up next").length, 2);
  const current = board([first], [], 4);
  assert.equal(acceptDirectorBoardSnapshot(current, board([second], [], 3)), current);
});

test("shows Review again for changed input and accepts equal-revision eligibility changes", (t) => {
  installDocument(t);
  const changed = ticket("Review narration", "project-a", {
    canStart: false,
    blocker: { code: "input-changed", message: "The saved Project changed." },
  });
  const reviewed: string[] = [];
  const root = fixture(renderDirectorBoardQueue(board([changed], [], 5), actions({
    review: (item) => reviewed.push(item.id),
  })));
  root.findText("Review again")?.click();
  assert.deepEqual(reviewed, ["Review narration"]);
  const waiting = {
    ...changed,
    canStart: true,
    eligible: true,
    blocker: undefined,
    wait: {
      actionId: "wait-1",
      ownerId: "project-a",
      ticketId: changed.id,
      ticketRevision: changed.revision,
      frozenInputId: changed.frozenInput.id,
      blocker: { code: "no-capacity" as const, message: "No slot." },
      createdAt: "2026-12-02T10:00:00.000Z",
    },
  } as DirectorBoardTicket;
  const current = board([waiting], [], 5);
  assert.equal(acceptDirectorBoardSnapshot(board([changed], [], 5), current), current);
});

test("routes exact owner and preserves actionable errors", (t) => {
  installDocument(t);
  const exact = ticket("Duplicate title", "project-b", {
    blocker: { code: "input-changed", message: "The saved Project changed after review." },
  });
  let opened = "";
  const root = fixture(renderDirectorBoardQueue({
    ...board([exact], [], 1),
    error: "The Task board refresh failed.",
  }, actions({ open: (item) => { opened = item.owner.id; } })));
  root.findText("Open task →")?.click();
  assert.equal(opened, "project-b");
  assert.ok(root.findText("The saved Project changed after review."));
  assert.ok(root.findText("The Task board refresh failed."));
});

test("renders Project work from Director when the explicit queue is empty", (t) => {
  installDocument(t);
  const opened: string[] = [];
  const root = fixture(renderDirectorBoardQueue(board([], []), actions(), {
    projectedWork: [
      {
        id: "project:project-a:task-1",
        ownerId: "project-a",
        ownerLabel: "Checkout demo",
        title: "Collect release assets",
        detail: "Agent task",
        state: "running",
        open: () => opened.push("running"),
      },
      {
        id: "project:project-a:task-2",
        ownerId: "project-a",
        ownerLabel: "Checkout demo",
        title: "Draft captions",
        state: "needs-you",
        open: () => opened.push("queued"),
      },
    ],
  }));
  assert.equal(
    root.walk().filter((item) => item.textContent === "No work in this lane.").length,
    3,
  );
  assert.ok(root.findText("Collect release assets"));
  assert.ok(root.findText("Draft captions"));
  root.walk().find((item) =>
    item.className === "ticket director-board-work-item" &&
    item.findText("Collect release assets"))?.findText("Open task →")?.click();
  assert.deepEqual(opened, ["running"]);
});

test("renders Pack work from Director when no Project work exists", (t) => {
  installDocument(t);
  const opened: string[] = [];
  const root = fixture(renderDirectorBoardQueue(board([], []), actions(), {
    projectedWork: [{
      id: "pack:icon-workspace-azure:task-1",
      ownerId: "icon-workspace-azure",
      ownerLabel: "Microsoft Azure",
      title: "Generate icon collection",
      detail: "Pack agent task",
      state: "running",
      open: () => opened.push("pack"),
    }],
  }));
  assert.ok(root.findText("Microsoft Azure"));
  assert.ok(root.findText("Generate icon collection"));
  root.findText("Open task →")?.click();
  assert.deepEqual(opened, ["pack"]);
});

test("puts Needs you work in its own lane and keeps failed work out of Done", (t) => {
  installDocument(t);
  const root = fixture(renderDirectorBoardQueue(board([], []), actions(), {
    projectedWork: [
      {
        id: "pack:azure:approval",
        ownerId: "azure",
        ownerLabel: "Azure 1.0.0",
        title: "Allow access to iconcloud.design?",
        state: "needs-you",
        open() {},
      },
      {
        id: "pack:azure:failed",
        ownerId: "azure",
        ownerLabel: "Azure 1.0.0",
        title: "Build the icon Pack",
        state: "failed",
        open() {},
      },
    ],
  }));
  const needsYou = root.walk().find((node) =>
    node.className === "lane" && node.findText("Needs you") !== undefined);
  assert.ok(needsYou?.findText("Allow access to iconcloud.design?"));
  const done = root.walk().find((node) =>
    node.className === "lane" && node.findText("Done") !== undefined);
  assert.equal(done?.findText("Build the icon Pack"), undefined);
  assert.ok(root.findText("Build the icon Pack"));
});

test("renders failed board tickets in the Failed lane instead of Queue", (t) => {
  installDocument(t);
  const failed = ticket("Broken Pack", "project-a", { runState: "failed" });
  const root = fixture(renderDirectorBoardQueue(board([failed], []), actions()));
  const failedLane = root.walk().find((node) =>
    node.className === "lane" && node.findText("Failed") !== undefined &&
    node.findText("Broken Pack") !== undefined);
  const queueLane = root.walk().find((node) =>
    node.className === "lane" && node.textContent.startsWith("Queue"));
  assert.ok(failedLane);
  assert.equal(queueLane?.findText("Broken Pack"), undefined);
});
