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
  PackWorkspaceIntakeV1,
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
  createPackPreviewSettingsControl,
  packPreviewExecutionModeText,
  packPreviewStatusText,
} from "../src/renderer/pack-preview.js";
import { packPreviewStateSchemaV1 } from "../src/shared/pack-runtime.js";
import type { PackPreviewSettingsStatusV1 } from "../src/shared/pack-preview-settings.js";

let packCreatorUi: typeof import("../src/renderer/pack-creator.js");
let rendererContext: Record<string, unknown>;
let activeDocument: MockDocument;

type MockEvent = { preventDefault?: () => void };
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
  selectionStart: number | null = 0;
  selectionEnd: number | null = 0;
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

  createElement(tag: string): MockElement {
    switch (tag.toLowerCase()) {
      case "input": return new MockInputElement(this, tag);
      case "textarea": return new MockTextAreaElement(this, tag);
      case "select": return new MockSelectElement(this, tag);
      case "button": return new MockButtonElement(this, tag);
      case "form": return new MockFormElement(this, tag);
      default: return new MockElement(this, tag.toLowerCase());
    }
  }
}

class MockInputElement extends MockElement {}
class MockTextAreaElement extends MockElement {}
class MockSelectElement extends MockElement {}
class MockFormElement extends MockElement {}
class MockButtonElement extends MockElement {}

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
    structuredClone,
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
  getPackWorkspace?: PackCreatorOptions["api"]["getPackWorkspace"];
  createPackWorkspace?: PackCreatorOptions["api"]["createPackWorkspace"];
  listPackWorkspaces?: PackCreatorOptions["api"]["listPackWorkspaces"];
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
  reviewPackBrowserEvidenceRights?: PackCreatorOptions["api"]["reviewPackBrowserEvidenceRights"];
  closePackWorkspace?: PackCreatorOptions["api"]["closePackWorkspace"];
  packOwner?: PackCreatorOptions["api"]["packWorkspace"]["owner"];
  getPackSendDisclosure?: PackCreatorOptions["api"]["getPackSendDisclosure"];
  getPackLibraryAcceptanceData?: PackCreatorOptions["api"]["getPackLibraryAcceptanceData"];
  acceptPackLibrary?: PackCreatorOptions["api"]["acceptPackLibrary"];
  referenceBrowser?: PackCreatorOptions["api"]["referenceBrowser"];
  getDemoTarget?: PackCreatorOptions["getDemoTarget"];
  addPackToDemo?: PackCreatorOptions["addPackToDemo"];
  onWorkspaceChange?: PackCreatorOptions["onWorkspaceChange"];
  beforeCloseWorkspace?: PackCreatorOptions["beforeCloseWorkspace"];
  registerExitGuard?: PackCreatorOptions["registerExitGuard"];
  savePackCandidate?: PackCreatorOptions["api"]["savePackCandidate"];
  createPackIconCollection?: PackCreatorOptions["api"]["createPackIconCollection"];
  getPackIconCollection?: PackCreatorOptions["api"]["getPackIconCollection"];
  reviewPackIconRights?: PackCreatorOptions["api"]["reviewPackIconRights"];
} = {}) {
  activeDocument = new MockDocument();
  rendererContext.document = activeDocument;
  const root = activeDocument.createElement("main");
  let changeListener: ((snapshot: PackWorkspaceSnapshotV1) => void) | null = null;
  let unsubscribeCount = 0;
  const commands: PackCreatorCommandV1[] = [];
  let iconChangeListener: ((snapshot: PackIconCollectionWorkspaceSnapshotV2) => void) | null = null;
  const api: PackCreatorOptions["api"] = {
    createPackWorkspace: options.createPackWorkspace ?? (async () => makeSnapshot("workspace-created", 0, null)),
    createPackIconCollection: options.createPackIconCollection ?? (async () => {
      throw new Error("No icon Pack intake is configured for this test.");
    }),
    loadPackIconCollection: async () => null,
    getPackIconCollection: options.getPackIconCollection ?? (async () => null),
    listPackIconCollectionDrafts: async () => [],
    closePackIconCollection: async () => true,
    addPackIconFiles: async () => {
      throw new Error("No icon files are configured for this test.");
    },
    selectPackIconAssets: async () => {
      throw new Error("No icon selection is configured for this test.");
    },
    reviewPackIconRights: options.reviewPackIconRights ?? (async () => {
      throw new Error("No icon rights review is configured for this test.");
    }),
    startPackIconCreationTask: async () => {
      throw new Error("No icon creation is configured for this test.");
    },
    stopPackIconCreationTask: async () => {
      throw new Error("No icon task is configured for this test.");
    },
    previewPackIcon: async () => {
      throw new Error("No icon preview is configured for this test.");
    },
    readPackIconPreview: async () => {
      throw new Error("No icon preview is configured for this test.");
    },
    acceptPackIconCollection: async () => {
      throw new Error("No icon acceptance is configured for this test.");
    },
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
    } as PackCreatorOptions["api"]["packWorkspace"],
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
    onPackWorkspaceChanged: (listener) => {
      changeListener = listener;
      return () => {
        unsubscribeCount += 1;
        changeListener = null;
      };
    },
  };
  const copilotState: ReturnType<PackCreatorOptions["getCopilotState"]> = options.getCopilotState?.() ?? {
    state: "failed",
    ready: false,
    message: "No Copilot account is connected.",
    models: [],
    selectedModelId: "",
  };
  const dispose = packCreatorUi.mountPackCreator(root as unknown as HTMLElement, {
    api,
    getCopilotState: () => copilotState,
    refreshCopilot: async () => {},
    getDemoTarget: options.getDemoTarget ?? (() => null),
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

function findButton(root: MockElement, label: string): MockElement {
  const button = root.descendants().find((element) =>
    element.tagName === "button" && element.textContent === label
  );
  assert.ok(button, `Expected a button named "${label}".`);
  return button;
}

function fillCreateForm(root: MockElement): void {
  for (const [id, value] of [
    ["pack-create-product-name", "Product New"],
    ["pack-create-surfaces", "Website home\nReusable button collection"],
  ] as const) {
    const control = findById(root, id);
    assert.ok(control);
    control.value = value;
    control.dispatch("input");
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

async function flushPromises(): Promise<void> {
  await new Promise<void>((resolve) => setImmediate(resolve));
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
      name: "Sample Pack",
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
    name: "Sample Pack",
    product: { productId: "sample-product", name: "Sample Product" },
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

test("generic icon intake creates a named reusable draft without exposing workspace IDs", async (t) => {
  let captured: unknown = null;
  const harness = createMounted({
    createPackIconCollection: async (intake) => {
      captured = intake;
      const snapshot = makeIconSnapshot("icon-workspace-ui", intake.productName);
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
            name: intake.productName,
            product: { productId: "product-icon-ui", name: intake.productName },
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
  findButton(harness.root, "Create an icon collection").click();
  await flushPromises();
  for (const [id, value] of [
    ["pack-icon-product-name", "Reusable UI Resources"],
    ["pack-icon-version", "2.0.0"],
    ["pack-icon-intended-contents", "An icon resource collection for interface design."],
    ["pack-icon-references", "https://example.com/resources"],
  ] as const) {
    const control = findById(harness.root, id);
    assert.ok(control, `Expected ${id}.`);
    control.value = value;
    control.dispatch("input");
  }
  findButton(harness.root, "Create and save icon draft").click();
  await flushPromises();

  assert.deepEqual(captured, {
    schemaVersion: 2,
    productName: "Reusable UI Resources",
    version: "2.0.0",
    intendedContents: "An icon resource collection for interface design.",
    references: ["https://example.com/resources"],
  });
  assert.match(harness.root.textContent, /Reusable UI Resources/u);
  assert.match(harness.root.textContent, /Package SHA-256: b{64}/u);
  assert.doesNotMatch(harness.root.textContent, /icon-workspace-ui|product-icon-ui/u);
});

test("icon rights review enables after the source and terms are reviewed", async (t) => {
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
  let captured: unknown = null;
  const harness = createMounted({
    getPackIconCollection: async () => snapshot,
    reviewPackIconRights: async (request) => {
      captured = request;
      return snapshot;
    },
  });
  t.after(harness.dispose);
  await flushPromises();

  const review = findButton(harness.root, "Record review for navigation");
  assert.equal(review.disabled, true);
  for (const [id, value] of [
    ["pack-icon-license-text", "The source terms allow inclusion."],
    ["pack-icon-restrictions", "Keep attribution with the collection."],
    ["pack-icon-attribution", "Source repository"],
  ] as const) {
    const control = findById(harness.root, id);
    assert.ok(control, `Expected ${id}.`);
    control.value = value;
    control.dispatch("input");
  }
  const checkboxes = harness.root.descendants().filter((element) =>
    element.tagName === "input" && element.type === "checkbox"
  );
  const contentReview = checkboxes.find((checkbox) =>
    checkbox.parentElement?.textContent.includes("I reviewed the source content and terms.")
  );
  const packPermission = checkboxes.find((checkbox) =>
    checkbox.parentElement?.textContent.includes("I can include this icon in the Pack.")
  );
  assert.ok(contentReview);
  assert.ok(packPermission);
  contentReview.checked = true;
  contentReview.dispatch("change");
  assert.equal(review.disabled, true);
  packPermission.checked = true;
  packPermission.dispatch("change");
  assert.equal(review.disabled, false);

  review.click();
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
    licenseText: "The source terms allow inclusion.",
    restrictions: ["Keep attribution with the collection."],
    attribution: "Source repository",
    allowPackAsset: true,
  });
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

test("the formatted current brief is not treated as an unapplied edit", () => {
  const brief = makeSnapshot().brief;
  assert.equal(packCreatorUi.hasUnappliedBriefDraft(JSON.stringify(brief, null, 2), brief), false);
  assert.equal(packCreatorUi.hasUnappliedBriefDraft(`${JSON.stringify(brief, null, 2)} `, brief), true);
  assert.equal(packCreatorUi.hasUnappliedBriefDraft(null, brief), false);
});

test("generated source stays in the text editor value", () => {
  const editor: Pick<HTMLTextAreaElement, "value"> = { value: "" };
  const source = '<script>alert("not executed")</script>\nexport default function Pack() {}';
  packCreatorUi.setGeneratedSourceText(editor, source);
  assert.equal(editor.value, source);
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
    effectiveMode: "sandboxed",
  })), "MXC requested; capability checked.");
});

test("Pack preview controls share the current-session mode and show the warning only when selected", async (t) => {
  const previousDocument = globalThis.document;
  activeDocument = new MockDocument();
  Object.defineProperty(globalThis, "document", { configurable: true, value: activeDocument });
  t.after(() => {
    if (previousDocument === undefined) delete (globalThis as { document?: Document }).document;
    else Object.defineProperty(globalThis, "document", { configurable: true, value: previousDocument });
  });

  let settings: PackPreviewSettingsStatusV1 = {
    schemaVersion: 1,
    mode: "isolated",
    revision: 0,
    capability: { state: "supported", reason: "checked fixture" },
    effectiveMode: "sandboxed",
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
        effectiveMode: enabled ? "sandboxed" : "non-sandboxed",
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
  assert.equal(previewControl.host.querySelector(".pack-preview-warning"), null);
  assert.equal(settingsControl.host.querySelector(".pack-preview-warning"), null);

  previewToggle.checked = true;
  previewToggle.dispatch("change");
  await flushPromises();
  assert.equal(settings.mode, "non-isolated");
  assert.equal((previewControl.host.querySelector("input") as unknown as MockElement).checked, true);
  assert.equal((settingsControl.host.querySelector("input") as unknown as MockElement).checked, true);
  assert.match(previewControl.host.querySelector(".pack-preview-warning")?.textContent ?? "", /ordinary Windows process/);
  assert.match(settingsControl.host.querySelector(".pack-preview-warning")?.textContent ?? "", /ordinary Windows process/);

  const updatedSettingsToggle = settingsControl.host.querySelector("input") as unknown as MockElement;
  updatedSettingsToggle.checked = false;
  updatedSettingsToggle.dispatch("change");
  await flushPromises();
  assert.equal(settings.mode, "isolated");
  assert.equal((previewControl.host.querySelector("input") as unknown as MockElement).checked, false);
  assert.equal((settingsControl.host.querySelector("input") as unknown as MockElement).checked, false);
  assert.equal(previewControl.host.querySelector(".pack-preview-warning"), null);
  assert.equal(settingsControl.host.querySelector(".pack-preview-warning"), null);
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

test("technical intake settings stay inside Advanced settings", async () => {
  const mounted = createMounted({ getPackWorkspace: async () => null });
  await flushPromises();
  const advanced = mounted.root.descendants().find((element) => element.tagName === "details");
  assert.ok(advanced);
  assert.equal(advanced.contains(findById(mounted.root, "pack-create-width")), true);
  assert.equal(advanced.contains(findById(mounted.root, "pack-create-height")), true);
  mounted.dispose();
});

test("the mounted brief editor keeps the form user-facing and saves the applied brief", async () => {
  const initial = makeSnapshot("workspace-brief", 3, null);
  const changedBrief = { ...initial.brief, request: "Create a revised overview surface." };
  let commandResult = initial;
  const mounted = createMounted({
    getPackWorkspace: async () => initial,
    sendPackCreatorCommand: async (command) => {
      commandResult = { ...initial, revision: 4, brief: command.kind === "update-brief" ? command.brief : initial.brief };
      return commandResult;
    },
  });
  await flushPromises();

  const editor = findById(mounted.root, "pack-brief-request");
  assert.ok(editor);
  editor.value = changedBrief.request;
  editor.dispatch("input");
  const apply = findButton(mounted.root, "Apply brief");
  assert.equal(apply.disabled, false);
  apply.click();
  await flushPromises();

  assert.deepEqual(JSON.parse(JSON.stringify(mounted.commands[0])), {
    schemaVersion: 1,
    kind: "update-brief",
    binding: {
      workspaceId: "workspace-brief",
      expectedWorkspaceRevision: 3,
      requestId: null,
      candidateId: null,
      expectedCandidateRevision: null,
      candidateHash: null,
      browserEpoch: null,
    },
    brief: changedBrief,
  });
  assert.equal(commandResult.revision, 4);
  assert.match(mounted.root.textContent, /Brief saved\./);
  mounted.dispose();
});

test("the mounted candidate editor activates Apply and sends edited source", async () => {
  const initial = withCandidate(makeSnapshot("workspace-candidate", 5, null));
  const mounted = createMounted({
    getPackWorkspace: async () => initial,
    sendPackCreatorCommand: async (command) => {
      assert.equal(command.kind, "replace-source");
      return {
        ...initial,
        revision: 6,
        candidate: {
          ...initial.candidate!,
          revision: 2,
          contentHash: "b".repeat(64),
          output: command.candidate,
        },
      };
    },
  });
  await flushPromises();

  const mode = mounted.root.querySelectorAll("select")
    .find((element) => element.dataset.packFocus === "candidate-editor-mode");
  assert.ok(mode);
  mode.value = "src/Overview.tsx";
  mode.dispatch("change");
  const editor = mounted.root.querySelectorAll("textarea")
    .find((element) => element.dataset.packFocus === "candidate-editor");
  assert.ok(editor);
  const changedSource = "export default function Overview() { return <main>Edited</main>; }";
  editor.value = changedSource;
  editor.dispatch("input");
  const apply = findButton(mounted.root, "Apply candidate edits");
  assert.equal(apply.disabled, false);
  apply.click();
  await flushPromises();

  assert.equal(mounted.commands.length, 1);
  assert.equal(mounted.commands[0]?.kind, "replace-source");
  assert.deepEqual(
    JSON.parse(JSON.stringify(mounted.commands[0]?.binding)),
    {
      workspaceId: "workspace-candidate",
      expectedWorkspaceRevision: 5,
      requestId: null,
      candidateId: "candidate-ui",
      expectedCandidateRevision: 1,
      candidateHash: "a".repeat(64),
      browserEpoch: null,
    },
  );
  const command = mounted.commands[0];
  assert.ok(command?.kind === "replace-source");
  assert.equal(command.candidate.files.find((file) => file.path === "src/Overview.tsx")?.content, changedSource);
  mounted.dispose();
});

test("closing an untouched workspace asks for a Save, Discard, or Stay decision", async () => {
  const mounted = createMounted({ getPackWorkspace: async () => makeSnapshot("workspace-close", 2, null) });
  await flushPromises();
  findButton(mounted.root, "Close workspace").click();
  assert.match(mounted.root.textContent, /Save changes before leaving\?/);
  assert.doesNotMatch(mounted.root.textContent, /Your editor changes are not applied/);
  mounted.dispose();
});

test("workspace changes reach the reference view and close waits for browser cleanup", async () => {
  const first = makeSnapshot("workspace-close", 2, null);
  const changes: Array<PackWorkspaceSnapshotV1 | null> = [];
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
  findButton(mounted.root, "Close workspace").click();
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
  findButton(mounted.root, "Close workspace").click();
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
  findButton(mounted.root, "Close workspace").click();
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
  findButton(mounted.root, "Close workspace").click();
  assert.match(mounted.root.textContent, /This revision is saved/);
  assert.doesNotMatch(mounted.root.textContent, /Your editor changes are not applied/);
  mounted.dispose();
});

test("a create event before its result allows the authoritative same-workspace result", async () => {
  const createResult = deferred<PackWorkspaceSnapshotV1>();
  let requestedIntake: PackWorkspaceIntakeV1 | null = null;
  const mounted = createMounted({
    createPackWorkspace: (intake) => {
      requestedIntake = intake;
      return createResult.promise;
    },
  });
  await flushPromises();
  fillCreateForm(mounted.root);
  findButton(mounted.root, "Create Pack").click();

  mounted.emit(makeSnapshot("workspace-create-race", 0, null));
  const actualIntake = requestedIntake as PackWorkspaceIntakeV1 | null;
  assert.ok(actualIntake);
  assert.deepEqual(JSON.parse(JSON.stringify(actualIntake)), {
    schemaVersion: 1,
    productName: "Product New",
    surfaces: ["Website home", "Reusable button collection"],
    references: [],
    advanced: { width: 1280, height: 800, theme: "light" },
  });
  const createdBrief: PackBriefV1 = {
    ...makeSnapshot("workspace-create-race", 1, null).brief,
    product: { productId: "product-new", name: actualIntake.productName },
    surfaces: actualIntake.surfaces.map((description, index) => ({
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
  findButton(mounted.root, "Close workspace").click();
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
  const mounted = createMounted({
    createPackWorkspace: () => createResult.promise,
  });
  await flushPromises();
  fillCreateForm(mounted.root);
  findButton(mounted.root, "Create Pack").click();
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
  assert.match(mounted.root.textContent, /Browser capture is not available yet/);
  assert.doesNotMatch(mounted.root.textContent, /Open Bing reference|Open synthetic fixture/);
  mounted.dispose();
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

  assert.match(mounted.root.textContent, /Version 0\.1\.0/u);
  findButton(mounted.root, "Open accepted Pack").click();
  await flushPromises();
  assert.match(mounted.root.textContent, /Sample Pack · Version 0\.1\.0/u);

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
  assert.doesNotMatch(mounted.root.textContent, /Sample Pack · sample-pack@0\.1\.0/);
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
  assert.doesNotMatch(mounted.root.textContent, /Sample Pack · sample-pack@0\.1\.0/);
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
