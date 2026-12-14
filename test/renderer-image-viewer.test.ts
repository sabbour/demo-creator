import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { runInNewContext } from "node:vm";
import test from "node:test";
import * as ts from "typescript";
import type { ImageAnnotationMark, ImageAnnotationSnapshot, StagedImageAnnotations } from "../src/shared/image-annotations.js";
import type { ImageAnnotationBinding } from "../src/shared/reference-preview.js";
import { ImageMarkupWorkflow, reviewAndPersistImageMarkup } from "../src/renderer/image-markup-workflow.js";
import { ReferenceBrowserDialogs } from "../src/renderer/reference-browser-dialogs.js";
import { browserViewportPresets } from "../src/shared/browser-agent.js";
import { rendererErrorText } from "../src/renderer/renderer-error-text.js";

const hash = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const projectVersion = hash(Buffer.from("project-version"));
const sourceBytes = Buffer.from("source-image");
const rasterBytes = Buffer.from("rendered-image");
const png = (bytes: Uint8Array): string => `data:image/png;base64,${Buffer.from(bytes).toString("base64")}`;
const referenceId = "image-reference";

function snapshot(overrides: Partial<ImageAnnotationSnapshot> = {}): ImageAnnotationSnapshot {
  return {
    referenceId,
    projectVersion,
    sourceSha256: hash(sourceBytes),
    sourceByteLength: sourceBytes.byteLength,
    width: 100,
    height: 80,
    sourceDataUrl: png(sourceBytes),
    marks: [],
    preview: {
      referenceId,
      projectVersion,
      mode: "image",
      mimeType: "image/png",
      dataUrl: png(sourceBytes),
      sourceSha256: hash(sourceBytes)
    },
    ...overrides
  };
}

function bindingFor(
  rendered: Uint8Array = rasterBytes,
  overrides: Partial<ImageAnnotationBinding> = {}
): ImageAnnotationBinding {
  return {
    schemaVersion: 1,
    revisionId: randomUUID(),
    sourceSha256: hash(sourceBytes),
    sourceByteLength: sourceBytes.byteLength,
    sourceProjectVersion: projectVersion,
    recordUri: `references/${randomUUID()}.annotations.json`,
    recordSha256: hash(Buffer.from("record")),
    recordByteLength: 6,
    renderedUri: `references/${randomUUID()}.annotated.png`,
    renderedSha256: hash(rendered),
    renderedByteLength: rendered.byteLength,
    ...overrides
  };
}

function stagedFor(
  current: ImageAnnotationSnapshot = snapshot(),
  rendered: Uint8Array = rasterBytes,
  overrides: Partial<StagedImageAnnotations> = {}
): StagedImageAnnotations {
  const binding = bindingFor(rendered);
  return {
    referenceId: current.referenceId,
    projectVersion: current.projectVersion,
    binding,
    preview: {
      referenceId: current.referenceId,
      projectVersion: current.projectVersion,
      mode: "image",
      mimeType: "image/png",
      dataUrl: png(rendered),
      sourceSha256: current.sourceSha256
    },
    ...overrides
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

async function waitFor(predicate: () => boolean, message: string): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 2));
  }
  assert.fail(message);
}

test("the latest staged image must load and match its hash before Save is allowed", async () => {
  const current = snapshot();
  const first = deferred<StagedImageAnnotations>();
  const latest = deferred<StagedImageAnnotations>();
  const imageLoad = deferred<{ width: number; height: number }>();
  const stages: Array<{ revision: number; marks: ImageAnnotationMark[] }> = [];
  const saves: Array<{ staged: StagedImageAnnotations | null; revision: number }> = [];
  let closed = false;
  const workflow = new ImageMarkupWorkflow(
    current,
    async (marks, revision) => {
      stages.push({ revision, marks });
      return revision === 1 ? first.promise : latest.promise;
    },
    async (staged, revision) => { saves.push({ staged, revision }); },
    () => { closed = true; },
    () => {},
    () => imageLoad.promise
  );
  const olderMark: ImageAnnotationMark = { type: "rectangle", x: 0.1, y: 0.1, width: 0.2, height: 0.2, color: "#d32f2f" };
  const latestMark: ImageAnnotationMark = { type: "arrow", x: 0.2, y: 0.2, toX: 0.4, toY: 0.5, color: "#0078d4" };
  workflow.edit([olderMark]);
  await waitFor(() => stages.length === 1, "The first stage did not start.");
  workflow.edit([latestMark]);
  first.resolve(stagedFor(current));
  await waitFor(() => stages.length === 2, "The latest stage did not start after the first stage ended.");
  assert.equal(workflow.canSave([latestMark], true), false, "A stale stage must not enable Save.");
  latest.resolve(stagedFor(current));
  await waitFor(() => workflow.state.staged !== null, "The latest stage result was not accepted.");
  assert.equal(workflow.state.stagedRevision, 2);
  assert.equal(workflow.canSave([latestMark], true), false, "Save must wait for the returned raster to load.");
  imageLoad.resolve({ width: current.width, height: current.height });
  await waitFor(() => workflow.state.previewLoaded, "The returned raster did not become ready.");
  assert.equal(workflow.canSave([latestMark], true), true);

  assert.equal(await workflow.saveDraft([latestMark], true), true);
  assert.deepEqual(saves, [{ staged: workflow.state.staged, revision: 2 }]);
  assert.equal(closed, true);
});

test("synchronous edits release skipped stage and preview queue entries", async () => {
  const current = snapshot();
  const stageCalls: number[] = [];
  let previewLoads = 0;
  const workflow = new ImageMarkupWorkflow(
    current,
    async (_marks, revision) => {
      stageCalls.push(revision);
      return stagedFor(current);
    },
    async () => {},
    () => {},
    () => {},
    async () => {
      previewLoads++;
      if (previewLoads === 2) throw new Error("Initial preview failed.");
      return { width: current.width, height: current.height };
    }
  );
  const first: ImageAnnotationMark = { type: "rectangle", x: 0.1, y: 0.1, width: 0.2, height: 0.2, color: "#d32f2f" };
  const second: ImageAnnotationMark = { type: "rectangle", x: 0.2, y: 0.2, width: 0.2, height: 0.2, color: "#d32f2f" };
  const latest: ImageAnnotationMark = { type: "rectangle", x: 0.3, y: 0.3, width: 0.2, height: 0.2, color: "#d32f2f" };

  workflow.edit([first]);
  workflow.edit([second]);
  workflow.edit([latest]);
  await waitFor(() => workflow.state.previewLoaded, "The newest synchronous edit did not finish its stage and preview.");
  assert.deepEqual(stageCalls, [3], "Stale queued stage callbacks must be skipped and accounted for.");
  assert.equal(workflow.state.pending, false);
  assert.equal(workflow.canSave([latest], true), true);

  workflow.edit([first]);
  await waitFor(() => workflow.state.error === "Initial preview failed." && !workflow.state.pending,
    "The preview retry fixture did not reach its failed-load state.");
  workflow.retry([first]);
  workflow.edit([latest]);
  await waitFor(() => workflow.state.previewLoaded && !workflow.state.pending,
    "The newest stage did not clear the skipped preview-load queue entry.");
  assert.deepEqual(stageCalls, [3, 4, 5], "The stale retry must not start another stage.");
  assert.equal(workflow.canSave([latest], true), true, "Skipped preview work must not leave Save disabled.");
});

test("destroyed queued callbacks release their counts without publishing to the closed viewer", async () => {
  const current = snapshot();
  let published = 0;
  let staged = 0;
  const workflow = new ImageMarkupWorkflow(
    current,
    async () => { staged++; return stagedFor(current); },
    async () => {},
    () => {},
    () => { published++; }
  );
  const mark: ImageAnnotationMark = { type: "rectangle", x: 0.1, y: 0.1, width: 0.2, height: 0.2, color: "#d32f2f" };
  workflow.edit([mark]);
  workflow.edit([{ ...mark, x: 0.2 }]);
  const publishedBeforeDestroy = published;
  workflow.destroy();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(published, publishedBeforeDestroy);
  assert.equal(staged, 0);
});

test("a same-size but different raster hash is rejected, and a failed save keeps the exact draft retryable", async () => {
  const current = snapshot();
  let attempt = 0;
  const published: Array<{ staged: StagedImageAnnotations | null; revision: number }> = [];
  let closed = false;
  const staged = stagedFor(current);
  const workflow = new ImageMarkupWorkflow(
    current,
    async () => staged,
    async (value, revision) => {
      published.push({ staged: value, revision });
      if (attempt++ === 0) throw new Error("Save failed.");
    },
    () => { closed = true; },
    () => {},
    async () => ({ width: current.width, height: current.height })
  );
  const mark: ImageAnnotationMark = { type: "solid-redact", x: 0.2, y: 0.2, width: 0.2, height: 0.2 };
  workflow.edit([mark]);
  await waitFor(() => workflow.state.error !== "" || workflow.state.previewLoaded, "The image stage did not finish.");
  assert.equal(workflow.state.previewLoaded, true);
  assert.equal(await workflow.saveDraft([mark], true), false);
  assert.equal(workflow.state.error, "Save failed.");
  assert.equal(workflow.canSave([mark], true), true, "A failed save must leave the same draft available for retry.");
  assert.equal(await workflow.saveDraft([mark], true), true);
  assert.equal(closed, true);
  assert.equal(published.length, 2);
  assert.equal(published[0]?.staged, staged);
  assert.equal(published[1]?.staged, staged);

  const mismatch = stagedFor(current, rasterBytes, {
    preview: {
      ...staged.preview,
      dataUrl: png(Buffer.from("rendered-imaGe"))
    }
  });
  const rejected = new ImageMarkupWorkflow(
    current,
    async () => mismatch,
    async () => { assert.fail("A mismatched image must not be saved."); },
    () => {},
    () => {},
    async () => ({ width: current.width, height: current.height })
  );
  rejected.edit([mark]);
  await waitFor(() => rejected.state.error !== "", "A mismatched raster hash was accepted.");
  assert.match(rejected.state.error, /does not match the reviewed rendering/i);
  assert.equal(rejected.canSave([mark], true), false);
});

test("review rejects edits that become stale while review is pending, and zero marks use the original route", async () => {
  const current = snapshot();
  const staged = stagedFor(current);
  const reviewResult = deferred<ImageAnnotationBinding>();
  let isCurrent = true;
  let persisted = 0;
  const review = reviewAndPersistImageMarkup(
    staged,
    4,
    () => isCurrent,
    () => reviewResult.promise,
    async () => { persisted++; }
  );
  isCurrent = false;
  reviewResult.resolve(bindingFor(rasterBytes, {
    ...staged.binding,
    reviewedRenderedSha256: staged.binding.renderedSha256
  }));
  await assert.rejects(review, /no longer current/i);
  assert.equal(persisted, 0);

  let stagedCount = 0;
  let saved: StagedImageAnnotations | null | undefined;
  const zeroMarkFlow = new ImageMarkupWorkflow(
    current,
    async () => { stagedCount++; return staged; },
    async value => { saved = value; },
    () => {},
    () => {}
  );
  zeroMarkFlow.edit([]);
  assert.equal(zeroMarkFlow.canSave([], true), true);
  assert.equal(await zeroMarkFlow.saveDraft([], true), true);
  assert.equal(saved, null);
  assert.equal(stagedCount, 0);
});

type TestContext = Record<string, unknown>;
type TestFunction = (...args: unknown[]) => unknown;

function findFunction(source: string, name: string): ts.FunctionDeclaration {
  const file = ts.createSourceFile("renderer.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = file.statements.find(statement =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === name
  );
  assert.ok(declaration && ts.isFunctionDeclaration(declaration), `Expected function ${name}.`);
  return declaration;
}

function loadFunction(source: string, name: string, context: TestContext): TestFunction {
  context.rendererErrorText = rendererErrorText;
  if (name === "appendBrowserAgentControls") {
    context.packChatRequestId ??= null;
    context.packIntakeRequestId ??= null;
    context.chatRequestActive ??= false;
    context.activeChatMessageId ??= "";
    context.packChatToolStatus ??= null;
    context.packChatToolTaskId ??= null;
    loadFunction(source, "activeCanvasTurnId", context);
    loadFunction(source, "browserAgentIsDriving", context);
  }
  if (name === "referenceRow" || name === "removeReferenceFromChat") {
    loadFunction(source, "syncReferenceImageSelectionButtons", context);
  }
  if (name === "createM1dReferenceBrowserPanel") {
    context.modelDefaults ??= {};
    context.packBrowserDriver ??= "standard";
    context.decisionConnectionReady ??= false;
    context.packChatRequestId ??= null;
    context.packIntakeRequestId ??= null;
    context.chatRequestActive ??= false;
    context.activeChatMessageId ??= "";
    context.packChatToolStatus ??= null;
    context.packChatToolTaskId ??= null;
    context.submitM1dBrowserAddress ??= async () => {};
    context.navigateM1dBrowserHistory ??= async () => {};
    context.shareBrowserWithAgent ??= async () => {};
    context.stopSharingBrowserAgent ??= async () => {};
    context.handoffM1dBrowser ??= async () => {};
    context.closeM1dPopup ??= async () => {};
    context.browserSafetyDialog ??= { showModal: () => {} };
    const canvasSource = context.__browserCanvasSource;
    if (typeof canvasSource !== "string") throw new Error("BrowserCanvas source is unavailable.");
    for (const dependency of [
      "safeHost",
      "emptyBrowserState",
      "createBrowserAddressBar",
      "createBrowserTabs",
      "createViewportMenu",
      "browserDriverStatusText",
      "browserUserHasControl",
      "browserAgentActionStatus",
      "browserAgentIsDriving",
      "resolveSystemOneBrowserDriver",
      "systemOneDriverIndicatorState",
      "createBrowserEmptyState",
      "appendBrowserCanvasControls",
      "BrowserCanvas",
    ]) loadFunction(canvasSource, dependency, context);
    for (const dependency of [
      "m1dBrowserSourceUrl",
      "activeCanvasTurnId",
      "emptyState",
    ]) loadFunction(source, dependency, context);
  }
  const declaration = findFunction(source, name);
  const functionText = declaration.getText().replace(/^export\s+/, "");
  const javascript = ts.transpileModule(functionText, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  runInNewContext(`${javascript}\nglobalThis.__rendererFunction = ${name};`, context);
  return context.__rendererFunction as TestFunction;
}

type TestElement = { type: unknown; props: Record<string, unknown> };
type ReactFunction = (props: unknown) => TestElement;

function reactChildren(element: TestElement): unknown[] {
  const children = element.props.children;
  return Array.isArray(children) ? children.flat(Infinity) : children === undefined ? [] : [children];
}

function reactElements(root: unknown): TestElement[] {
  if (!root || typeof root !== "object" || !("props" in root)) return [];
  const element = root as TestElement;
  return [element, ...reactChildren(element).flatMap(reactElements)];
}

function reactText(root: unknown): string {
  if (typeof root === "string" || typeof root === "number") return String(root);
  return reactElements(root).flatMap(reactChildren).map(reactText).join("");
}

function makeEditorHarness(component: ReactFunction, props: unknown, context: TestContext) {
  const state: unknown[] = [];
  const effects: Array<{ dependencies: unknown[]; cleanup?: () => void } | undefined> = [];
  let hookIndex = 0;
  let updateCount = 0;
  let focusCount = 0;
  let pendingEffects: Array<() => void> = [];
  const h = (type: unknown, values: Record<string, unknown> | null, ...children: unknown[]): TestElement => {
    return {
      type,
      props: {
      ...(values ?? {}),
      ...(children.length ? { children: children.length === 1 ? children[0] : children } : {})
      }
    };
  };
  const useState = (initial: unknown) => {
    const index = hookIndex++;
    if (!(index in state)) state[index] = typeof initial === "function" ? (initial as () => unknown)() : initial;
    return [state[index], (next: unknown) => {
      state[index] = typeof next === "function" ? (next as (value: unknown) => unknown)(state[index]) : next;
      updateCount++;
    }];
  };
  const useRef = (initial: unknown) => {
    const index = hookIndex++;
    if (!(index in state)) state[index] = { current: initial };
    return state[index];
  };
  const useEffect = (effect: () => unknown, dependencies: unknown[] = []) => {
    const index = hookIndex++;
    const previous = effects[index];
    if (!previous || dependencies.some((value, position) => !Object.is(value, previous.dependencies[position]))) {
      pendingEffects.push(() => {
        previous?.cleanup?.();
        const cleanup = effect();
        const nextEffect: { dependencies: unknown[]; cleanup?: () => void } = { dependencies };
        if (typeof cleanup === "function") nextEffect.cleanup = cleanup as () => void;
        effects[index] = nextEffect;
      });
    }
  };
  const FakeElement = class {
    closest(): null { return null; }
  };
  class FakeDOMPoint {
    constructor(readonly x: number, readonly y: number) {}
    matrixTransform(): FakeDOMPoint { return this; }
  }
  Object.assign(context, {
    h,
    useState,
    useRef,
    useEffect,
    document: { getElementById: () => ({ focus: () => { focusCount++; } }) },
    ImageMarkupWorkflow,
    Button: "Button",
    Dialog: "Dialog",
    DialogActions: "DialogActions",
    DialogBody: "DialogBody",
    DialogContent: "DialogContent",
    DialogSurface: "DialogSurface",
    DialogTitle: "DialogTitle",
    Dropdown: "Dropdown",
    Field: "Field",
    Input: "Input",
    MessageBar: "MessageBar",
    MessageBarBody: "MessageBarBody",
    Option: "Option",
    Text: "Text",
    ArrowRedoRegular: "ArrowRedoRegular",
    ArrowUndoRegular: "ArrowUndoRegular",
    DeleteRegular: "DeleteRegular",
    Element: FakeElement,
    DOMPoint: FakeDOMPoint
  });
  const render = (): TestElement => {
    let output!: TestElement;
    for (let pass = 0; pass < 5; pass++) {
      hookIndex = 0;
      pendingEffects = [];
      const before = updateCount;
      output = component(props);
      for (const run of pendingEffects) run();
      if (before === updateCount) break;
    }
    return output;
  };
  return { context, render, state, get focusCount() { return focusCount; } };
}

class DeferredImage {
  static instances: DeferredImage[] = [];
  naturalWidth = 100;
  naturalHeight = 80;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  source = "";

  constructor() { DeferredImage.instances.push(this); }
  set src(value: string) { this.source = value; }
  get src(): string { return this.source; }
  finish(): void { this.onload?.(); }
}

class TestSvgTarget {
  captured = false;
  focused = false;
  getScreenCTM() {
    return { inverse() { return this; } };
  }
  setPointerCapture(): void { this.captured = true; }
  focus(): void { this.focused = true; }
}

test("the viewer starts in Select mode and stages a completed pointer gesture, not pointer moves", async () => {
  const source = await readFile(path.join(process.cwd(), "src", "renderer", "image-markup.ts"), "utf8");
  const parsed = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    reportDiagnostics: true
  });
  assert.deepEqual(parsed.diagnostics?.map(diagnostic =>
    ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n")
  ) ?? [], [], "The complete image-markup module must parse.");
  const originalImage = Object.getOwnPropertyDescriptor(globalThis, "Image");
  Object.defineProperty(globalThis, "Image", { configurable: true, writable: true, value: DeferredImage });
  DeferredImage.instances = [];
  try {
    const current = snapshot();
    const stageCalls: Array<{ marks: ImageAnnotationMark[]; revision: number }> = [];
    const saves: Array<{ staged: StagedImageAnnotations | null; revision: number }> = [];
    let closed = false;
    const props = {
      title: "Screenshot",
      snapshot: current,
      stage: async (marks: ImageAnnotationMark[], revision: number) => {
        stageCalls.push({ marks, revision });
        return stagedFor(current);
      },
      save: async (staged: StagedImageAnnotations | null, revision: number) => { saves.push({ staged, revision }); },
      draftChanged: () => {},
      close: () => { closed = true; }
    };
    const functionContext: TestContext = {
      tools: [
        ["select", "Select"], ["rectangle", "Rectangle"], ["arrow", "Arrow"], ["highlight", "Highlight"],
        ["text", "Text note"], ["solid-redact", "Redact"], ["blur", "Blur"]
      ],
      colors: [["#d32f2f", "Red"], ["#f9a825", "Yellow"], ["#107c10", "Green"],
        ["#0078d4", "Blue"], ["#000000", "Black"], ["#ffffff", "White"]],
      clamp: (value: number, max = 1) => Math.max(0, Math.min(max, value))
    };
    const element = loadFunction(source, "ImageMarkupEditor", functionContext) as ReactFunction;
    const harness = makeEditorHarness(element, props, functionContext);
    let tree = harness.render();
    const controls = reactElements(tree).filter(item => item.type === "Button");
    const select = controls.find(item => item.props["aria-label"] === "Select");
    const rectangle = controls.find(item => item.props["aria-label"] === "Rectangle");
    assert.equal(select?.props["aria-pressed"], true);
    assert.equal(rectangle?.props["aria-pressed"], false);
    for (const name of ["Arrow", "Text note", "Redact", "Blur", "Undo image mark", "Redo image mark"]) {
      assert.ok(controls.some(item =>
        item.props["aria-label"] === name || reactText(item) === name
      ), `Missing image tool ${name}.`);
    }
    assert.equal(reactText(tree).includes("Pencil"), false);
    assert.equal(reactText(tree).includes("Comment"), false);
    const hideTools = controls.find(item => item.props["aria-label"] === "Hide image tools");
    assert.ok(hideTools);
    (hideTools.props.onClick as () => void)();
    tree = harness.render();
    let showTools = reactElements(tree).find(item => item.type === "Button" && item.props["aria-label"] === "Show image tools");
    assert.ok(showTools);
    const scene = reactElements(tree).find(item => item.props.className === "markup-scene");
    assert.ok(scene);
    assert.equal(reactElements(scene).some(item => item.props["aria-label"] === "Show image tools"), false);
    assert.equal(harness.focusCount, 1, "Hiding the toolbar must move focus to its replacement control.");
    (showTools.props.onClick as () => void)();
    tree = harness.render();
    assert.ok(reactElements(tree).some(item => item.type === "Button" && item.props["aria-label"] === "Hide image tools"));
    assert.equal(harness.focusCount, 2, "Showing the toolbar must return focus to its hide control.");

    (rectangle?.props.onClick as () => void)();
    tree = harness.render();
    let image = reactElements(tree).find(item => item.type === "svg" && item.props.className === "markup-image");
    assert.ok(image);
    const target = new TestSvgTarget();
    const pointer = (clientX: number, clientY: number) => ({
      currentTarget: target,
      target,
      clientX,
      clientY,
      pointerId: 1,
      preventDefault() {}
    });
    (image.props.onPointerDown as (event: unknown) => void)(pointer(10, 8));
    tree = harness.render();
    image = reactElements(tree).find(item => item.type === "svg" && item.props.className === "markup-image");
    assert.ok(image);
    (image.props.onPointerMove as (event: unknown) => void)(pointer(40, 32));
    tree = harness.render();
    image = reactElements(tree).find(item => item.type === "svg" && item.props.className === "markup-image");
    assert.ok(image);
    (image.props.onPointerCancel as () => void)();
    assert.equal(stageCalls.length, 0, "Pointer movement must not create staged files.");
    assert.deepEqual(harness.state[0], [], "Pointer cancel must discard the unfinished gesture.");
    tree = harness.render();
    image = reactElements(tree).find(item => item.type === "svg" && item.props.className === "markup-image");
    assert.ok(image);
    (image.props.onPointerDown as (event: unknown) => void)(pointer(10, 8));
    tree = harness.render();
    image = reactElements(tree).find(item => item.type === "svg" && item.props.className === "markup-image");
    assert.ok(image);
    (image.props.onPointerMove as (event: unknown) => void)(pointer(40, 32));
    tree = harness.render();
    image = reactElements(tree).find(item => item.type === "svg" && item.props.className === "markup-image");
    assert.ok(image);
    assert.equal(stageCalls.length, 0, "A completed gesture is the first point at which the renderer may stage.");
    (image.props.onPointerUp as () => void)();
    await waitFor(() => stageCalls.length === 1, "The completed pointer gesture was not staged.");
    assert.equal(target.captured, true);
    assert.equal(DeferredImage.instances.length, 1);
    tree = harness.render();
    assert.equal(reactText(tree).includes("Preparing image preview"), true);
    let save = reactElements(tree).find(item => item.type === "Button" && reactText(item) === "Save");
    assert.equal(save?.props.disabled, true, "Save must wait for the exact rendered image to load.");
    DeferredImage.instances[0]?.finish();
    await waitFor(() => Boolean((harness.state[8] as { previewLoaded: boolean }).previewLoaded),
      "The staged raster load did not complete.");
    tree = harness.render();
    assert.equal(reactText(tree).includes("Preview ready"), true);
    save = reactElements(tree).find(item => item.type === "Button" && reactText(item) === "Save");
    assert.equal(save?.props.disabled, false);
    const displayedImage = reactElements(tree).find(item => item.type === "image");
    assert.equal(displayedImage?.props.href, png(rasterBytes));

    image = reactElements(tree).find(item => item.type === "svg" && item.props.className === "markup-image");
    assert.ok(image);
    (image.props.onKeyDown as (event: unknown) => void)({
      key: "ArrowRight", shiftKey: false, preventDefault() {}
    });
    assert.ok((harness.state[0] as ImageAnnotationMark[])[0]!.x > 0.1,
      "Arrow keys must move the selected mark.");
    assert.equal(stageCalls.length, 1, "Keyboard movement must also wait for the movement to finish.");
    await waitFor(() => stageCalls.length === 2, "The completed keyboard edit was not staged.");
    DeferredImage.instances[1]?.finish();
    await waitFor(() => Boolean((harness.state[8] as { previewLoaded: boolean }).previewLoaded),
      "The keyboard-edited raster did not load.");
    tree = harness.render();
    const undo = reactElements(tree).find(item => item.type === "Button" && item.props["aria-label"] === "Undo image mark");
    assert.equal(undo?.props.disabled, false);
    (undo?.props.onClick as () => void)();
    await waitFor(() => stageCalls.length === 3, "Undo did not stage the restored mark.");
    DeferredImage.instances[2]?.finish();
    await waitFor(() => Boolean((harness.state[8] as { previewLoaded: boolean }).previewLoaded),
      "The restored raster did not load.");
    tree = harness.render();
    const redoAfterUndo = reactElements(tree).find(item =>
      item.type === "Button" && item.props["aria-label"] === "Redo image mark"
    );
    assert.equal(redoAfterUndo?.props.disabled, false, "Redo must be available after Undo.");
    assert.equal((harness.state[0] as ImageAnnotationMark[])[0]!.x, 0.1);
    save = reactElements(tree).find(item => item.type === "Button" && reactText(item) === "Save");
    assert.equal(save?.props.disabled, false);
    (save?.props.onClick as () => void)();
    await waitFor(() => saves.length === 1, "Save did not receive the current staged raster.");
    assert.equal(saves[0]?.revision, 3);
    assert.equal(saves[0]?.staged?.preview.dataUrl, png(rasterBytes));
    assert.equal(closed, true);
  } finally {
    if (originalImage) Object.defineProperty(globalThis, "Image", originalImage);
    else Reflect.deleteProperty(globalThis, "Image");
  }
});

class MockNode {
  id = "";
  hidden = false;
  className = "";
  style: Record<string, string> = {};
  title = "";
  textContent = "";
  type = "";
  disabled = false;
  focused = false;
  checked = false;
  value = "";
  selectionStart = 0;
  selectionEnd = 0;
  alt = "";
  src = "";
  isConnected = true;
  parentElement: MockNode | null = null;
  dataset: Record<string, string> = {};
  children: MockNode[] = [];
  action?: () => void;
  menuItems?: Array<{ label: string; disabled?: boolean; onClick: () => void }>;
  attributes = new Map<string, string>();
  listeners = new Map<string, (...args: unknown[]) => void>();
  classList = {
    add: (...names: string[]) => { this.className = [this.className, ...names].filter(Boolean).join(" "); },
    toggle: (name: string, force?: boolean) => {
      const classes = new Set(this.className.split(/\s+/).filter(Boolean));
      if (force ?? !classes.has(name)) classes.add(name); else classes.delete(name);
      this.className = [...classes].join(" ");
    }
  };

  constructor(readonly tagName: string) {}

  append(...items: unknown[]): void {
    for (const item of items) {
      if (item instanceof MockNode) {
        item.parentElement = this;
        this.children.push(item);
      }
    }
  }

  prepend(...items: unknown[]): void {
    const prior = this.children;
    this.children = [];
    this.append(...items);
    this.children.push(...prior);
  }

  replaceChildren(...items: unknown[]): void {
    this.children = [];
    this.append(...items);
  }

  before(...items: unknown[]): void {
    const parent = this.parentElement;
    if (!parent) return;
    const nodes = items.filter((item): item is MockNode => item instanceof MockNode);
    for (const node of nodes) node.parentElement = parent;
    parent.children.splice(parent.children.indexOf(this), 0, ...nodes);
  }

  addEventListener(name: string, callback: (...args: unknown[]) => void): void {
    this.listeners.set(name, callback);
  }

  click(): void {
    if (this.disabled) return;
    this.action?.();
    this.listeners.get("click")?.({ type: "click" });
  }

  pressKey(key: string): void {
    if (this.tagName === "button" && (key === "Enter" || key === " ")) this.click();
  }

  setAttribute(name: string, value: string): void { this.attributes.set(name, value); }
  focus(): void { this.focused = true; }
  setSelectionRange(start: number, end: number): void { this.selectionStart = start; this.selectionEnd = end; }

  querySelector(selector: string): MockNode | null {
    if (selector.startsWith("#")) return findNode(this, node => node.id === selector.slice(1)) ?? null;
    if (selector === "input") return this.children.find(child => child.tagName === "input") ?? null;
    return this;
  }

  querySelectorAll(selector: string): MockNode[] {
    const className = selector.startsWith(".") ? selector.slice(1) : "";
    return descendants(this).filter(node => className && node.className.split(/\s+/).includes(className));
  }
}

function descendants(root: MockNode): MockNode[] {
  return root.children.flatMap(child => [child, ...descendants(child)]);
}

function findNode(root: MockNode, predicate: (node: MockNode) => boolean): MockNode | undefined {
  return [root, ...descendants(root)].find(predicate);
}

function makeReference(id = "image-1") {
  return {
    id,
    kind: "screenshot",
    uri: `references/${id}.png`,
    title: "Screenshot",
    notes: "Screenshot context",
    sha256: hash(Buffer.from(id)),
    byteLength: 12
  };
}

function makeRendererContext(reference = makeReference()) {
  const previewCalls: string[] = [];
  const opens: Array<{ id: string; origin: string; trigger: MockNode }> = [];
  let renderCount = 0;
  const project = {
    id: "project-1",
    references: [reference],
    editions: [{ id: "edition-1", name: "Story", referenceIds: [reference.id], story: { cues: [] } }]
  };
  const document = {
    createElement: (tag: string) => new MockNode(tag),
    querySelectorAll: () => [] as MockNode[]
  };
  const button = (label: string, action: () => void, options: Record<string, unknown> = {}) => {
    const result = new MockNode("button");
    result.type = "button";
    result.textContent = label;
    result.action = action;
    result.disabled = Boolean(options.disabled);
    result.className = String(options.className ?? "");
    if (options.ariaLabel) result.setAttribute("aria-label", String(options.ariaLabel));
    return result;
  };
  const textElement = (tag: string, text: string, className = "") => {
    const result = new MockNode(tag);
    result.textContent = text;
    result.className = className;
    return result;
  };
  const context: TestContext = {
    project,
    savedProject: structuredClone(project),
    version: projectVersion,
    activeProjectFilePath: "C:\\project\\demo.json",
    m1dReferenceBrowserState: null,
    projectConflict: false,
    resourceBusy: false,
    isWorkspaceBusy: () => false,
    selectedResourceContent: new Set<string>(),
    chatMentions: [],
    voiceMentionState: null,
    chatSelectedEditionId: "edition-1",
    chatSessionScopeOverride: null,
    selectedModelId: "unsupported-model",
    referencePreviews: new Map<string, Promise<unknown>>(),
    chatImageTiles: new MockNode("div"),
    chatMessageInput: { value: "", focus() {} },
    composerValueBeforeInput: "",
    resizeChatComposer: () => {},
    document,
    window: {
      demoCreator: {
        getResourcePreview: async (id: string) => {
          previewCalls.push(id);
          return {
            referenceId: id,
            projectVersion,
            mode: "image",
            mimeType: "image/png",
            dataUrl: png(rasterBytes),
            sourceSha256: reference.sha256
          };
        }
      }
    },
    getMentionDisplayLabel: (_kind: string, id: string) => id === reference.id ? "Screenshot" : id,
    resourcePreviewIdentity: (value: { id: string; uri: string }) => JSON.stringify([value.id, value.uri]),
    isCurrentResourcePreview: () => true,
    getReferenceRepresentation: (value: { notes?: string }) =>
      value.notes?.trim() ? { type: "text", content: value.notes } : { type: "resource" },
    supportsNativeDocx: () => { throw new Error("Image selection must not query model compatibility."); },
    renderChatPanel: () => { renderCount++; },
    render: () => { renderCount++; },
    updateFluentButton: (action: MockNode, update: { children?: MockNode }) => {
      if (update.children) action.textContent = update.children.textContent;
    },
    fluentTextElement: (tag: string, text: string) => textElement(tag, text),
    showImageMarkup: (value: { id: string }, trigger: MockNode, origin: string) =>
      opens.push({ id: value.id, trigger, origin }),
    showResourceMetadataPreview: () => {},
    openReference: () => {},
    showPreview: () => {},
    editReference: () => {},
    removeReference: () => {},
    fluentBadge: (label: string) => textElement("span", label),
    fluentIcon: (name: string) => textElement("svg", name),
    button,
    textElement,
    fluentCheckbox: (label: string, checked: boolean) => {
      const wrapper = textElement("label", label);
      const input = new MockNode("input");
      input.checked = checked;
      wrapper.append(input);
      return wrapper;
    },
    documentMenu: (_container: MockNode, label: string, items: NonNullable<MockNode["menuItems"]>) => {
      const menu = button(label, () => {}, { className: "reference-menu" });
      menu.menuItems = items;
      return menu;
    },
    sendChatRequest: () => { throw new Error("Viewing or selecting an image must not send chat."); },
    modelChange: () => { throw new Error("Viewing or selecting an image must not change the model."); }
  };
  return { context, project, opens, previewCalls, get renderCount() { return renderCount; } };
}

function makeResourceIntakeContext(acquire: () => Promise<unknown>, draft = "https://example.test/guide") {
  let intake = new MockNode("textarea");
  intake.value = draft;
  intake.selectionStart = 3;
  intake.selectionEnd = 8;
  const row = new MockNode("article");
  const context: TestContext = {
    project: { references: [], editions: [] },
    activeProjectFilePath: "C:\\project\\demo.yaml",
    version: projectVersion,
    view: { kind: "references" },
    resourcePolicy: {},
    resourceBusy: false,
    resourceBatch: null,
    resourceDetails: null,
    resourceNotice: "",
    resourceTargetState: "idle",
    resourceEnrichmentFailed: false,
    resourceIntakeDraft: draft,
    resourceFocusGeneration: 1,
    selectedResourceContent: new Set<string>(),
    projectConflict: false,
    structuredClone,
    document: {
      querySelector: (selector: string) => selector === "#resource-intake-input" ? intake : null,
      querySelectorAll: (selector: string) => selector === ".reference-row" ? [row] : []
    },
    window: { demoCreator: { acquireResources: async () => acquire() } },
    isWorkspaceBusy: () => false,
    render: () => {
      intake = new MockNode("textarea");
      intake.value = String(context.resourceIntakeDraft);
    },
    lockWorkspace() {},
    flushChatMetadataBeforeProjectSwitch: async () => {},
    flushProjectEdits: async () => {},
    changed() {},
    enrichResourceBatch: async () => {},
    setNotice() {}
  };
  return { context, get intake() { return intake; }, row };
}

test("resource intake restores draft focus, focuses imported files, and respects newer focus", async () => {
  const source = await readFile(path.join(process.cwd(), "src", "renderer", "index.ts"), "utf8");
  const draft = "https://example.test/guide";
  const reference = makeReference("intake-image");
  const batch = { references: [reference], failures: [], notice: "" };

  const submitted = makeResourceIntakeContext(async () => batch, draft);
  const enrichmentStarted = deferred<void>();
  const enrichment = deferred<void>();
  submitted.context.enrichResourceBatch = () => {
    enrichmentStarted.resolve(undefined);
    return enrichment.promise;
  };
  const acquireSubmitted = loadFunction(source, "acquireResources", submitted.context);
  const submittedOperation = acquireSubmitted({ text: draft }, undefined, undefined, true) as Promise<void>;
  await enrichmentStarted.promise;
  assert.equal(submitted.intake.focused, true);
  assert.deepEqual([submitted.intake.selectionStart, submitted.intake.selectionEnd], [0, 0]);
  assert.equal(submitted.context.resourceIntakeDraft, "");
  enrichment.resolve(undefined);
  await submittedOperation;

  const failed = makeResourceIntakeContext(async () => { throw new Error("Intake failed."); }, draft);
  const acquireFailed = loadFunction(source, "acquireResources", failed.context);
  await assert.rejects(async () => await acquireFailed({ text: draft }, undefined, undefined, true), /Intake failed/);
  assert.equal(failed.intake.focused, true);
  assert.deepEqual([failed.intake.selectionStart, failed.intake.selectionEnd], [3, 8]);
  assert.equal(failed.context.resourceIntakeDraft, draft);

  const imported = makeResourceIntakeContext(async () => batch);
  imported.row.dataset.referenceId = reference.id;
  const acquireFile = loadFunction(source, "acquireResources", imported.context);
  await acquireFile(undefined, "files");
  assert.equal(imported.row.focused, true);
  assert.equal(imported.intake.focused, false);

  const waiting = deferred<unknown>();
  const moved = makeResourceIntakeContext(() => waiting.promise);
  const acquireMoved = loadFunction(source, "acquireResources", moved.context);
  const operation = acquireMoved(undefined, "files") as Promise<void>;
  moved.context.resourceFocusGeneration = Number(moved.context.resourceFocusGeneration) + 1;
  waiting.resolve(batch);
  await operation;
  assert.equal(moved.row.focused, false);
  assert.equal(moved.intake.focused, false);
});

test("captured screenshot is saved and selected without enrichment or Send", async () => {
  const source = await readFile(path.join(process.cwd(), "src", "renderer", "index.ts"), "utf8");
  const reference = makeReference("captured");
  const intake = new MockNode("textarea");
  const calls: unknown[] = [];
  const project = { references: [] as Array<typeof reference> };
  const selected = new Set<string>();
  const context: TestContext = {
    project,
    activeProjectFilePath: "C:\\project\\demo.json",
    version: projectVersion,
    view: { kind: "references" },
    resourceFocusGeneration: 0,
    resourcePolicy: {},
    projectConflict: false,
    resourceBusy: false,
    resourceBatch: null,
    resourceNotice: "",
    resourceTargetState: "idle",
    resourceDetails: null,
    selectedResourceContent: selected,
    structuredClone,
    isWorkspaceBusy: () => false,
    render: () => {},
    lockWorkspace: () => {},
    changed: () => {},
    flushProjectEdits: async () => {},
    flushChatMetadataBeforeProjectSwitch: async () => {},
    enrichResourceBatch: () => { throw new Error("Capture must not send image content."); },
    document: {
      querySelector: () => intake,
      querySelectorAll: () => []
    },
    setNotice: () => {},
    window: {
      demoCreator: {
        acquireResources: async (...args: unknown[]) => {
          calls.push(args);
          return { references: [reference], failures: [], notice: "" };
        }
      }
    }
  };
  await loadFunction(source, "acquireResources", context)({ browserId: "browser-1" }, "browser");
  assert.deepEqual(calls, [[projectVersion, { browserId: "browser-1" }, "browser"]]);
  assert.deepEqual(project.references, [reference]);
  assert.deepEqual([...selected], [reference.id]);
  assert.equal(context.resourceBatch, null);
});

test("failed link thumbnails leave the cache and expose named retry and row actions", async () => {
  const source = await readFile(path.join(process.cwd(), "src", "renderer", "index.ts"), "utf8");
  const uri = "https://example.test/guide";
  const reference = {
    id: "link-1", kind: "webPage", uri, title: "Guide",
    preview: {
      schemaVersion: 1, sourceUrl: uri, kind: "page", status: "ready", treatment: "text-only",
      thumbnail: { uri: "references/thumb.png", mimeType: "image/png", sha256: hash(Buffer.from("thumb")), byteLength: 5 }
    }
  } as unknown as ReturnType<typeof makeReference>;
  const ui = makeRendererContext(reference);
  const previewApi = (ui.context.window as { demoCreator: { getResourcePreview: (...args: unknown[]) => Promise<unknown> } }).demoCreator;
  previewApi.getResourcePreview = async (...args: unknown[]) => ({
    referenceId: String(args[0]),
    projectVersion, mode: "icon", notice: "Thumbnail read failed."
  });
  const row = loadFunction(source, "referenceRow", ui.context)(reference) as MockNode;
  await waitFor(() => Boolean(findNode(row, node => node.textContent === "Retry preview" && !node.hidden)),
    "A failed thumbnail did not show its retry action.");

  assert.equal(row.attributes.get("aria-labelledby"), "reference-title-link-1");
  const open = findNode(row, node => node.textContent === "Open link");
  assert.equal(open?.attributes.get("aria-label"), "Open Guide");
  const selection = findNode(row, node => node.textContent === "Add to Chat");
  assert.equal(selection?.attributes.get("aria-label"), "Add Guide to Chat");
  assert.equal((ui.context.referencePreviews as Map<string, Promise<unknown>>).size, 0);
  const retry = findNode(row, node => node.textContent === "Retry preview");
  retry?.click();
  assert.equal(ui.renderCount, 1);
});

test("a failed browser capture refreshes the toolbar for retry and close", async () => {
  const source = await readFile(path.join(process.cwd(), "src", "renderer", "index.ts"), "utf8");
  let panel!: MockNode;
  let attempts = 0;
  let closes = 0;
  const context: TestContext = {
    __browserCanvasSource: await readFile(
      path.join(process.cwd(), "src", "renderer", "browser-canvas.ts"),
      "utf8",
    ),
    project: { references: [makeReference("page")] },
    activeProjectFilePath: "C:\\project\\demo.yaml",
    version: projectVersion,
    resourcePolicy: {},
    projectConflict: false,
    resourceBusy: false,
    resourceBatch: null,
    resourceNotice: "",
    resourceTargetState: "idle",
    resourceDetails: null,
    selectedResourceContent: new Set<string>(),
    m1dReferenceBrowserState: {
      kind: "ready", browserId: "browser-1", visible: true, overlayHidden: false,
      address: "https://example.test/page",
      controlState: "app", ownerGeneration: 1, navigationGeneration: 1, pageRevision: 1, controlEpoch: 1,
      navigationStatus: "loaded",
      collectorCapabilities: { viewportRevision: "supported", textVisibility: "supported" }
    },
    m1dBrowserNotice: "",
    m1dAddressValue: "",
    m1dPageRepresentation: "text-and-viewport",
    m1dPageEvidence: null,
    m1dPageReview: null,
    m1dFrozenPageRequest: null,
    m1dReferenceId: "page",
    m1dBrowserOpening: null,
    m1dPageReviewDirty: false,
    m1dPageAcquisitionPending: false,
    m1dPageAcquisitionRequest: null,
    m1dCancelledPageRequestId: null,
    chatMessageInput: { value: "Review this page." },
    selectedModelId: "model",
    selectedReasoningEffort: "",
    m1dBrowserAgentState: { browserId: null, sharing: false, error: null },
    m1dBrowserOperationPending: false,
    browserViewportPresets,
    m1dBrowserCleanup: { size: 0 },
    m1dBrowserCleanupRestoreError: false,
    m1dBrowserCleanupRestoring: false,
    packScreen: false,
    structuredClone,
    Error,
    document: {
      createElement: (tag: string) => new MockNode(tag),
      getElementById: (id: string) => findNode(panel, node => node.id === id) ?? null
    },
    HTMLElement: MockNode,
    HTMLButtonElement: MockNode,
    fluentIcon: () => new MockNode("span"),
    textElement: (tag: string, text: string) => {
      const node = new MockNode(tag);
      node.textContent = text;
      return node;
    },
    inputField: () => new MockNode("input"),
    button: (label: string, action: () => void, options?: { disabled?: boolean; ariaLabel?: string }) => {
      const node = new MockNode("button");
      node.textContent = label;
      node.disabled = options?.disabled ?? false;
      if (options?.ariaLabel) node.setAttribute("aria-label", options.ariaLabel);
      node.action = action;
      return node;
    },
    isWorkspaceBusy: () => context.resourceBusy,
    updateM1dReferenceBrowserPanel: () => {},
    lockWorkspace: () => {},
    changed: () => {},
    flushProjectEdits: async () => {},
    flushChatMetadataBeforeProjectSwitch: async () => {},
    setNotice: () => {},
    closeM1dReferenceBrowser: () => { closes++; },
    getChatSelection: () => ({ error: null, editionIds: ["edition-1"], referenceContexts: [] }),
    getReferenceRepresentation: () => ({ type: "text", content: "Saved reference." }),
    renderChatPanel: () => {},
    window: { demoCreator: { referenceBrowser: {
      prepareReviewedPageRequest: async () => {
        attempts++;
        throw new Error("Capture failed");
      }
    } } }
  };
  loadFunction(source, "browserIconButton", context);
  const createPanel = loadFunction(source, "createM1dReferenceBrowserPanel", context);
  context.render = () => { panel = createPanel() as MockNode; };
  context.readM1dPage = loadFunction(source, "readM1dPage", context);
  context.runM1dBrowserOperation = loadFunction(source, "runM1dBrowserOperation", context);
  (context.render as () => void)();
  const control = (label: string) => {
    const node = findNode(panel, item => item.tagName === "button" &&
      (item.textContent === label || item.attributes.get("aria-label") === label));
    assert.ok(node, `Missing ${label}`);
    return node;
  };

  for (const label of ["Read visible page", "Review", "Update redactions", "Cancel page request", "Send with reviewed page"]) {
    assert.equal(findNode(panel, item => item.tagName === "button" && item.textContent === label), undefined);
  }
  assert.deepEqual(descendants(panel).filter(item => item.tagName === "details" && item.id).map(item => item.id),
    ["m1d-browser-viewport"]);
  control("More browser actions").click();
  assert.equal(panel.querySelector("#m1d-browser-overflow-menu")?.hidden, false);
  control("Visible text and viewport").click();
  await waitFor(() => attempts === 1 && context.m1dBrowserOperationPending === false, "Capture did not fail.");
  assert.equal(context.m1dBrowserNotice, "Capture failed");
  assert.equal(control("Visible text and viewport").disabled, false);
  assert.equal(control("Close browser").disabled, false);
  control("More browser actions").click();
  assert.equal(panel.querySelector("#m1d-browser-overflow-menu")?.hidden, false);
  control("Visible text and viewport").click();
  await waitFor(() => attempts === 2 && context.m1dBrowserOperationPending === false, "Retry did not finish.");
  assert.equal(control("Close browser").disabled, false);
  control("More browser actions").click();
  control("Close browser").click();
  assert.equal(closes, 1);
});

test("the browser viewport menu closes, selects, and restores the native browser", async () => {
  const [canvasSource, cssSource] = await Promise.all([
    readFile(path.join(process.cwd(), "src", "renderer", "browser-canvas.ts"), "utf8"),
    readFile(path.join(process.cwd(), "src", "renderer", "styles.css"), "utf8"),
  ]);
  const file = ts.createSourceFile("browser-canvas.ts", canvasSource, ts.ScriptTarget.Latest, true);
  const declaration = file.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "createViewportMenu"
  );
  assert.ok(declaration);
  assert.match(cssSource,
    /\.reference-browser-status-bar\s*\{[^}]*overflow:\s*visible;[^}]*overflow-x:\s*clip;/su);

  class Element {
    children: Element[] = [];
    className = "";
    id = "";
    private openValue = false;
    isConnected = true;
    focused = false;
    disabled = false;
    textContent = "";
    action?: () => void;
    attributes = new Map<string, string>();
    listeners = new Map<string, Array<(event: {
      key?: string;
      target?: Element;
      preventDefault(): void;
    }) => void>>();
    get open() { return this.openValue; }
    set open(value: boolean) {
      if (this.openValue === value) return;
      this.openValue = value;
      this.dispatch("toggle");
    }
    append(...children: Element[]) { this.children.push(...children); }
    setAttribute(name: string, value: string) { this.attributes.set(name, value); }
    addEventListener(name: string, listener: (event: {
      key?: string;
      target?: Element;
      preventDefault(): void;
    }) => void) {
      const listeners = this.listeners.get(name) ?? [];
      listeners.push(listener);
      this.listeners.set(name, listeners);
    }
    dispatch(name: string, key?: string): void {
      for (const listener of this.listeners.get(name) ?? []) {
        listener(key === undefined
          ? { target: this, preventDefault() {} }
          : { key, target: this, preventDefault() {} });
      }
    }
    focus() { this.focused = true; }
    contains(node: Element) { return node === this || this.children.includes(node); }
  }
  const selected: string[] = [];
  const overlays: boolean[] = [];
  const documentListeners = new Map<string, Set<(event: {
    target: Element;
    preventDefault(): void;
  }) => void>>();
  const context = {
    Node: Element,
    document: {
      createElement: () => new Element(),
      addEventListener: (name: string, listener: (event: {
        target: Element;
        preventDefault(): void;
      }) => void) => {
        const listeners = documentListeners.get(name) ?? new Set();
        listeners.add(listener);
        documentListeners.set(name, listeners);
      },
      removeEventListener: (name: string, listener: (event: {
        target: Element;
        preventDefault(): void;
      }) => void) => {
        documentListeners.get(name)?.delete(listener);
      },
    },
    exports: {},
  };
  const code = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  const create = runInNewContext(`${code}; createViewportMenu`, context) as
    (props: Record<string, unknown>) => Element;
  const menu = create({
    state: { kind: "ready" },
    agentState: { viewport: { id: "desktop-1440" } },
    viewportPresets: [
      { id: "desktop-1440", label: "Desktop 1440 × 900" },
      { id: "desktop-1280", label: "Desktop 1280 × 800" },
    ],
    dependencies: {
      textElement: (_tag: string, text: string, className: string) =>
        Object.assign(new Element(), { textContent: text, className }),
      fluentIcon: () => new Element(),
      button: (label: string, action: () => void, options: { disabled?: boolean }) =>
        Object.assign(new Element(), { textContent: label, action, disabled: options.disabled }),
    },
    onSelectViewport: async (id: string) => { selected.push(id); },
    onViewportMenuOpenChange: async (_token: object, open: boolean) => {
      overlays.push(open);
      return true;
    },
  });
  const trigger = menu.children[0]!;
  trigger.dispatch("click");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(menu.open, true);
  assert.deepEqual(overlays, [true]);

  menu.dispatch("keydown", "Escape");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(menu.open, false);
  assert.equal(trigger.focused, true);
  assert.deepEqual(overlays, [true, false]);

  trigger.dispatch("click");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(menu.open, true);
  menu.children[1]!.children[1]!.action!();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(menu.open, false);
  assert.deepEqual(selected, ["desktop-1280"]);
  assert.deepEqual(overlays, [true, false, true, false]);

  trigger.dispatch("click");
  await new Promise((resolve) => setTimeout(resolve, 0));
  for (const listener of documentListeners.get("click") ?? []) {
    listener({ target: new Element(), preventDefault() {} });
  }
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(menu.open, false, "An outside click must close and release the menu.");
  assert.deepEqual(overlays, [true, false, true, false, true, false]);

  const pendingHide = deferred<void>();
  const cancelMenu = create({
    state: { kind: "ready" },
    agentState: { viewport: null },
    viewportPresets: [{ id: "desktop", label: "Desktop" }],
    dependencies: {
      textElement: (_tag: string, text: string) => Object.assign(new Element(), { textContent: text }),
      fluentIcon: () => new Element(),
      button: (label: string, action: () => void) =>
        Object.assign(new Element(), { textContent: label, action }),
    },
    onSelectViewport: async () => {},
    onViewportMenuOpenChange: async (_token: object, open: boolean) => {
      if (open) await pendingHide.promise;
      return true;
    },
  });
  cancelMenu.children[0]!.dispatch("click");
  assert.equal(cancelMenu.open, false, "The menu must wait for native hide acknowledgment.");
  cancelMenu.children[0]!.dispatch("click");
  assert.equal(cancelMenu.open, false, "A second click must cancel the pending open.");
  pendingHide.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(cancelMenu.open, false, "A cancelled opening must stay closed after acknowledgment.");

  const pendingEscape = deferred<void>();
  const escapeMenu = create({
    state: { kind: "ready" },
    agentState: { viewport: null },
    viewportPresets: [{ id: "desktop", label: "Desktop" }],
    dependencies: {
      textElement: (_tag: string, text: string) => Object.assign(new Element(), { textContent: text }),
      fluentIcon: () => new Element(),
      button: (label: string, action: () => void) =>
        Object.assign(new Element(), { textContent: label, action }),
    },
    onSelectViewport: async () => {},
    onViewportMenuOpenChange: async (_token: object, open: boolean) => {
      if (open) await pendingEscape.promise;
      return true;
    },
  });
  escapeMenu.children[0]!.dispatch("click");
  escapeMenu.dispatch("keydown", "Escape");
  pendingEscape.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(escapeMenu.open, false, "Escape must cancel an opening before it is visible.");

  const firstOpen = deferred<void>();
  const reopenOverlayCalls: boolean[] = [];
  const reopenMenu = create({
    state: { kind: "ready" },
    agentState: { viewport: null },
    viewportPresets: [{ id: "desktop", label: "Desktop" }],
    dependencies: {
      textElement: (_tag: string, text: string) => Object.assign(new Element(), { textContent: text }),
      fluentIcon: () => new Element(),
      button: (label: string, action: () => void) =>
        Object.assign(new Element(), { textContent: label, action }),
    },
    onSelectViewport: async () => {},
    onViewportMenuOpenChange: async (_token: object, open: boolean) => {
      reopenOverlayCalls.push(open);
      if (open && reopenOverlayCalls.filter(Boolean).length === 1) await firstOpen.promise;
      return true;
    },
  });
  const reopenTrigger = reopenMenu.children[0]!;
  reopenTrigger.dispatch("click");
  reopenTrigger.dispatch("click");
  reopenTrigger.dispatch("click");
  await new Promise((resolve) => setTimeout(resolve, 0));
  firstOpen.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(reopenMenu.open, true, "A stale open completion must not close the newest attempt.");
  assert.equal(reopenOverlayCalls.at(-1), true, "The newest overlay must remain held.");
  reopenMenu.dispatch("keydown", "Escape");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(reopenMenu.open, false);
  assert.equal(reopenOverlayCalls.at(-1), false);

  const activeTokens = new Set<object>();
  let oldToken: object | null = null;
  let newToken: object | null = null;
  const oldHide = deferred<void>();
  const oldMenu = create({
    state: { kind: "ready" },
    agentState: { viewport: null },
    viewportPresets: [{ id: "desktop", label: "Desktop" }],
    dependencies: {
      textElement: (_tag: string, text: string) => Object.assign(new Element(), { textContent: text }),
      fluentIcon: () => new Element(),
      button: (label: string, action: () => void) =>
        Object.assign(new Element(), { textContent: label, action }),
    },
    onSelectViewport: async () => {},
    onViewportMenuOpenChange: async (token: object, open: boolean) => {
      oldToken ??= token;
      if (open) {
        await oldHide.promise;
        activeTokens.add(token);
      } else activeTokens.delete(token);
      return true;
    },
  });
  oldMenu.children[0]!.dispatch("click");
  oldMenu.isConnected = false;
  const replacementMenu = create({
    state: { kind: "ready" },
    agentState: { viewport: null },
    viewportPresets: [{ id: "desktop", label: "Desktop" }],
    dependencies: {
      textElement: (_tag: string, text: string) => Object.assign(new Element(), { textContent: text }),
      fluentIcon: () => new Element(),
      button: (label: string, action: () => void) =>
        Object.assign(new Element(), { textContent: label, action }),
    },
    onSelectViewport: async () => {},
    onViewportMenuOpenChange: async (token: object, open: boolean) => {
      newToken ??= token;
      if (open) activeTokens.add(token);
      else activeTokens.delete(token);
      return true;
    },
  });
  replacementMenu.children[0]!.dispatch("click");
  await new Promise((resolve) => setTimeout(resolve, 0));
  oldHide.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(oldMenu.open, false, "A detached opening must not reopen after acknowledgment.");
  assert.notEqual(oldToken, newToken);
  assert.equal(activeTokens.has(newToken!), true,
    "A detached old menu must not release the replacement menu's overlay.");
});

test("the image editor waits for browser hide and restores it on close or hide failure", async () => {
  const source = await readFile(path.join(process.cwd(), "src", "renderer", "index.ts"), "utf8");
  for (const fail of [false, true]) {
    const gate = deferred<void>();
    const calls: string[] = [];
    let closeEditor = () => {};
    const reference = makeReference("captured");
    const manager = new ReferenceBrowserDialogs({
      waitForOpening: async () => {},
      hide: async () => { calls.push("hide"); await gate.promise; if (fail) throw new Error("hide failed"); return "browser"; },
      release: async () => { calls.push("release"); },
      onError: () => { calls.push("error"); }
    });
    const context: TestContext = {
      project: { id: "project", references: [reference] },
      activeProjectFilePath: "C:\\project\\demo.yaml",
      version: projectVersion,
      imageMarkupOpen: false,
      imageMarkupViewerInstance: 0,
      projectConflict: false,
      isWorkspaceBusy: () => false,
      updateHeader: () => {},
      renderChatPanel: () => {},
      render: () => {},
      flushProjectEdits: async () => {},
      m1dDialogs: manager,
      document: { body: { append: () => { calls.push("append"); } }, querySelectorAll: () => [] },
      imageMarkupEditor: (props: { close: () => void }) => {
        calls.push("editor");
        closeEditor = props.close;
        return { remove: () => { calls.push("remove"); } };
      },
      window: { demoCreator: { getImageAnnotations: async () => snapshot({ referenceId: reference.id }) } },
      setNotice: () => {}
    };
    const trigger = { isConnected: true, focus: () => {} };
    await loadFunction(source, "showImageMarkup", context)(reference, trigger, "library");
    await waitFor(() => calls.includes("hide"), "Browser hide did not start.");
    assert.deepEqual(calls, ["hide"], "The editor must not mount before browser hide completes.");
    gate.resolve();
    if (fail) {
      await waitFor(() => calls.includes("error"), "Hide failure was not reported.");
      assert.equal(context.imageMarkupOpen, false);
      assert.deepEqual(calls, ["hide", "error"]);
    } else {
      await waitFor(() => calls.includes("append"), "Editor did not open.");
      assert.deepEqual(calls, ["hide", "editor", "append"]);
      closeEditor();
      await waitFor(() => calls.includes("release"), "Browser was not restored.");
      assert.equal(context.imageMarkupOpen, false);
      assert.deepEqual(calls, ["hide", "editor", "append", "remove", "release"]);
    }
  }
});

test("library and composer image buttons open the same viewer without Send or model changes", async () => {
  const source = await readFile(path.join(process.cwd(), "src", "renderer", "index.ts"), "utf8");
  const ui = makeRendererContext();
  const row = loadFunction(source, "referenceRow", ui.context)(ui.project.references[0]) as MockNode;
  const thumbnail = findNode(row, node => node.className.includes("reference-thumbnail-button"));
  assert.ok(thumbnail);
  assert.equal(thumbnail.tagName, "button");
  assert.equal(thumbnail.type, "button");
  assert.equal(thumbnail.attributes.get("aria-label"), "Open Screenshot image");
  thumbnail.click();
  thumbnail.pressKey("Enter");
  assert.deepEqual(ui.opens.map(open => open.origin), ["library", "library"]);

  const renderTiles = loadFunction(source, "renderSelectedImageTiles", ui.context);
  ui.context.chatMentions = [{
    kind: "reference", referenceId: "image-1", label: "Screenshot", start: 5, end: 16
  }];
  renderTiles();
  const tiles = ui.context.chatImageTiles as MockNode;
  const openButton = findNode(tiles, node => node.className === "chat-image-open");
  assert.ok(openButton);
  assert.equal(openButton.tagName, "button");
  assert.equal(openButton.type, "button");
  openButton.pressKey(" ");
  await waitFor(() => ui.previewCalls.length >= 1, "The local image preview was not requested.");
  assert.equal(tiles.children[0]?.children[1]?.children[1]?.textContent, "Saved notes only");
  assert.deepEqual(ui.opens.map(open => open.origin), ["library", "library", "composer"]);

  const getRepresentation = loadFunction(source, "getReferenceRepresentation", ui.context);
  const getSelection = loadFunction(source, "getChatSelection", ui.context);
  (ui.context.selectedResourceContent as Set<string>).add("image-1");
  const selection = getSelection() as { editionIds: string[]; referenceContexts: Array<{ referenceId: string; representation: { type: string } }> };
  assert.deepEqual(Array.from(selection.editionIds), ["edition-1"]);
  assert.deepEqual(JSON.parse(JSON.stringify(selection.referenceContexts)), [
    { referenceId: "image-1", representation: { type: "resource" } }
  ]);
  assert.equal((getRepresentation(ui.project.references[0]) as { type: string }).type, "text");
  assert.equal(ui.renderCount, 0);
});

test("image row has only thumbnail, Chat selection, and guarded reference actions", async () => {
  const source = await readFile(path.join(process.cwd(), "src", "renderer", "index.ts"), "utf8");
  const ui = makeRendererContext();
  const rowFn = loadFunction(source, "referenceRow", ui.context);
  const row = rowFn(ui.project.references[0]) as MockNode;
  const labels = descendants(row).map(node => node.textContent).filter(Boolean);
  assert.equal(labels.some(label => /^(Preview|Mark up|Include content in chat Send)$/.test(label)), false);
  const actions = descendants(row).filter(node => node.tagName === "button");
  const previewRequests = ui.previewCalls.length;
  const chatAction = actions.find(node => node.textContent === "Add to Chat");
  assert.ok(chatAction);
  assert.equal(chatAction.attributes.get("aria-pressed"), "false");
  (ui.context.document as { querySelectorAll: () => MockNode[] }).querySelectorAll = () => [chatAction];
  chatAction.focus();
  chatAction.click();
  assert.equal((ui.context.selectedResourceContent as Set<string>).has("image-1"), true);
  assert.equal(chatAction.textContent, "Remove from Chat");
  assert.equal(chatAction.attributes.get("aria-pressed"), "true");
  assert.equal(chatAction.focused, true, "Selection updates must keep focus on the same button.");
  assert.equal(chatAction.isConnected, true, "Selection updates must keep the focused button in place.");
  assert.equal(ui.renderCount, 1);
  assert.equal(ui.previewCalls.length, previewRequests, "Add to Chat must not start another preview or model request.");

  const menu = actions.find(node => node.className.includes("reference-menu"));
  assert.ok(menu);
  assert.deepEqual(JSON.parse(JSON.stringify(menu.menuItems?.map(item => item.label))), [
    "Edit reference details", "Remove reference"
  ]);
  assert.equal(menu.menuItems?.[1]?.disabled, true, "A linked image must keep the existing removal guard.");
  assert.equal(ui.opens.length, 0, "Adding image content must not open the viewer.");
});

test("reference types share Chat selection and guarded edit and remove actions", async () => {
  const source = await readFile(path.join(process.cwd(), "src", "renderer", "index.ts"), "utf8");
  for (const kind of ["screenshot", "document", "walkthroughVideo", "webPage", "figma"]) {
    const reference = { ...makeReference(kind), kind };
    const ui = makeRendererContext(reference);
    const edits: string[] = [];
    const removals: string[] = [];
    ui.context.editReference = (id: string) => edits.push(id);
    ui.context.removeReference = (id: string) => removals.push(id);
    ui.context.m1dReferenceBrowserState = null;
    const rowFn = loadFunction(source, "referenceRow", ui.context);
    const row = rowFn(reference) as MockNode;
    const action = findNode(row, node => node.dataset.resourceChatSelection === kind);
    assert.ok(action, `${kind} must have a Chat selection action`);
    (ui.context.document as { querySelectorAll: () => MockNode[] }).querySelectorAll = () => [action];
    action.click();
    assert.equal(action.textContent, "Remove from Chat");
    assert.equal((ui.context.selectedResourceContent as Set<string>).has(kind), true);
    action.click();
    assert.equal(action.textContent, "Add to Chat");
    assert.equal((ui.context.selectedResourceContent as Set<string>).has(kind), false);
    const menu = findNode(row, node => node.className.includes("reference-menu"));
    assert.ok(menu);
    const removeIndex = kind === "webPage" || kind === "figma" ? 2 : 1;
    assert.deepEqual(Array.from(menu.menuItems ?? [], item => item.label), kind === "webPage" || kind === "figma"
      ? ["Edit reference details", "Refresh link metadata", "Remove reference"]
      : ["Edit reference details", "Remove reference"]);
    assert.equal(menu.menuItems?.[removeIndex]?.disabled, true, `${kind} linked removal must be blocked`);
    menu.menuItems?.[0]?.onClick();
    assert.deepEqual(edits, [kind]);
    ui.project.editions[0]!.referenceIds = [];
    const unlinked = rowFn(reference) as MockNode;
    const unlinkedMenu = findNode(unlinked, node => node.className.includes("reference-menu"));
    assert.equal(unlinkedMenu?.menuItems?.[removeIndex]?.disabled, false);
    unlinkedMenu?.menuItems?.[removeIndex]?.onClick();
    assert.deepEqual(removals, [kind]);
  }
});

test("Remove from Chat removes only matching image tokens and keeps other selected context", async () => {
  const source = await readFile(path.join(process.cwd(), "src", "renderer", "index.ts"), "utf8");
  const ui = makeRendererContext();
  const message = "Keep this @Screenshot and @Other later";
  const imageStart = message.indexOf("@Screenshot");
  const otherStart = message.indexOf("@Other");
  ui.context.chatMessageInput = { value: message, focus() {} };
  ui.context.composerValueBeforeInput = message;
  ui.context.chatMentions = [
    { kind: "reference", referenceId: "image-1", label: "Screenshot", start: imageStart, end: imageStart + 11 },
    { kind: "reference", referenceId: "other-image", label: "Other", start: otherStart, end: otherStart + 6 }
  ];
  ui.context.markComposerDraftChange = () => {};
  (ui.context.selectedResourceContent as Set<string>).add("image-1");
  (ui.context.selectedResourceContent as Set<string>).add("other-image");
  const row = loadFunction(source, "referenceRow", ui.context)(ui.project.references[0]) as MockNode;
  const chatAction = descendants(row).find(node => node.dataset.resourceChatSelection === "image-1");
  assert.ok(chatAction);
  (ui.context.document as { querySelectorAll: () => MockNode[] }).querySelectorAll = () => [chatAction];
  const remove = loadFunction(source, "removeReferenceFromChat", ui.context);
  remove("image-1");
  assert.equal((ui.context.chatMessageInput as { value: string }).value, "Keep this and @Other later");
  assert.deepEqual(
    (ui.context.chatMentions as Array<{ referenceId: string }>).map(mention => mention.referenceId),
    ["other-image"]
  );
  assert.equal((ui.context.selectedResourceContent as Set<string>).has("image-1"), false);
  assert.equal((ui.context.selectedResourceContent as Set<string>).has("other-image"), true);
  assert.equal(chatAction.textContent, "Add to Chat");
  assert.equal(chatAction.attributes.get("aria-pressed"), "false");
});
