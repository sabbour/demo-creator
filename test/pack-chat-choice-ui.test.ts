import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";
import * as ts from "typescript";
import { rendererErrorText } from "../src/renderer/renderer-error-text.js";

class ChoiceElement {
  static active: ChoiceElement | null = null;
  children: ChoiceElement[] = [];
  className = "";
  dataset: Record<string, string> = {};
  textContent = "";
  id = "";
  tabIndex = 0;
  disabled = false;
  attributes = new Map<string, string>();
  action: (() => unknown) | null = null;

  constructor(readonly tagName = "div", text = "") {
    this.textContent = text;
  }

  append(...children: ChoiceElement[]): void {
    this.children.push(...children);
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  focus(): void {
    ChoiceElement.active = this;
  }

  querySelector<T>(): T | null {
    return null;
  }
}

type ChoiceCard = {
  choiceId: string;
  requestId: string;
  question: string;
  details: string[];
  outboundDisclosure: string;
  contentHash?: string;
  options: Array<{
    optionId: string;
    label: string;
    effect: "answer" | "approve-change" | "retry-discovery" | "skip";
  }>;
  changeSetId?: string;
  selectedOptionId?: string;
  staleReason?: string;
  status: "pending" | "resolving" | "resolved" | "stale" | "superseded";
};

async function rendererFunctions(names: string[]): Promise<{
  file: ts.SourceFile;
  code: string;
}> {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const declarations = file.statements.filter((statement) =>
    ts.isFunctionDeclaration(statement) && statement.name && names.includes(statement.name.text));
  assert.equal(declarations.length, names.length);
  return {
    file,
    code: declarations.map((statement) => statement.getText(file)).join("\n"),
  };
}

function pendingChoice(): ChoiceCard {
  return {
    choiceId: "choice-1",
    requestId: "request-1",
    question: "Download the 8 found icons?",
    details: ["Source: Public icon page", "8 found of 10 total", "2 pages unresolved"],
    outboundDisclosure: "The selected option and current Pack scope go to Pack Chat.",
    contentHash: "a".repeat(64),
    options: [
      { optionId: "download", label: "Download 8 found icons", effect: "approve-change" },
      { optionId: "skip", label: "Skip download", effect: "skip" },
    ],
    changeSetId: "change-1",
    status: "pending",
  };
}

function choiceContext() {
  const buttons: ChoiceElement[] = [];
  const textElement = (tag: string, text: string, className = "") => {
    const element = new ChoiceElement(tag, text);
    element.className = className;
    return element;
  };
  return {
    buttons,
    context: {
      document: {
        createElement: (tag: string) => new ChoiceElement(tag),
        activeElement: null,
      },
      textElement,
      button: (
        label: string,
        action: () => unknown,
        options: { className?: string; disabled?: boolean },
      ) => {
        const element = textElement("button", label, options.className ?? "");
        element.disabled = Boolean(options.disabled);
        element.action = action;
        buttons.push(element);
        return element;
      },
      packChoiceResolutionInFlight: false,
      failedPackChoiceIds: new Set<string>(),
      packChatBusy: false,
      packIntakeRequestActive: false,
      packChatRequestActive: false,
      packChatWorkspaceSnapshot: null,
      packChatState: null,
      packIntakeState: null,
    },
  };
}

test("pending, resolved, and stale choices show clear inline states", async () => {
  const { code } = await rendererFunctions(["renderPackChoiceCard"]);
  const { context, buttons } = choiceContext();
  runInNewContext(
    `${ts.transpileModule(code, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
    }).outputText}; globalThis.renderChoice = renderPackChoiceCard;`,
    context,
  );
  const render = (context as typeof context & {
    renderChoice(choice: ChoiceCard): ChoiceElement;
  }).renderChoice;

  const pending = render(pendingChoice());
  assert.equal(pending.attributes.get("role"), "group");
  assert.equal(pending.attributes.get("aria-labelledby"), "pack-choice-choice-1");
  assert.match(pending.children.map((child) => child.textContent).join(" "), /Download the 8 found icons/);
  assert.equal(pending.children.some((child) => child.className === "pack-chat-choice-details"), true);
  assert.equal(buttons[0]?.disabled, false);
  assert.equal(buttons[1]?.disabled, false);

  const resolvedChoice = {
    ...pendingChoice(),
    status: "resolved" as const,
    selectedOptionId: "download",
  };
  const resolved = render(resolvedChoice);
  assert.match(resolved.children.map((child) => child.textContent).join(" "),
    /Selected: Download 8 found icons/);
  assert.equal(buttons.at(-2)?.disabled, true);
  assert.equal(buttons.at(-1)?.disabled, true);

  const stale = render({ ...pendingChoice(), status: "stale", staleReason: "The scope changed." });
  assert.match(stale.children.map((child) => child.textContent).join(" "), /The scope changed/);
  assert.equal(buttons.at(-3)?.disabled, true);
  assert.equal(buttons.at(-2)?.disabled, true);
  assert.equal(buttons.at(-1)?.textContent, "Retry in Chat");
  assert.equal(buttons.at(-1)?.disabled, false);

  const buttonCount = buttons.length;
  const superseded = render({ ...pendingChoice(), status: "superseded" });
  assert.match(superseded.children.map((child) => child.textContent).join(" "),
    /Answered in chat/u);
  assert.equal(buttons.length, buttonCount);
});

test("choice clicks send the selected intake or workspace owner to resolvePackChoice", async () => {
  const { code } = await rendererFunctions([
    "packChoiceOwner",
    "resolvePackChoice",
  ]);
  const calls: unknown[] = [];
  const { context, buttons } = choiceContext();
  const binding = {
    workspaceId: "workspace-1",
    expectedWorkspaceRevision: 4,
    requestId: null,
    candidateId: null,
    expectedCandidateRevision: null,
    candidateHash: null,
    browserEpoch: null,
  };
  Object.assign(context, {
    packIntakeState: { intakeId: "intake-1", revision: 3 },
    packChatWorkspaceSnapshot: null,
    packChatWorkspaceBinding: () => binding,
    packIntakeRequestId: null,
    packChatRequestId: null,
    packChatRequestBinding: null,
    packChoiceFocusId: null,
    packChatNotice: "",
    startPackChatActivityTracking: () => {},
    renderChatPanel: () => {},
    applyPackChoiceResult: () => {},
    focusResolvedPackChoice: () => {},
    focusPackRightsReview: () => {},
    window: {
      demoCreator: {
        resolvePackChoice: async (request: unknown) => {
          calls.push(request);
          return {
            kind: "pack-intake",
            state: { intakeId: "intake-1", revision: 3 },
            activeRequestId: null,
          };
        },
      },
    },
  });
  runInNewContext(
    `${ts.transpileModule(code, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
    }).outputText}; globalThis.resolveChoice = resolvePackChoice;`,
    context,
  );
  const resolve = (context as typeof context & {
    resolveChoice(choice: ChoiceCard, optionId: string): Promise<void>;
  }).resolveChoice;

  await resolve(pendingChoice(), "download");
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0])), {
    choiceId: "choice-1",
    optionId: "download",
    contentHash: "a".repeat(64),
    owner: { kind: "pack-intake", intakeId: "intake-1", revision: 3 },
  });

  Object.assign(context, {
    packIntakeState: null,
    packChatWorkspaceSnapshot: { workspaceId: "workspace-1", revision: 4 },
    packChoiceResolutionInFlight: false,
  });
  await resolve(pendingChoice(), "skip");
  assert.deepEqual(JSON.parse(JSON.stringify(calls[1])), {
    choiceId: "choice-1",
    optionId: "skip",
    contentHash: "a".repeat(64),
    owner: { kind: "pack-workspace", binding },
  });
  assert.equal(buttons.length, 0);
});

test("a late Pack choice result or rejection leaves the newly opened Pack unchanged", async () => {
  const { code } = await rendererFunctions(["packChoiceOwner", "resolvePackChoice"]);
  const script = `${ts.transpileModule(code, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText}; globalThis.resolveChoice = resolvePackChoice;`;

  for (const outcome of ["result", "rejection"] as const) {
    let respond!: (result: unknown) => void;
    let reject!: (error: Error) => void;
    const response = new Promise((resolve, rejectResponse) => {
      respond = resolve;
      reject = rejectResponse;
    });
    const packA = { workspaceId: "workspace-a", revision: 4 };
    const packB = { workspaceId: "workspace-b", revision: 5 };
    const binding = { workspaceId: packB.workspaceId, expectedWorkspaceRevision: packB.revision };
    const chat = { workspaceId: packB.workspaceId, draft: "Draft for Pack B.", changeSets: [] };
    let applied = 0;
    let refreshed = 0;
    const context = {
      ...choiceContext().context,
      packChatWorkspaceSnapshot: packA,
      packChatWorkspaceBinding: (snapshot: typeof packA) => ({
        workspaceId: snapshot.workspaceId, expectedWorkspaceRevision: snapshot.revision,
      }),
      packChatRequestId: null,
      packChatRequestBinding: null,
      packChatState: null,
      packChatNotice: "",
      startPackChatActivityTracking: () => {},
      renderChatPanel: () => {},
      applyPackChoiceResult: () => { applied++; },
      focusResolvedPackChoice: () => {},
      refreshPackChoiceStateAfterError: async () => { refreshed++; },
      rendererErrorText,
      chatMessageInput: { value: "Draft for Pack A." },
      window: { demoCreator: { resolvePackChoice: () => response } },
    };
    runInNewContext(script, context);
    const resolve = (context as typeof context & {
      resolveChoice(choice: ChoiceCard, optionId: string): Promise<void>;
    }).resolveChoice;

    const choice = pendingChoice();
    const resolving = resolve(choice, "download");
    assert.equal(context.packChatRequestId, choice.requestId);
    Object.assign(context, {
      packChatWorkspaceSnapshot: packB,
      packChatState: chat,
      packChatNotice: "Notice for Pack B.",
      packChatRequestActive: true,
      packChatRequestId: "request-b",
      packChatRequestBinding: binding,
    });
    context.chatMessageInput.value = chat.draft;

    if (outcome === "result") {
      respond({ kind: "pack-workspace", snapshot: packA, chat: {
        workspaceId: packA.workspaceId, draft: "Late draft for Pack A.",
      }, activeRequestId: choice.requestId });
    } else {
      reject(new Error("Pack A request stopped."));
    }
    await resolving;

    assert.equal(applied, 0, outcome);
    assert.equal(refreshed, 0, outcome);
    assert.equal(context.packChatWorkspaceSnapshot, packB, outcome);
    assert.equal(context.packChatState, chat, outcome);
    assert.equal(context.chatMessageInput.value, chat.draft, outcome);
    assert.equal(context.packChatNotice, "Notice for Pack B.", outcome);
    assert.equal(context.packChatRequestActive, true, outcome);
    assert.equal(context.packChatRequestId, "request-b", outcome);
    assert.equal(context.packChatRequestBinding, binding, outcome);
  }
});

test("workspace handoff consumes snapshot and migrated Chat together", async () => {
  const { code } = await rendererFunctions([
    "applyPackChoiceResult",
    "markPackChoiceResultActive",
  ]);
  const snapshot = {
    schemaVersion: 2,
    kind: "icon-collection",
    workspaceId: "workspace-1",
    revision: 5,
    references: [],
  };
  const chat = {
    workspaceId: "workspace-1",
    revision: 2,
    draft: "",
    messages: [{
      messageId: "message-1",
      role: "assistant",
      text: "Workspace created.",
      choice: { ...pendingChoice(), status: "resolved", selectedOptionId: "download" },
    }],
    changeSets: [],
  };
  let opened = false;
  const context = {
    bindPackConversationWorkspace: () => {},
    packReferenceGeneration: 0,
    packChoiceFocusId: null,
    packIntakeState: { intakeId: "intake-1", revision: 3 },
    packIntakeReview: null,
    packChatWorkspaceSnapshot: null,
    packChatWorkspaceId: "",
    packChatState: null,
    packSnapshot: null,
    packOwner: null,
    packReferences: [],
    packChatReview: null,
    packChatRequestActive: false,
    packChatRequestId: null,
    packChatRequestBinding: null,
    packIntakeRequestActive: false,
    packIntakeRequestId: null,
    packChoiceResolutionInFlight: false,
    chatMessageInput: { value: "" },
    composerValueBeforeInput: "",
    resizeChatComposer: () => {},
    disposePackCreator: {
      openWorkspace: () => { opened = true; },
      refresh: () => {},
    },
    packChatWorkspaceBinding: () => ({
      workspaceId: "workspace-1",
      expectedWorkspaceRevision: 5,
    }),
    startPackChatActivityTracking: () => {},
    stopPackChatActivityTracking: () => {},
    renderChatPanel: () => {},
    render: () => {},
    window: {
      demoCreator: {
        packWorkspace: { owner: async () => ({ workspaceId: "workspace-1", revision: 5 }) },
      },
    },
  };
  runInNewContext(
    `${ts.transpileModule(code, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
    }).outputText}; globalThis.applyResult = applyPackChoiceResult;`,
    context,
  );
  (context as typeof context & {
    applyResult(result: unknown, choiceId: string): void;
  }).applyResult({
    kind: "pack-workspace",
    snapshot,
    chat,
    activeRequestId: "continuation-1",
  }, "choice-1");

  assert.equal(opened, true);
  assert.equal(context.packIntakeState, null);
  assert.deepEqual(context.packChatWorkspaceSnapshot, snapshot);
  assert.deepEqual(context.packChatState, chat);
  assert.equal(context.packChatRequestActive, true);
  assert.equal(context.packChatRequestId, "continuation-1");
});

test("choice result invalidates an older workspace Chat load", async () => {
  const { code } = await rendererFunctions([
    "applyPackChoiceResult",
    "markPackChoiceResultActive",
    "updateIconPackChat",
  ]);
  const snapshot = {
    schemaVersion: 2,
    kind: "icon-collection",
    workspaceId: "workspace-1",
    revision: 5,
    references: [],
  };
  const staleChat = {
    workspaceId: "workspace-1",
    revision: 1,
    draft: "",
    messages: [{ messageId: "stale", text: "Before continuation." }],
    changeSets: [],
  };
  const resultChat = {
    workspaceId: "workspace-1",
    revision: 2,
    draft: "",
    messages: [{ messageId: "current", text: "After continuation." }],
    changeSets: [],
  };
  let releaseLoad!: (state: typeof staleChat) => void;
  const delayedLoad = new Promise<typeof staleChat>((resolve) => {
    releaseLoad = resolve;
  });
  const binding = {
    workspaceId: "workspace-1",
    expectedWorkspaceRevision: 5,
    requestId: null,
    candidateId: null,
    expectedCandidateRevision: null,
    candidateHash: null,
    browserEpoch: null,
  };
  const context = {
    bindPackConversationWorkspace: () => {},
    packReferenceGeneration: 0,
    packChoiceFocusId: null,
    packChoiceResolutionInFlight: true,
    packIntakeState: { intakeId: "intake-1", revision: 3 },
    packIntakeReview: null,
    packChatWorkspaceSnapshot: null,
    packChatWorkspaceId: "",
    packChatState: null,
    packSnapshot: null,
    packOwner: null,
    packReferences: [],
    packChatReview: null,
    packChatRequestActive: true,
    packChatAdmissionPending: false,
    packChatRequestId: "continuation-1",
    packChatRequestBinding: binding,
    packIntakeRequestActive: false,
    packIntakeRequestId: null,
    packChatToolStatus: null,
    packChatToolTaskId: null,
    packNotice: "",
    packScreen: true,
    chatMessageInput: { value: "" },
    composerValueBeforeInput: "",
    resizeChatComposer: () => {},
    disposePackCreator: { openWorkspace: () => {}, refresh: () => {} },
    synchronizePackChoiceWorkspaceHandoff: () => false,
    packChatWorkspaceBinding: () => binding,
    startPackChatActivityTracking: () => {},
    stopPackChatActivityTracking: () => {},
    renderChatPanel: () => {},
    render: () => {},
    window: {
      demoCreator: {
        loadPackChat: async () => delayedLoad,
        packWorkspace: {
          owner: async () => ({
            workspaceId: "workspace-1",
            revision: 5,
            ownerGeneration: 1,
          }),
          references: async () => [],
        },
      },
    },
  };
  runInNewContext(
    `${ts.transpileModule(code, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
    }).outputText}
     globalThis.updateWorkspace = updateIconPackChat;
     globalThis.applyResult = applyPackChoiceResult;`,
    context,
  );
  const api = context as typeof context & {
    updateWorkspace(snapshot: unknown): Promise<void>;
    applyResult(result: unknown, choiceId: string): void;
  };

  const update = api.updateWorkspace(snapshot);
  await Promise.resolve();
  await Promise.resolve();
  api.applyResult({
    kind: "pack-workspace",
    snapshot,
    chat: resultChat,
    activeRequestId: "continuation-1",
  }, "choice-1");
  releaseLoad(staleChat);
  await update;

  assert.deepEqual(context.packChatState, resultChat);
  assert.equal(context.packReferenceGeneration, 2);
});

test("a stale Pack owner rejection does not show a Chat notice", async () => {
  const { code } = await rendererFunctions(["updateIconPackChat"]);
  const snapshot = {
    schemaVersion: 2,
    kind: "icon-collection",
    workspaceId: "workspace-1",
    revision: 5,
    references: [],
  };
  const context = {
    chatMessageInput: { value: "" },
    bindPackConversationWorkspace: () => {},
    packReferenceGeneration: 0,
    packIntakeState: null,
    packIntakeReview: null,
    packIntakeRequestActive: false,
    packIntakeRequestId: null,
    synchronizePackChoiceWorkspaceHandoff: () => false,
    packChatWorkspaceSnapshot: null,
    packChatToolStatus: null,
    packChatToolTaskId: null,
    packSnapshot: null,
    packOwner: null,
    packReferences: [],
    packChatState: null,
    packChatWorkspaceId: "",
    packChatReview: null,
    packScreen: true,
    packNotice: "",
    rendererErrorText,
    render: () => {},
    window: {
      demoCreator: {
        packWorkspace: {
          owner: async () => ({
            workspaceId: "workspace-1",
            revision: 5,
            ownerGeneration: 1,
          }),
          references: async () => {
            throw new Error(
              "Error invoking remote method 'pack-workspace:references': " +
              "Error: The Pack workspace owner changed.",
            );
          },
        },
      },
    },
  };
  const update = runInNewContext(
    `${ts.transpileModule(code, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
    }).outputText}
     updateIconPackChat;`,
    context,
  ) as (value: typeof snapshot) => Promise<void>;

  await update(snapshot);

  assert.equal(context.packNotice, "");
});

test("workspace snapshots rebind an in-flight intake choice to workspace Stop", async () => {
  const { code } = await rendererFunctions([
    "markPackChoiceResultActive",
    "synchronizePackChoiceWorkspaceHandoff",
    "sendCurrentChatRequest",
  ]);
  const snapshot = {
    schemaVersion: 2,
    kind: "icon-collection",
    workspaceId: "workspace-1",
    revision: 7,
    brief: {},
    references: [],
    assets: [],
    candidate: null,
  };
  const binding = {
    workspaceId: "workspace-1",
    expectedWorkspaceRevision: 7,
    requestId: null,
    candidateId: null,
    expectedCandidateRevision: null,
    candidateHash: null,
    browserEpoch: null,
  };
  const stops: string[] = [];
  const tracked: unknown[] = [];
  let opened = 0;
  const context = {
    bindPackConversationWorkspace: () => {},
    packChoiceResolutionInFlight: true,
    packChoiceActiveRequestId: "choice-request-1",
    packIntakeState: { intakeId: "intake-1", revision: 2 },
    packIntakeReview: {},
    packIntakeRequestActive: true,
    packIntakeRequestId: "choice-request-1",
    packChatWorkspaceSnapshot: null,
    packChatWorkspaceId: "",
    packChatState: null,
    packChatRequestActive: false,
    packChatAdmissionPending: false,
    packChatRequestId: null,
    packChatRequestBinding: null,
    packChatWorkspaceBinding: () => binding,
    startPackChatActivityTracking: (requestId: string, scope: unknown) => {
      tracked.push({ requestId, scope });
    },
    stopPackChatActivityTracking: () => {},
    disposePackCreator: { openWorkspace: () => { opened++; } },
    renderChatPanel: () => {},
    packScreen: true,
    localVoiceController: null,
    stopPackIntakeRequest: async () => { stops.push("intake"); },
    stopPackChatRequest: async () => {
      const active = context.packChatRequestBinding as typeof binding | null;
      stops.push(`workspace:${active?.workspaceId}`);
    },
  };
  runInNewContext(
    `${ts.transpileModule(code, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
    }).outputText}
     globalThis.synchronize = synchronizePackChoiceWorkspaceHandoff;
     globalThis.send = sendCurrentChatRequest;`,
    context,
  );
  const api = context as typeof context & {
    synchronize(snapshot: unknown): boolean;
    send(): Promise<void>;
  };

  assert.equal(api.synchronize(snapshot), true);
  assert.equal(context.packIntakeState, null);
  assert.equal(context.packIntakeRequestActive, false);
  assert.equal(context.packChatRequestActive, true);
  assert.equal(context.packChatRequestId, "choice-request-1");
  assert.deepEqual(JSON.parse(JSON.stringify(context.packChatRequestBinding)), binding);
  assert.equal(opened, 1);
  await api.send();
  assert.deepEqual(stops, ["workspace:workspace-1"]);
  assert.equal(tracked.length, 1);
});

test("choice resolution errors refresh the settled workspace choice state", async () => {
  const { code } = await rendererFunctions([
    "packChoiceOwner",
    "refreshPackChoiceStateAfterError",
    "resolvePackChoice",
  ]);
  const binding = {
    workspaceId: "workspace-1",
    expectedWorkspaceRevision: 4,
    requestId: null,
    candidateId: null,
    expectedCandidateRevision: null,
    candidateHash: null,
    browserEpoch: null,
  };
  const settled = {
    workspaceId: "workspace-1",
    revision: 6,
    draft: "",
    messages: [{ choice: { ...pendingChoice(), status: "pending" } }],
    changeSets: [],
  };
  let loads = 0;
  const context = {
    packChoiceResolutionInFlight: false,
    failedPackChoiceIds: new Set<string>(),
    packChoiceActiveRequestId: null,
    packChoiceFocusId: null,
    packChatBusy: false,
    packIntakeState: null,
    packChatWorkspaceSnapshot: {
      schemaVersion: 2,
      kind: "icon-collection",
      workspaceId: "workspace-1",
      revision: 4,
    },
    packChatWorkspaceBinding: () => binding,
    packIntakeRequestActive: false,
    packIntakeRequestId: null,
    packChatRequestActive: false,
    packChatRequestId: null,
    packChatRequestBinding: null,
    packChatState: null,
    packChatWorkspaceId: "",
    packChatNotice: "",
    rendererErrorText,
    packIntakeReview: null,
    startPackChatActivityTracking: () => {},
    renderChatPanel: () => {},
    applyPackChoiceResult: () => {},
    focusResolvedPackChoice: () => {},
    focusPackRightsReview: () => false,
    chatMessageInput: { value: "" },
    composerValueBeforeInput: "",
    resizeChatComposer: () => {},
    disposePackCreator: { refresh: () => {} },
    window: {
      demoCreator: {
        resolvePackChoice: async () => { throw new Error("Request stopped."); },
        loadPackChat: async () => {
          loads++;
          return settled;
        },
        getPackIntake: async () => null,
      },
    },
  };
  runInNewContext(
    `${ts.transpileModule(code, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
    }).outputText}; globalThis.resolveChoice = resolvePackChoice;`,
    context,
  );
  const resolve = (context as typeof context & {
    resolveChoice(choice: ChoiceCard, optionId: string): Promise<void>;
  }).resolveChoice;

  await resolve(pendingChoice(), "download");
  assert.equal(loads, 1);
  assert.deepEqual(context.packChatState, settled);
  const refreshed = context.packChatState as unknown as typeof settled;
  assert.equal(refreshed.messages[0]?.choice.status, "pending");
  assert.equal(context.packChatRequestActive, false);
});

test("Pack choice rendering stays inline and the continuation resend path is absent", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const { code } = await rendererFunctions(["renderPackChatHistory"]);
  assert.doesNotMatch(source, /packIntakeContinuation|continuePackIntakeInWorkspace/u);
  assert.match(source, /if \(entry\.choice\) body\.append\(renderPackChoiceCard\(entry\.choice\)\)/u);
  assert.match(source, /requestActive \? "Stop response" : "Send Pack Chat message"/u);
  assert.doesNotMatch(code, /m1dBrowserTabActive|packView/u);
});

test("Pack canvas exposes the contact sheet without rights controls", async () => {
  const source = await readFile("src/renderer/pack-creator.ts", "utf8");
  assert.match(source, /THESIS: The Pack is a contact sheet/u);
  assert.match(source, /pack-contact-sheet-grid/u);
  assert.match(source, /pack-icon-selection-bar/u);
  assert.match(source, /pack-removed-tray/u);
  assert.doesNotMatch(source, /Review rights|Rights unresolved|Review Pack rights/u);
});
