import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { runInNewContext } from "node:vm";
import test, { before } from "node:test";
import * as ts from "typescript";
import type {
  PackCreatorCommandV1,
  PackBriefV1,
  PackCreationTaskV1,
  PackWorkspaceSnapshotV1,
} from "../src/shared/pack-creator.js";
import { packBriefSchemaV1 } from "../src/shared/pack-creator.js";
import {
  packIconCollectionIntakeSchemaV2,
  type PackIconCollectionWorkspaceSnapshotV2,
} from "../src/shared/pack-icon-collection.js";
import {
  packBuildResultSchemaV1,
  packCandidateOutputSchemaV1,
  packRuntimeProfileV1,
  type PackLibraryRecordV1,
  type PackCandidateOutputV1,
} from "../src/shared/packs.js";
import type {
  AcceptedPackBrowserItemV1,
  PackBrowserCapturePreviewV1,
  PackEvidenceReviewItemV1,
  PackLibraryAcceptancePreviewV1,
} from "../src/shared/pack-creator-api.js";
import type { PackCreatorOptions, PackDemoTarget } from "../src/renderer/pack-creator.js";
import {
  packPreviewExecutionModeText,
  packPreviewStatusText,
} from "../src/renderer/pack-preview.js";
import { settingsRow, settingsSection } from "../src/renderer/settings-layout.js";
import { packPreviewStateSchemaV1 } from "../src/shared/pack-runtime.js";
import type { PackPreviewSettingsStatusV1 } from "../src/shared/pack-preview-settings.js";
import {
  createPackIntakeState,
  type PackIntakeCreateRequestV1,
  type PackIntakeScopeV1,
  type PackIntakeStateV1,
} from "../src/shared/pack-intake.js";
import type {
  PackChatStateV1,
  PackChatWorkspaceChangeV1,
  PackIconChatChangeV2,
} from "../src/shared/pack-chat.js";

let packCreatorUi: typeof import("../src/renderer/pack-creator.js");
let rendererContext: Record<string, unknown>;
let activeDocument: MockDocument;

type MockEvent = {
  preventDefault?: () => void;
  clientX?: number;
  clientY?: number;
  key?: string;
  shiftKey?: boolean;
};
type MockListener = (event: MockEvent) => void;

class MockElement {
  readonly children: MockElement[] = [];
  readonly attributes = new Map<string, string>();
  readonly dataset: Record<string, string> = {};
  readonly listeners = new Map<string, MockListener[]>();
  private text = "";
  private storedId = "";
  private storedValue = "";
  private storedDisabled = false;
  className = "";
  type = "";
  min = "";
  max = "";
  required = false;
  readOnly = false;
  checked = false;
  placeholder = "";
  hidden = false;
  noValidate = false;
  selected = false;
  open = false;
  rect = { left: 0, top: 0, width: 100, height: 80 };
  selectionStart: number | null = 0;
  selectionEnd: number | null = 0;
  scrollTop = 0;
  parentElement: MockElement | null = null;

  constructor(readonly ownerDocument: MockDocument, readonly tagName: string) {}

  get id(): string {
    return this.storedId;
  }

  set id(value: string) {
    this.storedId = value;
  }

  get value(): string {
    return this.storedValue;
  }

  set value(value: string) {
    this.storedValue = value;
  }

  get disabled(): boolean {
    return this.storedDisabled;
  }

  set disabled(value: boolean) {
    this.storedDisabled = value;
  }

  get textContent(): string {
    return this.text + this.children.map((child) => child.textContent).join("");
  }

  get innerText(): string {
    return this.textContent;
  }

  set innerText(value: string) {
    this.textContent = value;
  }

  set textContent(value: string) {
    this.text = value;
    this.replaceChildren();
  }

  get lastElementChild(): MockElement | null {
    return this.children.at(-1) ?? null;
  }

  get classList(): { add: (...tokens: string[]) => void } {
    return {
      add: (...tokens) => {
        this.className = [...new Set([...this.className.split(/\s+/u).filter(Boolean), ...tokens])].join(" ");
      },
    };
  }

  append(...elements: MockElement[]): void {
    for (const element of elements) {
      if (element.parentElement) {
        const index = element.parentElement.children.indexOf(element);
        if (index >= 0) element.parentElement.children.splice(index, 1);
      }

      element.parentElement = this;
      this.children.push(element);
    }
  }

  insertBefore(element: MockElement, reference: MockElement | null): void {
    this.append(element);
    if (!reference) return;
    const index = this.children.indexOf(reference);
    const addedIndex = this.children.indexOf(element);
    if (index < 0 || addedIndex < 0) return;
    this.children.splice(addedIndex, 1);
    this.children.splice(index, 0, element);
  }

  removeChild(element: MockElement): void {
    element.remove();
  }

  replaceChildren(...elements: MockElement[]): void {
    for (const child of this.children) child.parentElement = null;
    this.children.length = 0;
    this.append(...elements);
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  addEventListener(name: string, listener: MockListener): void {
    const listeners = this.listeners.get(name) ?? [];
    listeners.push(listener);
    this.listeners.set(name, listeners);
  }

  dispatch(name: string, event: MockEvent = {}): void {
    for (const listener of this.listeners.get(name) ?? []) listener(event);
  }

  querySelector(selector: string): MockElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  querySelectorAll(selector: string): MockElement[] {
    return this.descendants().filter((element) => {
      if (selector.startsWith("#")) return element.id === selector.slice(1);
      if (selector.startsWith(".")) return element.className.split(/\s+/u).includes(selector.slice(1));
      if (selector === "[data-pack-focus]") return Boolean(element.dataset.packFocus);
      if (selector === "input[data-mask-coordinate]") {
        return element.tagName === "input" && "maskCoordinate" in element.dataset;
      }
      const typeMatch = selector.match(/^input\[type=['"](.+)['"]\]$/u);
      if (typeMatch) return element.tagName === "input" && element.type === typeMatch[1];
      const inputOrTextarea = selector === "input, textarea";
      if (inputOrTextarea) return element.tagName === "input" || element.tagName === "textarea";
      return element.tagName === selector.toLowerCase();
    });
  }

  contains(element: unknown): boolean {
    return element === this || this.descendants().includes(element as MockElement);
  }

  focus(): void {
    this.ownerDocument.activeElement = this;
  }

  setSelectionRange(start: number, end: number): void {
    this.selectionStart = start;
    this.selectionEnd = end;
  }

  getBoundingClientRect(): typeof this.rect & { right: number; bottom: number } {
    return {
      ...this.rect,
      right: this.rect.left + this.rect.width,
      bottom: this.rect.top + this.rect.height,
    };
  }

  remove(): void {
    if (!this.parentElement) return;
    const index = this.parentElement.children.indexOf(this);
    if (index >= 0) this.parentElement.children.splice(index, 1);
    this.parentElement = null;
  }

  reportValidity(): boolean {
    return true;
  }

  click(): void {
    if (this.disabled) return;
    this.dispatch("click");
    if (this.tagName !== "button" || this.type !== "submit") return;
    let parent = this.parentElement;
    while (parent && parent.tagName !== "form") parent = parent.parentElement;
    parent?.dispatch("submit", { preventDefault() {} });
  }

  descendants(): MockElement[] {
    return this.children.flatMap((child) => [child, ...child.descendants()]);
  }
}

class MockDocument {
  activeElement: MockElement | null = null;
  failCanvasSave = false;
  visibilityState = "visible";

  addEventListener(_name: string, _listener: MockListener): void {}
  removeEventListener(_name: string, _listener: MockListener): void {}

  createElement(tag: string): MockElement {
    switch (tag.toLowerCase()) {
      case "canvas": return new MockCanvas(this, tag);
      case "input": return new MockInputElement(this, tag);
      case "textarea": return new MockTextAreaElement(this, tag);
      case "select": return new MockSelectElement(this, tag);
      case "button": return new MockButtonElement(this, tag);
      case "form": return new MockFormElement(this, tag);
      default: return new MockElement(this, tag.toLowerCase());
    }
  }
}

class MockInputElement extends MockElement {
  private customValidity = "";

  setCustomValidity(message: string): void {
    this.customValidity = message;
  }

  checkValidity(): boolean {
    return this.customValidity.length === 0;
  }
}
class MockTextAreaElement extends MockElement {}
class MockSelectElement extends MockElement {}
class MockFormElement extends MockElement {}
class MockButtonElement extends MockElement {}

class MockCanvas extends MockElement {
  width = 0;
  height = 0;
  pixels = new Uint8Array();

  getContext(): { fillStyle: string; drawImage(): void; fillRect(x: number, y: number, width: number, height: number): void } {
    return {
      fillStyle: "",
      drawImage: () => {
        this.pixels = new Uint8Array(this.width * this.height * 4);
        for (let offset = 0; offset < this.pixels.length; offset += 4) {
          this.pixels.set([120, 160, 200, 255], offset);
        }
      },
      fillRect: (x, y, width, height) => {
        for (let row = y; row < y + height; row++) {
          for (let column = x; column < x + width; column++) {
            this.pixels.set([0, 0, 0, 255], (row * this.width + column) * 4);
          }
        }
      },
    };
  }

  toBlob(callback: (blob: { arrayBuffer(): Promise<ArrayBuffer> } | null) => void): void {
    if (this.ownerDocument.failCanvasSave) {
      callback(null);
      return;
    }
    callback({ arrayBuffer: async () => this.pixels.buffer as ArrayBuffer });
  }
}

class MockImage {
  src = "";

  async decode(): Promise<void> {}
}

class MockFluentButtonHost extends MockElement {
  constructor(ownerDocument: MockDocument, readonly control: MockElement) {
    super(ownerDocument, "fluent-button-host");
    this.append(control);
  }

  override get id(): string {
    return this.control.id;
  }

  override set id(value: string) {
    this.control.id = value;
  }

  override get disabled(): boolean {
    return this.control.disabled;
  }

  override set disabled(value: boolean) {
    this.control.disabled = value;
  }

  override addEventListener(name: string, listener: MockListener): void {
    this.control.addEventListener(name, listener);
  }

  override focus(): void {
    this.control.focus();
  }
}

before(async () => {
  const source = await readFile(path.join(process.cwd(), "src", "renderer", "pack-creator.ts"), "utf8");
  const javascript = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const module = { exports: {} as Record<string, unknown> };
  rendererContext = {
    exports: module.exports,
    module,
    HTMLElement: MockElement,
    HTMLInputElement: MockInputElement,
    HTMLTextAreaElement: MockTextAreaElement,
    HTMLButtonElement: MockButtonElement,
    window: {
      innerWidth: 1280,
      innerHeight: 800,
      addEventListener() {},
      removeEventListener() {},
    },
    Image: MockImage,
    structuredClone,
    btoa: globalThis.btoa,
    require: (specifier: string) => {
      if (specifier === "../shared/pack-creator.js") return { packBriefSchemaV1 };
      if (specifier === "../shared/pack-icon-collection.js") return { packIconCollectionIntakeSchemaV2 };
      if (specifier === "../shared/packs.js") return { packCandidateOutputSchemaV1, packRuntimeProfileV1 };
      if (specifier === "./fluent.js") {
        return {
          fluentButton(label: string, props: Record<string, unknown>) {
            const control = activeDocument.createElement("button");
            control.textContent = label;
            control.type = String(props.type ?? "button");
            control.disabled = Boolean(props.disabled);
            if (typeof props.title === "string") control.setAttribute("title", props.title);
            return new MockFluentButtonHost(activeDocument, control);
          },
        };
      }
      if (specifier === "./pack-preview.js") {
        return {
          createPackPreviewSettingsControl: () => ({
            host: activeDocument.createElement("div"),
            dispose() {},
          }),
          renderPackPreview: () => activeDocument.createElement("section"),
        };
      }
      throw new Error(`Unexpected renderer import: ${specifier}`);
    },
  };
  runInNewContext(javascript, rendererContext);
  packCreatorUi = module.exports as typeof import("../src/renderer/pack-creator.js");
});

function createMounted(options: {
  getPackIntakeState?: PackCreatorOptions["getPackIntakeState"];
  onStartPackIntake?: PackCreatorOptions["onStartPackIntake"];
  onOpenPackIntake?: PackCreatorOptions["onOpenPackIntake"];
  onSavePackIntake?: PackCreatorOptions["onSavePackIntake"];
  onCancelPackIntake?: PackCreatorOptions["onCancelPackIntake"];
  onAddPackIntakeReference?: PackCreatorOptions["onAddPackIntakeReference"];
  onUpdatePackIntakeScope?: PackCreatorOptions["onUpdatePackIntakeScope"];
  onCreatePackIntake?: PackCreatorOptions["onCreatePackIntake"];
  getPackWorkspace?: PackCreatorOptions["api"]["getPackWorkspace"];
  createPackWorkspace?: PackCreatorOptions["api"]["createPackWorkspace"];
  listPackWorkspaces?: PackCreatorOptions["api"]["listPackWorkspaces"];
  listPackIconCollectionDrafts?: PackCreatorOptions["api"]["listPackIconCollectionDrafts"];
  startPackCreationTask?: PackCreatorOptions["api"]["startPackCreationTask"];
  continuePackCreationTask?: PackCreatorOptions["api"]["continuePackCreationTask"];
  stopPackCreationTask?: PackCreatorOptions["api"]["stopPackCreationTask"];
  getCopilotState?: PackCreatorOptions["getCopilotState"];
  loadPackWorkspace?: PackCreatorOptions["api"]["loadPackWorkspace"];
  sendPackCreatorCommand?: PackCreatorOptions["api"]["sendPackCreatorCommand"];
  listPackEvidence?: PackCreatorOptions["api"]["listPackEvidence"];
  listAcceptedPacks?: PackCreatorOptions["api"]["listAcceptedPacks"];
  loadAcceptedPack?: PackCreatorOptions["api"]["loadAcceptedPack"];
  selectPackEvidence?: PackCreatorOptions["api"]["selectPackEvidence"];
  capturePackBrowserEvidence?: PackCreatorOptions["api"]["capturePackBrowserEvidence"];
  discardPackBrowserCapture?: PackCreatorOptions["api"]["discardPackBrowserCapture"];
  reviewPackBrowserEvidenceRights?: PackCreatorOptions["api"]["reviewPackBrowserEvidenceRights"];
  closePackWorkspace?: PackCreatorOptions["api"]["closePackWorkspace"];
  packOwner?: PackCreatorOptions["api"]["packWorkspace"]["owner"];
  getPackSendDisclosure?: PackCreatorOptions["api"]["getPackSendDisclosure"];
  getPackLibraryAcceptanceData?: PackCreatorOptions["api"]["getPackLibraryAcceptanceData"];
  acceptPackLibrary?: PackCreatorOptions["api"]["acceptPackLibrary"];
  referenceBrowser?: PackCreatorOptions["api"]["referenceBrowser"];
  getDemoTarget?: PackCreatorOptions["getDemoTarget"];
  getPackReferences?: PackCreatorOptions["getPackReferences"];
  addPackReference?: PackCreatorOptions["api"]["packWorkspace"]["addReference"];
  getPackBrowserId?: PackCreatorOptions["getPackBrowserId"];
  addPackToDemo?: PackCreatorOptions["addPackToDemo"];
  onWorkspaceChange?: PackCreatorOptions["onWorkspaceChange"];
  beforeCloseWorkspace?: PackCreatorOptions["beforeCloseWorkspace"];
  registerExitGuard?: PackCreatorOptions["registerExitGuard"];
  savePackCandidate?: PackCreatorOptions["api"]["savePackCandidate"];
  getPackIconCollection?: PackCreatorOptions["api"]["getPackIconCollection"];
  loadPackIconCollection?: PackCreatorOptions["api"]["loadPackIconCollection"];
  addPackIconFiles?: PackCreatorOptions["api"]["addPackIconFiles"];
  previewPackIcon?: PackCreatorOptions["api"]["previewPackIcon"];
  readPackIconPreview?: PackCreatorOptions["api"]["readPackIconPreview"];
  acceptPackIconCollection?: PackCreatorOptions["api"]["acceptPackIconCollection"];
  reviewPackIconRights?: PackCreatorOptions["api"]["reviewPackIconRights"];
  reviewPackIconRightsGroup?: PackCreatorOptions["api"]["reviewPackIconRightsGroup"];
  selectPackIconAssets?: PackCreatorOptions["api"]["selectPackIconAssets"];
  startPackIconCreationTask?: PackCreatorOptions["api"]["startPackIconCreationTask"];
  getPackChatState?: PackCreatorOptions["getPackChatState"];
  onPackChatStateChange?: PackCreatorOptions["onPackChatStateChange"];
  updatePackChatFromCanvas?: PackCreatorOptions["api"]["updatePackChatFromCanvas"];
  onFocusPackChat?: PackCreatorOptions["onFocusPackChat"];
  onBeforeCanvasEdit?: PackCreatorOptions["onBeforeCanvasEdit"];
} = {}) {
  activeDocument = new MockDocument();
  rendererContext.document = activeDocument;
  const root = activeDocument.createElement("main");
  let changeListener: ((snapshot: PackWorkspaceSnapshotV1) => void) | null = null;
  let unsubscribeCount = 0;
  const commands: PackCreatorCommandV1[] = [];
  let iconChangeListener: ((snapshot: PackIconCollectionWorkspaceSnapshotV2) => void) | null = null;
  const api: PackCreatorOptions["api"] = {
    acceptPackChatChangeSet: async (request) => makePackChatState(request.binding.workspaceId),
    rejectPackChatChangeSet: async (request) => makePackChatState(request.binding.workspaceId),
    openPackIntake: options.onOpenPackIntake ?? (async () => {
      throw new Error("No saved Pack intake is configured for this test.");
    }),
    savePackIntake: options.onSavePackIntake ?? (async () => {
      throw new Error("No Pack intake save is configured for this test.");
    }),
    createPackWorkspace: options.createPackWorkspace ?? (async () => makeSnapshot("workspace-created", 0, null)),
    loadPackIconCollection: options.loadPackIconCollection ?? (async () => null),
    updatePackChatFromCanvas: options.updatePackChatFromCanvas ?? (async (request) =>
      makePackChatState(request.binding.workspaceId)),
    getPackIconCollection: options.getPackIconCollection ?? (async () => null),
    listPackIconCollectionDrafts: options.listPackIconCollectionDrafts ?? (async () => []),
    closePackIconCollection: async () => true,
    addPackIconFiles: options.addPackIconFiles ?? (async () => {
      throw new Error("No icon files are configured for this test.");
    }),
    selectPackIconAssets: options.selectPackIconAssets ?? (async () => {
      throw new Error("No icon selection is configured for this test.");
    }),
    reviewPackIconRights: options.reviewPackIconRights ?? (async () => {
      throw new Error("No icon rights review is configured for this test.");
    }),
    reviewPackIconRightsGroup: options.reviewPackIconRightsGroup ?? (async () => {
      throw new Error("No group icon rights review is configured for this test.");
    }),
    discoverPackIconBrowserInventory: async () => {
      throw new Error("No browser icon discovery is configured for this test.");
    },
    startPackIconCreationTask: options.startPackIconCreationTask ?? (async () => {
      throw new Error("No icon creation is configured for this test.");
    }),
    stopPackIconCreationTask: async () => {
      throw new Error("No icon task is configured for this test.");
    },
    previewPackIcon: options.previewPackIcon ?? (async () => {
      throw new Error("No icon preview is configured for this test.");
    }),
    readPackIconPreview: options.readPackIconPreview ?? (async () => {
      throw new Error("No icon preview is configured for this test.");
    }),
    acceptPackIconCollection: options.acceptPackIconCollection ?? (async () => {
      throw new Error("No icon acceptance is configured for this test.");
    }),
    loadAcceptedPackIconCollection: async () => null,
    onPackIconCollectionChanged: (listener) => {
      iconChangeListener = listener;
      return () => { iconChangeListener = null; };
    },
    loadPackWorkspace: options.loadPackWorkspace ?? (async () => null),
    getPackWorkspace: options.getPackWorkspace ?? (async () => null),
    sendPackCreatorCommand: async (command) => {
      commands.push(command);
      return options.sendPackCreatorCommand
        ? options.sendPackCreatorCommand(command)
        : makeSnapshot(command.binding.workspaceId, command.binding.expectedWorkspaceRevision);
    },
    listPackEvidence: options.listPackEvidence ?? (async () => []),
    listPackWorkspaces: options.listPackWorkspaces ?? (async () => []),
    listAcceptedPacks: options.listAcceptedPacks ?? (async () => []),
    loadAcceptedPack: options.loadAcceptedPack ?? (async () => null),
    selectPackEvidence: options.selectPackEvidence ?? (async (binding) => ({
      ...makeSnapshot(binding.workspaceId, binding.expectedWorkspaceRevision, null),
      selectedEvidence: [],
    })),
    capturePackBrowserEvidence: options.capturePackBrowserEvidence ?? (async () => {
      throw new Error("No synthetic capture is configured for this test.");
    }),
    discardPackBrowserCapture: options.discardPackBrowserCapture ?? (async () => true),
    reviewPackBrowserEvidenceRights: options.reviewPackBrowserEvidenceRights ??
      (async () => makeReviewedFixtureEvidence()),
    getPackSendDisclosure: options.getPackSendDisclosure ?? (async () => {
      throw new Error("No Send disclosure is configured for this test.");
    }),
    savePackBrief: async (binding) => ({
      schemaVersion: 1,
      workspaceId: binding.workspaceId,
      workspaceRevision: binding.expectedWorkspaceRevision,
      candidateId: binding.candidateId,
      candidateRevision: binding.expectedCandidateRevision,
      candidateHash: binding.candidateHash,
    }),
    savePackCandidate: options.savePackCandidate ?? (async (binding) => ({
      schemaVersion: 1,
      workspaceId: binding.workspaceId,
      workspaceRevision: binding.expectedWorkspaceRevision,
      candidateId: binding.candidateId,
      candidateRevision: binding.expectedCandidateRevision,
      candidateHash: binding.candidateHash,
    })),
    startPackCreationTask: options.startPackCreationTask ?? (async (binding) => ({
      task: makeTask(makeSnapshot(binding.workspaceId, binding.expectedWorkspaceRevision, null)),
      disclosure: null,
    })),
    continuePackCreationTask: options.continuePackCreationTask ?? (async (binding, taskId) => ({
      task: makeTask(makeSnapshot(binding.workspaceId, binding.expectedWorkspaceRevision, null), {
        taskId,
        status: "running",
        pauseReason: null,
      }),
      disclosure: null,
    })),
    stopPackCreationTask: options.stopPackCreationTask ?? (async (binding, taskId) =>
      makeTask(makeSnapshot(binding.workspaceId, binding.expectedWorkspaceRevision, null), {
        taskId,
        status: "stopped",
        pauseReason: null,
      })),
    getPackLibraryAcceptanceData: options.getPackLibraryAcceptanceData ?? (async (binding) => ({
      schemaVersion: 1,
      binding,
      candidate: null,
      packageContentHash: null,
      canAccept: false,
      blockers: ["A candidate is required."],
    })),
    acceptPackLibrary: options.acceptPackLibrary ?? (async () => {
      throw new Error("No Pack acceptance is configured for this test.");
    }),
    referenceBrowser: options.referenceBrowser ?? {
      open: async () => ({ kind: "unavailable", reason: "initialization-failed" }),
      close: async () => ({ kind: "closed" }),
    } as unknown as PackCreatorOptions["api"]["referenceBrowser"],
    closePackWorkspace: options.closePackWorkspace ?? (async () => true),
    packWorkspace: {
      owner: options.packOwner ?? (async () => {
        const snapshot = await (options.getPackWorkspace?.() ?? Promise.resolve(null));
        if (!snapshot) throw new Error("The Pack workspace owner is unavailable.");
        return { workspaceId: snapshot.workspaceId, revision: snapshot.revision, ownerGeneration: 1 };
      }),
      addReference: options.addPackReference ?? (async () => "reference-ui-added"),
      references: async () => [],
    } as unknown as PackCreatorOptions["api"]["packWorkspace"],
    getPackPreviewSettings: async () => ({
      schemaVersion: 1,
      mode: "isolated",
      revision: 0,
      capability: { state: "unsupported", reason: "Synthetic unsupported host." },
      effectiveMode: null,
    }),
    setPackPreviewSandbox: async (enabled, expectedRevision) => ({
      schemaVersion: 1,
      mode: enabled ? "isolated" : "non-isolated",
      revision: expectedRevision + 1,
      capability: { state: "unsupported", reason: "Synthetic unsupported host." },
      effectiveMode: enabled ? null : "non-sandboxed",
    }),
    onPackPreviewSettingsChanged: () => () => {},
    setPackPreviewLayout: async () => undefined,
    onPackWorkspaceChanged: (listener) => {
      changeListener = listener;
      return () => {
        unsubscribeCount += 1;
        changeListener = null;
      };
    },
  };
  const getCopilotState = options.getCopilotState ?? (() => ({
    state: "failed" as const,
    ready: false,
    message: "No Copilot account is connected.",
    models: [],
    selectedModelId: "",
  }));
  const dispose = packCreatorUi.mountPackCreator(root as unknown as HTMLElement, {
    api,
    ...(options.getPackIntakeState ? { getPackIntakeState: options.getPackIntakeState } : {}),
    ...(options.getPackChatState ? { getPackChatState: options.getPackChatState } : {}),
    ...(options.onPackChatStateChange ? { onPackChatStateChange: options.onPackChatStateChange } : {}),
    ...(options.onFocusPackChat ? { onFocusPackChat: options.onFocusPackChat } : {}),
    ...(options.onBeforeCanvasEdit ? { onBeforeCanvasEdit: options.onBeforeCanvasEdit } : {}),
    ...(options.onStartPackIntake ? { onStartPackIntake: options.onStartPackIntake } : {}),
    ...(options.onOpenPackIntake ? { onOpenPackIntake: options.onOpenPackIntake } : {}),
    ...(options.onSavePackIntake ? { onSavePackIntake: options.onSavePackIntake } : {}),
    ...(options.onCancelPackIntake ? { onCancelPackIntake: options.onCancelPackIntake } : {}),
    ...(options.onAddPackIntakeReference
      ? { onAddPackIntakeReference: options.onAddPackIntakeReference }
      : {}),
    ...(options.onUpdatePackIntakeScope
      ? { onUpdatePackIntakeScope: options.onUpdatePackIntakeScope }
      : {}),
    ...(options.onCreatePackIntake ? { onCreatePackIntake: options.onCreatePackIntake } : {}),
    getCopilotState,
    refreshCopilot: async () => {},
    getDemoTarget: options.getDemoTarget ?? (() => null),
    ...(options.getPackReferences ? { getPackReferences: options.getPackReferences } : {}),
    ...(options.getPackBrowserId ? { getPackBrowserId: options.getPackBrowserId } : {}),
    addPackToDemo: options.addPackToDemo ?? (async () => {}),
    ...(options.onWorkspaceChange ? { onWorkspaceChange: options.onWorkspaceChange } : {}),
    ...(options.beforeCloseWorkspace ? { beforeCloseWorkspace: options.beforeCloseWorkspace } : {}),
    ...(options.registerExitGuard ? { registerExitGuard: options.registerExitGuard } : {}),
  });
  return {
    root,
    api,
    commands,
    dispose,
    emit(snapshot: PackWorkspaceSnapshotV1) {
      changeListener?.(snapshot);
    },
    get unsubscribeCount() {
      return unsubscribeCount;
    },
    get changeListener() {
      return changeListener;
    },
    emitIcon(snapshot: PackIconCollectionWorkspaceSnapshotV2) {
      iconChangeListener?.(snapshot);
    },
  };
}

function findById(root: MockElement, id: string): MockElement | undefined {
  return [root, ...root.descendants()].find((element) => element.id === id);
}

function findByFocus(root: MockElement, focusKey: string): MockElement | undefined {
  return root.descendants().find((element) => element.dataset.packFocus === focusKey);
}

function findButton(root: MockElement, label: string): MockElement {
  const button = root.descendants().find((element) =>
    element.tagName === "button" && element.textContent === label
  );
  assert.ok(button, `Expected a button named "${label}".`);
  return button;
}

function selectIconPackKind(root: MockElement): void {
  findButton(root, "New Pack").click();
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

function makePackIntake(
  intakeId: string,
  productName = "",
  surfaces: string[] = [],
  references: string[] = [],
  revision = 0,
): PackIntakeStateV1 {
  const state = createPackIntakeState(intakeId);
  return {
    ...state,
    revision,
    scope: { productName, surfaces, references },
  };
}

async function flushPromises(): Promise<void> {
  await new Promise<void>((resolve) => setImmediate(resolve));
}

function makePackChatState(
  workspaceId: string,
  changeSets: PackChatStateV1["changeSets"] = [],
): PackChatStateV1 {
  return { schemaVersion: 1, workspaceId, revision: 1, draft: "", messages: [], changeSets };
}

function makeAcceptedPackChange(
  workspaceId: string,
  revision: number,
  change: PackChatWorkspaceChangeV1 | PackIconChatChangeV2,
  id = "accepted-change-ui",
): PackChatStateV1["changeSets"][number] {
  return {
    changeSetId: id,
    requestId: "request-chat-ui",
    binding: {
      workspaceId,
      expectedWorkspaceRevision: revision,
      requestId: null,
      candidateId: null,
      expectedCandidateRevision: null,
      candidateHash: null,
      browserEpoch: null,
    },
    summary: "Confirmed Pack details.",
    change,
    changeHash: "d".repeat(64),
    contentHash: "d".repeat(64),
    status: "accepted",
  } as PackChatStateV1["changeSets"][number];
}

function makeAcceptedCandidateChange(
  snapshot: PackWorkspaceSnapshotV1,
  candidate: PackCandidateOutputV1,
): PackChatStateV1["changeSets"][number] {
  return {
    changeSetId: "accepted-candidate-ui",
    requestId: "request-chat-ui",
    binding: {
      workspaceId: snapshot.workspaceId,
      expectedWorkspaceRevision: snapshot.revision,
      requestId: snapshot.request?.requestId ?? null,
      candidateId: snapshot.candidate?.candidateId ?? null,
      expectedCandidateRevision: snapshot.candidate?.revision ?? null,
      candidateHash: snapshot.candidate?.contentHash ?? null,
      browserEpoch: null,
    },
    summary: "Update the candidate source.",
    candidate,
    candidateHash: "e".repeat(64),
    status: "accepted",
  } as PackChatStateV1["changeSets"][number];
}

function rendererFunctionCode(source: string, names: string[]): string {
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const declarations = file.statements.filter((statement) =>
    ts.isFunctionDeclaration(statement) && statement.name && names.includes(statement.name.text));
  assert.equal(declarations.length, names.length);
  return declarations.map((statement) => statement.getText(file)).join("\n");
}

function makeCaptureChatState(snapshot: PackWorkspaceSnapshotV1): PackChatStateV1 {
  return makePackChatState(snapshot.workspaceId, [
    makeAcceptedPackChange(snapshot.workspaceId, snapshot.revision, {
      kind: "capture-setup",
      referenceId: "reference-ui",
      surfaceId: "overview",
      profileId: "desktop",
      stateDescription: "Signed-in overview",
    }, "capture-setup-ui"),
    makeAcceptedPackChange(snapshot.workspaceId, snapshot.revision, {
      kind: "capture-rights",
      licenseText: "Local review terms",
      restrictions: ["Use within this Pack"],
      attribution: "Synthetic fixture",
    }, "capture-rights-ui"),
  ]);
}

function makeSnapshot(
  workspaceId = "workspace-ui",
  revision = 2,
  requestStatus: NonNullable<PackWorkspaceSnapshotV1["request"]>["status"] | null = "generating",
): PackWorkspaceSnapshotV1 {
  const brief: PackBriefV1 = {
    schemaVersion: 1,
    request: "Create a reusable overview surface.",
    product: { productId: "product-ui", name: "Product UI" },
    surfaces: [{ surfaceId: "overview", description: "Overview surface" }],
    tasks: [],
    sourceIds: [],
    requestedCompatibility: {
      runtime: packRuntimeProfileV1,
      renderProfiles: [{
        profileId: "desktop",
        width: 1280,
        height: 800,
        dpr: 1,
        uiScale: 100,
        theme: "light",
      }],
    },
  };
  return {
    schemaVersion: 1,
    workspaceId,
    revision,
    request: requestStatus === null ? null : {
      requestId: "request-ui",
      sessionId: null,
      modelId: "model-ui",
      status: requestStatus,
    },
    brief,
    selectedEvidence: [],
    plan: null,
    progress: [],
    candidate: null,
    runtime: packRuntimeProfileV1,
    build: null,
    preview: { schemaVersion: 1, status: "not-run" },
    findings: [],
    browser: null,
  };
}

function makeIconSnapshot(
  workspaceId = "icon-workspace-ui",
  productName = "Icon Collection",
): PackIconCollectionWorkspaceSnapshotV2 {
  return {
    schemaVersion: 2,
    kind: "icon-collection",
    workspaceId,
    revision: 0,
    brief: {
      schemaVersion: 2,
      contentType: "icon-collection",
      product: { productId: "product-icon-ui", name: productName },
      version: "1.0.0",
      intendedContents: "Reusable icon resources.",
      sourceIds: [],
    },
    sources: [],
    references: [],
    assets: [],
    candidate: null,
    creationTask: null,
    findings: [],
  };
}

function addIconAssets(
  snapshot: PackIconCollectionWorkspaceSnapshotV2,
  count: number,
): void {
  const sourceId = "source-workbench";
  snapshot.brief.sourceIds = [sourceId];
  snapshot.sources = [{
    sourceId,
    name: "Icon source",
    locator: { kind: "opaque", value: "Icon source" },
  }];
  snapshot.assets = Array.from({ length: count }, (_, index) => {
    const assetId = `asset-workbench-${index}`;
    const sha256 = index.toString(16).padStart(64, "0");
    return {
      assetId,
      name: `${index < count / 2 ? "Compute" : "Storage"}${index}.svg`,
      stableId: `${index < count / 2 ? "Compute" : "Storage"}${index}`,
      sourceId,
      mime: "image/svg+xml" as const,
      selected: true,
      rightsLicenseHash: null,
      safety: { status: "passing" as const, reason: null },
      receipt: {
        schemaVersion: 2 as const,
        evidenceId: `evidence-workbench-${index}`,
        sourceId,
        assetId,
        representation: "icon" as const,
        filePath: `icons/${index < count / 2 ? "Compute" : "Storage"}/${index}.svg`,
        byteCount: 128,
        sha256,
        locator: { kind: "opaque" as const, value: "Icon source" },
        recordedAt: "2026-11-24T00:21:11.561-08:00",
        redaction: "not-required" as const,
        review: "pending" as const,
        rights: { status: "unresolved" as const, reason: "Review source rights." },
        supplyPurposes: ["local-review"],
        provenance: { kind: "source-file" as const, sourceRevisionHash: sha256 },
      },
    };
  });
}

function makeTask(
  snapshot: PackWorkspaceSnapshotV1,
  override: Partial<PackCreationTaskV1> = {},
): PackCreationTaskV1 {
  return {
    schemaVersion: 1,
    taskId: "task-ui",
    sequence: 0,
    binding: {
      workspaceId: snapshot.workspaceId,
      expectedWorkspaceRevision: snapshot.revision,
      requestId: snapshot.request?.requestId ?? null,
      candidateId: snapshot.candidate?.candidateId ?? null,
      expectedCandidateRevision: snapshot.candidate?.revision ?? null,
      candidateHash: snapshot.candidate?.contentHash ?? null,
      browserEpoch: null,
    },
    status: "paused",
    stage: "send-review",
    pauseReason: "evidence",
    message: "Select reviewed evidence before Send.",
    lastSaved: null,
    ...override,
  };
}

function makeCandidate(snapshot: PackWorkspaceSnapshotV1): PackCandidateOutputV1 {
  return packCandidateOutputSchemaV1.parse({
    schemaVersion: 1,
    identity: {
      packId: "sample-pack",
      version: "0.1.0",
      name: "Product components",
      product: snapshot.brief.product,
    },
    compatibility: snapshot.brief.requestedCompatibility,
    components: [{
      componentId: "overview",
      name: "Overview",
      sourceEntry: "src/Overview.tsx",
      stylePaths: ["src/overview.css"],
      fixtureSchema: { type: "object", properties: {}, required: [], additionalProperties: false },
      stateSchema: { type: "object", properties: {}, required: [], additionalProperties: false },
      initialState: {},
      testFixtures: [],
      controls: [],
      targets: ["overview-root"],
      supportedStates: [{ stateId: "default", values: {} }],
      dependencies: { shells: [], tokens: [], themes: [], layouts: [] },
      evidenceIds: [],
      assetIds: [],
    }],
    files: [
      { path: "src/Overview.tsx", role: "source", content: "export default function Overview() { return <main>Source</main>; }" },
      { path: "src/overview.css", role: "style", content: "main { display: block; }" },
    ],
    selectedEvidenceIds: [],
    selectedAssetIds: [],
    findings: [],
  });
}

function withCandidate(snapshot: PackWorkspaceSnapshotV1): PackWorkspaceSnapshotV1 {
  return {
    ...snapshot,
    candidate: {
      candidateId: "candidate-ui",
      revision: 1,
      contentHash: "a".repeat(64),
      output: makeCandidate(snapshot),
    },
  };
}

function withBuiltCandidate(snapshot: PackWorkspaceSnapshotV1): PackWorkspaceSnapshotV1 {
  const hash = "c".repeat(64);
  const candidate = withCandidate(snapshot);
  return {
    ...candidate,
    build: packBuildResultSchemaV1.parse({
      schemaVersion: 1,
      binding: {
        candidateId: candidate.candidate!.candidateId,
        candidateRevision: candidate.candidate!.revision,
        candidateHash: candidate.candidate!.contentHash,
        sourceHash: hash,
        styleHash: hash,
        assetHash: hash,
        runtimeManifestHash: hash,
      },
      runtime: packRuntimeProfileV1,
      options: {
        platform: "browser",
        format: "esm",
        target: "chrome132",
        jsx: "automatic",
        production: true,
        splitting: false,
      },
      diagnostics: [],
      status: "succeeded",
      outputs: [{
        path: "dist/overview.js",
        role: "built-js",
        mime: "text/javascript",
        byteCount: 1,
        sha256: hash,
      }],
      buildHash: hash,
    }),
  };
}

function makeAcceptancePreview(
  snapshot: PackWorkspaceSnapshotV1,
  binding: PackLibraryAcceptancePreviewV1["binding"],
): PackLibraryAcceptancePreviewV1 {
  const candidate = snapshot.candidate;
  assert.ok(candidate);
  return {
    schemaVersion: 1,
    binding,
    candidate: {
      candidateId: candidate.candidateId,
      revision: candidate.revision,
      contentHash: candidate.contentHash,
    },
    packageContentHash: "b".repeat(64),
    canAccept: true,
    blockers: [],
  };
}

function makeAcceptedPackRecord(): PackLibraryRecordV1 {
  const contentHash = "b".repeat(64);
  return {
    schemaVersion: 1,
    status: "accepted",
    packId: "sample-pack",
    version: "0.1.0",
    contentHash,
    packageLocator: "sample-pack-package",
    acceptance: {
      actor: "local-author",
      authorId: "author-ui",
      acceptedAt: "2026-11-07T18:00:00.000Z",
      contentHash,
    },
    inspectedValidationHashes: [{ validationId: "validation-ui", sha256: "d".repeat(64) }],
  };
}

function makeAcceptedPackDetails(): AcceptedPackBrowserItemV1 {
  return {
    record: makeAcceptedPackRecord(),
    name: "Reusable components",
    product: { productId: "product-interface", name: "Product interface" },
    components: [{ componentId: "overview", name: "Overview" }],
  };
}

function makeReviewedFixtureEvidence(): PackEvidenceReviewItemV1 {
  const browserId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  return {
    receipt: {
      schemaVersion: 1,
      evidenceId: "evidence-ui",
      sourceId: "source-ui",
      assetId: null,
      representation: "screenshot",
      filePath: "evidence/capture.png",
      byteCount: 3,
      sha256: "e".repeat(64),
      sourceRevision: 0,
      captureRevision: 0,
      locator: { kind: "opaque", value: "synthetic fixture" },
      capturedAt: "2026-11-07T18:00:00.000Z",
      productBuild: "Synthetic fixture",
      renderProfile: null,
      redaction: "not-required",
      review: "reviewed",
      rights: {
        status: "reviewed",
        licensePath: "evidence/LICENSE.txt",
        restrictions: ["Local review only"],
        attribution: "Synthetic fixture",
        sourceRevisionHash: null,
      },
      supplyPurposes: ["local-review"],
      provenance: {
        kind: "synthetic-browser-fixture",
        workspaceId: "workspace-browser",
        workspaceRevision: 2,
        workspaceGeneration: 1,
        browserId,
        browserOwnerGeneration: 1,
        navigationGeneration: 0,
        fixtureId: "synthetic-reference",
      },
    },
    selected: false,
    modelEligible: false,
    blockers: [],
    suitability: { establishes: [], limitations: [] },
  };
}

test("icon collection scope stays editable in the Pack Canvas", async (t) => {
  const intakeState: { current: PackIntakeStateV1 | null } = { current: null };
  let captured: unknown = null;
  const harness = createMounted({
    getCopilotState: () => ({
      state: "ready",
      ready: true,
      message: "",
      models: [],
      selectedModelId: "model-live",
    }),
    getPackIntakeState: () => intakeState.current,
    onStartPackIntake: async () => {
      const intake = createPackIntakeState("intake-icon-ui", "icons");
      intake.scope.productName = "Reusable UI Resources";
      intake.scope.version = "2.0.0";
      intake.scope.intendedContents = "An icon resource collection for interface design.";
      intake.scope.references = ["https://example.com/resources"];
      intakeState.current = intake;
      return intake;
    },
    onUpdatePackIntakeScope: async (request) => {
      intakeState.current = {
        ...intakeState.current!,
        revision: request.revision + 1,
        scope: request.scope,
      };
      return intakeState.current;
    },
    onCreatePackIntake: async (request) => {
      captured = request;
      const snapshot = makeIconSnapshot("icon-workspace-ui", "Reusable UI Resources");
      snapshot.candidate = {
        candidateId: "candidate-icon-ui",
        revision: 1,
        contentHash: "a".repeat(64),
        packageContentHash: "b".repeat(64),
        status: "draft",
        output: {
          schemaVersion: 2,
          kind: "icon-collection",
          identity: {
            packId: "product-icon-ui",
            version: "1.0.0",
            name: "Reusable UI Resources",
            product: { productId: "product-icon-ui", name: "Reusable UI Resources" },
          },
          components: [],
          files: [],
          selectedEvidenceIds: ["evidence-icon-ui"],
          selectedAssetIds: ["asset-icon-ui"],
        },
        validation: [],
      };
      return snapshot;
    },
  });
  t.after(harness.dispose);
  await flushPromises();
  selectIconPackKind(harness.root);
  await flushPromises();
  assert.equal(intakeState.current?.scope.productName, "Reusable UI Resources");
  assert.match(harness.root.textContent, /Reusable UI Resources/u);
  assert.match(harness.root.textContent, /v2\.0\.0/u);
  assert.match(harness.root.textContent, /https:\/\/example\.com/u);
  findButton(harness.root, "Rename").click();
  const productEditor = findByFocus(harness.root, "pack-intake-rename")!;
  productEditor.innerText = "Updated UI Resources";
  productEditor.dispatch("input");
  findButton(harness.root, "Save name").click();
  await flushPromises();
  assert.equal(intakeState.current?.scope.productName, "Updated UI Resources");
  assert.equal(intakeState.current?.revision, 1);
  findButton(harness.root, "Build Icon Pack").click();
  await flushPromises();

  assert.deepEqual(JSON.parse(JSON.stringify(captured)), {
    intakeId: "intake-icon-ui",
    revision: 1,
  });
  assert.match(harness.root.textContent, /Reusable UI Resources/u);
  assert.doesNotMatch(harness.root.textContent, /icon-workspace-ui|product-icon-ui|b{64}/u);
});

test("icon rights review uses accepted Chat details and keeps author approval explicit", async (t) => {
  const snapshot = makeIconSnapshot();
  const assetId = "asset-icon-ui";
  const sourceId = "source-icon-ui";
  const sourceHash = "c".repeat(64);
  snapshot.brief.sourceIds = [sourceId];
  snapshot.sources = [{
    sourceId,
    name: "Source repository",
    locator: { kind: "opaque", value: "Source repository" },
  }];
  snapshot.assets = [{
    assetId,
    name: "navigation",
    sourceId,
    mime: "image/svg+xml",
    selected: true,
    rightsLicenseHash: null,
    safety: { status: "passing", reason: null },
    receipt: {
      schemaVersion: 2,
      evidenceId: "evidence-icon-ui",
      sourceId,
      assetId,
      representation: "icon",
      filePath: "icons/original/navigation.svg",
      byteCount: 1,
      sha256: sourceHash,
      locator: { kind: "opaque", value: "Source repository" },
      recordedAt: "2026-11-12T00:00:00.000Z",
      redaction: "not-required",
      review: "pending",
      rights: { status: "unresolved", reason: "Review source rights." },
      supplyPurposes: ["local-review"],
      provenance: { kind: "source-file", sourceRevisionHash: sourceHash },
    },
  }];
  const licenseText = "The source terms allow inclusion.";
  const restrictions = ["Keep attribution with the collection."];
  const attribution = "Source repository";
  let chatState = makePackChatState(snapshot.workspaceId, [
    makeAcceptedPackChange(snapshot.workspaceId, snapshot.revision, {
      kind: "review-rights",
      assetId,
      licenseText,
      restrictions,
      attribution,
    }),
  ]);
  let captured: unknown = null;
  const updatedLicense = "Updated source terms allow inclusion.";
  const harness = createMounted({
    getPackIconCollection: async () => snapshot,
    getPackChatState: () => chatState,
    onPackChatStateChange: (state) => { chatState = state; },
    updatePackChatFromCanvas: async (request) => {
      const accepted = makeAcceptedPackChange(
        snapshot.workspaceId,
        snapshot.revision,
        request.change,
        "canvas-rights-ui",
      );
      chatState = { ...chatState, revision: chatState.revision + 1, changeSets: [...chatState.changeSets, accepted] };
      return chatState;
    },
    reviewPackIconRights: async (request) => {
      captured = request;
      return snapshot;
    },
  });
  t.after(harness.dispose);
  await flushPromises();

  assert.equal(harness.root.descendants().some((element) =>
    element.tagName === "button" && element.textContent === "Record review for navigation"), false);
  findButton(harness.root, "Review rights").click();
  assert.match(harness.root.textContent, /License: The source terms allow inclusion/u);
  assert.equal(harness.root.querySelectorAll("textarea").length, 0);
  assert.equal(harness.root.querySelectorAll("select").length, 0);
  findButton(harness.root, "Confirm source rights").click();
  await flushPromises();
  assert.deepEqual(JSON.parse(JSON.stringify(captured)), {
    binding: {
      workspaceId: "icon-workspace-ui",
      expectedWorkspaceRevision: 0,
      requestId: null,
      candidateId: null,
      expectedCandidateRevision: null,
      candidateHash: null,
      browserEpoch: null,
    },
    assetId,
    contentReviewed: true,
    licenseText,
    restrictions,
    attribution,
    allowPackAsset: true,
  });
});

test("source rights cards apply only their exact proposal asset IDs", async (t) => {
  const snapshot = makeIconSnapshot("icon-proposal-rights");
  addIconAssets(snapshot, 3);
  const [first, second, third] = snapshot.assets;
  assert.ok(first && second && third);
  const groupRequests: Array<{ assetIds: string[]; licenseText: string }> = [];
  const firstRights = {
    kind: "review-rights" as const,
    assetId: first.assetId,
    licenseText: "Terms for compute icons.",
    restrictions: ["Keep source attribution."],
    attribution: "Compute source",
  };
  const secondRights = {
    ...firstRights,
    assetId: second.assetId,
  };
  const thirdRights = {
    kind: "review-rights" as const,
    assetId: third.assetId,
    licenseText: "Terms for storage icons.",
    restrictions: ["Internal Pack use."],
    attribution: "Storage source",
  };
  const chatState = makePackChatState(snapshot.workspaceId, [
    makeAcceptedPackChange(snapshot.workspaceId, snapshot.revision, firstRights, "rights-one"),
    makeAcceptedPackChange(snapshot.workspaceId, snapshot.revision, secondRights, "rights-two"),
    makeAcceptedPackChange(snapshot.workspaceId, snapshot.revision, thirdRights, "rights-three"),
  ]);
  const mounted = createMounted({
    getPackIconCollection: async () => snapshot,
    getPackChatState: () => chatState,
    reviewPackIconRightsGroup: async (request) => {
      groupRequests.push({
        assetIds: request.assetIds,
        licenseText: request.licenseText,
      });
      return snapshot;
    },
  });
  t.after(mounted.dispose);
  await flushPromises();

  findButton(mounted.root, "Review rights").click();
  mounted.emitIcon({
    ...snapshot,
    revision: 1,
    assets: snapshot.assets.map((asset, index) => ({
      ...asset,
      selected: index === 1,
    })),
  });
  await flushPromises();
  const cards = mounted.root.descendants().filter((element) =>
    element.className.split(/\s+/u).includes("pack-source-rights-card"));
  assert.equal(cards.length, 2);
  const computeCard = cards.find((card) =>
    card.textContent.includes("Terms for compute icons."));
  assert.ok(computeCard);
  const confirm = computeCard.descendants().find((element) =>
    element.tagName === "button" && element.textContent === "Confirm source rights");
  confirm?.click();
  await flushPromises();

  assert.deepEqual(JSON.parse(JSON.stringify(groupRequests)), [{
    assetIds: [first.assetId, second.assetId],
    licenseText: "Terms for compute icons.",
  }]);
  assert.ok(!groupRequests[0]?.assetIds.includes(third.assetId));
});

test("Pack choice and standalone change clicks require their rendered content hash", async () => {
  const renderer = await readFile(path.join(process.cwd(), "src", "renderer", "index.ts"), "utf8");
  const choiceCode = rendererFunctionCode(renderer, [
    "packChoiceOwner",
    "resolvePackChoice",
  ]);
  const calls: unknown[] = [];
  const card = {
    choiceId: "choice-content-hash",
    requestId: "request-content-hash",
    question: "Apply the proposed Pack change?",
    details: [],
    contentHash: "f".repeat(64),
    options: [
      { optionId: "apply", label: "Apply", effect: "approve-change" as const },
      { optionId: "skip", label: "Skip", effect: "skip" as const },
    ],
    changeSetId: "change-content-hash",
    status: "pending" as const,
    owner: { kind: "pack-intake" as const, intakeId: "intake-content-hash", revision: 0 },
  };
  const context = {
    packChoiceResolutionInFlight: false,
    packChatBusy: false,
    packIntakeRequestActive: false,
    packChatRequestActive: false,
    failedPackChoiceIds: new Set<string>(),
    packIntakeState: { intakeId: "intake-content-hash", revision: 0 },
    packChatWorkspaceSnapshot: null,
    packChatState: null,
    packChatRequestId: null,
    packChatRequestBinding: null,
    packIntakeRequestId: null,
    packChoiceActiveRequestId: null,
    packChoiceFocusId: null,
    packChatNotice: "",
    startPackChatActivityTracking: () => {},
    renderChatPanel: () => {},
    applyPackChoiceResult: () => {},
    focusPackRightsReview: () => false,
    focusResolvedPackChoice: () => {},
    refreshPackChoiceStateAfterError: async () => {},
    packChatWorkspaceBinding: () => ({}),
    window: {
      demoCreator: {
        resolvePackChoice: async (request: unknown) => {
          calls.push(request);
          return {
            kind: "pack-intake",
            state: {
              intakeId: "intake-content-hash",
              revision: 1,
              draft: "",
            },
            activeRequestId: null,
          };
        },
      },
    },
  };
  runInNewContext(
    `${ts.transpileModule(choiceCode, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
    }).outputText}; globalThis.resolveChoice = resolvePackChoice;`,
    context,
  );
  const helpers = context as typeof context & {
    resolveChoice(choice: typeof card, optionId: string): Promise<void>;
  };
  await helpers.resolveChoice(card, "apply");
  assert.equal((calls[0] as { contentHash?: string }).contentHash, "f".repeat(64));

  calls.length = 0;
  context.packChoiceResolutionInFlight = false;
  context.packIntakeRequestActive = false;
  await helpers.resolveChoice({ ...card, contentHash: "" }, "apply");
  assert.equal(calls.length, 0);
  assert.equal(context.failedPackChoiceIds.has(card.choiceId), true);

  const changeSetCalls: Array<{ action: string; request: { contentHash?: string } }> = [];
  activeDocument = new MockDocument();
  const changeSetCode = rendererFunctionCode(renderer, ["renderPackChatChangeSet"]);
  const standalone = {
    changeSetId: "standalone-content-hash",
    requestId: "request-standalone",
    binding: {
      workspaceId: "workspace-standalone",
      expectedWorkspaceRevision: 1,
      requestId: null,
      candidateId: null,
      expectedCandidateRevision: null,
      candidateHash: null,
      browserEpoch: null,
    },
    summary: "Update the Pack brief.",
    change: {
      kind: "update-brief",
      sourceLabel: "Iconcloud",
      version: "1.0.0",
      intendedContents: "Icons",
      references: [],
    },
    changeHash: "a".repeat(64),
    contentHash: "a".repeat(64),
    status: "proposed",
  };
  const changeContext = {
    document: activeDocument,
    CSS: { escape: (value: string) => value },
    packChatWorkspaceSnapshot: { workspaceId: "workspace-standalone" },
    packChatState: {
      messages: [],
      changeSets: [standalone],
    },
    packChatWorkspaceBinding: () => standalone.binding,
    packChatBusy: false,
    packChatRequestActive: false,
    packBusy: false,
    chatMessageInput: { value: "" },
    composerValueBeforeInput: "",
    resizeChatComposer: () => {},
    preparePackChatMessage: () => {},
    run: async (action: () => Promise<void> | void) => action(),
    updatePackChatChangeSet: (request: { contentHash?: string }, action: string) => {
      changeSetCalls.push({ action, request });
    },
    textElement: (tagName: string, text: string, className = "") => {
      const element = activeDocument.createElement(tagName);
      element.textContent = text;
      element.className = className;
      return element;
    },
    button: (label: string, action: () => void) => {
      const element = activeDocument.createElement("button");
      element.textContent = label;
      element.addEventListener("click", action as MockListener);
      return element;
    },
  };
  runInNewContext(
    `${ts.transpileModule(changeSetCode, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
    }).outputText}; globalThis.renderChangeSet = renderPackChatChangeSet;`,
    changeContext,
  );
  const renderChangeSet = (changeContext as typeof changeContext & {
    renderChangeSet(changeSet: typeof standalone): MockElement;
  }).renderChangeSet;
  const validCard = renderChangeSet(standalone);
  findButton(validCard, "Accept change").click();
  await flushPromises();
  assert.equal(changeSetCalls[0]?.request.contentHash, "a".repeat(64));

  changeSetCalls.length = 0;
  const staleCard = renderChangeSet({ ...standalone, contentHash: "" });
  assert.equal(staleCard.className.includes("chat-proposal-summary-stale"), true);
  assert.ok(findButton(staleCard, "Retry in Chat"));
  assert.equal(changeSetCalls.length, 0);
});

test("built draft icons open packaged preview while library acceptance stays disabled", async (t) => {
  const initial = makeIconSnapshot();
  const assetId = "asset-packaged-preview-ui";
  const sourceId = "source-packaged-preview-ui";
  initial.brief.sourceIds = [sourceId];
  initial.sources = [{
    sourceId,
    name: "Source repository",
    locator: { kind: "opaque", value: "Source repository" },
  }];
  initial.assets = [{
    assetId,
    name: "navigation",
    sourceId,
    mime: "image/svg+xml",
    selected: true,
    rightsLicenseHash: null,
    safety: { status: "passing", reason: null },
    receipt: {
      schemaVersion: 2,
      evidenceId: "evidence-packaged-preview-ui",
      sourceId,
      assetId,
      representation: "icon",
      filePath: "icons/original/navigation.svg",
      byteCount: 1,
      sha256: "a".repeat(64),
      locator: { kind: "opaque", value: "Source repository" },
      recordedAt: "2026-11-23T11:22:28.325-08:00",
      redaction: "not-required",
      review: "pending",
      rights: { status: "unresolved", reason: "Review source rights." },
      supplyPurposes: ["local-review"],
      provenance: { kind: "source-file", sourceRevisionHash: "a".repeat(64) },
    },
  }];
  const previewRequests: Array<{ variant: string; assetId: string }> = [];
  let accepted = 0;
  const harness = createMounted({
    getPackIconCollection: async () => initial,
    previewPackIcon: async (request) => {
      previewRequests.push({ variant: request.variant, assetId: request.assetId });
      return {
        handleId: "00000000-0000-4000-8000-000000000001",
        mime: "image/png",
        byteCount: 1,
      };
    },
    readPackIconPreview: async () => ({
      handleId: "00000000-0000-4000-8000-000000000001",
      mime: "image/png",
      bytes: Uint8Array.of(1),
    }),
    acceptPackIconCollection: async () => {
      accepted++;
      throw new Error("Draft acceptance should stay disabled.");
    },
  });
  t.after(harness.dispose);
  (rendererContext.window as { setTimeout?: (callback: () => void) => number }).setTimeout =
    (callback) => {
      callback();
      return 0;
    };
  await flushPromises();
  assert.equal(harness.root.descendants().some((element) =>
    element.tagName === "button" && element.textContent === "Preview packaged icon"), false);

  const built = {
    ...initial,
    revision: 1,
    candidate: {
      candidateId: "candidate-packaged-preview-ui",
      revision: 1,
      contentHash: "b".repeat(64),
      packageContentHash: "c".repeat(64),
      status: "draft" as const,
      output: {
        schemaVersion: 2 as const,
        kind: "icon-collection" as const,
        identity: {
          packId: "icon-pack-preview",
          version: "1.0.0",
          name: "Icon Collection",
          product: initial.brief.product,
        },
        components: [],
        files: [],
        selectedEvidenceIds: ["evidence-packaged-preview-ui"],
        selectedAssetIds: [assetId],
      },
      validation: [],
    },
  } satisfies PackIconCollectionWorkspaceSnapshotV2;
  harness.emitIcon(built);
  await flushPromises();
  await flushPromises();

  assert.deepEqual(previewRequests.filter((request) => request.variant === "packaged"),
    [{ variant: "packaged", assetId }]);
  const inspect = harness.root.descendants().find((element) =>
    element.tagName === "button" && element.getAttribute("aria-label") === "Inspect navigation");
  assert.ok(inspect);
  inspect.click();
  const previewButton = findButton(harness.root, "Packaged");
  assert.equal(previewRequests.filter((request) =>
    request.variant === "packaged" && request.assetId === assetId).length, 2);
  assert.equal(previewButton.disabled, true);
  const acceptance = findButton(
    harness.root,
    "Accept to library",
  );
  assert.equal(acceptance.disabled, true);
  acceptance.click();
  assert.equal(accepted, 0);
});

test("icon file intake uses the accepted Chat source before opening the host picker", async (t) => {
  const snapshot = makeIconSnapshot();
  let chatState = makePackChatState(snapshot.workspaceId, [
    makeAcceptedPackChange(snapshot.workspaceId, snapshot.revision, {
      kind: "set-source-label",
      sourceLabel: "Source repository",
    }),
  ]);
  let requests = 0;
  const canvasEdits: Parameters<PackCreatorOptions["api"]["updatePackChatFromCanvas"]>[0][] = [];
  let requestRunning = true;
  const harness = createMounted({
    getPackIconCollection: async () => snapshot,
    getPackChatState: () => chatState,
    onPackChatStateChange: (state) => { chatState = state; },
    onBeforeCanvasEdit: async () => { requestRunning = false; },
    updatePackChatFromCanvas: async (request) => {
      canvasEdits.push(request);
      const accepted = makeAcceptedPackChange(
        snapshot.workspaceId,
        snapshot.revision,
        request.change,
        "canvas-source-ui",
      );
      chatState = { ...chatState, revision: chatState.revision + 1, changeSets: [...chatState.changeSets, accepted] };
      return chatState;
    },
    addPackIconFiles: async (request) => {
      requests++;
      assert.equal(request.sourceLabel, "First-party icon set");
      return snapshot;
    },
  });

  t.after(harness.dispose);
  await flushPromises();

  const source = findByFocus(harness.root, "icon-source-label")!;
  assert.equal(source.innerText, "Source repository");
  assert.equal(findByFocus(harness.root, "icon-brief-version")?.innerText, "1.0.0");
  assert.equal(findByFocus(harness.root, "icon-brief-intended-contents")?.innerText,
    "Reusable icon resources.");
  source.innerText = "First-party icon set";
  source.dispatch("input");
  assert.equal(requestRunning, false);
  source.dispatch("blur");
  await flushPromises();
  assert.equal(canvasEdits[0]?.change.kind, "update-brief");
  if (canvasEdits[0]?.change.kind === "update-brief") {
    assert.equal(canvasEdits[0].change.sourceLabel, "First-party icon set");
  }
  assert.equal(findByFocus(harness.root, "icon-source-label")?.innerText, "First-party icon set");

  const choose = findButton(harness.root, "Choose icon files");
  assert.equal(choose.disabled, false);
  assert.equal(harness.root.descendants().some((element) =>
    element.tagName === "button" && element.textContent === "Apply source"), false);
  assert.match(harness.root.textContent, /Source: First-party icon set/u);
  assert.doesNotMatch(harness.root.textContent, /Stage 1 of 4 · Add original icon files/u);
  assert.match(harness.root.textContent, /Add icons from your device/u);
  choose.click();
  await flushPromises();

  assert.equal(requests, 1);
  assert.match(harness.root.textContent, /No files selected\. The draft is unchanged\./u);
});

test("icon browser handoff shows discovery without local intake staging", async (t) => {
  const snapshot = makeIconSnapshot();
  snapshot.references = [
    { referenceId: "reference-iconcloud", url: "https://iconcloud.design/" },
  ];
  snapshot.discoveredInventory = {
    pageUrl: "https://iconcloud.design/",
    inventoryHash: "1".repeat(64),
    totalCount: 1466,
    uniqueContentCount: 1466,
    expectedTotal: 1470,
    countGap: 4,
    partial: true,
    unresolvedTargets: [],
    discoveredAt: "2026-11-24T00:21:11.561-08:00",
  };
  const mounted = createMounted({ getPackIconCollection: async () => snapshot });
  t.after(mounted.dispose);
  await flushPromises();
  assert.match(mounted.root.textContent, /Awaiting download approval/u);
  assert.match(mounted.root.textContent, /1,466 icons found/u);
  assert.match(mounted.root.textContent, /4 missing from the expected 1470 icons/u);
  assert.doesNotMatch(mounted.root.textContent, /Stage 1 of 4/u);
  });

test("icon references render once after URL normalization", async (t) => {
  const snapshot = makeIconSnapshot();
  snapshot.references = [
    { referenceId: "reference-one", url: "https://iconcloud.design/" },
    { referenceId: "reference-two", url: "https://iconcloud.design" },
  ];
  const mounted = createMounted({ getPackIconCollection: async () => snapshot });
  t.after(mounted.dispose);
  await flushPromises();
  const chips = mounted.root.descendants().filter((element) =>
    element.className.split(/\s+/u).includes("pack-reference-chip"));
  assert.equal(chips.length, 1, chips.map((chip) => chip.textContent).join("|"));
  });

test("intake Scope deduplicates one source origin and preserves exact URLs", async (t) => {
  let intake = makePackIntake(
    "intake-shared-origin",
    "Iconcloud icons",
    [],
    [
      "https://iconcloud.design/icons/compute",
      "https://iconcloud.design/icons/storage",
      "https://images.example.test/originals",
    ],
  );
  let savedScope: PackIntakeScopeV1 | null = null;
  const mounted = createMounted({
    getPackIntakeState: () => intake,
    onUpdatePackIntakeScope: async (request) => {
      savedScope = request.scope;
      intake = { ...intake, revision: request.revision + 1, scope: request.scope };
      return intake;
    },
  });
  t.after(mounted.dispose);
  await flushPromises();
  mounted.dispose.openIntake();
  await flushPromises();

  const chips = mounted.root.descendants().filter((element) =>
    element.className.split(/\s+/u).includes("pack-removable-chip"));
  const hostChips = chips.filter((chip) =>
    chip.textContent.includes("iconcloud.design"));
  assert.equal(hostChips.length, 1, hostChips.map((chip) =>
    `${chip.textContent}:${chip.children[0]?.getAttribute("aria-label") ?? ""}`).join("|"));
  assert.match(hostChips[0]!.children[0]!.getAttribute("aria-label") ?? "",
    /2 source pages/u);
  const remove = hostChips[0]!.children.find((child) =>
    child.tagName === "button" && child.textContent === "×");
  remove?.click();
  await flushPromises();
  assert.deepEqual(JSON.parse(JSON.stringify(savedScope))?.references, [
    "https://images.example.test/originals",
  ]);
});

test("icon search retains its DOM node and focus through progress snapshots", async (t) => {
  let snapshot = makeIconSnapshot();
  addIconAssets(snapshot, 6);
  const mounted = createMounted({ getPackIconCollection: async () => snapshot });
  t.after(mounted.dispose);
  await flushPromises();
  const search = findByFocus(mounted.root, "icon-search")!;
  search.focus();
  search.value = "Compute";
  search.setSelectionRange(7, 7);
  search.dispatch("input");
  assert.equal(findByFocus(mounted.root, "icon-search"), search);
  assert.equal(activeDocument.activeElement, search);
  snapshot = {
    ...snapshot,
    revision: 1,
    intakeProgress: { acquired: 2, total: 6, sourceLabel: "Icon source" },
  };
  mounted.emitIcon(snapshot);
  await flushPromises();
  assert.equal(findByFocus(mounted.root, "icon-search"), search);
  assert.equal(activeDocument.activeElement, search);
  assert.deepEqual([search.selectionStart, search.selectionEnd], [7, 7]);
  });

test("idle icon Canvas collapses the review column and rights open on demand", async (t) => {
  const snapshot = makeIconSnapshot();
  addIconAssets(snapshot, 3);
  let groupRequest: unknown = null;
  const mounted = createMounted({
    getPackIconCollection: async () => snapshot,
    reviewPackIconRights: async (request) => {
      groupRequest = request;
      return snapshot;
    },
    reviewPackIconRightsGroup: async (request) => {
      groupRequest = request;
      return snapshot;
    },
  });
  t.after(mounted.dispose);
  await flushPromises();
  const review = mounted.root.descendants().find((element) =>
    element.className.split(/\s+/u).includes("pack-review-column"));
  assert.ok(review);
  assert.equal(review.hidden, true);
  findButton(mounted.root, "Review rights").click();
  assert.match(mounted.root.textContent, /Rights review/u);
  assert.match(mounted.root.textContent, /Ask in Chat/u);
  assert.match(mounted.root.textContent, /Update in Chat/u);
  assert.equal(mounted.root.querySelectorAll("textarea").length, 0);
  assert.equal(mounted.root.querySelectorAll("input[type='checkbox']").length, 3);
  });

test("draft preview build stays enabled while icon rights are unresolved", async (t) => {
  const snapshot = makeIconSnapshot();
  addIconAssets(snapshot, 2);
  let starts = 0;
  const mounted = createMounted({
    getPackIconCollection: async () => snapshot,
    startPackIconCreationTask: async () => {
      starts++;
      return { ...snapshot, creationTask: null };
    },
  });
  t.after(mounted.dispose);
  await flushPromises();
  const build = findButton(mounted.root, "Build draft preview");
  assert.equal(build.disabled, false);
  build.click();
  await flushPromises();
  assert.equal(starts, 1);
  });

test("icon scope conflicts preserve the focused editor and keep one proposal slot", async (t) => {
  const snapshot = makeIconSnapshot("icon-conflict-focused");
  let chatState = makePackChatState(snapshot.workspaceId, [
    makeAcceptedPackChange(snapshot.workspaceId, snapshot.revision, {
      kind: "update-brief",
      sourceLabel: "Original source",
      version: "1.0.0",
      intendedContents: "Original contents",
      references: [],
    }, "brief-original"),
  ]);
  const proposed = {
    ...makeAcceptedPackChange(snapshot.workspaceId, snapshot.revision, {
      kind: "update-brief",
      sourceLabel: "Proposed source",
      version: "2.0.0",
      intendedContents: "Proposed contents",
      references: [],
    }, "brief-proposal"),
    status: "proposed" as const,
  };
  const mounted = createMounted({
    getPackIconCollection: async () => snapshot,
    getPackChatState: () => chatState,
  });
  t.after(mounted.dispose);
  await flushPromises();

  const editor = findByFocus(mounted.root, "icon-source-label")!;
  editor.focus();
  editor.innerText = "Canvas draft";
  editor.setSelectionRange(2, 6);
  editor.dispatch("input");
  chatState = makePackChatState(snapshot.workspaceId, [
    makeAcceptedPackChange(snapshot.workspaceId, snapshot.revision + 1, {
      kind: "update-brief",
      sourceLabel: "Newest Chat source",
      version: "1.0.0",
      intendedContents: "Original contents",
      references: [],
    }, "brief-newest"),
    proposed,
  ]);
  mounted.emitIcon({ ...snapshot, revision: snapshot.revision + 1 });
  await flushPromises();

  assert.equal(findByFocus(mounted.root, "icon-source-label"), editor);
  assert.equal(activeDocument.activeElement, editor);
  assert.equal(editor.innerText, "Canvas draft");
  assert.deepEqual([editor.selectionStart, editor.selectionEnd], [2, 6]);
  assert.match(mounted.root.textContent, /Pack Chat: Newest Chat source/u);
  assert.equal(mounted.root.descendants().filter((element) =>
    element.tagName === "button" && element.textContent === "Accept change").length, 1);

  mounted.dispose.refresh();
  assert.equal(mounted.root.descendants().filter((element) =>
    element.tagName === "button" && element.textContent === "Accept change").length, 1);
  findButton(mounted.root, "Use Pack Chat value").click();
  assert.equal(findByFocus(mounted.root, "icon-source-label")?.innerText, "Newest Chat source");
  assert.equal(findButton(mounted.root, "Accept change").disabled, false);
});

test("late original previews cannot replace an auto-opened packaged preview", async (t) => {
  const initial = makeIconSnapshot("icon-preview-race");
  addIconAssets(initial, 1);
  const originalRead = deferred<{
    handleId: string;
    mime: string;
    bytes: Uint8Array;
  }>();
  const packagedRead = deferred<{
    handleId: string;
    mime: string;
    bytes: Uint8Array;
  }>();
  const previewRequests: string[] = [];
  const packagedHandles = new Set<string>();
  let handle = 0;
  const mounted = createMounted({
    getPackIconCollection: async () => initial,
    previewPackIcon: async (request) => {
      previewRequests.push(request.variant);
      handle += 1;
      const handleId = `00000000-0000-4000-8000-00000000000${handle}`;
      if (request.variant === "packaged") packagedHandles.add(handleId);
      return {
        handleId,
        mime: "image/png",
        byteCount: 1,
      };
    },
    readPackIconPreview: async ({ handleId }) => {
      if (packagedHandles.has(handleId)) return packagedRead.promise;
      if (handleId.endsWith("1")) return originalRead.promise;
      return { handleId, mime: "image/png", bytes: Uint8Array.of(2) };
    },
  });
  t.after(mounted.dispose);
  (rendererContext.window as { setTimeout?: (callback: () => void) => number }).setTimeout =
    (callback) => { callback(); return 0; };
  await flushPromises();

  mounted.root.descendants().find((element) =>
    element.tagName === "button" &&
    element.getAttribute("aria-label") === "Inspect Compute0")!.click();
  const built = {
    ...initial,
    revision: 1,
    candidate: {
      candidateId: "candidate-preview-race",
      revision: 1,
      contentHash: "b".repeat(64),
      packageContentHash: "c".repeat(64),
      status: "draft" as const,
      output: {
        schemaVersion: 2 as const,
        kind: "icon-collection" as const,
        identity: {
          packId: "icon-preview-race",
          version: "1.0.0",
          name: "Icons",
          product: initial.brief.product,
        },
        components: [],
        files: [],
        selectedEvidenceIds: [],
        selectedAssetIds: [initial.assets[0]!.assetId],
      },
      validation: [],
    },
  } satisfies PackIconCollectionWorkspaceSnapshotV2;
  mounted.emitIcon(built);
  await flushPromises();
  const loadingImages = mounted.root.descendants().filter((element) =>
    element.tagName === "img" && element.parentElement?.className === "pack-icon-cue-preview");
  assert.equal(loadingImages.length, 3);
  assert.ok(loadingImages.every((image) =>
    !(image as MockElement & { src?: string }).src));
  packagedRead.resolve({
    handleId: "packaged-preview",
    mime: "image/png",
    bytes: Uint8Array.of(2),
  });
  originalRead.resolve({
    handleId: "00000000-0000-4000-8000-000000000001",
    mime: "image/png",
    bytes: Uint8Array.of(1),
  });
  await flushPromises();
  await flushPromises();

  assert.equal(previewRequests.at(-1), "packaged");
  assert.equal(previewRequests.includes("original"), true);
  const inspectorImages = mounted.root.descendants().filter((element) =>
    element.tagName === "img" && element.parentElement?.className === "pack-icon-cue-preview");
  assert.equal(inspectorImages.length, 3);
  assert.ok(inspectorImages.every((image) =>
    (image as MockElement & { src: string }).src === "data:image/png;base64,Ag=="));
});

test("workspace switch resets icon state and thumbnail cache stays bounded", async (t) => {
  const first = makeIconSnapshot("icon-workspace-first");
  addIconAssets(first, 3);
  (first.assets[0] as PackIconCollectionWorkspaceSnapshotV2["assets"][number] &
    { category: string }).category = "Compute";
  const mounted = createMounted({ getPackIconCollection: async () => first });
  t.after(mounted.dispose);
  await flushPromises();

  const search = findByFocus(mounted.root, "icon-search")!;
  search.value = "Compute";
  search.dispatch("input");
  mounted.root.descendants().find((element) =>
    element.tagName === "button" && element.textContent === "Compute 2")?.click();
  assert.equal(findByFocus(mounted.root, "icon-search")?.value, "Compute");
  assert.match(mounted.root.textContent, /Compute 2/u);

  const second = makeIconSnapshot("icon-workspace-second");
  addIconAssets(second, 1);
  mounted.dispose.openWorkspace(second);
  await flushPromises();
  assert.equal(findByFocus(mounted.root, "icon-search")?.value, "");
  assert.doesNotMatch(mounted.root.textContent, /Compute 2|icon-workspace-first/u);

  const cache = new Map<string, string>();
  for (let index = 0; index < 250; index++) {
    packCreatorUi.setBoundedLruEntry(
      cache,
      `asset-${index}`,
      `url-${index}`,
      packCreatorUi.PACK_ICON_THUMBNAIL_CACHE_LIMIT,
      () => false,
    );
  }
  assert.equal(cache.size, packCreatorUi.PACK_ICON_THUMBNAIL_CACHE_LIMIT);
  assert.equal(cache.has("asset-0"), false);
});

test("multi-source rights review narrows by source and icon tiles retain checkbox focus", async (t) => {
  const snapshot = makeIconSnapshot("icon-rights-sources");
  addIconAssets(snapshot, 2);
  snapshot.sources = [
    { sourceId: "source-one", name: "First source", locator: { kind: "public-url", value: "https://one.example/" } },
    { sourceId: "source-two", name: "Second source", locator: { kind: "public-url", value: "https://two.example/" } },
  ];
  snapshot.assets[0]!.sourceId = "source-one";
  snapshot.assets[1]!.sourceId = "source-two";
  let groupSaves = 0;
  const mounted = createMounted({
    getPackIconCollection: async () => snapshot,
    getPackIntakeState: () => makePackIntake("icon-intake-retry"),
    onCreatePackIntake: async () => snapshot,
    reviewPackIconRightsGroup: async () => { groupSaves += 1; return snapshot; },
  });
  t.after(mounted.dispose);
  await flushPromises();

  const checkbox = findByFocus(mounted.root, `icon-select:${snapshot.assets[0]!.assetId}`)!;
  checkbox.focus();
  mounted.emitIcon({ ...snapshot, revision: 1, intakeProgress: { acquired: 1, total: 2, sourceLabel: "Source" } });
  await flushPromises();
  assert.equal(findByFocus(mounted.root, `icon-select:${snapshot.assets[0]!.assetId}`), checkbox);
  assert.equal(activeDocument.activeElement, checkbox);
  assert.ok(findButton(mounted.root, "Retry saving Pack Chat"));

  findButton(mounted.root, "Review rights").click();
  assert.match(mounted.root.textContent, /Compute0/u);
  assert.match(mounted.root.textContent, /Storage1/u);
  assert.match(mounted.root.textContent, /First source/u);
  assert.match(mounted.root.textContent, /Second source/u);
  assert.equal(mounted.root.descendants().filter((element) =>
    element.tagName === "button" && element.textContent === "Ask in Chat").length, 2);
  assert.equal(mounted.root.querySelectorAll("textarea").length, 0);
  assert.equal(groupSaves, 0);
});

test("large group rights lists keep the inputs reachable after twenty names", async (t) => {
  const snapshot = makeIconSnapshot("icon-rights-large-group");
  addIconAssets(snapshot, 25);
  const mounted = createMounted({
    getPackIconCollection: async () => snapshot,
  });
  t.after(mounted.dispose);
  await flushPromises();

  findButton(mounted.root, "Review rights").click();
  const coverage = mounted.root.descendants().find((element) =>
    element.className.split(/\s+/u).includes("pack-icon-rights-coverage"));
  assert.ok(coverage);
  const directList = coverage.children.find((element) => element.tagName === "ul");
  assert.equal(directList?.children.filter((element) => element.tagName === "li").length, 20);
  const remaining = coverage.descendants().find((element) =>
    element.tagName === "summary" && element.textContent === "Show remaining 5 icons");
  assert.ok(remaining);
  assert.ok(coverage.querySelector("details"));
  assert.equal(mounted.root.querySelectorAll("textarea").length, 0);
  assert.ok(findButton(mounted.root, "Ask in Chat"));
});


test("workspace bindings use the current workspace and request revision", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(packCreatorUi.packWorkspaceBinding(makeSnapshot()))), {
    workspaceId: "workspace-ui",
    expectedWorkspaceRevision: 2,
    requestId: "request-ui",
    candidateId: null,
    expectedCandidateRevision: null,
    candidateHash: null,
    browserEpoch: null,
  });
});

test("snapshot updates cannot replace a newer or different workspace", () => {
  const current = makeSnapshot("workspace-ui", 4);
  assert.equal(packCreatorUi.canReplacePackWorkspaceSnapshot(current, makeSnapshot("workspace-ui", 5)), true);
  assert.equal(packCreatorUi.canReplacePackWorkspaceSnapshot(current, makeSnapshot("workspace-ui", 3)), false);
  assert.equal(packCreatorUi.canReplacePackWorkspaceSnapshot(current, makeSnapshot("workspace-other", 5)), false);
});

test("same-revision snapshots keep newer creation-task activity and reject stale activity", () => {
  const base = makeSnapshot("workspace-task", 4, null);
  const running = makeTask(base, {
    status: "running",
    stage: "saving-brief",
    pauseReason: null,
    message: "Saving the brief.",
  });
  const paused = { ...running, sequence: 1, status: "paused" as const, stage: "send-review" as const };
  const current = { ...base, creationTask: paused };

  assert.equal(packCreatorUi.canReplacePackWorkspaceSnapshot(base, { ...base, creationTask: running }), true);
  assert.equal(packCreatorUi.canReplacePackWorkspaceSnapshot(current, { ...base, creationTask: running }), false);
  assert.equal(packCreatorUi.canReplacePackWorkspaceSnapshot(current, {
    ...base,
    creationTask: { ...paused, sequence: 2 },
  }), true);
});

test("late operations cannot update a workspace after its generation changes", () => {
  const operation = { generation: 7, workspaceId: "workspace-ui" };
  assert.equal(packCreatorUi.isCurrentPackWorkspaceOperation(operation, 7, "workspace-ui"), true);
  assert.equal(packCreatorUi.isCurrentPackWorkspaceOperation(operation, 8, "workspace-ui"), false);
  assert.equal(packCreatorUi.isCurrentPackWorkspaceOperation(operation, 7, "workspace-other"), false);
});

test("preview status reports the actual workspace state without claiming execution", () => {
  assert.equal(packPreviewStatusText("not-run"), "Preview has not run.");
  assert.equal(packPreviewStatusText("blocked"), "Preview is blocked.");
  assert.equal(packPreviewStatusText("ready"), "The workspace reports that preview is ready.");
  assert.equal(packPreviewExecutionModeText(makeSnapshot().preview), "Execution mode: not assigned.");
  const nonSandboxed = packPreviewStateSchemaV1.parse({
    schemaVersion: 1,
    status: "initializing",
    binding: {
      workspaceId: "workspace-ui", workspaceRevision: 1, requestId: "request-ui",
      candidateId: "candidate-ui", candidateRevision: 1, candidateHash: "a".repeat(64),
      buildHash: "b".repeat(64), epoch: 1,
    },
    findings: [],
    effectiveMode: "non-sandboxed",
    preferenceRevision: 2,
  });
  assert.equal(
    packPreviewExecutionModeText(nonSandboxed),
    "Execution mode: non-isolated.",
  );
  assert.equal(packPreviewExecutionModeText(packPreviewStateSchemaV1.parse({
    ...nonSandboxed,
  effectiveMode: "split-sandboxed",
  })), "Execution mode: MXC build worker; Chromium-sandboxed renderer outside MXC.");
});

test("Pack preview controls share the current-session mode and show the warning only when selected", async (t) => {
  const previousDocument = globalThis.document;
  activeDocument = new MockDocument();
  Object.defineProperty(globalThis, "document", { configurable: true, value: activeDocument });
  t.after(() => {
    if (previousDocument === undefined) delete (globalThis as { document?: Document }).document;
    else Object.defineProperty(globalThis, "document", { configurable: true, value: previousDocument });
  });

  const source = await readFile(path.join(process.cwd(), "src", "renderer", "pack-preview.ts"), "utf8");
  const javascript = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const module = { exports: {} as Record<string, unknown> };
  runInNewContext(javascript, {
    exports: module.exports,
    module,
    document: activeDocument,
    require: (specifier: string) => {
      if (specifier === "./settings-layout.js") return { settingsRow, settingsSection };
      if (specifier === "./fluent.js") {
        return {
          fluentButton(label: string) {
            const button = activeDocument.createElement("button");
            button.textContent = label;
            return button;
          },
          fluentCheckbox(label: string, checked: boolean) {
            const wrapper = activeDocument.createElement("label");
            const input = activeDocument.createElement("input");
            const text = activeDocument.createElement("span");
            input.checked = checked;
            text.textContent = label;
            wrapper.append(input, text);
            return wrapper;
          },
          fluentWarningCallout(text: string) {
            const warning = activeDocument.createElement("div");
            warning.setAttribute("role", "alert");
            warning.textContent = text;
            return warning;
          },
        };
      }
      throw new Error(`Unexpected preview import: ${specifier}`);
    },
  });
  const { createPackPreviewSettingsControl } = module.exports as typeof import("../src/renderer/pack-preview.js");
  const warning = (host: HTMLElement) =>
    (host as unknown as MockElement).descendants().find((element) => element.getAttribute("role") === "alert");

  let settings: PackPreviewSettingsStatusV1 = {
    schemaVersion: 1,
    mode: "isolated",
    revision: 0,
    capability: { state: "supported", reason: "checked fixture" },
    effectiveMode: "split-sandboxed",
  };
  const listeners: Array<(status: PackPreviewSettingsStatusV1) => void> = [];
  const api = {
    getPackPreviewSettings: async () => settings,
    setPackPreviewSandbox: async (enabled: boolean, expectedRevision: number) => {
      assert.equal(expectedRevision, settings.revision);
      settings = {
        ...settings,
        mode: enabled ? "isolated" : "non-isolated",
        revision: expectedRevision + 1,
        effectiveMode: enabled ? "split-sandboxed" : "non-sandboxed",
      };
      for (const listener of listeners) listener(settings);
      return settings;
    },
    onPackPreviewSettingsChanged: (listener: (status: PackPreviewSettingsStatusV1) => void) => {
      listeners.push(listener);
      return () => {
        const index = listeners.indexOf(listener);
        if (index >= 0) listeners.splice(index, 1);
      };
    },
  };
  const previewControl = createPackPreviewSettingsControl(api);
  const settingsControl = createPackPreviewSettingsControl(api);
  t.after(() => { previewControl.dispose(); settingsControl.dispose(); });
  await flushPromises();

  const previewToggle = previewControl.host.querySelector("input") as unknown as MockElement | null;
  const settingsToggle = settingsControl.host.querySelector("input") as unknown as MockElement | null;
  assert.ok(previewToggle);
  assert.ok(settingsToggle);
  assert.equal(previewToggle.checked, false);
  assert.equal(settingsToggle.checked, false);
  assert.match(previewControl.host.textContent ?? "", /Run Pack previews without isolation/);
  assert.match(settingsControl.host.textContent ?? "", /Run Pack previews without isolation/);
  assert.equal(warning(previewControl.host), undefined);
  assert.equal(warning(settingsControl.host), undefined);

  previewToggle.focus();
  previewToggle.checked = true;
  previewToggle.dispatch("change");
  await flushPromises();
  assert.equal(settings.mode, "non-isolated");
  assert.equal((previewControl.host.querySelector("input") as unknown as MockElement).checked, true);
  assert.equal((settingsControl.host.querySelector("input") as unknown as MockElement).checked, true);
  assert.equal(activeDocument.activeElement, previewControl.host.querySelector("input"));
  assert.match(previewControl.host.textContent ?? "", /The renderer remains sandboxed/);
  assert.match(settingsControl.host.textContent ?? "", /The renderer remains sandboxed/);
  assert.match(warning(previewControl.host)?.textContent ?? "", /does not count toward MXC runtime acceptance/);
  assert.match(warning(settingsControl.host)?.textContent ?? "", /does not count toward MXC runtime acceptance/);

  const updatedSettingsToggle = settingsControl.host.querySelector("input") as unknown as MockElement;
  updatedSettingsToggle.focus();
  updatedSettingsToggle.checked = false;
  updatedSettingsToggle.dispatch("change");
  await flushPromises();
  assert.equal(settings.mode, "isolated");
  assert.equal((previewControl.host.querySelector("input") as unknown as MockElement).checked, false);
  assert.equal((settingsControl.host.querySelector("input") as unknown as MockElement).checked, false);
  assert.equal(activeDocument.activeElement, settingsControl.host.querySelector("input"));
  assert.equal(warning(previewControl.host), undefined);
  assert.equal(warning(settingsControl.host), undefined);
});

test("build status reports backend result without claiming a preview", () => {
  const hash = "0".repeat(64);
  const blocked = packBuildResultSchemaV1.parse({
    schemaVersion: 1,
    binding: {
      candidateId: "candidate-ui",
      candidateRevision: 1,
      candidateHash: hash,
      sourceHash: hash,
      styleHash: hash,
      assetHash: hash,
      runtimeManifestHash: hash,
    },
    runtime: packRuntimeProfileV1,
    options: {
      platform: "browser",
      format: "esm",
      target: "chrome132",
      jsx: "automatic",
      production: true,
      splitting: false,
    },
    diagnostics: [],
    status: "blocked",
    outputs: [],
    reason: "Fixture build is blocked.",
  });
  assert.equal(packCreatorUi.packBuildStatusText(null), "Build has not run.");
  assert.equal(packCreatorUi.packBuildStatusText(blocked), "Build blocked: Fixture build is blocked.");
});

test("New Pack starts a Chat intake without a blocking product or surface form", async () => {
  let intake: PackIntakeStateV1 | null = null;
  let starts = 0;
  const intakeMounted = createMounted({
    getCopilotState: () => ({
      state: "ready",
      ready: true,
      message: "",
      models: [],
      selectedModelId: "model-live",
    }),
    getPackIntakeState: () => intake,
    onStartPackIntake: async () => {
      starts++;
      intake = createPackIntakeState("intake-ui");
      return intake;
    },
  });
  await flushPromises();
  findButton(intakeMounted.root, "New Pack").click();
  await flushPromises();

  assert.equal(starts, 1);
  assert.match(intakeMounted.root.textContent, /Describe the Pack in Chat/u);
  assert.match(intakeMounted.root.textContent, /Azure icon pack from iconcloud\.design/u);
  assert.equal(intakeMounted.root.querySelectorAll("input, textarea, select").length, 0);
  assert.equal(intakeMounted.root.descendants().some((element) =>
    element.tagName === "button" && element.textContent === "Build Pack"), false);
  intakeMounted.dispose();
});

test("a lazy Pack intake opens the existing scope Canvas without a second intake", async () => {
  let intake: PackIntakeStateV1 | null = null;
  let starts = 0;
  const mounted = createMounted({
    getCopilotState: () => ({
      state: "ready",
      ready: true,
      message: "",
      models: [],
      selectedModelId: "model-live",
    }),
    getPackIntakeState: () => intake,
    onStartPackIntake: async () => {
      starts += 1;
      return createPackIntakeState("intake-unused");
    },
  });
  await flushPromises();
  intake = createPackIntakeState("intake-lazy");
  intake.draft = "Use the shared page.";

  mounted.dispose.openIntake();
  await flushPromises();

  assert.equal(starts, 0);
  assert.equal(mounted.root.querySelector("h1")?.textContent, "New Pack");
  assert.match(mounted.root.textContent, /Describe the Pack in Chat/u);
  assert.match(mounted.root.textContent, /What do you want to build/u);
  mounted.dispose();
});

test("a Chat-driven intake kind change switches the same Canvas to icon collection scope", async () => {
  const intake = createPackIntakeState("intake-kind-change");
  const mounted = createMounted({
    getCopilotState: () => ({
      state: "ready",
      ready: true,
      message: "",
      models: [],
      selectedModelId: "model-live",
    }),
    getPackIntakeState: () => intake,
    onStartPackIntake: async () => intake,
    onCreatePackIntake: async () => makeSnapshot(),
  });
  await flushPromises();
  findButton(mounted.root, "New Pack").click();
  await flushPromises();
  assert.match(mounted.root.textContent, /What do you want to build/u);

  intake.kind = "icons";
  intake.scope.productName = "Shared page icons";
  intake.scope.version = "1.0.0";
  intake.scope.intendedContents = "Reusable interface icons";
  mounted.dispose.refresh();
  await flushPromises();

  assert.match(mounted.root.textContent, /Shared page icons/u);
  assert.match(mounted.root.textContent, /Icon Pack/u);
  assert.equal(findButton(mounted.root, "Build Icon Pack").disabled, false);
  assert.equal(intake.intakeId, "intake-kind-change");
  mounted.dispose();
});

test("disconnected Copilot blocks new Pack setup with the required message", async () => {
  let starts = 0;
  const mounted = createMounted({
    onStartPackIntake: async () => {
      starts++;
      return createPackIntakeState("intake-disconnected");
    },
  });
  await flushPromises();
  findButton(mounted.root, "New Pack").click();
  await flushPromises();

  assert.equal(starts, 0);
  assert.match(mounted.root.textContent, /Connect Copilot to continue setup\./u);
  mounted.dispose();
});

test("Save and return persists the Pack intake without starting generation", async () => {
  let intake: PackIntakeStateV1 | null = null;
  const savedStates: PackIntakeStateV1[] = [];
  let saveCalls = 0;
  let createCalls = 0;
  let generationCalls = 0;
  const mounted = createMounted({
    getCopilotState: () => ({
      state: "ready",
      ready: true,
      message: "",
      models: [],
      selectedModelId: "model-live",
    }),
    getPackIntakeState: () => intake,
    onStartPackIntake: async () => {
      intake = createPackIntakeState("intake-save-return");
      intake.draft = "Add a second surface later.";
      return intake;
    },
    onSavePackIntake: async () => {
      saveCalls++;
      const saved = structuredClone(intake!);
      savedStates.push(saved);
      return saved;
    },
    onCancelPackIntake: async () => {
      intake = null;
    },
    onCreatePackIntake: async () => {
      createCalls++;
      return makeSnapshot("workspace-saved-from-intake", 1, null);
    },
    startPackCreationTask: async (binding) => {
      generationCalls++;
      return {
        task: makeTask(makeSnapshot(binding.workspaceId, binding.expectedWorkspaceRevision, null)),
        disclosure: null,
      };
    },
  });
  await flushPromises();
  findButton(mounted.root, "New Pack").click();
  await flushPromises();
  findButton(mounted.root, "Cancel").click();
  assert.match(mounted.root.textContent, /Save changes before leaving\?/u);
  findButton(mounted.root, "Save and return").click();
  await flushPromises();

  assert.equal(saveCalls, 1);
  const saved = savedStates[0];
  assert.ok(saved);
  assert.equal(saved.scope.productName, "");
  assert.deepEqual(saved.scope.surfaces, []);
  assert.equal(saved.draft, "Add a second surface later.");
  assert.equal(createCalls, 0);
  assert.equal(generationCalls, 0);
  assert.equal(mounted.root.querySelector("h1")?.textContent, "Packs");
  mounted.dispose();
});

test("incomplete intake saves and reopens while Copilot is disconnected", async () => {
  let copilotReady = true;
  const state: { current: PackIntakeStateV1 | null; saved: PackIntakeStateV1 | null } = {
    current: null,
    saved: null,
  };
  let persists = 0;
  let createCalls = 0;
  const mounted = createMounted({
    getCopilotState: () => ({
      state: copilotReady ? "ready" : "failed",
      ready: copilotReady,
      message: "",
      models: [],
      selectedModelId: copilotReady ? "model-live" : "",
    }),
    getPackIntakeState: () => state.current,
    onStartPackIntake: async () => {
      state.current = createPackIntakeState("intake-reopen-offline");
      state.current.draft = "I will confirm the product later.";
      return state.current;
    },
    listPackWorkspaces: async () => state.saved ? [{
      kind: "intake" as const,
      workspaceId: state.saved.intakeId,
      intakeId: state.saved.intakeId,
      revision: state.saved.revision,
      intakeKind: "components" as const,
      name: "Pack setup",
    }] : [],
    onOpenPackIntake: async () => {
      state.current = structuredClone(state.saved!);
      return state.current;
    },
    onSavePackIntake: async () => {
      persists++;
      state.saved = structuredClone(state.current!);
      return state.saved;
    },
    onCancelPackIntake: async () => {
      state.current = null;
    },
    onCreatePackIntake: async () => {
      createCalls++;
      return makeSnapshot();
    },
  });
  await flushPromises();
  findButton(mounted.root, "New Pack").click();
  await flushPromises();
  copilotReady = false;
  findButton(mounted.root, "Cancel").click();
  assert.match(mounted.root.textContent, /Save changes before leaving/u);
  findButton(mounted.root, "Save and return").click();
  await flushPromises();
  assert.equal(persists, 1);
  assert.ok(state.saved);
  assert.equal(state.saved.scope.productName, "");
  assert.deepEqual(state.saved.scope.surfaces, []);
  assert.equal(state.saved.draft, "I will confirm the product later.");

  findButton(mounted.root, "Open setup").click();
  await flushPromises();

  assert.match(mounted.root.textContent, /What do you want to build/u);
  assert.match(mounted.root.textContent, /Connect Copilot to continue setup\./u);
  assert.equal(createCalls, 0);
  mounted.dispose();
});

test("Pack Chat migration recovery stays available with a current workspace", async () => {
  const snapshot = makeSnapshot("workspace-chat-migration", 1, null);
  const intake = makePackIntake("intake-chat-migration");
  let retries = 0;
  const mounted = createMounted({
    getPackIntakeState: () => intake,
    getPackWorkspace: async () => snapshot,
    onCreatePackIntake: async () => {
      retries++;
      return snapshot;
    },
  });
  await flushPromises();

  assert.match(mounted.root.textContent, /Pack Chat history is not saved\./u);
  mounted.emit(withCandidate(makeSnapshot("workspace-chat-migration", 2, null)));
  await flushPromises();
  assert.match(mounted.root.textContent, /Candidate changes are not saved\./u);
  findButton(mounted.root, "Retry saving Pack Chat").click();
  await flushPromises();

  assert.equal(retries, 1);
  assert.match(mounted.root.textContent, /Pack Chat history saved\./u);
  assert.match(mounted.root.textContent, /Candidate changes are not saved\./u);
  mounted.dispose();
});

test("Pack Chat A2UI scope appears in the Canvas and Canvas edits save before creation", async () => {
  let intake: PackIntakeStateV1 | null = null;
  let requested: PackIntakeCreateRequestV1 | null = null;
  const createdBase = makeSnapshot("workspace-created-from-intake", 0, null);
  const created: PackWorkspaceSnapshotV1 = {
    ...createdBase,
    brief: {
      ...createdBase.brief,
      product: { productId: "product-confirmed", name: "Confirmed product" },
      surfaces: [
        { surfaceId: "overview", description: "Overview" },
        { surfaceId: "list", description: "List" },
      ],
    },
  };
  const mounted = createMounted({
    getCopilotState: () => ({
      state: "ready",
      ready: true,
      message: "",
      models: [],
      selectedModelId: "model-live",
    }),
    getPackIntakeState: () => intake,
    onStartPackIntake: async () => {
      intake = makePackIntake("intake-confirmed");
      return intake;
    },
    onUpdatePackIntakeScope: async (request) => {
      intake = { ...intake!, revision: request.revision + 1, scope: request.scope };
      return intake;
    },
    onCreatePackIntake: async (request) => {
      requested = request;
      return created;
    },
  });
  await flushPromises();

  assert.equal(mounted.root.querySelectorAll("h1").length, 1);
  assert.equal(mounted.root.querySelector("h1")?.textContent, "Packs");
  assert.match(mounted.root.textContent, /A Pack keeps reusable product screens, controls, or icons together/u);
  assert.equal(findButton(mounted.root, "New Pack").disabled, false);
  assert.equal(mounted.root.descendants().some((element) => element.textContent === "Create Pack"), false);
  assert.equal(mounted.root.descendants().some((element) => element.textContent === "Refresh"), false);

  findButton(mounted.root, "New Pack").click();
  await flushPromises();
  assert.equal(mounted.root.querySelector("h1")?.textContent, "New Pack");
  assert.match(mounted.root.textContent, /What do you want to build/u);
  intake = makePackIntake("intake-confirmed", "Confirmed product",
    ["Overview", "List"], ["https://example.com/docs/"], 3);
  mounted.dispose.refresh();
  await flushPromises();
  assert.match(mounted.root.textContent, /Confirmed product/u);
  assert.match(mounted.root.textContent, /Overview/u);
  assert.match(mounted.root.textContent, /example\.com/u);
  assert.equal(findButton(mounted.root, "Build Pack").disabled, false);

  findButton(mounted.root, "Rename").click();
  const productEditor = findByFocus(mounted.root, "pack-intake-rename")!;
  productEditor.innerText = "Canvas-edited product";
  productEditor.dispatch("input");
  assert.equal(intake?.revision, 3);
  findButton(mounted.root, "Save name").click();
  await flushPromises();
  assert.equal(intake?.scope.productName, "Canvas-edited product");
  assert.equal(intake?.revision, 4);

  findButton(mounted.root, "Build Pack").click();
  await flushPromises();
  assert.deepEqual(JSON.parse(JSON.stringify(requested)), {
    intakeId: "intake-confirmed",
    revision: 4,
  });
  assert.equal(mounted.root.querySelector("h1")?.textContent, "Confirmed product");
  assert.equal(mounted.root.querySelectorAll("h1").length, 1);
  mounted.dispose();
});

test("the library combines draft kinds and accepted Packs without showing internal IDs", async () => {
  const record = makeAcceptedPackRecord();
  const mounted = createMounted({
    listPackWorkspaces: async () => [{
      kind: "draft",
      workspaceId: "component-workspace-internal",
      revision: 1,
      name: "Component draft",
      brief: makeSnapshot().brief,
      candidate: null,
    }],
    listPackIconCollectionDrafts: async () => [{
      workspaceId: "icon-workspace-internal",
      name: "Icon draft",
      revision: 1,
      candidateName: null,
      status: "draft",
    }],
    listAcceptedPacks: async () => [record],
    loadAcceptedPack: async () => makeAcceptedPackDetails(),
  });
  await flushPromises();

  assert.match(mounted.root.textContent, /Component draft/u);
  assert.match(mounted.root.textContent, /Component Pack/u);
  assert.match(mounted.root.textContent, /Icon draft/u);
  assert.match(mounted.root.textContent, /Icon collection/u);
  assert.match(mounted.root.textContent, /Reusable components/u);
  assert.match(mounted.root.textContent, /Accepted · version 0\.1\.0/u);
  assert.doesNotMatch(mounted.root.textContent, /component-workspace-internal|icon-workspace-internal|sample-pack|[a-f0-9]{64}/u);
  assert.equal(mounted.root.descendants().some((element) => element.textContent === "Refresh"), false);
  mounted.dispose();
});

test("Pack tabs use the canvas tab bar and the standard canvas controls stay in the header", async () => {
  const source = await readFile(path.join(process.cwd(), "src", "renderer", "index.ts"), "utf8");
  const styles = await readFile(path.join(process.cwd(), "src", "renderer", "styles.css"), "utf8");
  assert.doesNotMatch(source, /packBackButton|data-pack-navigation/u);
  assert.match(source, /canvasTabs\.append\(tab\)/u);
  assert.match(source, /tab\.setAttribute\("role", "tab"\)/u);
  assert.match(source, /selectedTab\?\.dataset\.packView/u);
  assert.match(styles, /\.canvas-header\.pack-mode\s*\{\s*justify-content:\s*flex-end;/u);
  assert.doesNotMatch(source, /pack-create-form|pack-kind-choice/u);
  assert.doesNotMatch(styles, /\.pack-create-form|\.pack-kind-choice/u);
});

test("Pack Chat is form-free and submits A2UI choices in one click", async () => {
  const creator = await readFile(
    path.join(process.cwd(), "src", "renderer", "pack-creator.ts"), "utf8",
  );
  const renderer = await readFile(path.join(process.cwd(), "src", "renderer", "index.ts"), "utf8");
  assert.doesNotMatch(creator, /New icon collection|Create icon collection|Create Pack/u);
  assert.doesNotMatch(creator, /node\("select"\)/u);
  assert.doesNotMatch(creator, /pack-send-approval|Icon rights.*textarea/u);
  assert.doesNotMatch(renderer, /pack-chat-choice-disclosure/u);
  assert.match(renderer, /Allow for this Pack/u);
  assert.match(renderer, /void preparePackChatMessage\(draft\)/u);
  assert.match(renderer, /void preparePackIntakeMessage\(draft\)/u);
  assert.match(renderer, /Retry in Chat/u);
});

test("A2UI scope and direct Canvas edits stay bound without fixed data-entry forms", async () => {
  const initial = makeSnapshot("workspace-brief", 3, null);
  initial.brief.sourceIds = ["reference-ui"];
  let chatContext = "";
  let stoppedRequest = false;
  const mounted = createMounted({
    getPackWorkspace: async () => initial,
    getPackReferences: () => [{ referenceId: "reference-ui", url: "https://example.test/known" }],
    onFocusPackChat: (context) => {
      chatContext = context ?? "";
    },
    onBeforeCanvasEdit: async () => {
      stoppedRequest = true;
    },
    sendPackCreatorCommand: async (command) => ({
      ...initial,
      revision: command.binding.expectedWorkspaceRevision + 1,
      brief: command.kind === "update-brief" ? command.brief : initial.brief,
    }),
  });
  await flushPromises();

  assert.match(mounted.root.textContent, new RegExp(initial.brief.product.name, "u"));
  assert.match(mounted.root.textContent, new RegExp(initial.brief.request, "u"));
  assert.match(mounted.root.textContent, /https:\/\/example\.test\/known/u);
  assert.equal(mounted.root.querySelectorAll("textarea, select").length, 0);
  findButton(mounted.root, "Refine in Chat").click();
  assert.match(chatContext, /Refine this Pack brief/u);
  findButton(mounted.root, "Add a reference in Pack Chat").click();
  await flushPromises();
  assert.match(chatContext, /Add a reference URL/u);
  assert.doesNotMatch(mounted.root.textContent, /Apply brief edits|Reference URL\s*$/u);
  mounted.dispose();
});

test("Canvas conflicts survive rerender and keep both Chat and Canvas values", async () => {
  const initial = makeSnapshot("workspace-canvas-conflict", 3, null);
  let latest = initial;
  const saved = { brief: null as PackBriefV1 | null };
  const mounted = createMounted({
    getPackWorkspace: async () => latest,
    sendPackCreatorCommand: async (command) => {
      if (command.kind === "update-brief") saved.brief = command.brief;
      latest = {
        ...latest,
        revision: command.binding.expectedWorkspaceRevision + 1,
        brief: command.kind === "update-brief" ? command.brief : latest.brief,
      };
      return latest;
    },
  });
  await flushPromises();

  assert.match(mounted.root.textContent, new RegExp(initial.brief.product.name, "u"));
  latest = {
    ...latest,
    revision: latest.revision + 1,
    brief: { ...latest.brief, product: { ...latest.brief.product, name: "Pack Chat product" } },
  };
  mounted.emit(latest);
  await flushPromises();

  assert.match(mounted.root.textContent, /Pack Chat product/u);
  assert.equal(saved.brief, null);
  mounted.dispose();
});

test("Canvas Send flush waits for an in-flight save without a duplicate update", async () => {
  const initial = makeSnapshot("workspace-canvas-save-race", 3, null);
  const saveResult = deferred<PackWorkspaceSnapshotV1>();
  const mounted = createMounted({
    getPackWorkspace: async () => initial,
    sendPackCreatorCommand: () => saveResult.promise,
  });
  await flushPromises();

  findButton(mounted.root, "Refine in Chat").click();
  const flushed = mounted.dispose.flushCanvasEdits();
  await flushPromises();

  const updates = mounted.commands.filter((command) => command.kind === "update-brief");
  assert.equal(updates.length, 0);
  assert.equal(await flushed, true);
  mounted.dispose();
});

test("accepted Pack Chat candidate changes appear in the bound Canvas", async () => {
  const initial = withCandidate(makeSnapshot("workspace-candidate-chat", 5, null));
  const proposed = structuredClone(initial.candidate!.output);
  proposed.files[0]!.content = "export default function Overview() { return <main>Chat update</main>; }";
  proposed.components[0]!.name = "Chat overview";
  let latest = initial;
  let chatState = makePackChatState(initial.workspaceId);
  let chatContext = "";
  const mounted = createMounted({
    getPackWorkspace: async () => latest,
    getPackChatState: () => chatState,
    onFocusPackChat: (context) => { chatContext = context ?? ""; },
  });
  await flushPromises();

  findButton(mounted.root, "Refine candidate in Pack Chat").click();
  assert.match(chatContext, /candidate change/u);
  latest = {
    ...initial,
    revision: initial.revision + 1,
    candidate: {
      ...initial.candidate!,
      revision: initial.candidate!.revision + 1,
      contentHash: "b".repeat(64),
      output: proposed,
    },
  };
  chatState = makePackChatState(initial.workspaceId, [
    makeAcceptedCandidateChange(initial, proposed),
  ]);
  mounted.emit(latest);
  await flushPromises();

  assert.equal(findByFocus(mounted.root, "pack-candidate-file-0")?.innerText, proposed.files[0]!.content);
  assert.match(mounted.root.textContent, /Chat overview/u);
  mounted.dispose();
});

test("candidate Canvas edits stop active Chat and save through the typed Pack operation", async () => {
  const initial = withCandidate(makeSnapshot("workspace-candidate-canvas", 5, null));
  let latest = initial;
  let requestRunning = true;
  let stoppedRequests = 0;
  let chatContext = "";
  const mounted = createMounted({
    getPackWorkspace: async () => latest,
    onBeforeCanvasEdit: async () => {
      if (requestRunning) {
        requestRunning = false;
        stoppedRequests++;
      }
    },
    onFocusPackChat: (context) => { chatContext = context ?? ""; },
    sendPackCreatorCommand: async (command) => {
      assert.equal(command.kind, "replace-source");
      latest = {
        ...latest,
        revision: command.binding.expectedWorkspaceRevision + 1,
        candidate: {
          ...latest.candidate!,
          revision: latest.candidate!.revision + 1,
          contentHash: "c".repeat(64),
          output: command.candidate,
        },
      };
      return latest;
    },
  });
  await flushPromises();

  const source = findByFocus(mounted.root, "pack-candidate-file-0");
  assert.ok(source);
  const updatedSource = "export default function Overview() { return <main>Canvas update</main>; }";
  source.innerText = updatedSource;
  source.dispatch("input");
  source.dispatch("blur");
  await flushPromises();

  const command = mounted.commands.find((item) => item.kind === "replace-source");
  assert.ok(command && command.kind === "replace-source");
  assert.equal(command.candidate.files[0]?.content, updatedSource);
  assert.equal(latest.candidate?.output.files[0]?.content, updatedSource);
  assert.equal(stoppedRequests, 1);
  findButton(mounted.root, "Refine candidate in Pack Chat").click();
  assert.match(chatContext, /candidate change/u);
  assert.doesNotMatch(mounted.root.textContent, /Candidate source \(JSON\)|Apply candidate edits/u);
  mounted.dispose();
});

test("candidate Canvas preserves conflicting Chat and local source edits", async () => {
  const initial = withCandidate(makeSnapshot("workspace-candidate-conflict", 5, null));
  let latest = initial;
  const canvasSource = "export default function Overview() { return <main>Canvas source</main>; }";
  const chatSource = "export default function Overview() { return <main>Chat source</main>; }";
  const mounted = createMounted({
    getPackWorkspace: async () => latest,
    sendPackCreatorCommand: async (command) => {
      assert.equal(command.kind, "replace-source");
      latest = {
        ...latest,
        revision: command.binding.expectedWorkspaceRevision + 1,
        candidate: {
          ...latest.candidate!,
          revision: latest.candidate!.revision + 1,
          contentHash: "d".repeat(64),
          output: command.candidate,
        },
      };
      return latest;
    },
  });
  await flushPromises();

  const editor = findByFocus(mounted.root, "pack-candidate-file-0");
  assert.ok(editor);
  editor.innerText = canvasSource;
  editor.dispatch("input");
  latest = {
    ...latest,
    revision: latest.revision + 1,
    candidate: {
      ...latest.candidate!,
      revision: latest.candidate!.revision + 1,
      contentHash: "e".repeat(64),
      output: {
        ...latest.candidate!.output,
        files: latest.candidate!.output.files.map((file, index) =>
          index === 0 ? { ...file, content: chatSource } : file),
      },
    },
  };
  mounted.emit(latest);
  await flushPromises();

  assert.equal(findByFocus(mounted.root, "pack-candidate-file-0")?.innerText, canvasSource);
  assert.match(mounted.root.textContent, /Chat source/u);
  assert.match(mounted.root.textContent, /Canvas source/u);
  findButton(mounted.root, "Keep Canvas value").click();
  await flushPromises();
  assert.equal(latest.candidate?.output.files[0]?.content, canvasSource);
  mounted.dispose();
});

test("closing an untouched workspace asks for a Save, Discard, or Stay decision", async () => {
  const mounted = createMounted({ getPackWorkspace: async () => makeSnapshot("workspace-close", 2, null) });
  await flushPromises();
  findButton(mounted.root, "Back to Packs").click();
  assert.match(mounted.root.textContent, /Save changes before leaving\?/);
  assert.doesNotMatch(mounted.root.textContent, /Your editor changes are not applied/);
  mounted.dispose();
});

test("choosing Stay for a running Pack task does not stop the task", async (t) => {
  const initial = makeSnapshot("workspace-stay-running", 3, "planning");
  const task = makeTask(initial, {
    status: "running",
    stage: "generating",
    pauseReason: null,
    message: "Creating the candidate.",
  });
  let stopCalls = 0;
  const mounted = createMounted({
    getPackWorkspace: async () => ({ ...initial, creationTask: task }),
    stopPackCreationTask: async (_binding, taskId) => {
      stopCalls++;
      return { ...task, taskId, status: "stopped" };
    },
  });
  t.after(mounted.dispose);
  await flushPromises();

  findButton(mounted.root, "Back to Packs").click();
  assert.match(mounted.root.textContent, /Save changes before leaving\?/u);
  findButton(mounted.root, "Stay").click();
  await flushPromises();

  assert.equal(stopCalls, 0);
  assert.match(mounted.root.textContent, /Creating the candidate/u);
  mounted.dispose();
});

test("the icon workspace shows its close decision and Stay keeps it open", async (t) => {
  const mounted = createMounted({ getPackIconCollection: async () => makeIconSnapshot() });
  t.after(mounted.dispose);
  await flushPromises();

  findButton(mounted.root, "Back to Packs").click();
  assert.match(mounted.root.textContent, /Leave icon Pack draft\?/);
  findButton(mounted.root, "Stay").click();
  await flushPromises();

  assert.match(mounted.root.textContent, /Icon Collection/);
  assert.doesNotMatch(mounted.root.textContent, /Leave icon Pack draft\?/);
});

test("icon Pack Chat Canvas edits can be discarded or saved before reopening", async (t) => {
  const snapshot = makeIconSnapshot("icon-workspace-exit");
  let chatState = makePackChatState(snapshot.workspaceId, [
    makeAcceptedPackChange(snapshot.workspaceId, snapshot.revision, {
      kind: "set-source-label",
      sourceLabel: "Saved source",
    }, "icon-source-saved"),
  ]);
  const iconDraft = {
    workspaceId: snapshot.workspaceId,
    name: snapshot.brief.product.name,
    revision: snapshot.revision,
    candidateName: null,
    status: "draft" as const,
  };
  let changeNumber = 0;
  const mounted = createMounted({
    getPackIconCollection: async () => snapshot,
    loadPackIconCollection: async () => snapshot,
    listPackIconCollectionDrafts: async () => [iconDraft],
    getPackChatState: () => chatState,
    onPackChatStateChange: (state) => { chatState = state; },
    updatePackChatFromCanvas: async (request) => {
      const accepted = makeAcceptedPackChange(
        snapshot.workspaceId,
        snapshot.revision,
        request.change,
        `icon-source-edit-${++changeNumber}`,
      );
      chatState = {
        ...chatState,
        revision: chatState.revision + 1,
        changeSets: [...chatState.changeSets, accepted],
      };
      return chatState;
    },
  });
  t.after(mounted.dispose);
  await flushPromises();

  const discardedSource = findByFocus(mounted.root, "icon-source-label")!;
  discardedSource.innerText = "Discarded source";
  discardedSource.dispatch("input");
  findButton(mounted.root, "Back to Packs").click();
  assert.match(mounted.root.textContent, /Discard removes those edits/u);
  findButton(mounted.root, "Discard changes").click();
  await flushPromises();

  findButton(mounted.root, "Open draft").click();
  await flushPromises();
  assert.equal(findByFocus(mounted.root, "icon-source-label")?.innerText, "Saved source");

  const savedSource = findByFocus(mounted.root, "icon-source-label")!;
  savedSource.innerText = "Kept source";
  savedSource.dispatch("input");
  findButton(mounted.root, "Back to Packs").click();
  assert.match(mounted.root.textContent, /Save keeps the Pack Chat Canvas edits/u);
  findButton(mounted.root, "Save changes and leave").click();
  await flushPromises();

  findButton(mounted.root, "Open draft").click();
  await flushPromises();
  assert.equal(findByFocus(mounted.root, "icon-source-label")?.innerText, "Kept source");
});

test("discarding component Pack Chat Canvas edits clears them before reopening", async (t) => {
  const snapshot = makeSnapshot("workspace-discard-chat-canvas", 2, null);
  let chatState = makePackChatState(snapshot.workspaceId, [
    makeAcceptedPackChange(snapshot.workspaceId, snapshot.revision, {
      kind: "capture-rights",
      licenseText: "Saved capture terms",
      restrictions: ["Keep within this Pack."],
      attribution: "Product team.",
    }, "capture-rights-saved"),
  ]);
  let canvasSaves = 0;
  const editBoundary = deferred<void>();
  const mounted = createMounted({
    getPackWorkspace: async () => null,
    loadPackWorkspace: async () => snapshot,
    packOwner: async () => ({
      workspaceId: snapshot.workspaceId,
      revision: snapshot.revision,
      ownerGeneration: 1,
    }),
    listPackWorkspaces: async () => [{
      kind: "draft",
      workspaceId: snapshot.workspaceId,
      revision: snapshot.revision,
      name: snapshot.brief.product.name,
      brief: snapshot.brief,
      candidate: null,
    }],
    onBeforeCanvasEdit: () => editBoundary.promise,
    getPackChatState: () => chatState,
    onPackChatStateChange: (state) => { chatState = state; },
    updatePackChatFromCanvas: async (request) => {
      canvasSaves++;
      const accepted = makeAcceptedPackChange(
        snapshot.workspaceId,
        snapshot.revision,
        request.change,
        `capture-rights-edit-${canvasSaves}`,
      );
      chatState = {
        ...chatState,
        revision: chatState.revision + 1,
        changeSets: [...chatState.changeSets, accepted],
      };
      return chatState;
    },
  });
  t.after(mounted.dispose);
  await flushPromises();

  findButton(mounted.root, "Open draft").click();
  await flushPromises();
  const license = findByFocus(mounted.root, "capture-rights-license")!;
  license.innerText = "Discarded capture terms";
  license.dispatch("input");
  license.dispatch("blur");
  findButton(mounted.root, "Back to Packs").click();
  assert.match(mounted.root.textContent, /Save keeps this revision\. Discard keeps the last saved revision\./u);
  findButton(mounted.root, "Discard changes").click();
  await flushPromises();
  editBoundary.resolve();
  await flushPromises();
  assert.equal(canvasSaves, 0);

  assert.match(mounted.root.textContent, /Product UI/u);
  findButton(mounted.root, "Open draft").click();
  await flushPromises();
  assert.equal(findByFocus(mounted.root, "capture-rights-license")?.innerText, "Saved capture terms");
  assert.equal(canvasSaves, 0);
});

test("workspace changes reach the reference view and close waits for browser cleanup", async () => {
  const first = makeSnapshot("workspace-close", 2, null);
  const changes: Array<PackWorkspaceSnapshotV1 | PackIconCollectionWorkspaceSnapshotV2 | null> = [];
  let release!: () => void;
  const cleanup = new Promise<void>((resolve) => { release = resolve; });
  let closes = 0;
  const mounted = createMounted({
    getPackWorkspace: async () => first,
    packOwner: async () => ({ workspaceId: first.workspaceId, revision: 3, ownerGeneration: 1 }),
    onWorkspaceChange: (snapshot) => { changes.push(snapshot); },
    beforeCloseWorkspace: () => cleanup,
    closePackWorkspace: async () => { closes++; return true; },
  });
  await flushPromises();
  assert.equal(changes.at(-1)?.revision, 2);
  mounted.emit(makeSnapshot("workspace-close", 3, null));
  assert.equal(changes.at(-1)?.revision, 3);
  findButton(mounted.root, "Back to Packs").click();
  findButton(mounted.root, "Discard changes").click();
  await flushPromises();
  assert.equal(closes, 0);
  release();
  await flushPromises();
  assert.equal(closes, 1);
  assert.equal(changes.at(-1), null);
  mounted.dispose();
});

test("failed browser cleanup keeps the workspace open", async () => {
  let closes = 0;
  const mounted = createMounted({
    getPackWorkspace: async () => makeSnapshot("workspace-close", 2, null),
    beforeCloseWorkspace: async () => { throw new Error("Browser cleanup is still pending."); },
    closePackWorkspace: async () => { closes++; return true; },
  });
  await flushPromises();
  findButton(mounted.root, "Back to Packs").click();
  findButton(mounted.root, "Discard changes").click();
  await flushPromises();
  assert.equal(closes, 0);
  assert.match(mounted.root.textContent, /Browser cleanup is still pending/);
  mounted.dispose();
});

test("closing the Pack editor rejects a replaced workspace owner", async () => {
  let closes = 0;
  const mounted = createMounted({
    getPackWorkspace: async () => makeSnapshot("workspace-close", 2, null),
    packOwner: async () => ({ workspaceId: "workspace-other", revision: 2, ownerGeneration: 3 }),
    closePackWorkspace: async () => { closes++; return true; },
  });
  await flushPromises();
  findButton(mounted.root, "Back to Packs").click();
  findButton(mounted.root, "Discard changes").click();
  await flushPromises();
  assert.equal(closes, 0);
  assert.match(mounted.root.textContent, /The Pack workspace owner changed/);
  mounted.dispose();
});

test("the mounted creation task stops with the current workspace binding", async () => {
  const initial = makeSnapshot("workspace-planning", 8, "planning");
  const task = makeTask(initial, {
    status: "running",
    stage: "generating",
    pauseReason: null,
    message: "Creating the candidate.",
  });
  let stoppedBinding: unknown;
  let stoppedTaskId = "";
  const mounted = createMounted({
    getPackWorkspace: async () => ({ ...initial, creationTask: task }),
    stopPackCreationTask: async (binding, taskId) => {
      stoppedBinding = binding;
      stoppedTaskId = taskId;
      return { ...task, status: "stopped", stage: "review", message: "Pack creation stopped." };
    },
  });
  await flushPromises();
  findButton(mounted.root, "Stop task").click();
  await flushPromises();

  assert.deepEqual(JSON.parse(JSON.stringify(stoppedBinding)), {
    workspaceId: "workspace-planning",
    expectedWorkspaceRevision: 8,
    requestId: "request-ui",
    candidateId: null,
    expectedCandidateRevision: null,
    candidateHash: null,
    browserEpoch: null,
  });
  assert.equal(stoppedTaskId, task.taskId);
  assert.match(mounted.root.textContent, /Pack creation stopped\./);
  mounted.dispose();
});

test("saved drafts open by name and keep a newer workspace event", async () => {
  const loadResult = deferred<PackWorkspaceSnapshotV1 | null>();
  const loaded = withCandidate(makeSnapshot("workspace-loaded", 4, null));
  const newer = { ...loaded, revision: 5 };
  const mounted = createMounted({
    loadPackWorkspace: () => loadResult.promise,
    listPackWorkspaces: async () => [{
      kind: "draft",
      workspaceId: loaded.workspaceId,
      revision: 4,
      name: loaded.brief.product.name,
      brief: loaded.brief,
      candidate: {
        candidateId: loaded.candidate!.candidateId,
        revision: loaded.candidate!.revision,
        contentHash: loaded.candidate!.contentHash,
        name: loaded.candidate!.output.identity.name,
        version: loaded.candidate!.output.identity.version,
      },
    }],
  });
  await flushPromises();

  findButton(mounted.root, "Open draft").click();
  mounted.emit(newer);
  loadResult.resolve(loaded);
  await flushPromises();

  assert.match(mounted.root.textContent, /Candidate draft saved\./);
  assert.doesNotMatch(mounted.root.textContent, /workspace-loaded/);
  findButton(mounted.root, "Back to Packs").click();
  assert.match(mounted.root.textContent, /This revision is saved/);
  assert.doesNotMatch(mounted.root.textContent, /Your editor changes are not applied/);
  mounted.dispose();
});

test("a create event before its result allows the authoritative same-workspace result", async () => {
  const createResult = deferred<PackWorkspaceSnapshotV1>();
  const intake = makePackIntake("intake-create-race", "Product New",
    ["Website home", "Reusable button collection"], [], 2);
  let requestedIntake: PackIntakeCreateRequestV1 | null = null;
  const mounted = createMounted({
    getCopilotState: () => ({
      state: "ready",
      ready: true,
      message: "",
      models: [],
      selectedModelId: "model-live",
    }),
    getPackIntakeState: () => intake,
    onStartPackIntake: async () => intake,
    onCreatePackIntake: (request) => {
      requestedIntake = request;
      return createResult.promise;
    },
  });
  await flushPromises();
  findButton(mounted.root, "New Pack").click();
  await flushPromises();
  mounted.dispose.refresh();
  await flushPromises();
  findButton(mounted.root, "Build Pack").click();
  await flushPromises();

  mounted.emit(makeSnapshot("workspace-create-race", 0, null));
  const actualIntake = requestedIntake as PackIntakeCreateRequestV1 | null;
  assert.ok(actualIntake);
  assert.deepEqual(JSON.parse(JSON.stringify(actualIntake)), {
    intakeId: "intake-create-race",
    revision: 2,
  });
  const createdBrief: PackBriefV1 = {
    ...makeSnapshot("workspace-create-race", 1, null).brief,
    product: { productId: "product-new", name: intake.scope.productName },
    surfaces: intake.scope.surfaces.map((description, index) => ({
      surfaceId: `surface-${index + 1}`,
      description,
    })),
  };
  createResult.resolve({
    ...makeSnapshot("workspace-create-race", 1, null),
    brief: createdBrief,
  });
  await flushPromises();

  assert.match(mounted.root.textContent, /Product New/);
  assert.doesNotMatch(mounted.root.textContent, /workspace-create-race|product-new|surface-1/);
  findButton(mounted.root, "Back to Packs").click();
  assert.doesNotMatch(mounted.root.textContent, /Your editor changes are not applied/);
  mounted.dispose();
});

test("the creation task starts and stops from the Pack workspace", async () => {
  const initial = makeSnapshot("workspace-hidden-id", 2, null);
  let startedModel = "";
  let task = makeTask(initial);
  const mounted = createMounted({
    getPackWorkspace: async () => initial,
    getCopilotState: () => ({
      state: "ready",
      ready: true,
      message: "Copilot is ready.",
      models: [{
        id: "model-live",
        name: "Current model",
        vendorGroup: "Other",
        supportsReasoningEffort: false,
        supportedReasoningEfforts: [],
      }],
      selectedModelId: "model-live",
    }),
    startPackCreationTask: async (binding, modelId) => {
      startedModel = modelId;
      task = makeTask({
        ...initial,
        workspaceId: binding.workspaceId,
        revision: binding.expectedWorkspaceRevision,
      });
      return { task, disclosure: null };
    },
    stopPackCreationTask: async () => {
      task = {
        ...task,
        sequence: task.sequence + 1,
        status: "stopped",
        stage: "review",
        pauseReason: null,
        message: "Pack creation stopped.",
      };
      return task;
    },
  });
  await flushPromises();

  findButton(mounted.root, "Start Pack creation").click();
  await flushPromises();
  assert.equal(startedModel, "model-live");
  assert.match(mounted.root.textContent, /Select reviewed evidence before Send\./);
  assert.ok(findButton(mounted.root, "Stop task"));
  assert.doesNotMatch(mounted.root.textContent, /workspace-hidden-id/);

  findButton(mounted.root, "Stop task").click();
  await flushPromises();
  assert.match(mounted.root.textContent, /Pack creation stopped\./);
  mounted.dispose();
});

test("a late create result cannot replace a different workspace event", async () => {
  const createResult = deferred<PackWorkspaceSnapshotV1>();
  const intake = makePackIntake("intake-late-create", "Product New", ["Website home"]);
  const mounted = createMounted({
    getCopilotState: () => ({
      state: "ready",
      ready: true,
      message: "",
      models: [],
      selectedModelId: "model-live",
    }),
    getPackIntakeState: () => intake,
    onStartPackIntake: async () => intake,
    onCreatePackIntake: () => createResult.promise,
  });
  await flushPromises();
  findButton(mounted.root, "New Pack").click();
  await flushPromises();
  mounted.dispose.refresh();
  await flushPromises();
  findButton(mounted.root, "Build Pack").click();
  const newerBase = makeSnapshot("workspace-newer", 7, null);
  const newer = {
    ...newerBase,
    brief: {
      ...newerBase.brief,
      product: { productId: "product-newer", name: "Newer Product" },
    },
  };
  mounted.emit(newer);
  createResult.resolve(makeSnapshot("workspace-created-late", 0, null));
  await flushPromises();

  assert.match(mounted.root.textContent, /Newer Product/);
  assert.doesNotMatch(mounted.root.textContent, /Product New/);
  assert.doesNotMatch(mounted.root.textContent, /workspace-newer|workspace-created-late/);
  assert.match(mounted.root.textContent, /The current workspace was kept/);
  mounted.dispose();
});

test("dispose unsubscribes and ignores late events and workspace reads", async () => {
  const initialRead = deferred<PackWorkspaceSnapshotV1 | null>();
  const mounted = createMounted({ getPackWorkspace: () => initialRead.promise });
  const staleListener = mounted.changeListener;
  const before = mounted.root.textContent;
  mounted.dispose();
  initialRead.resolve(makeSnapshot("workspace-late", 3, null));
  staleListener?.(makeSnapshot("workspace-event-after-dispose", 4, null));
  await flushPromises();

  assert.equal(mounted.unsubscribeCount, 1);
  assert.equal(mounted.root.textContent, before);
});

test("the Pack editor does not present test browser sources as product references", async () => {
  const initial = makeSnapshot("workspace-browser", 2, null);
  const mounted = createMounted({ getPackWorkspace: async () => initial });
  await flushPromises();
  assert.match(mounted.root.textContent, /Add a reference in Pack Chat before setting up a capture/);
  assert.doesNotMatch(mounted.root.textContent, /Browser capture is not available yet/);
  assert.doesNotMatch(mounted.root.textContent, /Open Bing reference|Open synthetic fixture/);
  mounted.dispose();
});

test("capture setup shows accepted Chat values and saves Canvas edits", async (t) => {
  const snapshot = makeSnapshot("workspace-capture-state", 2, null);
  snapshot.brief.sourceIds = ["reference-ui"];
  let chatState = makeCaptureChatState(snapshot);
  const canvasEdits: Parameters<PackCreatorOptions["api"]["updatePackChatFromCanvas"]>[0][] = [];
  const mounted = createMounted({
    getPackWorkspace: async () => snapshot,
    getPackChatState: () => chatState,
    onPackChatStateChange: (state) => { chatState = state; },
    getPackReferences: () => [{ referenceId: "reference-ui", url: "https://example.test/" }],
    getPackBrowserId: () => "browser-ui",
    updatePackChatFromCanvas: async (request) => {
      canvasEdits.push(request);
      const accepted = makeAcceptedPackChange(
        snapshot.workspaceId,
        snapshot.revision,
        request.change,
        `canvas-capture-ui-${canvasEdits.length}`,
      );
      chatState = { ...chatState, revision: chatState.revision + 1, changeSets: [...chatState.changeSets, accepted] };
      return chatState;
    },
  });
  t.after(mounted.dispose);
  await flushPromises();

  const pageState = findByFocus(mounted.root, "capture-page-state");
  assert.ok(pageState);
  assert.equal(pageState.innerText, "Signed-in overview");
  assert.equal(findByFocus(mounted.root, "capture-reference-value")?.getAttribute("role"), "group");
  assert.equal(findByFocus(mounted.root, "capture-surface-value")?.getAttribute("role"), "group");
  assert.equal(findByFocus(mounted.root, "capture-profile-value")?.getAttribute("role"), "group");
  assert.equal(findByFocus(mounted.root, "capture-rights-license")?.innerText, "Local review terms");
  assert.match(mounted.root.textContent, /Reference: https:\/\/example\.test\//u);
  assert.match(mounted.root.textContent, /Surface: Overview surface/u);
  assert.match(mounted.root.textContent, /Page state: Signed-in overview/u);
  assert.equal(findButton(mounted.root, "Capture page").disabled, false);

  assert.equal(mounted.root.descendants().some((element) =>
    element.tagName === "button" && element.textContent === "Apply capture details"), false);
  pageState.innerText = "";
  pageState.dispatch("input");
  pageState.innerText = "Overview after navigation";
  pageState.dispatch("input");
  pageState.dispatch("blur");
  await flushPromises();
  assert.equal(canvasEdits[0]?.change.kind, "capture-setup");
  if (canvasEdits[0]?.change.kind === "capture-setup") {
    assert.equal(canvasEdits[0].change.stateDescription, "Overview after navigation");
  }
  assert.equal(findByFocus(mounted.root, "capture-page-state")?.innerText, "Overview after navigation");

  const license = findByFocus(mounted.root, "capture-rights-license")!;
  license.innerText = "Updated capture terms.";
  license.dispatch("input");
  license.dispatch("blur");
  await flushPromises();
  assert.equal(canvasEdits[1]?.change.kind, "capture-rights");
  if (canvasEdits[1]?.change.kind === "capture-rights") {
    assert.equal(canvasEdits[1].change.licenseText, "Updated capture terms.");
  }
  assert.equal(findByFocus(mounted.root, "capture-rights-license")?.innerText, "Updated capture terms.");
});

test("capture Canvas keeps a partial edit through rerender and resolves a Chat conflict", async (t) => {
  const snapshot = makeSnapshot("workspace-capture-conflict", 2, null);
  snapshot.brief.sourceIds = ["reference-ui"];
  let chatState = makeCaptureChatState(snapshot);
  const canvasEdits: Parameters<PackCreatorOptions["api"]["updatePackChatFromCanvas"]>[0][] = [];
  const mounted = createMounted({
    getPackWorkspace: async () => snapshot,
    getPackChatState: () => chatState,
    onPackChatStateChange: (state) => { chatState = state; },
    getPackReferences: () => [{ referenceId: "reference-ui", url: "https://example.test/" }],
    updatePackChatFromCanvas: async (request) => {
      canvasEdits.push(request);
      const accepted = makeAcceptedPackChange(
        snapshot.workspaceId,
        snapshot.revision,
        request.change,
        `canvas-capture-conflict-${canvasEdits.length}`,
      );
      chatState = { ...chatState, revision: chatState.revision + 1, changeSets: [...chatState.changeSets, accepted] };
      return chatState;
    },
  });
  t.after(mounted.dispose);
  await flushPromises();

  const pageState = findByFocus(mounted.root, "capture-page-state")!;
  pageState.innerText = "Canvas page-state draft";
  pageState.dispatch("input");
  mounted.dispose.refresh();
  await flushPromises();
  assert.equal(findByFocus(mounted.root, "capture-page-state")?.innerText, "Canvas page-state draft");

  const chatChange = makeAcceptedPackChange(snapshot.workspaceId, snapshot.revision, {
    kind: "capture-setup",
    referenceId: "reference-ui",
    surfaceId: "overview",
    profileId: "desktop",
    stateDescription: "Chat page-state update",
  }, "capture-setup-chat-conflict");
  chatState = { ...chatState, revision: chatState.revision + 1, changeSets: [...chatState.changeSets, chatChange] };
  mounted.dispose.refresh();
  await flushPromises();
  assert.match(mounted.root.textContent, /Pack Chat changed page state/u);
  assert.match(mounted.root.textContent, /Pack Chat: Chat page-state update/u);
  assert.match(mounted.root.textContent, /Canvas: Canvas page-state draft/u);

  findButton(mounted.root, "Keep Canvas value").click();
  await flushPromises();
  const savedCaptureChange = canvasEdits.at(-1)?.change;
  assert.equal(savedCaptureChange?.kind, "capture-setup");
  if (savedCaptureChange?.kind === "capture-setup") {
    assert.equal(savedCaptureChange.stateDescription, "Canvas page-state draft");
  }
  assert.equal(findByFocus(mounted.root, "capture-page-state")?.innerText, "Canvas page-state draft");
  assert.doesNotMatch(mounted.root.textContent, /Pack Chat changed page state/u);
});

test("redaction canvas supports keyboard drawing and rejects undersized masks", async (t) => {
  const browserId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const snapshot = makeSnapshot("workspace-keyboard-mask", 2, null);
  snapshot.brief.sourceIds = ["reference-ui"];
  const chatState = makeCaptureChatState(snapshot);
  const mounted = createMounted({
    getPackWorkspace: async () => snapshot,
    getPackChatState: () => chatState,
    getPackReferences: () => [{ referenceId: "reference-ui", url: "https://example.test/" }],
    getPackBrowserId: () => browserId,
    capturePackBrowserEvidence: async (request) => ({
      schemaVersion: 1,
      binding: request.binding,
      captureId: "capture-ui",
      referenceId: request.referenceId,
      surfaceId: request.surfaceId,
      profileId: request.profileId,
      stateDescription: request.stateDescription,
      sha256: "e".repeat(64),
      capturedAt: "2026-11-07T18:00:00.000Z",
      width: 100,
      height: 80,
      provenance: {
        kind: "synthetic-browser-fixture",
        workspaceId: request.binding.workspaceId,
        workspaceRevision: request.binding.expectedWorkspaceRevision,
        workspaceGeneration: 1,
        browserId,
        browserOwnerGeneration: 1,
        navigationGeneration: 1,
        captureContext: {
          referenceId: request.referenceId,
          surfaceId: request.surfaceId,
          profileId: request.profileId,
          stateDescription: request.stateDescription,
        },
        fixtureId: "synthetic-reference",
      },
      bytes: new Uint8Array([1, 2, 3]),
    }),
  });
  t.after(mounted.dispose);
  await flushPromises();
  findButton(mounted.root, "Capture page").click();
  await flushPromises();
  findButton(mounted.root, "Mark private areas").click();
  let frame = mounted.root.descendants().find((element) =>
    element.className.split(/\s+/u).includes("pack-capture-frame")
  );
  assert.ok(frame);
  frame.dispatch("keydown", { key: "Enter", preventDefault() {} });
  frame.dispatch("keydown", { key: "Enter", preventDefault() {} });
  assert.match(mounted.root.textContent, /at least 4 pixels apart/u);
  assert.equal(mounted.root.textContent.includes("Private area 1:"), false);
  frame = mounted.root.descendants().find((element) =>
    element.className.split(/\s+/u).includes("pack-capture-frame")
  )!;
  frame.dispatch("keydown", { key: "Enter", preventDefault() {} });
  frame.dispatch("keydown", { key: "ArrowRight", shiftKey: true, preventDefault() {} });
  frame.dispatch("keydown", { key: "ArrowRight", shiftKey: true, preventDefault() {} });
  frame.dispatch("keydown", { key: "ArrowDown", shiftKey: true, preventDefault() {} });
  frame.dispatch("keydown", { key: "ArrowDown", shiftKey: true, preventDefault() {} });
  frame.dispatch("keydown", { key: "Enter", preventDefault() {} });
  assert.match(mounted.root.textContent, /Private area 1: 20 × 20 pixels/u);
  assert.equal(findById(mounted.root, "pack-capture-license"), undefined);

  findButton(mounted.root, "Confirm capture review").click();
  assert.equal(findButton(mounted.root, "Confirm and add evidence").disabled, false);
});

async function saveCaptureWithMask(mode: "keyboard" | "pointer"): Promise<{
  source: Uint8Array;
  saved: Uint8Array;
}> {
  const browserId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const snapshot = makeSnapshot(`workspace-mask-${mode}`, 2, null);
  snapshot.brief.sourceIds = ["reference-ui"];
  const chatState = makeCaptureChatState(snapshot);
  const source = new Uint8Array([9, 8, 7]);
  let saved: Uint8Array | undefined;
  const mounted = createMounted({
    getPackWorkspace: async () => snapshot,
    getPackChatState: () => chatState,
    getPackReferences: () => [{ referenceId: "reference-ui", url: "https://example.test/" }],
    getPackBrowserId: () => browserId,
    capturePackBrowserEvidence: async (request) => ({
      schemaVersion: 1,
      binding: request.binding,
      captureId: `capture-${mode}`,
      referenceId: request.referenceId,
      surfaceId: request.surfaceId,
      profileId: request.profileId,
      stateDescription: request.stateDescription,
      sha256: "e".repeat(64),
      capturedAt: "2026-11-07T18:00:00.000Z",
      width: 100,
      height: 80,
      provenance: {
        kind: "synthetic-browser-fixture",
        workspaceId: request.binding.workspaceId,
        workspaceRevision: request.binding.expectedWorkspaceRevision,
        workspaceGeneration: 1,
        browserId,
        browserOwnerGeneration: 1,
        navigationGeneration: 1,
        captureContext: {
          referenceId: request.referenceId,
          surfaceId: request.surfaceId,
          profileId: request.profileId,
          stateDescription: request.stateDescription,
        },
        fixtureId: "synthetic-reference",
      },
      bytes: source,
    }),
    reviewPackBrowserEvidenceRights: async (request) => {
      assert.equal(request.redaction, "reviewed");
      assert.ok(request.redactedBytes);
      saved = new Uint8Array(request.redactedBytes);
      return makeReviewedFixtureEvidence();
    },
  });
  try {
    await flushPromises();
    findButton(mounted.root, "Capture page").click();
    await flushPromises();
    if (mode === "keyboard") {
      findButton(mounted.root, "Mark private areas").click();
      const frame = mounted.root.descendants().find((element) =>
        element.className.split(/\s+/u).includes("pack-capture-frame")
      );
      assert.ok(frame);
      const key = (value: string) => frame.dispatch("keydown", {
        key: value,
        shiftKey: true,
        preventDefault() {},
      });
      key("ArrowRight");
      key("ArrowDown");
      key("Enter");
      key("ArrowRight");
      key("ArrowRight");
      key("ArrowDown");
      key("ArrowDown");
      key("Enter");
    } else {
      findButton(mounted.root, "Mark private areas").click();
      const frame = mounted.root.descendants().find((element) =>
        element.className.split(/\s+/u).includes("pack-capture-frame")
      );
      assert.ok(frame);
      frame.dispatch("pointerdown", { clientX: 10, clientY: 10, preventDefault() {} });
      frame.dispatch("pointerup", { clientX: 30, clientY: 30, preventDefault() {} });
    }

    assert.equal(findById(mounted.root, "pack-capture-license"), undefined);
    assert.match(mounted.root.textContent, /License: Local review terms/u);
    findButton(mounted.root, "Confirm capture review").click();
    findButton(mounted.root, "Confirm and add evidence").click();
    await flushPromises();
    assert.ok(saved);
    return { source, saved };
  } finally {
    mounted.dispose();
  }
}

test("keyboard and pointer masks save the same source-pixel redaction output", async () => {
  const keyboard = await saveCaptureWithMask("keyboard");
  const pointer = await saveCaptureWithMask("pointer");
  assert.deepEqual(keyboard.saved, pointer.saved);
  const pixel = (bytes: Uint8Array, x: number, y: number) =>
    [...bytes.slice((y * 100 + x) * 4, (y * 100 + x) * 4 + 4)];
  assert.deepEqual(pixel(keyboard.saved, 10, 10), [0, 0, 0, 255]);
  assert.deepEqual(pixel(pointer.saved, 29, 29), [0, 0, 0, 255]);
  assert.deepEqual(pixel(keyboard.saved, 30, 30), [120, 160, 200, 255]);
  assert.notDeepEqual(keyboard.saved, new Uint8Array([9, 8, 7]));
  assert.deepEqual(keyboard.source, new Uint8Array(3));
  assert.deepEqual(pointer.source, new Uint8Array(3));
});

test("failed redaction sends no source bytes and discard clears the pending capture", async (t) => {
  const browserId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  const snapshot = makeSnapshot("workspace-mask-failure", 2, null);
  snapshot.brief.sourceIds = ["reference-ui"];
  const chatState = makeCaptureChatState(snapshot);
  const source = new Uint8Array([9, 8, 7]);
  let reviewCalls = 0;
  let discarded: unknown;
  const mounted = createMounted({
    getPackWorkspace: async () => snapshot,
    getPackChatState: () => chatState,
    getPackReferences: () => [{ referenceId: "reference-ui", url: "https://example.test/" }],
    getPackBrowserId: () => browserId,
    capturePackBrowserEvidence: async (request) => ({
      schemaVersion: 1,
      binding: request.binding,
      captureId: "capture-failed-mask",
      referenceId: request.referenceId,
      surfaceId: request.surfaceId,
      profileId: request.profileId,
      stateDescription: request.stateDescription,
      sha256: "e".repeat(64),
      capturedAt: "2026-11-07T18:00:00.000Z",
      width: 100,
      height: 80,
      provenance: {
        kind: "synthetic-browser-fixture",
        workspaceId: request.binding.workspaceId,
        workspaceRevision: request.binding.expectedWorkspaceRevision,
        workspaceGeneration: 1,
        browserId,
        browserOwnerGeneration: 1,
        navigationGeneration: 1,
        captureContext: {
          referenceId: request.referenceId,
          surfaceId: request.surfaceId,
          profileId: request.profileId,
          stateDescription: request.stateDescription,
        },
        fixtureId: "synthetic-reference",
      },
      bytes: source,
    }),
    reviewPackBrowserEvidenceRights: async () => {
      reviewCalls++;
      return makeReviewedFixtureEvidence();
    },
    discardPackBrowserCapture: async (request) => {
      discarded = request;
      return true;
    },
  });
  t.after(mounted.dispose);
  await flushPromises();
  findButton(mounted.root, "Capture page").click();
  await flushPromises();
  findButton(mounted.root, "Mark private areas").click();
  const frame = mounted.root.descendants().find((element) =>
    element.className.split(/\s+/u).includes("pack-capture-frame")
  );
  assert.ok(frame);
  const key = (value: string) => frame.dispatch("keydown", {
    key: value,
    shiftKey: true,
    preventDefault() {},
  });
  key("ArrowRight");
  key("ArrowDown");
  key("Enter");
  key("ArrowRight");
  key("ArrowRight");
  key("ArrowDown");
  key("ArrowDown");
  key("Enter");
  findButton(mounted.root, "Confirm capture review").click();
  activeDocument.failCanvasSave = true;
  findButton(mounted.root, "Confirm and add evidence").click();
  await flushPromises();
  assert.equal(reviewCalls, 0);
  assert.deepEqual(source, new Uint8Array([9, 8, 7]));
  assert.match(mounted.root.textContent, /redacted capture could not be saved/i);
  findButton(mounted.root, "Discard capture").click();
  await flushPromises();
  assert.deepEqual(JSON.parse(JSON.stringify(discarded)), {
    binding: {
      workspaceId: snapshot.workspaceId,
      expectedWorkspaceRevision: snapshot.revision,
      requestId: snapshot.request?.requestId ?? null,
      candidateId: snapshot.candidate?.candidateId ?? null,
      expectedCandidateRevision: snapshot.candidate?.revision ?? null,
      candidateHash: snapshot.candidate?.contentHash ?? null,
      browserEpoch: null,
    },
    captureId: "capture-failed-mask",
  });
  assert.deepEqual(source, new Uint8Array(3));
});

test("an accepted Pack saves its exact identity to a cue before opening the matching component preview", async () => {
  const initial = withBuiltCandidate(makeSnapshot("workspace-demo", 2));
  const packageHash = "b".repeat(64);
  const acceptedRecord = makeAcceptedPackRecord();
  const target: PackDemoTarget = {
    projectId: "demo-ui",
    projectName: "Demo UI",
    projectVersion: "demo-version-1",
    editionId: "edition-ui",
    editionName: "Overview",
    canSave: true,
    blockedReason: null,
    cues: [{ id: "cue-ui", label: "Overview cue", componentRef: null }],
  };
  const savedReferences: Array<{
    projectId: string;
    editionId: string;
    cueId: string;
    componentRef: { packId: string; packVersion: string; componentId: string };
    projectVersion: string;
  }> = [];
  const mounted = createMounted({
    getPackWorkspace: async () => initial,
    getPackLibraryAcceptanceData: async (binding) => makeAcceptancePreview(initial, binding),
    acceptPackLibrary: async (_binding, contentHash) => {
      assert.equal(contentHash, packageHash);
      return acceptedRecord;
    },
    getDemoTarget: () => target,
    addPackToDemo: async (projectId, editionId, cueId, componentRef, projectVersion) => {
      savedReferences.push({ projectId, editionId, cueId, componentRef, projectVersion });
      target.cues[0]!.componentRef = componentRef;
    },
    sendPackCreatorCommand: async (command) => {
      assert.ok(command.kind === "open-preview" || command.kind === "close-preview");
      const revision = command.binding.expectedWorkspaceRevision + 1;
      return {
        ...initial,
        revision,
        preview: command.kind === "close-preview"
          ? {
            schemaVersion: 1,
            status: "closed",
            binding: null,
            findings: [{
              code: "preview-crash",
              severity: "info",
              message: "Preview closed.",
              componentId: null,
              path: null,
            }],
          }
          : {
            schemaVersion: 1,
            status: "initializing",
            binding: {
              workspaceId: initial.workspaceId,
              workspaceRevision: revision,
              requestId: "request-ui",
              candidateId: initial.candidate!.candidateId,
              candidateRevision: initial.candidate!.revision,
              candidateHash: initial.candidate!.contentHash,
              buildHash: "c".repeat(64),
              epoch: 1,
            },
            findings: [],
          },
      };
    },
  });
  await flushPromises();

  findButton(mounted.root, "Review Pack acceptance").click();
  await flushPromises();
  findButton(mounted.root, "Accept this exact Pack version").click();
  await flushPromises();
  findButton(mounted.root, "Save Pack reference to cue").click();
  await flushPromises();

  assert.deepEqual(JSON.parse(JSON.stringify(savedReferences)), [{
    projectId: "demo-ui",
    editionId: "edition-ui",
    cueId: "cue-ui",
    componentRef: {
      packId: "sample-pack",
      packVersion: "0.1.0",
      componentId: "overview",
    },
    projectVersion: "demo-version-1",
  }]);
  findButton(mounted.root, "Open component preview").click();
  await flushPromises();

  const previewCommand = mounted.commands.at(-1);
  assert.equal(previewCommand?.kind, "open-preview");
  assert.match(mounted.root.textContent, /saved Demo component is open in the Pack preview/);
  assert.match(mounted.root.textContent, /This is not full Demo playback/);
  findButton(mounted.root, "Close preview").click();
  await flushPromises();
  assert.match(mounted.root.textContent, /Pack component preview closed\./);
  mounted.dispose();
});

test("reopens an accepted Pack by exact version and saves its component reference to a Demo cue", async () => {
  const record = makeAcceptedPackRecord();
  const details = makeAcceptedPackDetails();
  const target: PackDemoTarget = {
    projectId: "demo-library-ui",
    projectName: "Library Demo",
    projectVersion: "demo-library-version",
    editionId: "edition-library",
    editionName: "Overview",
    canSave: true,
    blockedReason: null,
    cues: [{ id: "cue-library", label: "Overview cue", componentRef: null }],
  };
  const savedReferences: unknown[] = [];
  const mounted = createMounted({
    listAcceptedPacks: async () => [record],
    loadAcceptedPack: async (packId, version) => {
      assert.equal(packId, record.packId);
      assert.equal(version, record.version);
      return details;
    },
    getDemoTarget: () => target,
    addPackToDemo: async (projectId, editionId, cueId, componentRef, projectVersion) => {
      savedReferences.push({ projectId, editionId, cueId, componentRef, projectVersion });
      target.cues[0]!.componentRef = componentRef;
    },
  });
  await flushPromises();

  assert.match(mounted.root.textContent, /version 0\.1\.0/u);
  findButton(mounted.root, "Open accepted Pack").click();
  await flushPromises();
  assert.match(mounted.root.textContent, /Reusable components · Version 0\.1\.0/u);

  findButton(mounted.root, "Add to selected Demo cue").click();
  await flushPromises();
  assert.deepEqual(JSON.parse(JSON.stringify(savedReferences)), [{
    projectId: "demo-library-ui",
    editionId: "edition-library",
    cueId: "cue-library",
    componentRef: {
      packId: "sample-pack",
      packVersion: "0.1.0",
      componentId: "overview",
    },
    projectVersion: "demo-library-version",
  }]);
  assert.match(mounted.root.textContent, /Already in this cue/);
  mounted.dispose();
});

test("shows an explicit error when the accepted Pack disappears before it is reopened", async () => {
  const record = makeAcceptedPackRecord();
  const mounted = createMounted({
    listAcceptedPacks: async () => [record],
    loadAcceptedPack: async () => null,
  });
  await flushPromises();

  findButton(mounted.root, "Open accepted Pack").click();
  await flushPromises();
  assert.match(mounted.root.textContent, /was not found\. Refresh the library and try again/);
  assert.doesNotMatch(mounted.root.textContent, /sample-pack|[a-f0-9]{64}/u);
  mounted.dispose();
});

test("ignores an accepted Pack load that finishes after the panel closes", async () => {
  const record = makeAcceptedPackRecord();
  const load = deferred<AcceptedPackBrowserItemV1 | null>();
  const mounted = createMounted({
    listAcceptedPacks: async () => [record],
    loadAcceptedPack: async () => load.promise,
  });
  await flushPromises();
  findButton(mounted.root, "Open accepted Pack").click();
  await flushPromises();
  mounted.dispose();
  const beforeLateResult = mounted.root.textContent;

  load.resolve(makeAcceptedPackDetails());
  await flushPromises();
  assert.equal(mounted.root.textContent, beforeLateResult);
  assert.doesNotMatch(mounted.root.textContent, /sample-pack|[a-f0-9]{64}/u);
});

test("a stale Demo save error stays visible and does not report a saved reference", async () => {
  const initial = withCandidate(makeSnapshot("workspace-stale-demo", 2));
  const target: PackDemoTarget = {
    projectId: "demo-ui",
    projectName: "Demo UI",
    projectVersion: "demo-version-1",
    editionId: "edition-ui",
    editionName: "Overview",
    canSave: true,
    blockedReason: null,
    cues: [{ id: "cue-ui", label: "Overview cue", componentRef: null }],
  };
  const mounted = createMounted({
    getPackWorkspace: async () => initial,
    getPackLibraryAcceptanceData: async (binding) => makeAcceptancePreview(initial, binding),
    acceptPackLibrary: async () => makeAcceptedPackRecord(),
    getDemoTarget: () => target,
    addPackToDemo: async () => {
      throw new Error("The Demo version changed. Refresh Pack Creator and try again.");
    },
  });
  await flushPromises();

  findButton(mounted.root, "Review Pack acceptance").click();
  await flushPromises();
  findButton(mounted.root, "Accept this exact Pack version").click();
  await flushPromises();
  findButton(mounted.root, "Save Pack reference to cue").click();
  await flushPromises();

  assert.match(mounted.root.textContent, /The Demo version changed/);
  assert.doesNotMatch(mounted.root.textContent, /Saved sample-pack@0\.1\.0\/overview to Demo UI/);
  mounted.dispose();
});
