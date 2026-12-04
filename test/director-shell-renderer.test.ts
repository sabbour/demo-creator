import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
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
  directorNextQuickStartIndex,
  directorQuickStartCategoriesComplete,
  directorQuickStartDraftDecision,
  directorQuickStartUiExamples,
  directorRecentOwners,
} from "../src/renderer/director-home.js";
import {
  DirectorDraftStore,
  buildDirectorTargetOptions,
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
  directorUsesCreationRoute,
  directorTimelineActivityView,
  directorTimelineMessageUpdates,
  directorWorkerChildContext,
  directorWorkerAttemptContext,
} from "../src/renderer/director-composer.js";
import type { DirectorProjection, DirectorTimelineEntry } from "../src/shared/director.js";
import type {
  DirectorCreationProposal,
  DirectorCreationState,
} from "../src/shared/director-creation.js";

test("Director navigation keeps the agreed order and has no Home destination", () => {
  assert.deepEqual(
    directorNavigation.map((item) => item.label),
    ["Chief Director", "Decision inbox", "Task board", "Active work", "Hierarchy"],
  );
  assert.equal(directorNavigation.some((item) => (item.label as string) === "Home"), false);
});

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
  assert.deepEqual(directorVisibleTimelineEntries([{
    ...entry,
    startKey: "different-attempt:1:icon-import",
  }], creation).length, 1);
});

test("Director Home capabilities preserve recent ordering and protected drafts", () => {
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
  assert.deepEqual(directorQuickStartDraftDecision(""), { insert: true });
  assert.deepEqual(directorQuickStartDraftDecision("Existing draft"), {
    insert: false,
    message: "The setup draft already contains text. It was kept unchanged.",
  });

  test("Director renderer shows connection, loading, and retry states", () => {
    const source = readFileSync("src/renderer/index.ts", "utf8");
    const parsed = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
    let declaration: ts.FunctionDeclaration | undefined;
    const visit = (node: ts.Node): void => {
      if (ts.isFunctionDeclaration(node) &&
          node.name?.text === "renderDirectorQuickStartExamples") {
        declaration = node;
        return;
      }
      node.forEachChild(visit);
    };
    parsed.forEachChild(visit);
    assert.ok(declaration);
    const code = ts.transpileModule(declaration.getText(), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
    }).outputText;
    class Element {
      className = "";
      textContent = "";
      children: Element[] = [];
      attributes = new Map<string, string>();
      constructor(readonly tagName: string) {}
      append(...items: Element[]) { this.children.push(...items); }
      setAttribute(name: string, value: string) { this.attributes.set(name, value); }
      findText(text: string): Element | undefined {
        return [this, ...this.children.flatMap((child) => [child, ...child.children])]
          .find((item) => item.textContent === text);
      }
    }
    let generated = 0;
    const context = {
      copilotReady: false,
      selectedModelId: "",
      directorQuickStartState: "idle",
      directorQuickStartError: "",
      directorQuickStarts: [],
      openSettings: () => {},
      selectSettingsSection: () => {},
      ensureDirectorQuickStarts: () => {},
      generateDirectorQuickStarts: async () => { generated += 1; },
      cancelDirectorQuickStartGeneration: async () => {
        context.directorQuickStartState = "cancelled";
      },
      queueMicrotask: () => {},
      document: { createElement: (tag: string) => new Element(tag) },
      textElement: (tag: string, text: string, className = "") => {
        const element = new Element(tag);
        element.textContent = text;
        element.className = className;
        return element;
      },
      button: (label: string, action: () => void) => {
        const element = new Element("button") as Element & { click(): void };
        element.textContent = label;
        element.click = action;
        return element;
      },
      renderDirectorQuickStartPreview: () => new Element("section"),
    };
    const render = runInNewContext(
      `${code}\nrenderDirectorQuickStartExamples`,
      context,
    ) as () => HTMLElement;
    const disconnected = render() as unknown as Element;
    assert.ok(disconnected.findText("Connect Copilot and choose a model to generate examples."));
    assert.ok(disconnected.findText("Open Copilot settings"));

    context.copilotReady = true;
    context.selectedModelId = "model-live";
    context.directorQuickStartState = "loading";
    const loading = render() as unknown as Element;
    assert.ok(loading.findText("Generating quick-start examples…"));
    const cancel = loading.findText("Cancel") as Element & { click(): void };
    assert.ok(cancel);
    cancel.click();
    assert.equal(context.directorQuickStartState, "cancelled");

    generated = 0;
    context.directorQuickStartState = "error";
    context.directorQuickStartError = "Generation failed.";
    const error = render() as unknown as Element;
    assert.ok(error.findText("Generation failed."));
    const retry = error.findText("Retry") as Element & { click(): void };
    assert.ok(retry);
    retry.click();
    assert.equal(context.directorQuickStartState, "idle");
    assert.equal(generated, 1);
  });
  assert.equal(directorNextQuickStartIndex(2, 3), 0);
  const examples = [
    { category: "icons" as const, prompt: "Create a reusable office icon collection." },
    { category: "website" as const, prompt: "Create portal controls from a web application." },
    { category: "project" as const, prompt: "Create a deployment health demonstration." },
  ];
  assert.equal(directorQuickStartCategoriesComplete(examples), true);
  assert.deepEqual(directorQuickStartUiExamples(examples).map((example) => example.category), [
    "icons",
    "website",
    "project",
  ]);
  assert.equal(directorQuickStartCategoriesComplete(examples.slice(0, 2)), false);
});

test("Director overview exposes accessible quick-start rotation controls", () => {
  const source = readFileSync("src/renderer/index.ts", "utf8");
  assert.match(source, /directorSection\("Quick starts",/);
  assert.match(source, /Use \$\{example\.label\} quick-start example/);
  assert.match(source, /button\("Next example"/);
  assert.match(source, /prefers-reduced-motion: reduce/);
  assert.match(source, /aria-live", "polite"/);
  assert.match(source, /directorQuickStartDraftDecision\(welcomeChatState\.draft\)/);
  assert.match(source, /generateDirectorQuickStarts\(\{/);
  assert.match(source, /cancelDirectorQuickStarts\(\{ requestId \}\)/);
  assert.match(source, /Generating quick-start examples…/);
  assert.match(source, /Quick-start generation did not return every category/);
  assert.match(source, /button\("Retry"/);
  assert.match(source, /button\("Cancel"/);
  assert.doesNotMatch(source, /directorQuickStartFallbackExamples/);
  assert.match(source, /advanceDirectorQuickStart\(previewText, status, true\)/);
  assert.doesNotMatch(source, /Build a Pack from Fluent UI System Icons/);
});

test("Director renderer discards late quick-start results and cancels its exact request", async () => {
  const source = readFileSync("src/renderer/index.ts", "utf8");
  const parsed = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const names = new Set([
    "stopDirectorQuickStartTimer",
    "stopDirectorQuickStartPreview",
    "leaveDirectorQuickStartPreview",
    "generateDirectorQuickStarts",
  ]);
  const declarations = parsed.statements.filter((statement) =>
    ts.isFunctionDeclaration(statement) && names.has(statement.name?.text ?? ""));
  assert.equal(declarations.length, names.size);
  const code = ts.transpileModule(
    declarations.map((item) => item.getText()).join("\n"),
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } },
  ).outputText;
  let finish!: (value: {
    requestId: string;
    examples: Array<{ category: "icons" | "website" | "project"; prompt: string }>;
  }) => void;
  const generation = new Promise<{
    requestId: string;
    examples: Array<{ category: "icons" | "website" | "project"; prompt: string }>;
  }>((resolve) => { finish = resolve; });
  const requestIds: string[] = [];
  const cancellations: string[] = [];
  let returnMissingCategory = false;
  const context = {
    directorQuickStartTimer: null,
    directorQuickStartLifecycle: 0,
    directorQuickStartHovered: false,
    directorQuickStartFocused: false,
    directorQuickStartGeneration: 0,
    directorQuickStartRequestId: "",
    directorQuickStartState: "idle",
    directorQuickStartError: "",
    directorQuickStarts: [],
    directorQuickStartIndex: 4,
    directorQuickStartCharacterCount: 0,
    directorQuickStartModelId: "",
    copilotReady: true,
    selectedModelId: "model-selected",
    welcomeSetupOpen: false,
    directorDestination: "chief-director",
    newId: () => "00000000-0000-4000-8000-000000000201",
    setTimeout,
    clearTimeout,
    isHomeDestination: () => true,
    renderContent: () => {},
    rendererErrorText: (error: unknown, fallback: string) =>
      error && typeof error === "object" && "message" in error
        ? String(error.message)
        : fallback,
    directorQuickStartCategoriesComplete,
    directorQuickStartUiExamples,
    window: {
      demoCreator: {
        generateDirectorQuickStarts: async (request: { requestId: string }) => {
          requestIds.push(request.requestId);
          if (returnMissingCategory) {
            return {
              requestId: request.requestId,
              examples: [
                { category: "icons" as const, prompt: "Create a reusable office icon collection." },
                { category: "website" as const, prompt: "Create reusable portal controls and tables." },
              ],
            };
          }
          return generation;
        },
        cancelDirectorQuickStarts: async (request: { requestId: string }) => {
          cancellations.push(request.requestId);
        },
      },
    },
  };
  const api = runInNewContext(
    `${code}\n({ generate: generateDirectorQuickStarts, leave: leaveDirectorQuickStartPreview })`,
    context,
  ) as {
    generate(): Promise<void>;
    leave(): Promise<void>;
  };
  const running = api.generate();
  assert.equal(context.directorQuickStartState, "loading");
  await api.leave();
  finish({
    requestId: requestIds[0]!,
    examples: [
      { category: "icons", prompt: "Create a reusable office icon collection." },
      { category: "website", prompt: "Create reusable portal controls and tables." },
      { category: "project", prompt: "Create a deployment health presentation." },
    ],
  });
  await running;
  assert.deepEqual(cancellations, requestIds);
  assert.equal(context.directorQuickStartState, "idle");
  assert.equal(context.directorQuickStarts.length, 0);

  returnMissingCategory = true;
  await api.generate();
  assert.equal(context.directorQuickStartState, "error");
  assert.match(context.directorQuickStartError,
    /did not return every category/u);
  assert.equal(context.directorQuickStarts.length, 0);
});

test("Director renderer recovers when the overview hides during generation", async () => {
  const source = readFileSync("src/renderer/index.ts", "utf8");
  const parsed = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const names = new Set([
    "stopDirectorQuickStartTimer",
    "stopDirectorQuickStartPreview",
    "leaveDirectorQuickStartPreview",
    "generateDirectorQuickStarts",
  ]);
  const declarations = parsed.statements.filter((statement) =>
    ts.isFunctionDeclaration(statement) && names.has(statement.name?.text ?? ""));
  const code = ts.transpileModule(
    declarations.map((item) => item.getText()).join("\n"),
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } },
  ).outputText;
  let resolve!: (value: {
    requestId: string;
    examples: Array<{ category: "icons" | "website" | "project"; prompt: string }>;
  }) => void;
  const pending = new Promise<{
    requestId: string;
    examples: Array<{ category: "icons" | "website" | "project"; prompt: string }>;
  }>((done) => { resolve = done; });
  const requestId = "00000000-0000-4000-8000-000000000203";
  const context = {
    directorQuickStartTimer: null,
    directorQuickStartLifecycle: 0,
    directorQuickStartHovered: false,
    directorQuickStartFocused: false,
    directorQuickStartGeneration: 0,
    directorQuickStartRequestId: "",
    directorQuickStartState: "idle",
    directorQuickStartError: "",
    directorQuickStarts: [],
    directorQuickStartIndex: 0,
    directorQuickStartCharacterCount: 0,
    directorQuickStartModelId: "",
    copilotReady: true,
    selectedModelId: "model-selected",
    welcomeSetupOpen: false,
    directorDestination: "chief-director",
    newId: () => requestId,
    setTimeout,
    clearTimeout,
    isHomeDestination: () => true,
    renderContent: () => {},
    setNotice: () => {},
    rendererErrorText: (error: unknown, fallback: string) =>
      error && typeof error === "object" && "message" in error
        ? String(error.message) : fallback,
    directorQuickStartCategoriesComplete,
    directorQuickStartUiExamples,
    window: { demoCreator: {
      generateDirectorQuickStarts: async () => pending,
      cancelDirectorQuickStarts: async () => {},
    } },
  };
  const generate = runInNewContext(`${code}\ngenerateDirectorQuickStarts`, context) as
    () => Promise<void>;
  const running = generate();
  context.welcomeSetupOpen = true;
  resolve({
    requestId,
    examples: [
      { category: "icons", prompt: "Create a reusable office icon collection." },
      { category: "website", prompt: "Create reusable portal controls and tables." },
      { category: "project", prompt: "Create a deployment health presentation." },
    ],
  });
  await running;
  assert.equal(context.directorQuickStartState, "idle");
  assert.equal(context.directorQuickStartRequestId, "");
});

test("Director renderer cancels quick starts after disconnection or model change", async () => {
  const source = readFileSync("src/renderer/index.ts", "utf8");
  const parsed = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const names = new Set([
    "stopDirectorQuickStartTimer",
    "stopDirectorQuickStartPreview",
    "leaveDirectorQuickStartPreview",
    "ensureDirectorQuickStarts",
  ]);
  const declarations = parsed.statements.filter((statement) =>
    ts.isFunctionDeclaration(statement) && names.has(statement.name?.text ?? ""));
  const code = ts.transpileModule(
    declarations.map((item) => item.getText()).join("\n"),
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } },
  ).outputText;
  const cancelled: string[] = [];
  const notices: string[] = [];
  const context = {
    directorQuickStartTimer: null,
    directorQuickStartLifecycle: 0,
    directorQuickStartHovered: false,
    directorQuickStartFocused: false,
    directorQuickStartGeneration: 2,
    directorQuickStartRequestId: "00000000-0000-4000-8000-000000000204",
    directorQuickStartState: "loading",
    directorQuickStartModelId: "model-old",
    copilotReady: false,
    selectedModelId: "model-old",
    welcomeSetupOpen: false,
    directorDestination: "chief-director",
    clearTimeout,
    isHomeDestination: () => true,
    setNotice: (message: string) => { notices.push(message); },
    rendererErrorText: (error: unknown, fallback: string) =>
      error && typeof error === "object" && "message" in error
        ? String(error.message) : fallback,
    generateDirectorQuickStarts: () => Promise.resolve(),
    window: { demoCreator: {
      cancelDirectorQuickStarts: async (request: { requestId: string }) => {
        cancelled.push(request.requestId);
        if (cancelled.length === 2) throw new Error("Cancellation failed.");
      },
    } },
  };
  const ensure = runInNewContext(`${code}\nensureDirectorQuickStarts`, context) as () => void;
  const disconnectedRequest = context.directorQuickStartRequestId;
  ensure();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(cancelled, [disconnectedRequest]);
  assert.equal(context.directorQuickStartState, "idle");
  assert.equal(context.directorQuickStartGeneration, 3);

  context.copilotReady = true;
  context.selectedModelId = "model-new";
  context.directorQuickStartRequestId = "00000000-0000-4000-8000-000000000205";
  context.directorQuickStartState = "loading";
  context.directorQuickStartModelId = "model-old";
  ensure();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(cancelled.length, 2);
  assert.deepEqual(notices, ["Cancellation failed."]);
});

test("Opening Welcome setup cancels quick-start generation", () => {
  const source = readFileSync("src/renderer/index.ts", "utf8");
  assert.match(source, /async function openWelcomeSetup[\s\S]*?await leaveDirectorQuickStartPreview\(\)/);
});

test("Director prompt animation is bounded and stops while the window is inactive", () => {
  const source = readFileSync("src/renderer/index.ts", "utf8");
  const parsed = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const names = new Set([
    "stopDirectorQuickStartTimer",
    "scheduleDirectorQuickStartStep",
    "resumeDirectorQuickStartAnimation",
  ]);
  const declarations = parsed.statements.filter((statement) =>
    ts.isFunctionDeclaration(statement) && names.has(statement.name?.text ?? ""));
  assert.equal(declarations.length, names.size);
  const code = ts.transpileModule(
    declarations.map((item) => item.getText()).join("\n"),
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } },
  ).outputText;
  const timers: Array<{ callback: () => void; delay: number }> = [];
  const label = { textContent: "" };
  const preview = {
    setAttribute: () => {},
  };
  const button = {
    setAttribute: () => {},
    closest: (selector: string) => selector === ".director-prompt-preview" ? preview : null,
    querySelectorAll: () => [label],
  };
  const visual = {
    isConnected: true,
    textContent: "",
    closest: () => button,
  };
  const examples = [
    { label: "Icon Pack", prompt: "A" },
    { label: "Website Pack", prompt: "B" },
    { label: "Project", prompt: "C" },
  ];
  let hidden = false;
  let focused = true;
  let reducedMotion = false;
  const context = {
    directorQuickStartTimer: null as unknown,
    directorQuickStartLifecycle: 1,
    directorQuickStartState: "ready",
    directorQuickStartAnimationComplete: false,
    directorQuickStartAnimatedExamples: new Set<number>(),
    directorQuickStartPaused: false,
    directorQuickStartHovered: false,
    directorQuickStartFocused: false,
    directorQuickStartIndex: 0,
    directorQuickStartCharacterCount: 0,
    directorQuickStarts: examples,
    isHomeDestination: () => true,
    welcomeSetupOpen: false,
    directorDestination: "chief-director",
    document: {
      get hidden() { return hidden; },
      hasFocus: () => focused,
      querySelector: () => visual,
    },
    window: {
      matchMedia: () => ({ matches: reducedMotion }),
    },
    setTimeout: (callback: () => void, delay: number) => {
      timers.push({ callback, delay });
      return timers.length;
    },
    clearTimeout: (id: unknown) => {
      if (typeof id === "number") timers[id - 1] = { callback: () => {}, delay: 0 };
    },
    directorNextQuickStartIndex,
  };
  const api = runInNewContext(
    `${code}\n({ schedule: scheduleDirectorQuickStartStep, resume: resumeDirectorQuickStartAnimation })`,
    context,
  ) as {
    schedule(visual: unknown, status: unknown, delay: number): void;
    resume(): void;
  };
  const status = {};

  hidden = true;
  api.schedule(visual, status, 120);
  assert.equal(timers.length, 0);
  hidden = false;
  focused = false;
  api.schedule(visual, status, 120);
  assert.equal(timers.length, 0);
  focused = true;
  context.directorQuickStartState = "error";
  api.schedule(visual, status, 120);
  assert.equal(timers.length, 0);
  context.directorQuickStartState = "ready";
  reducedMotion = true;
  api.schedule(visual, status, 120);
  assert.equal(timers.length, 0);

  reducedMotion = false;
  api.resume();
  let ticks = 0;
  while (timers.length && ticks++ < 1000) {
    const timer = timers.shift()!;
    timer.callback();
  }
  assert.ok(ticks < 1000);
  assert.equal(context.directorQuickStartAnimationComplete, true);
  assert.equal(context.directorQuickStartAnimatedExamples.size, examples.length);
  assert.equal(context.directorQuickStartIndex, examples.length - 1);
  assert.equal(visual.textContent, "C");
  assert.equal(timers.length, 0);
  assert.match(source, /visibilitychange", resumeDirectorQuickStartAnimation/);
  assert.match(source, /\"blur\", stopDirectorQuickStartTimer/);
  assert.match(source, /\"focus\", resumeDirectorQuickStartAnimation/);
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
    refreshLibraryConversationItems: async () => {
      refreshCalls += 1;
    },
    setNotice: (notice: string) => { notices.push(notice); },
    isHomeDestination: () => false,
    directorDestination: null,
    packLibraryChatLoadGeneration: 0,
    directorHistory: [],
    runPackOperation: async (operation: () => Promise<boolean>) => operation(),
    packScreen: true,
    leavePackForListAction: async () => true,
    packIntakeState: null,
    packChatWorkspaceSnapshot: null,
    liveBrowserIdForPackWorkspace: async () => null,
    liveBrowserIdForPackIntake: async () => null,
    disposePackCreator: {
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
  assert.equal(refreshCalls, 3);
  assert.deepEqual(notices, []);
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

test("Director A2UI actions render once and use safe Markdown text", () => {
    const source = readFileSync("src/renderer/index.ts", "utf8");
    assert.match(source, /const buttonLabelIds = new Set/);
    assert.match(source, /if \(buttonLabelIds\.has\(childId\)\) continue;/);
    assert.match(source, /component\.component === "Text"[\s\S]*renderChatMarkdown\(\s*component\.text/);
    assert.match(source, /children: directorCreation\.pending\s*\?\s*\["stop"\]\s*:\s*\["send", "cancel"\]/);
    assert.match(source, /classList\.toggle\("a2ui-button-busy", busy\)/);
});

test("Director composer groups progress and action buttons at the right edge", () => {
    const source = readFileSync("src/renderer/index.ts", "utf8");
    const css = readFileSync("src/renderer/styles.css", "utf8");
    assert.match(source, /classList\.add\("director-composer-progress"\)[\s\S]*trailingControls\.append\(progress\)[\s\S]*trailingControls\.append\(chatMicrophone\)[\s\S]*trailingControls\.append\(send\)[\s\S]*controls\.append\(trailingControls\)/);
    assert.match(css, /\.chat-composer-trailing-controls \{[^}]*margin-left: auto;/s);
    assert.match(css, /\.chat-composer-trailing-controls \{[^}]*gap: var\(--size40\);/s);
});

test("Director creation clears accepted text and restores failed sends", () => {
    const source = readFileSync("src/renderer/index.ts", "utf8");
    assert.match(source, /directorDrafts\.clearSubmitted\(activeDraftKey, text\)/);
    assert.match(source, /directorDrafts\.clearSubmitted\(recipientKey, text\)/);
    assert.match(source, /catch \(error\) \{[\s\S]*directorDrafts\.set\(activeDraftKey, text\)/);
    assert.match(source, /catch \(error\) \{[\s\S]*directorDrafts\.set\(recipientKey, text\)/);
});

test("Director creation details and hierarchy use the prototype layouts", () => {
    const source = readFileSync("src/renderer/index.ts", "utf8");
    const css = readFileSync("src/renderer/styles.css", "utf8");
    assert.match(source, /director-creation-more/);
    assert.match(source, /className = "wide session-hierarchy"/);
    assert.match(source, /directorOwnerMatches\(owner, \{ id: work\.ownerId, kind: owner\.kind \}\)/);
    assert.match(source, /No projects yet\./);
    assert.match(css, /\.session-tree,/);
    assert.match(css, /\.session-row-copy \{[^}]*gap: var\(--size80\);/s);
    assert.match(css, /\.session-disclosure\.fui-Button svg \{[^}]*width: var\(--size120\);/s);
    assert.match(css, /\.session-branches > li::before/);
});

test("Director creation terminology no longer uses Welcome in the renderer UI", () => {
    const source = readFileSync("src/renderer/index.ts", "utf8");
    assert.doesNotMatch(source, /Welcome Chat|Welcome chat|"Welcome"|Setup chat|Packs chat/);
    assert.match(source, /"Project chat"/);
    assert.match(source, /"Pack chat"/);
    assert.match(source, /"Project agent"/);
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
  assert.match(source, /beforeCloseWorkspace[\s\S]*appExit \|\| !liveAgentBrowserId\(\)[\s\S]*closeM1dReferenceBrowser\(appExit\)/);
  assert.match(source, /openSidebarPack[\s\S]*liveBrowserIdForPackWorkspace[\s\S]*openPackWorkspaceAction\(preserveLiveBrowserId\)/);
  assert.match(source, /openConversationRecord[\s\S]*liveBrowserIdForPackWorkspace[\s\S]*openPackWorkspaceAction\(preserveLiveBrowserId/);
});

test("Director overview uses compact prototype controls and failure-aware cards", () => {
    const source = readFileSync("src/renderer/index.ts", "utf8");
    const css = readFileSync("src/renderer/styles.css", "utf8");
    assert.match(source, /button\("Use prompt"/);
    assert.doesNotMatch(source, /button\(directorQuickStartPaused \? "Resume"/);
    assert.match(source, /activity\?\.status === "error" \? "Failed"/);
    assert.match(source, /You’re caught up\. New decisions appear here/);
    assert.match(css, /\.director-glance > \.director-section:nth-of-type\(2\) \{[^}]*padding-bottom: 0;/);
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
  const settingsIndex = source.indexOf("controls.append(composerSettings.host, copilotUsageControl)");
  const attachmentsIndex = source.indexOf("controls.append(attachmentMenu)", settingsIndex);
  const usageIndex = source.indexOf("trailingControls.append(chatMicrophone)", attachmentsIndex);
  assert.ok(settingsIndex >= 0 && attachmentsIndex > settingsIndex && usageIndex > attachmentsIndex);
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

test("Director presents stream activity with the Pack Chat treatment", () => {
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
  assert.match(source, /const activity = directorTimelineActivityView\(entry\)[\s\S]*fluentPackChatActivity\(activity\)/);
  assert.match(source, /for \(const update of directorTimelineMessageUpdates\(entry\)\)/);
});

test("Director composer spinner follows quick-start terminal states", () => {
  const source = readFileSync("src/renderer/index.ts", "utf8");
  const settings = readFileSync("src/renderer/composer-settings.ts", "utf8");
  assert.match(source, /busy: directorQuickStartState === "loading"/);
  assert.match(source, /directorQuickStartState = "ready"/);
  assert.match(source, /directorQuickStartState = "error"/);
  assert.match(source, /directorQuickStartState = "cancelled"/);
  assert.match(settings, /state\.busy\s+\?\s+h\(Spinner/);
  assert.match(settings, /aria-busy.*state\.busy/);
  assert.match(source, /if \(terminalChanged\) \{\s+directorSendPending = false;/);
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
  assert.match(source, /<div class="chat-composer-trailing-controls">[\s\S]*id="chat-microphone"[\s\S]*id="chat-send"/);
  assert.match(source, /trailingControls\.append\(chatMicrophone\)[\s\S]*trailingControls\.append\(send\)/);
  assert.match(css, /#chat-microphone\[data-voice-action\] \{[^}]*border-radius: var\(--borderRadiusCircular\)/s);
  assert.match(source, /chatComposerTrailingControls\.append\(chatMicrophone, chatSendButton\)/);
  assert.match(css, /\.chat-composer-trailing-controls > \.fluent-react-root > \.fui-FluentProvider,[\s\S]*width: var\(--size320\);[\s\S]*height: var\(--size320\);/);
  assert.match(source, /const followDirectorThread = !previousDirectorThread \|\|\s*isScrollHostAtBottom\(previousDirectorThread\)/);
  assert.match(source, /requestAnimationFrame\(\(\) => followScrollHostBottom\(directorThread, followDirectorThread\)\)/);
  assert.match(source, /className: "button button-primary icon-button director-send"/);
});
