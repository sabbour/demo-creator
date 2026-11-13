import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import * as ts from "typescript";
import { ReferenceBrowserCleanup } from "../src/renderer/reference-browser-cleanup.js";
import { normalizeBrowserAddress } from "../src/renderer/browser-address.js";

test("cleanup retains each browser until its own confirmed close", async () => {
  const cleanup = new ReferenceBrowserCleanup();
  cleanup.remember("old-project");
  cleanup.remember("new-project");
  cleanup.complete("old-project", { kind: "cleanup-pending" });
  assert.equal(cleanup.size, 2);
  await cleanup.retry("old-project", async (id) => {
    assert.equal(id, "old-project");
    return { kind: "closed" };
  });
  assert.equal(cleanup.first, "new-project");
  assert.equal(cleanup.size, 1);
  cleanup.remember("old-project");
  assert.equal(cleanup.size, 1);
  await assert.rejects(cleanup.retry("new-project", async () => { throw new Error("offline"); }));
  assert.equal(cleanup.first, "new-project");
  await cleanup.retry("new-project", async () => ({ kind: "closed" }));
  assert.equal(cleanup.size, 0);
});

test("cleanup retries for the same browser do not overlap", async () => {
  const cleanup = new ReferenceBrowserCleanup();
  cleanup.remember("browser");
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let calls = 0;
  const close = async () => {
    calls++;
    await gate;
    return { kind: "closed" as const };
  };
  const first = cleanup.retry("browser", close);
  await cleanup.retry("browser", close);
  assert.equal(calls, 1);
  release();
  await first;
  assert.equal(cleanup.size, 0);
});

test("close retains cleanup across project replacement", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const names = ["closeM1dReferenceBrowser"];
  const declarations = file.statements.filter((item) =>
    ts.isFunctionDeclaration(item) && item.name && names.includes(item.name.text));
  assert.equal(declarations.length, 1);
  const code = ts.transpileModule(declarations.map((item) => item.getText()).join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  for (const name of names) {
    const cleanup = new ReferenceBrowserCleanup();
    let resolve!: (value: { kind: "cleanup-pending" }) => void;
    const pending = new Promise<{ kind: "cleanup-pending" }>((done) => { resolve = done; });
    const state = {
      kind: "ready", browserId: "old", connection: { connectionId: "c", connectionRevision: 1 }
    };
    const replacement = { kind: "ready", browserId: "new", connection: state.connection };
    const context = {
      m1dReferenceBrowserState: state,
      m1dBrowserCleanup: cleanup,
      m1dBrowserNotice: "",
      runM1dBrowserOperation: async (action: () => Promise<void>) => action(),
      clearM1dPageData: () => {},
      updateM1dCleanupButton: () => {},
      render: () => {},
      window: { demoCreator: { referenceBrowser: {
        close: async () => pending
      } } }
    };
    const action = runInNewContext(`${code}; ${name}`, context) as () => Promise<void>;
    const operation = action();
    cleanup.remember("old");
    context.m1dReferenceBrowserState = replacement;
    resolve({ kind: "cleanup-pending" });
    await operation;
    assert.equal(cleanup.has("old"), true, name);
    assert.equal(context.m1dReferenceBrowserState.browserId, "new", name);
    await cleanup.retry("old", async () => ({ kind: "closed" }));
    assert.equal(cleanup.has("old"), false, name);
    assert.equal(context.m1dReferenceBrowserState.browserId, "new", name);
  }
});

test("stopped browser events retain cleanup and ignore a replaced browser", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const statement = file.statements.find((item) =>
    ts.isExpressionStatement(item) && ts.isCallExpression(item.expression) &&
    ts.isPropertyAccessExpression(item.expression.expression) &&
    item.expression.expression.name.text === "onStateChangedV3");
  assert.ok(statement && ts.isExpressionStatement(statement));
  assert.ok(ts.isCallExpression(statement.expression));
  const listener = statement.expression.arguments[0];
  assert.ok(listener && ts.isIdentifier(listener));
  assert.equal(listener.text, "receiveM1dReferenceBrowserState");
  const declaration = file.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === listener.text);
  assert.ok(declaration && ts.isFunctionDeclaration(declaration));
  const code = ts.transpileModule(
    `${declaration.getText()}\nglobalThis.receiveState = receiveM1dReferenceBrowserState;`,
    {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
    }).outputText;
  const cleanup = new ReferenceBrowserCleanup();
  const old = {
    kind: "ready", browserId: "old", ownerGeneration: 1,
    navigationGeneration: 1, pageRevision: 1, controlEpoch: 1, overlayEpoch: 1,
    visible: true, overlayHidden: false, navigationStatus: "loaded",
    connection: { connectionRevision: 1 }, popupStatus: "none"
  };
  let cleanupUpdates = 0;
  let renders = 0;
  const context = {
    m1dReferenceBrowserState: old,
    m1dBrowserCleanup: cleanup,
    m1dBrowserNotice: "",
    m1dAddressValue: "",
    packScreen: false,
    clearM1dPageData: () => {},
    updateM1dCleanupButton: () => { cleanupUpdates++; },
    updateM1dReferenceBrowserPanel: () => {},
    navigationNotice: () => null,
    render: () => { renders++; }
  };
  const receiveState = runInNewContext(code, context);
  assert.equal(typeof receiveState, "function");
  const stopped = { ...old, kind: "stopped" as const, navigationGeneration: 2, visible: false };
  receiveState(stopped);
  assert.equal(cleanup.has("old"), true);
  assert.equal(cleanupUpdates, 1);
  assert.equal(context.m1dReferenceBrowserState, stopped);
  assert.equal(renders, 1);

  const replacement = { ...old, browserId: "new", ownerGeneration: 2 };
  context.m1dReferenceBrowserState = replacement;
  receiveState(stopped);
  assert.equal(cleanup.has("old"), true);
  assert.equal(context.m1dReferenceBrowserState, replacement);
  assert.equal(renders, 1);
});

test("open retains cleanup when the owner changes before the open completes", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = file.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "openM1dReferenceBrowser");
  assert.ok(declaration);
  const code = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  const cleanup = new ReferenceBrowserCleanup();
  let resolve!: (value: object) => void;
  let entered!: () => void;
  const checking = new Promise<void>((done) => { entered = done; });
  const check = new Promise<object>((done) => { resolve = done; });
  const state = {
    kind: "ready", browserId: "old", ownerGeneration: 7,
    navigationGeneration: 1, pageRevision: 1
  };
  let closes = 0;
  const context = {
    project: { id: "old-project" }, activeProjectFilePath: "old", version: "v1",
    m1dReferenceBrowserState: null as typeof state | null,
    m1dBrowserOperationPending: false, m1dBrowserOpening: null,
    m1dBrowserCleanupRestoring: false, m1dBrowserCleanupRestoreError: false,
    m1dOpeningClosePending: new Set<string>(),
    m1dBrowserCleanup: cleanup, m1dDialogs: { busy: false },
    m1dBrowserNotice: "", resourceNotice: "", packScreen: false, view: { kind: "references" },
    m1dReferenceOwnerVersion: null, m1dReferenceId: null, m1dAddressValue: "",
    updateM1dCleanupButton: () => {}, updateM1dReferenceBrowserPanel: () => {},
    clearM1dPageData: () => {}, render: () => {}, requestAnimationFrame: () => {},
    window: { demoCreator: { referenceBrowser: {
      projectOwner: async () => ({ projectVersion: "v1", ownerGeneration: 7 }),
      openOwned: async () => ({ kind: "ready", browserId: "old", ownerGeneration: 7 }),
      openProjectReference: async () => state,
      stateV3: async () => { entered(); return check; },
      close: async () => { closes++; return { kind: "cleanup-pending" }; }
    } } }
  };
  const open = runInNewContext(`${code}; openM1dReferenceBrowser`, context) as
    (referenceId: string) => Promise<void>;
  const operation = open("reference");
  await checking;
  assert.equal(cleanup.has("old"), true);
  context.project = { id: "new-project" };
  context.activeProjectFilePath = "new";
  resolve(state);
  await operation;
  assert.equal(context.m1dReferenceBrowserState, null);
  assert.equal(cleanup.has("old"), true);
  assert.equal(closes, 1);
});

test("failed open exposes retry until cleanup is confirmed without reviving a stale project", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const declarations = file.statements.filter((item) =>
    ts.isFunctionDeclaration(item) && item.name &&
    ["openM1dReferenceBrowser", "updateM1dCleanupButton"].includes(item.name.text));
  const listener = file.statements.find((item) =>
    ts.isExpressionStatement(item) &&
    item.getText().startsWith('mustGet<HTMLButtonElement>("#retry-browser-cleanup").addEventListener'));
  assert.equal(declarations.length, 2);
  assert.ok(listener);
  const code = ts.transpileModule([...declarations, listener].map((item) => item.getText()).join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  for (const stale of [false, true]) {
    const cleanup = new ReferenceBrowserCleanup();
    let resolve!: (value: object) => void;
    let entered!: () => void;
    const opening = new Promise<object>((done) => { resolve = done; });
    const enteredOpen = new Promise<void>((done) => { entered = done; });
    let click!: () => void;
    let attempts = 0;
    let finished!: () => void;
    const finishedClose = new Promise<void>((done) => { finished = done; });
    const button = {
      hidden: true, disabled: false,
      addEventListener: (_event: string, handler: () => void) => { click = handler; }
    };
    const context = {
      project: { id: "old" }, activeProjectFilePath: "old", version: "v1",
      m1dReferenceBrowserState: null as { browserId: string } | null,
      m1dBrowserOperationPending: false, m1dBrowserOpening: null,
      m1dBrowserCleanupRestoring: false, m1dBrowserCleanupRestoreError: false,
      m1dOpeningClosePending: new Set<string>(),
      m1dBrowserCleanup: cleanup, m1dDialogs: { busy: false },
      m1dBrowserNotice: "", resourceNotice: "", packScreen: false, view: { kind: "references" },
      document: { querySelector: () => button },
      mustGet: () => button,
      updateM1dReferenceBrowserPanel: () => {}, clearM1dPageData: () => {},
      render: () => {}, setNotice: () => {},
      window: { demoCreator: { referenceBrowser: {
        projectOwner: async () => ({ projectVersion: "v1", ownerGeneration: 7 }),
        openOwned: async () => ({ kind: "ready", browserId: "old-browser", ownerGeneration: 7 }),
        openProjectReference: async () => { entered(); return opening; },
        retryCleanup: async (id: string) => {
          assert.equal(id, "old-browser");
          attempts++;
          finished();
          return { kind: "closed" };
        }
      } } }
    };
    const open = runInNewContext(`${code}; openM1dReferenceBrowser`, context) as
      (referenceId: string) => Promise<void>;
    const operation = open("reference");
    await enteredOpen;
    if (stale) {
      context.project = { id: "new" };
      context.activeProjectFilePath = "new";
      context.resourceNotice = "new project notice";
    }
    resolve({ kind: "cleanup-pending", browserId: "old-browser" });
    await operation;
    assert.equal(context.m1dReferenceBrowserState, null);
    assert.equal(button.hidden, false);
    assert.equal(button.disabled, false);
    assert.equal(cleanup.has("old-browser"), true);
    if (stale) assert.equal(context.resourceNotice, "new project notice");
    else assert.equal(context.resourceNotice, "Browser cleanup is still pending.");
    context.m1dReferenceBrowserState = { browserId: "new-browser" };
    click();
    await finishedClose;
    await new Promise<void>((done) => setImmediate(done));
    assert.equal(attempts, 1);
    assert.equal(cleanup.size, 0);
    assert.equal(button.hidden, true);
    assert.equal(context.m1dReferenceBrowserState.browserId, "new-browser");
  }
});

test("stale cleanup from openOwned keeps retry state without replacing the new project state", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const declarations = file.statements.filter((item) =>
    ts.isFunctionDeclaration(item) && item.name &&
    ["openM1dReferenceBrowser", "updateM1dCleanupButton"].includes(item.name.text));
  assert.equal(declarations.length, 2);
  const code = ts.transpileModule(declarations.map((item) => item.getText()).join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  const cleanup = new ReferenceBrowserCleanup();
  let resolve!: (value: object) => void;
  let entered!: () => void;
  const opening = new Promise<object>((done) => { resolve = done; });
  const enteredOpen = new Promise<void>((done) => { entered = done; });
  const button = { hidden: true, disabled: false };
  const context = {
    project: { id: "old" }, activeProjectFilePath: "old", version: "v1",
    m1dReferenceBrowserState: null as { browserId: string } | null,
    m1dBrowserOperationPending: false, m1dBrowserOpening: null,
    m1dBrowserCleanupRestoring: false, m1dBrowserCleanupRestoreError: false,
    m1dOpeningClosePending: new Set<string>(),
    m1dBrowserCleanup: cleanup, m1dDialogs: { busy: false },
    m1dBrowserNotice: "", resourceNotice: "", packScreen: false, view: { kind: "references" },
    document: { querySelector: () => button },
    updateM1dReferenceBrowserPanel: () => {}, clearM1dPageData: () => {},
    render: () => {}, requestAnimationFrame: () => {},
    window: { demoCreator: { referenceBrowser: {
      projectOwner: async () => ({ projectVersion: "v1", ownerGeneration: 7 }),
      openOwned: async () => { entered(); return opening; },
      openProjectReference: async () => { throw new Error("Must not open a stale project reference."); }
    } } }
  };
  const open = runInNewContext(`${code}; openM1dReferenceBrowser`, context) as
    (referenceId: string) => Promise<void>;
  const operation = open("reference");
  await enteredOpen;
  context.project = { id: "new" };
  context.activeProjectFilePath = "new";
  context.m1dReferenceBrowserState = { browserId: "new-browser" };
  context.m1dBrowserNotice = "New project browser notice.";
  context.resourceNotice = "New project resource notice.";
  resolve({ kind: "cleanup-pending", browserId: "old-browser" });
  await operation;

  assert.equal(context.m1dReferenceBrowserState.browserId, "new-browser");
  assert.equal(context.m1dBrowserNotice, "New project browser notice.");
  assert.equal(context.resourceNotice, "New project resource notice.");
  assert.equal(cleanup.has("old-browser"), true);
  assert.equal(button.hidden, false);
  assert.equal(button.disabled, false);
});

test("renderer reload recovers same-window cleanup and retries without browser control", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const names = ["recoverM1dBrowserCleanup", "updateM1dCleanupButton"];
  const declarations = file.statements.filter((item) =>
    ts.isFunctionDeclaration(item) && item.name && names.includes(item.name.text));
  const listener = file.statements.find((item) =>
    ts.isExpressionStatement(item) &&
    item.getText().startsWith('mustGet<HTMLButtonElement>("#retry-browser-cleanup").addEventListener'));
  assert.equal(declarations.length, 2);
  assert.ok(listener);
  const code = ts.transpileModule([...declarations, listener].map((item) => item.getText()).join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  for (const failFirst of [false, true]) {
    const cleanup = new ReferenceBrowserCleanup();
    let click!: () => void;
    let queries = 0;
    let retries = 0;
    const button = {
      hidden: true, disabled: false,
      addEventListener: (_event: string, handler: () => void) => { click = handler; }
    };
    const context = {
      m1dBrowserCleanup: cleanup, m1dBrowserOpening: null,
      m1dBrowserCleanupRestoring: true, m1dBrowserCleanupRestoreError: false,
      m1dOpeningClosePending: new Set<string>(),
      m1dReferenceBrowserState: null, document: { querySelector: () => button },
      mustGet: () => button, setNotice: () => {}, clearM1dPageData: () => {}, render: () => {},
      window: { demoCreator: { referenceBrowser: {
        pendingCleanup: async () => {
          if (++queries === 1 && failFirst) throw new Error("offline");
          return ["owned"];
        },
        retryCleanup: async (id: string) => {
          assert.equal(id, "owned");
          retries++;
          return { kind: "closed" };
        }
      } } }
    };
    const recover = runInNewContext(`${code}; recoverM1dBrowserCleanup`, context) as () => Promise<void>;
    await recover();
    if (failFirst) {
      assert.equal(button.hidden, false);
      assert.equal(context.m1dBrowserCleanupRestoreError, true);
      click();
      await new Promise<void>((done) => setImmediate(done));
    }
    assert.equal(cleanup.has("owned"), true);
    assert.equal(button.hidden, false);
    click();
    await new Promise<void>((done) => setImmediate(done));
    assert.equal(retries, 1);
    assert.equal(cleanup.size, 0);
    assert.equal(button.hidden, true);
  }
});

test("unacknowledged close of a stale opening can be retried", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const names = ["openM1dReferenceBrowser", "updateM1dCleanupButton"];
  const declarations = file.statements.filter((item) =>
    ts.isFunctionDeclaration(item) && item.name && names.includes(item.name.text));
  const listener = file.statements.find((item) =>
    ts.isExpressionStatement(item) &&
    item.getText().startsWith('mustGet<HTMLButtonElement>("#retry-browser-cleanup").addEventListener'));
  assert.equal(declarations.length, 2);
  assert.ok(listener);
  const code = ts.transpileModule([...declarations, listener].map((item) => item.getText()).join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  const cleanup = new ReferenceBrowserCleanup();
  const pendingClose = new Set<string>();
  let click!: () => void;
  let closes = 0;
  const button = {
    hidden: true, disabled: false,
    addEventListener: (_event: string, handler: () => void) => { click = handler; }
  };
  const context = {
    project: { id: "project" }, activeProjectFilePath: "project", version: "v1",
    m1dReferenceBrowserState: null, m1dBrowserOperationPending: false, m1dBrowserOpening: null,
    m1dBrowserCleanup: cleanup, m1dOpeningClosePending: pendingClose,
    m1dBrowserCleanupRestoring: false, m1dBrowserCleanupRestoreError: false,
    m1dDialogs: { busy: false }, m1dBrowserNotice: "", resourceNotice: "", packScreen: false,
    view: { kind: "references" }, document: { querySelector: () => button },
    mustGet: () => button, setNotice: () => {}, clearM1dPageData: () => {},
    updateM1dReferenceBrowserPanel: () => {}, render: () => {},
    window: { demoCreator: { referenceBrowser: {
      projectOwner: async () => ({ projectVersion: "v1", ownerGeneration: 7 }),
      openOwned: async () => ({ kind: "ready", browserId: "old", ownerGeneration: 7 }),
      openProjectReference: async () => ({ kind: "ready", browserId: "old", ownerGeneration: 7 }),
      stateV3: async () => { throw new Error("state unavailable"); },
      close: async (id: string) => {
        assert.equal(id, "old");
        if (++closes === 1) throw new Error("not acknowledged");
        return { kind: "closed" };
      },
      retryCleanup: async () => { throw new Error("must close the original opening first"); }
    } } }
  };
  const open = runInNewContext(`${code}; openM1dReferenceBrowser`, context) as (id: string) => Promise<void>;
  await open("reference");
  assert.equal(cleanup.has("old"), true);
  assert.equal(pendingClose.has("old"), true);
  assert.equal(button.hidden, false);
  click();
  await new Promise<void>((done) => setImmediate(done));
  assert.equal(closes, 2);
  assert.equal(cleanup.size, 0);
  assert.equal(pendingClose.size, 0);
});

test("fixture failed-open cleanup remains retryable after reload", async () => {
  const source = await readFile("src/renderer/reference-browser.ts", "utf8");
  const file = ts.createSourceFile("reference-browser.ts", source, ts.ScriptTarget.Latest, true);
  const mount = file.statements.find((item): item is ts.FunctionDeclaration =>
    ts.isFunctionDeclaration(item) && item.name?.text === "mountReferenceBrowser");
  assert.ok(mount?.body);
  const names = ["openBrowser", "closeBrowser", "recoverCleanup"];
  const declarations = mount.body.statements.filter((item) =>
    ts.isFunctionDeclaration(item) && item.name && names.includes(item.name.text));
  assert.equal(declarations.length, 3);
  const code = ts.transpileModule(declarations.map((item) => item.getText()).join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  for (const reload of [false, true]) {
    const cleanup = new ReferenceBrowserCleanup();
    let attempts = 0;
    const context = {
      cleanup, browserId: null, recovering: false, recoveryFailed: false,
      disposed: false, opening: false, controlPending: false, overlayPending: false,
      capturePending: false, closing: false, closeUncertain: false, invalidated: false,
      ownerGeneration: null, state: null, layoutSequence: 0, operationGeneration: 0,
      overlayVisible: false, inactiveOverlayLatch: false, overlay: { hidden: true },
      operationMessage: "", clearCapture: () => {}, render: () => {},
      openButton: { focus() {} }, closeButton: { focus() {} }, closeHarnessButton: { focus() {} },
      api: {
        pendingCleanup: async () => reload ? ["fixture"] : [],
        open: async () => ({ kind: "unavailable", reason: "initialization-failed", cleanupBrowserId: "fixture" }),
        retryCleanup: async (id: string) => {
          assert.equal(id, "fixture");
          return ++attempts === 1 ? { kind: "cleanup-pending" } : { kind: "closed" };
        }
      }
    };
    const actions = runInNewContext(`${code}; ({openBrowser, closeBrowser, recoverCleanup})`, context) as {
      openBrowser(): Promise<void>; closeBrowser(action: string): Promise<void>; recoverCleanup(): Promise<void>;
    };
    await actions.recoverCleanup();
    if (!reload) await actions.openBrowser();
    assert.equal(context.browserId, "fixture");
    assert.equal(context.closeUncertain, true);
    await actions.closeBrowser("close");
    assert.equal(context.browserId, "fixture");
    await actions.closeBrowser("close");
    assert.equal(context.browserId, null);
    assert.equal(cleanup.size, 0);
  }
});

test("late navigation replies cannot revive a stopped or replaced browser", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = file.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "navigateM1dReferenceBrowser");
  assert.ok(declaration);
  const code = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  const initial = {
    kind: "ready", browserId: "old", ownerGeneration: 1,
    navigationGeneration: 1, pageRevision: 1, navigationStatus: "loaded"
  };
  for (const replacement of [
    { ...initial, kind: "stopped" },
    { ...initial, browserId: "new", ownerGeneration: 2 }
  ]) {
    let resolve!: (value: object) => void;
    const pending = new Promise<object>((done) => { resolve = done; });
    const context = {
      m1dReferenceBrowserState: initial,
      m1dAddressValue: "",
      m1dBrowserNotice: "",
      normalizeBrowserAddress,
      runM1dBrowserOperation: async (action: () => Promise<void>) => action(),
      updateM1dReferenceBrowserPanel: () => {},
      window: { demoCreator: { referenceBrowser: {
        navigateReference: async () => pending
      } } }
    };
    const navigate = runInNewContext(`${code}; navigateM1dReferenceBrowser`, context) as
      (url: string) => Promise<void>;
    const operation = navigate("https://example.test");
    context.m1dReferenceBrowserState = replacement;
    resolve({ ...initial, navigationGeneration: 2, pageRevision: 2 });
    await operation;
    assert.equal(context.m1dReferenceBrowserState, replacement);
  }
});
