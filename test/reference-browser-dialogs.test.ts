import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import * as ts from "typescript";
import { ReferenceBrowserDialogs, type GuardedDialog } from "../src/renderer/reference-browser-dialogs.js";

function dialog() {
  let closed = () => {};
  const calls: string[] = [];
  const value: GuardedDialog = {
    showModal: () => { calls.push("show"); },
    close: () => { calls.push("close"); closed(); },
    remove: () => { calls.push("remove"); },
    addEventListener: (_type, listener) => { closed = listener; }
  };
  return { value, calls };
}

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

test("nested dialogs wait for acknowledged hide and release only after both close", async () => {
  let finishHide!: () => void;
  const hideGate = new Promise<void>((resolve) => { finishHide = resolve; });
  const calls: string[] = [];
  const manager = new ReferenceBrowserDialogs({
    waitForOpening: async () => {},
    hide: async () => { calls.push("hide"); await hideGate; return "browser"; },
    release: async (id) => { calls.push(`release:${id}`); },
    onError: (error) => { throw error; }
  });
  const one = dialog();
  const two = dialog();
  manager.guard(one.value);
  manager.guard(two.value);
  one.value.showModal();
  two.value.showModal();
  await tick();
  assert.deepEqual(one.calls, []);
  assert.deepEqual(two.calls, []);
  finishHide();
  await tick();
  assert.deepEqual(one.calls, ["show"]);
  assert.deepEqual(two.calls, ["show"]);
  one.value.close();
  await tick();
  assert.deepEqual(calls, ["hide"]);
  two.value.close();
  await tick();
  assert.deepEqual(calls, ["hide", "release:browser"]);
});

test("renderer overlays hide once and release after the last popup closes", async () => {
  const calls: string[] = [];
  const manager = new ReferenceBrowserDialogs({
    waitForOpening: async () => {},
    hide: async () => { calls.push("hide"); return "browser"; },
    release: async (id) => { calls.push(`release:${id}`); },
    onError: (error) => { throw error; }
  });
  const mode = {};
  const model = {};
  await manager.openOverlay(mode);
  await manager.openOverlay(model);
  manager.closeOverlay(mode);
  await tick();
  assert.deepEqual(calls, ["hide"]);
  manager.closeOverlay(model);
  await tick();
  assert.deepEqual(calls, ["hide", "release:browser"]);
});

test("duplicate popup opens wait for one successful hide", async () => {
  let finishHide!: () => void;
  const hideGate = new Promise<void>((resolve) => { finishHide = resolve; });
  const calls: string[] = [];
  const manager = new ReferenceBrowserDialogs({
    waitForOpening: async () => {},
    hide: async () => { calls.push("hide"); await hideGate; return "browser"; },
    release: async () => { calls.push("release"); },
    onError: () => { calls.push("error"); }
  });
  const token = {};
  let firstDone = false;
  let secondDone = false;
  const first = manager.openOverlay(token).then(() => { firstDone = true; });
  const second = manager.openOverlay(token).then(() => { secondDone = true; });
  await tick();
  assert.equal(firstDone, false);
  assert.equal(secondDone, false);
  assert.deepEqual(calls, ["hide"]);
  finishHide();
  await Promise.all([first, second]);
  assert.equal(firstDone, true);
  assert.equal(secondDone, true);
  assert.deepEqual(calls, ["hide"]);
});

test("duplicate popup opens fail together when the hide fails", async () => {
  let failHide!: (error: Error) => void;
  const hideGate = new Promise<void>((_resolve, reject) => { failHide = reject; });
  const errors: unknown[] = [];
  const manager = new ReferenceBrowserDialogs({
    waitForOpening: async () => {},
    hide: async () => { await hideGate; return "browser"; },
    release: async () => {},
    onError: (error) => { errors.push(error); }
  });
  const token = {};
  const first = manager.openOverlay(token);
  const second = manager.openOverlay(token);
  await tick();
  const error = new Error("hide failed");
  failHide(error);
  await assert.rejects(first, error);
  await assert.rejects(second, error);
  await tick();
  assert.deepEqual(errors, [error]);
  assert.equal(manager.busy, false);
});

test("closing a popup while hide is pending restores the browser before opening settles", async () => {
  let finishHide!: () => void;
  const hideGate = new Promise<void>((resolve) => { finishHide = resolve; });
  const calls: string[] = [];
  const manager = new ReferenceBrowserDialogs({
    waitForOpening: async () => {},
    hide: async () => { calls.push("hide"); await hideGate; return "browser"; },
    release: async () => { calls.push("release"); },
    onError: () => { calls.push("error"); }
  });
  const token = {};
  const first = manager.openOverlay(token);
  const second = manager.openOverlay(token);
  await tick();
  manager.closeOverlay(token);
  let settled = false;
  void Promise.all([first, second]).then(() => { settled = true; });
  await tick();
  assert.equal(settled, false);
  finishHide();
  await Promise.all([first, second]);
  await tick();
  assert.equal(settled, true);
  assert.deepEqual(calls, ["hide", "release"]);
  assert.equal(manager.busy, false);
});

test("reopening a popup while hide is pending keeps the browser hidden", async () => {
  let finishHide!: () => void;
  const hideGate = new Promise<void>((resolve) => { finishHide = resolve; });
  const calls: string[] = [];
  const manager = new ReferenceBrowserDialogs({
    waitForOpening: async () => {},
    hide: async () => { calls.push("hide"); await hideGate; return "browser"; },
    release: async () => { calls.push("release"); },
    onError: () => { calls.push("error"); }
  });
  const token = {};
  const first = manager.openOverlay(token);
  await tick();
  manager.closeOverlay(token);
  const reopened = manager.openOverlay(token);
  finishHide();
  await Promise.all([first, reopened]);
  await tick();
  assert.deepEqual(calls, ["hide"]);
  assert.equal(manager.busy, true);
  manager.closeOverlay(token);
  await tick();
  assert.deepEqual(calls, ["hide", "release"]);
  assert.equal(manager.busy, false);
});

test("Fluent menus and dropdowns use the browser overlay handoff", async () => {
  const fluent = await readFile("src/renderer/fluent.ts", "utf8");
  const composer = await readFile("src/renderer/composer-settings.ts", "utf8");
  const index = await readFile("src/renderer/index.ts", "utf8");
  assert.match(fluent, /setFluentOverlayVisibilityHandler/);
  assert.match(fluent, /onOpenChange:\s*overlay\.onOpenChange/);
  assert.match(composer, /onMenuOpenChange\?\.\(token\.current, true\)/);
  assert.match(composer, /onMenuOpenChange\?\.\(token\.current, false\)/);
  assert.match(index, /m1dDialogs\.openOverlay\(token\)/);
  assert.match(index, /m1dDialogs\.closeOverlay\(token\)/);
});

test("removed pending dialogs never open and failed hide never exposes a modal", async () => {
  let finishHide!: () => void;
  const gate = new Promise<void>((resolve) => { finishHide = resolve; });
  const calls: string[] = [];
  let failed = false;
  const manager = new ReferenceBrowserDialogs({
    waitForOpening: async () => {},
    hide: async () => { await gate; if (failed) throw new Error("hide failed"); return "browser"; },
    release: async () => { calls.push("release"); },
    onError: () => { calls.push("error"); }
  });
  const one = dialog();
  manager.guard(one.value);
  one.value.showModal();
  await tick();
  one.value.remove();
  finishHide();
  await tick();
  assert.deepEqual(one.calls, ["remove"]);
  assert.deepEqual(calls, ["release"]);
  const two = dialog();
  manager.guard(two.value);
  failed = true;
  two.value.showModal();
  await tick();
  assert.deepEqual(two.calls, []);
  assert.deepEqual(calls, ["release", "error"]);
  assert.equal(manager.busy, false);
});

test("dialog waits for an in-flight browser open before hiding", async () => {
  let finishOpening!: () => void;
  const opening = new Promise<void>((resolve) => { finishOpening = resolve; });
  const calls: string[] = [];
  const manager = new ReferenceBrowserDialogs({
    waitForOpening: () => opening,
    hide: async () => { calls.push("hide"); return "browser"; },
    release: async () => { calls.push("release"); },
    onError: (error) => { throw error; }
  });
  const one = dialog();
  manager.guard(one.value);
  one.value.showModal();
  await tick();
  assert.deepEqual(one.calls, []);
  assert.deepEqual(calls, []);
  finishOpening();
  await tick();
  assert.deepEqual(calls, ["hide"]);
  assert.deepEqual(one.calls, ["show"]);
  one.value.close();
  await tick();
  assert.deepEqual(calls, ["hide", "release"]);
});

test("all application dialog constructors use the browser handoff", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  assert.match(source, /hideForOverlay\(/);
  assert.match(source, /releaseOverlay\(/);
  assert.match(source, /settingsDialog, newProjectDialog, projectDeleteDialog, defaultEditionDeleteDialog,\s*migrationCompleteDialog, previewDialog, browserSafetyDialog/);
  assert.equal((source.match(/m1dDialogs\.guard\(/g) ?? []).length, 7);
  assert.match(source, /referenceBrowser\.canShowOverlay\(/);
  const fluent = await readFile("src/renderer/fluent.ts", "utf8");
  assert.match(fluent, /if \(surface === element\) \{\s*setPortalVisibility\(open\);\s*return;/);
});

test("browser-origin approval dialog has no automatic close timer", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const callbackStart = source.indexOf("window.demoCreator.browserAgent.onOriginApprovalRequested");
  const callbackEnd = source.indexOf(
    "window.demoCreator.referenceBrowser.onStateChangedV3",
    callbackStart,
  );
  assert.ok(callbackStart >= 0 && callbackEnd > callbackStart);
  const approvalCallback = source.slice(callbackStart, callbackEnd);
  assert.doesNotMatch(approvalCallback, /setTimeout|autoCloseTimer/);
  assert.match(
    approvalCallback,
    /deny\.addEventListener\("click", \(\) => finish\(false, "denied"\)\)/
  );
  assert.match(approvalCallback, /allow\.addEventListener\("click", \(\) => finish\(true\)\)/);
  assert.match(approvalCallback, /Approve once/);
  assert.match(approvalCallback, /Open it myself/);
  assert.match(approvalCallback, /Skip/);
  assert.match(approvalCallback, /pendingBrowserOriginApprovals\.set/);
  assert.match(source, /onOriginApprovalCancelled/);
  assert.match(source, /resolveChoice\("approve-once", "approved"\)/);
  assert.match(source, /resolveChoice\("open-myself", "open-myself"\)/);
  assert.match(source, /resolveChoice\("skip", "skipped"\)/);
});

test("the author can stop sharing while the browser is loading", async () => {
  const source = await readFile("src/renderer/browser-canvas.ts", "utf8");
  const file = ts.createSourceFile("browser-canvas.ts", source, ts.ScriptTarget.Latest, true);
  const declarations = [
    "browserAgentIsDriving",
    "browserAgentActionStatus",
    "browserUserHasControl",
    "browserDriverStatusText",
    "createViewportMenu",
    "systemOneDriverIndicatorState",
    "appendBrowserCanvasControls",
  ].map(name => {
    const declaration = file.statements.find(item =>
      ts.isFunctionDeclaration(item) && item.name?.text === name);
    assert.ok(declaration, `Missing ${name}.`);
    return declaration.getText();
  });
  const code = ts.transpileModule(declarations.join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  const buttons: Array<{
    label: string; onClick: () => void; disabled?: boolean; attributes: Map<string, string>
  }> = [];
  const stops: string[] = [];
  const dependencies = {
    iconButton: (text: string, _icon: string, onClick: () => void, disabled: boolean) => {
      const attributes = new Map<string, string>();
      const value = {
        disabled, label: text, onClick, attributes,
        setAttribute: (name: string, value: string) => { attributes.set(name, value); }
      };
      buttons.push(value);
      return value;
    },
    button: (text: string, onClick: () => void, options?: { disabled?: boolean; ariaLabel?: string }) => {
      const attributes = new Map<string, string>();
      const value = {
        ...options, label: options?.ariaLabel ?? text, onClick, attributes,
        setAttribute: (name: string, value: string) => { attributes.set(name, value); }
      };
      buttons.push(value);
      return value;
    },
    textElement: () => ({ setAttribute: () => {} }),
    fluentIcon: () => ({ setAttribute: () => {} }),
    errorText: (value: string) => value,
    emptyState: () => ({ setAttribute: () => {} }),
  };
  const viewportPresets = [
    { id: "desktop-1440", label: "Desktop 1440 × 900", width: 1440, height: 900 }
  ];
  const appendBrowserCanvasControls = runInNewContext(
    `${code}; appendBrowserCanvasControls`,
    {
      document: { createElement: () => ({ append() {}, setAttribute() {}, addEventListener() {} }) },
      exports: {},
    }
  ) as (panel: { append(...elements: unknown[]): void },
    toolbar: { append(...elements: unknown[]): void },
    props: Record<string, unknown>) => void;
  appendBrowserCanvasControls({ append: () => {} }, { append: () => {} }, {
    state: { browserId: "browser", kind: "ready", navigationStatus: "loading" },
    agentState: { sharing: true, browserId: "browser", error: null },
    operationPending: false,
    packShareEligible: true,
    activeTurn: true,
    dependencies,
    viewportPresets,
    onStopSharing: (browserId: string) => { stops.push(browserId); },
    onShare: async () => {},
    onHandoff: async () => {},
    onClosePopup: async () => {},
    onCloseBrowser: async () => {},
    onShowAccessInformation: async () => {},
    onSelectViewport: async () => {},
  });
  const share = buttons.find(({ label }) => label === "Shared");
  assert.ok(share);
  assert.equal(share.disabled, false);
  assert.equal(share.attributes.get("aria-pressed"), "true");
  share.onClick();
  assert.deepEqual(stops, ["browser"]);
});

test("an opening waits unless its stopped browser is safe and only cleanup remains", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const start = source.indexOf("const m1dDialogs = new ReferenceBrowserDialogs<");
  const end = source.indexOf("\nfor (const dialog of [", start);
  assert.ok(start >= 0 && end > start);
  const code = ts.transpileModule(source.slice(start, end), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 }
  }).outputText;
  for (const [pending, safe, shouldWait] of [
    [[], true, true], [["browser"], false, true], [["browser"], true, false]
  ] as const) {
    let finish!: () => void;
    const opening = new Promise<void>(resolve => { finish = resolve; });
    let options!: { waitForOpening(): Promise<void> };
    class CaptureOptions {
      constructor(value: typeof options) { options = value; }
    }
    runInNewContext(code, {
      ReferenceBrowserDialogs: CaptureOptions,
      m1dBrowserOpening: opening,
      window: { demoCreator: { referenceBrowser: {
        pendingCleanup: async () => pending,
        canShowOverlay: async () => safe
      } } }
    });
    let done = false;
    const waiting = options.waitForOpening().then(() => { done = true; });
    await tick();
    assert.equal(done, !shouldWait);
    finish();
    await waiting;
  }
});

test("origin approval dialog reports ui-unavailable on show failure and does not autofocus Deny", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const callbackStart = source.indexOf("window.demoCreator.browserAgent.onOriginApprovalRequested");
  const callbackEnd = source.indexOf(
    "window.demoCreator.referenceBrowser.onStateChangedV3",
    callbackStart,
  );
  assert.ok(callbackStart >= 0 && callbackEnd > callbackStart);
  const approvalCallback = source.slice(callbackStart, callbackEnd);
  assert.doesNotMatch(approvalCallback, /deny\.autofocus\s*=\s*true/);
  assert.match(approvalCallback, /data-initial-focus-container/);
  assert.match(approvalCallback, /m1dDialogs\.guard\(host, \(\) => finish\(false, "ui-unavailable"\)\)/);

  const fluent = await readFile("src/renderer/fluent.ts", "utf8");
  assert.match(fluent, /data-initial-focus-container/);
  assert.match(fluent, /"aria-describedby": describedBy/);
});

test("m1dDialogs.hide resyncs stale or null renderer state via activeState and fails closed when unshowable", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const start = source.indexOf("const m1dDialogs = new ReferenceBrowserDialogs<");
  const end = source.indexOf("\nfor (const dialog of [", start);
  assert.ok(start >= 0 && end > start);
  const code = ts.transpileModule(source.slice(start, end), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 }
  }).outputText;

  let options!: {
    hide(): Promise<{ browserId: string; ownerGeneration: number; overlayEpoch: number } | null>;
  };
  class CaptureOptions {
    constructor(value: typeof options) { options = value; }
  }
  const active = {
    kind: "ready" as const,
    protocolVersion: 3 as const,
    browserId: "active-browser",
    ownerGeneration: 2,
    navigationGeneration: 1,
    pageRevision: 1,
    visible: true,
    overlayHidden: false,
    overlayEpoch: 1,
  };
  let canShowSafe = false;
  const context = {
    ReferenceBrowserDialogs: CaptureOptions,
    m1dBrowserOpening: null,
    m1dReferenceBrowserState: null as typeof active | null,
    window: {
      demoCreator: {
        referenceBrowser: {
          pendingCleanup: async () => [],
          canShowOverlay: async (id: string | null) =>
            canShowSafe || id === active.browserId,
          activeState: async () => active,
          hideForOverlay: async (browserId: string, expectedEpoch: number) => ({
            ...active,
            browserId,
            visible: false,
            overlayHidden: true,
            overlayEpoch: expectedEpoch + 1,
          }),
        },
      },
    },
  };
  runInNewContext(code, context);
  const held = await options.hide();
  assert.deepEqual(
    held ? { browserId: held.browserId, ownerGeneration: held.ownerGeneration, overlayEpoch: held.overlayEpoch } : null,
    {
      browserId: "active-browser",
      ownerGeneration: 2,
      overlayEpoch: 2,
    },
  );
  assert.equal(context.m1dReferenceBrowserState?.overlayHidden, true);

  // If canShowOverlay remains false even after resync, hide() rejects instead of falsely succeeding.
  context.m1dReferenceBrowserState = null;
  context.window.demoCreator.referenceBrowser.canShowOverlay = async () => false;
  canShowSafe = false;
  await assert.rejects(() => options.hide(), /could not be hidden/u);
});

test("m1dDialogs.release restores a non-V3 active browser held via activeState resync without V3 layout", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const start = source.indexOf("const m1dDialogs = new ReferenceBrowserDialogs<");
  const end = source.indexOf("\nfor (const dialog of [", start);
  assert.ok(start >= 0 && end > start);
  const code = ts.transpileModule(source.slice(start, end), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 }
  }).outputText;

  let options!: {
    hide(): Promise<{ browserId: string; ownerGeneration: number; overlayEpoch: number } | null>;
    release(held: { browserId: string; ownerGeneration: number; overlayEpoch: number }): Promise<void>;
  };
  class CaptureOptions {
    constructor(value: typeof options) { options = value; }
  }
  const v2Active = {
    kind: "ready" as const,
    protocolVersion: 2 as const,
    browserId: "fixture-browser",
    ownerGeneration: 4,
    navigationGeneration: 1,
    visible: true,
    overlayHidden: false,
    overlayEpoch: 0,
  };
  const calls: string[] = [];
  let layoutCalls = 0;
  const context = {
    ReferenceBrowserDialogs: CaptureOptions,
    m1dBrowserOpening: null,
    m1dReferenceBrowserState: null,
    layoutM1dReferenceBrowser: async () => { layoutCalls += 1; },
    window: {
      demoCreator: {
        referenceBrowser: {
          pendingCleanup: async () => [],
          canShowOverlay: async (id: string | null) => id === v2Active.browserId,
          activeState: async () => v2Active,
          hideForOverlay: async (browserId: string, expectedEpoch: number) => {
            calls.push(`hide:${browserId}:${expectedEpoch}`);
            return {
              ...v2Active,
              browserId,
              visible: false,
              overlayHidden: true,
              overlayEpoch: expectedEpoch + 1,
            };
          },
          releaseOverlay: async (browserId: string, expectedEpoch: number) => {
            calls.push(`release:${browserId}:${expectedEpoch}`);
            return {
              ...v2Active,
              browserId,
              visible: false,
              overlayHidden: false,
              overlayEpoch: expectedEpoch + 1,
            };
          },
        },
      },
    },
  };
  runInNewContext(code, context);
  const held = await options.hide();
  assert.ok(held);
  await options.release(held);
  assert.deepEqual(calls, ["hide:fixture-browser:0", "release:fixture-browser:1"]);
  assert.equal(layoutCalls, 0);
});
