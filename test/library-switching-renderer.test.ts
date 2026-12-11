import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import * as ts from "typescript";

const source = readFileSync("src/renderer/index.ts", "utf8");
const parsed = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);

function functionText(name: string): string {
  let declaration: ts.FunctionDeclaration | undefined;
  const visit = (node: ts.Node): void => {
    if (ts.isFunctionDeclaration(node) && node.name?.text === name) declaration = node;
    if (!declaration) ts.forEachChild(node, visit);
  };
  visit(parsed);
  assert.ok(declaration, `Missing ${name}`);
  return declaration.getText();
}

const code = ts.transpileModule([
  functionText("openLibraryConversation"),
  functionText("liveAgentBrowserId"),
  functionText("leavePackForListAction"),
  functionText("leavePackForList"),
  functionText("runPackOperation"),
  functionText("openConversationRecord"),
].join("\n"), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
}).outputText;

function createHarness() {
  const events: string[] = [];
  const context: any = {
    packBusy: false,
    packScreen: true,
    packNotice: "",
    packChatNotice: "",
    packView: "component",
    packComponentName: "old",
    packOperation: null as Promise<void> | null,
    packLibraryChatLoadGeneration: 0,
    packIntakeState: null as { intakeId: string } | null,
    packChatWorkspaceSnapshot: { workspaceId: "draft-a", revision: 1 } as
      { workspaceId: string; revision: number } | null,
    packChatBusy: false,
    packIntakeRequestActive: false,
    packChatRequestActive: false,
    packChatMainActiveRequestId: null as string | null,
    m1dReferenceBrowserState: { browserId: "browser-a" },
    m1dBrowserAgentState: { sharing: true, browserId: "browser-a" },
    packCreatorHost: null,
    document: {
      activeElement: { focus() { events.push("focus-trigger"); } },
    },
    requestAnimationFrame: (callback: () => void) => callback(),
    openPackWorkspace: async () => { context.packScreen = true; },
    openPackWorkspaceAction: async () => { context.packScreen = true; },
    liveBrowserIdForPackWorkspace: async () => null,
    liveBrowserIdForPackIntake: async () => null,
    disposePackCreator: {
      openList: async () => { events.push("leave"); return true; },
      openIntake: () => { events.push("open-intake"); },
      openWorkspace: (snapshot: { workspaceId: string }) => {
        events.push(`open-workspace:${snapshot.workspaceId}`);
      },
      showNotice: () => { events.push("notice"); },
    },
    window: {
      demoCreator: {
        openPackIntake: async (intakeId: string) => {
          events.push(`load-intake:${intakeId}`);
          return { intakeId };
        },
        loadPackWorkspace: async (workspaceId: string) => {
          events.push(`load-workspace:${workspaceId}`);
          return { workspaceId, revision: 2 };
        },
      },
    },
    updatePackWorkspace: async (snapshot: { workspaceId: string }) => {
      context.packChatWorkspaceSnapshot = snapshot;
      context.packIntakeState = null;
    },
    bindPackConversationWorkspace: () => {},
    render: () => {},
    renderChatPanel: () => {},
    rendererErrorText: (error: Error) => error.message,
    openLibraryChat: async () => {},
    isActiveProjectPath: () => true,
    openRecentProject: async () => {},
    selectProjectDestination: async () => {},
    project: null,
    chatState: null,
    openCanvas: () => {},
    selectProjectConversation: async () => {},
    selectProjectParentConversation: async () => {},
  };
  runInNewContext(`${code}\nObject.assign(globalThis, {
    openLibraryConversation, leavePackForListAction, leavePackForList,
    runPackOperation, openConversationRecord
  });`, context);
  return { context, events };
}

const draftA = {
  kind: "draft",
  workspaceId: "draft-a",
  revision: 1,
  name: "Pack A",
  brief: {},
  candidate: null,
} as const;
const draftB = { ...draftA, workspaceId: "draft-b", name: "Pack B" } as const;
const intakeB = {
  kind: "intake",
  workspaceId: "draft-b",
  intakeId: "intake-b",
  revision: 1,
  intakeKind: "components",
  name: "Pack B",
} as const;

test("Library switching closes the current Pack before loading another", async () => {
  const { context, events } = createHarness();

  await context.openLibraryConversation(draftB);

  assert.deepEqual(events, ["leave", "load-workspace:draft-b", "open-workspace:draft-b"]);
});

test("Library switching blocks only a shared browser used by an active Pack run", async () => {
  const failed = createHarness();
  failed.context.packChatWorkspaceSnapshot.creationTask = { status: "failed" };

  await failed.context.openLibraryConversation(draftB);

  assert.deepEqual(failed.events, [
    "leave",
    "load-workspace:draft-b",
    "open-workspace:draft-b",
  ]);

  const running = createHarness();
  running.context.packChatWorkspaceSnapshot.creationTask = { status: "running" };

  await running.context.openLibraryConversation(draftB);

  assert.deepEqual(running.events, ["notice"]);
  assert.equal(running.context.packNotice,
    "A Pack run is still using the browser. Stop the run or wait for it to finish.");
});

test("rapid Library selection performs one Pack load", async () => {
  const { context, events } = createHarness();
  let finishLeave!: () => void;
  context.disposePackCreator.openList = async () => {
    events.push("leave-start");
    await new Promise<void>((resolve) => { finishLeave = resolve; });
    events.push("leave-end");
    return true;
  };

  const first = context.openLibraryConversation(draftB);
  while (!finishLeave) await Promise.resolve();
  const second = context.openLibraryConversation(draftB);
  finishLeave();
  await Promise.all([first, second]);

  assert.equal(events.filter((event) => event.startsWith("load-workspace:")).length, 1);
});

test("rapid Library selection serializes opening Library first", async () => {
  const { context, events } = createHarness();
  context.packScreen = false;
  context.packChatWorkspaceSnapshot = null;
  let opened = 0;
  context.openPackWorkspaceAction = async () => {
    opened += 1;
    context.packScreen = true;
  };

  await Promise.all([
    context.openLibraryConversation(draftB),
    context.openLibraryConversation({ ...draftB, workspaceId: "draft-c" }),
  ]);

  assert.equal(opened, 1);
  assert.equal(events.filter((event) => event.startsWith("load-workspace:")).length, 1);
});

test("selecting the active Library entry is a no-op", async () => {
  const { context, events } = createHarness();

  await context.openLibraryConversation(draftA);

  assert.deepEqual(events, []);
});

for (const failure of ["cancel", "error"] as const) {
  test(`${failure} while leaving prevents the next Library load`, async () => {
    const { context, events } = createHarness();
    context.disposePackCreator.openList = async () => {
      events.push("leave");
      if (failure === "error") throw new Error("leave failed");
      return false;
    };

    await context.openLibraryConversation(draftB);

    assert.equal(events.some((event) => event.startsWith("load-")), false);
  });
}

test("draft and intake Library transitions leave the previous entry first", async () => {
  const draftHarness = createHarness();
  draftHarness.context.packIntakeState = { intakeId: "intake-a" };
  draftHarness.context.packChatWorkspaceSnapshot = null;

  await draftHarness.context.openLibraryConversation(draftB);
  assert.deepEqual(draftHarness.events, [
    "leave", "load-workspace:draft-b", "open-workspace:draft-b",
  ]);

  const intakeHarness = createHarness();
  await intakeHarness.context.openLibraryConversation(intakeB);
  assert.deepEqual(intakeHarness.events, [
    "leave", "load-intake:intake-b", "open-intake",
  ]);
});

test("conversation record load stops when leaving the current Pack fails", async () => {
  const { context, events } = createHarness();
  context.disposePackCreator.openList = async () => false;
  const record = {
    ownerType: "pack",
    canvas: { packWorkspaceId: "draft-b" },
  };

  await context.openConversationRecord(record);

  assert.deepEqual(events, ["focus-trigger"]);
  assert.equal(context.packChatWorkspaceSnapshot.workspaceId, "draft-a");
});

const enterCode = ts.transpileModule([
  functionText("openPackWorkspaceAction"),
  functionText("liveAgentBrowserId"),
].join("\n"), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
}).outputText;

function createEnterHarness(mainActiveRequestId: string | null) {
  const closes: boolean[] = [];
  const context: any = {
    packScreen: false,
    packChatBusy: false,
    packIntakeRequestActive: false,
    packChatRequestActive: false,
    packChatMainActiveRequestId: mainActiveRequestId,
    packChatWorkspaceSnapshot: null,
    packIntakeState: null,
    packLibraryChatLoadGeneration: 0,
    packLandingChatDraft: "",
    canvasPanelCollapsed: false,
    m1dBrowserOpening: Promise.resolve(),
    m1dReferenceBrowserState: { kind: "ready", browserId: "browser-a" } as
      { kind: string; browserId: string } | null,
    m1dBrowserAgentState: { sharing: true, browserId: "browser-a" },
    chatMessageInput: { value: "", selectionStart: 0, selectionEnd: 0 },
    chatMentions: [],
    structuredClone,
    isWorkspaceBusy: () => false,
    flushBeforeProjectSwitch: async () => true,
    closeM1dReferenceBrowser: async (explicit: boolean) => {
      closes.push(explicit);
      context.m1dReferenceBrowserState = null;
    },
    setPanelCollapsed: () => {},
    bindPackConversationWorkspace: () => {},
    setPackComposerDraft: () => {},
    render: () => {},
    window: { demoCreator: { getPackLibraryChat: () => new Promise(() => {}) } },
  };
  runInNewContext(`${enterCode}\nObject.assign(globalThis, { openPackWorkspaceAction });`, context);
  return { context, closes };
}

test("entering Packs keeps the shared browser of a Pack run that main started", async () => {
  const { context, closes } = createEnterHarness("request-auto");

  await context.openPackWorkspaceAction();

  assert.deepEqual(closes, []);
  assert.equal(context.m1dReferenceBrowserState?.browserId, "browser-a");
  assert.equal(context.packScreen, true);
});

test("entering Packs closes the shared browser when no Pack run is active", async () => {
  const { context, closes } = createEnterHarness(null);

  await context.openPackWorkspaceAction();

  assert.deepEqual(closes, [true]);
  assert.equal(context.packScreen, true);
});
