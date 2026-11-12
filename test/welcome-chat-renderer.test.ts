import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import * as ts from "typescript";
import { defaultWelcomeChatState, type WelcomeProjectSetupResponse } from "../src/shared/welcome-chat.js";

type TestContext = Record<string, unknown>;

type RendererApi = {
  appendWelcomeMessage: (...args: unknown[]) => string;
  getChatCommandSuggestion: (value: string) => "/clear" | null;
  handleChatSlashKeydown: (event: KeyboardEvent) => boolean;
  isClearChatCommand: (value: string) => boolean;
  cancelActiveWelcomeRequest: () => void;
  persistWelcomeChatState: () => Promise<boolean>;
  sendCurrentChatRequest: () => Promise<void>;
  sendWelcomeChatMessage: () => Promise<void>;
  stopWelcomeChatRequest: () => Promise<void>;
  updateWelcomeMessageOutcome: (...args: unknown[]) => void;
};

let rendererSource: string;

function findFunction(source: string, name: string): ts.FunctionDeclaration {
  const file = ts.createSourceFile("renderer.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = file.statements.find((statement) =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === name
  );
  assert.ok(declaration && ts.isFunctionDeclaration(declaration), `Expected function ${name}.`);
  return declaration;
}

function loadFunctions(source: string, names: string[], context: TestContext): RendererApi {
  const file = ts.createSourceFile("renderer.ts", source, ts.ScriptTarget.Latest, true);
  const declarations = names.map((name) => findFunction(source, name).getText(file));
  const code = [
    ...declarations,
    `globalThis.__welcomeRenderer = { ${names.join(", ")} };`
  ].join("\n");
  const javascript = ts.transpileModule(code, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  runInNewContext(javascript, context);
  return context.__welcomeRenderer as RendererApi;
}

test.before(async () => {
  rendererSource = await readFile(
    path.join(process.cwd(), "src", "renderer", "index.ts"),
    "utf8"
  );
});

test("slash command autocomplete matches only a leading command prefix", () => {
  const api = loadFunctions(rendererSource, [
    "getChatCommandSuggestion",
    "isClearChatCommand"
  ], {});

  assert.equal(api.getChatCommandSuggestion("/"), "/clear");
  assert.equal(api.getChatCommandSuggestion("/cle"), "/clear");
  assert.equal(api.getChatCommandSuggestion("/clear"), "/clear");
  assert.equal(api.getChatCommandSuggestion("Write /clear"), null);
  assert.equal(api.getChatCommandSuggestion("/unknown"), null);
  assert.equal(api.isClearChatCommand("/clear"), true);
  assert.equal(api.isClearChatCommand("/clear "), false);
  assert.equal(api.isClearChatCommand(" /clear"), false);
});

test("slash command keyboard controls accept, navigate, and close suggestions", () => {
  const picker = { hidden: false };
  const input = {
    value: "/cl",
    dispatchEvent: () => true,
    focus: () => {},
    setAttribute: () => {},
    removeAttribute: () => {}
  };
  const context: TestContext = {
    chatCommandPicker: picker,
    chatMessageInput: input,
    chatCommandPickerDismissed: false,
    chatCommandClearOption: { setAttribute: () => {} },
    renderChatCommandPicker: () => {
      picker.hidden = Boolean(context.chatCommandPickerDismissed);
    },
    Event
  };
  const api = loadFunctions(rendererSource, [
    "isClearChatCommand",
    "acceptChatCommandSuggestion",
    "renderChatCommandPicker",
    "handleChatSlashKeydown"
  ], context);
  const key = (keyName: string) => ({
    key: keyName,
    prevented: false,
    preventDefault() { this.prevented = true; }
  });

  for (const keyName of ["ArrowDown", "ArrowUp"]) {
    const event = key(keyName);
    assert.equal(api.handleChatSlashKeydown(event as unknown as KeyboardEvent), true);
    assert.equal(event.prevented, true);
  }
  const enter = key("Enter");
  assert.equal(api.handleChatSlashKeydown(enter as unknown as KeyboardEvent), true);
  assert.equal(input.value, "/clear");

  input.value = "/cl";
  picker.hidden = false;
  const tab = key("Tab");
  assert.equal(api.handleChatSlashKeydown(tab as unknown as KeyboardEvent), true);
  assert.equal(input.value, "/clear");

  picker.hidden = false;
  const escape = key("Escape");
  assert.equal(api.handleChatSlashKeydown(escape as unknown as KeyboardEvent), true);
  assert.equal(escape.prevented, true);
  assert.equal(picker.hidden, true);

  input.value = "/clear";
  picker.hidden = false;
  assert.equal(api.handleChatSlashKeydown(key("Enter") as unknown as KeyboardEvent), false);
});

test("submitting /clear clears the session instead of sending a model request", async () => {
  let clearCalls = 0;
  const context: TestContext = {
    chatMessageInput: { value: "/clear" },
    clearCurrentChat: async () => { clearCalls += 1; },
    chatRequestActive: true
  };
  const api = loadFunctions(rendererSource, [
    "isClearChatCommand",
    "sendCurrentChatRequest"
  ], context);

  await api.sendCurrentChatRequest();
  assert.equal(clearCalls, 1);
});

test("Welcome Stop keeps a late response stale and preserves the message as interrupted", async () => {
  const message = "Set up a feature demo.";
  let resolveResponse!: (result: WelcomeProjectSetupResponse) => void;
  const response = new Promise<WelcomeProjectSetupResponse>((resolve) => {
    resolveResponse = resolve;
  });
  let signalSendStarted!: () => void;
  const sendStarted = new Promise<void>((resolve) => { signalSendStarted = resolve; });
  const cancellationCalls: unknown[][] = [];
  const state = { ...defaultWelcomeChatState(), draft: message };
  const context: TestContext = {
    Error,
    Date,
    welcomeChatState: state,
    welcomeChatContextId: "welcome-context",
    welcomeChatLoading: false,
    welcomeRequestActive: false,
    welcomeStopping: false,
    welcomeSetupContinuationInFlight: false,
    welcomeRequestGeneration: 0,
    activeWelcomeRequest: null,
    welcomeProposal: null,
    welcomeRequestDetails: null,
    welcomeMetadataNeedsRetry: false,
    welcomeSaveQueue: Promise.resolve(),
    chatMessageInput: { value: message },
    copilotReady: true,
    selectedModelId: "model-live",
    selectedReasoningEffort: "",
    newId: () => "user-message",
    setNotice: () => {},
    renderChatPanel: () => {},
    render: () => {},
    persistWelcomeChatState: async () => true,
    window: {
      demoCreator: {
        sendWelcomeChat: () => {
          signalSendStarted();
          return response;
        },
        cancelWelcomeChat: async (...args: unknown[]) => { cancellationCalls.push(args); }
      }
    }
  };
  const api = loadFunctions(rendererSource, [
    "appendWelcomeMessage",
    "cancelActiveWelcomeRequest",
    "sendWelcomeChatMessage",
    "stopWelcomeChatRequest",
    "updateWelcomeMessageOutcome"
  ], context);

  const pendingSend = api.sendWelcomeChatMessage();
  await sendStarted;
  const active = context.activeWelcomeRequest as { requestId?: string };
  active.requestId = "request-1";
  await api.stopWelcomeChatRequest();
  resolveResponse({
    message: "The stopped response.",
    a2uiMessages: []
  });
  await pendingSend;

  assert.deepEqual(cancellationCalls, [["welcome-context", "request-1"]]);
  assert.equal(context.welcomeRequestGeneration, 2);
  assert.equal(context.welcomeProposal, null);
  assert.equal(context.welcomeRequestDetails, null);
  assert.equal(state.messages.length, 1);
  assert.equal(state.messages[0]?.outcome, "interrupted");
  assert.equal(state.draft, message);
});

test("A failed Welcome save keeps local metadata and enables retry", async () => {
  const state = {
    ...defaultWelcomeChatState(),
    draft: "Keep this draft."
  };
  const before = JSON.stringify(state);
  const notices: string[] = [];
  const stateMessages: string[] = [];
  const retryActions: string[] = [];
  const buttonUpdates: Array<{ disabled: boolean }> = [];
  const context: TestContext = {
    Error,
    structuredClone,
    JSON,
    welcomeChatState: state,
    welcomeChatContextId: "welcome-context",
    welcomeSaveQueue: Promise.resolve(),
    welcomeMetadataNeedsRetry: false,
    project: null,
    window: {
      demoCreator: {
        saveWelcomeChat: async () => { throw new Error("Fixture write failure."); }
      }
    },
    retryChatStateButton: {
      classList: {
        add: (value: string) => retryActions.push(`add:${value}`),
        remove: (value: string) => retryActions.push(`remove:${value}`)
      }
    },
    setNotice: (value: string) => notices.push(value),
    setChatStateMessage: (value: string) => stateMessages.push(value),
    mustGet: () => ({}),
    updateFluentButton: (_button: unknown, options: { disabled: boolean }) => buttonUpdates.push(options)
  };
  const api = loadFunctions(rendererSource, ["persistWelcomeChatState"], context);

  assert.equal(await api.persistWelcomeChatState(), false);
  assert.equal(JSON.stringify(state), before);
  assert.equal(context.welcomeMetadataNeedsRetry, true);
  assert.deepEqual(retryActions, ["remove:hidden"]);
  assert.equal(buttonUpdates[0]?.disabled, true);
  assert.match(stateMessages[0] ?? "", /Fixture write failure/);
  assert.deepEqual(notices, []);
});

test("the Welcome form uses the shared A2UI renderer and submits only its local action", () => {
  class MockNode {
    constructor(readonly tag: string) {}

    className = "";
    id = "";
    name = "";
    type = "";
    value = "";
    textContent = "";
    maxLength = 0;
    rows = 0;
    disabled = false;
    dataset: Record<string, string> = {};
    attributes = new Map<string, string>();
    children: MockNode[] = [];
    parentElement: MockNode | null = null;
    listeners = new Map<string, Array<() => void>>();

    append(...children: MockNode[]): void {
      for (const child of children) child.parentElement = this;
      this.children.push(...children);
    }

    setAttribute(name: string, value: string): void {
      this.attributes.set(name, value);
    }

    removeAttribute(name: string): void {
      this.attributes.delete(name);
    }

    addEventListener(type: string, listener: () => void): void {
      const listeners = this.listeners.get(type) ?? [];
      listeners.push(listener);
      this.listeners.set(type, listeners);
    }

    dispatch(type: string): void {
      for (const listener of this.listeners.get(type) ?? []) listener();
    }

    closest(selector: string): MockNode | null {
      let node: MockNode | null = this;
      while (node) {
        if (selector === ".field" && node.className.split(/\s+/u).includes("field")) return node;
        node = node.parentElement;
      }
      return null;
    }

    querySelector(selector: string): MockNode | null {
      return this.descendants().find((node) =>
        selector.startsWith(".") && node.className.split(/\s+/u).includes(selector.slice(1))
      ) ?? null;
    }

    descendants(): MockNode[] {
      return this.children.flatMap((child) => [child, ...child.descendants()]);
    }

    remove(): void {
      if (!this.parentElement) return;
      this.parentElement.children = this.parentElement.children.filter((child) => child !== this);
      this.parentElement = null;
    }
  }
  class MockInput extends MockNode {}
  class MockTextarea extends MockNode {}

  const projectName = {
    id: "name",
    component: "TextField",
    label: "Project name",
    value: { "@path": "/project/name" },
    variant: "shortText"
  } as const;
  const projectDescription = {
    id: "description",
    component: "TextField",
    label: "Project description",
    value: { "@path": "/project/description" },
    variant: "longText"
  } as const;
  const components = [
    { id: "root", component: "Column", children: ["name", "description", "submit"] },
    projectName,
    projectDescription,
    {
      id: "submit",
      component: "Button",
      child: "submit-label",
      action: { functionCall: { "@call": "submitProjectSetup", args: {} } }
    },
    { id: "submit-label", component: "Text", text: "Create project" }
  ];
  const surface = {
    requestId: "request",
    contextId: "context",
    sequence: 1,
    surfaceId: "dc_request",
    root: "root",
    components,
    dataModel: { project: { name: "Suggested name", description: "" } }
  };
  const state = {
    ...defaultWelcomeChatState(),
    projectName: "Suggested name",
    projectDescription: ""
  };
  let projectCreateCalls = 0;
  let saveCalls = 0;
  const context: TestContext = {
    document: {
      createElement(tag: string) {
        if (tag === "input") return new MockInput(tag);
        if (tag === "textarea") return new MockTextarea(tag);
        return new MockNode(tag);
      }
    },
    HTMLInputElement: MockInput,
    HTMLTextAreaElement: MockTextarea,
    fluentText(_tag: string, text: string, className = "") {
      const node = new MockNode(_tag);
      node.textContent = text;
      node.className = className;
      return node;
    },
    fluentButton(text: string) {
      const node = new MockNode("button");
      node.textContent = text;
      return node;
    },
    textElement(_tag: string, text: string, className = "") {
      const node = new MockNode(_tag);
      node.textContent = text;
      node.className = className;
      return node;
    },
    project: null,
    welcomeChatContextId: "context",
    welcomeProposal: { creationIntentId: "intent", messageId: "message", reviewing: false, surface },
    welcomeChatState: state,
    welcomeProjectFieldErrors: { name: "", description: "Enter a project description." },
    welcomeSetupSubmissionInFlight: false,
    isWorkspaceBusy: () => false,
    scheduleWelcomeChatSave: () => { saveCalls += 1; },
    createWelcomeProjectFromProposal: () => { projectCreateCalls += 1; },
    run: (action: () => void) => action()
  };
  const api = loadFunctions(rendererSource, [
    "isWelcomeA2UIFormCurrent",
    "renderA2UISurface",
    "renderWelcomeChatSurface"
  ], context) as unknown as {
    renderWelcomeChatSurface(value: typeof surface): MockNode;
  };

  const rendered = api.renderWelcomeChatSurface(surface);
  assert.equal(rendered.className, "a2ui-surface");
  assert.equal(rendered.attributes.get("aria-label"), "Project setup form");
  const controls = rendered.descendants().filter((node) =>
    node instanceof MockInput || node instanceof MockTextarea
  );
  assert.equal(controls.length, 2);
  assert.equal(controls[0]?.name, "projectName");
  assert.equal(controls[0]?.value, "Suggested name");
  assert.equal(controls[0]?.maxLength, 120);
  assert.equal(controls[1]?.name, "projectDescription");
  assert.equal(controls[1]?.maxLength, 12_000);
  assert.equal(controls[1]?.attributes.get("aria-invalid"), "true");

  controls[1]!.value = "A description";
  controls[1]!.dispatch("input");
  assert.equal(state.projectDescription, "A description");
  assert.equal(saveCalls, 1);
  assert.equal(controls[1]!.attributes.has("aria-invalid"), false);
  assert.equal(controls[1]!.closest(".field")?.querySelector(".a2ui-field-error"), null);

  const create = rendered.descendants().find((node) =>
    node.tag === "button" && node.textContent === "Create project"
  );
  assert.ok(create);
  create.dispatch("click");
  assert.equal(projectCreateCalls, 1);
  assert.equal(saveCalls, 1, "The submit action must not start another save or model request.");
});

test("the Welcome form locks during save and unlocks after folder cancellation", async () => {
  const surface = {
    requestId: "request",
    contextId: "context",
    sequence: 1,
    surfaceId: "dc_request",
    root: "root",
    components: [],
    dataModel: { project: { name: "Original name", description: "Original description" } }
  };
  const state = {
    ...defaultWelcomeChatState(),
    projectName: "Original name",
    projectDescription: "Original description"
  };
  let releaseSave!: () => void;
  const saveGate = new Promise<void>((resolve) => { releaseSave = resolve; });
  let beginCalls = 0;
  let createCalls = 0;
  const submitted: string[][] = [];
  const context: TestContext = {
    Error,
    project: null,
    welcomeChatContextId: "context",
    welcomeChatState: state,
    welcomeProposal: { creationIntentId: "intent", messageId: "message", reviewing: true, surface },
    welcomeSetupSubmissionInFlight: false,
    welcomeProjectFieldErrors: { name: "", description: "" },
    isWorkspaceBusy: () => false,
    flushWelcomeChatBeforeProjectSwitch: () => saveGate,
    withProjectTransition: async (action: () => Promise<void>) => action(),
    newId: () => "id",
    window: {
      demoCreator: {
        beginWelcomeProjectCreation: async (
          _contextId: string,
          _intentId: string,
          _creationId: string,
          _projectId: string,
          name: string,
          description: string
        ) => {
          beginCalls += 1;
          submitted.push([name, description]);
          return { creationId: "id" };
        },
        createWelcomeProject: async (
          _contextId: string,
          _intentId: string,
          _creationId: string,
          name: string,
          description: string
        ) => {
          createCalls += 1;
          submitted.push([name, description]);
          return null;
        }
      }
    },
    renderChatHistory: () => {},
    renderChatPanel: () => {},
    persistWelcomeChatState: async () => true,
    setNotice: () => {}
  };
  const api = loadFunctions(rendererSource, [
    "isWelcomeA2UIFormCurrent",
    "createWelcomeProjectFromProposal"
  ], context) as unknown as {
    isWelcomeA2UIFormCurrent(value: typeof surface): boolean;
    createWelcomeProjectFromProposal(): Promise<void>;
  };

  const submission = api.createWelcomeProjectFromProposal();
  assert.equal(api.isWelcomeA2UIFormCurrent(surface), false);
  await api.createWelcomeProjectFromProposal();
  assert.equal(beginCalls, 0, "A second submit must wait for the first save.");

  releaseSave();
  await submission;

  assert.equal(beginCalls, 1);
  assert.equal(createCalls, 1);
  assert.deepEqual(submitted, [
    ["Original name", "Original description"],
    ["Original name", "Original description"]
  ]);
  assert.equal(api.isWelcomeA2UIFormCurrent(surface), true);
});
