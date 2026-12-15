import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { access, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import * as ts from "typescript";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PackChatActivity } from "../src/renderer/pack-chat-activity.js";
import {
  directorActiveWork,
  directorNavigation,
  directorOwnerDisplayLabel,
  directorOwnerMatches,
  directorRowCanPreserveBrowser,
  directorStateLabel,
} from "../src/renderer/director-shell.js";
import {
  clearRecentOwners,
  directorRecentOwners,
  readClearedRecentOwners,
  workspaceStartupStatus,
} from "../src/renderer/director-home.js";
import {
  DirectorDraftStore,
  buildDirectorTargetOptions,
  directorChatTimelineItems,
  directorRetryDraft,
  directorProjectCandidateCurrent,
  applyDirectorProjectCandidate,
  authorizeDirectorA2UIAction,
  directorTimelineTerminalChanged,
  directorVisibleTimelineEntries,
  directorProjectActionBlocker,
  runDirectorCandidateAction,
  directorCandidateMutationActionVisible,
  insertDirectorVoiceText,
  prepareDirectorComposerMessage,
  DirectorCreationController,
  directorCreationSentAt,
  directorCreationUserMessages,
  directorSessionUserMessages,
  ComposerHistoryNavigator,
  composerHistoryEntries,
  composerHistoryDirection,
  directorUsesCreationRoute,
  directorTimelineActivityView,
  directorChiefPackSummaryUpdates,
  directorTimelineBrowserRow,
  directorTimelineMessageUpdates,
  directorWorkerChildContext,
  directorWorkerAttemptContext,
  acceptedPackReferenceLabel,
  acceptedPackReferenceKey,
  reconcileDirectorPackReferenceMentions,
  removeDirectorPackReferenceMention,
} from "../src/renderer/director-composer.js";
import { shouldAdoptActivePackChatRequest } from "../src/renderer/pack-chat-request.js";
import type { DirectorProjection, DirectorTimelineEntry } from "../src/shared/director.js";
import type {
  DirectorCreationProposal,
  DirectorCreationState,
} from "../src/shared/director-creation.js";

import { makeTestDirectory } from "./helpers.js";
test("Director navigation keeps the agreed order and has no Home destination", () => {
  assert.deepEqual(
    directorNavigation.map((item) => item.label),
    ["Chief Director", "Decision inbox", "Task board", "Active work", "Hierarchy"],
  );
  assert.equal(directorNavigation.some((item) => (item.label as string) === "Home"), false);
});

test("Chief browser action resolves the active tab for the status owner", () => {
  const entry = {
    ownerId: "pack-a",
    requestId: "request-a",
  } as DirectorTimelineEntry;
  const row = {
    id: "director:request-a",
    ownerId: "pack-a",
    source: "packs",
    taskId: "request-a",
    parentLogicalConversationId: "pack:pack-a",
    editionIds: [],
    state: "running",
    lastUpdatedAt: new Date().toISOString(),
    routeKey: "pack:pack-a",
    browserActivity: {
      browserId: "browser-a",
      tabId: "tab-a",
      site: "example.test",
      ownerId: "pack-a",
      ownerGeneration: 1,
    },
  } satisfies import("../src/shared/director.js").DirectorWorkRow;
  const projection = {
    work: [row],
  } as unknown as DirectorProjection;
  assert.equal(directorTimelineBrowserRow(projection, entry), row);
  assert.equal(directorTimelineBrowserRow(
    projection,
    { ...entry, ownerId: "pack-b" },
  ), null);
  const source = readFileSync("src/renderer/index.ts", "utf8");
  assert.match(source, /if \(directorDecisionsLoading\) \{\s+directorDecisionsRefreshQueued = true;/u);
  assert.match(source, /if \(directorDecisionsRefreshQueued\) \{\s+directorDecisionsRefreshQueued = false;\s+void refreshDirectorDecisions\(\);/u);
  assert.match(source, /const browserRow = directorTimelineBrowserRow\([\s\S]*Open browser tab/u);
  assert.doesNotMatch(source, /Open browser tab"\)[\s\S]*browser\.open/u);
});

test("Pack renderer adopts main-started requests but ignores other workspaces and self-owned requests", () => {
  const request = {
    workspaceId: "pack-a",
    workspaceKind: "icons" as const,
    requestId: "request-main",
    startedAt: "2026-12-05T17:00:00.000Z",
    binding: makeDirectorPackBinding(),
    message: "Open the site",
    events: [],
  };
  assert.equal(shouldAdoptActivePackChatRequest(request, "pack-a", null, null), true);
  assert.equal(shouldAdoptActivePackChatRequest(request, "pack-b", null, null), false);
  assert.equal(shouldAdoptActivePackChatRequest(request, "pack-a", "request-main", null), false);
  assert.equal(shouldAdoptActivePackChatRequest(request, "pack-a", null, "request-main"), false);
});

function makeDirectorPackBinding() {
  return {
    workspaceId: "pack-a",
    expectedWorkspaceRevision: 1,
    requestId: null,
    candidateId: null,
    expectedCandidateRevision: null,
    candidateHash: null,
    browserEpoch: null,
  };
}

test("Director owner labels replace Pack scope keys and raw workspace IDs", () => {
  const owner = {
    id: "pack:icon-workspace-b6e85741-bd31-4e19-bce4-7723907bda30",
    kind: "pack" as const,
    label: "Pack icon-workspace-b6e85741-bd31-4e19-bce4-7723907bda30",
  };
  assert.equal(directorOwnerDisplayLabel(owner, "Microsoft Azure"), "Microsoft Azure");
  assert.equal(directorOwnerDisplayLabel(owner), "Pack");
  assert.equal(directorOwnerDisplayLabel({ ...owner, label: "Microsoft Azure" }), "Microsoft Azure");
  assert.equal(directorOwnerMatches(owner, {
    id: "icon-workspace-b6e85741-bd31-4e19-bce4-7723907bda30",
    kind: "pack",
  }), true);
});

test("Director Pack work preserves only its active shared browser", () => {
  const owner = {
    id: "icon-workspace-azure",
    kind: "pack",
  } as const;
  const row = {
    id: "work-1",
    ownerId: owner.id,
    browserActivity: {
      browserId: "browser-azure",
      tabId: "tab-1",
      site: "iconcloud.design",
      ownerId: owner.id,
      ownerGeneration: 1,
    },
  } as never;
  assert.equal(directorRowCanPreserveBrowser(row, owner as never, true, "browser-azure"), true);
  assert.equal(directorRowCanPreserveBrowser(row, owner as never, false, "browser-azure"), false);
  assert.equal(directorRowCanPreserveBrowser(row, owner as never, true, "browser-other"), false);
  assert.equal(directorRowCanPreserveBrowser(
    row,
    { ...owner, id: "icon-workspace-other" } as never,
    true,
    "browser-azure",
  ), false);
});

test("Director creation hides the matching persisted echo from its timeline", () => {
  const entry = {
    requestId: "request-1",
    startKey: "attempt-1:1:icon-import",
    userMessage: "Create an Azure icon Pack",
  } as DirectorTimelineEntry;
  const creation = {
    attemptId: "attempt-1",
    draft: "Create an Azure icon Pack",
    result: undefined,
  } as unknown as DirectorCreationState;
  assert.deepEqual(directorVisibleTimelineEntries([entry], creation), []);
  assert.deepEqual(directorVisibleTimelineEntries([entry], {
    ...creation,
    status: "created",
    result: { kind: "pack", ownerId: "pack-1", workspaceId: "workspace-1", warnings: [] },
  }), [entry]);
  assert.deepEqual(directorVisibleTimelineEntries([{
    ...entry,
    startKey: "different-attempt:1:icon-import",
  }], creation).length, 1);
});

test("Chief Director interleaves decisions with chat in chronological order", () => {
  const entries = [
    { requestId: "request-1", userMessage: "First", createdAt: "2026-12-01T10:00:00.000Z" },
    { requestId: "request-2", userMessage: "Second", createdAt: "2026-12-01T10:03:00.000Z" },
  ] as DirectorTimelineEntry[];
  const decisions = [
    { id: "decision-2", createdAt: "2026-12-01T10:02:00.000Z" },
    { id: "decision-1", createdAt: "2026-12-01T10:01:00.000Z" },
  ] as import("../src/shared/director-decisions.js").DirectorDecisionRecord[];

  assert.deepEqual(directorChatTimelineItems(entries, decisions).map((item) => {
    if (item.kind === "message") return item.entry.requestId;
    if (item.kind === "decision") return item.decision.id;
    return item.message.text;
  }), ["request-1", "decision-1", "decision-2", "request-2"]);
  assert.deepEqual(decisions.map((decision) => decision.id), ["decision-2", "decision-1"]);
});

test("Chief Director shows every creation message from every attempt in order", () => {
  const attempts = [
    {
      attemptId: "attempt-1",
      status: "review",
      draft: "Create a new Icon Pack",
      createdAt: "2026-12-08T09:51:00.000Z",
      messages: [
        { text: "Resume the existing Pack", sentAt: "2026-12-08T09:51:00.000Z" },
        { text: "Create a new Icon Pack", sentAt: "2026-12-08T10:05:00.000Z" },
      ],
    },
    {
      attemptId: "attempt-0",
      status: "created",
      draft: "Import Fluent icons",
      createdAt: "2026-12-08T08:59:00.000Z",
    },
  ] as unknown as DirectorCreationState[];
  const visible = [{
    requestId: "request-0",
    userMessage: "Import Fluent icons",
    startKey: "attempt-0:1:icon-import",
    createdAt: "2026-12-08T08:59:01.000Z",
  }] as DirectorTimelineEntry[];

  const messages = directorCreationUserMessages(attempts, visible, (attempt) => attempt.createdAt ?? "");
  assert.deepEqual(messages.map((message) => message.text), [
    "Resume the existing Pack",
    "Create a new Icon Pack",
  ]);
  assert.deepEqual(directorChatTimelineItems(visible, [], messages).map((item) =>
    item.kind === "message" ? item.entry.userMessage : item.kind === "creation-message" ? item.message.text : "decision"
  ), ["Import Fluent icons", "Resume the existing Pack", "Create a new Icon Pack"]);
});

test("Chief Director keeps session-only requests until a stored record shows them", () => {
  const session = [
    { text: "What can you build?", sentAt: "2026-12-01T10:00:00.000Z", reply: "Packs and demos." },
    { text: "Send to owner", sentAt: "2026-12-01T10:05:00.000Z" },
    { text: "  ", sentAt: "2026-12-01T10:06:00.000Z" },
  ];
  assert.deepEqual(directorSessionUserMessages(session, []).map((item) => [item.text, item.reply]), [
    ["What can you build?", "Packs and demos."],
    ["Send to owner", undefined],
  ]);
  assert.deepEqual(directorSessionUserMessages(session, [
    { text: "Send to owner", createdAt: "2026-12-01T10:05:20.000Z" },
    { text: "What can you build?", createdAt: "2026-11-30T09:00:00.000Z" },
  ]).map((item) => item.text), ["What can you build?"]);
});

test("composer history recalls sent messages and restores the draft", () => {
  const history = composerHistoryEntries([" First ", "First", "", "Second"]);
  assert.deepEqual(history, ["First", "Second"]);
  const navigator = new ComposerHistoryNavigator();
  assert.equal(navigator.down(history), null);
  assert.equal(navigator.up(history, "draft"), "Second");
  assert.equal(navigator.up(history, "Second"), "First");
  assert.equal(navigator.up(history, "First"), null);
  assert.equal(navigator.down(history), "Second");
  assert.equal(navigator.down(history), "draft");
  assert.equal(navigator.recalling, false);
});

test("composer history keys keep normal multiline and picker behavior", () => {
  const key = (name: string, extra: Partial<KeyboardEvent> = {}) => ({
    key: name, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, isComposing: false, ...extra,
  });
  assert.equal(composerHistoryDirection(key("ArrowUp"), "", 0, 0, false), "up");
  assert.equal(composerHistoryDirection(key("ArrowUp"), "one\ntwo", 5, 5, false), null);
  assert.equal(composerHistoryDirection(key("ArrowUp"), "one\ntwo", 2, 2, false), "up");
  assert.equal(composerHistoryDirection(key("ArrowDown"), "one\ntwo", 2, 2, false), null);
  assert.equal(composerHistoryDirection(key("ArrowDown"), "one\ntwo", 5, 5, false), "down");
  assert.equal(composerHistoryDirection(key("ArrowUp"), "text", 0, 2, false), null);
  assert.equal(composerHistoryDirection(key("ArrowUp"), "", 0, 0, true), null);
  assert.equal(composerHistoryDirection(key("ArrowUp", { isComposing: true }), "", 0, 0, false), null);
  assert.equal(composerHistoryDirection(key("ArrowUp", { shiftKey: true }), "", 0, 0, false), null);
  assert.equal(composerHistoryDirection(key("Enter"), "", 0, 0, false), null);
});

test("Chief Director keeps equal-time decisions in source request order", () => {
  const decisions = [
    { id: "decision-2", createdAt: "2026-12-01T10:00:00.000Z" },
    { id: "decision-1", createdAt: "2026-12-01T10:00:00.000Z" },
  ] as import("../src/shared/director-decisions.js").DirectorDecisionRecord[];

  assert.deepEqual(
    directorChatTimelineItems([], decisions).map((item) =>
      item.kind === "decision" ? item.decision.id : ""),
    ["decision-1", "decision-2"],
  );
});

test("Director Home preserves recent ordering", () => {
  const owners = [
    { id: "old", lastUpdatedAt: "2026-01-01T00:00:00.000Z" },
    { id: "new", lastUpdatedAt: "2026-02-01T00:00:00.000Z" },
    { id: "middle", lastUpdatedAt: "2026-01-15T00:00:00.000Z" },
  ] as DirectorProjection["owners"];
  assert.deepEqual(directorRecentOwners(owners).map((owner) => owner.id), [
    "new",
    "middle",
    "old",
  ]);
});

test("cleared recent shortcuts stay hidden until the owner has a new update", () => {
  const owners = [
    { id: "same", kind: "pack", lastUpdatedAt: "2026-01-01T00:00:00.000Z" },
    { id: "same", kind: "project", lastUpdatedAt: "2026-01-01T00:00:00.000Z" },
    { id: "other", kind: "pack", lastUpdatedAt: "2026-01-02T00:00:00.000Z" },
  ] as DirectorProjection["owners"];
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
  clearRecentOwners(storage, [owners[0]!, owners[2]!]);
  const cleared = readClearedRecentOwners(storage);
  assert.deepEqual(directorRecentOwners(owners, 6, cleared), [owners[1]]);
  const updated = { ...owners[0]!, lastUpdatedAt: "2026-01-03T00:00:00.000Z" };
  assert.deepEqual(directorRecentOwners([updated, ...owners.slice(1)], 6, cleared), [
    updated,
    owners[1],
  ]);
  assert.throws(() => clearRecentOwners({
    setItem: () => { throw new Error("storage unavailable"); },
  }, owners), /storage unavailable/);
});

test("cleared unknown Pack work stays visible only for an active owner", () => {
  const resetAt = "2026-12-02T00:00:00.000Z";
  const entry: DirectorTimelineEntry = {
    id: "orphan",
    requestId: "orphan",
    ownerId: "missing",
    ownerKind: "pack",
    ownerLabel: "Missing Pack",
    routeKey: "pack:missing",
    target: { kind: "pack", packId: "missing", lifecycle: "draft" },
    userMessage: "",
    status: "unknown",
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    assistantUpdates: [],
  };
  const projection: DirectorProjection = {
    revision: 1,
    owners: [],
    work: [],
    coverage: [{
      source: "packs",
      complete: true,
      availability: "current",
      observedAt: "2026-12-02T00:00:00.000Z",
      expiresAt: "2026-12-03T00:00:00.000Z",
    }],
  };
  const now = Date.parse("2026-12-02T12:00:00.000Z");
  assert.deepEqual(directorVisibleTimelineEntries([entry], null, resetAt, projection, now), []);
  const projectEntry: DirectorTimelineEntry = {
    ...entry,
    ownerKind: "project",
    target: { kind: "project", projectId: "missing", editionId: "edition" },
  };
  assert.deepEqual(
    directorVisibleTimelineEntries([projectEntry], null, resetAt, projection, now),
    [projectEntry],
  );
  assert.deepEqual(directorVisibleTimelineEntries([entry], null, null, projection, now), [entry]);
  assert.deepEqual(directorVisibleTimelineEntries([entry], null, resetAt, null, now), [entry]);
  assert.deepEqual(directorVisibleTimelineEntries([entry], null, resetAt, {
    ...projection,
    coverage: [{ ...projection.coverage[0]!, complete: false }],
  }, now), [entry]);
  assert.deepEqual(directorVisibleTimelineEntries([entry], null, resetAt, projection,
    Date.parse("2026-12-04T00:00:00.000Z")), [entry]);
  assert.deepEqual(directorVisibleTimelineEntries([entry], null, resetAt, {
    ...projection,
    owners: [{
      id: "missing",
      kind: "pack",
      state: "running",
    } as DirectorProjection["owners"][number]],
  }, now), [entry]);
  assert.deepEqual(directorVisibleTimelineEntries([entry], null, resetAt, {
    ...projection,
    owners: [{
      id: "missing",
      kind: "pack",
      state: "idle",
    } as DirectorProjection["owners"][number]],
  }, now), []);
  assert.deepEqual(directorVisibleTimelineEntries([{
    ...entry, updatedAt: "2026-12-02T01:00:00.000Z",
  }], null, resetAt, projection, now).length, 1);
});

test("Director active work keeps Needs you separate from idle work", () => {
  const projection = {
    revision: 1,
    coverage: [],
    owners: [],
    work: [
      { id: "needs", state: "needs-you" },
      { id: "idle", state: "idle" },
      { id: "running", state: "running" },
    ],
  } as unknown as DirectorProjection;

  assert.deepEqual(
    directorActiveWork(projection).map((group) => [group.state, group.rows.length]),
    [["needs-you", 1], ["running", 1], ["completed", 0], ["interrupted", 0]],
  );
  assert.equal(directorStateLabel("needs-you"), "Needs you");
});

test("renderer opens Pack rows directly and applies shared 14 pixel chat text", () => {
  const source = readFileSync("src/renderer/index.ts", "utf8");
  const css = readFileSync("src/renderer/styles.css", "utf8");

  assert.ok(source.includes("button(row.name, () => { void openSidebarPack(row); }"));
  assert.equal(source.includes('button("Chat", () => { void openSidebarPackChat(row); }'), false);
  assert.match(css, /\.chat-message-body \{[^}]*font-size: 14px;[^}]*line-height: 1\.5;/);
  assert.match(css, /\.chat-composer \.fui-Textarea textarea \{[^}]*font-size: 14px;[^}]*line-height: 1\.5;/);
  assert.match(
    css,
    /\.sidebar \.pack-nav-heading-has-preview \{[^}]*grid-template-columns: 32px minmax\(0, 1fr\) 32px;/,
  );
});

test("startup uses one reserved sidebar status and stays quiet after success", () => {
  const source = readFileSync("src/renderer/index.ts", "utf8");
  const css = readFileSync("src/renderer/styles.css", "utf8");
  assert.doesNotMatch(source, /directorLoading && !directorProjection/);
  assert.match(source, /if \(directorDestination === "chief-director"\) \{\s+page\.append\(renderDirectorWelcome\(\)\)/);
  assert.match(source, /footer\.append\(startupProgressPanel\(\)\)/);
  assert.doesNotMatch(source, /layout\.append\(startupPanel\)/);
  assert.match(source, /layout\.append\(threadPane, glance\)/);
  assert.match(
    css, /\.startup-progress-panel \{[^}]*height: 28px;[^}]*min-height: 28px;[^}]*max-height: 28px;[^}]*overflow: hidden;/,
  );
  assert.match(
    css,
    /\.workspace\.compact-rail \.startup-progress-status \{[^}]*visibility: hidden;[^}]*width: 0;/,
  );
  assert.doesNotMatch(css, /\.director-welcome:has\(> \.startup-progress-panel\)/);

  const startup = {
    directorLoading: true,
    directorLoadSucceeded: false,
    packDraftsLoading: true,
    packDraftsLoadSucceeded: false,
    iconsLoading: true,
    iconsLoadSucceeded: false,
    acceptedPacksLoading: true,
    acceptedPacksLoadSucceeded: false,
    recentProjectsLoading: true,
    recentProjectsInitialLoadComplete: false,
  };
  assert.equal(workspaceStartupStatus(startup), "Loading workspace…");
  Object.assign(startup, {
    directorLoading: false,
    directorLoadSucceeded: true,
    packDraftsLoading: false,
    packDraftsLoadSucceeded: true,
    iconsLoading: false,
    iconsLoadSucceeded: true,
    acceptedPacksLoading: false,
    acceptedPacksLoadSucceeded: true,
    recentProjectsLoading: false,
    recentProjectsInitialLoadComplete: true,
  });
  assert.equal(workspaceStartupStatus(startup), "");
  Object.assign(startup, {
    directorLoading: true,
    packDraftsLoading: true,
    iconsLoading: true,
    acceptedPacksLoading: true,
    recentProjectsLoading: true,
  });
  assert.equal(workspaceStartupStatus(startup), "");
  Object.assign(startup, {
    directorLoading: true,
    directorLoadSucceeded: false,
  });
  assert.equal(workspaceStartupStatus(startup), "Loading workspace…");
  startup.directorLoading = false;
  assert.equal(workspaceStartupStatus(startup), "");
});

test("Director refresh keeps saved data and does not restart startup after success", async () => {
  const source = readFileSync("src/renderer/index.ts", "utf8");
  const parsed = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const refresh = parsed.statements.find((statement) =>
    ts.isFunctionDeclaration(statement) &&
    statement.name?.text === "refreshDirectorProjection");
  assert.ok(refresh);
  const code = ts.transpileModule(refresh.getText(parsed), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const requests: Array<{
    resolve: (value: Record<string, unknown>) => void;
    reject: (error: Error) => void;
  }> = [];
  const announcements: string[] = [];
  const startupStates: boolean[] = [];
  const context = {
    directorLoadGeneration: 0,
    directorLoadStartedAt: 0,
    directorLoading: false,
    directorLoadSucceeded: false,
    directorLoadError: "",
    directorProjection: null as Record<string, unknown> | null,
    directorDecisionAlertsArmed: false,
    performance: { now: () => 100 },
    isHomeDestination: () => true,
    renderContent() {},
    startupSourcesPending: () =>
      context.directorLoading && !context.directorLoadSucceeded,
    renderSidebarPreservingFocus: () => {
      startupStates.push(context.startupSourcesPending());
    },
    window: {
      demoCreator: {
        loadDirectorProjection: () => new Promise<Record<string, unknown>>(
          (resolve, reject) => requests.push({ resolve, reject }),
        ),
      },
    },
    expireDirectorProjection: (value: Record<string, unknown>) => value,
    mergeDirectorProjection: (
      previous: Record<string, unknown> | null,
      incoming: Record<string, unknown>,
    ) => ({ ...previous, ...incoming }),
    recordStartupFirstData() {},
    setNotice() {},
    announceStartupState: (message: string) => { announcements.push(message); },
    recordStartupSourceTiming() {},
    rendererErrorText: (error: Error) => error.message,
  };
  const runRefresh = runInNewContext(`${code}\nrefreshDirectorProjection`, context) as
    () => Promise<void>;

  const initial = runRefresh();
  assert.equal(context.directorLoading, true);
  assert.equal(context.directorLoadSucceeded, false);
  assert.deepEqual(startupStates, [true]);
  requests[0]!.reject(new Error("initial failure"));
  await initial;
  assert.equal(context.directorLoadSucceeded, false);
  assert.equal(context.directorLoadError, "initial failure");
  assert.deepEqual(startupStates, [true, false]);

  const retry = runRefresh();
  assert.equal(context.directorLoading, true);
  assert.equal(context.directorLoadSucceeded, false);
  assert.deepEqual(startupStates, [true, false, true]);
  requests[1]!.resolve({ owners: [{ id: "first" }], work: [] });
  await retry;
  assert.equal(context.directorLoadSucceeded, true);
  assert.deepEqual(context.directorProjection, {
    owners: [{ id: "first" }],
    work: [],
  });

  assert.deepEqual(startupStates, [true, false, true, false]);
  assert.deepEqual(announcements, [
    "Saved work could not load. Retry is available.",
    "Workspace data loaded.",
  ]);

  const routine = runRefresh();
  assert.equal(context.directorLoading, true);
  assert.equal(context.directorLoadSucceeded, true);
  const retained = context.directorProjection;
  requests[2]!.resolve({ owners: [{ id: "second" }], work: [] });
  await routine;
  assert.deepEqual(startupStates, [true, false, true, false]);
  assert.equal(announcements.length, 2);
  assert.equal(context.directorLoadSucceeded, true);

  const failedRefresh = runRefresh();
  requests[3]!.reject(new Error("offline"));
  await failedRefresh;
  assert.equal(context.directorLoadSucceeded, true);
  assert.equal(context.directorLoadError, "offline");
  assert.deepEqual(context.directorProjection, {
    owners: [{ id: "second" }],
    work: [],
  });
  assert.notEqual(context.directorProjection, retained);
  assert.deepEqual(announcements, [
    "Saved work could not load. Retry is available.",
    "Workspace data loaded.",
    "Saved work could not load. Retry is available.",
  ]);

  const recovered = runRefresh();
  requests[4]!.resolve({ owners: [{ id: "recovered" }], work: [] });
  await recovered;
  assert.deepEqual(announcements, [
    "Saved work could not load. Retry is available.",
    "Workspace data loaded.",
    "Saved work could not load. Retry is available.",
    "Workspace data loaded again.",
  ]);
  const noOpRefresh = runRefresh();
  requests[5]!.resolve({ owners: [{ id: "stable" }], work: [] });
  await noOpRefresh;
  assert.equal(announcements.length, 4);
});

test("Director view switches reuse loaded projection and board state", () => {
  const source = readFileSync("src/renderer/index.ts", "utf8");
  const start = source.indexOf("async function selectDirectorDestination");
  const end = source.indexOf("async function selectHomeDestination", start);
  const select = source.slice(start, end);
  const homeBranch = select.slice(
    select.indexOf("if (isHomeDestination())"),
    select.indexOf("if (isWorkspaceBusy())"),
  );
  assert.match(homeBranch, /if \(!directorProjection && !directorLoading\) void refreshDirectorProjection\(\)/);
  assert.match(homeBranch, /if \(\(destination === "task-board"[\s\S]*!directorBoard && !directorBoardLoading\) void refreshDirectorBoard\(\)/);
  assert.doesNotMatch(homeBranch, /refreshConversationRecords/);
  assert.match(homeBranch, /renderSidebarPreservingFocus\(\);\s*renderWorkspaceBreadcrumb\(\);\s*renderContent\(\);/);
  assert.match(
    source.slice(source.indexOf("function scheduleDirectorBoardRefresh"), source.indexOf("function renderChatRecipient")),
    /if \(!boardVisible\) \{[\s\S]*clearTimeout\(directorBoardRefreshTimer\)/,
  );
});

test("Director navigation reports blocked Packs changes and preserves Back history", async () => {
  const source = readFileSync("src/renderer/index.ts", "utf8");
  const parsed = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const names = new Set([
    "goBackToDirectorDestination",
    "selectDirectorDestination",
  ]);
  const declarations = parsed.statements.filter((statement): statement is ts.FunctionDeclaration =>
    ts.isFunctionDeclaration(statement) && Boolean(statement.name && names.has(statement.name.text)));
  const code = ts.transpileModule(declarations.map((item) => item.getText(parsed)).join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const notices: Array<[string, boolean]> = [];
  let breadcrumbs = 0;
  let closeFocus = 0;
  let closeResult = false;
  const history = [{ destination: "chief-director" }];
  const context = {
    directorDestination: "task-board",
    directorHistory: history,
    directorProjection: {},
    directorLoading: false,
    directorBoard: {},
    directorBoardLoading: false,
    welcomeSetupOpen: true,
    packScreen: true,
    packBusy: false,
    packNotice: "",
    project: null,
    homeSelected: false,
    cancelVoiceBeforeComposerSwitch: () => true,
    isHomeDestination: () => true,
    closePackWorkspace: async () => closeResult,
    runPackOperation: async (action: () => Promise<boolean>) => action(),
    setNotice: (message: string, error = false) => notices.push([message, error]),
    focusActivePackCloseConfirmation: () => { closeFocus += 1; },
    refreshDirectorProjection: () => undefined,
    refreshDirectorBoard: () => undefined,
    scheduleDirectorBoardRefresh: () => undefined,
    renderSidebarPreservingFocus: () => undefined,
    renderWorkspaceBreadcrumb: () => { breadcrumbs += 1; },
    renderContent: () => undefined,
    render: () => undefined,
    isWorkspaceBusy: () => false,
    flushBeforeProjectSwitch: async () => true,
    chatMetadataRestoreFailure: false,
    flushChatMetadataBeforeProjectSwitch: async () => undefined,
    rendererErrorText: (error: Error) => error.message,
    chatMessageInput: { value: "", selectionStart: 0, selectionEnd: 0 },
    welcomeChatState: { draft: "" },
    projectChatDraft: "",
    projectChatSelection: { start: 0, end: 0 },
    composerValueBeforeInput: "",
    homeSelectedValue: false,
    welcomeChatLoadGeneration: 0,
    welcomeChatContextId: "",
    welcomeChatLoading: false,
    welcomeChatLoadError: "",
    welcomeSaveTimer: null,
    refreshConversationRecords: () => undefined,
    requestAnimationFrame: (action: () => void) => action(),
    document: { querySelector: () => null },
  };
  runInNewContext(`${code}
    globalThis.select = selectDirectorDestination;
    globalThis.back = goBackToDirectorDestination;`, context);
  const select = (context as Record<string, unknown>).select as
    (destination: string) => Promise<boolean>;
  const back = (context as Record<string, unknown>).back as () => Promise<void>;

  context.packBusy = true;
  assert.equal(await select("chief-director"), false);
  assert.match(notices.at(-1)![0], /current Pack action/u);
  assert.equal(closeFocus, 1);
  assert.equal(history.length, 1);

  context.packBusy = false;
  closeResult = true;
  context.closePackWorkspace = async () => {
    context.packScreen = false;
    return true;
  };
  assert.equal(await select("chief-director"), true);
  assert.equal(breadcrumbs, 1);
  const historyAfterNavigation = history.length;

  context.packScreen = true;
  closeResult = false;
  context.closePackWorkspace = async () => false;
  await back();
  assert.equal(
    history.length,
    historyAfterNavigation,
    "failed navigation must keep the Back history entry",
  );
  assert.equal(closeFocus, 2);
});

test("Director creation Stop renders immediately after pending state clears", async () => {
  const source = readFileSync("src/renderer/index.ts", "utf8");
  const parsed = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  let disclosure: ts.FunctionDeclaration | undefined;
  const visit = (node: ts.Node): void => {
    if (ts.isFunctionDeclaration(node) && node.name?.text === "renderDirectorCreationDisclosure") {
      disclosure = node;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(parsed);
  assert.ok(disclosure);
  const code = ts.transpileModule(disclosure.getText(parsed), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  let resolveStop!: () => void;
  const stopPromise = new Promise<void>((resolve) => { resolveStop = resolve; });
  let action: ((name: string) => void) | undefined;
  let renders = 0;
  const directorCreation = {
    pending: true,
    prepared: {},
    stop: async () => {
      directorCreation.pending = false;
      await stopPromise;
      return {};
    },
    send: async () => ({}),
  };
  const card = { classList: { add: () => undefined } };
  const context = {
    directorCreation,
    directorSendError: "",
    directorCreationRouteMessage: "",
    directorSendPending: false,
    forceDirectorThreadToBottom: false,
    directorSelectedTargetKey: "",
    directorMessageInput: null,
    directorDrafts: { clearSubmitted: () => undefined },
    acceptedPackKindLabel: () => "",
    rendererErrorText: (error: Error) => error.message,
    document: { createElement: () => ({}), querySelector: () => null },
    requestAnimationFrame: () => undefined,
    renderContent: () => { renders += 1; },
    renderA2UISurface: (_id: string, _components: unknown[], options: {
      onAction: (name: string) => void;
    }) => {
      action = options.onAction;
      return card;
    },
  };
  runInNewContext(`${code}\nglobalThis.render = renderDirectorCreationDisclosure;`, context);
  ((context as Record<string, unknown>).render as (value: unknown) => void)({
    kind: "setup",
    disclosure: {
      summary: "Summary",
      message: "Message",
      modelId: "model",
      mode: "interactive",
      currentValues: {},
    },
  });
  action!("directorStopCreation");
  assert.equal(directorCreation.pending, false);
  assert.equal(renders, 1, "Stop must render before the IPC promise settles");
  resolveStop();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(renders, 2);
});

test("Decision inbox clear keeps in-flight state and updates notices on both outcomes", () => {
  const source = readFileSync("src/renderer/index.ts", "utf8");
  assert.match(source, /let directorDecisionsClearPending = false/);
  assert.match(source, /clearAnsweredPending: directorDecisionsClearPending/);
  assert.match(source, /clearSettledDirectorDecisions\?: \(\) =>/);
  assert.match(source, /Answered decisions cleared\. Decisions that need you were kept\./);
  assert.match(source, /Answered decisions could not be cleared\.",[\s\S]{0,40}\), true\)/);
  assert.match(source, /clearAnsweredStatus: directorDecisionsClearStatus/);
});

test("Director opens the exact Pack owner represented by each sidebar row", async () => {
  const source = readFileSync("src/renderer/index.ts", "utf8");
  const parsed = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const declarations = parsed.statements.filter((statement) =>
    ts.isFunctionDeclaration(statement) &&
    (statement.name?.text === "openDirectorOwner" || statement.name?.text === "openSidebarPack"));
  assert.equal(declarations.length, 2);
  const code = ts.transpileModule(declarations.map((item) => item.getText()).join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  let rows: Array<Record<string, any>> = [];
  const opened: Array<string> = [];
  const notices: string[] = [];
  const acceptedRecords: Array<Record<string, any>> = [];
  let refreshCalls = 0;
  const context = {
    sidebarPackRows: () => rows,
    sidebarPackNavigationReady: () => true,
    refreshLibraryConversationItems: async () => {
      refreshCalls += 1;
    },
    setNotice: (notice: string) => { notices.push(notice); },
    isHomeDestination: () => false,
    directorDestination: null,
    packLibraryChatLoadGeneration: 0,
    packSidebarNavigationGeneration: 0,
    directorHistory: [],
    runPackOperation: async (operation: () => Promise<boolean>) => operation(),
    packScreen: true,
    packBusy: false,
    packOperation: null,
    leavePackForListAction: async () => true,
    packIntakeState: null,
    packChatWorkspaceSnapshot: null,
    liveBrowserIdForPackWorkspace: async () => null,
    liveBrowserIdForPackIntake: async () => null,
    disposePackCreator: {
      showNotice() {},
      openIntake: () => { opened.push("intake:fluent-intake"); },
      openWorkspace: (snapshot: Record<string, any>) => { opened.push(`workspace:${snapshot.workspaceId}`); },
      openAccepted: async (record: Record<string, any>) => { acceptedRecords.push(record); return true; },
    },
    window: {
      demoCreator: {
        openPackIntake: async (intakeId: string) => ({ intakeId }),
        loadPackWorkspace: async (workspaceId: string) => ({ workspaceId }),
        loadPackIconCollection: async (workspaceId: string) => ({ workspaceId }),
      },
    },
    bindPackConversationWorkspace: () => {},
    updatePackWorkspace: async () => {},
    updateIconPackChat: async () => {},
    render: () => {},
    packSidebarNavigationErrors: new Map(),
    renderSidebar: () => {},
    rendererErrorText: (error: Error) => error.message,
  };
  const open = runInNewContext(`${code}\nopenDirectorOwner`, context) as
    (owner: Record<string, any>) => Promise<void>;
  const intake = {
    key: "workspace:intake-workspace",
    packId: null,
    drafts: [{ kind: "setup", item: { workspaceId: "intake-workspace", intakeId: "fluent-intake" } }],
  };
  const component = {
    key: "pack:component-pack",
    packId: "component-pack",
    drafts: [
      { kind: "component", item: { workspaceId: "other-component-workspace", kind: "draft" } },
      { kind: "component", item: { workspaceId: "component-workspace", kind: "draft" } },
    ],
  };
  const icon = {
    key: "pack:icon-pack",
    packId: "icon-pack",
    drafts: [{ kind: "icon", item: { workspaceId: "icon-workspace", status: "draft" } }],
  };
  const acceptedCollision = {
    key: "pack:component-workspace",
    packId: "component-workspace",
    drafts: [],
  };
  const draftCollision = {
    key: "workspace:accepted-pack",
    packId: null,
    drafts: [{ kind: "component", item: { workspaceId: "accepted-pack" } }],
  };
  const accepted = {
    key: "pack:accepted-pack",
    packId: "accepted-pack",
    drafts: [{ kind: "component", item: { workspaceId: "accepted-draft-workspace", kind: "draft" } }],
    accepted: [{ version: "2.0.0" }, { version: "1.0.0" }],
  };
  rows = [acceptedCollision, component, intake, icon, draftCollision, accepted];

  await open({ kind: "pack", lifecycle: "intake", id: "intake-workspace", label: "Intake", routeKey: "pack:intake-workspace" });
  await open({ kind: "pack", lifecycle: "draft", id: "component-workspace", label: "Component", routeKey: "pack:component-workspace" });
  await open({ kind: "pack", lifecycle: "draft", id: "icon-workspace", label: "Icon", routeKey: "pack:icon-workspace" });
  await open({ kind: "pack", lifecycle: "accepted", id: "accepted-pack", label: "Accepted", routeKey: "pack:accepted-pack", packVersion: "1.0.0" });

  assert.deepEqual(opened, [
    "intake:fluent-intake",
    "workspace:component-workspace",
    "workspace:icon-workspace",
  ]);
  assert.deepEqual(acceptedRecords, [{ version: "1.0.0" }]);
  assert.equal(refreshCalls, 0);
  assert.deepEqual(notices, []);
  context.window.demoCreator.loadPackWorkspace = async () => ({ workspaceId: "different-workspace" });
  await open({
    kind: "pack",
    lifecycle: "draft",
    id: "component-workspace",
    label: "Component",
    routeKey: "pack:component-workspace",
  });
  assert.deepEqual(opened, [
    "intake:fluent-intake",
    "workspace:component-workspace",
    "workspace:icon-workspace",
  ]);
  assert.match(
    [...context.packSidebarNavigationErrors.values()].at(-1) ?? "",
    /different Pack session/u,
  );
});

test("renderSidebar groups Packs into Web interfaces and Icons with Open controls", () => {
  const source = readFileSync("src/renderer/index.ts", "utf8");
  const parsed = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const declarations = parsed.statements.filter((statement) =>
    ts.isFunctionDeclaration(statement) &&
    ["sidebarPackRowIsIcon", "sidebarPackSections", "appendSidebarPackRows"]
      .includes(statement.name?.text ?? ""));
  assert.equal(declarations.length, 3);
  assert.match(source, /appendSidebarPackRows\(packsList, packRows\)/);

  class Element {
    tagName: string;
    className = "";
    textContent = "";
    children: Element[] = [];
    dataset: Record<string, string> = {};
    attributes = new Map<string, string>();
    classList = { add: (...names: string[]) => {
      this.className = [...new Set(`${this.className} ${names.join(" ")}`.trim().split(/\s+/u))]
        .join(" ");
    } };
    constructor(tagName: string) { this.tagName = tagName.toUpperCase(); }
    append(...children: Element[]) { this.children.push(...children); }
    setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  }

  const code = ts.transpileModule(declarations.map((item) => item.getText()).join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const packsList = new Element("div");
  const element = (text = "") => {
    const node = new Element("span");
    node.textContent = text;
    return node;
  };
  const context = {
    document: { createElement: (tag: string) => new Element(tag) },
    sidebarPackNavigationReady: () => true,
    activeSidebarPackKey: () => null,
    button: (label: string, _action: () => void, options: { ariaLabel?: string } = {}) => {
      const node = new Element("button");
      node.textContent = label;
      if (options.ariaLabel) node.setAttribute("aria-label", options.ariaLabel);
      return node;
    },
    openSidebarPack: () => {},
    deleteDirectorPack: () => {},
    updateFluentButton: () => {},
    fluentIconContainerElement: () => element(),
    fluentTextElement: (_tag: string, text: string) => element(text),
    renderPackListPreview: () => null,
    directorProjection: null,
    fluentDocumentMenu: (label: string) => {
      const node = element();
      node.setAttribute("aria-label", label);
      return node;
    },
    bindFluentDocumentMenu: () => {},
    packSidebarNavigationErrors: new Map(),
    textElement: (_tag: string, text: string) => element(text),
  };
  const append = runInNewContext(`${code}\nappendSidebarPackRows`, context) as
    (list: Element, rows: Array<Record<string, any>>) => void;
  const rows = [
    {
      key: "pack:azure",
      name: "Azure Portal",
      packId: "azure",
      drafts: [{ kind: "component", item: { workspaceId: "azure-workspace" } }],
      accepted: [],
    },
    {
      key: "pack:website",
      name: "Website Pack",
      packId: "website",
      drafts: [],
      accepted: [{ kind: "components" }],
    },
    {
      key: "pack:fluent",
      name: "Fluent Icons",
      packId: "fluent",
      drafts: [{ kind: "icon", item: { workspaceId: "fluent-workspace" } }],
      accepted: [],
    },
    {
      key: "pack:azure-icons",
      name: "Azure Icons",
      packId: "azure-icons",
      drafts: [],
      accepted: [{ kind: "icons" }],
    },
    {
      key: "workspace:icon-intake",
      name: "Icon setup",
      packId: null,
      drafts: [{
        kind: "setup",
        item: {
          workspaceId: "icon-intake",
          intakeKind: "icons",
          packKind: "icons",
        },
      }],
      accepted: [],
    },
  ];

  append(packsList, rows);

  assert.deepEqual(packsList.children.map((child) => ({
    className: child.className,
    text: child.textContent,
  })), [
    { className: "sidebar-pack-subheading", text: "Web interfaces" },
    { className: "nav-group sidebar-pack-row", text: "" },
    { className: "nav-group sidebar-pack-row", text: "" },
    { className: "sidebar-pack-subheading", text: "Icons" },
    { className: "nav-group sidebar-pack-row", text: "" },
    { className: "nav-group sidebar-pack-row", text: "" },
    { className: "nav-group sidebar-pack-row", text: "" },
  ]);
  const walk = (node: Element): Element[] =>
    [node, ...node.children.flatMap(walk)];
  assert.deepEqual(
    walk(packsList)
      .filter((node) => node.attributes.get("aria-label")?.startsWith("Open "))
      .map((node) => node.attributes.get("aria-label")),
    ["Open Azure Portal", "Open Website Pack", "Open Fluent Icons", "Open Azure Icons", "Open Icon setup"],
  );
});

test("Director preparation receives the selected model and voice inserts into the owner draft", async () => {
  const requests: Array<any> = [];
  const prepared = {
    prepareId: "prepare-1",
    requestId: "request-1",
    modelId: "gpt-selected",
  } as never;
  const result = await prepareDirectorComposerMessage(async (request) => {
    requests.push(request);
    return prepared;
  }, {
    target: {
      kind: "pack",
      packId: "workspace-fluent",
      lifecycle: "draft",
      draftRevision: 3,
    },
    message: "Add icons",
    modelId: "gpt-selected",
    reasoningEffort: "high",
    mode: "interactive",
  });
  assert.equal(result, prepared);
  assert.equal(requests[0]?.modelId, "gpt-selected");
  assert.equal(requests[0]?.reasoningEffort, "high");
});

test("Director creation stays available without a target and restores attempts", async () => {
    assert.equal(directorUsesCreationRoute("Build an Azure icon Pack", true), false);
    assert.equal(directorUsesCreationRoute("Update the selected owner", true), false);
    assert.equal(directorUsesCreationRoute("Hello", false), true);
    assert.equal(directorUsesCreationRoute("Build the demo for this project", true), false);
    assert.equal(directorUsesCreationRoute("make the intro in this project faster", true), false);
    assert.equal(directorUsesCreationRoute("start the pack review", true), false);
    assert.equal(directorUsesCreationRoute("Create a new Pack for Azure icons", true), true);
    assert.equal(directorUsesCreationRoute("set up an icon pack", true), true);
    assert.equal(directorUsesCreationRoute("Build an Azure icon Pack", true), false);
    assert.equal(directorUsesCreationRoute(
      "Create a reference pack for portal.azure.com and use the @Fluent UI System Icons 1.0.0 and @Azure 1.0.0 icon packs",
      true,
    ), true);
    assert.equal(directorUsesCreationRoute(
      "Create a reference pack for portal.azure.com and use @Azure 1.0.0 pack",
      true,
    ), true);
    const resume = "Resume the existing Fluent UI System Icons Pack from https://github.com/microsoft/fluentui-system-icons and include all icons. Do not create another Pack.";
    assert.equal(directorUsesCreationRoute(resume, true), false);
    assert.equal(directorUsesCreationRoute(resume, false), false);
    assert.equal(directorUsesCreationRoute("How do I create a Project?", true), true);

    const restored = {
      schemaVersion: 1,
      lifetimeId: "11111111-1111-4111-8111-111111111111",
      attemptId: "22222222-2222-4222-8222-222222222222",
      requestId: "33333333-3333-4333-8333-333333333333",
      kind: "pack",
      proposalRevision: 0,
      confirmationRevision: null,
      mode: "interactive",
      modelId: "model",
      draft: "Create a Pack",
      proposal: null,
      details: null,
      message: "",
      status: "needs-details",
      stopped: false,
    } satisfies DirectorCreationState;
    const controller = new DirectorCreationController({
      load: async () => [restored],
      prepare: async () => { throw new Error("unused"); },
      send: async () => { throw new Error("unused"); },
      edit: async () => { throw new Error("unused"); },
      confirm: async () => { throw new Error("unused"); },
      stop: async () => { throw new Error("unused"); },
    }, async () => undefined);
    await controller.restore();
    assert.equal(controller.state?.attemptId, restored.attemptId);
});

test("Director creation starts fresh after a created attempt and preserves it", async () => {
    const created = {
      schemaVersion: 1,
      lifetimeId: "11111111-1111-4111-8111-111111111111",
      attemptId: "22222222-2222-4222-8222-222222222222",
      requestId: "33333333-3333-4333-8333-333333333333",
      kind: "pack",
      proposalRevision: 1,
      confirmationRevision: 1,
      mode: "interactive",
      modelId: "model",
      draft: "Create the Azure Pack",
      proposal: null,
      details: null,
      message: "",
      status: "created",
      stopped: false,
      result: {
        kind: "pack",
        ownerId: "azure-pack",
        packId: "azure-pack",
        workspaceId: "azure-workspace",
        warnings: [],
      },
    } satisfies DirectorCreationState;
    const freshAttemptId = "44444444-4444-4444-8444-444444444444";
    const stored: DirectorCreationState[] = [created];
    const preparedRequests: Array<{
      attemptId?: string;
      kind?: "project" | "pack";
      route?: string;
    }> = [];
    const controller = new DirectorCreationController({
      load: async () => structuredClone(stored),
      prepare: async (request) => {
        preparedRequests.push(request);
        const { result: _result, ...createdWithoutResult } = created;
        const state: DirectorCreationState = {
          ...createdWithoutResult,
          attemptId: freshAttemptId,
          requestId: "55555555-5555-4555-8555-555555555555",
          lifetimeId: "66666666-6666-4666-8666-666666666666",
          draft: request.message,
          status: "review" as const,
        };
        stored.push(state);
        return {
          kind: "setup",
          requestId: state.requestId,
          attemptId: state.attemptId,
          proposalRevision: state.proposalRevision,
          disclosure: {
            summary: "Set up a Pack",
            message: request.message,
            currentValues: {},
            modelId: request.modelId,
            mode: "interactive",
          },
        };
      },
      send: async () => { throw new Error("unused"); },
      edit: async () => { throw new Error("unused"); },
      confirm: async () => { throw new Error("unused"); },
      stop: async () => { throw new Error("unused"); },
    }, async () => undefined);
    controller.adopt(structuredClone(created));

    for (const request of [
      {
        message: "Create the Fluent UI Pack",
        modelId: "model",
        kind: "pack" as const,
        attemptId: created.attemptId,
      },
      {
        message: "Choose the Fluent UI Pack route",
        modelId: "model",
        route: "new-pack" as const,
        attemptId: created.attemptId,
      },
    ]) {
      controller.adopt(structuredClone(created));
      await controller.prepare(request);
      assert.equal(controller.prepared?.kind, "setup");
    }

    assert.equal(preparedRequests.length, 2);
    assert.ok(preparedRequests.every((request) => request.attemptId === undefined));
    assert.equal(stored.length, 3);
    assert.equal(stored.filter((state) =>
      state.attemptId === created.attemptId && state.status === "created").length, 1);
    assert.equal(stored.filter((state) =>
      state.attemptId === freshAttemptId && state.status === "review").length, 2);
});

test("Clear conversation starts a fresh Director setup and renders its Confirm card", async () => {
  const source = readFileSync("src/renderer/index.ts", "utf8");
  const parsed = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const visibility = parsed.statements.find((statement) =>
    ts.isFunctionDeclaration(statement) &&
    statement.name?.text === "visibleDirectorCreationState");
  let renderState: ts.FunctionDeclaration | undefined;
  const visit = (node: ts.Node): void => {
    if (ts.isFunctionDeclaration(node) &&
        node.name?.text === "renderDirectorCreationState") {
      renderState = node;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(parsed);
  assert.ok(visibility);
  assert.ok(renderState);
  const code = ts.transpileModule(
    `${visibility.getText(parsed)}\n${renderState.getText(parsed)}`,
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } },
  ).outputText;
  const visible = runInNewContext(`${code}\nvisibleDirectorCreationState`, {
    DirectorCreationController,
  }) as (
    state: DirectorCreationState | null,
    resetAt: string | null,
  ) => DirectorCreationState | null;
  const proposal: DirectorCreationProposal = {
    kind: "project",
    name: "Fresh Project",
    description: "Created after Clear conversation.",
  };
  const staleState: DirectorCreationState = {
    schemaVersion: 1,
    lifetimeId: "stale-lifetime",
    attemptId: "stale-attempt",
    requestId: "stale-request",
    kind: "project",
    proposalRevision: 0,
    confirmationRevision: null,
    mode: "interactive",
    modelId: "model",
    createdAt: "2026-12-08T09:00:00.000Z",
    draft: "Create the old Project",
    proposal: null,
    details: null,
    message: "",
    status: "review",
    stopped: false,
  };
  const resetAt = "2026-12-08T10:00:00.000Z";
  const freshState: DirectorCreationState = {
    ...staleState,
    lifetimeId: "fresh-lifetime",
    attemptId: "fresh-attempt",
    requestId: "fresh-request",
    createdAt: "2026-12-08T10:00:01.000Z",
    draft: "Create the fresh Project",
    proposal,
    proposalRevision: 1,
  };
  const preparedRequests: Array<{ attemptId?: string; message: string }> = [];
  const controller = new DirectorCreationController({
    load: async () => [staleState],
    prepare: async (request) => {
      preparedRequests.push(request);
      return {
        kind: "setup",
        requestId: freshState.requestId,
        attemptId: freshState.attemptId,
        proposalRevision: freshState.proposalRevision,
        disclosure: {
          summary: "Set up a Project",
          message: request.message,
          currentValues: {},
          modelId: request.modelId,
          mode: "interactive",
        },
      };
    },
    send: async () => freshState,
    edit: async () => freshState,
    confirm: async () => freshState,
    stop: async () => freshState,
  }, async () => undefined);
  controller.adopt(staleState);
  controller.error = "old error";
  assert.equal(visible(staleState, resetAt), null);

  controller.clear();
  assert.equal(controller.state, null);
  assert.equal(controller.prepared, null);
  assert.equal(controller.error, "");
  const requestState = visible(controller.state, resetAt);
  await controller.prepare({
    message: freshState.draft,
    modelId: "model",
    kind: "project",
    ...(requestState ? { attemptId: requestState.attemptId } : {}),
  });
  await controller.send();

  assert.equal(preparedRequests.length, 1);
  assert.equal(preparedRequests[0]?.attemptId, undefined);
  const controllerState = controller.state as DirectorCreationState | null;
  assert.equal(controllerState?.attemptId, freshState.attemptId);
  assert.equal(controllerState?.status, "review");
  assert.equal(visible(controllerState, resetAt)?.attemptId, freshState.attemptId);

  let rendered: { components: Array<Record<string, any>> } | null = null;
  const card = {
    classList: { add: () => undefined },
    tabIndex: 0,
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  const render = runInNewContext(`${code}\nrenderDirectorCreationState`, {
    directorCreation: {
      pending: false,
      error: "",
    },
    directorCreationFieldDrafts: new Map(),
    directorProjection: null,
    directorExecutionMode: "interactive",
    directorSendError: "",
    document: { createElement: () => ({}) },
    requestAnimationFrame: () => undefined,
    renderContent: () => undefined,
    rendererErrorText: (error: Error) => error.message,
    acceptedPackKindLabel: () => "",
    directorOwnerMatches: () => false,
    renderA2UISurface: (_root: string, components: Array<Record<string, any>>) => {
      rendered = { components };
      return card;
    },
    textElement: () => ({}),
  }) as (state: DirectorCreationState) => unknown;
  render(controllerState!);
  const renderedCard = rendered as { components: Array<Record<string, any>> } | null;
  assert.ok(renderedCard);
  const actions = renderedCard.components
    .filter((component: Record<string, any>) => component.component === "Button")
    .map((component: Record<string, any>) => component.action.functionCall["@call"]);
  assert.ok(actions.includes("directorConfirmCreation"));
  assert.match(
    source,
    /directorCreation\.clear\(\);[\s\S]*directorCreationRouteMessage = "";[\s\S]*directorCreationFieldDrafts\.clear\(\);/,
  );
});

test("Director creation timestamps remain fixed for the creation attempt", () => {
  const sentTimes = new Map<string, string>();
  const state = {
    attemptId: "22222222-2222-4222-8222-222222222222",
    createdAt: "2026-12-04T21:46:00.000Z",
  } as DirectorCreationState;
  assert.equal(
    directorCreationSentAt(state, sentTimes, "2026-12-04T21:50:00.000Z"),
    "2026-12-04T21:46:00.000Z",
  );
  assert.equal(
    directorCreationSentAt(state, sentTimes, "2026-12-04T21:53:00.000Z"),
    "2026-12-04T21:46:00.000Z",
  );
});

test("Director creation edit, confirm, Stop, and setup errors use one attempt", async () => {
    const proposal: DirectorCreationProposal = {
      kind: "pack",
      packKind: "icons",
      productName: "Azure",
      surfaces: [],
      references: ["https://iconcloud.design"],
      version: "1.0.0",
      intendedContents: "Azure icons",
      approvedRequest: "Create an Azure icon Pack",
    };
    const state: DirectorCreationState = {
      schemaVersion: 1,
      lifetimeId: "11111111-1111-4111-8111-111111111111",
      attemptId: "22222222-2222-4222-8222-222222222222",
      requestId: "33333333-3333-4333-8333-333333333333",
      kind: "pack",
      proposalRevision: 0,
      confirmationRevision: null,
      mode: "interactive",
      modelId: "model",
      draft: proposal.approvedRequest,
      proposal: null,
      details: { kind: "pack", missing: ["packKind"], message: "Choose a Pack type." },
      message: "Choose a Pack type.",
      status: "needs-details",
      stopped: false,
    };
    const calls: string[] = [];
    const opened: string[] = [];
    const created: DirectorCreationState = {
      ...state,
      proposal,
      proposalRevision: 1,
      status: "created",
      result: {
        kind: "pack",
        ownerId: "pack-id",
        packId: "pack-id",
        workspaceId: "workspace-id",
        warnings: [],
      },
    };
    const controller = new DirectorCreationController({
      load: async () => [],
      prepare: async () => ({
        kind: "setup",
        requestId: state.requestId,
        attemptId: state.attemptId,
        proposalRevision: 0,
        disclosure: {
          summary: "Set up a Pack",
          message: state.draft,
          currentValues: {},
          modelId: "model",
          mode: "interactive",
        },
      }),
      send: async () => ({ ...state, status: "needs-details" }),
      edit: async () => {
        calls.push("edit");
        return { ...state, proposal, details: null, status: "review", proposalRevision: 1 };
      },
      confirm: async () => {
        calls.push("confirm");
        return created;
      },
      stop: async () => {
        calls.push("stop");
        return { ...state, status: "stopped", stopped: true };
      },
    }, async (result) => { opened.push(result.result!.ownerId); });
    await controller.prepare({ message: state.draft, modelId: "model", kind: "pack" });
    await controller.send();
    await controller.edit(proposal);
    await controller.confirm();
    assert.deepEqual(calls, ["edit", "confirm"]);
    assert.deepEqual(opened, ["pack-id"]);
    await controller.stop();
    assert.equal(calls.at(-1), "stop");
});

test("Director creation setup errors remain retryable", async () => {
    const controller = new DirectorCreationController({
      load: async () => [],
      prepare: async () => ({
        kind: "setup",
        requestId: "33333333-3333-4333-8333-333333333333",
        attemptId: "22222222-2222-4222-8222-222222222222",
        proposalRevision: 0,
        disclosure: {
          summary: "Set up a Project",
          message: "Create a Project",
          currentValues: {},
          modelId: "model",
          mode: "interactive",
        },
      }),
      send: async () => { throw new Error("Setup failed. Review the current details and send again."); },
      edit: async () => { throw new Error("unused"); },
      confirm: async () => { throw new Error("unused"); },
      stop: async () => { throw new Error("unused"); },
    }, async () => undefined);
    await controller.prepare({ message: "Create a Project", modelId: "model", kind: "project" });
    await assert.rejects(controller.send(), /Setup failed/);
    assert.match(controller.error, /send again/);
    assert.equal(controller.pending, false);
});

test("Director creation shares a duplicate setup Send in the renderer controller", async () => {
    let sends = 0;
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => { finish = resolve; });
    const controller = new DirectorCreationController({
      load: async () => [],
      prepare: async () => ({
        kind: "setup",
        requestId: "33333333-3333-4333-8333-333333333333",
        attemptId: "22222222-2222-4222-8222-222222222222",
        proposalRevision: 0,
        disclosure: {
          summary: "Set up a Project",
          message: "Create a Project",
          currentValues: {},
          modelId: "model",
          mode: "interactive",
        },
      }),
      send: async () => {
        sends += 1;
        await gate;
        return {
          schemaVersion: 1,
          lifetimeId: "11111111-1111-4111-8111-111111111111",
          attemptId: "22222222-2222-4222-8222-222222222222",
          requestId: "33333333-3333-4333-8333-333333333333",
          kind: "project",
          proposalRevision: 0,
          confirmationRevision: null,
          mode: "interactive",
          modelId: "model",
          draft: "Create a Project",
          proposal: null,
          details: null,
          message: "",
          status: "needs-details",
          stopped: false,
        } satisfies DirectorCreationState;
      },
      edit: async () => { throw new Error("unused"); },
      confirm: async () => { throw new Error("unused"); },
      stop: async () => { throw new Error("unused"); },
    }, async () => undefined);
    await controller.prepare({ message: "Create a Project", modelId: "model", kind: "project" });
    const first = controller.send();
    const second = controller.send();
    finish();
    assert.equal(await first, await second);
    assert.equal(sends, 1);
});

test("Director creation Stop ignores a late setup response", async () => {
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => { finish = resolve; });
    const initial = {
      schemaVersion: 1,
      lifetimeId: "11111111-1111-4111-8111-111111111111",
      attemptId: "22222222-2222-4222-8222-222222222222",
      requestId: "33333333-3333-4333-8333-333333333333",
      kind: "project",
      proposalRevision: 0,
      confirmationRevision: null,
      mode: "interactive",
      modelId: "model",
      draft: "Create a Project",
      proposal: null,
      details: null,
      message: "",
      status: "needs-details",
      stopped: false,
    } satisfies DirectorCreationState;
    const stopped = { ...initial, status: "stopped" as const, stopped: true };
    const controller = new DirectorCreationController({
      load: async () => [stopped],
      prepare: async () => ({
        kind: "setup",
        requestId: initial.requestId,
        attemptId: initial.attemptId,
        proposalRevision: 0,
        disclosure: {
          summary: "Set up a Project",
          message: initial.draft,
          currentValues: {},
          modelId: "model",
          mode: "interactive",
        },
      }),
      send: async () => {
        await gate;
        return { ...initial, status: "review" as const };
      },
      edit: async () => { throw new Error("unused"); },
      confirm: async () => { throw new Error("unused"); },
      stop: async () => stopped,
    }, async () => undefined);
    await controller.prepare({ message: initial.draft, modelId: "model", kind: "project" });
    const send = controller.send();
    await controller.stop();
    finish();
    await send;
    assert.equal(controller.state?.status, "stopped");
    assert.equal(controller.prepared, null);
});

test("Director child controls bind the exact selected agent and owner session", () => {
  const planId = "plan-1";
  const conversation = {
    id: "conversation-1",
    kind: "agent-task",
    ownerType: "pack",
    ownerId: "pack-1",
    ownerLabel: "Pack",
    parentChatId: "parent-1",
    sessionId: "session-exact",
    agentTaskId: "task-1",
    recipientId: "session-exact",
    status: "running",
    label: "Import icons",
    updatedAt: "2026-01-01T00:00:00.000Z",
    canvas: { type: "pack", instanceId: "pack-1", packWorkspaceId: "pack-1" },
  } as const;
  const snapshot = {
    plans: [{
      id: planId,
      revision: 2,
      confirmedAt: "2026-01-01T00:00:00.000Z",
      workers: [{
        workerId: "worker-1",
        ownerId: "pack-1",
        ownerKind: "pack",
        ownerLabel: "Pack",
        operation: "Import icons",
        agent: "pack-icons-chat",
        input: "{}",
        inputHash: "a".repeat(64),
        expectedSlot: "icons",
        dependencies: [],
        claims: [],
      }],
    }],
    attempts: [{
      id: "attempt-1",
      planId,
      planRevision: 2,
      workerId: "worker-1",
      ownerId: "pack-1",
      ownerEpoch: "pack-1:2",
      attemptNumber: 1,
      sdkSessionId: "session-exact",
      dispatchIntent: true,
      status: "running",
      inputHash: "a".repeat(64),
      claims: [],
      dependencyBindings: [],
      stopRequested: false,
      cleanupSettled: false,
      terminalJournaled: false,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:01.000Z",
    }],
    approvals: [],
  } as const;
  const context = directorWorkerChildContext(snapshot as never, conversation as never);
  assert.equal(context?.proposal.agent, "pack-icons-chat");
  assert.equal(directorWorkerChildContext(snapshot as never, {
    ...conversation,
    ownerId: "pack-other",
  } as never), null);
  assert.equal(directorWorkerChildContext(snapshot as never, {
    ...conversation,
    sessionId: "stale-session",
    agentTaskId: "stale-task",
    recipientId: "stale-session",
  } as never), null);
  assert.equal(
    directorWorkerAttemptContext(snapshot as never, "attempt-1")?.proposal.agent,
    "pack-icons-chat",
  );
  assert.equal(directorWorkerAttemptContext(snapshot as never, "other-attempt"), null);
});

test("Director creation keeps Fluent roots reusable and uses A2UI controls", () => {
    const fluent = readFileSync("src/renderer/fluent.ts", "utf8");
    const director = readFileSync("src/renderer/index.ts", "utf8");

    assert.match(fluent, /if \(!active\) \{\s+root = createRoot\(container\)/);
    assert.match(fluent, /mounted\.unmount\(\)/);
    assert.match(director, /renderDirectorCreationState[\s\S]*renderA2UISurface/);
    assert.match(director, /"directorConfirmCreation"/);
    assert.match(director, /director-worker-child-session/);
    assert.match(director, /renderDirectorWorkerChildControls/);
    assert.doesNotMatch(director, /renderDirectorCreationForm/);
});

test("Director creation details submit clears errors without showing a dead Retry", async () => {
  const source = readFileSync("src/renderer/index.ts", "utf8");
  const parsed = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  let renderState: ts.FunctionDeclaration | undefined;
  const visit = (node: ts.Node): void => {
    if (ts.isFunctionDeclaration(node) &&
        node.name?.text === "renderDirectorCreationState") {
      renderState = node;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(parsed);
  assert.ok(renderState);
  const code = ts.transpileModule(renderState.getText(parsed), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const state = {
    schemaVersion: 1,
    lifetimeId: "lifetime-1",
    attemptId: "attempt-1",
    requestId: "request-1",
    kind: "pack",
    proposalRevision: 0,
    confirmationRevision: null,
    mode: "interactive",
    modelId: "model",
    draft: "Create an icon Pack",
    proposal: null,
    details: {
      kind: "pack",
      references: ["https://old.test"],
      missing: ["Reference URL"],
      message: "Choose a reference.",
    },
    message: "Choose a reference.",
    status: "needs-details",
    stopped: false,
    error: "The reference failed validation.",
  } satisfies DirectorCreationState;
  const drafts = new Map<string, Record<string, string>>([[
    state.attemptId,
    { references: "https://edited.test\nhttps://second.test" },
  ]]);
  let submitted: DirectorCreationProposal | null = null;
  let editCalls = 0;
  let rendered: {
    components: Array<Record<string, any>>;
    options: Record<string, any>;
  } | null = null;
  const card = {
    classList: { add: () => undefined },
    tabIndex: 0,
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  const directorCreation = {
    error: state.error!,
    pending: false,
    edit: async (proposal: DirectorCreationProposal) => {
      editCalls += 1;
      submitted = proposal;
      return { ...state, proposal, details: null, status: "review" as const, error: "" };
    },
    confirm: async () => state,
    stop: async () => state,
    prepare: async () => state,
    adopt: () => undefined,
  };
  const context = {
    directorCreation,
    directorCreationFieldDrafts: drafts,
    directorProjection: null,
    directorExecutionMode: "interactive",
    directorSendError: "",
    document: { createElement: () => ({}) },
    requestAnimationFrame: () => undefined,
    renderContent: () => undefined,
    rendererErrorText: (error: Error) => error.message,
    acceptedPackKindLabel: () => "",
    directorOwnerMatches: () => false,
    renderA2UISurface: (_root: string, components: Array<Record<string, any>>,
      options: Record<string, any>) => {
      rendered = { components, options };
      return card;
    },
    textElement: () => ({}),
  };
  const render = runInNewContext(`${code}\nrenderDirectorCreationState`, context) as
    (value: DirectorCreationState) => unknown;

  render(state);
  const initialRender = rendered as {
    components: Array<Record<string, any>>;
    options: Record<string, any>;
  } | null;
  assert.ok(initialRender);
  const actions = initialRender.components.filter((component) => component.component === "Button")
    .map((component) => component.action.functionCall["@call"]);
  assert.ok(actions.includes("directorReviewDetails"));
  assert.equal(actions.includes("directorRetryCreation"), false);
  assert.equal(
    drafts.get(state.attemptId)?.references,
    "https://edited.test\nhttps://second.test",
  );

  const removed: number[] = [];
  initialRender.options.onFieldInput({ id: "productName" }, "Edited Pack", {
    closest: () => ({ querySelector: () => ({ remove: () => removed.push(1) }) }),
  });
  assert.equal(directorCreation.error, "");
  assert.equal(state.error, "");
  assert.deepEqual(removed, [1]);

  directorCreation.error = "Save failed.";
  state.error = "Save failed.";
  render(state);
  const submitRender = rendered as {
    components: Array<Record<string, any>>;
    options: Record<string, any>;
  } | null;
  assert.ok(submitRender);
  submitRender.options.onAction("directorReviewDetails");
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(directorCreation.error, "");
  assert.equal(state.error, "");
  assert.equal(editCalls, 1);
  const submittedProposal = submitted as DirectorCreationProposal | null;
  assert.ok(submittedProposal);
  if (submittedProposal.kind !== "pack") {
    assert.fail("Expected a Pack proposal.");
  }
  assert.equal(submittedProposal.references[0], "https://edited.test");
  assert.equal(submittedProposal.references[1], "https://second.test");

  directorCreation.pending = false;
  render({
    ...state,
    status: "recovery",
    proposal: submittedProposal,
    details: null,
    error: "Workspace recovery needs review.",
  });
  const recoveryRender = rendered as {
    components: Array<Record<string, any>>;
    options: Record<string, any>;
  } | null;
  assert.ok(recoveryRender);
  const recoveryActions = recoveryRender.components
    .filter((component) => component.component === "Button")
    .map((component) => component.action.functionCall["@call"]);
  assert.ok(recoveryActions.includes("directorEditCreation"));
  assert.ok(recoveryActions.includes("directorRetryCreation"));
  assert.ok(recoveryActions.includes("directorCancelSetup"));
});

test("Director A2UI actions render once and use safe Markdown text", () => {
    const source = readFileSync("src/renderer/index.ts", "utf8");
    assert.match(source, /const buttonLabelIds = new Set/);
    assert.match(source, /if \(buttonLabelIds\.has\(childId\)\) continue;/);
    assert.match(source, /component\.component === "Text"[\s\S]*renderChatMarkdown\(\s*component\.text/);
    assert.match(source, /children: directorCreation\.pending\s*\?\s*\["stop"\]\s*:\s*\["send", "cancel"\]/);
    assert.match(source, /classList\.toggle\("a2ui-button-busy", busy\)/);
});

test("Director composer keeps usage before the microphone without a duplicate busy spinner", () => {
    const source = readFileSync("src/renderer/index.ts", "utf8");
    const css = readFileSync("src/renderer/styles.css", "utf8");
    assert.match(source, /textElement\("span", "Director is working", "visually-hidden"\)[\s\S]*trailingControls\.append\(status\)[\s\S]*trailingControls\.append\(copilotUsageControl\)[\s\S]*trailingControls\.append\(chatMicrophoneHost\)[\s\S]*trailingControls\.append\(send\)[\s\S]*controls\.append\(trailingControls\)/);
    assert.doesNotMatch(source, /trailingControls\.append\(fluentChatProgress\("Director is working"\)\)/);
    assert.match(css, /\.chat-composer-trailing-controls \{[^}]*margin-left: auto;/s);
    assert.match(css, /\.chat-composer-trailing-controls \{[^}]*gap: var\(--size40\);/s);
});

test("Director creation clears accepted text and restores failed sends", () => {
    const source = readFileSync("src/renderer/index.ts", "utf8");
    const drafts = new DirectorDraftStore();
    const rawDraft = "@Azure 1.0.0 ";
    drafts.set("director:unselected", rawDraft);
    drafts.clearSubmitted("director:unselected", rawDraft);
    assert.equal(drafts.get("director:unselected"), "");
    assert.match(
      source,
      /const rawDraft = directorDrafts\.get\(activeDraftKey\);[\s\S]*directorDrafts\.clearSubmitted\(activeDraftKey, rawDraft\);[\s\S]*directorPackReferenceMentions\.delete\(activeDraftKey\);[\s\S]*renderDirectorPackReferencePills\(\);[\s\S]*textarea\.value = "";/u,
    );
    assert.match(
      source,
      /directorDrafts\.clearSubmitted\(recipientKey, rawDraft\);[\s\S]*directorPackReferenceMentions\.delete\(recipientKey\);[\s\S]*renderDirectorPackReferencePills\(\);[\s\S]*textarea\.value = "";/u,
    );
    assert.match(source, /send\.type = "button";/u);
    assert.match(source, /catch \(error\) \{[\s\S]*directorDrafts\.set\(activeDraftKey, rawDraft\)/);
    assert.match(source, /catch \(error\) \{[\s\S]*directorDrafts\.set\(recipientKey, rawDraft\)/);
});

test("Chief Director Pack picker uses accepted exact pins without workspace routing", () => {
  const packs = [
    {
      packId: "icon-pack",
      version: "1.0.0",
      contentHash: "a".repeat(64),
      name: "Shared",
      kind: "icon-collection" as const,
    },
    {
      packId: "component-pack",
      version: "1.0.0",
      contentHash: "b".repeat(64),
      name: "Shared",
      kind: "component-pack" as const,
    },
  ];
  assert.equal(acceptedPackReferenceKey(packs[0]!), `icon-pack@1.0.0:${"a".repeat(64)}`);
  assert.equal(acceptedPackReferenceLabel(packs[0]!, packs), "Shared 1.0.0 (icon-pack)");
  assert.match(
    readFileSync("src/renderer/index.ts", "utf8"),
    /directorMentionValues[\s\S]*directorPackMentionChoices[\s\S]*does not route|const activeDraftKey = targetHint/,
  );
  const source = readFileSync("src/renderer/index.ts", "utf8");
  assert.match(source, /kind: "pack-draft"/u);
  assert.match(source, /currentDirectorPackDraftMention[\s\S]*selectedPackDraft/u);
  assert.match(source, /selectedPackDraft\?\.ready \? selectedPackDraft : targetHint/u);
});

test("opening and closing a Pack does not clear Chief Director Pack mention choices", () => {
  const source = readFileSync("src/renderer/index.ts", "utf8");
  const parsed = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const refresh = parsed.statements.find((statement) =>
    ts.isFunctionDeclaration(statement) &&
    statement.name?.text === "refreshAcceptedPackInventory");
  const close = parsed.statements.find((statement) =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === "closePackWorkspace");
  const refreshPackMentions = parsed.statements.find((statement) =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === "refreshPackMentionChoices");
  assert.ok(refresh);
  assert.ok(close);
  assert.ok(refreshPackMentions);
  const closeText = close.getText(parsed);
  assert.match(closeText, /packMentionChoices = \[\]/);
  assert.doesNotMatch(closeText, /directorPackMentionChoices\s*=/);
  assert.doesNotMatch(refreshPackMentions.getText(parsed), /directorPackMentionChoices\s*=/);
  assert.match(refresh.getText(parsed), /directorPackMentionChoices = referenceChoices\.map/);
  assert.match(refresh.getText(parsed), /directorPackMentionChoices = \[\]/);
  assert.match(source, /const directorMentionValues = \(\): DirectorMentionChoice\[\] => \[/);

  const directorChoice = {
    packId: "pack-icons",
    version: "1.0.0",
    contentHash: "a".repeat(64),
    name: "Icons",
    kind: "icon-collection",
    itemCount: 3,
  };
  const context = {
    packMentionChoices: [directorChoice],
    directorPackMentionChoices: [directorChoice],
  };
  runInNewContext(`
    globalThis.directorMentionValues = () => directorPackMentionChoices;
    packMentionChoices = [];
  `, context);
  assert.deepEqual(
    ((context as Record<string, unknown>).directorMentionValues as () => unknown[])(),
    [directorChoice],
  );
});

test("Director Pack Reference ranges clear on edits and Remove keeps other prose", () => {
  const first = {
    packId: "pack-a",
    version: "1.0.0",
    contentHash: "a".repeat(64),
    name: "Alpha",
    kind: "icon-collection" as const,
    label: "Alpha 1.0.0",
    start: 4,
    end: 16,
  };
  const second = {
    ...first,
    packId: "pack-b",
    name: "Beta",
    label: "Beta 1.0.0",
    start: 18,
    end: 30,
  };
  assert.deepEqual(
    reconcileDirectorPackReferenceMentions("Use @Alpha 1.0.0 and @Beta 1.0.0", "Use X and @Beta 1.0.0", [first, second]),
    [{ ...second, start: 7, end: 19 }],
  );
  const removed = removeDirectorPackReferenceMention(
    "Use @Alpha 1.0.0 and keep this",
    first,
    [first],
  );
  assert.equal(removed.value, "Use and keep this");
  assert.equal(removed.caret, 4);
  assert.deepEqual(removed.mentions, []);
});

test("accepted Pack picker and pill controls are left aligned and separate", () => {
  const source = readFileSync("src/renderer/index.ts", "utf8");
  const css = readFileSync("src/renderer/styles.css", "utf8");
  assert.match(source, /director-mention-option/);
  assert.match(source, /Open \$\{mention\.name\} \$\{mention\.version\}/);
  assert.match(source, /Remove \$\{mention\.name\} \$\{mention\.version\}/);
  assert.match(source, /updateFluentButton\(open, \{ children: \[/);
  assert.match(source, /directorPackReferenceMentions\.delete\(submittedKey\)/);
  assert.match(css, /\.director-slash-picker > \.fluent-button-host \{[^}]*display: flex;[^}]*width: 100%;/s);
  assert.match(css, /\.director-slash-picker \.fui-Button\.director-slash-option,[\s\S]*justify-content: flex-start;/);
  assert.match(css, /\.chat-mention-option-copy \{[^}]*align-items: flex-start;[^}]*text-align: left;/s);
  assert.match(css, /\.chat-mention-chip \{[^}]*border: 1px solid var\(--colorBrandStroke2\);/s);
});

test("Chief Director active Pack mention row keeps focus and inserts the pill on click", () => {
  const source = readFileSync("src/renderer/index.ts", "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  let declaration = "";
  const visit = (current: ts.Node): void => {
    if (ts.isVariableDeclaration(current) && current.name.getText(file) === "renderMentionPicker") {
      declaration = current.parent.parent.getText(file);
      return;
    }
    ts.forEachChild(current, visit);
  };
  visit(file);
  assert.ok(declaration);
  const code = ts.transpileModule(declaration, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const choice = {
    packId: "pack-icons",
    version: "1.0.0",
    contentHash: "a".repeat(64),
    name: "Fluent icons",
    kind: "icon-collection" as const,
  };
  const listeners = new Map<string, Array<(event: { preventDefault(): void }) => void>>();
  const control = {
    id: "",
    attributes: new Map<string, string>(),
    addEventListener(name: string, listener: (event: { preventDefault(): void }) => void) {
      const current = listeners.get(name) ?? [];
      current.push(listener);
      listeners.set(name, current);
    },
    setAttribute(name: string, value: string) {
      this.attributes.set(name, value);
    },
  };
  const controls: typeof control[] = [];
  const picker = {
    hidden: false,
    replaceChildren(...children: typeof control[]) {
      controls.splice(0, controls.length, ...children);
    },
    querySelector() {
      return controls.find((item) => item.attributes.get("aria-selected") === "true") ?? null;
    },
  };
  const textarea = {
    value: "@",
    selectionStart: 1,
    setAttribute() {},
    removeAttribute() {},
    focus() {},
    setSelectionRange() {},
  };
  const mentions = new Map<string, Array<typeof choice & { label: string; start: number; end: number }>>();
  const context = {
    acceptedPackItemLabel: () => "4 icons",
    acceptedPackKindLabel: () => "Icon Pack",
    acceptedPackReferenceKey: (item: typeof choice) =>
      `${item.packId}@${item.version}:${item.contentHash}`,
    acceptedPackReferenceLabel: () => "Fluent icons 1.0.0",
    packMentionKey: (item: typeof choice) =>
      `${item.packId}@${item.version}:${item.contentHash}`,
    activeDraftKey: "director:unselected",
    activeMentionValue: "",
    button: (_label: string, action: (event?: unknown) => void) => {
      const controlCopy = { ...control };
      controlCopy.attributes = new Map();
      controlCopy.addEventListener = control.addEventListener;
      controlCopy.setAttribute = control.setAttribute;
      controlCopy.addEventListener("click", action);
      return controlCopy;
    },
    directorDrafts: new Map<string, string>(),
    directorPackMentionChoices: [choice],
    directorPackReferenceMentions: mentions,
    directorMentionValues: () => [choice],
    fluentIconElement: () => ({}),
    fluentTextElement: () => ({}),
    mentionPicker: picker,
    mentionInsertionStart: 0,
    mentionInsertionEnd: 1,
    renderDirectorPackReferencePills: () => {},
    textarea,
    updateFluentButton() {},
  };
  runInNewContext(`${code}; globalThis.renderMentionPicker = renderMentionPicker;`, context);
  const render = (context as Record<string, unknown>).renderMentionPicker;
  assert.equal(typeof render, "function");
  (render as () => void)();

  let prevented = false;
  for (const listener of listeners.get("mousedown") ?? []) {
    listener({ preventDefault: () => { prevented = true; } });
  }
  assert.equal(prevented, true);
  for (const listener of listeners.get("click") ?? []) listener({ preventDefault() {} });

  assert.equal(textarea.value, "@Fluent icons 1.0.0 ");
  assert.equal(mentions.get("director:unselected")?.[0]?.packId, choice.packId);
});

test("Director creation details and hierarchy use the prototype layouts", () => {
    const source = readFileSync("src/renderer/index.ts", "utf8");
    const css = readFileSync("src/renderer/styles.css", "utf8");
    assert.match(source, /director-creation-more/);
    assert.match(source, /className = "wide session-hierarchy"/);
    assert.match(source, /tree\.setAttribute\("aria-label", "Agent session hierarchy"\)/);
    assert.doesNotMatch(source, /textElement\("h1", "Agent session hierarchy"\)/);
    assert.doesNotMatch(source, /Browse Project and Pack sessions from Chief Director\./);
    assert.match(source, /directorOwnerMatches\(owner, \{ id: work\.ownerId, kind: owner\.kind \}\)/);
    assert.match(source, /No projects yet\./);
    assert.match(css, /\.session-tree,/);
    assert.match(css, /\.session-row-copy \{[^}]*gap: var\(--size80\);/s);
    assert.match(css, /\.session-disclosure\.fui-Button svg \{[^}]*width: var\(--size120\);/s);
    assert.match(css, /\.session-status \{[^}]*min-width: var\(--tree-marker\);[^}]*min-height: var\(--tree-marker\);[^}]*aspect-ratio: 1;/s);
    assert.match(css, /\.session-branches > li::before/);
});

test("Director hierarchy status markers render as 12 pixel round dots in Chromium", async (t) => {
    const edge = path.join(
        process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)",
        "Microsoft", "Edge", "Application", "msedge.exe",
    );
    if (process.platform !== "win32" || !(await access(edge).then(() => true, () => false))) {
        t.skip("Microsoft Edge is not available.");
        return;
    }
    const source = readFileSync("src/renderer/index.ts", "utf8");
    const parsed = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
    const functionText = (name: string): string => {
        const declaration = parsed.statements.find((statement) =>
            ts.isFunctionDeclaration(statement) && statement.name?.text === name);
        assert.ok(declaration, `Expected function ${name}.`);
        return declaration.getText(parsed);
    };
    let nodeText = "";
    const visit = (current: ts.Node): void => {
        if (ts.isVariableStatement(current) && /^\s*const node = \(/.test(current.getText(parsed)) &&
            current.getText(parsed).includes('"session-row"')) {
            nodeText = current.getText(parsed);
            return;
        }
        ts.forEachChild(current, visit);
    };
    visit(parsed);
    assert.ok(nodeText, "Expected the production hierarchy node renderer.");
    const fluentPath = JSON.stringify(path.resolve("src", "renderer", "fluent.ts"));
    const bundle = await build({
        stdin: {
            contents: `import { fluentBadge, fluentButton, fluentText, installFluentProvider, updateFluentButton } from ${fluentPath};
                import type { FluentIconName } from ${fluentPath};
                type DirectorWorkState = string;
                const run = (action: () => unknown) => { void action(); };
                const directorStateLabel = (state: string) => state;
                ${functionText("button")}
                ${functionText("textElement")}
                export function renderHierarchy(root: HTMLElement): void {
                    installFluentProvider(root);
                    const tree = document.createElement("ul");
                    tree.className = "session-tree";
                    ${nodeText}
                    tree.append(node("Project chat", "running", () => {}, [
                        node("Child request", "completed", () => {}),
                    ]));
                    root.append(tree);
                }`,
            resolveDir: process.cwd(),
            loader: "ts",
        },
        bundle: true, write: false, platform: "browser", format: "iife", globalName: "HierarchyFixture",
    });
    const { path: profile } = await makeTestDirectory(undefined, "director-hierarchy-");
    try {
        const browser = await chromium.launchPersistentContext(profile, {
            executablePath: edge, headless: true,
            env: { ...process.env, TEMP: profile, TMP: profile },
            args: [
                "--disable-background-networking", "--disable-component-update", "--disable-sync",
                "--no-first-run", "--no-default-browser-check", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost",
            ],
        });
        try {
            const page = browser.pages()[0] ?? await browser.newPage();
            await page.setContent('<div id="root" class="wide session-hierarchy" style="width: 600px"></div>');
            await page.addStyleTag({ content: readFileSync("src/renderer/styles.css", "utf8") });
            await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
            const markers = await page.evaluate(async () => {
                const fixture = (window as unknown as {
                    HierarchyFixture: { renderHierarchy(root: HTMLElement): void };
                }).HierarchyFixture;
                fixture.renderHierarchy(document.getElementById("root")!);
                await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                return Array.from(document.querySelectorAll<HTMLElement>(".session-row")).map((row) => {
                    const marker = Array.from(row.querySelectorAll<HTMLElement>(".session-status"))
                        .find((element) => element.getBoundingClientRect().width > 0)!;
                    const rect = marker.getBoundingClientRect();
                    const style = getComputedStyle(marker);
                    return { width: rect.width, height: rect.height, radius: style.borderTopLeftRadius, display: style.display, className: marker.className };
                });
            });
            assert.equal(markers.length, 2);
            for (const marker of markers) {
                assert.ok(Math.abs(marker.width - 12) <= 0.5, `marker width was ${marker.width}: ${JSON.stringify(marker)}`);
                assert.ok(Math.abs(marker.height - 12) <= 0.5, `marker height was ${marker.height}`);
                assert.match(marker.radius, /^(50%|[6-9](\.\d+)?px|\d{2,}px)$/);
            }
        } finally {
            await browser.close();
        }
    } finally {
        await rm(profile, { recursive: true, force: true });
    }
});

test("Director creation terminology no longer uses Welcome in the renderer UI", () => {
    const source = readFileSync("src/renderer/index.ts", "utf8");
    assert.doesNotMatch(source, /Welcome Chat|Welcome chat|"Welcome"|Setup chat|Packs chat/);
    assert.match(source, /"Project chat"/);
    assert.match(source, /"Pack chat"/);
    assert.match(source, /"Project agent"/);
});

test("Pack delete confirmations use a full readable row at narrow and wide sizes", async (t) => {
  const edge = path.join(
    process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)",
    "Microsoft", "Edge", "Application", "msedge.exe",
  );
  if (process.platform !== "win32" || !(await access(edge).then(() => true, () => false))) {
    t.skip("Microsoft Edge is not available.");
    return;
  }
  const { path: profile } = await makeTestDirectory(undefined, "pack-delete-layout-");
  try {
    const browser = await chromium.launchPersistentContext(profile, {
      executablePath: edge, headless: true,
      env: { ...process.env, TEMP: profile, TMP: profile },
      args: ["--disable-background-networking", "--no-first-run", "--no-default-browser-check"],
    });
    try {
      const page = browser.pages()[0] ?? await browser.newPage();
      await page.setContent(`<main style="container-type:inline-size">
        ${["pack-sheet-header", "pack-creator-header"].map((header) => `
          <header class="${header}">
            <div class="pack-sheet-identity"><h1>Fluent UI System Icons</h1></div>
            <div class="pack-sheet-header-actions"><button>Delete Pack</button></div>
            <div class="pack-library-delete-confirmation" role="group">
              <span>Delete Fluent UI System Icons? This removes its downloaded files.</span>
              <div class="pack-library-delete-actions"><button>Delete</button><button>Cancel</button></div>
            </div>
          </header>`).join("")}
        </main>`);
      await page.addStyleTag({ content: readFileSync("src/renderer/styles.css", "utf8") });
      await page.addStyleTag({ content: readFileSync("src/renderer/pack-creator.css", "utf8") });
      for (const width of [320, 600, 1100]) {
        await page.setViewportSize({ width, height: 900 });
        const rows = await page.locator(".pack-library-delete-confirmation").evaluateAll((elements) =>
          elements.map((element) => {
            const rect = element.getBoundingClientRect();
            const header = element.parentElement!.getBoundingClientRect();
            const copy = element.querySelector("span")!.getBoundingClientRect();
            const actions = element.querySelector(".pack-library-delete-actions")!.getBoundingClientRect();
            const identity = element.parentElement!.firstElementChild!.getBoundingClientRect();
            return {
              fullWidth: Math.abs(rect.width - header.width) <= 1,
              belowIdentity: rect.top >= identity.bottom,
              copyWidth: copy.width,
              contained: actions.right <= rect.right && actions.bottom <= rect.bottom,
              overflow: element.scrollWidth > element.clientWidth,
            };
          }));
        for (const row of rows) {
          assert.equal(row.fullWidth, true, `${width}px: ${JSON.stringify(row)}`);
          assert.equal(row.belowIdentity, true, `${width}px: ${JSON.stringify(row)}`);
          assert.ok(row.copyWidth >= Math.min(width - 64, 320), `${width}px: ${JSON.stringify(row)}`);
          assert.equal(row.contained, true, `${width}px: ${JSON.stringify(row)}`);
          assert.equal(row.overflow, false, `${width}px: ${JSON.stringify(row)}`);
        }
      }
    } finally {
      await browser.close();
    }
  } finally {
    await rm(profile, { recursive: true, force: true });
  }
});

test("Director exposes confirmed hierarchy, delete, and creation-screen actions", () => {
    const source = readFileSync("src/renderer/index.ts", "utf8");
    const pack = readFileSync("src/renderer/pack-creator.ts", "utf8");
    assert.match(source, /directorOwnerMatches\(owner, \{ id: work\.ownerId, kind: owner\.kind \}\)/);
    assert.match(source, /label: "Delete Project"/);
    assert.match(source, /id="delete-project-action"/);
    assert.match(source, /disposePackCreator\?\.requestDelete/);
    assert.match(pack, /requestDeleteCurrent\(\): void/);
    assert.match(pack, /appendPackDeleteConfirmation\(pageHeader, current\.workspaceId\)/);
    assert.match(source, /Resolve or stop this Project's active work before deleting it/);
    assert.match(source, /Resolve or stop this Pack's active work before deleting it/);
});

test("Project and Pack creation screens use matching labels and empty states", () => {
    const source = readFileSync("src/renderer/index.ts", "utf8");
    const pack = readFileSync("src/renderer/pack-creator.ts", "utf8");
    assert.match(source, /label: welcomeSetupOpen \? "Projects" : "Workspace"/);
    assert.match(source, /"New project"/);
    assert.match(source, /"Project chat"/);
    assert.match(source, /"Project agent"/);
    assert.doesNotMatch(source, /Welcome Chat|Welcome chat|Setup chat|Packs chat/);
    assert.doesNotMatch(pack, /onFocusPackChat\?\.\("Describe the Pack, including a source URL/);
    assert.match(source, /onStartPackIntake[\s\S]*liveAgentBrowserId[\s\S]*closeM1dReferenceBrowser/);
});

test("Pack navigation preserves a live shared browser and reserves close for the explicit button", () => {
  const source = readFileSync("src/renderer/index.ts", "utf8");
  assert.match(source, /function liveAgentBrowserId\(\): string \| null[\s\S]*m1dBrowserAgentState\.sharing/);
  assert.match(source, /async function closePackWorkspace[\s\S]*if \(liveBrowserId\)[\s\S]*m1dBrowserPaneOpen = false;[\s\S]*m1dBrowserTabActive = false;/);
  assert.match(source, /async function closePackWorkspace[\s\S]*if \(liveBrowserId\) \{[\s\S]*\} else if \(workspaceSnapshot/);
  assert.match(source, /Close browser"[\s\S]*closeM1dReferenceBrowser\(true\)/);
  assert.match(source, /async function closePackWorkspace[\s\S]*if \(appExit\)[\s\S]*closeM1dReferenceBrowser\(true\)/);
  assert.match(source, /beforeCloseWorkspace[\s\S]*appExit \|\| !liveAgentBrowserId\(\)[\s\S]*closeM1dReferenceBrowser\(true\)/);
  assert.match(source, /openSidebarPack[\s\S]*liveBrowserIdForPackWorkspace[\s\S]*openPackWorkspaceAction\(preserveLiveBrowserId\)/);
  assert.match(source, /openConversationRecord[\s\S]*liveBrowserIdForPackWorkspace[\s\S]*openPackWorkspaceAction\(preserveLiveBrowserId/);
});

test("Director overview uses compact prototype controls and failure-aware cards", () => {
    const source = readFileSync("src/renderer/index.ts", "utf8");
    const css = readFileSync("src/renderer/styles.css", "utf8");
    assert.match(source, /activity\?\.status === "error" \? "Failed"/);
    assert.match(source, /You’re caught up\. New decisions appear here/);
    assert.match(css, /\.director-timeline-card \.director-message-content \{[^}]*width: 100%;/);
});

test("Director preparation voice assertions", () => {
  const drafts = new DirectorDraftStore();
  const events: string[] = [];
  const textarea: {
    value: string;
    setRangeText(text: string, start: number, end: number): void;
    dispatchEvent(): boolean;
  } = {
    value: "Create a Pack",
    setRangeText(text: string, start: number, end: number) {
      this.value = this.value.slice(0, start) + text + this.value.slice(end);
    },
    dispatchEvent() {
      events.push("input");
      return true;
    },
  };
  let invalidated = 0;
  const inserted = insertDirectorVoiceText(
    textarea as unknown as HTMLTextAreaElement,
    drafts,
    "pack:workspace-fluent:draft:draft",
    " Fluent UI",
    textarea.value.length,
    textarea.value.length,
    () => { invalidated += 1; },
  );

  assert.equal(inserted, true);
  assert.equal(textarea.value, "Create a Pack Fluent UI");
  assert.equal(drafts.get("pack:workspace-fluent:draft:draft"), "Create a Pack Fluent UI");
  assert.equal(invalidated, 1);
  assert.deepEqual(events, ["input"]);

  const source = readFileSync("src/renderer/index.ts", "utf8");
  assert.match(source, /contextId: `director:\$\{directorVoiceDraftKey\}`/);
  assert.match(source, /insertDirectorVoiceText\(\s*directorMessageInput,\s*directorDrafts,\s*directorVoiceDraftKey/);
  assert.match(source, /onDirectorInvalidated\(\(\) => \{\s*void refreshDirectorProjection\(\);\s*void refreshLibraryConversationItems\(\)/);
  const settingsIndex = source.indexOf("controls.append(composerSettings.host)");
  const attachmentsIndex = source.indexOf("controls.append(attachmentMenu)", settingsIndex);
  const usageIndex = source.indexOf("trailingControls.append(copilotUsageControl)", attachmentsIndex);
  const microphoneIndex = source.indexOf("trailingControls.append(chatMicrophoneHost)", usageIndex);
  assert.ok(settingsIndex >= 0 && attachmentsIndex > settingsIndex && usageIndex > attachmentsIndex &&
    microphoneIndex > usageIndex);
  assert.match(readFileSync("src/renderer/composer-settings.ts", "utf8"), /icon: h\(ProviderIcon, \{ modelId: item\.id \}\)/);
});

test("Director marks Pack intakes unavailable instead of routing them as drafts", () => {
  const options = buildDirectorTargetOptions({
    revision: 1,
    coverage: [],
    work: [],
    owners: [{
      id: "intake-one",
      kind: "pack",
      label: "Intake",
      routeKey: "pack:intake-one",
      source: "packs",
      lifecycle: "intake",
      state: "idle",
      availability: "current",
      lastUpdatedAt: "2026-12-02T00:00:00.000Z",
      draftRevision: 1,
    }],
  });
  assert.equal(options[0]?.ready, false);
  assert.match(options[0]?.reason ?? "", /continue its setup/);
});

test("Director retry stays in the original owner and never replays another transcript", () => {
  const projection = {
    revision: 1,
    coverage: [],
    owners: [{
      id: "workspace-project",
      kind: "project",
      label: "Project",
      routeKey: "project:workspace-project",
      source: "projects",
      lifecycle: "open",
      state: "idle",
      availability: "current",
      lastUpdatedAt: "2026-12-02T00:00:00.000Z",
      editions: [{ id: "edition-project", name: "Demo" }],
    }],
    work: [],
  } as DirectorProjection;
  const entry = {
    ownerId: "workspace-project",
    target: { kind: "project", projectId: "workspace-project", editionId: "edition-project" },
    userMessage: "Retry only this request",
  } as never;
  const options = buildDirectorTargetOptions(projection);

  assert.deepEqual(directorRetryDraft(entry, options), {
    key: "project:workspace-project:edition-project",
    message: "Retry only this request",
  });
  assert.equal(directorRetryDraft({ ...(entry as DirectorTimelineEntry), target: {
    kind: "project", projectId: "other", editionId: "edition-other",
  } }, options), null);

  const source = readFileSync("src/renderer/index.ts", "utf8");
  assert.match(source, /renderDirectorTimelineStatusCard[\s\S]*renderChatMarkdown\(update\.message/);
  assert.match(source, /resizeDirectorComposer\(textarea\)/);
  assert.match(source, /mode: directorExecutionMode/);
});

test("Chief summarizes Pack status while full Pack activity keeps its tool timeline", () => {
  const entry = {
    requestId: "request-1",
    ownerKind: "pack",
    status: "completed",
    assistantUpdates: [
      { id: "reply-1", revision: 1, statusLabel: "Reply", message: "Working", createdAt: "" },
      { id: "skill-1", revision: 2, statusLabel: "Skill", message: "Used pack-canvas-protocol", createdAt: "" },
      { id: "tool-1", revision: 3, statusLabel: "Tool", message: "Inspecting Canvas actions", toolCallId: "call-1", createdAt: "" },
      { id: "progress-1", revision: 4, statusLabel: "Progress", message: "1 of 2", toolCallId: "call-1", createdAt: "" },
      { id: "tool-complete-1", revision: 5, statusLabel: "Tool complete", message: "Tool completed.", toolCallId: "call-1", toolSuccess: true, createdAt: "" },
      { id: "reply-2", revision: 6, statusLabel: "Completed", message: "The Pack is ready.", createdAt: "" },
    ],
  } as DirectorTimelineEntry;

  const activity = directorTimelineActivityView(entry);
  assert.equal(activity?.status, "complete");
  assert.deepEqual(activity?.skills, ["pack-canvas-protocol"]);
  assert.deepEqual(activity?.tools.map((tool) => ({
    label: tool.label,
    status: tool.status,
  })), [{ label: "Inspecting Canvas actions", status: "complete" }]);

  const failed = directorTimelineActivityView({
    ...entry,
    assistantUpdates: [
      ...entry.assistantUpdates.filter((update) => update.statusLabel !== "Completed"),
      { id: "reply-failed", revision: 7, statusLabel: "completed",
        message: "The Pack wasn't built because browser access was blocked.", createdAt: "" },
    ],
  });
  assert.equal(failed?.status, "error");
  const failedEntry = directorTimelineActivityView({
    ...entry,
    status: "failed",
    assistantUpdates: [
      ...entry.assistantUpdates,
      { id: "report-failed", revision: 8, statusLabel: "completed",
        message: "The operation completed with an error.", createdAt: "" },
    ],
  });
  assert.equal(failedEntry?.status, "error");
  assert.deepEqual(
    directorTimelineMessageUpdates(entry).map((update) => update.statusLabel),
    ["Reply", "Completed"],
  );

  const source = readFileSync("src/renderer/index.ts", "utf8");
  assert.match(source, /card\.dataset\.directorRequestId = entry\.requestId/);
  assert.match(source, /if \(activity\) \{\s+content\.append\(fluentPackChatActivity\(activity\)\.host\);/u);
  assert.match(source, /activity && \["checking", "queued", "running", "needs-you"\]\.includes\(entry\.status\)/u);
  assert.deepEqual(
    directorChiefPackSummaryUpdates(entry).map((update) => update.statusLabel),
    ["Completed"],
  );
});

test("Chief Director enriches a sandbox tool row without duplicating progress", () => {
  const entry = {
    requestId: "request-1",
    ownerKind: "pack",
    status: "running",
    assistantUpdates: [
      { id: "tool-1", revision: 1, statusLabel: "Tool", message: "Download icon archive",
        toolCallId: "download-1", createdAt: "" },
      { id: "context-1", revision: 2, statusLabel: "Tool", message: "Download icon archive",
        toolCallId: "download-1", executionContext: "sandbox", createdAt: "" },
      { id: "progress-1", revision: 3, statusLabel: "Progress", message: "Downloading bytes",
        toolCallId: "download-1", createdAt: "" },
    ],
  } as DirectorTimelineEntry;

  const activity = directorTimelineActivityView(entry);
  assert.deepEqual(activity?.tools, [{
    toolCallId: "download-1",
    label: "Download icon archive",
    status: "running",
    executionContext: "sandbox",
    progressMessage: "Downloading bytes",
  }]);
  const markup = renderToStaticMarkup(React.createElement(PackChatActivity, {
    state: activity!,
  }));
  assert.match(markup, /Sandbox/);
  assert.match(markup, /Downloading bytes/);
});

test("Chief Director keeps sandbox context when a running tool stops or fails", () => {
  const base = {
    requestId: "request-1",
    ownerKind: "pack",
    assistantUpdates: [
      { id: "tool-1", revision: 1, statusLabel: "Tool", message: "Download icon archive",
        toolCallId: "download-1", executionContext: "sandbox", createdAt: "" },
    ],
  } as DirectorTimelineEntry;

  const stopped = directorTimelineActivityView({
    ...base,
    status: "interrupted",
  });
  const failed = directorTimelineActivityView({
    ...base,
    status: "failed",
  });

  assert.equal(stopped?.tools[0]?.executionContext, "sandbox");
  assert.equal(stopped?.tools[0]?.status, "stopped");
  assert.equal(failed?.tools[0]?.executionContext, "sandbox");
  assert.equal(failed?.tools[0]?.status, "failed");
});

test("Director running rows use explicit Fluent spacing", () => {
  const css = readFileSync("src/renderer/styles.css", "utf8");
  assert.match(css, /\.director-work-row-main \{[^}]*display: flex;[^}]*gap: var\(--size80\);/s);
  assert.match(css, /\.director-work-row-main \.director-row-status \{[^}]*margin-left: var\(--size40\);/s);
});

test("Director presents lowercase running reports and next steps as Pack Chat activity", () => {
  const entry = {
    requestId: "request-report",
    ownerKind: "pack",
    status: "completed",
    assistantUpdates: [
      { id: "reply-1", revision: 1, statusLabel: "Completed", message: "Director turn complete.", createdAt: "" },
      {
        id: "report-1",
        revision: 2,
        statusLabel: "running",
        message: "The Pack is collecting Azure architecture icons.",
        nextStep: "The author confirms the collection before packaging.",
        createdAt: "",
      },
    ],
  } as DirectorTimelineEntry;

  const activity = directorTimelineActivityView(entry);
  assert.equal(activity?.status, "running");
  assert.equal(activity?.intent, "The Pack is collecting Azure architecture icons.");
  assert.equal(activity?.nextStep, "The author confirms the collection before packaging.");
  assert.deepEqual(
    directorTimelineMessageUpdates(entry).map((update) => update.statusLabel),
    ["Completed"],
  );
  const markup = renderToStaticMarkup(React.createElement(PackChatActivity, {
    state: activity!,
  }));
  assert.match(markup, /The Pack is collecting Azure architecture icons\./);
  assert.match(markup, /Next step: The author confirms the collection before packaging\./);
  assert.doesNotMatch(markup, /director-progress-label/);
  assert.deepEqual(
    directorChiefPackSummaryUpdates({
      ...entry,
      status: "running",
    }).map((update) => update.statusLabel),
    ["running"],
  );
  const source = readFileSync("src/renderer/index.ts", "utf8");
  assert.match(source, /entry\.ownerKind === "pack" \? "Open Pack chat"/u);
});

test("Director Project cards reject stale owners before applying", () => {
  const owner = {
    id: "project-current",
    kind: "project",
    ownerEpoch: "project-current:v2",
  } as never;
  assert.equal(directorProjectCandidateCurrent({
    projectId: "project-current",
    projectVersion: "v2",
  }, owner), true);
  assert.equal(directorProjectCandidateCurrent({
    projectId: "project-current",
    projectVersion: "v1",
  }, owner), false);

});

test("Director Project card actions use authorized current-owner APIs", async () => {
  const owner = {
    id: "project-current",
    kind: "project",
    ownerEpoch: "project-current:v2",
  } as never;
  const calls: string[] = [];
  const single = {
    projectId: "project-current",
    projectVersion: "v2",
    candidateId: "single",
    editionId: "edition-current",
    diff: [],
  } as any;
  await applyDirectorProjectCandidate(single, owner, {
    applyChatCandidate: async (id) => { calls.push(`single:${id}`); return {
      snapshot: { project: {} as any, version: "v2" }, warnings: [], undoId: "undo-single",
    } as any; },
    applyChatBatchCandidate: async (id) => { calls.push(`batch:${id}`); return {
      snapshot: { project: {} as any, version: "v2" }, warnings: [], undoId: "undo-batch",
    } as any; },
  });

  await assert.rejects(
    applyDirectorProjectCandidate({ ...single, projectVersion: "v1" }, owner, {
      applyChatCandidate: async () => assert.fail("stale owner must not apply"),
      applyChatBatchCandidate: async () => assert.fail("stale owner must not apply"),
    }),
    /Project changed/,
  );
  const a2ui = {
    ...single,
    a2uiSurface: { requestId: "request-current", projectVersion: "v2" },
  } as any;
  await authorizeDirectorA2UIAction(a2ui, owner, {
    authorize: async () => {
      calls.push("authorize");
      return { projectId: "project-current", editionId: "edition-current" };
    },
  }, "reviewStory");
  await assert.rejects(authorizeDirectorA2UIAction(a2ui, owner, {
    authorize: async () => ({ projectId: "project-other", editionId: "edition-current" }),
  }, "reviewStory"), /another owner/);
  assert.deepEqual(calls, ["single:single", "authorize"]);
  assert.match(directorProjectActionBlocker("plan", {
    dirty: false, conflict: false, metadataPending: false,
  })!, /read-only/);
  assert.match(directorProjectActionBlocker("autopilot", {
    dirty: false, conflict: false, metadataPending: false,
  })!, /owning Project/);
  assert.match(directorProjectActionBlocker("interactive", {
    dirty: true, conflict: false, metadataPending: false,
  })!, /Save/);
  assert.equal(directorProjectActionBlocker("interactive", {
    dirty: false, conflict: false, metadataPending: false,
  }), null);
});

test("Director apply and discard retirement retry each owner mutation once", async () => {
  for (const mutation of ["apply", "discard"]) {
    let mutations = 0;
    let retirements = 0;
    const state = { mutationComplete: false };
    const retire = async () => {
      retirements += 1;
      if (retirements === 1) throw new Error("retirement unavailable");
      return mutation;
    };
    await assert.rejects(runDirectorCandidateAction(
      state,
      async () => { mutations += 1; return mutation; },
      () => {},
      retire,
    ), /retirement unavailable/);
    const result = await runDirectorCandidateAction(
      state,
      async () => { mutations += 1; return mutation; },
      () => {},
      retire,
    );
    assert.equal(mutations, 1);
    assert.equal(retirements, 2);
    assert.equal(result.result, mutation);
  }
});

test("Director normal apply and discard retire after one owner mutation", async () => {
  for (const mutation of ["apply", "discard"]) {
    let mutations = 0;
    let retirements = 0;
    const result = await runDirectorCandidateAction(
      { mutationComplete: false },
      async () => { mutations += 1; return mutation; },
      () => {},
      async () => { retirements += 1; return "retired"; },
    );
    assert.equal(result.result, mutation);
    assert.equal(result.retirement, "retired");
    assert.equal(mutations, 1);
    assert.equal(retirements, 1);
  }
});

test("Director hides owner mutations while retirement retry is pending", () => {
  assert.equal(directorCandidateMutationActionVisible(false, false), true);
  assert.equal(directorCandidateMutationActionVisible(true, false), false);
  assert.equal(directorCandidateMutationActionVisible(false, true), false);
});

test("Director usage refreshes only on terminal timeline transitions", () => {
  const previous = {
    revision: 1,
    entries: [{ requestId: "one", status: "running" }],
    queue: [],
  } as any;
  const delta = {
    revision: 2,
    entries: [{ requestId: "one", status: "running" }],
    queue: [],
  } as any;
  const completed = {
    revision: 3,
    entries: [{ requestId: "one", status: "completed" }],
    queue: [],
  } as any;
  assert.equal(directorTimelineTerminalChanged(previous, delta), false);
  assert.equal(directorTimelineTerminalChanged(delta, completed), true);
});

test("sidebar collapse always keeps the rail visible and closes stale flyouts", () => {
  const source = readFileSync("src/renderer/index.ts", "utf8");
  const parsed = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = parsed.statements.find((statement) =>
    ts.isFunctionDeclaration(statement) &&
    statement.name?.text === "syncSidebarCollapseMode");
  assert.ok(declaration);
  const code = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const classes = new Set<string>();
  const flyout = { classList: { remove: (name: string) => closed.delete(name) } };
  const closed = new Set(["flyout-open"]);
  const overlay: Array<[object, boolean]> = [];
  const context = {
    workspace: { classList: {
      contains: (name: string) => classes.has(name),
      toggle: (name: string, value: boolean) => {
        if (value) classes.add(name);
        else classes.delete(name);
      },
    } },
    sidebar: {
      hidden: true,
      querySelectorAll: () => closed.size ? [flyout] : [],
    },
    projectsSplitter: { hidden: false },
    closeSidebarFlyout: (item: object) => {
      flyout.classList.remove("flyout-open");
      overlay.push([item, false]);
    },
  };
  const sync = runInNewContext(`${code}\nsyncSidebarCollapseMode`, context) as
    (collapsed: boolean) => void;

  sync(true);
  assert.equal(context.sidebar.hidden, false);
  assert.equal(context.projectsSplitter.hidden, true);
  assert.equal(classes.has("compact-rail"), true);
  assert.equal(closed.size, 0);
  assert.equal(overlay.length, 1);

  sync(false);
  assert.equal(context.sidebar.hidden, false);
  assert.equal(context.projectsSplitter.hidden, false);
  assert.equal(classes.has("compact-rail"), false);
});

test("expanded and compact sidebar section labels do not collide with actions", () => {
  const source = readFileSync("src/renderer/index.ts", "utf8");
  const css = readFileSync("src/renderer/styles.css", "utf8");

  assert.match(source, /updateFluentButton\(packsToggle, \{ children: \[[\s\S]*?fluentTextElement\("span", "Packs", "nav-label"\)/);
  assert.match(source, /updateFluentButton\(sectionToggle, \{ children: \[[\s\S]*?fluentTextElement\("span", "Projects", "nav-label"\)/);
  assert.match(css, /\.sidebar-header > \.fluent-react-root \{[^}]*min-width: 0;[^}]*flex: 1 1 auto;/);
  assert.match(css, /\.workspace\.compact-rail \.sidebar \.sidebar-section-toggle \.nav-label,[\s\S]*?display: none;/);
});

test("Chief Director shell follows the mock thread and glance layout", () => {
  const source = readFileSync("src/renderer/index.ts", "utf8");
  const css = readFileSync("src/renderer/styles.css", "utf8");

  assert.match(source, /label: welcomeSetupOpen \? "Projects" : "Workspace"/);
  assert.ok(source.includes("selectDirectorDestination(previous.destination, false)"));
  assert.ok(source.includes('const previousDestination = isHomeDestination() ? directorDestination : null;'));
  assert.ok(source.includes('layout.className = "director-welcome director-mock-split"'));
  assert.ok(source.includes('composer.className = "director-composer"'));
  assert.match(source, /disabled: true/);
  assert.match(source, /textElement\("h2", "Work at a glance"\)/);
  assert.ok(source.includes("back.hidden = false"));
  assert.ok(source.includes('destination.icon as FluentIconName'));
  assert.ok(source.includes('destination.id === "decision-inbox"'));
  assert.ok(source.includes('fluentIcon("director", "director-title-icon")'));
  assert.ok(source.includes('className = "director-composer-controls chat-composer-toolbar"'));
  assert.match(css, /\.director-composer-controls \.director-send \{[^}]*position: static;[^}]*margin: 0;/s);
  assert.match(css, /\.director-composer-controls > \.chat-composer-trailing-controls \{[^}]*margin-left: auto;/s);
  assert.match(css, /\.director-welcome \{[^}]*grid-template-columns: minmax\(0, 1fr\) min\(48%, clamp\(315px, 35vw, 420px\)\)/);
  assert.match(css, /\.sidebar \.sidebar-director-link\.active \{[^}]*var\(--colorBrandBackground2\)/);
});

test("Task board keeps the approved lane and ticket scale", () => {
  const source = readFileSync("src/renderer/director-board.ts", "utf8");
  const css = readFileSync("src/renderer/styles.css", "utf8");
  assert.match(source, /className = "board"/);
  assert.match(source, /"Move to next"/);
  assert.match(source, /if \(ticketValue\.canStart && ticketValue\.runState === "queued"\) \{\s+foot\.append\(actionButton\("Start now"/);
  assert.match(css, /\.director-board-queue \.lane h2 \{[^}]*font-size: 17px;/);
  assert.match(css, /\.director-board-queue \.lane > p \{[^}]*font-size: 13px;/);
  assert.match(css, /\.director-board-queue \.ticket p \{[^}]*font-size: 13px;[^}]*line-height: 19\.5px;/);
  assert.match(css, /\.director-board-queue \.director-ticket-title \{[^}]*font: 600 16px\/1\.375/);
  assert.match(css, /\.director-board-queue \.director-ticket-select select \{[^}]*font-size: 12px;/);
  assert.match(css, /\.director-board-queue \.ticket-foot button \{[^}]*font-size: 12px;/);
});

test("Director decision cards use compact answered spacing", () => {
  const css = readFileSync("src/renderer/styles.css", "utf8");
  assert.match(css, /\.director-decisions-inbox \{[^}]*gap: var\(--size80\);/s);
  assert.match(css, /\.decision-body \{[^}]*padding: var\(--size80\) var\(--size100\);/s);
  assert.match(css, /\.decision:not\(\[data-decision-state="pending"\]\) \.decision-head/);
  assert.match(css, /\.decision-foot \.button/);
});

test("Project, Pack, and Director composer controls share aligned hit areas", () => {
  const css = readFileSync("src/renderer/styles.css", "utf8");
  const source = readFileSync("src/renderer/index.ts", "utf8");
  assert.match(css, /\.chat-composer-toolbar \{[^}]*flex-wrap: nowrap;/s);
  assert.match(css, /#chat-microphone,[\s\S]*width: var\(--size320\);[\s\S]*flex: 0 0 var\(--size320\);/);
  assert.match(css, /\.chat-composer-toolbar #chat-send \{[^}]*width: var\(--size320\);[\s\S]*height: var\(--size320\);/s);
  assert.match(css, /\.director-composer-controls \{[^}]*flex-wrap: nowrap;/s);
  assert.match(css, /\.director-composer-controls \.director-send \{[^}]*width: var\(--size320\);[\s\S]*height: var\(--size320\);/s);
  assert.match(source, /id="chat-microphone"/);
  assert.match(source, /id="chat-send"/);
  assert.match(source, /<div class="chat-composer-trailing-controls">[\s\S]*class="copilot-usage-control"[\s\S]*id="chat-microphone"[\s\S]*id="chat-send"/);
  assert.match(source, /chatComposerTrailingControls\.append\(\s*copilotUsageControl,\s*chatMicrophoneHost,\s*chatSendButtonHost,\s*\)/);
  assert.match(source, /trailingControls\.append\(copilotUsageControl\)[\s\S]*trailingControls\.append\(chatMicrophoneHost\)[\s\S]*trailingControls\.append\(send\)/);
  assert.doesNotMatch(source, /chatMicrophone\.before\(copilotUsageControl\)/);
  assert.match(css, /#chat-microphone\[data-voice-action\] \{[^}]*border-radius: var\(--borderRadiusCircular\)/s);
  assert.match(source, /chatComposerTrailingControls\.append\(\s*copilotUsageControl,\s*chatMicrophoneHost,\s*chatSendButtonHost,\s*\)/);
  assert.match(css, /\.chat-composer-trailing-controls > \.fluent-react-root > \.fui-FluentProvider,[\s\S]*width: var\(--size320\);[\s\S]*height: var\(--size320\);/);
  assert.match(source, /const previousDirectorThreadScrollTop = previousDirectorThread\?\.scrollTop \?\? 0/);
  assert.match(source, /const followDirectorThread = forceDirectorThreadToBottom \|\| !previousDirectorThread \|\|\s*shouldFollowScrollHostBottom\(previousDirectorThread\)/);
  assert.match(source, /restoreScrollHostPosition\(\s*directorThread,\s*previousDirectorThreadScrollTop,\s*followDirectorThread,\s*\)[\s\S]*requestAnimationFrame\(\(\) => restoreScrollHostPosition\(\s*directorThread,\s*previousDirectorThreadScrollTop,\s*followDirectorThread,\s*\)\)/);
  assert.match(source, /className: "button button-primary icon-button director-send"/);
});
