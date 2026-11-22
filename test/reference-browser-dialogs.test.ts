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
  assert.match(source, /settingsDialog, newProjectDialog, projectDeleteDialog, defaultEditionDeleteDialog,\s*migrationCompleteDialog, previewDialog/);
  assert.equal((source.match(/m1dDialogs\.guard\(/g) ?? []).length, 5);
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
  assert.match(approvalCallback, /deny\.addEventListener\("click", \(\) => finish\(false\)\)/);
  assert.match(approvalCallback, /allow\.addEventListener\("click", \(\) => finish\(true\)\)/);
  assert.match(approvalCallback, /pendingBrowserOriginApprovals\.set/);
  assert.match(source, /onOriginApprovalCancelled/);
});

test("the author can stop sharing while the browser is loading", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const declarations = ["browserIconButton", "appendBrowserAgentControls"].map(name => {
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
  const appendBrowserAgentControls = runInNewContext(
    `${code}; appendBrowserAgentControls`,
    {
      m1dBrowserAgentState: { sharing: true, browserId: "browser" },
      m1dBrowserOperationPending: false,
      packScreen: false,
      document: { createElement: () => ({ append() {}, setAttribute() {}, addEventListener() {} }) },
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
      stopSharingBrowserAgent: (browserId: string) => { stops.push(browserId); }
    }
  ) as (panel: { append(...elements: unknown[]): void },
    toolbar: { append(...elements: unknown[]): void },
    state: { browserId: string; kind: string; navigationStatus: string }) => void;
  appendBrowserAgentControls({ append: () => {} }, { append: () => {} }, {
    browserId: "browser", kind: "ready", navigationStatus: "loading"
  });
  const stopButton = buttons.find(({ label }) => label === "Stop sharing");
  assert.ok(stopButton);
  assert.equal(stopButton.disabled, false);
  assert.equal(stopButton.attributes.get("aria-pressed"), "true");
  stopButton.onClick();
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
