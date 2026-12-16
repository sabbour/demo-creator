import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import type { BrowserWindow } from "electron";
import { BrowserOriginApprovalManager } from "../src/main/browser-agent-ipc.js";
import { DirectorDecisionService } from "../src/main/director-decisions.js";
import { DirectorDecisionHistoryStore } from "../src/main/director-decisions-store.js";
import { PackSiteApprovalStore } from "../src/main/permissions.js";
import {
  bindProjectQuestionsToProjectStore,
  ProjectQuestionProducer,
  type ProjectStoreQuestionChange,
} from "../src/main/project-questions.js";
import {
  directorDecisionOwnerLabel,
  renderDirectorDecisionCard,
  renderDirectorDecisionInbox,
} from "../src/renderer/director-decisions.js";
import type { DirectorDecisionRecord } from "../src/shared/director-decisions.js";
import { makeTestDirectory } from "./helpers.js";

function settledDecision(
  state: DirectorDecisionRecord["state"],
  revision = 1,
  updatedAt = "2026-12-01T10:00:00.000Z",
): DirectorDecisionRecord {
  return {
    id: "pack-choice:choice-clear",
    sourceKind: "pack-choice",
    sourceId: "choice-clear",
    owner: { id: "pack-a", kind: "pack", label: "Pack A", routeKey: "pack:pack-a" },
    question: "Keep this state?",
    reason: "The decision was settled.",
    actions: [],
    state,
    revision,
    createdAt: "2026-12-01T09:00:00.000Z",
    updatedAt,
    actionable: false,
  };
}

test("clearSettled hides exact settled versions and preserves history and resolution", async (t) => {
  const dir = await workspace(t);
  const win = fakeWindow();
  const history = new DirectorDecisionHistoryStore(dir);
  const records = [
    settledDecision("answered"),
    settledDecision("failed", 2),
    settledDecision("pending"),
    settledDecision("resolving"),
  ];
  records[2]!.id = "pack-choice:pending";
  records[2]!.sourceId = "pending";
  records[2]!.actionable = false;
  records[3]!.id = "pack-choice:resolving";
  records[3]!.sourceId = "resolving";
  records[3]!.actionable = false;
  let changed = 0;
  const service = new DirectorDecisionService({
    packChoices: { list: async () => records, resolve: async () => assert.fail("not called") },
    browserApprovals: new BrowserOriginApprovalManager(),
    projectQuestions: new ProjectQuestionProducer(),
    historyStore: history,
    onChanged: () => { changed += 1; },
  });

  await history.record(records[0]!);
  await history.record(records[1]!);
  const cleared = await service.clearSettled(win);
  assert.deepEqual(new Set(cleared.decisions.map((item) => item.id)), new Set([
    "pack-choice:pending",
    "pack-choice:resolving",
  ]));
  assert.equal(changed, 1);
  const saved = JSON.parse(await readFile(path.join(dir, "director-decisions-history.json"), "utf8"));
  assert.equal(saved.records.length, 1);
  assert.equal(saved.clearedSettled.length, 1);

  records[0] = {
    ...records[0]!,
    state: "answered",
    revision: 3,
    updatedAt: "2026-12-01T08:00:00.000Z",
  };
  await history.record(records[0]!);
  const afterRecord = await history.load();
  assert.equal(afterRecord.clearedSettled.length, 1);
  const later = await service.list(win);
  assert.ok(later.decisions.some((item) => item.id === records[0]!.id && item.revision === 3));

  const repeated = await service.resolve(win, {
    decisionId: records[0]!.id,
    sourceKind: "pack-choice",
    sourceId: "choice-clear",
    ownerId: "pack-a",
    expectedRevision: 3,
    actionId: "unused",
  });
  assert.equal(repeated.accepted, false);
  assert.match(repeated.error ?? "", /already answered/u);
});

function fakeWindow(): BrowserWindow {
  return {
    isDestroyed: () => false,
    once: () => undefined,
    removeListener: () => undefined,
    webContents: {
      isDestroyed: () => false,
      send: () => undefined,
    },
  } as unknown as BrowserWindow;
}

async function workspace(t: { after(callback: () => Promise<void>): void }) {
  await mkdir("test-artifacts", { recursive: true });
  const directory = (await makeTestDirectory(undefined, "director-decisions-")).path;
  t.after(async () => {
    await rm(directory, { recursive: true, force: true });
  });
  return directory;
}

test("answering the same ID from inbox and origin in quick succession settles once with same outcome", async (t) => {
  const dir = await workspace(t);
  const win = fakeWindow();
  const questions = new ProjectQuestionProducer();
  let packResolveCalls = 0;
  let packRecord: DirectorDecisionRecord = {
    id: "pack-choice:choice-1",
    sourceKind: "pack-choice",
    sourceId: "choice-1",
    owner: {
      id: "pack-a",
      kind: "pack",
      label: "Checkout Pack",
      routeKey: "pack:pack-a",
    },
    question: "Which state should we capture?",
    reason: "Pick the target state for the Pack.",
    actions: [
      { id: "opt-1", label: "Use expanded menu", tone: "positive" },
      { id: "opt-2", label: "Skip", tone: "negative" },
    ],
    state: "pending",
    revision: 1,
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
    actionable: true,
  };

  const service = new DirectorDecisionService({
    packChoices: {
      list: async () => [packRecord],
      resolve: async (_w, req) => {
        packResolveCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 15));
        packRecord = {
          ...packRecord,
          state: "answered",
          revision: 2,
          actions: [],
          actionable: false,
          selectedActionId: req.actionId,
          redactedOutcome: "Answered: Use expanded menu",
        };
        return packRecord;
      },
    },
    browserApprovals: new BrowserOriginApprovalManager(),
    projectQuestions: questions,
    historyStore: new DirectorDecisionHistoryStore(dir),
  });

  const [inboxResult, originResult] = await Promise.all([
    service.resolve(win, {
      decisionId: "pack-choice:choice-1",
      sourceKind: "pack-choice",
      sourceId: "choice-1",
      ownerId: "pack-a",
      expectedRevision: 1,
      actionId: "opt-1",
    }),
    service.resolve(win, {
      decisionId: "pack-choice:choice-1",
      sourceKind: "pack-choice",
      sourceId: "choice-1",
      ownerId: "pack-a",
      expectedRevision: 1,
      actionId: "opt-1",
    }),
  ]);

  assert.equal(packResolveCalls, 1);
  assert.equal(inboxResult.accepted, true);
  assert.equal(originResult.accepted, false);
  assert.equal(inboxResult.decision.state, "answered");
  assert.equal(originResult.decision.state, "answered");
  assert.equal(inboxResult.decision.redactedOutcome, "Answered: Use expanded menu");
  assert.equal(originResult.decision.redactedOutcome, inboxResult.decision.redactedOutcome);
});

test("rejects stale revision, wrong Pack, and closed or expired requests", async (t) => {
  const dir = await workspace(t);
  const win = fakeWindow();
  const browserApprovals = new BrowserOriginApprovalManager();
  const questions = new ProjectQuestionProducer();
  let sourceCalls = 0;

  const service = new DirectorDecisionService({
    packChoices: {
      list: async () => [{
        id: "pack-choice:c1",
        sourceKind: "pack-choice",
        sourceId: "c1",
        owner: { id: "pack-a", kind: "pack", label: "Pack A", routeKey: "pack:pack-a" },
        question: "Pick option",
        reason: "Reason",
        actions: [{ id: "o1", label: "Option 1" }],
        state: "pending",
        revision: 3,
        createdAt: "2026-12-01T10:00:00.000Z",
        updatedAt: "2026-12-01T10:00:00.000Z",
        actionable: true,
      }],
      resolve: async () => {
        sourceCalls += 1;
        throw new Error("Should not be called");
      },
    },
    browserApprovals,
    projectQuestions: questions,
    historyStore: new DirectorDecisionHistoryStore(dir),
  });

  // Wrong Pack owner
  await assert.rejects(() =>
    service.resolve(win, {
      decisionId: "pack-choice:c1",
      sourceKind: "pack-choice",
      sourceId: "c1",
      ownerId: "pack-b",
      expectedRevision: 3,
      actionId: "o1",
    }),
  /another workspace/u);

  // Stale revision
  const stale = await service.resolve(win, {
    decisionId: "pack-choice:c1",
    sourceKind: "pack-choice",
    sourceId: "c1",
    ownerId: "pack-a",
    expectedRevision: 2,
    actionId: "o1",
  });
  assert.equal(stale.accepted, false);
  assert.match(stale.error ?? "", /changed/u);

  // Timed-out browser approval
  const timeoutPromise = browserApprovals.requestComponentActionApproval(
    win,
    "https://shop.example/cart?token=secret",
    {
      site: "shop.example",
      controlLabel: "Menu",
      action: "open",
      inputKind: "click",
      reason: "Capture open menu",
    },
    undefined,
    "pack",
    "pack:pack-a",
    10,
  );
  const timeoutResult = await timeoutPromise;
  assert.deepEqual(timeoutResult, { decision: "cancelled", reason: "timeout" });

  const listAfterTimeout = await service.list(win);
  const timedOutRecord = listAfterTimeout.decisions.find((d) => d.sourceKind === "browser-approval");
  assert.ok(timedOutRecord);
  assert.equal(timedOutRecord.state, "timed-out");
  assert.equal(timedOutRecord.actionable, false);

  const resolveTimedOut = await service.resolve(win, {
    decisionId: timedOutRecord.id,
    sourceKind: "browser-approval",
    sourceId: timedOutRecord.sourceId,
    ownerId: timedOutRecord.owner.id,
    expectedRevision: timedOutRecord.revision,
    actionId: "approve-once",
  });
  assert.equal(resolveTimedOut.accepted, false);

  // Closed project cancels pending project question
  const q = questions.askQuestion({
    projectId: "proj-1",
    projectLabel: "Checkout Demo",
    question: "Include shipping fee cue?",
    reason: "Clarify scope before generating story.",
    options: [
      { id: "yes", label: "Yes, include it", tone: "positive" },
      { id: "no", label: "No, skip it", tone: "negative" },
    ],
  });
  questions.closeProject("proj-1");
  const qRes = await q.result;
  assert.equal(qRes.answered, false);
  if (!qRes.answered) assert.equal(qRes.state, "cancelled");
  assert.equal(sourceCalls, 0);
});

test("denying a Pack request authorizes no op and allowing one Pack origin keeps other Packs and origins outside grant", async (t) => {
  const dir = await workspace(t);
  const win = fakeWindow();
  const browserApprovals = new BrowserOriginApprovalManager();
  const siteStore = PackSiteApprovalStore.forUserData(dir);
  const service = new DirectorDecisionService({
    packChoices: { list: async () => [], resolve: async () => { throw new Error("unused"); } },
    browserApprovals,
    projectQuestions: new ProjectQuestionProducer(),
    historyStore: new DirectorDecisionHistoryStore(dir),
  });

  // 1. Deny Pack A request for https://deny.example
  const denyPrompt = browserApprovals.requestApproval(
    win,
    "https://deny.example",
    undefined,
    "pack",
    "pack:pack-a",
  );
  const denyList = await service.list(win);
  const denyDecision = denyList.decisions.find((d) => d.originScopeKey === "https://deny.example");
  assert.ok(denyDecision);
  const denyRes = await service.resolve(win, {
    decisionId: denyDecision.id,
    sourceKind: "browser-approval",
    sourceId: denyDecision.sourceId,
    ownerId: "pack:pack-a",
    expectedRevision: denyDecision.revision,
    actionId: "deny",
  });
  assert.equal(denyRes.accepted, true);
  assert.equal(denyRes.decision.redactedOutcome, "Denied");
  assert.deepEqual(await denyPrompt, { approved: false, reason: "denied" });
  assert.equal((await siteStore.get("pack:pack-a")).origins.includes("https://deny.example"), false);

  // 2. Allow Pack A for https://allowed.example -> Pack B and https://other.example stay outside grant
  const allowPrompt = browserApprovals.requestApproval(
    win,
    "https://allowed.example",
    undefined,
    "pack",
    "pack:pack-a",
  );
  const allowList = await service.list(win);
  const allowDecision = allowList.decisions.find((d) => d.originScopeKey === "https://allowed.example");
  assert.ok(allowDecision);
  const allowRes = await service.resolve(win, {
    decisionId: allowDecision.id,
    sourceKind: "browser-approval",
    sourceId: allowDecision.sourceId,
    ownerId: "pack:pack-a",
    expectedRevision: allowDecision.revision,
    actionId: "allow-pack",
  });
  assert.equal(allowRes.accepted, true);
  assert.deepEqual(await allowPrompt, { approved: true });
  await siteStore.approve("pack:pack-a", "https://allowed.example");

  assert.equal((await siteStore.get("pack:pack-a")).origins.includes("https://allowed.example"), true);
  assert.equal((await siteStore.get("pack:pack-b")).origins.includes("https://allowed.example"), false);
  assert.equal((await siteStore.get("pack:pack-a")).origins.includes("https://other.example"), false);
});

test("after restart, durable redacted history is readable, not actionable, and nothing is replayed", async (t) => {
  const dir = await workspace(t);
  const win = fakeWindow();
  const browserApprovals = new BrowserOriginApprovalManager();
  const historyStore = new DirectorDecisionHistoryStore(dir);
  const service = new DirectorDecisionService({
    packChoices: { list: async () => [], resolve: async () => { throw new Error("unused"); } },
    browserApprovals,
    projectQuestions: new ProjectQuestionProducer(),
    historyStore,
  });

  const prompt = browserApprovals.requestApproval(
    win,
    "https://shop.example/checkout?secret=123#frag",
    undefined,
    "pack",
    "pack:pack-a",
  );
  const liveList = await service.list(win);
  const liveDecision = liveList.decisions[0]!;
  await service.resolve(win, {
    decisionId: liveDecision.id,
    sourceKind: "browser-approval",
    sourceId: liveDecision.sourceId,
    ownerId: liveDecision.owner.id,
    expectedRevision: liveDecision.revision,
    actionId: "allow-pack",
  });
  assert.deepEqual(await prompt, { approved: true });

  // Verify persisted file has redacted origin (no query string/fragment)
  const rawHistory = await readFile(path.join(dir, "director-decisions-history.json"), "utf8");
  assert.equal(rawHistory.includes("secret=123"), false);
  assert.equal(rawHistory.includes("#frag"), false);
  assert.equal(rawHistory.includes("https://shop.example"), true);

  // Simulate app restart with fresh stores/managers
  const restartedApprovals = new BrowserOriginApprovalManager();
  let replayed = false;
  const restartedService = new DirectorDecisionService({
    packChoices: {
      list: async () => [],
      resolve: async () => {
        replayed = true;
        throw new Error("Should never replay");
      },
    },
    browserApprovals: restartedApprovals,
    projectQuestions: new ProjectQuestionProducer(),
    historyStore: new DirectorDecisionHistoryStore(dir),
  });

  const afterRestart = await restartedService.list(win);
  assert.equal(afterRestart.decisions.length, 1);
  const item = afterRestart.decisions[0]!;
  assert.equal(item.state, "answered");
  assert.equal(item.actionable, false);
  assert.deepEqual(item.actions, []);
  assert.equal(restartedApprovals.listDecisions(win).length, 0);

  const replayAttempt = await restartedService.resolve(win, {
    decisionId: item.id,
    sourceKind: item.sourceKind,
    sourceId: item.sourceId,
    ownerId: item.owner.id,
    expectedRevision: item.revision,
    actionId: "allow-pack",
  });
  assert.equal(replayAttempt.accepted, false);
  assert.equal(replayed, false);
});

test("failed history write does not cause a second source action", async (t) => {
  const dir = await workspace(t);
  const win = fakeWindow();
  const questions = new ProjectQuestionProducer();
  let answerCount = 0;
  const originalAnswer = questions.answerQuestion.bind(questions);
  questions.answerQuestion = (req) => {
    answerCount += 1;
    return originalAnswer(req);
  };

  const failingHistory = new DirectorDecisionHistoryStore(dir, async () => {
    throw new Error("disk full");
  });
  const service = new DirectorDecisionService({
    packChoices: { list: async () => [], resolve: async () => { throw new Error("unused"); } },
    browserApprovals: new BrowserOriginApprovalManager(),
    projectQuestions: questions,
    historyStore: failingHistory,
  });

  const q = questions.askQuestion({
    projectId: "proj-1",
    projectLabel: "Checkout Demo",
    question: "Use short or full narration?",
    reason: "Choose narration length.",
    options: [
      { id: "short", label: "Short" },
      { id: "full", label: "Full" },
    ],
  });
  const list = await service.list(win);
  const d = list.decisions[0]!;

  const res = await service.resolve(win, {
    decisionId: d.id,
    sourceKind: "project-question",
    sourceId: d.sourceId,
    ownerId: d.owner.id,
    expectedRevision: d.revision,
    actionId: "short",
  });
  assert.equal(res.accepted, true);
  assert.equal(res.historyWriteFailed, true);
  assert.equal(answerCount, 1);
  assert.deepEqual(await q.result, { answered: true, optionId: "short", label: "Short" });

  // Retrying after failed history write must not run the source action again
  const retry = await service.resolve(win, {
    decisionId: d.id,
    sourceKind: "project-question",
    sourceId: d.sourceId,
    ownerId: d.owner.id,
    expectedRevision: d.revision,
    actionId: "short",
  });
  assert.equal(retry.accepted, false);
  assert.equal(answerCount, 1);
});

test("renderer decision card cancels confirmation without resolving and renders distinct states", () => {
  type FakeEl = {
    tagName: string;
    className: string;
    textContent: string;
    disabled: boolean;
    type?: string;
    dataset: Record<string, string>;
    children: FakeEl[];
    attributes: Record<string, string>;
    listeners: Record<string, Array<() => void>>;
    classList: { add: (...names: string[]) => void; contains: (name: string) => boolean };
    setAttribute: (k: string, v: string) => void;
    addEventListener: (ev: string, fn: () => void) => void;
    append: (...nodes: FakeEl[]) => void;
    click: () => void;
  };
  const makeEl = (tag: string): FakeEl => {
    const classes = new Set<string>();
    const el: FakeEl = {
      tagName: tag.toUpperCase(),
      className: "",
      textContent: "",
      disabled: false,
      dataset: {},
      children: [],
      attributes: {},
      listeners: {},
      classList: {
        add: (...names) => names.forEach((n) => classes.add(n)),
        contains: (name) => classes.has(name) || el.className.split(/\s+/u).includes(name),
      },
      setAttribute: (k, v) => { el.attributes[k] = v; },
      addEventListener: (ev, fn) => {
        el.listeners[ev] ??= [];
        el.listeners[ev]!.push(fn);
      },
      append: (...nodes) => { el.children.push(...nodes); },
      click: () => {
          if (el.disabled) return;
        for (const fn of el.listeners.click ?? []) fn();
      },
    };
    return el;
  };
  (globalThis as unknown as { document: { createElement: (t: string) => FakeEl } }).document = {
    createElement: makeEl,
  };

  let resolvedCount = 0;
  let confirmShown = 0;
  const pendingDecision: DirectorDecisionRecord = {
    id: "browser-approval:req-1",
    sourceKind: "browser-approval",
    sourceId: "req-1",
    owner: { id: "pack:p1", kind: "pack", label: "Pack 1", routeKey: "pack:p1" },
    question: "Allow access to shop.example?",
    reason: "Open shop.example",
    actions: [
      { id: "allow-pack", label: "Allow for this Pack", tone: "positive", requiresConfirmation: true },
      { id: "deny", label: "Do not allow", tone: "negative" },
    ],
    state: "pending",
    revision: 1,
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
    actionable: true,
  };

  const card = renderDirectorDecisionCard(pendingDecision, {
    resolve: () => { resolvedCount += 1; },
    openOwner: () => undefined,
    openInbox: () => undefined,
    refresh: () => undefined,
    confirm: () => {
      confirmShown += 1;
      // User cancels confirmation: do not invoke onConfirm
    },
  }) as unknown as FakeEl;

  assert.equal(directorDecisionOwnerLabel({
    ...pendingDecision,
    owner: {
      ...pendingDecision.owner,
      id: "icon-workspace-e3f15c30-1234-5678-90ab-cdef12345678",
      label: "Pack icon-workspace-e3f15c30-1234-5678-90ab-cdef12345678",
    },
  }, "Azure Pack"), "Azure Pack");
  assert.equal(directorDecisionOwnerLabel({
    ...pendingDecision,
    owner: {
      ...pendingDecision.owner,
      id: "icon-workspace-e3f15c30-1234-5678-90ab-cdef12345678",
      label: "Pack icon-workspace-e3f15c30-1234-5678-90ab-cdef12345678",
    },
  }), "Pack");

  const findButtons = (node: FakeEl): FakeEl[] => {
    const out: FakeEl[] = [];
    if (node.tagName === "BUTTON") out.push(node);
    for (const child of node.children) out.push(...findButtons(child));
    return out;
  };
  const allowBtn = findButtons(card).find((b) => b.dataset.decisionAction === "allow-pack");
  assert.ok(allowBtn);
  assert.match(allowBtn.className, /button-primary/u);
  assert.doesNotMatch(allowBtn.children.map((child) => child.textContent).join(""), /[✓✕]/u);
  allowBtn.click();
  assert.equal(confirmShown, 1);
  assert.equal(resolvedCount, 0);

  const inbox = renderDirectorDecisionInbox({
    decisions: [
      pendingDecision,
      { ...pendingDecision, id: "d2", state: "timed-out", actionable: false, actions: [], redactedOutcome: "Timed out" },
      { ...pendingDecision, id: "d3", state: "stale", actionable: false, actions: [], redactedOutcome: "Stale" },
    ],
  }, {
    resolve: () => undefined,
    openOwner: () => undefined,
    openInbox: () => undefined,
    refresh: () => undefined,
  }) as unknown as FakeEl;
  assert.equal(inbox.children.length, 2); // Needs you + Answered sections

  let clearCalls = 0;
  const inboxWithClear = renderDirectorDecisionInbox({
    decisions: [
      { ...pendingDecision, id: "pending-no-action", actionable: false, actions: [] },
      { ...pendingDecision, id: "resolving", state: "resolving", actionable: false, actions: [] },
      { ...pendingDecision, id: "answered", state: "answered", actionable: false, actions: [] },
    ],
  }, {
    resolve: () => undefined,
    openOwner: () => undefined,
    openInbox: () => undefined,
    refresh: () => undefined,
    clearAnswered: () => { clearCalls += 1; },
  }) as unknown as FakeEl;
  const findText = (node: FakeEl, text: string): FakeEl | undefined =>
    node.textContent === text
      ? node
      : node.children.map((child) => findText(child, text)).find(Boolean);
  assert.ok(findText(inboxWithClear, "Needs you"));
  const clear = findText(inboxWithClear, "Clear answered");
  assert.ok(clear);
  clear.click();
  assert.equal(clearCalls, 1);
  const pendingSection = inboxWithClear.children[0]!;
  const answeredSection = inboxWithClear.children[1]!;
  assert.equal(
    pendingSection.children.filter((child) =>
      child.className.split(/\s+/u).includes("decision")).length,
    2,
  );
  assert.equal(
    answeredSection.children.filter((child) =>
      child.className.split(/\s+/u).includes("decision")).length,
    1,
  );

  const clearing = renderDirectorDecisionInbox({
    decisions: [{ ...pendingDecision, state: "answered", actionable: false, actions: [] }],
  }, {
    resolve: () => undefined,
    openOwner: () => undefined,
    openInbox: () => undefined,
    refresh: () => undefined,
    clearAnswered: () => undefined,
    clearAnsweredPending: true,
  }) as unknown as FakeEl;
  assert.equal(findText(clearing, "Clear answered")?.disabled, true);

  const cleared = renderDirectorDecisionInbox({ decisions: [pendingDecision] }, {
    resolve: () => undefined,
    openOwner: () => undefined,
    openInbox: () => undefined,
    refresh: () => undefined,
    clearAnswered: () => undefined,
    clearAnsweredStatus:
      "Answered decisions cleared. Decisions that need you were kept.",
  }) as unknown as FakeEl;
  assert.ok(findText(
    cleared,
    "Answered decisions cleared. Decisions that need you were kept.",
  ));
});

test("renderer browser approval stays disabled across rerenders and settles only its exact request", async () => {
  type PendingElement = {
    tagName: string;
    className: string;
    textContent: string;
    disabled: boolean;
    dataset: Record<string, string>;
    children: PendingElement[];
    attributes: Record<string, string>;
    listeners: Record<string, Array<() => void>>;
    classList: { add: (...names: string[]) => void };
    setAttribute(name: string, value: string): void;
    addEventListener(event: string, listener: () => void): void;
    append(...nodes: PendingElement[]): void;
    click(): void;
  };
  const createElement = (tag: string): PendingElement => {
    const element: PendingElement = {
      tagName: tag.toUpperCase(),
      className: "",
      textContent: "",
      disabled: false,
      dataset: {},
      children: [],
      attributes: {},
      listeners: {},
      classList: { add: () => undefined },
      setAttribute(name, value) { this.attributes[name] = value; },
      addEventListener(event, listener) {
        this.listeners[event] ??= [];
        this.listeners[event]!.push(listener);
      },
      append(...nodes) { this.children.push(...nodes); },
      click() {
        if (this.disabled) return;
        for (const listener of this.listeners.click ?? []) listener();
      },
    };
    return element;
  };
  (globalThis as unknown as { document: { createElement: typeof createElement } }).document = {
    createElement,
  };
  const decision = (requestId: string): DirectorDecisionRecord => ({
    id: `browser-approval:${requestId}`,
    sourceKind: "browser-approval",
    sourceId: requestId,
    owner: { id: "pack:p1", kind: "pack", label: "Pack 1", routeKey: "pack:p1" },
    question: `Allow ${requestId}?`,
    reason: "Open the site.",
    actions: [
      { id: "allow-pack", label: "Allow for this Pack", tone: "positive" },
      { id: "deny", label: "Do not allow", tone: "negative" },
    ],
    state: "pending",
    revision: 1,
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
    actionable: true,
  });
  const buttons = (node: PendingElement): PendingElement[] => [
    ...(node.tagName === "BUTTON" ? [node] : []),
    ...node.children.flatMap(buttons),
  ];
  let release: (() => void) | null = null;
  let submissions = 0;
  let rerenders = 0;
  const first = decision("request-a");
  const actions = {
    resolve: (record: DirectorDecisionRecord) => {
      submissions += 1;
      if (record.sourceId === "request-a") {
        return new Promise<void>((resolve) => { release = resolve; });
      }
      return Promise.resolve();
    },
    openOwner: () => undefined,
    openInbox: () => undefined,
    refresh: () => { rerenders += 1; },
  };

  const original = renderDirectorDecisionCard(first, actions) as unknown as PendingElement;
  const originalButtons = buttons(original).filter((button) =>
    Boolean(button.dataset.decisionAction));
  originalButtons[0]!.click();
  originalButtons[0]!.click();
  assert.equal(submissions, 1);
  assert.ok(originalButtons.every((button) => button.disabled));

  const rerendered = renderDirectorDecisionCard(first, actions) as unknown as PendingElement;
  assert.ok(buttons(rerendered)
    .filter((button) => Boolean(button.dataset.decisionAction))
    .every((button) => button.disabled));

  const unrelated = renderDirectorDecisionCard(
    decision("request-b"),
    actions,
  ) as unknown as PendingElement;
  const unrelatedButtons = buttons(unrelated)
    .filter((button) => Boolean(button.dataset.decisionAction));
  assert.ok(unrelatedButtons.every((button) => !button.disabled));
  unrelatedButtons[1]!.click();
  assert.equal(submissions, 2);

  release!();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(rerenders, 0);
});

test("renderer browser approval re-enables on exact request failure", async () => {
  type FailureElement = {
    tagName: string;
    className: string;
    textContent: string;
    disabled: boolean;
    dataset: Record<string, string>;
    children: FailureElement[];
    attributes: Record<string, string>;
    listeners: Record<string, Array<() => void>>;
    classList: { add: (...names: string[]) => void };
    setAttribute(name: string, value: string): void;
    addEventListener(event: string, listener: () => void): void;
    append(...nodes: FailureElement[]): void;
    click(): void;
  };
  const createElement = (tag: string): FailureElement => {
    const element: FailureElement = {
      tagName: tag.toUpperCase(),
      className: "",
      textContent: "",
      disabled: false,
      dataset: {},
      children: [],
      attributes: {},
      listeners: {},
      classList: { add: () => undefined },
      setAttribute(name, value) { this.attributes[name] = value; },
      addEventListener(event, listener) {
        this.listeners[event] ??= [];
        this.listeners[event]!.push(listener);
      },
      append(...nodes) { this.children.push(...nodes); },
      click() {
        if (this.disabled) return;
        for (const listener of this.listeners.click ?? []) listener();
      },
    };
    return element;
  };
  (globalThis as unknown as { document: { createElement: typeof createElement } }).document = {
    createElement,
  };
  const record: DirectorDecisionRecord = {
    id: "browser-approval:request-failure",
    sourceKind: "browser-approval",
    sourceId: "request-failure",
    owner: { id: "pack:p1", kind: "pack", label: "Pack 1", routeKey: "pack:p1" },
    question: "Allow access?",
    reason: "Open the site.",
    actions: [
      { id: "allow-pack", label: "Allow for this Pack", tone: "positive" },
      { id: "deny", label: "Do not allow", tone: "negative" },
    ],
    state: "pending",
    revision: 1,
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
    actionable: true,
  };
  const findButtons = (node: FailureElement): FailureElement[] => [
    ...(node.tagName === "BUTTON" ? [node] : []),
    ...node.children.flatMap(findButtons),
  ];
  let reject: ((error: Error) => void) | null = null;
  let refreshes = 0;
  const card = renderDirectorDecisionCard(record, {
    resolve: () => new Promise<void>((_resolve, rejectPromise) => { reject = rejectPromise; }),
    openOwner: () => undefined,
    openInbox: () => undefined,
    refresh: () => { refreshes += 1; },
  }) as unknown as FailureElement;
  const actionButtons = findButtons(card).filter((button) =>
    Boolean(button.dataset.decisionAction));
  actionButtons[0]!.click();
  assert.ok(actionButtons.every((button) => button.disabled));
  reject!(new Error("IPC failed"));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(refreshes, 1);
  assert.ok(actionButtons.every((button) => !button.disabled));
});

test("bindProjectQuestionsToProjectStore cancels pending questions on project switch and close", async () => {
  const questions = new ProjectQuestionProducer();
  let currentProjectId: string | null = "proj-1";
  const listeners = new Set<(change: ProjectStoreQuestionChange) => void>();
  const store = {
    hasOpenProject: () => currentProjectId !== null,
    getOpenProjectContext: () => ({ project: { id: currentProjectId! } }),
    onDidChange: (listener: (change: ProjectStoreQuestionChange) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const emit = (change: ProjectStoreQuestionChange) => {
    for (const listener of listeners) listener(change);
  };

  bindProjectQuestionsToProjectStore(store, questions);

  const q1 = questions.askQuestion({
    questionId: "q-switch",
    projectId: "proj-1",
    projectLabel: "Project One",
    question: "Which build?",
    reason: "Pick one",
    options: [
      { id: "a", label: "A" },
      { id: "b", label: "B" },
    ],
  });

  // Saving or reloading the same project keeps the pending question open.
  emit({ kind: "saved", context: { project: { id: "proj-1" } } });
  emit({ kind: "opened", context: { project: { id: "proj-1" } } });
  assert.equal(questions.getDecision("q-switch")?.state, "pending");

  // Switching to another project cancels pending questions for the previous project.
  currentProjectId = "proj-2";
  emit({ kind: "opened", context: { project: { id: "proj-2" } } });
  assert.deepEqual(await q1.result, {
    answered: false,
    state: "cancelled",
    reason: "Project closed",
  });
  assert.equal(questions.getDecision("q-switch")?.state, "cancelled");

  // Closing the active project cancels its pending questions.
  const q2 = questions.askQuestion({
    questionId: "q-close",
    projectId: "proj-2",
    projectLabel: "Project Two",
    question: "Which target?",
    reason: "Pick one",
    options: [
      { id: "a", label: "A" },
      { id: "b", label: "B" },
    ],
  });
  currentProjectId = null;
  emit({ kind: "closed" });
  assert.deepEqual(await q2.result, {
    answered: false,
    state: "cancelled",
    reason: "Project closed",
  });
  assert.equal(questions.getDecision("q-close")?.state, "cancelled");
});

test("Pack-scoped browser approval with no renderer answer stays pending and resolves from Director", async (t) => {
  const dir = await workspace(t);
  const sent: Array<{ channel: string; payload: unknown }> = [];
  const win = {
    isDestroyed: () => false,
    once: () => undefined,
    removeListener: () => undefined,
    webContents: {
      isDestroyed: () => false,
      send: (channel: string, payload: unknown) => {
        sent.push({ channel, payload });
      },
    },
  } as unknown as BrowserWindow;

  const browserApprovals = new BrowserOriginApprovalManager();
  const service = new DirectorDecisionService({
    packChoices: { list: async () => [], resolve: async () => { throw new Error("unused"); } },
    browserApprovals,
    projectQuestions: new ProjectQuestionProducer(),
    historyStore: new DirectorDecisionHistoryStore(dir),
  });

  // Renderer does not answer when Pack is not open; request stays pending.
  const prompt = browserApprovals.requestApproval(
    win,
    "https://iconcloud.design/icons",
    undefined,
    "pack",
    "pack:icon-workspace-x",
  );

  const pendingForPack = browserApprovals.listPendingRequests(win, "pack:icon-workspace-x");
  assert.equal(pendingForPack.length, 1);
  assert.equal(pendingForPack[0]?.origin, "https://iconcloud.design");
  assert.equal(pendingForPack[0]?.packScopeKey, "pack:icon-workspace-x");
  assert.equal(browserApprovals.listPendingRequests(win, "pack:other").length, 0);

  const listed = await service.list(win);
  const decision = listed.decisions.find((item) => item.sourceKind === "browser-approval");
  assert.ok(decision);
  assert.equal(decision.state, "pending");
  assert.equal(decision.owner.id, "pack:icon-workspace-x");
  assert.equal(decision.actions.some((action) => action.id === "allow-pack"), true);

  const resolved = await service.resolve(win, {
    decisionId: decision.id,
    sourceKind: "browser-approval",
    sourceId: decision.sourceId,
    ownerId: "pack:icon-workspace-x",
    expectedRevision: decision.revision,
    actionId: "allow-pack",
  });
  assert.equal(resolved.accepted, true);
  assert.equal(resolved.decision.state, "answered");
  assert.deepEqual(await prompt, { approved: true });
  assert.equal(browserApprovals.listPendingRequests(win, "pack:icon-workspace-x").length, 0);
  assert.equal(
    sent.some((entry) => entry.channel === "browser-agent:origin-approval-cancelled" && entry.payload === decision.sourceId),
    true,
  );
});

test("browser approval answered in the originating chat immediately settles the inbox record", async () => {
  const win = fakeWindow();
  const browserApprovals = new BrowserOriginApprovalManager();
  const prompt = browserApprovals.requestApproval(
    win,
    "https://iconcloud.design",
    undefined,
    "pack",
    "pack:icon-workspace-x",
  );
  const pending = browserApprovals.listDecisions(win)[0]!;
  browserApprovals.resolve(win, pending.sourceId, true);

  assert.deepEqual(await prompt, { approved: true });
  const settled = browserApprovals.listDecisions(win)[0]!;
  assert.equal(settled.state, "answered");
  assert.equal(settled.actionable, false);
  assert.equal(settled.redactedOutcome, "Approved for this Pack");
  assert.equal(settled.selectedActionId, "allow-pack");
  assert.deepEqual(settled.actions, []);
});

test("scoped browser approvals resolve in one click without confirmation dialog and ignore double-clicks", async () => {
  type FakeEl = {
    tagName: string;
    className: string;
    textContent: string;
    type?: string;
    disabled?: boolean;
    id?: string;
    dataset: Record<string, string>;
    children: FakeEl[];
    attributes: Record<string, string>;
    listeners: Record<string, Array<() => void>>;
    classList: { add: (...names: string[]) => void; contains: (name: string) => boolean };
    setAttribute: (k: string, v: string) => void;
    addEventListener: (ev: string, fn: () => void) => void;
    append: (...nodes: FakeEl[]) => void;
    click: () => void;
  };
  const makeEl = (tag: string): FakeEl => {
    const classes = new Set<string>();
    const el: FakeEl = {
      tagName: tag.toUpperCase(),
      className: "",
      textContent: "",
      dataset: {},
      children: [],
      attributes: {},
      listeners: {},
      classList: {
        add: (...names) => names.forEach((n) => classes.add(n)),
        contains: (name) => classes.has(name) || el.className.split(/\s+/u).includes(name),
      },
      setAttribute: (k, v) => { el.attributes[k] = v; },
      addEventListener: (ev, fn) => {
        el.listeners[ev] ??= [];
        el.listeners[ev]!.push(fn);
      },
      append: (...nodes) => { el.children.push(...nodes); },
      click: () => {
        if (el.disabled) return;
        for (const fn of el.listeners.click ?? []) fn();
      },
    };
    return el;
  };
  (globalThis as unknown as { document: { createElement: (t: string) => FakeEl } }).document = {
    createElement: makeEl,
  };

  const win = fakeWindow();
  const browserApprovals = new BrowserOriginApprovalManager();
  const packPrompt = browserApprovals.requestApproval(
    win,
    "https://iconcloud.design",
    undefined,
    "pack",
    "pack:icon-workspace-x",
  );
  const componentPrompt = browserApprovals.requestComponentActionApproval(
    win,
    "https://portal.azure.com",
    {
      site: "portal.azure.com",
      controlLabel: "Create",
      action: "open",
      inputKind: "click",
      reason: "Open create blade",
    },
    undefined,
    "pack",
    "pack:icon-workspace-x",
  );

  const decisions = browserApprovals.listDecisions(win);
  assert.equal(decisions.length, 2);

  const findButtons = (node: FakeEl): FakeEl[] => {
    const out: FakeEl[] = [];
    if (node.tagName === "BUTTON") out.push(node);
    for (const child of node.children) out.push(...findButtons(child));
    return out;
  };

  const packDecision = decisions.find((d) => d.originScopeKey === "https://iconcloud.design")!;
  assert.equal(packDecision.actions.some((a) => a.requiresConfirmation), false);

  const componentDecision = decisions.find((d) => d.originScopeKey === "https://portal.azure.com")!;
  const approveOnceAction = componentDecision.actions.find((a) => a.id === "approve-once");
  assert.equal(approveOnceAction?.requiresConfirmation, true);

  let confirmCalls = 0;
  const resolvedActions: string[] = [];
  const card = renderDirectorDecisionCard(packDecision, {
    resolve: (_decision, action) => {
      resolvedActions.push(action.id);
    },
    openOwner: () => undefined,
    openInbox: () => undefined,
    refresh: () => undefined,
    confirm: () => {
      confirmCalls += 1;
    },
  }) as unknown as FakeEl;

  const buttons = findButtons(card).filter((b) => Boolean(b.dataset.decisionAction));
  const allowBtn = buttons.find((b) => b.dataset.decisionAction === "allow-pack")!;
  const denyBtn = buttons.find((b) => b.dataset.decisionAction === "deny")!;

  allowBtn.click();
  allowBtn.click();
  denyBtn.click();

  assert.equal(confirmCalls, 0);
  assert.deepEqual(resolvedActions, ["allow-pack"]);
  assert.equal(allowBtn.disabled, true);
  assert.equal(denyBtn.disabled, true);

  // Component-action approval retains confirmation before resolving.
  let componentConfirmCalls = 0;
  const componentResolved: string[] = [];
  const componentCard = renderDirectorDecisionCard(componentDecision, {
    resolve: (_decision, action) => {
      componentResolved.push(action.id);
    },
    openOwner: () => undefined,
    openInbox: () => undefined,
    refresh: () => undefined,
    confirm: (_d, _a, onConfirm) => {
      componentConfirmCalls += 1;
      onConfirm();
    },
  }) as unknown as FakeEl;
  const approveOnceBtn = findButtons(componentCard).find((b) => b.dataset.decisionAction === "approve-once")!;
  approveOnceBtn.click();
  assert.equal(componentConfirmCalls, 1);
  assert.deepEqual(componentResolved, ["approve-once"]);

  // Rejected async resolve and synchronous throw both show an error alert and permit retry.
  const findAlerts = (node: FakeEl): FakeEl[] => {
    const out: FakeEl[] = [];
    if (node.attributes.role === "alert") out.push(node);
    for (const child of node.children) out.push(...findAlerts(child));
    return out;
  };
  let attemptCount = 0;
  const retryCard = renderDirectorDecisionCard(packDecision, {
    resolve: async () => {
      attemptCount += 1;
      if (attemptCount === 1) throw new Error("network error");
    },
    openOwner: () => undefined,
    openInbox: () => undefined,
    refresh: () => undefined,
  }) as unknown as FakeEl;
  const retryAllowBtn = findButtons(retryCard).find((b) => b.dataset.decisionAction === "allow-pack")!;
  retryAllowBtn.click();
  assert.equal(retryAllowBtn.disabled, true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(retryAllowBtn.disabled, false);
  const asyncAlerts = findAlerts(retryCard);
  assert.equal(asyncAlerts.length, 1);
  assert.equal(asyncAlerts[0]!.textContent, "network error");
  retryAllowBtn.click();
  assert.equal(attemptCount, 2);
  await new Promise((resolve) => setTimeout(resolve, 0));

  let syncAttemptCount = 0;
  const syncRetryCard = renderDirectorDecisionCard(packDecision, {
    resolve: () => {
      syncAttemptCount += 1;
      if (syncAttemptCount === 1) throw new Error("sync failure");
    },
    openOwner: () => undefined,
    openInbox: () => undefined,
    refresh: () => undefined,
  }) as unknown as FakeEl;
  const syncRetryBtn = findButtons(syncRetryCard).find((b) => b.dataset.decisionAction === "allow-pack")!;
  syncRetryBtn.click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(syncRetryBtn.disabled, false);
  const syncAlerts = findAlerts(syncRetryCard);
  assert.equal(syncAlerts.length, 1);
  assert.equal(syncAlerts[0]!.textContent, "sync failure");
  syncRetryBtn.click();
  assert.equal(syncAttemptCount, 2);

  browserApprovals.resolve(win, packDecision.sourceId, false);
  await packPrompt;
  browserApprovals.resolve(win, componentDecision.sourceId, { choice: "skip" });
  await componentPrompt;
});

test("completed decision cards collapse by default with accessible summary while pending cards stay expanded", () => {
  type FakeEl = {
    tagName: string;
    className: string;
    textContent: string;
    open?: boolean;
    id?: string;
    dataset: Record<string, string>;
    children: FakeEl[];
    attributes: Record<string, string>;
    listeners: Record<string, Array<() => void>>;
    classList: { add: (...names: string[]) => void; contains: (name: string) => boolean };
    setAttribute: (k: string, v: string) => void;
    addEventListener: (ev: string, fn: () => void) => void;
    append: (...nodes: FakeEl[]) => void;
  };
  const makeEl = (tag: string): FakeEl => {
    const classes = new Set<string>();
    const el: FakeEl = {
      tagName: tag.toUpperCase(),
      className: "",
      textContent: "",
      dataset: {},
      children: [],
      attributes: {},
      listeners: {},
      classList: {
        add: (...names) => names.forEach((n) => classes.add(n)),
        contains: (name) => classes.has(name) || el.className.split(/\s+/u).includes(name),
      },
      setAttribute: (k, v) => { el.attributes[k] = v; },
      addEventListener: (ev, fn) => {
        el.listeners[ev] ??= [];
        el.listeners[ev]!.push(fn);
      },
      append: (...nodes) => { el.children.push(...nodes); },
    };
    return el;
  };
  (globalThis as unknown as { document: { createElement: (t: string) => FakeEl } }).document = {
    createElement: makeEl,
  };

  const findAll = (node: FakeEl, pred: (el: FakeEl) => boolean): FakeEl[] => {
    const out: FakeEl[] = [];
    if (pred(node)) out.push(node);
    for (const child of node.children) out.push(...findAll(child, pred));
    return out;
  };

  const actions = {
    resolve: () => undefined,
    openOwner: () => undefined,
    openInbox: () => undefined,
    refresh: () => undefined,
  };

  const pendingRecord: DirectorDecisionRecord = {
    id: "browser-approval:pending-1",
    sourceKind: "browser-approval",
    sourceId: "pending-1",
    owner: { id: "pack:p1", kind: "pack", label: "Azure Pack", routeKey: "pack:p1" },
    question: "Allow access to iconcloud.design?",
    reason: "Allow Demo Creator to open https://iconcloud.design.",
    actions: [
      { id: "allow-pack", label: "Allow for this Pack", tone: "positive" },
      { id: "deny", label: "Do not allow", tone: "negative" },
    ],
    state: "pending",
    revision: 1,
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
    actionable: true,
  };

  const pendingCard = renderDirectorDecisionCard(pendingRecord, actions, true) as unknown as FakeEl;
  assert.equal(findAll(pendingCard, (el) => el.tagName === "DETAILS").length, 0);
  assert.equal(findAll(pendingCard, (el) => el.tagName === "BUTTON" && Boolean(el.dataset.decisionAction)).length, 2);

  for (const sourceKind of ["browser-approval", "worker-approval"] as const) {
    for (const [state, outcome] of [
      ["answered", "Approved"],
      ["timed-out", "Timed out"],
      ["stale", "Stale"],
      ["cancelled", "Cancelled"],
    ] as const) {
      const settledRecord: DirectorDecisionRecord = {
        ...pendingRecord,
        sourceKind,
        id: `${sourceKind}:${state}-1`,
        state,
        actionable: false,
        actions: [],
        redactedOutcome: outcome,
      };
      const card = renderDirectorDecisionCard(settledRecord, actions, true) as unknown as FakeEl;
      assert.equal(card.classList.contains("decision-completed"), true);
      const details = findAll(card, (el) => el.tagName === "DETAILS");
      assert.equal(details.length, 1);
      assert.notEqual(details[0]!.open, true);

      const summaries = findAll(details[0]!, (el) => el.tagName === "SUMMARY");
      assert.equal(summaries.length, 1);
      const titleId = card.attributes["aria-labelledby"];
      assert.ok(titleId);
      assert.equal(findAll(summaries[0]!, (el) => el.id === titleId).length, 1);

      const badges = findAll(summaries[0]!, (el) => el.classList.contains(`decision-state-${state}`));
      assert.equal(badges.length, 1);
      assert.equal(badges[0]!.textContent, outcome);

      const bodyDetails = findAll(details[0]!, (el) => el.classList.contains("decision-body"));
      assert.equal(bodyDetails.length, 1);
      assert.equal(findAll(bodyDetails[0]!, (el) => el.tagName === "P" && el.textContent.includes("iconcloud.design")).length, 1);
      assert.equal(findAll(bodyDetails[0]!, (el) => el.classList.contains("decision-chat-link")).length, 1);
    }
  }

  // Failed approvals and records with errorMessage stay expanded so errors remain visible.
  const failedApproval = renderDirectorDecisionCard({
    ...pendingRecord,
    id: "browser-approval:failed-1",
    state: "failed",
    actionable: false,
    actions: [],
    redactedOutcome: "Failed",
    errorMessage: "Network failure",
  }, actions, true) as unknown as FakeEl;
  assert.equal(findAll(failedApproval, (el) => el.tagName === "DETAILS").length, 0);
  assert.equal(findAll(failedApproval, (el) => el.attributes.role === "alert").length, 1);

  // Non-approval records (pack-choice, project-question) keep their existing expanded presentation.
  for (const nonApprovalKind of ["pack-choice", "project-question"] as const) {
    const nonApprovalCard = renderDirectorDecisionCard({
      ...pendingRecord,
      sourceKind: nonApprovalKind,
      id: `${nonApprovalKind}:answered-1`,
      state: "answered",
      actionable: false,
      actions: [],
      redactedOutcome: "Answered: Option A",
    }, actions, true) as unknown as FakeEl;
    assert.equal(nonApprovalCard.classList.contains("decision-completed"), false);
    assert.equal(findAll(nonApprovalCard, (el) => el.tagName === "DETAILS").length, 0);
  }
});
