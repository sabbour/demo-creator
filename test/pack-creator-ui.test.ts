import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { runInNewContext } from "node:vm";
import test, { before } from "node:test";
import * as ts from "typescript";
import { chromium } from "playwright-core";
import type {
  PackCreatorCommandV1,
  PackBriefV1,
  PackCreationTaskV1,
  PackWorkspaceSnapshotV1,
} from "../src/shared/pack-creator.js";
import { packBriefSchemaV1 } from "../src/shared/pack-creator.js";
import { componentPackCoverage } from "../src/shared/pack-component-coverage.js";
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
import type {
  PackConversationState,
  PackCreatorOptions,
  PackDemoTarget,
} from "../src/renderer/pack-creator.js";
import { createPackIconCollectionManifestV2 } from "./pack-creator-fixtures.js";
import {
  packPreviewExecutionModeText,
  packPreviewStatusText,
} from "../src/renderer/pack-preview.js";
import { rendererErrorText } from "../src/renderer/renderer-error-text.js";
import { shouldCollapsePackChatFailure } from "../src/renderer/pack-chat-request.js";
import { summarizePackCaptureGroup } from "../src/renderer/pack-capture-group-summary.js";
import { activeCaptureTuples, captureIdentityGap, captureIdentityReasonMessage, captureIdentityTupleReason,
  packCaptureIdentityMessage } from "../src/shared/pack-capture-identity.js";

test("renderer source does not create CSP-blocked inline style attributes", async () => {
  const pending = ["src/renderer"];
  const files: string[] = [];
  while (pending.length) {
    const directory = pending.pop()!;
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const item = path.join(directory, entry.name);
      if (entry.isDirectory()) pending.push(item);
      else if (entry.isFile() && entry.name.endsWith(".ts")) files.push(item);
    }
  }
  for (const file of files) {
    assert.doesNotMatch(await readFile(file, "utf8"),
      /setAttribute\(["']style["']/u, file);
  }
});

test("Component Pack Chat offers both accepted Pack kinds and exact unavailable pills", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  assert.match(source, /window\.demoCreator\.listAcceptedPackReferences\(""\)/);
  assert.match(source, /includePackReferences \? packMentionChoices\.map/);
  assert.match(source, /Icon Pack ·|acceptedPackKindLabel\(choice\.kind\)/);
  assert.match(source, /Component Pack/);
  assert.match(source, /openPackReferenceMention/);
  assert.match(source, /contentHash === mention\.contentHash/);
  assert.match(source, /chat-mention-unavailable/);
});

test("New Pack intake mentions load accepted Pack References and show an empty picker", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const parsed = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const names = new Set([
    "filterChatMentionOptions",
    "getMentionOptions",
    "openMentionPicker",
    "refreshPackMentionChoices",
    "renderChatMentionPicker",
  ]);
  const declarations = parsed.statements.filter((statement): statement is ts.FunctionDeclaration =>
    ts.isFunctionDeclaration(statement) && Boolean(statement.name && names.has(statement.name.text)));
  const code = ts.transpileModule(declarations.map((item) => item.getText(parsed)).join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const choices = [{
    packId: "pack-icons",
    version: "1.0.0",
    contentHash: "hash",
    name: "Fluent icons",
    kind: "icons",
    itemCount: 4,
  }];
  let listCalls = 0;
  const attributes = new Map<string, string>();
  const input = {
    value: "@",
    selectionStart: 1,
    selectionEnd: 1,
    setAttribute(name: string, value: string) { attributes.set(name, value); },
    removeAttribute(name: string) { attributes.delete(name); },
  };
  const picker = { hidden: true };
  const empty = { hidden: true };
  const list = {
    disabled: false,
    setOptions(options: unknown[]) { assert.equal(options.length, 0); },
    querySelector: () => null,
  };
  const context = {
    packScreen: true,
    packIntakeState: { intakeId: "intake-1" },
    packChatWorkspaceSnapshot: null,
    packMentionChoices: [] as typeof choices,
    packMentionChoicesLoaded: false,
    packReferenceGeneration: 1,
    packChatNotice: "",
    packNotice: "",
    visibleChatMentionOptions: [] as unknown[],
    activeChatMentionValue: "",
    mentionInsertionRange: null as null | { start: number; end: number },
    chatMessageInput: input,
    chatMentionPicker: picker,
    chatMentionList: list,
    chatMentionEmpty: empty,
    chatBusy: false,
    project: null,
    validPackBrowserMention: () => null,
    acceptedPackReferenceKey: (choice: typeof choices[number]) =>
      `${choice.packId}:${choice.version}:${choice.contentHash}`,
    acceptedPackReferenceLabel: (choice: typeof choices[number]) =>
      `${choice.name} ${choice.version}`,
    acceptedPackKindLabel: () => "Icon Pack",
    acceptedPackItemLabel: () => "4 icons",
    window: { demoCreator: { listAcceptedPackReferences: async (query: string) => {
      assert.equal(query, "");
      listCalls += 1;
      return choices;
    } } },
    renderMentionTokens: () => undefined,
    renderChatPanel: () => undefined,
    rendererErrorText: (error: Error) => error.message,
    closeMentionPicker: () => undefined,
    document: {},
  };
  runInNewContext(`${code}
    globalThis.refresh = refreshPackMentionChoices;
    globalThis.options = getMentionOptions;
    globalThis.open = openMentionPicker;`, context) as Record<string, unknown>;

  await ((context as Record<string, unknown>).refresh as (
    binding: unknown, generation: number,
  ) => Promise<void>)(
    null,
    context.packReferenceGeneration,
  );
  assert.equal(listCalls, 1);
  assert.deepEqual(context.packMentionChoices, choices);
  assert.equal(((context as Record<string, unknown>).options as () => unknown[])().length, 1);

  context.packMentionChoices = [];
  context.packMentionChoicesLoaded = true;
  ((context as Record<string, unknown>).open as (start: number, end: number) => void)(0, 1);
  assert.equal(picker.hidden, false);
  assert.equal(empty.hidden, false);
});

test("shared workspace notice receives New Pack intake close confirmations", async () => {
  const intake = createPackIntakeState("intake-close-confirm");
  intake.draft = "Create an icon Pack";
  let sharedNotice: MockElement | null = null;
  const mounted = createMounted({
    getPackIntakeState: () => intake,
    setWorkspaceNotice: (content) => {
      sharedNotice = content as unknown as MockElement | null;
    },
  });
  mounted.dispose.openIntake();
  await flushPromises();

  const decision = mounted.dispose.openList();
  await flushPromises();
  const notice = sharedNotice as unknown as MockElement;
  assert.ok(notice);
  assert.equal(notice.hidden, false);
  assert.match(notice.textContent, /Save changes before leaving\?/u);
  assert.equal(notice.querySelectorAll(".pack-close-confirm").length, 1);
  findButton(notice, "Stay").click();
  assert.equal(await decision, false);
  mounted.dispose();
});

test("Pack Reference Open and Remove controls stay separate", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  assert.match(source, /chat-mention-open/);
  assert.match(source, /openPackReferenceMention\(mention\)/);
  assert.match(source, /chat-mention-remove/);
  assert.match(source, /Remove \$\{mention\.packName\} \$\{mention\.version\}/);
  assert.match(source, /event\.key === "Enter"[\s\S]*stopPropagation/);
});

test("Pack Chat mention pills render compact readable labels", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const css = await readFile("src/renderer/styles.css", "utf8");
  assert.match(
    css,
    /\.chat-composer > label \.fui-FluentProvider,[\s\S]*?width: 100%;/u,
  );
  assert.doesNotMatch(
    css,
    /\.chat-composer \.fui-FluentProvider,[\s\S]*?width: 100%;/u,
  );
  assert.match(
    css,
    /\.chat-mention-chip \.fui-FluentProvider,[\s\S]*?width:\s*auto;/u,
  );
  assert.match(source, /fluentIconElement\("folder", "chat-mention-icon"\)/u);

  activeDocument = new MockDocument();
  const container = activeDocument.createElement("div");
  const mention = {
    kind: "pack",
    packId: "pack-a",
    version: "2.0.0",
    contentHash: "hash-a",
    packName: "Azure Icons",
    packKind: "icons",
    label: "Azure Icons 2.0.0",
    start: 0,
    end: 20,
  };
  const context = {
    chatMentionTokensContainer: container,
    chatMentions: [mention],
    packMentionChoicesLoaded: true,
    packMentionChoices: [{
      packId: mention.packId,
      version: mention.version,
      contentHash: mention.contentHash,
      name: mention.packName,
      kind: mention.packKind,
      itemCount: 1,
    }],
    project: null,
    document: activeDocument,
    button: (
      label: string,
      action: () => void,
      options: { className?: string; ariaLabel?: string; disabled?: boolean } = {},
    ) => {
      const control = activeDocument.createElement("button");
      control.textContent = label;
      control.className = options.className ?? "";
      control.disabled = options.disabled ?? false;
      if (options.ariaLabel) control.setAttribute("aria-label", options.ariaLabel);
      control.addEventListener("click", action);
      return control;
    },
    updateFluentButton: (
      target: MockElement,
      update: { children?: MockElement[] },
    ) => {
      if (update.children) target.append(...update.children);
    },
    fluentIconElement: (_name: string, className = "") => {
      const icon = activeDocument.createElement("span");
      icon.className = className;
      return icon;
    },
    fluentTextElement: (_tag: string, text: string, className = "") => {
      const element = activeDocument.createElement("span");
      element.textContent = text;
      element.className = className;
      return element;
    },
    openPackReferenceMention: () => undefined,
    removeChatMention: () => undefined,
  };
  const render = await packRendererFunction("renderMentionTokens", context);

  render();

  const chip = container.children[0];
  assert.ok(chip);
  const open = chip.children[0]!;
  const remove = chip.children[1]!;
  assert.equal(open.textContent, "Azure Icons2.0.0");
  assert.equal(open.getAttribute("aria-label"), "Open Azure Icons 2.0.0");
  assert.match(open.className, /chat-mention-open/u);
  assert.equal(remove.getAttribute("aria-label"), "Remove Azure Icons 2.0.0");
});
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
let showMockLegacyAuthoringDetails = true;
// Each real fluentIcon call mounts a React root and a FluentProvider.
let fluentIconMounts = 0;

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
  readonly style: Record<string, string> = {};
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

  get firstElementChild(): MockElement | null {
    return this.children[0] ?? null;
  }

  get offsetTop(): number {
    return this.rect.top;
  }

  get clientHeight(): number {
    return this.rect.height;
  }

  get clientWidth(): number {
    return this.rect.width;
  }

  get classList(): { add: (...tokens: string[]) => void; contains: (token: string) => boolean } {
    return {
      add: (...tokens) => {
        this.className = [...new Set([...this.className.split(/\s+/u).filter(Boolean), ...tokens])].join(" ");
      },
      contains: (token) => this.className.split(/\s+/u).includes(token),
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

  prepend(...elements: MockElement[]): void {
    const first = this.children[0] ?? null;
    for (const element of [...elements].reverse()) this.insertBefore(element, first);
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
      const tagClass = selector.match(/^([a-z]+)\.([a-z-]+)$/u);
      if (tagClass) return element.tagName === tagClass[1] &&
        element.className.split(/\s+/u).includes(tagClass[2] ?? "");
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

  closest(selector: string): MockElement | null {
    if (!selector.startsWith(".")) return null;
    let parent = this.parentElement;
    while (parent && !parent.className.split(/\s+/u).includes(selector.slice(1))) parent = parent.parentElement;
    return parent;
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
    crypto: globalThis.crypto,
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
            control.dataset.appearance = String(props.appearance ?? "secondary");
            if (typeof props.title === "string") control.setAttribute("title", props.title);
            return new MockFluentButtonHost(activeDocument, control);
          },
          fluentIcon(name: string, className = "") {
            fluentIconMounts++;
            const icon = activeDocument.createElement("span");
            icon.className = className;
            icon.dataset.icon = name;
            return icon;
          },
          fluentStaticIcon(name: string, className = "") {
            const icon = activeDocument.createElement("span");
            icon.className = className;
            icon.dataset.icon = name;
            return icon;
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
      if (specifier === "./pack-list-preview.js") {
        return {
          renderPackListPreview: (icons: Array<{
            mime: string;
            dataBase64: string;
          }> | undefined) => {
            if (!icons?.length) return null;
            const preview = activeDocument.createElement("div");
            preview.className = "pack-list-thumbnail";
            for (const icon of icons.slice(0, 4)) {
              const image = activeDocument.createElement("img");
              image.setAttribute("src", `data:${icon.mime};base64,${icon.dataBase64}`);
              preview.append(image);
            }
            return preview;
          },
        };
      }
      if (specifier === "./component-pack-editor/editor.js") {
        return {
          coverageReadyStatus: (
            coverage: ReturnType<typeof componentPackCoverage>,
            buildSucceeded: boolean,
          ) => coverage.blockers.length || coverage.fidelityMissing.length || coverage.residualGaps.length
            ? null
            : buildSucceeded ? "The Pack preview is ready." : "No coverage gaps remain.",
          coverageNextAction: (coverage: ReturnType<typeof componentPackCoverage>) =>
            coverage.blockers.length || coverage.fidelityMissing.length || coverage.residualGaps.length
              ? "Open an incomplete group and resolve the remaining evidence or comparison gaps."
              : "Build the Pack preview.",
          renderComponentPackEditor: (
            host: MockElement,
            snapshot: PackWorkspaceSnapshotV1,
            editorOptions: { onClosePreview?(): Promise<void> },
          ) => {
            host.replaceChildren();
            const editor = activeDocument.createElement("section");
            editor.className = "component-pack-editor";
            if (snapshot.fidelity?.length) {
              const result = snapshot.fidelity[0]!;
              editor.append(activeDocument.createElement("h2"));
              editor.children.at(-1)!.textContent = "Component fidelity";
              editor.append(activeDocument.createElement("p"));
              editor.children.at(-1)!.textContent = `${result.status === "differences-found" ? "Differences found" : "Matched"} · ${(result.differingPixelRatio! * 100).toFixed(2)}% pixels differ`;
            }
            if (snapshot.patternFidelity?.length) {
              const result = snapshot.patternFidelity[0]!;
              editor.append(activeDocument.createElement("h2"));
              editor.children.at(-1)!.textContent = "Page and form patterns";
              editor.append(activeDocument.createElement("p"));
              editor.children.at(-1)!.textContent = `${(result.differingPixelRatio! * 100).toFixed(2)}% pixels differ · ${result.structureDifferences.length} structural differences`;
            }
            if (snapshot.coveragePlan) {
              editor.append(activeDocument.createElement("h2"));
              editor.children.at(-1)!.textContent = "Component Pack coverage";
              const coverage = componentPackCoverage(snapshot);
              editor.append(activeDocument.createElement("p"));
              editor.children.at(-1)!.textContent = `Settings pages: ${coverage.pages.find((page) => page.label === "Settings pages")?.count ?? 0} of 2 reviewed examples`;
              editor.append(activeDocument.createElement("p"));
              editor.children.at(-1)!.textContent = `${coverage.design.filter((item) => item.count > 0).length} of 16 categories measured · Gaps that block completion:`;
            }
            if (snapshot.preview.status === "ready" || snapshot.preview.status === "initializing") {
              const close = activeDocument.createElement("button");
              close.textContent = "Close preview";
              close.addEventListener("click", () => { void editorOptions.onClosePreview?.(); });
              editor.append(close);
            }
            host.append(editor);
            return {
              state: {},
              previewTarget: activeDocument.createElement("div"),
              legacyAuthoringDetails: showMockLegacyAuthoringDetails,
            };
          },
        };
      }
      if (specifier === "./renderer-error-text.js") return { rendererErrorText };
      if (specifier === "./pack-capture-group-summary.js") return { summarizePackCaptureGroup };
      if (specifier === "./chat-markdown.js") {
        return {
          renderChatMarkdown(text: string) {
            const host = activeDocument.createElement("div");
            host.className = "chat-markdown";
            host.textContent = text;
            return host;
          },
        };
      }
      if (specifier === "../shared/pack-component-coverage.js") return { componentPackCoverage };
      if (specifier === "../shared/pack-capture-identity.js") return {
        activeCaptureTuples, captureIdentityGap, captureIdentityReasonMessage, captureIdentityTupleReason, packCaptureIdentityMessage,
      };
      throw new Error(`Unexpected renderer import: ${specifier}`);
    },
  };
  runInNewContext(javascript, rendererContext);
  packCreatorUi = module.exports as typeof import("../src/renderer/pack-creator.js");
});

function createMounted(options: {
  getPackIntakeState?: PackCreatorOptions["getPackIntakeState"];
  isPackIntakeWorkspaceRolledBack?: PackCreatorOptions["isPackIntakeWorkspaceRolledBack"];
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
  deletePack?: PackCreatorOptions["api"]["deletePack"];
  onPackDeleted?: PackCreatorOptions["onPackDeleted"];
  startPackCreationTask?: PackCreatorOptions["api"]["startPackCreationTask"];
  continuePackCreationTask?: PackCreatorOptions["api"]["continuePackCreationTask"];
  stopPackCreationTask?: PackCreatorOptions["api"]["stopPackCreationTask"];
  getCopilotState?: PackCreatorOptions["getCopilotState"];
  loadPackWorkspace?: PackCreatorOptions["api"]["loadPackWorkspace"];
  sendPackCreatorCommand?: PackCreatorOptions["api"]["sendPackCreatorCommand"];
  listPackEvidence?: PackCreatorOptions["api"]["listPackEvidence"];
  listAcceptedPacks?: PackCreatorOptions["api"]["listAcceptedPacks"];
  listPackDependencies?: PackCreatorOptions["api"]["listPackDependencies"];
  loadAcceptedPack?: PackCreatorOptions["api"]["loadAcceptedPack"];
  loadAcceptedPackIconCollection?: PackCreatorOptions["api"]["loadAcceptedPackIconCollection"];
  selectPackEvidence?: PackCreatorOptions["api"]["selectPackEvidence"];
  capturePackBrowserEvidence?: PackCreatorOptions["api"]["capturePackBrowserEvidence"];
  discardPackBrowserCapture?: PackCreatorOptions["api"]["discardPackBrowserCapture"];
  reviewPackBrowserEvidence?: PackCreatorOptions["api"]["reviewPackBrowserEvidence"];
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
  openReference?: PackCreatorOptions["openReference"];
  addPackToDemo?: PackCreatorOptions["addPackToDemo"];
  onWorkspaceChange?: PackCreatorOptions["onWorkspaceChange"];
  beforeCloseWorkspace?: PackCreatorOptions["beforeCloseWorkspace"];
  registerExitGuard?: PackCreatorOptions["registerExitGuard"];
  savePackCandidate?: PackCreatorOptions["api"]["savePackCandidate"];
  getPackIconCollection?: PackCreatorOptions["api"]["getPackIconCollection"];
  pagePackIconCollection?: PackCreatorOptions["api"]["pagePackIconCollection"];
  removePackIconAssets?: PackCreatorOptions["api"]["removePackIconAssets"];
  restorePackIconAssets?: PackCreatorOptions["api"]["restorePackIconAssets"];
  loadPackIconCollection?: PackCreatorOptions["api"]["loadPackIconCollection"];
  addPackIconFiles?: PackCreatorOptions["api"]["addPackIconFiles"];
  previewPackIcon?: PackCreatorOptions["api"]["previewPackIcon"];
  readPackIconPreview?: PackCreatorOptions["api"]["readPackIconPreview"];
  acceptPackIconCollection?: PackCreatorOptions["api"]["acceptPackIconCollection"];
  selectPackIconAssets?: PackCreatorOptions["api"]["selectPackIconAssets"];
  startPackIconCreationTask?: PackCreatorOptions["api"]["startPackIconCreationTask"];
  getPackChatState?: PackCreatorOptions["getPackChatState"];
  onPackChatStateChange?: PackCreatorOptions["onPackChatStateChange"];
  onPackLibraryChange?: PackCreatorOptions["onPackLibraryChange"];
  onPackIconAcceptanceProgress?: PackCreatorOptions["onPackIconAcceptanceProgress"];
  onAcceptedPackChange?: PackCreatorOptions["onAcceptedPackChange"];
  updatePackChatFromCanvas?: PackCreatorOptions["api"]["updatePackChatFromCanvas"];
  onFocusPackChat?: PackCreatorOptions["onFocusPackChat"];
  onBeforeCanvasEdit?: PackCreatorOptions["onBeforeCanvasEdit"];
  showLegacyAuthoringDetails?: boolean;
  setWorkspaceNotice?: PackCreatorOptions["setWorkspaceNotice"];
  packExchange?: PackCreatorOptions["packExchange"];
} = {}) {
  showMockLegacyAuthoringDetails = options.showLegacyAuthoringDetails ?? true;
  activeDocument = new MockDocument();
  rendererContext.document = activeDocument;
  const root = activeDocument.createElement("main");
  let changeListener: ((snapshot: PackWorkspaceSnapshotV1, persisted?: boolean) => void) | null = null;
  let unsubscribeCount = 0;
  const commands: PackCreatorCommandV1[] = [];
  let iconChangeListener: ((snapshot: PackIconCollectionWorkspaceSnapshotV2) => void) | null = null;
  let iconAcceptanceProgressListener:
    Parameters<NonNullable<PackCreatorOptions["onPackIconAcceptanceProgress"]>>[0] | null = null;
  const api: PackCreatorOptions["api"] = {
    setPackStrictVisual: async (binding, strictVisual) => ({
      ...makeSnapshot(binding.workspaceId, binding.expectedWorkspaceRevision, null),
      strictVisual,
    }),
    listPackDependencies: options.listPackDependencies ?? (async () => []),
    listPackDependents: async () => [],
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
    pagePackIconCollection: options.pagePackIconCollection ?? (async (request) => {
      const snapshot = await (options.getPackIconCollection ?? (async () => null))();
      const assets = "assets" in (snapshot ?? {}) && Array.isArray((snapshot as { assets?: unknown[] }).assets)
        ? (snapshot as PackIconCollectionWorkspaceSnapshotV2).assets
        : [];
      const list = request.list;
      const selected = list !== "removed";
      const query = (request.query ?? "").trim().toLowerCase();
      const rows = assets.filter((asset) =>
        asset.selected === selected &&
        (!request.category || request.category === "All categories" ||
          (asset.category ?? "Other") === request.category) &&
        (!query || `${asset.name} ${asset.category ?? ""} ${asset.sourceName ?? ""}`.toLowerCase().includes(query)));
      const categories = new Map<string, number>();
      for (const asset of assets.filter((asset) => asset.selected)) {
        const category = asset.category ?? "Other";
        categories.set(category, (categories.get(category) ?? 0) + 1);
      }
      const page = Math.min(request.page, Math.max(1, Math.ceil(rows.length / 64)));
      const pageRows = rows.slice((page - 1) * 64, page * 64).map((asset) => ({
        assetId: asset.assetId,
        name: asset.name,
        displayName: asset.name.replace(/\.[^.]+$/u, ""),
        category: asset.category ?? "Other",
        imageHash: asset.receipt.sha256,
        mime: asset.mime,
        selected: asset.selected,
      }));
      return {
        workspaceId: snapshot?.workspaceId ?? request.binding.workspaceId,
        revision: snapshot?.revision ?? request.binding.expectedWorkspaceRevision,
        list,
        page,
        pageCount: Math.max(1, Math.ceil(rows.length / 64)),
        total: rows.length,
        pageStart: rows.length ? (page - 1) * 64 + 1 : 0,
        pageEnd: Math.min(rows.length, page * 64),
        rows: pageRows,
        safetyRows: list === "safety" ? [] : [],
        categories: [...categories].map(([name, count]) => ({ name, count })),
        validMarkedAssetIds: request.markedAssetIds?.filter((id) =>
          assets.some((asset) => asset.assetId === id && asset.selected)) ?? [],
      };
    }),
    removePackIconAssets: options.removePackIconAssets ?? (async (request) => {
      if (!options.selectPackIconAssets) throw new Error("No icon selection is configured for this test.");
      const snapshot = await (options.getPackIconCollection ?? (async () => null))();
      if (!snapshot || !("assets" in snapshot)) throw new Error("No icon Pack is configured for this test.");
      return options.selectPackIconAssets({
        ...request,
        assetIds: snapshot.assets.filter((asset) =>
          asset.selected && !request.assetIds.includes(asset.assetId)).map((asset) => asset.assetId),
      });
    }),
    restorePackIconAssets: options.restorePackIconAssets ?? (async (request) => {
      if (!options.selectPackIconAssets) throw new Error("No icon selection is configured for this test.");
      const snapshot = await (options.getPackIconCollection ?? (async () => null))();
      if (!snapshot || !("assets" in snapshot)) throw new Error("No icon Pack is configured for this test.");
      return options.selectPackIconAssets({
        ...request,
        assetIds: [
          ...snapshot.assets.filter((asset) => asset.selected).map((asset) => asset.assetId),
          ...request.assetIds,
        ],
      });
    }),
    pagePackIconSafety: async () => ({
      packId: "icons", version: "1.0.0", contentHash: "a".repeat(64),
      page: 1, pageCount: 1, total: 0, pageStart: 0, pageEnd: 0, rows: [],
    }),
    listPackIconCollectionDrafts: options.listPackIconCollectionDrafts ?? (async () => []),
    deletePack: options.deletePack ?? (async () => true),
    closePackIconCollection: async () => true,
    addPackIconFiles: options.addPackIconFiles ?? (async () => {
      throw new Error("No icon files are configured for this test.");
    }),
    selectPackIconAssets: options.selectPackIconAssets ?? (async () => {
      throw new Error("No icon selection is configured for this test.");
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
    loadAcceptedPackIconCollection: options.loadAcceptedPackIconCollection ?? (async () => null),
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
    readPackEvidence: async () => { throw new Error("Evidence bytes are not available in this test."); },
    readPackArtifact: async () => { throw new Error("Preview bytes are not available in this test."); },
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
    reviewPackBrowserEvidence: options.reviewPackBrowserEvidence ??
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
    ...(options.packExchange ? { packExchange: options.packExchange } : {}),
    ...(options.getPackIntakeState ? { getPackIntakeState: options.getPackIntakeState } : {}),
    ...(options.isPackIntakeWorkspaceRolledBack
      ? { isPackIntakeWorkspaceRolledBack: options.isPackIntakeWorkspaceRolledBack } : {}),
    ...(options.getPackChatState ? { getPackChatState: options.getPackChatState } : {}),
    ...(options.onPackChatStateChange ? { onPackChatStateChange: options.onPackChatStateChange } : {}),
    ...(options.onPackLibraryChange ? { onPackLibraryChange: options.onPackLibraryChange } : {}),
    onPackIconAcceptanceProgress: (listener) => {
      iconAcceptanceProgressListener = listener;
      const unsubscribe = options.onPackIconAcceptanceProgress?.(listener);
      return () => {
        if (iconAcceptanceProgressListener === listener) iconAcceptanceProgressListener = null;
        unsubscribe?.();
      };
    },
    ...(options.onPackDeleted ? { onPackDeleted: options.onPackDeleted } : {}),
    ...(options.onAcceptedPackChange ? { onAcceptedPackChange: options.onAcceptedPackChange } : {}),
    ...(options.onFocusPackChat ? { onFocusPackChat: options.onFocusPackChat } : {}),
    ...(options.onBeforeCanvasEdit ? { onBeforeCanvasEdit: options.onBeforeCanvasEdit } : {}),
    ...(options.setWorkspaceNotice ? { setWorkspaceNotice: options.setWorkspaceNotice } : {}),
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
    ...(options.openReference ? { openReference: options.openReference } : {}),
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
    emit(snapshot: PackWorkspaceSnapshotV1, persisted?: boolean) {
      changeListener?.(snapshot, persisted);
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
    emitIconAcceptanceProgress(
      progress: Parameters<
        NonNullable<PackCreatorOptions["onPackIconAcceptanceProgress"]>
      >[0] extends (value: infer T) => void ? T : never,
    ) {
      iconAcceptanceProgressListener?.(progress);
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

test("Pack task controller inspects a child with the Pack parent recipient", async () => {
  const requests: Array<Record<string, unknown>> = [];
  const record = {
    id: "task-record",
    kind: "agent-task",
    ownerType: "pack",
    ownerId: "pack-a",
    ownerLabel: "Pack A",
    parentChatId: "pack:pack-a",
    sessionId: "task-session",
    agentTaskId: "agent-task",
    agentRevision: 1,
    taskState: "running",
    recipientId: "pack:pack-a",
    status: "running",
    label: "Build icons",
    updatedAt: "2026-12-01T00:00:00.000Z",
    conversationRevision: 4,
    canvas: { type: "pack", instanceId: "pack-a", packWorkspaceId: "pack-a" },
  } satisfies import("../src/shared/conversation.js").ConversationRecord;
  const states: PackConversationState[] = [];
  const controller = packCreatorUi.createPackConversationController({
    api: {
      listConversationRecords: async () => ({ records: [record], errors: [] }),
      loadConversationTranscript: async (request) => {
        requests.push(request);
        return {
          conversationId: record.id,
          ownerType: "pack",
          ownerId: "pack-a",
          parentChatId: record.parentChatId,
          sessionId: record.sessionId,
          agentTaskId: record.agentTaskId,
          projectVersion: "",
          conversationRevision: 4,
          messages: [],
          canvas: record.canvas,
        };
      },
      setConversationRoute: async (request) => {
        requests.push(request);
        return {
          conversationId: request.conversationId,
          recipientId: request.recipientId,
          parentChatId: record.parentChatId,
          canvasInstanceId: "pack-a",
          ownerType: "pack",
          ownerId: "pack-a",
          projectId: "",
          projectVersion: "",
          conversationRevision: request.expectedConversationRevision + 1,
        };
      },
    },
    onChange(state) {
      states.push({ ...state });
    },
  });

  controller.setPackId("pack-a");
  await controller.inspect(record);

  assert.equal(controller.state.recipientId, record.parentChatId);
  assert.equal(controller.state.replyToTask, false);
  assert.equal(controller.state.transcript?.conversationId, record.id);
  assert.equal(
    (requests[0] as { owner: { ownerId: string } }).owner.ownerId,
    "pack-a",
  );
  assert.equal(
    (requests[1] as { recipientId: string }).recipientId,
    record.parentChatId,
  );
  assert.equal(states.at(-1)?.loading, false);
});

test("Pack task controller changes recipient only after an explicit reply action", async () => {
  const record = {
    id: "task-record",
    kind: "agent-task",
    ownerType: "pack",
    ownerId: "pack-a",
    ownerLabel: "Pack A",
    parentChatId: "pack:pack-a",
    sessionId: "task-session",
    agentTaskId: "agent-task",
    taskState: "idle",
    recipientId: "pack:pack-a",
    status: "needs-you",
    label: "Review icons",
    updatedAt: "2026-12-01T00:00:00.000Z",
    conversationRevision: 2,
    canvas: { type: "pack", instanceId: "pack-a" },
  } satisfies import("../src/shared/conversation.js").ConversationRecord;
  const recipients: string[] = [];
  const controller = packCreatorUi.createPackConversationController({
    api: {
      listConversationRecords: async () => ({ records: [record], errors: [] }),
      loadConversationTranscript: async () => ({
        conversationId: record.id,
        ownerType: "pack",
        ownerId: "pack-a",
        parentChatId: record.parentChatId,
        sessionId: record.sessionId,
        agentTaskId: record.agentTaskId,
        projectVersion: "",
        conversationRevision: 2,
        messages: [],
        canvas: record.canvas,
      }),
      setConversationRoute: async (request) => {
        recipients.push(request.recipientId);
        return {
          conversationId: request.conversationId,
          recipientId: request.recipientId,
          parentChatId: record.parentChatId,
          canvasInstanceId: "pack-a",
          ownerType: "pack",
          ownerId: "pack-a",
          projectId: "",
          projectVersion: "",
          conversationRevision: request.expectedConversationRevision + 1,
        };
      },
    },
    onChange() {},
  });

  controller.setPackId("pack-a");
  await controller.inspect(record);
  await controller.setReplyToTask(true);

  assert.deepEqual(recipients, [record.parentChatId, record.sessionId]);
  assert.equal(controller.state.replyToTask, true);
  assert.equal(controller.state.recipientId, record.sessionId);
});

test("Pack task controller rejects foreign and stale transcript results", async () => {
  let resolveTranscript!: (
    value: import("../src/shared/conversation.js").ConversationTranscript,
  ) => void;
  const transcript = new Promise<import("../src/shared/conversation.js").ConversationTranscript>(
    (resolve) => { resolveTranscript = resolve; },
  );
  const record = {
    id: "task-a",
    kind: "agent-task",
    ownerType: "pack",
    ownerId: "pack-a",
    ownerLabel: "Pack A",
    parentChatId: "pack:pack-a",
    sessionId: "task-session",
    agentTaskId: "agent-task",
    taskState: "running",
    recipientId: "pack:pack-a",
    status: "running",
    label: "Build icons",
    updatedAt: "2026-12-01T00:00:00.000Z",
    canvas: { type: "pack", instanceId: "pack-a" },
  } satisfies import("../src/shared/conversation.js").ConversationRecord;
  let routeCalls = 0;
  const controller = packCreatorUi.createPackConversationController({
    api: {
      listConversationRecords: async () => ({ records: [], errors: [] }),
      loadConversationTranscript: async () => transcript,
      setConversationRoute: async (request) => {
        routeCalls += 1;
        return {
          conversationId: request.conversationId,
          recipientId: request.recipientId,
          parentChatId: record.parentChatId,
          canvasInstanceId: "pack-a",
          ownerType: "pack",
          ownerId: "pack-a",
          projectId: "",
          projectVersion: "",
          conversationRevision: request.expectedConversationRevision + 1,
        };
      },
    },
    onChange() {},
  });

  controller.setPackId("pack-a");
  await assert.rejects(
    controller.inspect({ ...record, ownerId: "pack-b", parentChatId: "pack:pack-b" }),
    /another Pack/u,
  );
  const inspecting = controller.inspect(record);
  controller.setPackId("pack-b");
  resolveTranscript({
    conversationId: record.id,
    ownerType: "pack",
    ownerId: "pack-a",
    parentChatId: record.parentChatId,
    sessionId: record.sessionId,
    agentTaskId: record.agentTaskId,
    projectVersion: "",
    conversationRevision: 3,
    messages: [],
    canvas: record.canvas,
  });
  await inspecting;

  assert.equal(controller.state.packId, "pack-b");
  assert.equal(controller.state.selected, null);
  assert.equal(controller.state.transcript, null);
  assert.equal(routeCalls, 0);
});

async function packRendererFunction(
  name: string,
  context: Record<string, unknown>,
): Promise<(...args: unknown[]) => unknown> {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = file.statements.find((statement) =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === name);
  assert.ok(declaration);
  const code = ts.transpileModule(declaration.getText(file), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.None,
    },
  }).outputText;
  runInNewContext(`${code}; globalThis.result = ${name};`, context);
  return context.result as (...args: unknown[]) => unknown;
}

function packIntakeRecoveryRenderer(intake: PackIntakeStateV1) {
  const state: Record<string, unknown> = {
    packScreen: true,
    packIntakeState: intake,
    packIntakeWorkspaceId: null,
    rolledBackPackIntakeWorkspaces: new Set<string>(),
    packChatWorkspaceSnapshot: null,
    packChatState: null,
    packChatWorkspaceId: "",
    packChatReview: null,
    packChatToolStatus: null,
    packChatToolTaskId: null,
    packSnapshot: null,
    packOwner: null,
    packReferences: [],
    packReferenceGeneration: 0,
    packChatDraftGeneration: 0,
    packChatDraftSaveTimer: null,
    packIntakeReview: null,
    packIntakeRequestActive: false,
    packIntakeRequestId: null,
    packChatBusy: false,
    packChatNotice: "",
    packChatAdmissionPending: false,
    packChatRequestId: null,
    packChatRequestActive: false,
    packChatRequestBinding: null,
    packIntakeStartPromise: null,
    packExitGuard: null,
    packLibraryChatLoadGeneration: 0,
    packReturnComposer: null,
    packView: "editor",
    packComponentName: null,
    packEditorPanel: null,
    packReferencePanel: null,
    packMentionChoices: [],
    packChoiceResolutionInFlight: false,
    packChoiceActiveRequestId: null,
    packChoiceFocusId: null,
    packLibraryChatState: null,
    packLibraryChatReview: null,
    packLibraryChatRequestActive: false,
    packLibraryChatRequestId: null,
    packLandingChatDraft: "",
    chatMentions: [],
    chatMessageInput: { value: "", setSelectionRange: () => {} },
    composerValueBeforeInput: "",
    m1dReferenceBrowserState: null,
    m1dBrowserOpening: null,
    m1dBrowserPaneOpen: false,
    m1dBrowserTabActive: false,
    localVoiceController: null,
    window: { clearTimeout: () => {}, setTimeout, demoCreator: {} },
    disposePackCreator: null,
    getPackBrowserMessageError: () => null,
    clearAcceptedPackComposerDraft: () => false,
    rendererErrorText: (error: unknown) => String(error),
    startPackChatActivityTracking: () => {},
    stopPackChatActivityTracking: () => {},
    finishPackChatActivity: () => {},
    markPackChatMessageAccepted: () => {},
    queueChatHistoryBottom: () => {},
    renderChatPanel: () => {},
    render: () => {},
    refreshCopilotUsage: () => {},
    refreshActivePackChatRequest: () => {},
    flushPackChatDraft: async () => {},
    resizeChatComposer: () => {},
    bindPackConversationWorkspace: () => {},
    liveAgentBrowserId: () => null,
    cancelVoiceBeforeComposerSwitch: () => true,
    setPackWorkspaceNotice: () => {},
    clearPackChatActivityState: () => {},
    packChatActivityOutcome: (requestId: string, messages: Array<{ requestId: string; status: string }>) =>
      messages.find((message) => message.requestId === requestId && message.status === "failed") ? "error" : undefined,
  };
  return state;
}

test("Pack intake rollback restores the matching setup and ignores stale icon events, including a late Send result", async () => {
  const intake = makePackIntake("intake-recovery");
  const failed = { ...intake, revision: 2, messages: [
    { messageId: "message-user", requestId: "review-recovery", role: "user", text: "Download icons", status: "complete" },
    { messageId: "message-error", requestId: "review-recovery", role: "assistant", text: "Target page, context or browser has been closed", status: "failed" },
  ] };
  const context = packIntakeRecoveryRenderer(intake);
  const restored: string[] = [];
  context.disposePackCreator = { restoreIntake: (id: string) => restored.push(id), refresh: () => {} };
  context.clearRolledBackPackIntakeWorkspace = await packRendererFunction("clearRolledBackPackIntakeWorkspace", context);
  const receive = await packRendererFunction("receivePackIntakeState", context);
  const send = await packRendererFunction("sendReviewedPackIntake", context);
  const update = await packRendererFunction("updateIconPackChat", context);
  context.packIntakeRequestActive = true;
  const workspace = { workspaceId: "workspace-rolled-back", revision: 3 };
  const response = deferred<unknown>();
  let remaining: unknown = intake;
  let reads = 0;
  context.window = {
    ...context.window as object,
    demoCreator: {
      packWorkspace: { owner: async () => ({ workspaceId: "workspace-replacement", revision: 4 }) },
      sendPackIntake: () => response.promise,
      getPackIntake: async () => { reads += 1; return remaining; },
      loadPackChat: () => { throw new Error("The rolled-back chat must not load."); },
    },
  };
  await update(workspace);
  assert.equal(context.packIntakeWorkspaceId, workspace.workspaceId);
  assert.equal(context.packIntakeState, null);
  context.packIntakeReview = { intakeId: intake.intakeId, reviewId: "review-recovery", revision: 0, message: "Download icons" };
  const sending = send();
  await new Promise((resolve) => setImmediate(resolve));
  receive(intake, workspace.workspaceId);
  assert.equal(context.packChatWorkspaceSnapshot, null);
  assert.equal(context.packIntakeState, intake);
  assert.deepEqual(restored, [workspace.workspaceId]);
  assert.equal((context.rolledBackPackIntakeWorkspaces as Set<string>).has(workspace.workspaceId), true);
  receive({ ...failed, revision: 1 });
  assert.equal((context.packIntakeState as PackIntakeStateV1).revision, 1);
  remaining = failed;
  response.resolve({ ...intake, messages: [] });
  await sending;
  assert.equal(context.packIntakeState, failed, `reads=${reads} remaining=${JSON.stringify(remaining)} review=${JSON.stringify(context.packIntakeReview)} notice=${context.packChatNotice}`);
  assert.equal((context.packIntakeState as PackIntakeStateV1).messages.at(-1)?.text,
    "Target page, context or browser has been closed");
  assert.equal(context.packChatWorkspaceSnapshot, null);
  assert.equal(context.packIntakeRequestActive, false);
  remaining = { ...intake, intakeId: "intake-new-owner" };
  context.packChatWorkspaceSnapshot = { workspaceId: "workspace-new-owner", revision: 1 };
  receive(intake, workspace.workspaceId);
  assert.equal(context.packIntakeState, failed);
  assert.equal((context.packChatWorkspaceSnapshot as { workspaceId: string }).workspaceId, "workspace-new-owner");
  context.packScreen = false;
  context.packIntakeState = null;
  context.packChatWorkspaceSnapshot = null;
  receive(intake, "workspace-after-close");
  context.packScreen = true;
  receive(intake, "workspace-after-close");
  assert.equal(context.packIntakeState, null);
});

test("Pack intake Send clears a stale transient snapshot from authoritative intake and closes the restored setup", async () => {
  const intake = makePackIntake("intake-retry-close");
  const context = packIntakeRecoveryRenderer(intake);
  const restored: string[] = [];
  const canceled: string[] = [];
  context.disposePackCreator = Object.assign(() => {}, {
    restoreIntake: (id: string) => restored.push(id),
    refresh: () => {},
  });
  context.clearRolledBackPackIntakeWorkspace = await packRendererFunction("clearRolledBackPackIntakeWorkspace", context);
  context.packIntakeWorkspaceId = "workspace-transient";
  context.packChatWorkspaceSnapshot = { workspaceId: "workspace-transient", revision: 1 };
  context.packIntakeReview = { intakeId: intake.intakeId, reviewId: "review-retry", revision: 0, message: "Retry" };
  const current = { ...intake, revision: 3, messages: [{
    messageId: "message-user", requestId: "review-retry", role: "user", text: "Retry", status: "complete",
  }] };
  context.window = { ...context.window as object, demoCreator: {
    getPackIntake: async () => current,
    sendPackIntake: async () => intake,
    cancelPackIntake: async (id: string) => { canceled.push(id); },
  } };
  const send = await packRendererFunction("sendReviewedPackIntake", context);
  await send();
  assert.equal(context.packIntakeState, current);
  assert.equal(context.packChatWorkspaceSnapshot, null);
  assert.deepEqual(restored, ["workspace-transient"]);
  assert.equal(context.packIntakeWorkspaceId, null);
  const close = await packRendererFunction("closePackWorkspace", context);
  assert.equal(await close(), true);
  assert.deepEqual(canceled, [intake.intakeId]);
  assert.equal(context.packScreen, false);
});

test("a late intake Send preserves a different current workspace owner", async () => {
  const intake = makePackIntake("intake-old-owner");
  const context = packIntakeRecoveryRenderer(intake);
  context.packIntakeState = null;
  context.packIntakeWorkspaceId = "workspace-old-owner";
  const replacement = { workspaceId: "workspace-new-owner", revision: 1 };
  context.packChatWorkspaceSnapshot = replacement;
  context.packIntakeReview = { intakeId: intake.intakeId, reviewId: "review-old", revision: 0, message: "Retry" };
  let loads = 0;
  context.window = { ...context.window as object, demoCreator: {
    getPackIntake: async () => null,
    sendPackIntake: async () => intake,
    loadPackChat: async () => { loads += 1; },
  } };
  const send = await packRendererFunction("sendReviewedPackIntake", context);
  await send();
  assert.equal(context.packChatWorkspaceSnapshot, replacement);
  assert.equal(context.packIntakeState, null);
  assert.equal(loads, 0);
  context.packIntakeReview = { intakeId: intake.intakeId, reviewId: "review-old", revision: 0, message: "Retry" };
  (context.window as { demoCreator: { getPackIntake: () => Promise<unknown> } }).demoCreator.getPackIntake =
    async () => intake;
  await send();
  assert.equal(context.packChatWorkspaceSnapshot, replacement);
  assert.equal(context.packIntakeState, null);
  assert.equal(loads, 0);
});

test("Pack Canvas rejects late rolled-back icon snapshots and restores the setup after a transient icon workspace", async () => {
  const intake = makePackIntake("intake-canvas-recovery");
  intake.kind = "icons";
  let current: PackIntakeStateV1 | null = intake;
  const rolledBack = new Set<string>();
  const mounted = createMounted({
    getPackIntakeState: () => current,
    isPackIntakeWorkspaceRolledBack: (id) => rolledBack.has(id),
  });
  await new Promise((resolve) => setImmediate(resolve));
  mounted.dispose.openIntake();
  const transient = makeIconSnapshot("workspace-transient", "Transient Icons");
  mounted.emitIcon(transient);
  assert.match(mounted.root.textContent, /Transient Icons/u);
  rolledBack.add(transient.workspaceId);
  current = { ...intake, revision: 1 };
  mounted.dispose.restoreIntake(transient.workspaceId);
  assert.doesNotMatch(mounted.root.textContent, /Transient Icons/u);
  assert.match(mounted.root.textContent, /Describe the Pack in Chat/u);
  mounted.emitIcon({ ...transient, revision: transient.revision + 1 });
  assert.doesNotMatch(mounted.root.textContent, /Transient Icons/u);
  mounted.dispose.openWorkspace(transient);
  assert.doesNotMatch(mounted.root.textContent, /Transient Icons/u);
  assert.match(mounted.root.textContent, /Describe the Pack in Chat/u);
  const retry = makeIconSnapshot("workspace-retry", "Retry Icons");
  mounted.emitIcon(retry);
  assert.match(mounted.root.textContent, /Retry Icons/u);
  mounted.dispose();
});

test("Pack workspace refresh suppresses transient owner change notices", async () => {
  const notices: string[] = [];
  const context: Record<string, unknown> = {
    packReferenceGeneration: 0,
    chatMessageInput: { value: "" },
    packSnapshot: null,
    packOwner: null,
    packReferences: [],
    packChatDraftGeneration: 0,
    packChatDraftSaveTimer: null,
    packView: "editor",
    packChatWorkspaceSnapshot: null,
    packChatState: null,
    packChatWorkspaceId: "",
    packChatReview: null,
    packChatToolStatus: null,
    packChatToolTaskId: null,
    packIntakeState: null,
    packIntakeReview: null,
    packIntakeRequestActive: false,
    packIntakeRequestId: null,
    packScreen: true,
    packNotice: "",
    bindPackConversationWorkspace: () => {},
    rendererErrorText: (error: unknown) => String(error),
    disposePackCreator: {
      showNotice: (message: string) => { notices.push(message); },
    },
    window: {
      demoCreator: {
        packWorkspace: {
          owner: async () => ({
            workspaceId: "replacement-workspace",
            revision: 9,
            ownerGeneration: 2,
          }),
        },
      },
      clearTimeout: () => {},
    },
    render: () => {},
    refreshActivePackChatRequest: () => {},
  };
  const update = await packRendererFunction("updatePackWorkspace", context);

  await update({
    workspaceId: "workspace-a",
    revision: 8,
    candidate: null,
  });

  assert.deepEqual(notices, []);
  assert.equal(context.packNotice, "");
});

test("Pack renderer refreshes and resets child conversations with the Pack workspace", async () => {
  let refreshes = 0;
  const controller = {
    state: { packId: "pack-a" as string | null },
    setPackId(packId: string | null) {
      this.state.packId = packId;
    },
    refresh: async () => { refreshes += 1; },
  };
  const bind = await packRendererFunction("bindPackConversationWorkspace", {
    packConversation: controller,
  });

  bind("pack-b");
  assert.equal(controller.state.packId, "pack-b");
  assert.equal(refreshes, 1);
  bind(null);
  assert.equal(controller.state.packId, null);
  assert.equal(refreshes, 1);
});

test("Pack renderer sends the composer message to an explicitly selected child", async () => {
  const sent: string[] = [];
  const input = { value: "Review the icon names" };
  let renders = 0;
  const context: Record<string, unknown> = {
    localVoiceController: null,
    packScreen: true,
    packIntakeRequestActive: false,
    packChatRequestActive: false,
    packLibraryChatRequestActive: false,
    packConversation: {
      state: { selected: { id: "task-a" }, replyToTask: true },
      send: async (message: string) => { sent.push(message); },
    },
    chatMessageInput: input,
    composerValueBeforeInput: input.value,
    parsePackSlashCommand: () => null,
    isClearChatCommand: () => false,
    packChatNotice: "",
    rendererErrorText: (error: unknown) => String(error),
    renderChatPanel: () => { renders += 1; },
    queueChatHistoryBottom: () => {},
    mustGet: () => ({ id: "chat-send" }),
    window: { demoCreator: {} },
  };
  const send = await packRendererFunction("sendCurrentChatRequest", context);

  await send("submit");

  assert.deepEqual(sent, ["Review the icon names"]);
  assert.equal(input.value, "");
  assert.equal(context.packChatNotice, "Message sent to the task.");
  assert.equal(renders, 1);
});

test("Pack renderer steers an active workspace request without stopping it", async () => {
  const sent: unknown[] = [];
  let stopped = 0;
  const input = { value: "Skip the header" };
  const context: Record<string, unknown> = {
    localVoiceController: null,
    packScreen: true,
    packIntakeRequestActive: false,
    packChatRequestActive: true,
    packLibraryChatRequestActive: false,
    packChatWorkspaceSnapshot: { workspaceId: "pack-a" },
    packChatBusy: false,
    packChatAdmissionPending: false,
    packChoiceResolutionInFlight: false,
    packChatRequestId: "request-active",
    packChatMainActiveRequestId: "request-active",
    packChatMainActiveRequestPaused: false,
    packChatRequestBinding: { workspaceId: "pack-a" },
    packChatNotice: "",
    chatMessageInput: input,
    composerValueBeforeInput: input.value,
    parsePackSlashCommand: () => null,
    isClearChatCommand: () => false,
    getPackBrowserMessageError: () => null,
    getPackReferenceMessageError: () => null,
    rendererErrorText: (error: unknown) => String(error),
    renderChatPanel: () => {},
    queueChatHistoryBottom: () => {},
    resizeChatComposer: () => {},
    replacePackChatState: () => {},
    stopPackChatRequest: async () => { stopped += 1; },
    mustGet: () => ({ id: "chat-send" }),
    crypto: { randomUUID: () => "turn-id" },
    window: {
      demoCreator: {
        steerPackChat: async (request: unknown) => {
          sent.push(request);
          return { chat: { workspaceId: "pack-a" }, messageId: "message-1", clientTurnId: "turn-id" };
        },
      },
    },
  };
  const send = await packRendererFunction("sendCurrentChatRequest", context);
  const steer = await packRendererFunction("steerPackChatMessage", {
    ...context,
    packRendererFunction: undefined,
  });
  context.steerPackChatMessage = steer;

  await send("submit");

  assert.equal(stopped, 0);
  assert.equal(sent.length, 1);
  assert.equal(input.value, "");
  assert.match(JSON.stringify(sent[0]), /steer-turn-id/u);
});

test("Pack renderer keeps Stop available while local review pauses Autopilot", async () => {
  const context: Record<string, unknown> = {
    packChatMainActiveRequestId: null,
    packChatMainActiveRequestPaused: false,
    packChatRequestRefreshGeneration: 0,
    packChatAdoptedRequestId: null,
    packChatRequestActive: false,
    packChatAdmissionPending: false,
    packChatBusy: false,
    packChatRequestId: null,
    packChatRequestBinding: null,
    packChatToolTaskId: null,
    packChatWorkspaceSnapshot: { workspaceId: "pack-a" },
    chatRequestStatus: { textContent: "" },
    stopPackChatActivityTracking: () => {},
    renderChatPanel: () => {},
    packScreen: true,
    packIntakeRequestActive: false,
    packLibraryChatRequestActive: false,
    packChoiceResolutionInFlight: false,
    localVoiceController: null,
    chatMessageInput: { value: "Not a steering message" },
    composerValueBeforeInput: "",
    parsePackSlashCommand: () => null,
    isClearChatCommand: () => false,
    packChatNotice: "",
    mustGet: () => ({ id: "chat-send" }),
  };
  let stopped = 0;
  let steered = 0;
  context.stopPackChatRequest = async () => { stopped += 1; };
  context.steerPackChatMessage = async () => { steered += 1; };
  const adopt = await packRendererFunction("adoptActivePackChatRequest", context);
  const send = await packRendererFunction("sendCurrentChatRequest", context);
  adopt({
    workspaceId: "pack-a", workspaceKind: "components", requestId: "request-review",
    startedAt: "2026-12-31T00:00:00.000Z", binding: { workspaceId: "pack-a" },
    message: "Finish the Pack", mode: "autopilot", status: "waiting-for-review", events: [],
  });
  assert.equal(context.packChatMainActiveRequestPaused, true);
  assert.equal(context.packChatRequestActive, true);
  assert.equal(context.packChatBusy, false);
  await send("submit");
  assert.equal(stopped, 1);
  assert.equal(steered, 0);
  const source = await readFile("src/renderer/index.ts", "utf8");
  assert.match(source, /children: reviewPause \? "Stop Autopilot" : ""/u);
});

test("Pack Chat renders an actionable Autopilot review pause instead of an empty response or spinner", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const parsed = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const names = ["renderPackChatHistory", "renderPackChatReviewPause", "openPackCaptureReview"];
  const code = ts.transpileModule(names.map((name) => {
    const item = parsed.statements.find((statement) =>
      ts.isFunctionDeclaration(statement) && statement.name?.text === name);
    assert.ok(item);
    return item.getText(parsed);
  }).join("\n"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent("<main id='history'></main>");
    await page.addScriptTag({ content: "window.__name = (target) => target;" });
    await page.addScriptTag({ content: code });
    const result = await page.evaluate(() => {
      const history = document.querySelector<HTMLElement>("#history")!;
      let opened = 0;
      let progress = 0;
      Object.assign(window, {
        chatHistory: history, packChatWorkspaceSnapshot: { workspaceId: "pack-a" },
        packChatState: { workspaceId: "pack-a", messages: [{ messageId: "empty", requestId: "request-a",
          role: "assistant", status: "complete", text: "", createdAt: "2026-12-31T00:00:00.000Z" }], changeSets: [] },
        packChatRequestActive: true, packChatMainActiveRequestPaused: true,
        packChatRequestId: "request-a", packChatRequestBinding: { workspaceId: "pack-a" },
        packIntakeRequestActive: false, packChatBusy: false, packChatActivityWidget: null,
        packChatActivityState: null, packChatStreamNode: null, packIntakeRequestId: null,
        packChatNotice: "", packIntakeState: null, packLibraryChatState: null,
        renderInlineBrowserOriginApprovals: () => [],
        renderChatMarkdown: (text: string) => { const item = document.createElement("p"); item.textContent = text; return item; },
        textElement: (tag: string, text: string) => { const item = document.createElement(tag); item.textContent = text; return item; },
        button: (text: string, action: () => void, options: { className: string }) => {
          const item = document.createElement("button"); item.textContent = text; item.className = options.className;
          item.onclick = action; return item;
        },
        fluentChatProgress: () => { progress += 1; return document.createElement("p"); },
        selectPackViewTab: (tab: string) => { if (tab === "editor") opened += 1; },
        disposePackCreator: { openOverview: (focus: boolean) => { if (focus) opened += 1; } },
      });
      const render = (window as unknown as { renderPackChatHistory(top: number, bottom: boolean): void }).renderPackChatHistory;
      render(0, true);
      const card = history.querySelector<HTMLElement>(".pack-chat-review-pause")!;
      const text = card.textContent;
      const aria = [card.getAttribute("role"), history.getAttribute("aria-busy"), history.getAttribute("aria-live")];
      const emptyResponse = Boolean(history.querySelector(".chat-message-assistant"));
      card.querySelector("button")!.click();
      render(0, true);
      const count = history.querySelectorAll(".pack-chat-review-pause").length;
      Object.assign(window, { packChatMainActiveRequestPaused: false, packChatRequestActive: false });
      render(0, true);
      return { text, aria, emptyResponse, opened, progress, count, cleared: !history.querySelector(".pack-chat-review-pause") };
    });
    assert.match(result.text!, /Needs your review.*Autopilot is paused.*page structure and styles.*last required capture group is accepted/u);
    assert.deepEqual(result.aria, ["status", "false", "polite"]);
    assert.equal(result.emptyResponse, false);
    assert.equal(result.opened, 2);
    assert.equal(result.progress, 0);
    assert.equal(result.count, 1);
    assert.equal(result.cleared, true);
  } finally {
    await browser.close();
  }
});

test("a late Pack Chat refresh cannot restore a cleared Autopilot review pause", async () => {
  const pending = deferred<unknown>();
  const adopted: unknown[] = [];
  const context = {
    packChatRequestRefreshGeneration: 0,
    adoptActivePackChatRequest: (request: unknown, fromRefresh: boolean) => adopted.push([request, fromRefresh]),
    window: { demoCreator: { getActivePackChatRequest: () => pending.promise } },
    console,
  };
  const refresh = await packRendererFunction("refreshActivePackChatRequest", context);
  const operation = refresh();
  context.packChatRequestRefreshGeneration += 1;
  pending.resolve({ requestId: "stale", status: "waiting-for-review" });
  await operation;
  assert.deepEqual(adopted, []);
});

test("late steering ACK does not clear a new Pack owner or mutate its busy state", async () => {
  const response = deferred<{
    chat: { workspaceId: string };
    messageId: string;
    clientTurnId: string;
  }>();
  const input = { value: "Same text" };
  const context: Record<string, unknown> = {
    localVoiceController: null,
    packScreen: true,
    packChatBusy: false,
    packChatSteeringClientTurnId: null,
    packChatRequestId: "request-a",
    packChatMainActiveRequestId: "request-a",
    packChatRequestBinding: { workspaceId: "pack-a" },
    packChatWorkspaceSnapshot: { workspaceId: "pack-a" },
    packChatNotice: "",
    chatMessageInput: input,
    composerValueBeforeInput: input.value,
    getPackBrowserMessageError: () => null,
    getPackReferenceMessageError: () => null,
    rendererErrorText: (error: unknown) => String(error),
    renderChatPanel: () => {},
    queueChatHistoryBottom: () => {},
    resizeChatComposer: () => {},
    replacePackChatState: () => {
      throw new Error("The old owner must not receive the ACK.");
    },
    crypto: { randomUUID: () => "late" },
    window: {
      demoCreator: {
        steerPackChat: async () => response.promise,
      },
    },
  };
  const steer = await packRendererFunction("steerPackChatMessage", context);
  const sending = steer();

  context.packChatWorkspaceSnapshot = { workspaceId: "pack-b" };
  context.packChatRequestId = "request-b";
  context.packChatMainActiveRequestId = "request-b";
  context.packChatRequestBinding = { workspaceId: "pack-b" };
  context.packChatBusy = true;
  context.packChatNotice = "New owner message";
  response.resolve({
    chat: { workspaceId: "pack-a" },
    messageId: "message-a",
    clientTurnId: "steer-late",
  });
  await sending;

  assert.equal(input.value, "Same text");
  assert.equal(context.packChatBusy, true);
  assert.equal(context.packChatNotice, "New owner message");
});

test("active Pack workspace composer keeps Send and a separate Stop control", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  assert.match(source, /id="chat-send"[\s\S]{0,300}id="chat-stop"/u);
  assert.match(source, /chatStopButtonHost\.hidden = !\(steeringActive \|\| packChatAdmissionPending\)/u);
  assert.match(source, /ariaLabel: packChatAdmissionPending \? "Pack Chat Send pending"/u);
});

test("late Pack Stop completion preserves the draft and cannot clear a new request", async () => {
  const response = deferred<{ messages: Array<{
    requestId: string;
    role: string;
    status: string;
  }> }>();
  const context: Record<string, unknown> = {
    packChatRequestId: "request-old",
    packChatRequestBinding: { workspaceId: "pack-a" },
    packChatRequestActive: true,
    packChoiceResolutionInFlight: false,
    packChatAdmissionPending: false,
    packChatBusy: false,
    packChatAdoptedRequestId: "request-old",
    packChatNotice: "",
    chatMessageInput: { value: "Typed while stopping" },
    composerValueBeforeInput: "Typed while stopping",
    resizeChatComposer: () => {},
    renderChatPanel: () => {},
    replacePackChatState: () => {},
    packChatActivityOutcome: () => undefined,
    finishPackChatActivity: () => {},
    stopPackChatActivityTracking: () => {},
    refreshCopilotUsage: async () => {},
    rendererErrorText: (error: unknown) => String(error),
    window: { demoCreator: { stopPackChat: async () => response.promise } },
  };
  const stop = await packRendererFunction("stopPackChatRequest", context);
  const stopping = stop(true) as Promise<void>;
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  assert.equal(context.packChatBusy, true);
  assert.equal((context.chatMessageInput as { value: string }).value, "Typed while stopping");

  context.packChatRequestId = "request-new";
  context.packChatRequestBinding = { workspaceId: "pack-a" };
  context.packChatRequestActive = true;
  context.packChatBusy = true;
  context.packChatAdmissionPending = true;
  response.resolve({ messages: [] });
  await stopping;

  assert.equal(context.packChatRequestId, "request-new");
  assert.equal(context.packChatRequestActive, true);
  assert.equal(context.packChatBusy, true);
  assert.equal(context.packChatAdmissionPending, true);
  assert.equal((context.chatMessageInput as { value: string }).value, "Typed while stopping");
});

test("Pack renderer mounts child task list and selected transcript in Pack history", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const render = file.statements.find((statement) =>
    ts.isFunctionDeclaration(statement) &&
    statement.name?.text === "renderPackChatHistory");
  assert.ok(render);
  const code = render.getText(file);
  assert.match(code, /renderPackTaskList\(taskConversation\.state/u);
  assert.match(code, /renderPackTaskTranscript\(taskConversation\.state/u);
  assert.match(code, /taskTranscript \? 0 : messages\.length/u);
});

test("accepted Pack retry collapses its previous failure only for the same owner", () => {
  const messages = [{
    messageId: "message-old",
    requestId: "request-old",
    role: "assistant" as const,
    status: "failed" as const,
    createdAt: "2026-12-05T20:00:00.000Z",
  }, {
    messageId: "message-retry",
    requestId: "request-retry",
    role: "user" as const,
    status: "sending" as const,
    createdAt: "2026-12-05T20:01:00.000Z",
  }];
  const failure = {
    messageId: "message-old",
    requestId: "request-old",
    createdAt: "2026-12-05T20:00:00.000Z",
  };

  assert.equal(shouldCollapsePackChatFailure(
    "pack-azure", "pack-azure", messages, failure,
  ), true);
  assert.equal(shouldCollapsePackChatFailure(
    "pack-azure", "pack-other", messages, failure,
  ), false);
});

test("Pack retry preparation and failed admission leave the previous failure actionable", () => {
  const oldFailure = [{
    messageId: "message-old",
    requestId: "request-old",
    role: "assistant" as const,
    status: "failed" as const,
    createdAt: "2026-12-05T20:00:00.000Z",
  }];
  const failure = {
    messageId: "message-old",
    requestId: "request-old",
    createdAt: "2026-12-05T20:00:00.000Z",
  };

  assert.equal(shouldCollapsePackChatFailure(
    "pack-azure", "pack-azure", oldFailure, failure,
  ), false);
  assert.equal(shouldCollapsePackChatFailure(
    "pack-azure", "pack-azure", oldFailure.map((message) => ({
      ...message,
      status: message.status,
    })), failure,
  ), false);
});

test("a new Pack failure with repeated text stays expanded", () => {
  const messages = [{
    messageId: "message-old",
    requestId: "request-old",
    role: "assistant" as const,
    status: "failed" as const,
    createdAt: "2026-12-05T20:00:00.000Z",
  }, {
    messageId: "message-retry",
    requestId: "request-retry",
    role: "user" as const,
    status: "failed" as const,
    createdAt: "2026-12-05T20:01:00.000Z",
  }, {
    messageId: "message-new-failure",
    requestId: "request-retry",
    role: "assistant" as const,
    status: "failed" as const,
    createdAt: "2026-12-05T20:01:01.000Z",
  }];

  assert.equal(shouldCollapsePackChatFailure("pack-azure", "pack-azure", messages, {
    messageId: "message-old",
    requestId: "request-old",
    createdAt: "2026-12-05T20:00:00.000Z",
  }), true);
  assert.equal(shouldCollapsePackChatFailure("pack-azure", "pack-azure", messages, {
    messageId: "message-new-failure",
    requestId: "request-retry",
    createdAt: "2026-12-05T20:01:01.000Z",
  }), false);
});

test("persisted Pack history collapses a failure after a completed retry", () => {
  const messages = [{
    messageId: "message-old-user",
    requestId: "request-old",
    role: "user" as const,
    status: "failed" as const,
    createdAt: "2026-12-05T20:00:00.000Z",
  }, {
    messageId: "message-old",
    requestId: "request-old",
    role: "assistant" as const,
    status: "failed" as const,
    createdAt: "2026-12-05T20:00:01.000Z",
  }, {
    messageId: "message-retry",
    requestId: "request-retry",
    role: "user" as const,
    status: "complete" as const,
    createdAt: "2026-12-05T20:01:00.000Z",
  }, {
    messageId: "message-success",
    requestId: "request-retry",
    role: "assistant" as const,
    status: "complete" as const,
    createdAt: "2026-12-05T20:01:01.000Z",
  }];

  assert.equal(shouldCollapsePackChatFailure(
    "pack-azure",
    "pack-azure",
    messages,
    {
      messageId: "message-old",
      requestId: "request-old",
      createdAt: "2026-12-05T20:00:01.000Z",
    },
  ), true);
});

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

function makeAcceptedPackRecord(): PackLibraryRecordV1 & {
  name: string;
  kind: "components" | "icons";
} {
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
    name: "Reusable components",
    kind: "components",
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
    child.tagName === "button" && child.getAttribute("aria-label")?.startsWith("Remove "));
  remove?.click();
  await flushPromises();
  assert.deepEqual(JSON.parse(JSON.stringify(savedScope))?.references, [
    "https://images.example.test/originals",
  ]);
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
  assert.equal(findByFocus(mounted.root, "icon-search")?.value, "Compute");
  await flushPromises();
  assert.equal(mounted.root.textContent.includes("Compute"), true);
  const tile = mounted.root.descendants().find((element) => element.getAttribute("role") === "checkbox")!;
  tile.dispatch("keydown", { key: " " });
  assert.equal(tile.getAttribute("aria-checked"), "true");

  const second = makeIconSnapshot("icon-workspace-second");
  addIconAssets(second, 1);
  mounted.dispose.openWorkspace(second);
  await flushPromises();
  assert.equal(findByFocus(mounted.root, "icon-search")?.value, "");
  assert.doesNotMatch(mounted.root.textContent, /icon-workspace-first/u);
  assert.equal(mounted.root.descendants().find((element) =>
    element.getAttribute("role") === "checkbox")?.getAttribute("aria-checked"), "false");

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

test("icon contact sheet selection, removal, undo, and agent edits share one Pack state", async (t) => {
  let snapshot = makeIconSnapshot("icon-contact-sheet-state");
  addIconAssets(snapshot, 3);
  const selections: string[][] = [];
  const mounted = createMounted({
    getPackIconCollection: async () => snapshot,
    selectPackIconAssets: async (request) => {
      selections.push([...request.assetIds]);
      snapshot = {
        ...snapshot,
        revision: snapshot.revision + 1,
        assets: snapshot.assets.map((asset) => ({
          ...asset,
          selected: request.assetIds.includes(asset.assetId),
        })),
        candidate: null,
      };
      return snapshot;
    },
  });
  t.after(mounted.dispose);
  await flushPromises();

  const tiles = mounted.root.descendants()
    .filter((element) => element.getAttribute("role") === "checkbox");
  assert.equal(tiles.length, 3);
  tiles[0]!.dispatch("keydown", { key: " " });
  assert.match(mounted.root.textContent, /1 selected/u);
  findButton(mounted.root, "Remove").click();
  await flushPromises();
  assert.equal(selections[0]?.length, 2);
  assert.equal(mounted.root.descendants()
    .filter((element) => element.getAttribute("role") === "checkbox").length, 2);
  assert.match(mounted.root.textContent, /Removed \(1\)/u);
  assert.match(mounted.root.textContent, /Ready/u);
  assert.match(mounted.root.textContent, /1\.0\.0 · Local source · 2 icons/u);
  assert.doesNotMatch(mounted.root.textContent, /Building the Pack from its source assets/u);

  findButton(mounted.root, "Undo").click();
  await flushPromises();
  assert.equal(selections[1]?.length, 3);
  assert.equal(mounted.root.descendants()
    .filter((element) => element.getAttribute("role") === "checkbox").length, 3);
  assert.match(mounted.root.textContent, /Ready/u);
  assert.match(mounted.root.textContent, /1\.0\.0 · Local source · 3 icons/u);

  const agentRemoved = snapshot.assets[1]!.assetId;
  snapshot = {
    ...snapshot,
    revision: snapshot.revision + 1,
    assets: snapshot.assets.map((asset) => ({
      ...asset,
      selected: asset.assetId !== agentRemoved,
    })),
  };
  mounted.emitIcon(snapshot);
  await flushPromises();
  assert.match(mounted.root.textContent, /Removed \(1\)/u);
  assert.equal(mounted.root.descendants()
    .filter((element) => element.getAttribute("role") === "checkbox").length, 2);
  findButton(mounted.root, "Removed (1)").click();
  assert.match(mounted.root.textContent, /Removed \(1\)/u);
  assert.ok(mounted.root.descendants().some((element) =>
    element.className === "pack-removed-heading"));
});

test("Open source site opens the icon Pack reference and shows a failure notice", async (t) => {
  const snapshot = makeIconSnapshot("icon-source-site");
  snapshot.references = [{ referenceId: "fluent-source", url: "https://example.test/icons" }];
  const opened: string[] = [];
  const mounted = createMounted({
    getPackIconCollection: async () => snapshot,
    openReference: async (referenceId) => {
      opened.push(referenceId);
      throw new Error("The Browser could not open this site.");
    },
  });
  t.after(mounted.dispose);
  await flushPromises();

  const sourceLink = findByFocus(mounted.root, "open-pack-source");
  assert.ok(sourceLink);
  assert.equal(sourceLink.textContent, "Open source site");
  sourceLink.click();
  await flushPromises();

  assert.deepEqual(opened, ["fluent-source"]);
  const alert = mounted.root.descendants().find((element) =>
    element.getAttribute("role") === "alert" &&
    element.textContent === "The Browser could not open this site.");
  assert.ok(alert, "Expected the source-site failure notice.");
});

test("validated icon candidate can be accepted from the contact sheet", async (t) => {
  const snapshot = makeIconSnapshot("icon-contact-sheet-accept");
  addIconAssets(snapshot, 1);
  snapshot.candidate = {
    candidateId: "candidate-icon-accept",
    revision: 1,
    contentHash: "a".repeat(64),
    packageContentHash: "b".repeat(64),
    status: "validated-candidate",
    output: {
      schemaVersion: 2,
      kind: "icon-collection",
      identity: {
        packId: "product-icon-accept",
        version: "1.0.0",
        name: "Icon Collection",
        product: { productId: "product-icon-accept", name: "Icon Collection" },
      },
      components: [],
      files: [],
      selectedEvidenceIds: ["evidence-icon-accept"],
      selectedAssetIds: [snapshot.assets[0]!.assetId],
    },
    validation: [],
  };
  let acceptedHash = "";
  const acceptedRecord = {
    schemaVersion: 1 as const,
    packId: "product-icon-accept",
    version: "1.0.0",
    contentHash: "b".repeat(64),
  } as Awaited<ReturnType<PackCreatorOptions["api"]["acceptPackIconCollection"]>>;
  const mounted = createMounted({
    getPackIconCollection: async () => snapshot,
    listAcceptedPacks: async () => acceptedHash ? [acceptedRecord] : [],
    acceptPackIconCollection: async (request) => {
      acceptedHash = request.packageContentHash;
      return acceptedRecord;
    },
  });
  t.after(mounted.dispose);
  await flushPromises();

  findButton(mounted.root, "Accept Pack").click();
  await flushPromises();

  assert.equal(acceptedHash, "b".repeat(64));
  assert.match(mounted.root.textContent, /Icon Pack version accepted into the library/u);
  assert.match(mounted.root.textContent, /Accepted version 1\.0\.0/u);
  assert.equal(mounted.root.descendants().some((element) =>
    element.tagName === "button" && element.textContent === "Accept Pack"), false);
});

test("icon acceptance shows matching live progress and ignores other or late progress", async (t) => {
  const snapshot = makeIconSnapshot("icon-contact-sheet-progress");
  addIconAssets(snapshot, 1);
  const packageContentHash = "b".repeat(64);
  snapshot.candidate = {
    candidateId: "candidate-icon-progress",
    revision: 1,
    contentHash: "a".repeat(64),
    packageContentHash,
    status: "validated-candidate",
    output: {
      schemaVersion: 2,
      kind: "icon-collection",
      identity: {
        packId: "product-icon-progress",
        version: "1.0.0",
        name: "Icon Collection",
        product: { productId: "product-icon-progress", name: "Icon Collection" },
      },
      components: [],
      files: [],
      selectedEvidenceIds: ["evidence-icon-progress"],
      selectedAssetIds: [snapshot.assets[0]!.assetId],
    },
    validation: [],
  };
  const acceptance = deferred<Awaited<
    ReturnType<PackCreatorOptions["api"]["acceptPackIconCollection"]>
  >>();
  const record = {
    schemaVersion: 1 as const,
    packId: "product-icon-progress",
    version: "1.0.0",
    contentHash: packageContentHash,
    status: "accepted" as const,
    packageLocator: `pack-${"b".repeat(48)}`,
    acceptance: {
      actor: "local-author" as const,
      authorId: "local-author",
      acceptedAt: "2026-12-08T00:00:00.000Z",
      contentHash: packageContentHash,
    },
    inspectedValidationHashes: [],
  };
  let listCalls = 0;
  const libraryChanges: string[] = [];
  const mounted = createMounted({
    getPackIconCollection: async () => snapshot,
    listAcceptedPacks: async () => {
      listCalls += 1;
      return [];
    },
    acceptPackIconCollection: async () => acceptance.promise,
    onPackLibraryChange: (source) => libraryChanges.push(source),
  });
  t.after(mounted.dispose);
  await flushPromises();
  assert.equal(listCalls, 1);

  findButton(mounted.root, "Accept Pack").click();
  await flushPromises();
  assert.match(mounted.root.textContent, /Accepting this exact icon Pack version/u);

  mounted.emitIconAcceptanceProgress({
    workspaceId: "another-workspace",
    packageContentHash,
    stage: "checking",
    completed: 1,
    total: 4,
    message: "Checking another Pack.",
  });
  mounted.emitIconAcceptanceProgress({
    workspaceId: snapshot.workspaceId,
    packageContentHash: "c".repeat(64),
    stage: "writing",
    completed: 2,
    total: 4,
    message: "Writing another version.",
  });
  assert.doesNotMatch(mounted.root.textContent, /Checking another Pack|Writing another version/u);

  mounted.emitIconAcceptanceProgress({
    workspaceId: snapshot.workspaceId,
    packageContentHash,
    stage: "verifying",
    completed: 3,
    total: 4,
    message: "Verifying the accepted icon Pack.",
  });
  assert.match(mounted.root.textContent, /Verifying the accepted icon Pack/u);

  acceptance.resolve(record);
  await flushPromises();
  assert.equal(listCalls, 1);
  assert.deepEqual(libraryChanges, ["accepted"]);

  mounted.emitIconAcceptanceProgress({
    workspaceId: snapshot.workspaceId,
    packageContentHash,
    stage: "saving",
    completed: 4,
    total: 4,
    message: "Late progress must be ignored.",
  });
  assert.doesNotMatch(mounted.root.textContent, /Late progress must be ignored/u);
});

test("a matching accepted icon version opens with an accepted state", async (t) => {
  const snapshot = makeIconSnapshot("icon-contact-sheet-accepted");
  addIconAssets(snapshot, 1);
  snapshot.candidate = {
    candidateId: "candidate-icon-accepted",
    revision: 1,
    contentHash: "a".repeat(64),
    packageContentHash: "b".repeat(64),
    status: "validated-candidate",
    output: {
      schemaVersion: 2,
      kind: "icon-collection",
      identity: {
        packId: "product-icon-accepted",
        version: "1.0.0",
        name: "Icon Collection",
        product: { productId: "product-icon-accepted", name: "Icon Collection" },
      },
      components: [],
      files: [],
      selectedEvidenceIds: ["evidence-icon-accepted"],
      selectedAssetIds: [snapshot.assets[0]!.assetId],
    },
    validation: [],
  };
  const mounted = createMounted({
    getPackIconCollection: async () => snapshot,
    listAcceptedPacks: async () => [{
      schemaVersion: 1,
      packId: "product-icon-accepted",
      version: "1.0.0",
      contentHash: "b".repeat(64),
    } as Awaited<ReturnType<PackCreatorOptions["api"]["listAcceptedPacks"]>>[number]],
  });
  t.after(mounted.dispose);
  await flushPromises();

  assert.match(mounted.root.textContent, /Accepted version 1\.0\.0/u);
  assert.equal(mounted.root.descendants().some((element) =>
    element.tagName === "button" && element.textContent === "Accept Pack"), false);
});

test("Pack Chat user messages do not receive failed assistant styling", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  assert.match(
    source,
    /entry\.status === "failed" && entry\.role === "assistant"/u,
  );
});

test("sidebar Pack navigation records and checks the latest click generation", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  assert.match(
    source,
    /const navigationGeneration = \+\+packSidebarNavigationGeneration/u,
  );
  assert.match(
    source,
    /navigationGeneration !== packSidebarNavigationGeneration/u,
  );
});

test("an accepted icon version overrides an older failed task and chat state", () => {
  const snapshot = makeIconSnapshot("icon-contact-sheet-stale-failure");
  snapshot.creationTask = makeTask(makeSnapshot(snapshot.workspaceId, 1, null), {
    taskId: "task-icon-stale-failure",
    status: "failed",
    stage: "checking-icons",
    message: "Earlier download failed.",
  });
  assert.equal(packCreatorUi.packIconWorkspaceStatus(snapshot, true, true), "Accepted");
  assert.equal(packCreatorUi.packIconWorkspaceStatus(snapshot, false, false), "Failed");
});

test("an active icon Pack Chat shows Working before asset creation starts", () => {
  const snapshot = makeIconSnapshot("icon-chat-working");
  snapshot.assets = [];
  snapshot.creationTask = null;
  assert.equal(packCreatorUi.packIconWorkspaceStatus(snapshot, false, false, true), "Working");
  assert.equal(packCreatorUi.packIconWorkspaceStatus(snapshot, false, false, false), "Not started");
});

test("a validated icon candidate is Ready despite an older failure unless work is active", () => {
  const snapshot = makeIconSnapshot("icon-chat-candidate");
  addIconAssets(snapshot, 1);
  snapshot.candidate = {
    candidateId: "candidate-icon-ready",
    revision: 1,
    contentHash: "a".repeat(64),
    packageContentHash: "b".repeat(64),
    status: "validated-candidate",
    output: {
      schemaVersion: 2,
      kind: "icon-collection",
      identity: {
        packId: "product-icon-ready",
        version: "1.0.0",
        name: "Icon Collection",
        product: { productId: "product-icon-ready", name: "Icon Collection" },
      },
      components: [],
      files: [],
      selectedEvidenceIds: ["evidence-icon-ready"],
      selectedAssetIds: [snapshot.assets[0]!.assetId],
    },
    validation: [],
  };

  assert.equal(packCreatorUi.packIconWorkspaceStatus(snapshot, false, true), "Ready");
  snapshot.creationTask = makeTask(makeSnapshot(snapshot.workspaceId, 1, null), {
    taskId: "task-icon-building-new-candidate",
    status: "running",
    stage: "checking-icons",
    message: "Building the next candidate.",
  });
  assert.equal(packCreatorUi.packIconWorkspaceStatus(snapshot, false, true, true), "Building");
  snapshot.creationTask = { ...snapshot.creationTask, status: "failed" };
  assert.equal(packCreatorUi.packIconWorkspaceStatus(snapshot, false, true, true), "Working");
  assert.equal(packCreatorUi.packIconWorkspaceStatus(snapshot, false, true), "Ready");

  snapshot.candidate = { ...snapshot.candidate, packageContentHash: null };
  assert.equal(packCreatorUi.packIconWorkspaceStatus(snapshot, false, true), "Failed");
});

test("failed and stopped icon creation remain terminal until a new Pack Chat starts", () => {
  const snapshot = makeIconSnapshot("icon-chat-terminal");
  snapshot.creationTask = makeTask(makeSnapshot(snapshot.workspaceId, 1, null), {
    taskId: "task-icon-terminal",
    status: "failed",
    stage: "checking-icons",
    message: "Acquisition failed.",
  });
  assert.equal(packCreatorUi.packIconWorkspaceStatus(snapshot, false, false, false), "Failed");
  assert.equal(packCreatorUi.packIconWorkspaceStatus(snapshot, false, false, true), "Working");
  snapshot.creationTask = { ...snapshot.creationTask, status: "stopped" };
  assert.equal(packCreatorUi.packIconWorkspaceStatus(snapshot, false, false, true), "Working");
  assert.equal(packCreatorUi.packIconWorkspaceStatus(snapshot, false, false, false), "Stopped");
});

test("a failed automatic packaged icon preview shows its error once and does not retry", async (t) => {
  const snapshot = makeIconSnapshot("icon-packaged-preview-failure");
  addIconAssets(snapshot, 1);
  snapshot.candidate = {
    candidateId: "candidate-icon-preview-failure",
    revision: 1,
    contentHash: "a".repeat(64),
    packageContentHash: "b".repeat(64),
    status: "validated-candidate",
    output: {
      schemaVersion: 2,
      kind: "icon-collection",
      identity: {
        packId: "product-icon-preview-failure",
        version: "1.0.0",
        name: "Icon Collection",
        product: { productId: "product-icon-preview-failure", name: "Icon Collection" },
      },
      components: [],
      files: [],
      selectedEvidenceIds: ["evidence-icon-preview-failure"],
      selectedAssetIds: [snapshot.assets[0]!.assetId],
    },
    validation: [],
  };
  let packagedAttempts = 0;
  const mounted = createMounted({
    getPackIconCollection: async () => snapshot,
    previewPackIcon: async (request) => {
      if (request.variant !== "packaged") throw new Error("Thumbnail unavailable.");
      packagedAttempts++;
      // Stop a retry loop here so a regression fails instead of hanging the test run.
      if (packagedAttempts > 3) return new Promise<never>(() => {});
      throw new Error("Packaged preview failed.");
    },
  });
  t.after(mounted.dispose);
  await flushPromises();
  await flushPromises();

  assert.equal(packagedAttempts, 1);
  assert.match(mounted.root.textContent, /Packaged preview failed\./u);
});

test("a 1,435-icon contact sheet does not mount a Fluent root per rendered tile", async (t) => {
  const snapshot = makeIconSnapshot("icon-contact-sheet-large");
  addIconAssets(snapshot, 1435);
  snapshot.assets = snapshot.assets.map((asset, index) => ({ ...asset, selected: index !== 0 }));
  const mounted = createMounted({ getPackIconCollection: async () => snapshot });
  t.after(mounted.dispose);
  const mountsBefore = fluentIconMounts;
  await flushPromises();
  findButton(mounted.root, "Removed (1)").click();

  const tiles = mounted.root.descendants()
    .filter((element) => element.getAttribute("role") === "checkbox").length;
  assert.ok(tiles >= 50, `${tiles} icon tiles were rendered.`);
  assert.ok(fluentIconMounts - mountsBefore < 50,
    `${fluentIconMounts - mountsBefore} Fluent icon roots were mounted for ${tiles} icon tiles.`);
});

test("failed icon thumbnails show a Fluent image-off placeholder", async (t) => {
  const snapshot = makeIconSnapshot("icon-thumbnail-failure");
  addIconAssets(snapshot, 1);
  const mounted = createMounted({
    getPackIconCollection: async () => snapshot,
    previewPackIcon: async () => { throw new Error("SVG render failed."); },
  });
  t.after(mounted.dispose);
  await flushPromises();

  const fallback = mounted.root.descendants()
    .find((element) => element.className === "pack-icon-thumbnail-fallback");
  assert.ok(fallback);
  assert.equal(fallback.hidden, false);
  assert.equal(fallback.children[0]?.dataset.icon, "image-off");
  assert.equal(mounted.root.descendants()
    .find((element) => element.className === "pack-icon-art")?.hidden, true);
});

test("every mounted icon tile loads its thumbnail even when the scroll host clips it", async (t) => {
  const snapshot = makeIconSnapshot("icon-thumbnail-preload");
  addIconAssets(snapshot, 3);
  rendererContext.IntersectionObserver = class {
    constructor(private readonly callback: IntersectionObserverCallback) {}
    observe(target: Element) {
      this.callback([{ target, isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
    }
    unobserve() {}
    disconnect() {}
  };
  t.after(() => { delete rendererContext.IntersectionObserver; });
  const mounted = createMounted({
    getPackIconCollection: async () => snapshot,
    previewPackIcon: async (request) => ({ handleId: request.assetId }) as never,
    readPackIconPreview: async () => ({ mime: "image/png", bytes: new Uint8Array([1]) }),
  });
  t.after(mounted.dispose);
  await flushPromises();

  const images = mounted.root.descendants().filter((element) => element.className === "pack-icon-art");
  assert.equal(images.length, 3);
  assert.ok(images.every((image) =>
    String((image as unknown as { src?: string }).src).startsWith("data:image/png;base64,")));
});

test("icon paging keeps selection across pages and limits thumbnail requests to four", async (t) => {
  const snapshot = makeIconSnapshot("icon-paging-selection");
  addIconAssets(snapshot, 130);
  let inFlight = 0;
  let maxInFlight = 0;
  const pending: Array<() => void> = [];
  const mounted = createMounted({
    getPackIconCollection: async () => snapshot,
    previewPackIcon: async () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise<void>((resolve) => pending.push(resolve));
      return { handleId: "preview" } as never;
    },
    readPackIconPreview: async () => {
      inFlight--;
      return { mime: "image/png", bytes: new Uint8Array([1]) };
    },
  });
  t.after(mounted.dispose);
  await flushPromises();
  const tiles = mounted.root.descendants()
    .filter((element) => element.getAttribute("role") === "checkbox");
  tiles[0]!.dispatch("keydown", { key: " " });
  findByFocus(mounted.root, "icon-page-next")!.click();
  await flushPromises();
  assert.match(mounted.root.textContent, /65–128 of 130 icons/u);
  assert.match(mounted.root.textContent, /1 selected/u);
  assert.equal(maxInFlight, 4);
  while (pending.length) pending.shift()!();
  await flushPromises();
});

test("icon contact sheet uses a full-pane 112px track grid at 1100px", async () => {
  const css = await readFile(path.join(process.cwd(), "src", "renderer", "pack-creator.css"), "utf8");
  const appCss = await readFile(path.join(process.cwd(), "src", "renderer", "styles.css"), "utf8");
  assert.match(css, /grid-template-columns: repeat\(auto-fill, 112px\)/u);
  const availableWidth = 1100 - (24 * 2);
  const columns = Math.floor((availableWidth + 8) / (112 + 8));
  assert.equal(columns, 8);
  assert.match(appCss, /pack-creator-host \.pack-creator \{[\s\S]*?width: min\(100%, 1120px\)/u);
  assert.match(`${appCss}\n${css}`,
    /pack-creator-host \.pack-creator\.pack-contact-sheet \{[\s\S]*?width: 100%[\s\S]*?max-width: none/u);
});

test("a 10,000-icon contact sheet renders a window and can focus the last icon", async (t) => {
  const snapshot = makeIconSnapshot("icon-workspace-large");
  addIconAssets(snapshot, 10_000);
  const mounted = createMounted({ getPackIconCollection: async () => snapshot });
  t.after(mounted.dispose);
  await flushPromises();

  const tiles = mounted.root.descendants()
    .filter((element) => element.getAttribute("role") === "checkbox");
  assert.ok(tiles.length < 300, `Rendered ${tiles.length} tiles.`);
  assert.ok(tiles.length > 20, `Rendered only ${tiles.length} visible tiles.`);
  assert.equal(tiles[0]?.getAttribute("aria-setsize"), "64");
  assert.match(mounted.root.textContent, /1–64 of 10,000 icons/u);
  assert.ok(mounted.root.descendants()
    .filter((element) => element.getAttribute("role") === "checkbox").length < 300);
});

test("icon contact sheet keeps its scroll position and keyboard focus across virtual re-renders", async (t) => {
  const snapshot = makeIconSnapshot("icon-workspace-scroll");
  addIconAssets(snapshot, 2_000);
  const mounted = createMounted({ getPackIconCollection: async () => snapshot });
  t.after(mounted.dispose);
  await flushPromises();
  const root = mounted.root;
  const scrollHost = activeDocument.createElement("div");
  scrollHost.className = "pack-creator-host";
  scrollHost.append(root);
  // Model browser layout: reading scrollTop clamps it to the current content height,
  // and only the icon canvas makes the sheet tall.
  const contentHeight = () => Math.max(
    root.children.some((child) => child.className === "pack-contact-sheet-canvas") ? 40_000 : 200,
    Number.parseFloat(root.style.minHeight ?? "") || 0,
  );
  let offset = 0;
  Object.defineProperty(root, "offsetHeight", { get: contentHeight });
  Object.defineProperty(scrollHost, "clientHeight", { value: 720 });
  Object.defineProperty(scrollHost, "scrollTop", {
    get: () => (offset = Math.min(offset, Math.max(0, contentHeight() - 720))),
    set: (value: number) => { offset = value; },
  });
  root.dispatch("scroll");
  root.descendants().find((element) => element.getAttribute("role") === "checkbox")!.focus();

  scrollHost.scrollTop = 20_000;
  scrollHost.dispatch("scroll");

  assert.equal(scrollHost.scrollTop, 20_000);
  const renderedIds = root.descendants()
    .filter((element) => element.getAttribute("role") === "checkbox")
    .map((element) => element.dataset.assetId);
  assert.equal(renderedIds.includes("asset-workbench-0"), true);
  assert.ok(root.contains(activeDocument.activeElement), "Keyboard focus left the icon contact sheet.");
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
      if (specifier === "./renderer-error-text.js") return { rendererErrorText };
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
    listPackDependencies: async () => [],
    listPackDependents: async () => [],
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

test("Pack acceptance summarizes the build and discloses files without hiding errors", async () => {
  const initial = withBuiltCandidate(makeSnapshot("workspace-build-summary", 2));
  assert.ok(initial.build?.status === "succeeded");
  const [file] = initial.build.outputs;
  assert.ok(file);
  const build: NonNullable<PackWorkspaceSnapshotV1["build"]> = {
    ...initial.build,
    outputs: [
      { ...file, byteCount: 500_000 },
      { ...file, path: "dist/controls.js", byteCount: 112_000 },
    ],
  };
  const mounted = createMounted({
    getPackWorkspace: async () => ({ ...initial, build }),
    showLegacyAuthoringDetails: false,
  });
  await flushPromises();
  const panel = mounted.root.querySelector(".component-pack-acceptance");
  assert.ok(panel);
  const disclosure = panel.querySelector("details");
  assert.ok(disclosure);
  assert.equal(disclosure.open, false);
  assert.match(disclosure.querySelector("summary")?.textContent ?? "", /Build succeeded · 2 files · 612 KB.*Show files/u);
  assert.deepEqual(disclosure.querySelectorAll("li").map((item) => item.children[0]?.textContent),
    ["dist/overview.js", "dist/controls.js"]);

  mounted.emit({
    ...initial, revision: initial.revision + 1,
    build: {
      schemaVersion: 1, binding: build.binding, runtime: build.runtime, options: build.options,
      status: "failed", outputs: [], reason: "Fix the build errors.",
      diagnostics: [
        { severity: "error", message: "Invalid expression.", path: "src/overview.tsx", line: 2, column: 0 },
        { severity: "warning", message: "Unused style.", path: null, line: null, column: null },
      ],
    },
  });
  const failed = mounted.root.querySelector(".component-pack-acceptance");
  assert.ok(failed);
  assert.match(failed.querySelector("summary")?.textContent ?? "", /Build failed · 1 error · 1 warning/u);
  assert.equal(failed.querySelector(".pack-notice-error")?.textContent, "Fix the build errors.");
  assert.match(failed.querySelector("details")?.textContent ?? "", /Error: Invalid expression\. \(src\/overview\.tsx:2:0\)/u);
  mounted.dispose();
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
  assert.match(intakeMounted.root.textContent, /Icon Pack from a website/u);
  assert.match(intakeMounted.root.textContent, /Component Pack from a web app/u);
  assert.match(intakeMounted.root.textContent, /Pack from the browser tab I open/u);
  assert.doesNotMatch(intakeMounted.root.textContent, /iconcloud\.design/u);
  assert.equal(intakeMounted.root.querySelectorAll("input, textarea, select").length, 0);
  assert.equal(intakeMounted.root.descendants().some((element) =>
    element.tagName === "button" && element.textContent === "Build Pack"), false);
  intakeMounted.dispose();
});

test("Pack starter prefills Chat without sending", async () => {
  const intake = createPackIntakeState("intake-starter");
  const startedKinds: Array<PackIntakeStateV1["kind"]> = [];
  let chatContext: string | undefined;
  let submit: boolean | undefined;
  const mounted = createMounted({
    getCopilotState: () => ({
      state: "ready",
      ready: true,
      message: "",
      models: [],
      selectedModelId: "model-live",
    }),
    getPackIntakeState: () => intake,
    onStartPackIntake: async (kind) => {
      startedKinds.push(kind ?? "components");
      return intake;
    },
    onFocusPackChat: (context, shouldSubmit) => {
      chatContext = context;
      submit = shouldSubmit;
    },
  });
  await flushPromises();

  findButton(mounted.root, "New Pack").click();
  await flushPromises();
  findButton(mounted.root, "Icon Pack from a website").click();
  await flushPromises();

  assert.equal(chatContext, "Create an icon Pack from ");
  assert.equal(submit, false);
  assert.deepEqual(startedKinds, ["components", "icons"]);
  mounted.dispose();
});

test("the Pack scope Canvas replaces the starter after the first message", async () => {
  const intake = createPackIntakeState("intake-sent");
  intake.messages.push({
    messageId: "message-sent",
    requestId: "request-sent",
    role: "user",
    text: "Create an icon Pack from https://iconcloud.design",
    status: "sending",
    createdAt: "2026-11-25T21:35:00.000Z",
  });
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
  });
  await flushPromises();

  findButton(mounted.root, "New Pack").click();
  await flushPromises();

  assert.doesNotMatch(mounted.root.textContent, /What do you want to build/u);
  assert.match(mounted.root.textContent, /Untitled Pack/u);
  assert.match(mounted.root.textContent, /Waiting for Pack Chat/u);
  mounted.dispose();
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

  findButton(mounted.root, "Open").click();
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
  const componentRow = mounted.root.descendants().find((element) =>
    element.className === "pack-library-item" && element.textContent.includes("Component draft"));
  const iconRow = mounted.root.descendants().find((element) =>
    element.className === "pack-library-item" && element.textContent.includes("Icon draft"));
  assert.ok(componentRow);
  assert.ok(iconRow);
  for (const row of [componentRow, iconRow]) {
    const actions = row.children.find((element) =>
      element.className === "pack-library-row-actions");
    assert.ok(actions);
    assert.ok(actions.children.some((element) => element.textContent === "Open"));
    assert.ok(actions.children.some((element) =>
      element.className === "pack-library-delete"));
  }
  mounted.dispose();
});

test("accepted Pack library exposes ZIP export and guarded GitHub review controls", async () => {
  const record = makeAcceptedPackRecord();
  const calls: string[] = [];
  const plan = {
    planId: "11111111-1111-4111-8111-111111111111",
    host: "github.com",
    account: "octocat",
    owner: "contoso",
    repository: "packs",
    visibility: "private",
    createRepository: false,
    branch: "main",
    createBranch: false,
    reviewedTipOid: null,
    startingCommitOid: null,
    folderPath: "packs/sample-pack/0.1.0",
    packId: record.packId,
    version: record.version,
    contentHash: record.contentHash,
    fileCount: 1,
    totalBytes: 1,
    files: [{ path: "pack.json", byteCount: 1 }],
    requiresPublicConfirmation: false,
  } satisfies import("../src/shared/pack-exchange.js").PackExchangeGitHubPublishPlan;
  const mounted = createMounted({
    listAcceptedPacks: async () => [record],
    loadAcceptedPack: async () => makeAcceptedPackDetails(),
    packExchange: {
      exportZip: async () => {
        calls.push("export");
        return {
          kind: "exported",
          filePath: "C:\\packs\\sample.zip",
          packId: record.packId,
          version: record.version,
          contentHash: record.contentHash,
          fileCount: 1,
          byteCount: 1,
        };
      },
      importZip: async () => ({ kind: "cancelled" }),
      listGitHubAccounts: async () => ({
        tools: {
          gitInstalled: true,
          gitVersion: "2",
          ghInstalled: true,
          ghVersion: "2",
          ghSupported: true,
          ready: true,
          guidance: null,
        },
        accounts: [{ host: "github.com", account: "octocat", active: true }],
        lastSelectedByRepo: {},
        loginCommandTemplate: "gh auth login",
      }),
      prepareGitHubPublish: async () => {
        calls.push("prepare");
        return { kind: "ready-for-approval", plan };
      },
      executeGitHubPublish: async () => ({ kind: "cancelled" }),
      prepareGitHubImport: async () => ({ kind: "blocked", code: "repository-missing", reason: "Missing" }),
      executeGitHubImport: async () => ({ kind: "cancelled" }),
      cancel: async () => true,
      onProgress: () => () => {},
    },
  });
  (rendererContext.window as Record<string, unknown>).prompt = (message: string) =>
    message.includes("account") ? "octocat" : "contoso/packs@main";
  await flushPromises();
  assert.ok(findButton(mounted.root, "Import ZIP"));
  findButton(mounted.root, "Export ZIP").click();
  await flushPromises();
  assert.deepEqual(calls, ["export"]);
  findButton(mounted.root, "Publish to GitHub").click();
  await flushPromises();
  assert.match(mounted.root.textContent, /Review GitHub publish/u);
  assert.match(mounted.root.textContent, /contoso.packs.+packs.sample-pack.0\.1\.0/u);
  assert.deepEqual(calls, ["export", "prepare"]);
  mounted.dispose();
});

test("accepted component and icon rows route clicks from trusted metadata", async () => {
  const componentRecord = makeAcceptedPackRecord();
  const iconRecord = {
    ...makeAcceptedPackRecord(),
    packId: "fixture-icons",
    name: "Fixture icons",
    kind: "icons" as const,
  };
  const dependencies = deferred<Awaited<ReturnType<PackCreatorOptions["api"]["listPackDependencies"]>>>();
  let componentLoads = 0;
  let iconLoads = 0;
  const acceptedChanges: Array<string | null> = [];
  const mounted = createMounted({
    onAcceptedPackChange: (record) => acceptedChanges.push(record?.packId ?? null),
    listAcceptedPacks: async () => [componentRecord, iconRecord],
    listPackDependencies: async () => dependencies.promise,
    loadAcceptedPack: async (packId, version) => {
      componentLoads++;
      return {
        ...makeAcceptedPackDetails(),
        record: { ...componentRecord, packId, version },
      };
    },
    loadAcceptedPackIconCollection: async (packId, version) => {
      iconLoads++;
      return {
        record: { ...iconRecord, packId, version },
        manifest: {
          ...createPackIconCollectionManifestV2(packId, version),
          assetCount: createPackIconCollectionManifestV2(packId, version).assets.length,
        },
        contentHash: iconRecord.contentHash,
        skippedAssetCount: 0,
      };
    },
  });
  await flushPromises();

  const componentOpen = findByFocus(
    mounted.root,
    `open-library-pack-${componentRecord.packId}-${componentRecord.version}`,
  );
  const iconOpen = findByFocus(
    mounted.root,
    `open-library-pack-${iconRecord.packId}-${iconRecord.version}`,
  );
  assert.ok(componentOpen);
  assert.ok(iconOpen);
  const iconRow = mounted.root.descendants().find((element) =>
    element.className.includes("pack-library-item") &&
    element.textContent.includes("Fixture icons"));
  assert.equal(iconRow?.descendants().some((element) =>
    element.className === "pack-list-thumbnail"), false);
  assert.equal(componentOpen.disabled, false);
  assert.equal(iconOpen.disabled, false);
  componentOpen.click();
  await flushPromises();
  assert.equal(componentLoads, 1);
  assert.equal(iconLoads, 0);
  assert.deepEqual(acceptedChanges, [componentRecord.packId, componentRecord.packId]);
  assert.equal(await mounted.dispose.openList(), true);
  assert.deepEqual(acceptedChanges, [
    componentRecord.packId,
    componentRecord.packId,
    null,
  ]);
  const currentIconOpen = findByFocus(
    mounted.root,
    `open-library-pack-${iconRecord.packId}-${iconRecord.version}`,
  );
  assert.ok(currentIconOpen);
  currentIconOpen.click();
  await flushPromises();
  assert.equal(componentLoads, 1);
  assert.equal(iconLoads, 1);
  assert.deepEqual(acceptedChanges, [
    componentRecord.packId,
    componentRecord.packId,
    null,
    iconRecord.packId,
    iconRecord.packId,
  ]);
  assert.equal(await mounted.dispose.openList(), true);
  assert.deepEqual(acceptedChanges, [
    componentRecord.packId,
    componentRecord.packId,
    null,
    iconRecord.packId,
    iconRecord.packId,
    null,
  ]);
  mounted.dispose();
  dependencies.resolve([]);
});

test("opening an accepted Pack renders its pending page and active record immediately", async () => {
  const record = makeAcceptedPackRecord();
  const loaded = deferred<AcceptedPackBrowserItemV1 | null>();
  const acceptedChanges: Array<string | null> = [];
  const mounted = createMounted({
    onAcceptedPackChange: (item) => acceptedChanges.push(item?.packId ?? null),
    listAcceptedPacks: async () => [record],
    loadAcceptedPack: async () => loaded.promise,
  });
  await flushPromises();

  const opening = mounted.dispose.openAccepted(record);
  assert.deepEqual(mounted.dispose.activeAcceptedPack(), record);
  assert.deepEqual(acceptedChanges, [record.packId]);
  assert.match(mounted.root.textContent, /Reusable components/u);
  assert.match(mounted.root.textContent, /Loading Reusable components…/u);
  assert.doesNotMatch(mounted.root.textContent, /Accepted · version 0\.1\.0/u);
  assert.equal(mounted.root.querySelectorAll(".pack-library-item").length, 0);

  loaded.resolve(makeAcceptedPackDetails());
  assert.equal(await opening, true);
  await flushPromises();
  assert.match(mounted.root.textContent, /Reusable components · Version 0\.1\.0/u);
  assert.deepEqual(mounted.dispose.activeAcceptedPack(), record);
  mounted.dispose();
});

test("Icon Pack library rows render local preview tiles without changing component rows", async () => {
  const iconRecord = {
    ...makeAcceptedPackRecord(),
    packId: "fixture-icons",
    name: "Fixture icons",
    kind: "icons" as const,
    previewIcons: [
      { assetId: "one", name: "One", mime: "image/png" as const, dataBase64: "AA==" },
      { assetId: "two", name: "Two", mime: "image/svg+xml" as const, dataBase64: "PHN2Zz4=" },
    ],
  };
  const componentRecord = {
    ...makeAcceptedPackRecord(),
    packId: "fixture-components",
    name: "Fixture components",
    kind: "components" as const,
  };
  const mounted = createMounted({
    listAcceptedPacks: async () => [componentRecord, iconRecord],
  });
  await flushPromises();
  const rows = mounted.root.descendants().filter((element) =>
    element.className.includes("pack-library-item"));
  const iconRow = rows.find((row) => row.textContent.includes("Fixture icons"));
  const componentRow = rows.find((row) => row.textContent.includes("Fixture components"));
  assert.ok(iconRow);
  assert.ok(componentRow);
  assert.equal(iconRow.descendants().filter((element) =>
    element.className === "pack-list-thumbnail").length, 1);
  assert.equal(componentRow.descendants().filter((element) =>
    element.className === "pack-list-thumbnail").length, 0);
  mounted.dispose();
});

test("accepted Pack open surfaces the selected loader error", async () => {
  const record = makeAcceptedPackRecord();
  let iconLoads = 0;
  const mounted = createMounted({
    listAcceptedPacks: async () => [record],
    loadAcceptedPack: async () => { throw new Error("The component Pack failed to load."); },
    loadAcceptedPackIconCollection: async () => {
      iconLoads++;
      return null;
    },
  });
  await flushPromises();

  findButton(mounted.root, "Open").click();
  await flushPromises();
  assert.equal(iconLoads, 0);
  assert.match(mounted.root.textContent, /The component Pack failed to load/u);
  mounted.dispose();

  const iconRecord = { ...record, kind: "icons" as const, name: "Broken icons" };
  let componentLoads = 0;
  const iconMounted = createMounted({
    listAcceptedPacks: async () => [iconRecord],
    loadAcceptedPack: async () => {
      componentLoads++;
      return null;
    },
    loadAcceptedPackIconCollection: async () => {
      throw new Error("The icon collection failed to load.");
    },
  });
  await flushPromises();
  findButton(iconMounted.root, "Open").click();
  await flushPromises();
  assert.equal(componentLoads, 0);
  assert.match(iconMounted.root.textContent, /The icon collection failed to load/u);
  iconMounted.dispose();
});

test("opening an accepted Pack does not cancel an in-flight library refresh", async () => {
  const record = makeAcceptedPackRecord();
  const listed = deferred<PackLibraryRecordV1[]>();
  const mounted = createMounted({
    listAcceptedPacks: async () => listed.promise,
    loadAcceptedPack: async () => makeAcceptedPackDetails(),
  });
  await flushPromises();
  assert.match(mounted.root.textContent, /Loading Packs…/u);

  assert.equal(await mounted.dispose.openAccepted(record), true);
  await flushPromises();
  assert.match(mounted.root.textContent, /Reusable components · Version 0\.1\.0/u);

  listed.resolve([record]);
  await flushPromises();
  assert.equal(await mounted.dispose.openList(), true);
  assert.doesNotMatch(mounted.root.textContent, /Loading Packs…/u);
  assert.match(mounted.root.textContent, /Reusable components/u);
  assert.equal(
    findByFocus(
      mounted.root,
      `open-library-pack-${record.packId}-${record.version}`,
    )?.disabled,
    false,
  );
  mounted.dispose();
});

test("accepted versions group under their exact Pack draft and preserve orphan versions", async () => {
  const first = makeAcceptedPackRecord();
  const matching = {
    ...first,
    packId: "sample-pack",
    version: "0.2.0",
  };
  const orphan = {
    ...first,
    packId: "orphan-pack",
    version: "1.0.0",
    name: "Orphaned Pack",
  };
  const mounted = createMounted({
    listPackWorkspaces: async () => [{
      kind: "draft",
      workspaceId: "component-workspace",
      revision: 1,
      name: "Reusable components",
      brief: makeSnapshot().brief,
      packId: "sample-pack",
      candidate: {
        candidateId: "candidate-sample",
        revision: 1,
        contentHash: "c".repeat(64),
        name: "Reusable components",
        version: "0.2.0",
      },
    }],
    listAcceptedPacks: async () => [first, matching, orphan],
    loadAcceptedPack: async (packId, version) => ({
      ...makeAcceptedPackDetails(),
      name: packId === "orphan-pack" ? "Orphaned Pack" : "Reusable components",
      record: { ...first, packId, version },
    }),
  });
  await flushPromises();

  const rows = mounted.root.descendants().filter((element) =>
    element.className === "pack-library-item");
  assert.equal(rows.length, 2);
  assert.equal(mounted.root.descendants()
    .filter((element) => element.className === "pack-library-version").length, 2);
  assert.equal(mounted.root.descendants()
    .filter((element) => element.className === "pack-library-delete")
    .filter((element) => element.getAttribute("aria-label") === "Delete Reusable components").length, 1);
  assert.equal(mounted.root.descendants()
    .filter((element) => element.className === "pack-library-delete")
    .filter((element) => element.getAttribute("aria-label") ===
      "Delete saved versions of Reusable components").length, 1);
  assert.match(mounted.root.textContent, /Orphaned Pack/u);
  mounted.dispose();
});

test("grouped Pack deletion keeps the draft and labels saved-version scope", async () => {
  const record = makeAcceptedPackRecord();
  const deleted: string[] = [];
  const mounted = createMounted({
    listPackWorkspaces: async () => [{
      kind: "draft",
      workspaceId: "component-workspace",
      revision: 1,
      name: "Reusable components",
      brief: makeSnapshot().brief,
      packId: record.packId,
      candidate: {
        candidateId: "candidate-component",
        revision: 1,
        contentHash: "c".repeat(64),
        name: "Reusable components",
        version: record.version,
      },
    }],
    listAcceptedPacks: async () => [record],
    deletePack: async (id) => { deleted.push(id); return true; },
  });
  await flushPromises();

  const draftDelete = mounted.root.descendants().find((element) =>
    element.getAttribute("aria-label") === "Delete Reusable components");
  const versionsDelete = mounted.root.descendants().find((element) =>
    element.getAttribute("aria-label") === "Delete saved versions of Reusable components");
  assert.ok(draftDelete);
  assert.ok(versionsDelete);

  versionsDelete.click();
  assert.match(mounted.root.textContent,
    /Delete all saved versions of Reusable components\? The draft is kept\./u);
  findByFocus(mounted.root, `confirm-delete-pack-${record.packId}`)?.click();
  await flushPromises();
  assert.deepEqual(deleted, [record.packId]);

  const currentDraftDelete = mounted.root.descendants().find((element) =>
    element.getAttribute("aria-label") === "Delete Reusable components");
  assert.ok(currentDraftDelete);
  currentDraftDelete.click();
  await flushPromises();
  assert.match(mounted.root.textContent,
    /Delete Reusable components\? This removes its downloaded files\./u);
  findByFocus(mounted.root, "confirm-delete-pack-component-workspace")?.click();
  await flushPromises();
  assert.deepEqual(deleted, [record.packId, "component-workspace"]);
  mounted.dispose();
});

test("Pack rows delete through an inline confirmation", async (t) => {
  let drafts = [{
    kind: "draft" as const,
    workspaceId: "workspace-delete-ui",
    revision: 1,
    name: "Azure Icons",
    brief: makeSnapshot("workspace-delete-ui", 1, null).brief,
    candidate: null,
  }];
  const deleted: string[] = [];
  const mounted = createMounted({
    listPackWorkspaces: async () => drafts,
    deletePack: async (id) => {
      deleted.push(id);
      drafts = [];
      return true;
    },
  });
  t.after(mounted.dispose);
  await flushPromises();

  findByFocus(mounted.root, "delete-pack-workspace-delete-ui")!.click();
  assert.match(mounted.root.textContent, /Delete Azure Icons\? This removes its downloaded files\./u);
  findButton(mounted.root, "Cancel").click();
  assert.match(mounted.root.textContent, /Azure Icons/u);
  assert.deepEqual(deleted, []);

  findByFocus(mounted.root, "delete-pack-workspace-delete-ui")!.click();
  findButton(mounted.root, "Delete").click();
  await flushPromises();
  assert.deepEqual(deleted, ["workspace-delete-ui"]);
  assert.doesNotMatch(mounted.root.textContent, /Azure IconsComponent Pack/u);
});

for (const kind of ["component", "icons"] as const) {
  test(`deleting the open ${kind} Pack clears its workspace before refresh and navigation`, async (t) => {
    const snapshot = kind === "component" ? makeSnapshot("workspace-delete", 1, null) : makeIconSnapshot();
    const events: string[] = [];
    let deleted = false;
    let guard: (() => Promise<boolean>) | null = null;
    const mounted = createMounted({
      getPackWorkspace: async () => kind === "component" && !deleted
        ? snapshot as PackWorkspaceSnapshotV1 : null,
      getPackIconCollection: async () => kind === "icons" && !deleted
        ? snapshot as PackIconCollectionWorkspaceSnapshotV2 : null,
      deletePack: async () => { deleted = true; events.push("delete"); return true; },
      onWorkspaceChange: (value) => { if (!value) events.push("clear"); },
      onPackLibraryChange: () => { if (deleted) events.push("refresh"); },
      registerExitGuard: (value) => { guard = value; },
      onPackDeleted: async () => {
        events.push("navigate");
        assert.ok(guard);
        assert.equal(await guard(), true, "Deletion must release the exit guard before navigation.");
      },
    });
    t.after(mounted.dispose);
    await flushPromises();
    events.length = 0;
    findByFocus(mounted.root, `delete-pack-${snapshot.workspaceId}`)!.click();
    findByFocus(mounted.root, `confirm-delete-pack-${snapshot.workspaceId}`)!.click();
    await flushPromises();
    assert.deepEqual(events, ["delete", "clear", "refresh", "navigate"]);
  });
}

test("failed Pack deletion keeps the workspace and does not navigate", async (t) => {
  const snapshot = makeIconSnapshot();
  let cleared = false;
  let navigated = false;
  const mounted = createMounted({
    getPackIconCollection: async () => snapshot,
    deletePack: async () => { throw new Error("The Pack files are in use."); },
    onWorkspaceChange: (value) => { if (!value) cleared = true; },
    onPackDeleted: () => { navigated = true; },
  });
  t.after(mounted.dispose);
  await flushPromises();
  findByFocus(mounted.root, `delete-pack-${snapshot.workspaceId}`)!.click();
  findByFocus(mounted.root, `confirm-delete-pack-${snapshot.workspaceId}`)!.click();
  await flushPromises();
  assert.equal(cleared, false);
  assert.equal(navigated, false);
  assert.match(mounted.root.textContent, /The Pack files are in use\./u);
});

test("deleting another Pack does not interrupt the open Pack run", async (t) => {
  const snapshot = makeSnapshot("workspace-active", 1, null);
  snapshot.request = {
    requestId: "request-active",
    sessionId: null,
    status: "generating",
    modelId: "gpt-6.2-sol",
  };
  const deleted: string[] = [];
  let cleared = false;
  const mounted = createMounted({
    getPackWorkspace: async () => snapshot,
    listPackWorkspaces: async () => [{
      kind: "draft",
      workspaceId: "workspace-other",
      revision: 1,
      name: "Other Pack",
      brief: makeSnapshot("workspace-other", 1, null).brief,
      candidate: null,
    }],
    deletePack: async (id) => { deleted.push(id); return true; },
    onWorkspaceChange: (value) => { if (!value) cleared = true; },
  });
  t.after(mounted.dispose);
  await flushPromises();

  mounted.dispose.requestDelete("workspace-other", "Other Pack");
  await flushPromises();
  findByFocus(mounted.root, "confirm-delete-pack-workspace-other")!.click();
  await flushPromises();

  assert.deepEqual(deleted, ["workspace-other"]);
  assert.equal(cleared, false);
  assert.match(mounted.root.textContent, /Pack request generating/u);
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

test("the Component Pack editor skips hidden legacy authoring panels in normal rendering", async () => {
  const mounted = createMounted({
    getPackWorkspace: async () => makeSnapshot("workspace-no-legacy", 3, null),
    showLegacyAuthoringDetails: false,
  });
  await flushPromises();
  assert.equal(
    mounted.root.querySelector(".component-pack-authoring-details"),
    null,
  );
  assert.equal(mounted.root.querySelector(".pack-candidate-editor"), null);
  assert.equal(mounted.root.querySelector(".pack-component-coverage"), null);
  mounted.dispose();
});

test("the visible Pack Canvas shows persisted capture recovery without a Chat tool result", async () => {
  const snapshot = makeSnapshot("workspace-capture-reason", 3, null);
  const receipt = makeReviewedFixtureEvidence().receipt;
  snapshot.selectedEvidence = [{
    ...receipt, evidenceId: "evidence-failed", groupId: "evidence-failed",
    productBuild: "Product build not recorded.",
    provenance: { kind: "public-web", url: "https://example.test/", workspaceId: snapshot.workspaceId,
      workspaceRevision: 3, workspaceGeneration: 1, browserId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      browserOwnerGeneration: 1, navigationGeneration: 1 },
  }, {
    ...receipt, evidenceId: "evidence-built", groupId: "evidence-built", productBuild: "site-build-1",
  }];
  snapshot.captureSession = { sessionId: "session-one", origin: "https://example.test", frozen: false, digest: null,
    tuples: [{ groupId: "evidence-failed", documentUrl: "https://example.test/", documentHash: null,
      resources: [], reason: "page-already-loaded" },
      { groupId: "evidence-built", documentUrl: "https://example.test/", documentHash: null,
        resources: [], reason: "document-body-missing" }] };
  const mounted = createMounted({ getPackWorkspace: async () => snapshot, showLegacyAuthoringDetails: false });
  await flushPromises();
  const visible = mounted.root.querySelectorAll("p.pack-notice-warning")
    .find((item) => item.textContent === captureIdentityReasonMessage("page-already-loaded"));
  assert.ok(visible);
  assert.equal(visible.closest(".component-pack-authoring-details"), null);
  assert.equal(mounted.root.querySelectorAll("p.pack-notice-warning")
    .some((item) => item.textContent === captureIdentityReasonMessage("document-body-missing")), false);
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
  const decision = mounted.dispose.openList();
  assert.match(mounted.root.textContent, /Save changes before leaving\?/);
  assert.doesNotMatch(mounted.root.textContent, /Your editor changes are not applied/);
  findButton(mounted.root, "Stay").click();
  assert.equal(await decision, false);
  mounted.dispose();
});

test("opening a workspace cancels a pending exit decision and allows the next prompt", async (t) => {
  const snapshot = makeSnapshot("workspace-close-reopen", 2, null);
  const mounted = createMounted({ getPackWorkspace: async () => snapshot });
  t.after(mounted.dispose);
  await flushPromises();

  const firstDecision = mounted.dispose.openList();
  assert.match(mounted.root.textContent, /Save changes before leaving\?/);

  mounted.dispose.openWorkspace({ ...snapshot });
  assert.equal(await firstDecision, false);
  assert.doesNotMatch(mounted.root.textContent, /Save changes before leaving\?/);

  mounted.emit({ ...snapshot, revision: snapshot.revision + 1 }, false);
  const secondDecision = mounted.dispose.openList();
  assert.match(mounted.root.textContent, /Save changes before leaving\?/);
  findButton(mounted.root, "Stay").click();
  assert.equal(await secondDecision, false);
});

test("a save event marks the workspace saved, and the app then exits without a prompt", async () => {
  const initial = makeSnapshot("workspace-save-event", 2, null);
  let exitGuard: ((appExit?: boolean) => Promise<boolean>) | null = null;
  const mounted = createMounted({
    getPackWorkspace: async () => initial,
    registerExitGuard: (guard) => { exitGuard = guard; },
  });
  await flushPromises();
  assert.match(mounted.root.textContent, /Brief not saved\./);
  const planned = { ...initial, revision: 3 };
  mounted.emit(planned, false);
  assert.match(mounted.root.textContent, /Brief not saved\./, "a new revision is unsaved until the save ends");
  mounted.emit(planned, true);
  assert.match(mounted.root.textContent, /Brief saved\./);
  assert.equal(await exitGuard!(true), true, "a saved workspace does not block app exit");
  assert.doesNotMatch(mounted.root.textContent, /Save changes before leaving\?/);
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
  mounted.emit({ ...initial, creationTask: task }, true);
  await flushPromises();

  const decision = mounted.dispose.openList();
  assert.match(mounted.root.textContent, /Leave while this Pack task is active\?/u);
  const closeHeadings = mounted.root.querySelectorAll("#pack-close-confirm-title");
  assert.equal(closeHeadings.length, 1);
  assert.doesNotMatch(closeHeadings[0]!.textContent, /Save changes before leaving/u);
  findButton(mounted.root, "Stay").click();
  assert.equal(await decision, false);

  assert.equal(stopCalls, 0);
  assert.match(mounted.root.textContent, /Creating the candidate/u);
  mounted.dispose();
});

test("a saved icon workspace leaves without a close prompt", async (t) => {
  const mounted = createMounted({ getPackIconCollection: async () => makeIconSnapshot() });
  t.after(mounted.dispose);
  await flushPromises();

  assert.equal(await mounted.dispose.openList(), true);

  assert.doesNotMatch(mounted.root.textContent, /Icon Collection/);
  assert.doesNotMatch(mounted.root.textContent, /Leave icon Pack draft\?/);
});

test("a failed Pack Chat build no longer leaves the icon header in Building state", async (t) => {
  const snapshot = makeIconSnapshot("icon-workspace-failed");
  snapshot.assets = [];
  snapshot.creationTask = null;
  const chatState = makePackChatState(snapshot.workspaceId);
  chatState.messages = [{
    messageId: "message-failed",
    requestId: "request-failed",
    role: "assistant",
    status: "failed",
    text: "The icon download failed.",
    createdAt: "2026-11-25T12:00:00.000Z",
  } as never];
  const mounted = createMounted({
    getPackIconCollection: async () => snapshot,
    getPackChatState: () => chatState,
  });
  t.after(mounted.dispose);
  await flushPromises();

  assert.match(mounted.root.textContent, /Failed/u);
  assert.doesNotMatch(mounted.root.textContent, /Building/u);
  assert.doesNotMatch(mounted.root.textContent, /The icon download failed\./u);
  assert.equal(mounted.root.querySelector(".pack-sheet-overflow"), null);
});

test("an icon header offers a validated candidate as Ready after an older chat failure", async (t) => {
  const snapshot = makeIconSnapshot("icon-workspace-ready-after-failure");
  addIconAssets(snapshot, 1);
  snapshot.candidate = {
    candidateId: "candidate-icon-ready-after-failure",
    revision: 1,
    contentHash: "a".repeat(64),
    packageContentHash: "b".repeat(64),
    status: "validated-candidate",
    output: {
      schemaVersion: 2,
      kind: "icon-collection",
      identity: {
        packId: "product-icon-ready-after-failure",
        version: "1.0.0",
        name: "Icon Collection",
        product: { productId: "product-icon-ready-after-failure", name: "Icon Collection" },
      },
      components: [],
      files: [],
      selectedEvidenceIds: ["evidence-icon-ready-after-failure"],
      selectedAssetIds: [snapshot.assets[0]!.assetId],
    },
    validation: [],
  };
  const chatState = makePackChatState(snapshot.workspaceId);
  chatState.messages = [{
    messageId: "message-old-failure",
    requestId: "request-old-failure",
    role: "assistant",
    status: "failed",
    text: "An earlier icon build failed.",
    createdAt: "2026-11-25T12:00:00.000Z",
  } as never];
  const mounted = createMounted({
    getPackIconCollection: async () => snapshot,
    getPackChatState: () => chatState,
  });
  t.after(mounted.dispose);
  await flushPromises();

  assert.match(mounted.root.textContent, /Ready/u);
  assert.doesNotMatch(mounted.root.textContent, /Failed/u);
  assert.ok(findButton(mounted.root, "Accept Pack"));
});

test("an empty icon workspace with no creation task is Not started", async (t) => {
  const mounted = createMounted({
    getPackIconCollection: async () => makeIconSnapshot("icon-workspace-not-started"),
  });
  t.after(mounted.dispose);
  await flushPromises();

  assert.match(mounted.root.textContent, /Not started/u);
  assert.doesNotMatch(mounted.root.textContent, /Building/u);
  assert.equal(mounted.root.querySelector(".pack-sheet-overflow"), null);
});

test("closing an icon Pack draft does not show a closed-draft banner", async () => {
  const mounted = createMounted({
    getPackIconCollection: async () => makeIconSnapshot(),
  });
  await flushPromises();

  void mounted.dispose.openList();
  await flushPromises();

  assert.doesNotMatch(mounted.root.textContent, /Saved icon Pack draft closed/u);
  mounted.dispose();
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
  void mounted.dispose.openList();
  findButton(mounted.root, "Discard changes and leave").click();
  await flushPromises();
  assert.equal(closes, 0);
  release();
  await flushPromises();
  assert.equal(closes, 1);
  assert.equal(changes.at(-1), null);
  mounted.emit(makeSnapshot("workspace-close", 4, null));
  assert.equal(changes.at(-1), null);
  mounted.emit(makeSnapshot("workspace-next", 1, null));
  assert.equal(changes.at(-1)?.workspaceId, "workspace-next");
  mounted.dispose();
});

test("component workspace updates do not replace an active icon workspace", async () => {
  const iconSnapshot = makeIconSnapshot("icon-active");
  const changes: Array<PackWorkspaceSnapshotV1 | PackIconCollectionWorkspaceSnapshotV2 | null> = [];
  const mounted = createMounted({
    getPackIconCollection: async () => iconSnapshot,
    onWorkspaceChange: (snapshot) => { changes.push(snapshot); },
  });
  await flushPromises();
  const active = changes.at(-1);
  assert.equal(active?.workspaceId, iconSnapshot.workspaceId);
  assert.equal(changes.length, 1);

  mounted.emit(makeSnapshot("workspace-unrelated", 1, null));

  assert.equal(changes.length, 1);
  assert.equal(changes.at(-1)?.workspaceId, iconSnapshot.workspaceId);
  mounted.dispose();
});

test("active preview-only Pack Chat build keeps the Browser tab selected", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = file.statements.find((statement) =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === "showBuiltPackCanvas");
  assert.ok(declaration);
  const code = ts.transpileModule(declaration.getText(file), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const context = {
    packScreen: true,
    packChatRequestActive: true,
    packChatRequestId: "preview-request" as string | null,
    canvasAutoFollowPackStates: new Map<string, string>(),
    canvasAutoFollowCompletedTasks: new Set<string>(),
    canvasAutoFollowSuppressed: false,
    m1dBrowserTabActive: true,
    packView: "references",
    renders: 0,
    componentPackCoverage: (snapshot: { workspaceId: string }) => ({
      blockers: snapshot.workspaceId === "preview-pack" ? ["Incomplete coverage"] : [],
      fidelityMissing: snapshot.workspaceId === "preview-pack" ? ["Missing comparison"] : [],
    }),
    render: () => { context.renders++; },
  };
  const showBuiltPackCanvas = runInNewContext(
    `${code}; showBuiltPackCanvas`,
    context,
  ) as (snapshot: Record<string, unknown>) => void;

  showBuiltPackCanvas({
    workspaceId: "preview-pack",
    build: { status: "blocked" },
    preview: { status: "not-run" },
  });
  showBuiltPackCanvas({
    workspaceId: "preview-pack",
    build: { status: "succeeded" },
    preview: { status: "not-run" },
  });

  assert.equal(context.m1dBrowserTabActive, true);
  assert.equal(context.packView, "editor");
  assert.equal(context.renders, 1);

  showBuiltPackCanvas({
    workspaceId: "complete-pack",
    build: { status: "succeeded" },
    preview: { status: "not-run" },
  });
  assert.equal(context.m1dBrowserTabActive, false);
  assert.equal(context.renders, 2);

  context.packChatRequestActive = false;
  context.packChatRequestId = null;
  context.m1dBrowserTabActive = true;
  showBuiltPackCanvas({
    workspaceId: "idle-pack",
    build: { status: "succeeded" },
    preview: { status: "not-run" },
  });
  assert.equal(context.m1dBrowserTabActive, false);
  assert.equal(context.renders, 3);
});

test("reference browser layout hides once when Pack Editor is selected", async () => {
  type TestBrowserRect = {
    x: number;
    y: number;
    width: number;
    height: number;
    zoom?: number;
  };
  const calls: Array<{ bounds: TestBrowserRect; overlayEpoch: number }> = [];
  const frame = { hidden: false, style: {} as Record<string, string> };
  const viewport = {
    querySelector: () => frame,
    getClientRects: () => [1],
    getBoundingClientRect: () => ({ x: 10, y: 20, width: 800, height: 600 }),
  };
  const context: Record<string, unknown> = {
    m1dReferenceBrowserState: {
      kind: "ready",
      browserId: "browser-layout",
      overlayEpoch: 4,
      address: "https://example.test",
    },
    m1dLastHiddenBrowserLayoutKey: null,
    m1dBrowserViewportBounds: null,
    m1dBrowserAgentState: {
      viewport: { width: 800, height: 600, label: "Desktop" },
    },
    m1dBrowserTabActive: true,
    m1dLayoutSequence: 0,
    browserHost: { hidden: false },
    browserViewportPresets: [{ width: 800, height: 600, label: "Desktop" }],
    browserPageArea: (bounds: TestBrowserRect) => bounds,
    fitBrowserViewport: (bounds: TestBrowserRect) => ({ ...bounds, scale: 1 }),
    isM1dBrowserVisible: () => context.m1dBrowserTabActive === true,
    document: {
      querySelector: (selector: string) =>
        selector === "#m1d-reference-browser-viewport" ? viewport : null,
    },
    window: {
      devicePixelRatio: 1,
      demoCreator: {
        referenceBrowser: {
          layout: async (
            browserId: string,
            layout: TestBrowserRect & { overlayEpoch: number },
          ) => {
            assert.equal(browserId, "browser-layout");
            calls.push({ bounds: layout, overlayEpoch: layout.overlayEpoch });
          },
        },
      },
    },
    rendererErrorText: (error: unknown) => String(error),
    m1dBrowserNotice: "",
  };
  const layout = await packRendererFunction("layoutM1dReferenceBrowser", context);

  await layout();
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.bounds.width, 800);

  context.m1dBrowserTabActive = false;
  await layout();
  await layout();
  assert.equal(calls.length, 2);
  assert.deepEqual(
    { x: calls[1]!.bounds.x, y: calls[1]!.bounds.y,
      width: calls[1]!.bounds.width, height: calls[1]!.bounds.height },
    { x: 0, y: 0, width: 0, height: 0 },
  );
  assert.equal(calls[1]!.overlayEpoch, 4);
  assert.equal("zoom" in calls[1]!.bounds, false);
  assert.equal(frame.hidden, true);

  context.m1dBrowserTabActive = true;
  await layout();
  context.m1dBrowserTabActive = false;
  await layout();
  assert.equal(calls.length, 4);
  assert.equal(calls[3]!.bounds.width, 0);
  assert.equal("zoom" in calls[3]!.bounds, false);
});

test("idle Pack exit explicitly closes a shared browser after a pending operation", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const names = new Set([
    "resetM1dReferenceBrowserState",
    "runM1dBrowserOperation",
    "closeM1dReferenceBrowser",
  ]);
  const declarations = file.statements.filter((statement) =>
    ts.isFunctionDeclaration(statement) && statement.name && names.has(statement.name.text));
  assert.equal(declarations.length, 3);
  assert.match(
    source,
    /beforeCloseWorkspace[\s\S]*!liveAgentBrowserId\(\)[\s\S]*closeM1dReferenceBrowser\(true\)/u,
  );

  const closeCode = ts.transpileModule(
    declarations.map((statement) => statement.getText()).join("\n"),
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } },
  ).outputText;
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  const calls: boolean[] = [];
  let pendingOperation = false;
  const context = {
    m1dReferenceBrowserState: { kind: "ready", browserId: "shared-browser" },
    m1dLastHiddenBrowserLayoutKey: "shared-browser\0old-epoch",
    m1dBrowserAgentState: { sharing: true, browserId: "shared-browser" },
    m1dBrowserOperationPending: pendingOperation,
    m1dBrowserOperationPromise: pending,
    m1dBrowserPaneOpen: true,
    m1dBrowserTabActive: true,
    m1dBrowserNotice: "",
    m1dBrowserCleanup: { remember: () => {}, complete: () => {} },
    updateM1dReferenceBrowserPanel: () => {},
    updateM1dCleanupButton: () => {},
    clearM1dPageData: () => {},
    renderChatPanel: () => {},
    render: () => {},
    rendererErrorText: (error: unknown) => String(error),
    packScreen: true,
    packChatWorkspaceSnapshot: { workspaceId: "pack-idle" },
    liveAgentBrowserId: () => null,
    flushPackChatDraft: async () => {},
    m1dBrowserOpening: null,
    window: {
      demoCreator: {
        referenceBrowser: {
          close: async (_browserId: string, explicit: boolean) => {
            calls.push(explicit);
            return { kind: "closed" };
          },
        },
      },
    },
    canvasTabs: { querySelector: () => null },
    canvasTitle: { tabIndex: 0, focus: () => {} },
  };
  const helpers = runInNewContext(
    `${closeCode}; ({ closeM1dReferenceBrowser })`,
    context,
  ) as { closeM1dReferenceBrowser(explicit?: boolean): Promise<void> };

  context.m1dBrowserOperationPending = true;
  const closing = helpers.closeM1dReferenceBrowser(true);
  await Promise.resolve();
  assert.deepEqual(calls, []);
  release();
  context.m1dBrowserOperationPending = false;
  await closing;
  assert.deepEqual(calls, [true]);
  assert.equal(context.m1dReferenceBrowserState, null);
  assert.equal(context.m1dLastHiddenBrowserLayoutKey, null);
});

test("failed browser cleanup keeps the workspace open", async () => {
  let closes = 0;
  const mounted = createMounted({
    getPackWorkspace: async () => makeSnapshot("workspace-close", 2, null),
    beforeCloseWorkspace: async () => { throw new Error("Browser cleanup is still pending."); },
    closePackWorkspace: async () => { closes++; return true; },
  });
  await flushPromises();
  void mounted.dispose.openList();
  findButton(mounted.root, "Discard changes and leave").click();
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
  void mounted.dispose.openList();
  findButton(mounted.root, "Discard changes and leave").click();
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

  findButton(mounted.root, "Open").click();
  mounted.emit(newer);
  loadResult.resolve(loaded);
  await flushPromises();

  assert.match(mounted.root.textContent, /Candidate draft saved\./);
  assert.doesNotMatch(mounted.root.textContent, /workspace-loaded/);
  void mounted.dispose.openList();
  assert.match(mounted.root.textContent, /Candidate draft saved\./);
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
  void mounted.dispose.openList();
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
  const [packCreatorSource, componentEditorSource] = await Promise.all([
    readFile("src/renderer/pack-creator.ts", "utf8"),
    readFile("src/renderer/component-pack-editor/editor.ts", "utf8"),
  ]);
  assert.doesNotMatch(
    `${packCreatorSource}\n${componentEditorSource}`,
    /pack-capture-group-text|textContent\s*=\s*decoder\.decode|textContent\s*=\s*capturePreview\.(?:domPreview|stylesPreview)/u,
  );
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

  assert.equal(canvasEdits.length, 1);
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

  test("capture review shows page text summary instead of raw capture JSON", async (t) => {
    const browserId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const snapshot = makeSnapshot("workspace-capture-summary", 2, null);
    snapshot.brief.sourceIds = ["reference-ui"];
    const chatState = makeCaptureChatState(snapshot);
    const domPreview = JSON.stringify({
      schemaVersion: 1,
      selector: "#page",
      nodes: [
        { text: "Account overview", valueReplaced: true },
        { text: " Account overview " },
        { text: "Sensitive placeholder" },
      ],
    });
    const stylesPreview = JSON.stringify({
      schemaVersion: 1,
      selector: "#page",
      styles: [{ "font-family": "Segoe UI" }, { color: "rgb(0, 0, 0)" }],
    });
    let reviewedGroupText = false;
    const mounted = createMounted({
      getPackWorkspace: async () => snapshot,
      getPackChatState: () => chatState,
      getPackReferences: () => [{ referenceId: "reference-ui", url: "https://example.test/" }],
      getPackBrowserId: () => browserId,
      capturePackBrowserEvidence: async (request) => ({
        schemaVersion: 1,
        binding: request.binding,
        captureId: "capture-summary",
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
        domPreview,
        stylesPreview,
      }),
      reviewPackBrowserEvidence: async (request) => {
        reviewedGroupText = request.groupTextReviewed === true;
        return makeReviewedFixtureEvidence();
      },
    });
    t.after(mounted.dispose);
    await flushPromises();
    findButton(mounted.root, "Capture page").click();
    await flushPromises();

    assert.match(mounted.root.textContent, /Captured page text and styles/u);
    assert.match(mounted.root.textContent, /Account overview/u);
    assert.match(mounted.root.textContent, /Sensitive placeholder/u);
    assert.match(mounted.root.textContent, /3 elements · 2 style sets · 1 values replaced with placeholders/u);
    assert.doesNotMatch(mounted.root.textContent, /font-family/u);
    assert.doesNotMatch(mounted.root.textContent, /"styles"/u);

    findButton(mounted.root, "Confirm capture review").click();
    findButton(mounted.root, "Confirm and add evidence").click();
    await flushPromises();
    assert.equal(reviewedGroupText, true);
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
    reviewPackBrowserEvidence: async (request) => {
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
    reviewPackBrowserEvidence: async () => {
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
  const libraryChanges: string[] = [];
  const mounted = createMounted({
    onPackLibraryChange: (source) => libraryChanges.push(source),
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

  const primaryActions = () => mounted.root.querySelector(".component-pack-acceptance")?.querySelectorAll("button")
    .filter((button) => button.dataset.appearance === "primary")
    .map((button) => button.textContent);
  assert.deepEqual(primaryActions(), ["Validate candidate"]);
  findButton(mounted.root, "Review Pack acceptance").click();
  await flushPromises();
  assert.deepEqual(primaryActions(), ["Accept this exact Pack version"]);
  assert.equal(findButton(mounted.root, "Validate candidate").dataset.appearance, "secondary");
  assert.match(mounted.root.querySelector(".component-pack-acceptance")?.textContent ?? "",
    /Passing.*Ready to accept version 0\.1\.0/u);
  findButton(mounted.root, "Accept this exact Pack version").click();
  await flushPromises();
  assert.deepEqual(primaryActions(), ["Validate candidate"]);
  assert.match(mounted.root.querySelector(".component-pack-acceptance")?.textContent ?? "", /Accepted version 0\.1\.0/u);
  assert.deepEqual(libraryChanges, ["accepted"]);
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

test("component Pack screen validates the candidate with the selected model", async () => {
  const initial = withBuiltCandidate(makeSnapshot("workspace-validate", 2, null));
  const preview = makeAcceptancePreview(initial, {
    workspaceId: initial.workspaceId,
    expectedWorkspaceRevision: initial.revision,
    requestId: null,
    candidateId: initial.candidate!.candidateId,
    expectedCandidateRevision: initial.candidate!.revision,
    candidateHash: initial.candidate!.contentHash,
    browserEpoch: null,
  });
  preview.canAccept = false;
  preview.blockers = [
    "isolation: No native isolation acceptance runner is available.",
    "Version check: Save the Pack draft.",
  ];
  const review = deferred<PackLibraryAcceptancePreviewV1>();
  const commands: PackCreatorCommandV1[] = [];
  const mounted = createMounted({
    getPackWorkspace: async () => initial,
    getCopilotState: () => ({
      state: "ready",
      ready: true,
      message: "",
      selectedModelId: "model-live",
      models: [{
        id: "model-live",
        name: "Model live",
        vendorGroup: "Other",
        supportsReasoningEffort: false,
        supportedReasoningEfforts: [],
      }],
    }),
    showLegacyAuthoringDetails: false,
    sendPackCreatorCommand: async (command) => {
      commands.push(command);
      return initial;
    },
    getPackLibraryAcceptanceData: () => review.promise,
  });
  await flushPromises();
  assert.match(mounted.root.querySelector(".component-pack-acceptance")?.textContent ?? "", /Not run.*Acceptance review/u);
  findButton(mounted.root, "Validate candidate").click();
  assert.match(mounted.root.querySelector(".component-pack-acceptance")?.textContent ?? "", /Validating the Pack candidate/u);
  await flushPromises();
  assert.match(mounted.root.querySelector(".component-pack-acceptance")?.textContent ?? "", /Checking Pack acceptance requirements/u);
  assert.ok(findButton(mounted.root, "Validate candidate").disabled);
  review.resolve(preview);
  await flushPromises();
  assert.equal(commands.length, 1);
  assert.equal(commands[0]?.kind, "validate-candidate");
  if (commands[0]?.kind === "validate-candidate") {
    assert.equal(commands[0].modelId, "model-live");
  }
  const checks = mounted.root.querySelector(".component-pack-acceptance")?.querySelectorAll("li")
    .filter((row) => row.querySelector(".component-pack-badge"));
  assert.deepEqual(checks?.map((row) => row.querySelector(".component-pack-badge")?.textContent), ["Blocked", "Blocked"]);
  assert.equal(checks?.[0]?.querySelector("strong")?.textContent, "Isolation");
  assert.equal(checks?.[0]?.querySelector(".pack-acceptance-detail")?.textContent, "No native isolation acceptance runner is available.");
  assert.equal(checks?.[1]?.querySelector("strong")?.textContent, "Requirement");
  assert.equal(checks?.[1]?.querySelector(".pack-acceptance-detail")?.textContent, "Version check: Save the Pack draft.");
  assert.equal(findButton(mounted.root, "Validate candidate").dataset.appearance, "primary");
  assert.ok(findButton(mounted.root, "Review Pack acceptance"));
  mounted.dispose();
});

test("Pack acceptance errors and reload stay with the acceptance actions", async () => {
  const initial = withBuiltCandidate(makeSnapshot("workspace-acceptance-errors", 2));
  let sharedNotice = "";
  let reloads = 0;
  let failReview = true;
  let failReload = false;
  const mounted = createMounted({
    getCopilotState: () => ({
      state: "ready", ready: true, message: "", selectedModelId: "model-live",
      models: [{
        id: "model-live", name: "Model live", vendorGroup: "Other",
        supportsReasoningEffort: false, supportedReasoningEfforts: [],
      }],
    }),
    getPackWorkspace: async () => {
      reloads++;
      if (failReload) throw new Error("Cannot reload the workspace.");
      return initial;
    },
    getPackLibraryAcceptanceData: async (binding) => {
      if (failReview) throw new Error("Cannot review acceptance.");
      return makeAcceptancePreview(initial, binding);
    },
    sendPackCreatorCommand: async () => { throw new Error("Cannot validate the candidate."); },
    acceptPackLibrary: async () => { throw new Error("Cannot accept this version."); },
    setWorkspaceNotice: (content) => { sharedNotice = content?.textContent ?? ""; },
    showLegacyAuthoringDetails: false,
  });
  await flushPromises();
  const checkInlineError = (text: string) => {
    const panel = mounted.root.querySelector(".component-pack-acceptance");
    assert.ok(panel);
    const error = panel.querySelector(".pack-notice-error");
    assert.equal(error?.textContent, text);
    assert.equal(error?.getAttribute("role"), "alert");
    assert.equal(sharedNotice, "");
    const reload = findButton(panel, "Reload workspace state");
    assert.equal(reload.dataset.packFocus, "refresh-workspace");
    return reload;
  };

  findButton(mounted.root, "Validate candidate").click();
  await flushPromises();
  const reload = checkInlineError("Cannot validate the candidate.");
  reload.click();
  await flushPromises();
  assert.equal(reloads, 2);
  assert.match(mounted.root.querySelector(".component-pack-acceptance")?.textContent ?? "", /Workspace state refreshed/u);

  findButton(mounted.root, "Review Pack acceptance").click();
  await flushPromises();
  checkInlineError("Cannot review acceptance.");
  failReview = false;
  findButton(mounted.root, "Review Pack acceptance").click();
  await flushPromises();
  findButton(mounted.root, "Accept this exact Pack version").click();
  await flushPromises();
  checkInlineError("Cannot accept this version.");

  failReload = true;
  findButton(mounted.root, "Refresh").click();
  await flushPromises();
  assert.match(sharedNotice, /Cannot reload the workspace\..*Reload workspace state/u);
  assert.equal(mounted.root.querySelector(".component-pack-acceptance")?.querySelector(".pack-notice-error"), null);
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
  findButton(mounted.root, "Open").click();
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

test("accepted icon collections use the icon loader for library summaries", async () => {
  const record = {
    ...makeAcceptedPackRecord(),
    packId: "fixture-icons-primary",
    kind: "icons" as const,
    name: "Fixture Icons Primary",
  };
  let componentLoads = 0;
  let iconLoads = 0;
  const mounted = createMounted({
    listAcceptedPacks: async () => [record],
    listPackDependencies: async () => [{
      packId: record.packId,
      version: record.version,
      contentHash: record.contentHash,
      name: "Fixture Icons Primary",
      iconCount: 1,
    }],
    loadAcceptedPackIconCollection: async (packId, version) => {
      iconLoads++;
      assert.equal(packId, record.packId);
      assert.equal(version, record.version);
      return {
        record,
        manifest: {
          ...createPackIconCollectionManifestV2(record.packId, record.version),
          identity: {
            ...createPackIconCollectionManifestV2(record.packId, record.version).identity,
            name: "Fixture Icons Primary",
          },
        },
        manifestYaml: "",
        files: [],
      } as unknown as Awaited<ReturnType<PackCreatorOptions["api"]["loadAcceptedPackIconCollection"]>>;
    },
    loadAcceptedPack: async () => {
      componentLoads++;
      throw new Error("The v2 icon collection is not a Component Pack.");
    },
  });
  await flushPromises();
  assert.equal(iconLoads, 0);
  assert.equal(componentLoads, 0);
  assert.match(mounted.root.textContent, /Fixture Icons Primary/u);
  assert.doesNotMatch(mounted.root.textContent, /Accepted Pack/u);
  findButton(mounted.root, "Open").click();
  await flushPromises();
  assert.equal(iconLoads, 1);
  assert.equal(componentLoads, 0);
  mounted.dispose();
});

test("shows an explicit error when the accepted Pack disappears before it is reopened", async () => {
  const record = makeAcceptedPackRecord();
  const mounted = createMounted({
    listAcceptedPacks: async () => [record],
    loadAcceptedPack: async () => null,
  });
  await flushPromises();

  findButton(mounted.root, "Open").click();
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
  findButton(mounted.root, "Open").click();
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

test("Component Pack Canvas shows deterministic fidelity results", async () => {
  const snapshot: PackWorkspaceSnapshotV1 = {
    ...makeSnapshot("workspace-fidelity", 3, null),
    fidelity: [{
      componentId: "overview",
      evidenceId: "evidence-overview",
      profileId: "desktop",
      stateId: "default",
      status: "differences-found",
      threshold: 0.01,
      differingPixelRatio: 0.012,
      differingPixels: 120,
      comparedPixels: 10_000,
      maskedPixelRatio: 0,
      dimensionDelta: { width: 0, height: 0 },
      evidencePaths: ["checks/fidelity.json"],
      reason: "The source and isolated preview differ beyond the 1% pixel limit.",
      comparedAt: "2026-11-26T14:00:00.000Z",
    }],
  };
  const mounted = createMounted({ getPackWorkspace: async () => snapshot });
  await flushPromises();
  assert.match(mounted.root.textContent, /Component fidelity/u);
  assert.match(mounted.root.textContent, /Differences found/u);
  assert.match(mounted.root.textContent, /1\.20% pixels differ/u);
  mounted.dispose();
});

test("Component Pack Canvas shows reviewed coverage targets and what blocks completion", async () => {
  const snapshot: PackWorkspaceSnapshotV1 = {
    ...makeSnapshot("workspace-coverage", 3, null),
    coveragePlan: {
      schemaVersion: 1, components: [],
      pages: { settings: { status: "planned", patternIds: ["preferences", "permissions"] } },
    },
  };
  const mounted = createMounted({ getPackWorkspace: async () => snapshot });
  await flushPromises();
  assert.match(mounted.root.textContent, /Component Pack coverage/u);
  assert.match(mounted.root.textContent, /Settings pages: 0 of 2 reviewed examples/u);
  assert.match(mounted.root.textContent, /0 of 16 categories measured/u);
  assert.match(mounted.root.textContent, /Gaps that block completion:/u);
  mounted.dispose();
});

test("Component Pack Canvas shows page-pattern structure and pixel results", async () => {
  const snapshot: PackWorkspaceSnapshotV1 = {
    ...makeSnapshot("workspace-pattern", 3, null),
    patternFidelity: [{
      patternId: "resource-wizard",
      evidenceId: "evidence-wizard",
      profileId: "desktop",
      stateId: "invalid",
      status: "differences-found",
      threshold: 0.01,
      differingPixelRatio: 0.005,
      structureDifferences: [{
        field: "component-placement",
        expected: "placement-1:field",
        actual: "placement-1:actions",
      }],
      evidencePaths: ["design/patterns.json"],
      reason: "The page or form structure differs from the captured pattern.",
      comparedAt: "2026-11-26T20:00:00.000Z",
    }],
  };
  const mounted = createMounted({ getPackWorkspace: async () => snapshot });
  await flushPromises();
  assert.match(mounted.root.textContent, /Page and form patterns/u);
  assert.match(mounted.root.textContent, /0\.50% pixels differ/u);
  assert.match(mounted.root.textContent, /1 structural differences/u);
  mounted.dispose();
});
