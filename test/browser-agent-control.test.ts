import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import * as fs from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import { chromium, type Browser, type Page } from "playwright-core";
import type { IpcMainInvokeEvent } from "electron";
import {
  BrowserAgentControl,
  handleBrowserControlChange,
  stopBrowserAfterAbort,
  canContinueIconDiscoveryScroll,
  iconDiscoveryScrollBudgetMs,
  iconDiscoveryScrollLimitReason,
  isPublicUnicastIp,
  isSameApprovedSite,
  validatePackActionRiskResponse,
} from "../src/main/browser-agent-control.js";
import {
  FoundryDecisionClient,
  type DecisionResponse,
} from "../src/main/foundry-decision-client.js";
import { completeAgentBrowserTargetOpen } from "../src/main/browser-agent-target.js";
import {
  BrowserOriginApprovalManager,
  registerBrowserAgentIpc,
} from "../src/main/browser-agent-ipc.js";
import { browserAgentChannels } from "../src/shared/browser-agent.js";
import { packLimitsIconCollectionV2 } from "../src/shared/packs.js";
import { makeTestDirectory } from "./helpers.js";

const browserId = "e6312725-7228-4a2d-bcb9-8485808d8432";
const secondBrowserId = "920d4ba9-8db9-4af4-89cb-273c65be6597";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => { resolve = settle; });
  return { promise, resolve };
}

function makePage(initialUrl = "https://example.test/") {
  const emitter = new EventEmitter();
  let address = initialUrl;
  let closed = false;
  let clicks = 0;
  let fills = 0;
  let keyPresses = 0;
  let scrolls = 0;
  let navigations = 0;
  let snapshots = 0;
  let screenshots = 0;
  let viewport = { width: 0, height: 0 };
  let screenshotOptions: Record<string, unknown> | null = null;
  let inputType: string | null = null;
  let autocomplete: string | null = null;
  let inputValue = "";
  let box = { x: 100, y: 80, width: 40, height: 20 };
  const page = Object.assign(emitter, {
    url: () => address,
    isClosed: () => closed,
    close: () => { closed = true; },
    title: async () => "Example",
    locator: () => ({
      getAttribute: async (name: string) => name === "type" ? inputType : name === "autocomplete" ? autocomplete : null,
      boundingBox: async () => box,
      hover: async () => {},
      selectOption: async () => {},
      scrollIntoViewIfNeeded: async () => {},
      ariaSnapshot: async () => { snapshots += 1; return "- heading \"Example\""; },
      click: async (options?: { trial?: boolean }) => {
        if (!options?.trial) clicks += 1;
      },
      fill: async (value: string) => { fills += 1; inputValue = value; }
    }),
    keyboard: { press: async () => { keyPresses += 1; } },
    mouse: { wheel: async () => { scrolls += 1; } },
    screenshot: async (options?: Record<string, unknown>) => {
      screenshots += 1;
      screenshotOptions = options ?? null;
      return Buffer.from("png");
    },
    goto: async (url: string) => { navigations += 1; address = url; },
    setViewportSize: async (value: { width: number; height: number }) => {
      viewport = value;
    },
  }) as unknown as Page;
  return {
    page,
    get address() { return address; },
    set address(value: string) { address = value; },
    emitNavigation(value: string) {
      address = value;
      emitter.emit("framenavigated", {});
    },
    setField(type: string | null, autocompleteValue: string | null = null) {
      inputType = type;
      autocomplete = autocompleteValue;
    },
    close: () => { closed = true; },
    get clicks() { return clicks; },
    get fills() { return fills; },
    get keyPresses() { return keyPresses; },
    get scrolls() { return scrolls; },
    get navigations() { return navigations; },
    get snapshots() { return snapshots; },
    get screenshots() { return screenshots; },
    get viewport() { return viewport; },
    get screenshotOptions() { return screenshotOptions; },
    get inputValue() { return inputValue; }
  };
}

function makeBrowser(pages: Page[]) {
  const emitter = new EventEmitter();
  let closeCount = 0;
  const browser = Object.assign(emitter, {
    contexts: () => [{ pages: () => pages }],
    close: async () => { closeCount += 1; },
    isConnected: () => closeCount === 0
  }) as unknown as Browser;
  return { browser, get closeCount() { return closeCount; } };
}

function getTool(control: BrowserAgentControl, name: string) {
  const tool = control.tools().find((item) => item.name === name);
  assert.ok(tool, `Missing browser tool: ${name}`);
  return tool.handler as (args: unknown) => Promise<unknown>;
}

function getPackTool(control: BrowserAgentControl, name: string) {
  const tool = control.packTools().find((item) => item.name === name);
  assert.ok(tool, `Missing Pack browser tool: ${name}`);
  return tool.handler as (args: unknown, invocation?: { signal: AbortSignal }) => Promise<unknown>;
}

function mockNativeViewport(page: Page, viewport: () => { width: number; height: number }): void {
  const evaluate = page.evaluate.bind(page);
  page.evaluate = ((...args: unknown[]) => {
    const callback = args[0];
    if (typeof callback === "function" && callback.toString().includes("window.innerWidth")) {
      const size = viewport();
      return Promise.resolve(callback.toString().includes("[window.innerWidth")
        ? [size.width, size.height] : size);
    }
    return Reflect.apply(evaluate, page, args);
  }) as Page["evaluate"];
}

function makeControl(options: {
  browserId?: string;
  pages?: Page[];
  onConnect?: (endpoint: string) => Promise<Browser>;
} = {}) {
  let target: { browserId: string; port: number } | null = {
    browserId: options.browserId ?? browserId,
    port: 43210
  };
  const states: Array<ReturnType<BrowserAgentControl["state"]>> = [];
  const control = new BrowserAgentControl({
    getTarget: () => target,
    onStateChanged: (state) => states.push(state),
    connect: options.onConnect ?? (async () => makeBrowser(options.pages ?? [makePage().page]).browser)
  });
  return {
    control,
    states,
    setTarget(value: typeof target) { target = value; }
  };
}

test("Pack response binding reports unavailable observation and stale owner or tab without evidence", async () => {
  const page = makePage();
  let owner = { kind: "pack" as const, id: "capture-identity", generation: 1 };
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => makeBrowser([page.page]).browser,
  });
  const unshared = control.bindCaptureResponseIdentity(browserId);
  assert.deepEqual(await unshared?.("group-unshared", page.address),
    { tuple: null, reason: "observation-unavailable" });
  await control.share(browserId, true);
  const bound = control.bindCaptureResponseIdentity(browserId);
  assert.deepEqual(await control.bindCaptureResponseIdentity(secondBrowserId)?.("group-tab", page.address),
    { tuple: null, reason: "owner-or-tab-changed" });
  owner = { ...owner, generation: 2 };
  assert.deepEqual(await bound?.("group-owner", page.address),
    { tuple: null, reason: "owner-or-tab-changed" });
  await control.stop();
});

test("Pack sharing recovers the saved root once before a same-document route and binds the real response", async (t) => {
  const html = "<!doctype html><title>Catalog</title><script src='/app.js'></script><main id='target'>Catalog</main>";
  const script = "window.catalog = true;";
  let loads = 0;
  const server = http.createServer((request, response) => {
    if (request.url === "/app.js") { response.setHeader("content-type", "application/javascript"); response.end(script); }
    else { loads++; response.setHeader("content-type", "text/html"); response.end(html); }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const origin = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto(`${origin}/`);
  const owner = { kind: "pack" as const, id: "capture-recovery", generation: 1 };
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    isCaptureReferenceUrl: async (url) => url === `${origin}/`,
    onStateChanged: () => {},
    connect: async () => makeBrowser([page]).browser,
  });
  t.after(() => control.stop());
  await control.share(browserId, true);
  assert.equal(loads, 2);
  await page.evaluate(() => { history.pushState({}, "", "#catalog"); });
  const read = control.bindCaptureResponseIdentity(browserId);
  assert.ok(read);
  const observed = await read("group-route", page.url());
  assert.equal(observed.reason, null);
  assert.equal(observed.tuple?.documentHash, createHash("sha256").update(html).digest("hex"));
  assert.equal(observed.tuple?.resources[0]?.hash, createHash("sha256").update(script).digest("hex"));
  const paired = await control.capturePairedComponentStructure({ selector: "#target" }, async () => "image");
  assert.equal(paired.capture, "image");
  assert.equal(paired.structure.status, "paired");
  await control.preparePackCaptureNavigation();
  assert.equal(loads, 2);
});

test("Pack recovery blocks unsafe URLs, forms, dirty edits, Plan, and retries after a failed safe navigation", async (t) => {
  const server = http.createServer((request, response) => {
    response.setHeader("content-type", "text/html");
    if (request.url === "/form") response.end("<form><input></form>");
    else if (request.url === "/dirty") response.end("<input id='field'>");
    else if (request.url === "/callback") response.end("<main>Callback</main>");
    else response.end("<main>Safe</main>");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const origin = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  for (const [route, mode] of [["/form", false], ["/dirty", false], ["/callback", false],
    ["/signout", false], ["/sign-out", false], ["/", true]] as const) {
    const page = await browser.newPage();
    await page.goto(`${origin}${route}`);
    if (route === "/dirty") {
      await page.locator("#field").fill("changed");
      await page.locator("#field").evaluate((field) => field.blur());
    }
    let navigations = 0;
    const goto = page.goto.bind(page);
    page.goto = async (...args) => { navigations++; return goto(...args); };
    const control = new BrowserAgentControl({
      getTarget: () => ({ browserId, port: 43210 }),
      getOwnerToken: () => ({ kind: "pack", id: "capture-recovery", generation: 1 }),
      isCaptureReferenceUrl: async (url) => url === `${origin}${route}`,
      isPlanMode: () => mode,
      onStateChanged: () => {},
      connect: async () => makeBrowser([page]).browser,
    });
    await control.share(browserId, true);
    await control.preparePackCaptureNavigation();
    assert.equal(navigations, 0, route);
    await control.stop();
    await page.close();
  }
  const page = await browser.newPage();
  await page.goto(`${origin}/`);
  let attempts = 0;
  const goto = page.goto.bind(page);
  page.goto = async (...args) => { attempts++; if (attempts === 1) throw new Error("fixture navigation failed"); return goto(...args); };
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => ({ kind: "pack", id: "capture-recovery", generation: 1 }),
    isCaptureReferenceUrl: async (url) => url === `${origin}/`,
    onStateChanged: () => {},
    connect: async () => makeBrowser([page]).browser,
  });
  await control.share(browserId, true);
  await control.preparePackCaptureNavigation();
  assert.equal(attempts, 1);
  const read = control.bindCaptureResponseIdentity(browserId);
  assert.equal((await read?.("group-failed", page.url()))?.reason, "page-already-loaded");
  await control.stop();
});

test("overlapping Pack recovery calls share one guarded navigation", async (t) => {
  let loads = 0;
  const server = http.createServer((_request, response) => { loads++; response.end("<main>Safe</main>"); });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const origin = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto(origin);
  const started = deferred<void>();
  const release = deferred<void>();
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => ({ kind: "pack", id: "capture-recovery", generation: 1 }),
    isCaptureReferenceUrl: async () => { started.resolve(); await release.promise; return true; },
    onStateChanged: () => {},
    connect: async () => makeBrowser([page]).browser,
  });
  const share = control.share(browserId, true);
  await started.promise;
  const capture = control.preparePackCaptureNavigation();
  release.resolve();
  await Promise.all([share, capture]);
  assert.equal(loads, 2);
  await control.stop();
});

test("state keeps the selected page ID on a multi-page connection and replacement keeps a prior unowned tag", async () => {
  const first = makePage("https://example.test/first");
  const second = makePage("https://example.test/second");
  const pages = [first.page, second.page];
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => ({ kind: "pack", id: "capture-identity", generation: 1 }),
    onStateChanged: () => {},
    connect: async () => makeBrowser(pages).browser,
  });
  await control.share(browserId, true);
  const firstId = control.state().tabs![0]!.tabId;
  const internals = control as unknown as {
    tabIds: WeakMap<Page, string>;
    logicalTabs: Map<string, { address: string; agentOpened: boolean; browserId: string }>;
    currentPage(generation: number, browserId: string, tabId?: string): { page: Page };
    generation: number;
  };
  internals.tabIds.set(second.page, "tab-prior");
  internals.logicalTabs.set("tab-second", { address: second.address, agentOpened: true, browserId });
  internals.tabIds.set(second.page, "tab-second");
  await control.selectTab("tab-second");
  assert.equal(control.state().tabs?.find((tab) => tab.active)?.tabId, "tab-second");
  assert.equal(internals.tabIds.get(first.page), firstId);
  assert.equal(internals.tabIds.get(second.page), "tab-second");
  second.close();
  pages.splice(1, 1);
  const replacement = makePage("https://example.test/replacement");
  internals.tabIds.set(replacement.page, "tab-unowned");
  pages.push(replacement.page);
  assert.equal(internals.currentPage(internals.generation, browserId, "tab-second").page, replacement.page);
  assert.equal(internals.tabIds.get(replacement.page), "tab-second");
  await control.stop();
});

test("awaited Pack observation does not restore sharing after stop or owner change", async () => {
  const page = makePage();
  let owner = { kind: "pack" as const, id: "capture-identity", generation: 1 };
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => makeBrowser([page.page]).browser,
  });
  const observation = (control as unknown as {
    captureResponses: { observe(page: Page): Promise<boolean> };
  }).captureResponses;
  const original = observation.observe.bind(observation);
  let started = deferred<void>();
  let release = deferred<boolean>();
  observation.observe = () => { started.resolve(); return release.promise; };
  const sharing = control.share(browserId, true);
  await started.promise;
  await control.stop();
  release.resolve(true);
  await assert.rejects(sharing, /no longer current/u);
  assert.equal(control.state().sharing, false);
  observation.observe = original;
  await control.share(browserId, true);
  const tabId = control.state().tabs![0]!.tabId;
  started = deferred<void>();
  release = deferred<boolean>();
  observation.observe = () => { started.resolve(); return release.promise; };
  const selecting = control.selectTab(tabId);
  await started.promise;
  owner = { ...owner, generation: 2 };
  release.resolve(true);
  await assert.rejects(selecting, /owner changed/u);
  assert.equal(control.state().sharing, true);
  await control.stop();
});

test("browser takeover records the takeover reason before disconnect and revokes new actions", async () => {
  const page = makePage();
  let ownerCalls = 0;
  const owner = { kind: "pack" as const, id: "takeover-reason", generation: 1, packScopeKey: "pack:takeover-reason" };
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => { ownerCalls += 1; },
    connect: async () => makeBrowser([page.page]).browser,
  });
  await control.share(browserId, true);
  const causes: string[] = [];
  let stopped = false;
  const stop = control.stop.bind(control);
  control.stop = async (reason) => {
    stopped = true;
    await stop(reason);
  };

  await stopBrowserAfterAbort(control, async (cause) => {
    causes.push(cause);
    assert.equal(control.state().sharing, true);
    const result = await getTool(control, "browser_click")({ selector: "button" });
    assert.equal((result as { resultType?: string }).resultType, "failure");
  }, "browser-taken-over", "The author took control.");

  assert.deepEqual(causes, ["browser-taken-over"]);
  assert.equal(stopped, true);
  assert.equal(control.state().sharing, false);
  assert.equal(page.clicks, 0);
  assert.ok(ownerCalls >= 1);
});

test("browser snapshot reuses its compact cache and invalidates it after DOM change", async () => {
  const page = makePage();
  let captures = 0;
  let observerChanged: (() => void) | undefined;
  Object.assign(page.page, {
    exposeFunction: async (_name: string, callback: () => void) => {
      observerChanged = callback;
    },
    evaluate: async (callback: unknown) => {
      if (typeof callback === "function" && callback.toString().includes("MutationObserver")) {
        return undefined;
      }
      captures += 1;
      return {
        title: "Example",
        pageReady: true,
        rows: [{
          role: "button",
          text: "Continue",
          targetType: "click",
          selector: "#continue",
          fingerprint: "#continue\u001fbutton\u001f\u001f\u001f",
        }],
      };
    },
  });
  const owner = { kind: "pack" as const, id: "snapshot-cache", generation: 1 };
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => makeBrowser([page.page]).browser,
  });
  await control.share(browserId, true);

  const first = await control.captureBrowserElementSnapshot(owner);
  const cached = await control.captureBrowserElementSnapshot(owner);
  assert.equal(cached.documentKey, first.documentKey);
  assert.equal(captures, 1);
  assert.equal(observerChanged !== undefined, true);

  observerChanged?.();
  const refreshed = await control.captureBrowserElementSnapshot(owner);
  assert.equal(refreshed.revision, first.revision + 1);
  assert.equal(captures, 2);

  page.emitNavigation("https://example.test/next");
  const navigated = await control.captureBrowserElementSnapshot(owner);
  assert.equal(navigated.revision, refreshed.revision + 1);
  assert.equal(captures, 3);
  await control.stop();
});

test("BrowserOriginApprovalManager explains embedded frame access as one Pack decision", async () => {
  const manager = new BrowserOriginApprovalManager();
  const fakeWindow = Object.assign(new EventEmitter(), {
    id: 1,
    isDestroyed: () => false,
    webContents: { isDestroyed: () => false, send: () => {} },
  }) as unknown as Parameters<BrowserOriginApprovalManager["requestApproval"]>[0];
  const owner = {
    kind: "pack" as const,
    id: "frame-approval-text",
    generation: 1,
    packScopeKey: "pack:frame-approval-text",
  };
  const pending = manager.requestApproval(
    fakeWindow,
    "https://app.example.test",
    undefined,
    "pack",
    owner.packScopeKey,
    owner,
    {
      embeddingOrigin: "https://app.example.test",
      frameOrigins: ["https://one.frames.example", "https://two.frames.example"],
    },
  );
  await new Promise((resolve) => setTimeout(resolve, 20));
  const [decision] = manager.listDecisions(fakeWindow);
  assert.equal(
    decision?.question,
    "Allow the Pack agent to read and click inside embedded frames?",
  );
  assert.equal(
    decision?.reason,
    "https://app.example.test embeds content from " +
      "https://one.frames.example, https://two.frames.example. " +
      "Allow the Pack agent to read and click inside these frames?",
  );
  const [request] = manager.listPendingRequests(fakeWindow);
  assert.deepEqual(request?.frameOrigins, [
    "https://one.frames.example",
    "https://two.frames.example",
  ]);
  manager.cancelPendingForWindow(fakeWindow);
  await pending;
});

test("direct browser actions accept current element IDs and keep selector compatibility", async () => {
  const realBrowser = await chromium.launch({ headless: true });
  try {
    const page = await realBrowser.newPage({ viewport: { width: 800, height: 600 } });
    await page.route("https://example.test/**", (route) => route.fulfill({
      contentType: "text/html",
      body: "<!doctype html>",
    }));
    await page.goto("https://example.test/");
    await page.setContent(`<!doctype html><button id="go" value="original">Go</button>
      <input id="query" aria-label="Query">
      <a id="docs" href="#docs">Docs</a>
      <a id="resource-groups-hidden" aria-label="Resource groups" hidden href="#groups">Resource groups</a>
      <a id="resource-groups" aria-label="Resource groups" href="#groups">Resource groups</a>
      <select id="choice" aria-label="Choice"><option value="one">One</option><option value="two">Two</option></select>
      <footer id="footer" tabindex="0">Footer</footer>
      <iframe id="portal-content" srcdoc="<button id=&quot;inside-frame&quot; onclick=&quot;this.dataset.clicked='true'&quot;>Inside frame</button>"></iframe>`);
    const frameButton = page.frameLocator("#portal-content").locator("#inside-frame");
    await frameButton.waitFor();
    const owner = {
      kind: "pack" as const,
      id: "direct-element-id",
      generation: 1,
      packScopeKey: "pack:direct-element-id",
    };
    const control = new BrowserAgentControl({
      getTarget: () => ({ browserId, port: 43210 }),
      getOwnerToken: () => owner,
      onStateChanged: () => {},
      connect: async () => realBrowser,
    });
    await control.approvePackOrigin("https://example.test", owner.packScopeKey);
    await control.share(browserId, true);

    const idFor = async (text: string, targetType: string) => {
      const snapshotText = await getTool(control, "browser_snapshot")({}) as string;
      const snapshot = JSON.parse(snapshotText.slice(snapshotText.indexOf("{"))) as {
        elements: Array<{ id: string; text: string; targetType: string }>;
      };
      const element = snapshot.elements.find((item) => item.text === text && item.targetType === targetType);
      assert.ok(element, `Missing ${targetType} element ${text}`);
      return element.id;
    };

    assert.match(await getTool(control, "browser_click")({
      elementId: await idFor("Go", "click"),
    }) as string, /Clicked element/u);
    assert.match(await getTool(control, "browser_type")({
      elementId: await idFor("Query", "text"),
      text: "portal",
    }) as string, /Entered text/u);
    assert.equal(await page.locator("#query").inputValue(), "portal");
    assert.match(await getTool(control, "browser_hover")({
      elementId: await idFor("Docs", "click"),
    }) as string, /Hovered element/u);
    assert.match(await getTool(control, "browser_click")({
      target: 'link[name="Resource groups"]:visible',
    }) as string, /Clicked link/u);
    assert.match(await getTool(control, "browser_select")({
      elementId: await idFor("Choice", "select"),
      value: "two",
    }) as string, /Selected two/u);
    assert.match(await getTool(control, "browser_click")({
      elementId: await idFor("Inside frame", "click"),
    }) as string, /Clicked element/u);
    assert.equal(await frameButton.getAttribute("data-clicked"), "true");
    assert.match(await getTool(control, "browser_scroll_to_element")({
      elementId: await idFor("Footer", "click"),
    }) as string, /Scrolled element/u);
    const goBoxId = await idFor("Go", "click");
    const goBox = await control.captureElementBox(undefined, goBoxId);
    assert.ok(goBox.width > 0);
    await getTool(control, "browser_click")({ target: "#go" });
    assert.equal(await page.locator("#go").getAttribute("value"), "original");
  } finally {
    await realBrowser.close();
  }
});

test("snapshot batches and persists frame-origin approval without requesting it again", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  const directory = await makeTestDirectory(undefined, ".frame-approval-");
  t.after(() => fs.rm(directory.path, { recursive: true, force: true }));
  try {
    const page = await realBrowser.newPage({ viewport: { width: 800, height: 600 } });
    await page.route("https://app.portal.contoso.com/**", async (route) => route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><main><a href="#home">Home</a>
        <iframe src="https://blade.embedded.contoso.net/content"></iframe>
        <iframe src="https://forms.embedded.contoso.net/content"></iframe></main>`,
    }));
    await page.route("https://blade.embedded.contoso.net/**", async (route) => route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><button id="blade-action"
        onclick="this.dataset.clicked='true'">Open item</button>`,
    }));
    await page.route("https://forms.embedded.contoso.net/**", async (route) => route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><button>Open form</button>",
    }));
    await page.goto("https://app.portal.contoso.com/#view/items");
    const frameApprovalRequests: string[][] = [];
    const owner = {
      kind: "pack" as const,
      id: "cross-origin-frame",
      generation: 1,
      packScopeKey: "pack:cross-origin-frame",
    };
    const control = new BrowserAgentControl({
      getTarget: () => ({ browserId, port: 43210 }),
      getOwnerToken: () => owner,
      onStateChanged: () => {},
      connect: async () => realBrowser,
      userDataDirectory: directory.path,
      requestFrameOriginApproval: async ({ origins }) => {
        frameApprovalRequests.push(origins);
        return true;
      },
    });
    await control.approvePackOrigin("https://portal.contoso.com", owner.packScopeKey);
    await control.share(browserId, true);
    assert.equal(control.isCaptureFrameOriginAllowed(
      owner, "https://blade.embedded.contoso.net",
      "https://app.portal.contoso.com"), false);

    const snapshotText = await getPackTool(control, "browser_snapshot")({}) as string;
    const snapshot = JSON.parse(snapshotText.slice(snapshotText.indexOf("{"))) as {
      revision: number;
      elements: Array<{ id: string; text: string; frame?: string }>;
      skippedFrameCount?: number;
      skippedFrames?: Array<{ origin: string | null }>;
    };
    const bladeButton = snapshot.elements.find((item) => item.text === "Open item");
    assert.ok(bladeButton?.frame, JSON.stringify(snapshot));
    assert.deepEqual(frameApprovalRequests, [[
      "https://blade.embedded.contoso.net",
      "https://forms.embedded.contoso.net",
    ]]);
    assert.equal(snapshot.skippedFrameCount, undefined);
    const persisted = JSON.parse(await fs.readFile(
      path.join(directory.path, "permissions", "pack-source-approvals.json"),
      "utf8",
    )) as { approvals: Record<string, {
      frameOrigins?: string[]; frameOriginsBySource?: Record<string, string[]>;
    }> };
    const savedFrames = persisted.approvals[owner.packScopeKey];
    assert.ok(savedFrames);
    assert.deepEqual(savedFrames.frameOrigins, [
      "https://blade.embedded.contoso.net",
      "https://forms.embedded.contoso.net",
    ]);
    assert.deepEqual(
      savedFrames.frameOriginsBySource?.["https://portal.contoso.com"],
      savedFrames.frameOrigins,
    );
    const blade = page.frames().find((frame) =>
      frame.url().startsWith("https://blade.embedded.contoso.net/"));
    assert.ok(blade);
    await blade.locator("#blade-action").evaluate((element) => {
      element.textContent = "Open existing item";
    });
    await page.waitForTimeout(50);
    const refreshedText = await getPackTool(control, "browser_snapshot")({}) as string;
    const refreshed = JSON.parse(refreshedText.slice(refreshedText.indexOf("{"))) as {
      revision: number;
      elements: Array<{ id: string; text: string; frame?: string }>;
    };
    assert.ok(refreshed.revision > snapshot.revision);
    assert.equal(frameApprovalRequests.length, 1);
    const refreshedBladeButton = refreshed.elements.find((item) => item.text === "Open existing item");
    assert.ok(refreshedBladeButton);
    const actionSnapshot = await control.captureBrowserElementSnapshot(owner);
    await blade.locator("#blade-action").evaluate((element) => {
      element.setAttribute("data-frame-mutation", "unrelated");
    });
    await page.waitForTimeout(50);
    assert.match(await control.executeBrowserElementAction(
      actionSnapshot,
      { operation: "CLICK", targetId: refreshedBladeButton.id },
      owner,
      { requireActionApproval: true, isAutoApproveEnabled: () => true },
    ), /click completed on element/u);
    assert.equal(await blade.locator("#blade-action").getAttribute("data-clicked"), "true");
  } finally {
    await realBrowser.close();
  }
});

test("snapshot reports embedded frame origins when their batch approval is declined", async () => {
  const realBrowser = await chromium.launch({ headless: true });
  try {
    const page = await realBrowser.newPage();
    await page.route("https://portal.contoso.test/**", (route) => route.fulfill({
      contentType: "text/html",
      body: '<!doctype html><iframe src="https://ads.tracker.example/frame"></iframe>',
    }));
    await page.route("https://ads.tracker.example/**", (route) => route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><button>Third-party action</button>",
    }));
    await page.goto("https://portal.contoso.test/");
    const requested: string[][] = [];
    const owner = {
      kind: "pack" as const,
      id: "declined-frame",
      generation: 1,
      packScopeKey: "pack:declined-frame",
    };
    const control = new BrowserAgentControl({
      getTarget: () => ({ browserId, port: 43210 }),
      getOwnerToken: () => owner,
      onStateChanged: () => {},
      connect: async () => realBrowser,
      requestFrameOriginApproval: async ({ origins }) => {
        requested.push(origins);
        return false;
      },
    });
    await control.approvePackOrigin("https://portal.contoso.test", owner.packScopeKey);
    await control.share(browserId, true);
    const snapshotText = await getPackTool(control, "browser_snapshot")({}) as string;
    const snapshot = JSON.parse(snapshotText.slice(snapshotText.indexOf("{"))) as {
      skippedFrameCount?: number;
      skippedFrames?: Array<{ origin: string | null }>;
      frameApprovalsRequired?: string[];
      frameApprovalsDenied?: string[];
    };
    assert.deepEqual(requested, [["https://ads.tracker.example"]]);
    assert.equal(snapshot.skippedFrameCount, 1);
    assert.equal(snapshot.skippedFrames?.[0]?.origin, "https://ads.tracker.example");
    assert.equal(snapshot.frameApprovalsRequired, undefined);
    assert.deepEqual(snapshot.frameApprovalsDenied, ["https://ads.tracker.example"]);
    const secondText = await getPackTool(control, "browser_snapshot")({}) as string;
    const second = JSON.parse(secondText.slice(secondText.indexOf("{"))) as {
      frameApprovalsDenied?: string[];
      frameApprovalsRequired?: string[];
    };
    assert.equal(requested.length, 1);
    assert.deepEqual(second.frameApprovalsDenied, ["https://ads.tracker.example"]);
    assert.equal(second.frameApprovalsRequired, undefined);
  } finally {
    await realBrowser.close();
  }
});

test("executeBrowserElementAction preserves direct execution and enforces one-action approval for Decision-1", async () => {
  const realBrowser = await chromium.launch({ headless: true });
  try {
    const page = await realBrowser.newPage({ viewport: { width: 800, height: 600 } });
    await page.route("https://example.test/**", (route) => route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><html><body><h1>Example</h1></body></html>",
    }));
    await page.goto("https://example.test/");
    await page.setContent(`<!doctype html>
      <a id="get-delete-link" href="/delete?id=1" onclick="window.__getDeleteClicked = true">Delete Item</a>
      <a id="js-post-link" href="/overview" aria-current="page" onclick="window.__jsPostClicked = true; fetch('/api/mutate', { method: 'POST' })">Overview</a>
      <button id="fav-tab" role="tab" aria-selected="true">Favorites</button>
      <button id="deploy" onclick="window.__deployClicked = true">Deploy</button>
      <button id="icon-delete" onclick="window.__iconDeleteClicked = true"><svg width="16" height="16"></svg></button>
      <input id="autosave-input" aria-label="Name" oninput="window.__inputFired = true">
      <select id="autosave-select" aria-label="Tier" onchange="window.__selectChanged = true">
        <option value="free">Free</option>
        <option value="pro">Pro</option>
      </select>`);
    let currentOwner: { kind: "pack"; id: string; generation: number; packScopeKey: string } = {
      kind: "pack",
      id: "decision-safety",
      generation: 1,
      packScopeKey: "pack:decision-safety",
    };
    let nextApproval: "approve-once" | "skip" = "skip";
    let pendingApproval: {
      signal?: AbortSignal | undefined;
      onRequested?: (() => void) | undefined;
      resolve: (decision: { decision: "approve-once" | "skip" }) => void;
    } | null = null;
    const approvalRequests: Array<{
      controlLabel: string;
      action: string;
      inputKind: string;
      value?: string;
    }> = [];
    const control = new BrowserAgentControl({
      getTarget: () => ({ browserId, port: 43210 }),
      getOwnerToken: () => currentOwner,
      onStateChanged: () => {},
      connect: async () => ({
        contexts: () => realBrowser.contexts(),
        isConnected: () => realBrowser.isConnected(),
        close: async () => {},
        on: realBrowser.on.bind(realBrowser),
        off: realBrowser.off.bind(realBrowser),
      }) as unknown as Browser,
      requestOriginApproval: async ({ origin }) => origin === "https://example.test",
      requestComponentActionApproval: async (request) => {
        approvalRequests.push({
          controlLabel: request.componentAction.controlLabel,
          action: request.componentAction.action,
          inputKind: request.componentAction.inputKind,
          ...(request.componentAction.value !== undefined ? { value: request.componentAction.value } : {}),
        });
        if (pendingApproval) {
          const waiter = pendingApproval;
          waiter.signal = request.signal;
          return new Promise((resolve) => {
            waiter.resolve = resolve;
            waiter.onRequested?.();
          });
        }
        return { decision: nextApproval };
      },
    });
    await control.approvePackOrigin("https://example.test", currentOwner.packScopeKey);
    await control.share(browserId, true);

    const seen = await control.captureBrowserElementSnapshot(currentOwner);
    const waitForScroll = { start() {}, end() {} };
    for (const stale of [{ tabId: "other-tab" }, { documentKey: "old" }, { revision: seen.revision + 1 }]) {
      await assert.rejects(
        control.scrollBrowserPage("down", { ...seen, ...stale }, currentOwner, undefined, waitForScroll),
        /stale/u,
      );
    }
    assert.equal(approvalRequests.length, 0);
    const revoked = new AbortController();
    let requestScroll!: () => void;
    const scrollRequested = new Promise<void>(resolve => { requestScroll = resolve; });
    pendingApproval = { resolve: () => {}, onRequested: requestScroll };
    const scroll = control.scrollBrowserPage("down", seen, currentOwner, revoked.signal, waitForScroll);
    await scrollRequested;
    revoked.abort();
    pendingApproval.resolve({ decision: "approve-once" });
    await assert.rejects(scroll, /blocked|stopped/u);
    pendingApproval = null;
    approvalRequests.length = 0;
    const getDeleteLink = seen.elements.find((e) => e.text.includes("Delete Item"))!;
    const jsPostLink = seen.elements.find((e) => e.text.includes("Overview"))!;
    const favTab = seen.elements.find((e) => e.text.includes("Favorites"))!;
    assert.equal(favTab.selected, true);
    assert.equal(jsPostLink.current, "page");
    const deploy = seen.elements.find((e) => e.text.includes("Deploy"))!;
    const iconBtn = seen.elements.find((e) => e.role === "button" && !e.text.includes("Deploy"))!;
    const inputEl = seen.elements.find((e) => e.targetType === "text")!;
    const optionEl = seen.elements.find((e) => e.targetType === "option" && e.optionValue === "pro")!;

    // When requireActionApproval is true and author skips, none of the actions run
    // AND sharing is revoked so a follow-up browser_click cannot retry the denied action.
    const clickTool = getTool(control, "browser_click");
    nextApproval = "skip";
    await assert.rejects(
      control.executeBrowserElementAction(
        seen,
        { operation: "CLICK" as const, targetId: deploy.id },
        currentOwner,
        { requireActionApproval: true },
      ),
      /author skipped/u,
    );
    const directClickResult = await clickTool({ target: "#deploy" }) as {
      resultType?: string;
      textResultForLlm?: string;
    };
    assert.equal(directClickResult.resultType, "failure");
    assert.match(directClickResult.textResultForLlm ?? "", /not sharing (?:a|this) browser page/u);

    // Author can later explicitly re-share to authorize a new run.
    await control.share(browserId, true);
    const reSharedSeen = await control.captureBrowserElementSnapshot(currentOwner);
    const getDeleteLink2 = reSharedSeen.elements.find((e) => e.text.includes("Delete Item"))!;
    const jsPostLink2 = reSharedSeen.elements.find((e) => e.text.includes("Overview"))!;
    const deploy2 = reSharedSeen.elements.find((e) => e.text.includes("Deploy"))!;
    const iconBtn2 = reSharedSeen.elements.find((e) => e.role === "button" && !e.text.includes("Deploy"))!;
    const inputEl2 = reSharedSeen.elements.find((e) => e.targetType === "text")!;
    const optionEl2 = reSharedSeen.elements.find((e) => e.targetType === "option" && e.optionValue === "pro")!;

    for (const action of [
      { operation: "CLICK" as const, targetId: getDeleteLink2.id },
      { operation: "CLICK" as const, targetId: jsPostLink2.id },
      { operation: "CLICK" as const, targetId: deploy2.id },
      { operation: "CLICK" as const, targetId: iconBtn2.id },
      { operation: "TYPE_TEXT" as const, targetId: inputEl2.id, text: "prod" },
      { operation: "SELECT" as const, targetId: optionEl2.id },
    ]) {
      await control.share(browserId, true);
      const freshSeen = await control.captureBrowserElementSnapshot(currentOwner);
      const freshTarget = action.operation === "TYPE_TEXT"
        ? freshSeen.elements.find((e) => e.targetType === "text")!
        : action.operation === "SELECT"
          ? freshSeen.elements.find((e) => e.targetType === "option" && e.optionValue === "pro")!
          : freshSeen.elements.find((e) => e.id === action.targetId)!;
      await assert.rejects(
        control.executeBrowserElementAction(
          freshSeen,
          { ...action, targetId: freshTarget.id },
          currentOwner,
          { requireActionApproval: true },
        ),
        /author skipped/u,
      );
    }
    await control.share(browserId, true);
    const finalSeen = await control.captureBrowserElementSnapshot(currentOwner);
    const finalInput = finalSeen.elements.find((e) => e.targetType === "text")!;
    assert.equal(approvalRequests.length, 7);
    assert.equal(approvalRequests[5]!.action, "type");
    assert.equal(approvalRequests[5]!.inputKind, "type");
    assert.equal(approvalRequests[5]!.value, "prod");
    assert.equal(approvalRequests[6]!.action, "select");
    assert.equal(approvalRequests[6]!.inputKind, "select");
    assert.equal(approvalRequests[6]!.value, "pro");

    // Overlong TYPE_TEXT (>400 chars) is denied before prompting.
    await assert.rejects(
      control.executeBrowserElementAction(
        finalSeen,
        { operation: "TYPE_TEXT", targetId: finalInput.id, text: "x".repeat(401) },
        currentOwner,
        { requireActionApproval: true },
      ),
      /too long to display/u,
    );
    assert.equal(approvalRequests.length, 7);

    const flagsBeforeApproval = await page.evaluate(() => {
      const w = window as unknown as Record<string, boolean | undefined>;
      return {
        getDelete: Boolean(w.__getDeleteClicked),
        jsPost: Boolean(w.__jsPostClicked),
        deploy: Boolean(w.__deployClicked),
        iconDelete: Boolean(w.__iconDeleteClicked),
        input: Boolean(w.__inputFired),
        select: Boolean(w.__selectChanged),
      };
    });
    assert.deepEqual(flagsBeforeApproval, {
      getDelete: false,
      jsPost: false,
      deploy: false,
      iconDelete: false,
      input: false,
      select: false,
    });

    // When author approves once through requestComponentActionApproval, explorePackBrowser executes it.
    nextApproval = "approve-once";
    const { explorePackBrowser } = await import("../src/main/pack-browser-explore.js");
    let exploreCalls = 0;
    const approvedExplore = await explorePackBrowser({
      goal: 'Enter "prod" in Name',
      mode: "active",
      control: {
        captureBrowserElementSnapshot: () => control.captureBrowserElementSnapshot(currentOwner),
        executeBrowserElementAction: (s, a) =>
          control.executeBrowserElementAction(s, a, currentOwner, { requireActionApproval: true }),
      },
      generateText: async () => "prod",
      client: {
        decide: async () => {
          exploreCalls += 1;
          return exploreCalls === 1
            ? {
                model: "decision-1",
                usage: {},
                answers: {
                  operation: { probabilities: { TYPE_TEXT: 0.95 }, choice: "TYPE_TEXT" },
                  typeTarget: { probabilities: { [inputEl.id]: 0.95 }, choice: inputEl.id },
                },
              }
            : {
                model: "decision-1",
                usage: {},
                answers: { operation: { probabilities: { DONE: 0.95 }, choice: "DONE" } },
              };
        },
      },
    });
    assert.equal(approvedExplore.acted, true);
    assert.equal(approvedExplore.stopped, "done");
    assert.equal(await page.evaluate(() => Boolean((window as unknown as { __inputFired?: boolean }).__inputFired)), true);

    // Approval after >15s of user wait time still works because the 15s deadline pauses during approval.
    let pausedClock = 1_000;
    const seenBeforePause = await control.captureBrowserElementSnapshot(currentOwner);
    const overviewLink = seenBeforePause.elements.find((e) => e.text.includes("Overview"))!;
    let markPausedRequested!: () => void;
    const pausedRequested = new Promise<void>((r) => { markPausedRequested = r; });
    pendingApproval = { resolve: () => {}, onRequested: markPausedRequested };
    let pauseStep = 0;
    const pausedExplorePromise = explorePackBrowser({
      goal: "Click Overview",
      mode: "active",
      now: () => pausedClock,
      control: {
        captureBrowserElementSnapshot: () => control.captureBrowserElementSnapshot(currentOwner),
        executeBrowserElementAction: (s, a, _owner, opts) =>
          control.executeBrowserElementAction(s, a, currentOwner, {
            requireActionApproval: true,
            ...(opts?.signal ? { signal: opts.signal } : {}),
            ...(opts?.isExpired ? { isExpired: opts.isExpired } : {}),
            ...(opts?.onApprovalWait ? { onApprovalWait: opts.onApprovalWait } : {}),
          }),
      },
      generateText: async () => "unused",
      client: {
        decide: async () => {
          pauseStep += 1;
          return pauseStep === 1
            ? {
                model: "decision-1",
                usage: {},
                answers: {
                  operation: { probabilities: { CLICK: 0.95 }, choice: "CLICK" },
                  clickTarget: { probabilities: { [overviewLink.id]: 0.95 }, choice: overviewLink.id },
                },
              }
            : {
                model: "decision-1",
                usage: {},
                answers: { operation: { probabilities: { DONE: 0.95 }, choice: "DONE" } },
              };
        },
      },
    });
    await pausedRequested;
    pausedClock += 60_000;
    pendingApproval.resolve({ decision: "approve-once" });
    const pausedResult = await pausedExplorePromise;
    assert.equal(pausedResult.acted, true, `pausedResult: ${JSON.stringify(pausedResult)}`);
    assert.equal(pausedResult.stopped, "done");
    pendingApproval = null;

    // Automated work outside approval wait still respects the 15-second deadline.
    let autoClock = 1_000;
    const autoTimeoutResult = await explorePackBrowser({
      goal: "Click Overview",
      mode: "active",
      now: () => autoClock,
      control: {
        captureBrowserElementSnapshot: () => control.captureBrowserElementSnapshot(currentOwner),
        executeBrowserElementAction: (s, a, _owner, opts) =>
          control.executeBrowserElementAction(s, a, currentOwner, {
            requireActionApproval: true,
            ...(opts?.signal ? { signal: opts.signal } : {}),
            ...(opts?.isExpired ? { isExpired: opts.isExpired } : {}),
            ...(opts?.onApprovalWait ? { onApprovalWait: opts.onApprovalWait } : {}),
          }),
      },
      generateText: async () => "unused",
      client: {
        decide: async () => {
          autoClock += 20_000;
          return {
            model: "decision-1",
            usage: {},
            answers: { operation: { probabilities: { DONE: 0.95 }, choice: "DONE" } },
          };
        },
      },
    });
    assert.equal(autoTimeoutResult.stopped, "timeout");
    assert.equal(autoTimeoutResult.acted, false);

    // Authorized Allow-all skips prompt, rejects in Plan mode, and rejects if Allow-all is revoked before mutation.
    await page.goto("https://example.test/");
    await page.setContent(`<!doctype html>
      <button id="safe-next" onclick="window.__safeNext = true">Next</button>
      <button id="icon-only" onclick="window.__iconOnly = true"><svg width="16" height="16"></svg></button>`);
    const policySeen = await control.captureBrowserElementSnapshot(currentOwner);
    const safeNext = policySeen.elements.find((e) => e.text.includes("Next"))!;
    const iconOnly = policySeen.elements.find((e) => e.role === "button" && !e.text.includes("Next"))!;
    const promptsBeforePolicy = approvalRequests.length;
    let allowAll = true;
    let planMode = true;
    await assert.rejects(
      control.executeBrowserElementAction(
        policySeen,
        { operation: "CLICK", targetId: safeNext.id },
        currentOwner,
        { requireActionApproval: true, isPlanMode: () => planMode, isAutoApproveEnabled: () => allowAll },
      ),
      /Plan mode is active/u,
    );
    planMode = false;
    await control.executeBrowserElementAction(
      policySeen,
      { operation: "CLICK", targetId: safeNext.id },
      currentOwner,
      { requireActionApproval: true, isPlanMode: () => planMode, isAutoApproveEnabled: () => allowAll },
    );
    assert.equal(approvalRequests.length, promptsBeforePolicy);
    assert.equal(await page.evaluate(() => Boolean((window as unknown as { __safeNext?: boolean }).__safeNext)), true);

    // Ask mode (Allow-all off) prompts on unlabeled/icon-only controls too.
    const policySeen2 = await control.captureBrowserElementSnapshot(currentOwner);
    const iconOnly2 = policySeen2.elements.find((e) => e.role === "button" && !e.text.includes("Next"))!;
    nextApproval = "skip";
    await assert.rejects(
      control.executeBrowserElementAction(
        policySeen2,
        { operation: "CLICK", targetId: iconOnly2.id },
        currentOwner,
        { requireActionApproval: true, isPlanMode: () => false, isAutoApproveEnabled: () => false },
      ),
      /author skipped/u,
    );
    assert.equal(approvalRequests.length, promptsBeforePolicy + 1);
    assert.equal(await page.evaluate(() => Boolean((window as unknown as { __iconOnly?: boolean }).__iconOnly)), false);
    await control.share(browserId, true);

    // Revoking Allow-all before mutation aborts execution.
    const policySeen3 = await control.captureBrowserElementSnapshot(currentOwner);
    const safeNext3 = policySeen3.elements.find((e) => e.text.includes("Next"))!;
    let allowAllRevoked = true;
    await assert.rejects(
      control.executeBrowserElementAction(
        policySeen3,
        { operation: "CLICK", targetId: safeNext3.id },
        currentOwner,
        {
          requireActionApproval: true,
          isPlanMode: () => false,
          isAutoApproveEnabled: () => {
            const current = allowAllRevoked;
            allowAllRevoked = false;
            return current;
          },
        },
      ),
      /Allow all was turned off/u,
    );

    // Deferred approval resolving after Stop (abort) causes zero mutations.
    const seenAfterPolicy = await control.captureBrowserElementSnapshot(currentOwner);
    const iconStop = seenAfterPolicy.elements.find((e) => e.role === "button" && !e.text.includes("Next"))!;
    const stopController = new AbortController();
    let markStopRequested!: () => void;
    const stopRequested = new Promise<void>((r) => { markStopRequested = r; });
    pendingApproval = { resolve: () => {}, onRequested: markStopRequested };
    const stopPromise = explorePackBrowser({
      goal: "Click icon",
      mode: "active",
      signal: stopController.signal,
      control: {
        captureBrowserElementSnapshot: () => control.captureBrowserElementSnapshot(currentOwner),
        executeBrowserElementAction: (s, a, _owner, opts) =>
          control.executeBrowserElementAction(s, a, currentOwner, {
            requireActionApproval: true,
            ...(opts?.signal ? { signal: opts.signal } : {}),
            ...(opts?.isExpired ? { isExpired: opts.isExpired } : {}),
            ...(opts?.onApprovalWait ? { onApprovalWait: opts.onApprovalWait } : {}),
          }),
      },
      generateText: async () => "unused",
      client: {
        decide: async () => ({
          model: "decision-1",
          usage: {},
          answers: {
            operation: { probabilities: { CLICK: 0.95 }, choice: "CLICK" },
            clickTarget: { probabilities: { [iconStop.id]: 0.95 }, choice: iconStop.id },
          },
        }),
      },
    });
    await stopRequested;
    stopController.abort();
    assert.equal(pendingApproval.signal?.aborted, true);
    pendingApproval.resolve({ decision: "approve-once" });
    const stoppedResult = await stopPromise;
    assert.equal(stoppedResult.stopped, "cancelled");
    assert.equal(stoppedResult.acted, false);
    assert.equal(await page.evaluate(() => Boolean((window as unknown as { __iconOnly?: boolean }).__iconOnly)), false);
    pendingApproval = null;

    // Owner change stops further exploration through real BrowserAgentControl.
    currentOwner = { ...currentOwner, generation: 2 };
    const afterOwnerChange = await explorePackBrowser({
      goal: "Observe after owner change",
      mode: "active",
      control: {
        captureBrowserElementSnapshot: () => control.captureBrowserElementSnapshot({ ...currentOwner, generation: 1 }),
        executeBrowserElementAction: (s, a) =>
          control.executeBrowserElementAction(s, a, { ...currentOwner, generation: 1 }, { requireActionApproval: true }),
      },
      generateText: async () => "unused",
      client: { decide: async () => ({ model: "decision-1", usage: {}, answers: { operation: { probabilities: { DONE: 0.95 }, choice: "DONE" } } }) },
    });
    assert.equal(afterOwnerChange.stopped, "error");
    assert.match(afterOwnerChange.message, /owner changed/u);

    // Takeover (stop sharing) stops exploration and scrolling through real BrowserAgentControl.
    await control.stop();
    await assert.rejects(control.scrollBrowserPage("up", seen, currentOwner), /not sharing a browser page/u);
    const afterTakeover = await explorePackBrowser({
      goal: "Continue after takeover",
      mode: "active",
      control: {
        captureBrowserElementSnapshot: () => control.captureBrowserElementSnapshot(currentOwner),
        executeBrowserElementAction: (s, a) =>
          control.executeBrowserElementAction(s, a, currentOwner, { requireActionApproval: true }),
      },
      generateText: async () => "unused",
      client: { decide: async () => ({ model: "decision-1", usage: {}, answers: { operation: { probabilities: { DONE: 0.95 }, choice: "DONE" } } }) },
    });
    assert.equal(afterTakeover.stopped, "error");
    assert.match(afterTakeover.message, /not sharing a browser page/u);
  } finally {
    await realBrowser.close();
  }
});

test("executeBrowserElementAction rechecks abort after showCursorAt for CLICK, TYPE_TEXT, and SELECT", async () => {
  const realBrowser = await chromium.launch({ headless: true });
  try {
    const page = await realBrowser.newPage({ viewport: { width: 800, height: 600 } });
    await page.route("https://example.test/**", (route) => route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><html><body><h1>Cursor Test</h1></body></html>",
    }));
    await page.goto("https://example.test/");
    await page.setContent(`<!doctype html>
      <button id="btn" onclick="window.__btnClicked = true">Continue</button>
      <input id="inp" aria-label="Name" oninput="window.__inpFired = true">
      <select id="sel" aria-label="Tier" onchange="window.__selChanged = true">
        <option value="free">Free</option>
        <option value="pro">Pro</option>
      </select>`);
    const owner = {
      kind: "pack" as const,
      id: "cursor-abort",
      generation: 1,
      packScopeKey: "pack:cursor-abort",
    };
    let activeAbort: AbortController | null = null;
    const control = new BrowserAgentControl({
      getTarget: () => ({ browserId, port: 43210 }),
      getOwnerToken: () => owner,
      onStateChanged: () => {},
      onCursorEvent: () => {
        activeAbort?.abort();
      },
      connect: async () => realBrowser,
      requestOriginApproval: async ({ origin }) => origin === "https://example.test",
    });
    await control.approvePackOrigin("https://example.test", owner.packScopeKey);
    await control.share(browserId, true);

    const seen = await control.captureBrowserElementSnapshot(owner);
    const btn = seen.elements.find((e) => e.text.includes("Continue"))!;
    const inp = seen.elements.find((e) => e.targetType === "text")!;
    const selOpt = seen.elements.find((e) => e.targetType === "option" && e.optionValue === "pro")!;

    for (const action of [
      { operation: "CLICK" as const, targetId: btn.id },
      { operation: "TYPE_TEXT" as const, targetId: inp.id, text: "hello" },
      { operation: "SELECT" as const, targetId: selOpt.id },
    ]) {
      activeAbort = new AbortController();
      await assert.rejects(
        control.executeBrowserElementAction(seen, action, owner, { signal: activeAbort.signal }),
        /request was stopped/u,
      );
    }

    const mutated = await page.evaluate(() => {
      const w = window as unknown as Record<string, boolean | undefined>;
      return Boolean(w.__btnClicked || w.__inpFired || w.__selChanged);
    });
    assert.equal(mutated, false);
  } finally {
    await realBrowser.close();
  }
});

test("BrowserOriginApprovalManager keeps componentAction.value in transient pending UI only and omits it from durable decision records", async () => {
  const manager = new BrowserOriginApprovalManager();
  const fakeWindow = Object.assign(new EventEmitter(), {
    id: 1,
    isDestroyed: () => false,
    webContents: { isDestroyed: () => false, send: () => {} },
  }) as unknown as Parameters<BrowserOriginApprovalManager["requestComponentActionApproval"]>[0];
  const recorded: Array<{ reason: string; state: string }> = [];
  manager.setOnChanged((record) => {
    if (record) recorded.push({ reason: record.reason, state: record.state });
  });

  const pending = manager.requestComponentActionApproval(
    fakeWindow,
    "https://example.test",
    {
      site: "https://example.test",
      controlLabel: "Tenant Input",
      action: "type",
      inputKind: "type",
      value: "sensitive-user-input",
      reason: "Decision-1 proposed TYPE_TEXT on observed element 2.",
    },
    undefined,
    "pack",
    "pack:test",
  );
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(manager.listPendingRequests(fakeWindow).length, 1);

  const pendingUi = manager.listPendingRequests(fakeWindow);
  assert.equal(pendingUi.length, 1);
  assert.equal(pendingUi[0]!.componentAction?.value, "sensitive-user-input");

  const pendingRecords = manager.listDecisions(fakeWindow);
  assert.equal(pendingRecords.length, 1);
  assert.equal(pendingRecords[0]!.reason.includes("sensitive-user-input"), false);
  assert.equal(
    pendingRecords[0]!.actions.some((action) => action.id === "approve-once"),
    false,
  );
  assert.throws(
    () => manager.resolveFromDecision(
      fakeWindow,
      pendingUi[0]!.requestId,
      "pack:test",
      1,
      "approve-once",
    ),
    /where its value is shown/u,
  );

  manager.resolve(fakeWindow, pendingUi[0]!.requestId, { choice: "approve-once" });
  assert.deepEqual(await pending, { decision: "approve-once" });

  assert.equal(manager.listPendingRequests(fakeWindow).length, 0);
  const settledRecords = manager.listDecisions(fakeWindow);
  assert.equal(settledRecords.length, 1);
  assert.equal(settledRecords[0]!.reason.includes("sensitive-user-input"), false);
  assert.equal(recorded.some((entry) => entry.reason.includes("sensitive-user-input")), false);
});

test("capture element boxes support visible CSS selectors in readable frames", async () => {
  const realBrowser = await chromium.launch({ headless: true });
  try {
    const page = await realBrowser.newPage({ viewport: { width: 800, height: 600 } });
    await page.route("https://example.test/**", (route) => route.fulfill({
      contentType: "text/html",
      body: `<iframe id="portal-content"
        srcdoc="<iframe id='blade'
          srcdoc=&quot;<button name='Apply'>Apply</button>&quot;
          style='position:absolute;left:40px;top:30px;width:220px;height:140px'></iframe>"
        style="position:absolute;left:100px;top:80px;width:300px;height:200px"></iframe>`,
    }));
    await page.goto("https://example.test/");
    const apply = page.frameLocator("#portal-content")
      .frameLocator("#blade")
      .getByRole("button", { name: "Apply" });
    await apply.waitFor();
    const owner = {
      kind: "pack" as const,
      id: "framed-element-box",
      generation: 1,
      packScopeKey: "pack:framed-element-box",
    };
    const control = new BrowserAgentControl({
      getTarget: () => ({ browserId, port: 43210 }),
      getOwnerToken: () => owner,
      onStateChanged: () => {},
      connect: async () => realBrowser,
    });

    await control.approvePackOrigin("https://example.test", owner.packScopeKey);
    await control.share(browserId, true);

    const box = await control.captureElementBox('button[name="Apply"]:visible');
    assert.deepEqual(box, await apply.boundingBox());
  } finally {
    await realBrowser.close();
  }
});

test("snapshot selectors are safe direct IDs and a profile change invalidates only the old numbered target", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
    await page.route("https://example.test/**", (route) => route.fulfill({
      contentType: "text/html", body: `<!doctype html><button id="go">Go</button>
        <button id="tenant-123">Private</button><button id="resource-abc">Private resource</button>
        <button id="12345678-1234-1234-1234-123456789abc">GUID</button><button>Positional</button>`,
    }));
    await page.goto("https://example.test/");
    const owner = { kind: "pack" as const, id: "safe-selector", generation: 1, packScopeKey: "pack:safe-selector" };
    const control = new BrowserAgentControl({
      getTarget: () => ({ browserId, port: 43210 }), getOwnerToken: () => owner,
      onStateChanged: () => {}, connect: async () => browser,
    });
    await control.approvePackOrigin("https://example.test", owner.packScopeKey);
    await control.share(browserId, true);
    const snapshot = await control.captureBrowserElementSnapshot(owner);
    const go = snapshot.elements.find((item) => item.text === "Go")!;
    assert.equal(go.selector, "#go");
    assert.equal(snapshot.elements.find((item) => item.text === "Positional")?.selector, undefined);
    assert.equal(snapshot.elements.filter((item) => item.text.startsWith("Private") || item.text === "GUID")
      .every((item) => item.selector === undefined), true);
    const restore = await control.applyCaptureProfile({ profileId: "narrow", width: 400, height: 400, uiScale: 100 });
    await page.locator("#go").evaluate((element) => element.setAttribute("name", "changed"));
    await assert.rejects(control.captureElementBox(undefined, go.id), /stale|current browser_snapshot/u);
    assert.ok((await control.captureElementBox(go.selector)).width > 0);
    await restore();
  } finally { await browser.close(); }
});

test("direct browser actions reject stale element IDs instead of reinterpreting them", async () => {
  const realBrowser = await chromium.launch({ headless: true });
  try {
    const page = await realBrowser.newPage({ viewport: { width: 800, height: 600 } });
    await page.route("https://example.test/**", (route) => route.fulfill({
      contentType: "text/html",
      body: "<!doctype html>",
    }));
    await page.goto("https://example.test/");
    await page.setContent(`<button id="go" name="original">Go</button>`);
    const control = new BrowserAgentControl({
      getTarget: () => ({ browserId, port: 43210 }),
      onStateChanged: () => {},
      connect: async () => realBrowser,
    });
    await control.share(browserId, true);
    const snapshotText = await getTool(control, "browser_snapshot")({}) as string;
    const snapshot = JSON.parse(snapshotText.slice(snapshotText.indexOf("{"))) as {
      elements: Array<{ id: string; text: string }>;
    };
    const elementId = snapshot.elements.find((item) => item.text === "Go")?.id;
    assert.ok(elementId);
    await page.locator("#go").evaluate((element) => element.setAttribute("name", "changed"));

    const stale = await getTool(control, "browser_click")({ elementId }) as {
      resultType: string;
      textResultForLlm: string;
    };
    assert.equal(stale.resultType, "failure");
    assert.match(stale.textResultForLlm, /stale|current browser_snapshot/u);
    const recovery = JSON.parse(stale.textResultForLlm);
    assert.equal(recovery.snapshot.elements[0]?.id, elementId);
    assert.match(recovery.nextStep, /current snapshot/u);

    const selector = await getTool(control, "browser_click")({ target: "#go" }) as string;
    assert.match(selector, /Clicked #go/u);
  } finally {
    await realBrowser.close();
  }
});

test("direct browser actions reject a reused element ID after the full page address changes", async () => {
  const realBrowser = await chromium.launch({ headless: true });
  try {
    const page = await realBrowser.newPage({ viewport: { width: 800, height: 600 } });
    await page.route("https://example.test/**", (route) => route.fulfill({
      contentType: "text/html",
      body: "<!doctype html>",
    }));
    await page.goto("https://example.test/old");
    await page.setContent(`<button id="old">Old action</button>
      <script>window.actionCount = 0; window.addEventListener("click", () => window.actionCount++)</script>`);
    const control = new BrowserAgentControl({
      getTarget: () => ({ browserId, port: 43210 }),
      onStateChanged: () => {},
      connect: async () => realBrowser,
    });
    await control.share(browserId, true);
    const beforeText = await getTool(control, "browser_snapshot")({}) as string;
    const before = JSON.parse(beforeText.slice(beforeText.indexOf("{"))) as {
      elements: Array<{ id: string; text: string }>;
    };
    const oldId = before.elements.find((item) => item.text === "Old action")?.id;
    assert.ok(oldId);
    await page.evaluate(`(() => {
      globalThis.__demoCreatorSnapshotObserver?.disconnect();
      globalThis.__demoCreatorSnapshotChanged = () => {};
    })()`);

    await page.evaluate(() => {
      history.replaceState({}, "", "/new");
      document.querySelector("#old")!.outerHTML = `<button id="new">New action</button>`;
    });
    const result = await getTool(control, "browser_click")({ elementId: oldId }) as {
      resultType: string;
      textResultForLlm: string;
    };
    assert.equal(result.resultType, "failure");
    assert.match(result.textResultForLlm, /stale|browser_snapshot/u);
    assert.equal(await page.evaluate(() => (window as unknown as { actionCount: number }).actionCount), 0);
  } finally {
    await realBrowser.close();
  }
});

test("component capture rejects a reused element ID after the page changes", async () => {
  const realBrowser = await chromium.launch({ headless: true });
  try {
    const page = await realBrowser.newPage({ viewport: { width: 800, height: 600 } });
    await page.route("https://example.test/**", (route) => route.fulfill({
      contentType: "text/html",
      body: "<!doctype html>",
    }));
    await page.goto("https://example.test/old");
    await page.setContent(`<section id="old"><button>Old action</button></section>`);
    const owner = {
      kind: "pack" as const,
      id: "component-stale-id",
      generation: 1,
      packScopeKey: "pack:component-stale-id",
    };
    const control = new BrowserAgentControl({
      getTarget: () => ({ browserId, port: 43210 }),
      getOwnerToken: () => owner,
      onStateChanged: () => {},
      connect: async () => realBrowser,
    });
    await control.approvePackOrigin("https://example.test", owner.packScopeKey);
    await control.share(browserId, true);
    const snapshotText = await getPackTool(control, "browser_snapshot")({}) as string;
    const snapshot = JSON.parse(snapshotText.slice(snapshotText.indexOf("{"))) as {
      elements: Array<{ id: string; text: string }>;
    };
    const oldId = snapshot.elements.find((item) => item.text === "Old action")?.id;
    assert.ok(oldId);
    await page.evaluate(`(() => {
      globalThis.__demoCreatorSnapshotObserver?.disconnect();
      globalThis.__demoCreatorSnapshotChanged = () => {};
      history.replaceState({}, "", "/new");
      document.querySelector("#old").outerHTML =
        '<section id="new"><button>New action</button></section>';
    })()`);

    const result = await getPackTool(control, "browser_component_styles")({
      elementId: oldId,
    }) as { resultType: string; textResultForLlm: string };
    assert.equal(result.resultType, "failure");
    assert.match(result.textResultForLlm, /stale|browser_snapshot/u);
  } finally {
    await realBrowser.close();
  }
});

test("direct browser actions reject option IDs and direct the caller to the select ID", async () => {
  const realBrowser = await chromium.launch({ headless: true });
  try {
    const page = await realBrowser.newPage({ viewport: { width: 800, height: 600 } });
    await page.route("https://example.test/**", (route) => route.fulfill({
      contentType: "text/html",
      body: "<!doctype html>",
    }));
    await page.goto("https://example.test/");
    await page.setContent(`<select id="choice" aria-label="Choice">
      <option value="one">One</option><option value="two">Two</option>
    </select>`);
    const control = new BrowserAgentControl({
      getTarget: () => ({ browserId, port: 43210 }),
      onStateChanged: () => {},
      connect: async () => realBrowser,
    });
    await control.share(browserId, true);
    const snapshotText = await getTool(control, "browser_snapshot")({}) as string;
    const snapshot = JSON.parse(snapshotText.slice(snapshotText.indexOf("{"))) as {
      elements: Array<{ id: string; text: string; targetType: string; selectId?: string }>;
    };
    const option = snapshot.elements.find((item) => item.text === "One");
    assert.ok(option);
    const result = await getTool(control, "browser_select")({
      elementId: option.id,
      value: option.text,
    }) as { resultType: string; textResultForLlm: string };
    assert.equal(result.resultType, "failure");
    assert.match(result.textResultForLlm, /option[\s\S]*browser_select with elementId 1[\s\S]*option value/u);
    assert.ok(option.selectId);
  } finally {
    await realBrowser.close();
  }
});

test("browser tool deadline returns failure and clears the active action", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const page = makePage();
  Object.assign(page.page, {
    locator: () => ({
      ariaSnapshot: () => new Promise<string>(() => {}),
    }),
  });
  const { control, states } = makeControl({ pages: [page.page] });
  await control.share(browserId, true);
  const snapshot = getTool(control, "browser_snapshot");
  const pending = snapshot({}) as Promise<{
    textResultForLlm: string;
    resultType: string;
  }>;
  await Promise.resolve();
  assert.ok(states.some((state) => state.action?.label === "Agent is inspecting the page"));

  t.mock.timers.tick(60_000);
  const result = await pending;
  assert.equal(result.resultType, "failure");
  assert.match(result.textResultForLlm, /browser_snapshot.*timed out after 60 seconds/u);
  assert.equal(control.state().action, null);
  await control.stop();
});

test("browser component CSS protocol timeout does not invalidate healthy sharing", async () => {
  const page = makePage();
  let healthProbes = 0;
  let protocolAttempts = 0;
  Object.assign(page.page, {
    evaluate: async () => {
      healthProbes += 1;
      return 1;
    },
    locator: () => ({
      count: async () => 1,
      evaluate: async (_callback: unknown, argument?: { token: string }) => {
        if (!argument) throw new Error("The CSS.enable browser protocol command timed out.");
        return {
          count: 1,
          outline: {},
          motion: [{ animationName: "none", transition: "" }],
        };
      },
    }),
    context: () => ({
      newCDPSession: async () => {
        protocolAttempts += 1;
        throw new Error("The CSS.enable browser protocol command timed out.");
      },
    }),
  });
  const owner = { kind: "pack" as const, id: "css-protocol-timeout", generation: 1 };
  const shared = makeBrowser([page.page]);
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => shared.browser,
  });
  await control.share(browserId, true);

  const setupAttempts = protocolAttempts;
  const result = await getPackTool(control, "browser_component_css")({
    selector: "#component",
  }) as string;

  assert.match(result, /stylesheetRulesUnavailable/u);
  assert.equal(protocolAttempts - setupAttempts, 1);
  assert.equal(healthProbes, 0);
  assert.equal(shared.closeCount, 0);
  assert.equal(control.state().sharing, true);
  await control.stop();
});

test("browser component timeout keeps sharing when the browser is connected and the page is busy", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const page = makePage();
  let healthProbes = 0;
  let invalidations = 0;
  let stopCount = 0;
  const captureStarted = deferred<void>();
  const captureWork = deferred<number>();
  Object.assign(page.page, {
    locator: () => ({
      count: () => {
        captureStarted.resolve();
        return captureWork.promise;
      },
    }),
    evaluate: async () => {
      healthProbes += 1;
      return await new Promise<never>(() => {});
    },
  });
  const owner = { kind: "pack" as const, id: "css-timeout", generation: 1 };
  const { browser } = makeBrowser([page.page]);
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => browser,
  });
  await control.share(browserId, true);
  (control as unknown as {
    invalidateConnection(browserId: string, reason: string, toolName?: string): Promise<void>;
  }).invalidateConnection = async () => { invalidations += 1; };
  const originalStop = control.stop.bind(control);
  control.stop = async (reason) => {
    stopCount += 1;
    await originalStop(reason);
  };
  const css = getPackTool(control, "browser_component_css");
  const pending = css({ selector: "#component" }) as Promise<{
    textResultForLlm: string;
    resultType: string;
  }>;
  await captureStarted.promise;

  t.mock.timers.tick(90_000);
  const result = await pending;
  assert.equal(result.resultType, "failure");
  assert.equal(
    result.textResultForLlm,
    "The page took too long to respond. Wait a few seconds and retry the capture.",
  );
  assert.equal(healthProbes, 0);
  assert.equal(invalidations, 0);
  assert.equal(control.state().sharing, true);
  assert.equal(control.state().browserId, browserId);
  assert.equal(control["browser"], browser);
  captureWork.resolve(0);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(stopCount, 0);
  assert.equal(control.state().sharing, true);
  await control.stop();
});

test("Pack capture timeout ignores a later SDK tool invocation abort", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const page = makePage();
  const runController = new AbortController();
  const invocationController = new AbortController();
  const captureStarted = deferred<void>();
  const captureWork = deferred<number>();
  Object.assign(page.page, {
    locator: () => ({
      count: () => {
        captureStarted.resolve();
        return captureWork.promise;
      },
    }),
  });
  const owner = { kind: "pack" as const, id: "capture-invocation-abort", generation: 1 };
  const { browser } = makeBrowser([page.page]);
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    getRequestSignal: () => runController.signal,
    onStateChanged: () => {},
    connect: async () => browser,
  });
  await control.share(browserId, true);
  let stopCount = 0;
  const originalStop = control.stop.bind(control);
  control.stop = async (reason) => {
    stopCount += 1;
    await originalStop(reason);
  };
  const tool = control.packTools().find((item) => item.name === "browser_component_css");
  assert.ok(tool);
  assert.ok(tool.handler);

  const pending = tool.handler!({ selector: "#component" }, {
    sessionId: "session",
    toolCallId: "call",
    toolName: "browser_component_css",
    arguments: {},
    signal: invocationController.signal,
  }) as Promise<{ textResultForLlm: string; resultType: string }>;
  await captureStarted.promise;
  t.mock.timers.tick(15_000);
  assert.equal((await pending).resultType, "failure");

  invocationController.abort();
  captureWork.resolve(0);
  await new Promise<void>((resolve) => setImmediate(resolve));

  assert.equal(stopCount, 0);
  assert.equal(control.state().sharing, true);
  assert.equal(control.state().browserId, browserId);
  await control.stop();
});

test("browser component timeout invalidates sharing when the browser is disconnected", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const page = makePage();
  let healthProbes = 0;
  let invalidations = 0;
  const captureStarted = deferred<void>();
  Object.assign(page.page, {
    locator: () => ({
      count: () => {
        captureStarted.resolve();
        return new Promise<number>(() => {});
      },
    }),
    evaluate: async () => {
      healthProbes += 1;
      return 1;
    },
  });
  const owner = { kind: "pack" as const, id: "css-dead-timeout", generation: 1 };
  const shared = makeBrowser([page.page]);
  const events: Array<Record<string, unknown>> = [];
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    onConnectionEvent: (event) => events.push(event),
    connect: async () => shared.browser,
  });
  await control.share(browserId, true);
  const originalInvalidate = (control as unknown as {
    invalidateConnection(browserId: string, reason: string, toolName?: string): Promise<void>;
  }).invalidateConnection.bind(control);
  (control as unknown as {
    invalidateConnection(browserId: string, reason: string, toolName?: string): Promise<void>;
  }).invalidateConnection = async (targetBrowserId, reason, toolName) => {
    invalidations += 1;
    await originalInvalidate(targetBrowserId, reason, toolName);
  };
  shared.browser.isConnected = () => false;

  const pending = getPackTool(control, "browser_component_css")({
    selector: "#component",
  }) as Promise<{ textResultForLlm: string; resultType: string }>;
  await captureStarted.promise;
  t.mock.timers.tick(90_000);
  const result = await pending;

  assert.equal(result.resultType, "failure");
  assert.match(result.textResultForLlm, /The page took too long to respond/u);
  assert.equal(healthProbes, 0);
  assert.equal(invalidations, 1);
  assert.equal(shared.closeCount, 1);
  assert.equal(control.state().sharing, false);
  const invalidationEvent = events.find((event) =>
    event.event === "connection-closed" &&
    event.reason === "The shared browser protocol connection stalled.");
  assert.equal(invalidationEvent?.connectionConnected, false);
  assert.equal(invalidationEvent?.toolName, "browser_component_css");
  await control.stop();
});

test("browser component timeout waits for load and network quiet before starting the capture timer", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const page = makePage();
  let captureStarted = false;
  let releaseLoad!: () => void;
  const load = new Promise<void>((resolve) => { releaseLoad = resolve; });
  const waitStates: string[] = [];
  Object.assign(page.page, {
    waitForLoadState: async (state: string) => {
      waitStates.push(state);
      if (state === "load") await load;
    },
    locator: () => ({
      count: async () => {
        captureStarted = true;
        return 0;
      },
    }),
  });
  const owner = { kind: "pack" as const, id: "capture-ready-wait", generation: 1 };
  const { browser } = makeBrowser([page.page]);
  const packControl = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => browser,
  });
  await packControl.share(browserId, true);

  const pending = getPackTool(packControl, "browser_component_css")({
    selector: "#component",
  }) as Promise<unknown>;
  await new Promise<void>((resolve) => setImmediate(resolve));
  t.mock.timers.tick(20_000);
  assert.equal(captureStarted, false);
  releaseLoad();
  await Promise.resolve();
  await Promise.resolve();
  t.mock.timers.tick(5_000);
  await pending;

  assert.deepEqual(waitStates, ["load", "networkidle"]);
  assert.equal(captureStarted, true);
  await packControl.stop();
});

test("cancelled Pack capture request stops browser sharing", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const page = makePage();
  const controller = new AbortController();
  let stopCount = 0;
  const captureStarted = deferred<void>();
  const stopFinished = deferred<void>();
  Object.assign(page.page, {
    locator: () => ({
      count: () => {
        captureStarted.resolve();
        return new Promise<number>((resolve) => {
          controller.signal.addEventListener("abort", () => resolve(0), { once: true });
        });
      },
    }),
  });
  const owner = { kind: "pack" as const, id: "capture-request-cancel", generation: 1 };
  const { browser } = makeBrowser([page.page]);
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    getRequestSignal: () => controller.signal,
    onStateChanged: () => {},
    connect: async () => browser,
  });
  await control.share(browserId, true);
  const originalStop = control.stop.bind(control);
  control.stop = async (reason) => {
    stopCount += 1;
    await originalStop(reason);
    stopFinished.resolve();
  };

  const pending = getPackTool(control, "browser_component_css")({
    selector: "#component",
  }) as Promise<{ textResultForLlm: string; resultType: string }>;
  await captureStarted.promise;
  controller.abort();
  const result = await pending;
  await stopFinished.promise;

  assert.equal(result.resultType, "failure");
  assert.equal(control.state().sharing, false);
  assert.ok(stopCount >= 1);
});

test("browser component calls on the same page run sequentially", async () => {
  const page = makePage();
  const first = deferred<number>();
  let runs = 0;
  let active = 0;
  let maximumActive = 0;
  Object.assign(page.page, {
    locator: () => ({
      count: async () => {
        const run = ++runs;
        active += 1;
        maximumActive = Math.max(maximumActive, active);
        try {
          return run === 1 ? await first.promise : 0;
        } finally {
          active -= 1;
        }
      },
    }),
  });
  const owner = { kind: "pack" as const, id: "serialized-components", generation: 1 };
  const sharedControl = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => makeBrowser([page.page]).browser,
    encodeViewportImage: (png) => png,
  });
  await sharedControl.share(browserId, true);

  const styles = getPackTool(sharedControl, "browser_component_styles");
  const screenshot = getPackTool(sharedControl, "browser_screenshot");
  const one = styles({ selector: "#one" });
  const two = styles({ selector: "#two" });
  const image = screenshot({});
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(runs, 1);
  assert.equal(maximumActive, 1);
  assert.equal(page.screenshots, 0);
  first.resolve(0);
  await Promise.all([one, two, image]);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(runs, 2);
  assert.equal(maximumActive, 1);
  assert.equal(page.screenshots, 1);
  await sharedControl.stop();
});

test("attach target waits for navigation and retries CDP before discarding", async () => {
  let pending = true;
  let attempts = 0;
  let discarded = 0;
  const browser = makeBrowser([makePage().page]).browser;
  const target = { browserId: secondBrowserId, port: 54202 };
  const control = new BrowserAgentControl({
    getTarget: () => target,
    isTargetNavigationPending: () => pending,
    onStateChanged: () => {},
    connect: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("CDP endpoint unavailable");
      return browser;
    },
  });

  const attached = control.attachTarget({
    browserId: secondBrowserId,
    port: 54202,
    discard: async () => { discarded += 1; },
  });
  await new Promise<void>((resolve) => setTimeout(resolve, 25));
  assert.equal(attempts, 0);
  pending = false;
  await attached;
  assert.equal(attempts, 2);
  assert.equal(discarded, 0);
  await control.stop();
});

test("attach target discards a broken endpoint after both CDP attempts fail", async () => {
  let discarded = 0;
  let attempts = 0;
  const control = new BrowserAgentControl({
    getTarget: () => null,
    onStateChanged: () => {},
    connect: async () => {
      attempts += 1;
      throw new Error("CDP endpoint unavailable");
    },
  });

  await assert.rejects(
    control.attachTarget({
      browserId: secondBrowserId,
      port: 54202,
      discard: async () => { discarded += 1; },
    }),
    /CDP endpoint unavailable/u,
  );
  assert.equal(attempts, 2);
  assert.equal(discarded, 1);
});

test("share records a redacted diagnostic when the CDP connection fails", async () => {
  const events: Array<Record<string, unknown>> = [];
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    onStateChanged: () => {},
    connect: async () => {
      throw new Error("CDP failed at https://example.test/?token=secret");
    },
    onConnectionEvent: (event) => events.push(event),
  });

  await assert.rejects(
    control.share(browserId, true),
    /The agent could not connect to the browser\. CDP failed/u,
  );
  assert.equal(events.length, 1);
  assert.equal(events[0]?.event, "share-failed");
  assert.match(String(events[0]?.reason), /^The agent could not connect to the browser\./u);
  assert.equal(JSON.stringify(events).includes("token=secret"), false);
  assert.match(control.state().error ?? "", /^The agent could not connect to the browser\./u);
});

test("browser tool invocation abort returns failure and clears the active action", async () => {
  const page = makePage();
  Object.assign(page.page, {
    locator: () => ({
      ariaSnapshot: () => new Promise<string>(() => {}),
    }),
  });
  const { control, states } = makeControl({ pages: [page.page] });
  await control.share(browserId, true);
  const snapshot = control.tools().find((item) => item.name === "browser_snapshot")!;
  const controller = new AbortController();
  assert.ok(snapshot.handler);
  const pending = snapshot.handler(
    {},
    {
      sessionId: "deadline-abort",
      toolCallId: "deadline-abort-call",
      toolName: "browser_snapshot",
      arguments: {},
      signal: controller.signal,
    },
  ) as Promise<{
    textResultForLlm: string;
    resultType: string;
  }>;
  await Promise.resolve();
  assert.ok(states.some((state) => state.action?.label === "Agent is inspecting the page"));

  controller.abort();
  const result = await pending;
  assert.equal(result.resultType, "failure");
  assert.match(result.textResultForLlm, /browser action was cancelled/iu);
  assert.equal(control.state().action, null);
  await control.stop();
});

test("stopping sharing cancels a pending action and rejects subsequent browser input", async () => {
  let reads = 0;
  const page = makePage();
  Object.assign(page.page, {
    locator: () => ({
      ariaSnapshot: () => {
        reads++;
        return new Promise<string>(() => {});
      },
    }),
  });
  const { control } = makeControl({ pages: [page.page] });
  await control.share(browserId, true);
  const snapshot = getTool(control, "browser_snapshot");
  const pending = snapshot({}) as Promise<{ textResultForLlm: string; resultType: string }>;
  for (let attempt = 0; attempt < 20 && reads === 0; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  assert.equal(reads, 1);

  await control.share(browserId, false);
  const result = await pending;
  assert.equal(result.resultType, "failure");
  assert.match(result.textResultForLlm, /browser action was cancelled|not sharing/iu);
  const afterStop = await snapshot({}) as { resultType: string };
  assert.equal(afterStop.resultType, "failure");
  assert.equal(reads, 1);
});

test("shared browser logs CDP target changes without page URLs", async () => {
  const page = makePage("https://approved.test/page?token=secret");
  const cdp = Object.assign(new EventEmitter(), {
    send: async () => {},
  });
  const browser = Object.assign(makeBrowser([page.page]).browser, {
    newBrowserCDPSession: async () => cdp,
  });
  const events: Array<Record<string, unknown>> = [];
  const owner = { kind: "pack" as const, id: "cdp-diagnostics", generation: 1 };
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => browser,
    onConnectionEvent: (event) => events.push(event),
  });
  await control.share(browserId, true);
  await new Promise<void>((resolve) => setImmediate(resolve));
  cdp.emit("Target.targetCreated", {
    targetInfo: {
      targetId: "target-safe",
      type: "page",
      url: "https://approved.test/icons?credential=sensitive",
    },
  });
  cdp.emit("Target.targetInfoChanged", {
    targetInfo: {
      targetId: "target-safe",
      type: "page",
      url: "https://approved.test/next?token=sensitive",
    },
  });
  cdp.emit("Target.targetDestroyed", { targetId: "target-safe" });
  cdp.emit("Inspector.detached", {
    reason: "target closed: https://approved.test/path?token=secret",
  });
  cdp.emit("Target.detachedFromTarget", {
    sessionId: "session-42/part",
    reason: "target replaced",
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(events.map((event) => event.event), [
    "target-created",
    "target-info-changed",
    "target-destroyed",
    "inspector-detached",
    "inspector-detached",
  ]);
  assert.ok(events.every((event) => event.browserId === browserId));
  assert.ok(events.slice(0, 3).every((event) => event.targetId === "target-safe"));
  assert.ok(events.slice(0, 3).every((event) => event.origin === "https://approved.test"));
  assert.equal(events.at(-2)?.detachedReason, "target_closed");
  assert.equal(events.at(-1)?.detachedReason, "target_replaced");
  assert.equal(events.at(-1)?.sessionId, "session-42_part");
  assert.equal(JSON.stringify(events).includes("sensitive"), false);
  assert.equal(JSON.stringify(events).includes("token="), false);
  await control.stop();
});

test("shared browser logs host-only page diagnostics", async () => {
  const page = makePage("https://page.test/private/path?token=page-secret");
  const events: Array<Record<string, unknown>> = [];
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    onStateChanged: () => {},
    connect: async () => makeBrowser([page.page]).browser,
    onPageDiagnostic: (event) => events.push(event),
  });
  await control.share(browserId, true);

  (page.page as unknown as EventEmitter).emit("console", {
    type: () => "error",
    text: () => `Request failed at https://api.test/private/path?token=console-secret ${"x".repeat(250)}`,
    location: () => ({ url: "https://console.test/path?cookie=session-secret" }),
  });
  (page.page as unknown as EventEmitter).emit("console", {
    type: () => "log",
    text: () => "not diagnostic",
  });
  (page.page as unknown as EventEmitter).emit("pageerror", new Error(
    "Broken https://error.test/path?token=error-secret",
  ));
  (page.page as unknown as EventEmitter).emit("requestfailed", {
    url: () => "https://cdn.test/asset/path?token=request-secret",
    resourceType: () => "script",
    failure: () => ({ errorText: "Failed https://origin.test/full/path?key=secret" }),
  });

  assert.deepEqual(events.map((event) => event.event), [
    "console-error",
    "page-error",
    "request-failed",
  ]);
  assert.deepEqual(events.map((event) => event.host), [
    "console.test",
    "page.test",
    "cdn.test",
  ]);
  assert.equal(events[0]?.message && String(events[0].message).length, 200);
  assert.equal(events[2]?.resourceType, "script");
  const serialized = JSON.stringify(events);
  assert.equal(serialized.includes("/path"), false);
  assert.equal(serialized.includes("secret"), false);
  await control.stop();
});

test("shared browser caps page diagnostics and removes listeners on release", async () => {
  const page = makePage();
  const events: Array<Record<string, unknown>> = [];
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    onStateChanged: () => {},
    connect: async () => makeBrowser([page.page]).browser,
    onPageDiagnostic: (event) => events.push(event),
  });
  await control.share(browserId, true);
  const emitter = page.page as unknown as EventEmitter;
  for (let index = 0; index < 60; index++) {
    emitter.emit("pageerror", new Error(`failure-${index}`));
  }
  assert.equal(events.length, 50);
  assert.equal(emitter.listenerCount("console"), 1);
  assert.equal(emitter.listenerCount("pageerror"), 1);
  assert.equal(emitter.listenerCount("requestfailed"), 1);

  await control.stop();
  assert.equal(emitter.listenerCount("console"), 0);
  assert.equal(emitter.listenerCount("pageerror"), 0);
  assert.equal(emitter.listenerCount("requestfailed"), 0);
});

test("shared browser ignores worker target observation spam", async () => {
  const page = makePage();
  const cdp = Object.assign(new EventEmitter(), {
    send: async () => {},
  });
  const browser = Object.assign(makeBrowser([page.page]).browser, {
    newBrowserCDPSession: async () => cdp,
  });
  const events: Array<Record<string, unknown>> = [];
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    onStateChanged: () => {},
    connect: async () => browser,
    onConnectionEvent: (event) => events.push(event),
  });
  await control.share(browserId, true);
  await new Promise<void>((resolve) => setImmediate(resolve));

  for (const targetType of ["worker", "service_worker", "shared_worker"]) {
    cdp.emit("Target.targetCreated", {
      targetInfo: { targetId: `${targetType}-created`, type: targetType },
    });
    cdp.emit("Target.targetInfoChanged", {
      targetInfo: { targetId: `${targetType}-changed`, type: targetType },
    });
    cdp.emit("Target.targetDestroyed", { targetId: `${targetType}-destroyed` });
  }
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(events.length, 0);
  await control.stop();
});

test("shared browser keeps the controlled page active best-effort", async () => {
  const page = makePage();
  const methods: Array<{ method: string; params: Record<string, unknown> | undefined }> = [];
  let detached = 0;
  const cdp = {
    send: async (method: string, params?: Record<string, unknown>) => {
      methods.push({ method, params });
      if (method === "Emulation.setFocusEmulationEnabled") {
        throw new Error("focus emulation unavailable");
      }
    },
    detach: async () => { detached += 1; },
  };
  Object.assign(page.page, {
    context: () => ({ newCDPSession: async () => cdp }),
  });
  const { control } = makeControl({ pages: [page.page] });

  await control.share(browserId, true);
  assert.equal(control.state().sharing, true);
  assert.deepEqual(methods, [
    { method: "Page.setWebLifecycleState", params: { state: "active" } },
    { method: "Emulation.setFocusEmulationEnabled", params: { enabled: true } },
  ]);
  assert.equal(detached, 1);
  await control.stop();
});

test("CDP target observation reports setup failure and allows a clean retry", async () => {
  const page = makePage("https://approved.test/");
  const events: Array<Record<string, unknown>> = [];
  const failed = Object.assign(new EventEmitter(), {
    send: async () => { throw new Error("raw internal CDP detail"); },
    detach: async () => { throw new Error("raw cleanup detail"); },
  });
  const recovered = Object.assign(new EventEmitter(), {
    send: async () => {},
  });
  const sessions = [failed, recovered];
  const browser = Object.assign(makeBrowser([page.page]).browser, {
    newBrowserCDPSession: async () => sessions.shift()!,
  });
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    onStateChanged: () => {},
    connect: async () => browser,
    onConnectionEvent: (event) => events.push(event),
  });
  await control.share(browserId, true);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(events.map((event) => event.event), [
    "target-observe-failed",
    "target-observe-cleanup-failed",
  ]);
  assert.equal(JSON.stringify(events).includes("raw internal CDP detail"), false);
  assert.equal(JSON.stringify(events).includes("raw cleanup detail"), false);
  await control["observeCdpTargets"](browser, browserId);
  assert.equal(sessions.length, 0);
  assert.equal(failed.listenerCount("Target.targetCreated"), 0);
  assert.equal(failed.listenerCount("Target.targetDestroyed"), 0);
  assert.equal(failed.listenerCount("Target.targetInfoChanged"), 0);
  assert.equal(failed.listenerCount("Inspector.detached"), 0);
  assert.equal(failed.listenerCount("Target.detachedFromTarget"), 0);
  await control.stop();
});

test("browser tools are absent until the author shares a valid single web page", async () => {
  const page = makePage();
  const browser = makeBrowser([page.page]);
  const { control } = makeControl({ onConnect: async () => browser.browser });
  assert.deepEqual(control.tools(), []);
  await control.share(browserId, true);
  assert.equal(control.state().sharing, true);
  assert.equal(control.tools().length, 18);
  await control.share(browserId, false);
  assert.equal(control.state().sharing, false);
  assert.equal(browser.closeCount, 1);
});

test("Pack agent switches independent native browser targets and preserves page state", async () => {
  const first = makePage("https://first.test/");
  const second = makePage("https://second.test/");
  const firstBrowser = makeBrowser([first.page]).browser;
  const secondBrowser = makeBrowser([second.page]).browser;
  const owner = { kind: "pack" as const, id: "workspace-tabs", generation: 7 };
  let active = browserId;
  const ports = new Map([[browserId, 43210], [secondBrowserId, 43211]]);
  const pagesById = new Map([[browserId, firstBrowser], [secondBrowserId, secondBrowser]]);
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId: active, port: ports.get(active)! }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    requestComponentActionApproval: async () => ({ decision: "approve-once" }),
    connect: async (endpoint) => endpoint.endsWith("43210") ? firstBrowser : secondBrowser,
    openTarget: async (url) => {
      active = secondBrowserId;
      second.address = url;
      return { browserId: active, port: ports.get(active)! };
    },
    switchTarget: async (id) => { active = id; },
    closeTarget: async (id) => {
      closingDuringClose.push(control.isClosingTarget(id));
      await handleBrowserControlChange(control, { kind: "stopped", controlState: "stopped", browserId: id },
        async () => assert.fail("Closing an agent tab must not stop the request"));
      if (id === active) active = browserId;
    },
  });

  const closingDuringClose: boolean[] = [];
  await control.attachTarget({ browserId, port: 43210 }, true);
  const tools = control.packTools(owner);
  const invoke = (name: string, args: unknown) =>
    (tools.find((tool) => tool.name === name)!.handler as (value: unknown) => Promise<unknown>)(args);
  const listedBefore = JSON.parse(await invoke("browser_list_tabs", {}) as string) as {
    tabs: Array<{ tabId: string }>;
  };
  await invoke("browser_open_tab", { url: "https://second.test/" });
  const firstSwitch = await invoke("browser_switch_tab", {
    tabId: listedBefore.tabs[0]!.tabId,
  });
  assert.match(JSON.stringify(firstSwitch), /Switched/u);
  first.setField("text");
  await invoke("browser_type", { target: "input", text: "persisted-a" });
  const listed = JSON.parse(await invoke("browser_list_tabs", {}) as string) as {
    activeTabId: string;
    tabs: Array<{ tabId: string }>;
  };
  assert.equal(listed.tabs.length, 2);
  assert.equal(first.fills, 1);
  assert.equal(first.inputValue, "persisted-a");
  assert.equal(active, browserId);
  const secondSwitch = await invoke("browser_switch_tab", {
    tabId: listed.tabs[1]!.tabId,
  });
  assert.match(JSON.stringify(secondSwitch), /Switched/u);
  assert.equal(active, secondBrowserId);
  assert.equal(first.fills, 1);
  assert.equal(pagesById.size, 2);
  const closed = await invoke("browser_close_tab", {
    tabId: listed.tabs[1]!.tabId,
  });
  assert.match(JSON.stringify(closed), /Closed/u);
  assert.equal(control.state().browserId, browserId);
  assert.deepEqual(closingDuringClose, [true], "closing an agent tab does not read as the shared browser closing");
  assert.equal(control.isClosingTarget(secondBrowserId), false);
});

test("attached browser connection drop is diagnosed without clearing the native owner", async () => {
  const events: Array<Record<string, unknown>> = [];
  const browser = makeBrowser([makePage("https://attached.test/").page]).browser;
  const target = { browserId, port: 43210 };
  let closeTargetCalls = 0;
  const control = new BrowserAgentControl({
    getTarget: () => target,
    connect: async () => browser,
    onStateChanged: () => {},
    onConnectionEvent: (event) => events.push(event),
    closeTarget: async () => { closeTargetCalls += 1; },
  });
  await control.attachTarget(target, false);
  (browser as unknown as EventEmitter).emit("disconnected");
  assert.equal(control.state().sharing, true);
  assert.equal(control.state().browserId, browserId);
  assert.equal(closeTargetCalls, 0);
  assert.deepEqual(events.map((event) => event.event), ["connection-closed"]);
  assert.equal(events[0]?.connectionConnected, false);
  await control.stop();
});

test("Pack open tab lazily creates an owner-bound browser and rejects non-http targets", async () => {
  const page = makePage("https://target.test/");
  const browser = makeBrowser([page.page]);
  let target: { browserId: string; port: number } | null = null;
  let openedAddress = "";
  let owner = { kind: "pack" as const, id: "workspace-1", generation: 3 };
  let control!: BrowserAgentControl;
  control = new BrowserAgentControl({
    getTarget: () => target,
    onStateChanged: () => {},
    connect: async () => browser.browser,
    getOwnerToken: () => owner,
    openTarget: async (address) => {
      openedAddress = address;
      page.address = address;
      target = { browserId, port: 43210 };
      return target;
    },
    switchTarget: async (address) => {
      page.address = address;
    },
  });

  assert.equal(control.tools().length, 0);
  const tools = control.packTools(owner);
  assert.ok(tools.some((tool) => tool.name === "browser_open_tab"));
  const get = (name: string) => {
    const tool = tools.find((item) => item.name === name)!;
    return tool.handler as (args: unknown) => Promise<unknown>;
  };
  const rejected = await get("browser_open_tab")({
    url: "file:///C:/private.txt",
  }) as { resultType?: string; textResultForLlm?: string };
  assert.equal(rejected.resultType, "failure");
  assert.match(rejected.textResultForLlm ?? "", /http|https/u);
  assert.equal(openedAddress, "");

  const opened = await get("browser_open_tab")({
    url: "https://target.test/",
  }) as string;
  assert.match(opened, /"tabId":"tab-/u);
  assert.equal(openedAddress, "https://target.test/");
  const listed = JSON.parse(await get("browser_list_tabs")({}) as string) as {
    activeTabId: string;
  };
  assert.match(listed.activeTabId, /^tab-/u);
  const onlyTab = await get("browser_close_tab")({ tabId: listed.activeTabId }) as {
    resultType?: string;
    textResultForLlm?: string;
  };
  assert.equal(onlyTab.resultType, "failure", "the last open tab stays open");
  assert.match(onlyTab.textResultForLlm ?? "", /is the only open tab[\s\S]*call browser_navigate/u);
  const snapshot = await get("browser_snapshot")({}) as string;
  assert.match(snapshot, /Address: https:\/\/target\.test/u);
  const second = await get("browser_open_tab")({ url: "https://docs.target.test/" }) as string;
  assert.match(second, /"tabId":"tab-/u);
  await get("browser_navigate")({ url: "https://target.test/settings" });
  assert.equal(page.navigations, 1);
  await control.stop();
  await control.share(browserId, true);
  const staleGeneration = await get("browser_open_tab")({
    url: "https://stale.test/",
  }) as { resultType: string };
  assert.equal(staleGeneration.resultType, "failure");
  assert.notEqual(page.address, "https://stale.test/");
  owner = { ...owner, generation: 4 };
  const stale = await get("browser_open_tab")({
    url: "https://replacement.test/",
  }) as { resultType: string; textResultForLlm: string };
  assert.equal(stale.resultType, "failure");
  assert.match(stale.textResultForLlm, /owner changed/u);
  assert.notEqual(page.address, "https://replacement.test/");
});

test("page snapshots do not return URL paths, queries, or fragments", async () => {
  const page = makePage("https://example.test/account/secret?access_token=private#session");
  const browser = makeBrowser([page.page]);
  const { control } = makeControl({ onConnect: async () => browser.browser });
  await control.share(browserId, true);
  const result = await getTool(control, "browser_snapshot")({}) as string;
  assert.match(result, /Address: https:\/\/example\.test/u);
  assert.doesNotMatch(result, /account|secret|access_token|private|session/u);
});

test("component reads wait for pending navigation to settle", async () => {
  const page = makePage("https://example.test/");
  let componentReadStarted = false;
  const originalLocator = page.page.locator.bind(page.page);
  page.page.locator = ((selector: string) => {
    componentReadStarted = true;
    return originalLocator(selector);
  }) as Page["locator"];
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => ({ kind: "pack", id: "component-navigation", generation: 1 }),
    onStateChanged: () => {},
    connect: async () => makeBrowser([page.page]).browser,
  });
  await control.approvePackOrigin("https://example.test");
  await control.share(browserId, true);
  const tabId = control.state().tabs?.[0]?.tabId;
  assert.ok(tabId);
  const pending = deferred<void>();
  (control as unknown as {
    navigationReads: Map<string, Promise<void>>;
  }).navigationReads.set(tabId, pending.promise);

  const reading = getPackTool(control, "browser_component_fonts")({ selector: "body" });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(componentReadStarted, false);
  pending.resolve();
  await reading;
  assert.equal(componentReadStarted, true);
  await control.stop();
});

test("Pack viewport screenshots require approval and return a capped JPEG image", async () => {
  const page = makePage("https://icons.test/library");
  const browser = makeBrowser([page.page]);
  const owner = {
    kind: "pack" as const,
    id: "pack-screenshot",
    generation: 1,
    packScopeKey: "intake:pack-screenshot",
  };
  let approved = false;
  let encodedWidth = 0;
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => browser.browser,
    requestOriginApproval: async () => approved,
    encodeViewportImage: (png, maxWidth) => {
      assert.equal(Buffer.from(png).toString(), "png");
      encodedWidth = maxWidth;
      return new Uint8Array(Buffer.from("jpeg"));
    },
  });
  await control.share(browserId, true);
  page.address = "https://unapproved.test/library";
  const screenshot = getPackTool(control, "browser_screenshot");
  const rejected = await screenshot({}) as { resultType: string; binaryResultsForLlm?: unknown[] };
  assert.equal(rejected.resultType, "failure");
  assert.equal(rejected.binaryResultsForLlm, undefined);
  assert.equal(page.screenshots, 0);

  approved = true;
  await control.approvePackOrigin(page.address, owner.packScopeKey);
  const captured = await screenshot({}) as {
    resultType: string;
    binaryResultsForLlm: Array<{ type: string; mimeType: string; data: string }>;
  };
  assert.equal(captured.resultType, "success");
  assert.equal(encodedWidth, 1280);
  assert.equal(page.screenshots, 1);
  assert.deepEqual(captured.binaryResultsForLlm.map((item) => ({
    type: item.type,
    mimeType: item.mimeType,
    data: item.data,
  })), [{
    type: "image",
    mimeType: "image/jpeg",
    data: Buffer.from("jpeg").toString("base64"),
  }]);
});

test("Pack viewport screenshots fail fast while the shared browser is hidden", async () => {
  const page = makePage("https://icons.test/library");
  const browser = makeBrowser([page.page]);
  const owner = {
    kind: "pack" as const,
    id: "pack-hidden-screenshot",
    generation: 1,
    packScopeKey: "intake:pack-hidden-screenshot",
  };
  let visible = false;
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => browser.browser,
    requestOriginApproval: async () => true,
    isTargetVisible: (id) => {
      assert.equal(id, browserId);
      return visible;
    },
    encodeViewportImage: () => new Uint8Array(Buffer.from("jpeg")),
  });
  await control.share(browserId, true);
  await control.approvePackOrigin(page.address, owner.packScopeKey);
  const screenshot = getPackTool(control, "browser_screenshot");

  const hidden = await screenshot({}) as { resultType: string; textResultForLlm: string };
  assert.equal(hidden.resultType, "success");
  assert.equal(page.screenshots, 1);
  assert.equal(control.state().sharing, true);

  visible = true;
  (page.page as unknown as { screenshot: () => Promise<Buffer> }).screenshot = async () => {
    throw Object.assign(new Error("page.screenshot: Timeout 8000ms exceeded."), { name: "TimeoutError" });
  };
  const stalled = await screenshot({}) as { resultType: string; textResultForLlm: string };
  assert.equal(stalled.resultType, "failure");
  assert.match(stalled.textResultForLlm, /not ready within 8 seconds.*browser_snapshot/su);

  (page.page as unknown as { screenshot: () => Promise<Buffer> }).screenshot = async () => {
    visible = false;
    throw Object.assign(new Error("page.screenshot: Timeout 8000ms exceeded."), { name: "TimeoutError" });
  };
  const hiddenDuringCapture = await screenshot({}) as { resultType: string; textResultForLlm: string };
  assert.match(hiddenDuringCapture.textResultForLlm, /not ready within 8 seconds.*browser_snapshot/su);
});

for (const packScopeKey of ["intake:restart", "pack:restart"]) {
  test(`a fresh ${packScopeKey} request asks before opening after a shared browser stops`, async () => {
    const manager = new BrowserOriginApprovalManager();
    const cards: Array<{ requestId: string; origin: string }> = [];
    const window = Object.assign(new EventEmitter(), {
      isDestroyed: () => false,
      webContents: {
        isDestroyed: () => false,
        send: (_channel: string, card: typeof cards[number]) => cards.push(card),
      },
    }) as unknown as Parameters<BrowserOriginApprovalManager["requestApproval"]>[0];
    const url = "https://restart.test/";
    let request = new AbortController();
    let owner = { kind: "pack" as const, id: "previous", generation: 1, packScopeKey: "pack:previous" };
    let target: { browserId: string; port: number } | null = { browserId, port: 43210 };
    let opens = 0;
    const control = new BrowserAgentControl({
      getTarget: () => target,
      getOwnerToken: () => owner,
      getRequestSignal: () => request.signal,
      onStateChanged: () => {},
      connect: async () => makeBrowser([makePage(opens ? url : "https://old.test/").page]).browser,
      requestOriginApproval: ({ origin, signal, ownerKind, packScopeKey, owner }) =>
        manager.requestApproval(window, origin, signal, ownerKind, packScopeKey, owner),
      openTarget: async () => {
        opens++;
        return target = { browserId: secondBrowserId, port: 43211 };
      },
    });
    const unopened = getPackTool(control, "browser_open_tab");
    await control.share(browserId, true);
    const shared = getPackTool(control, "browser_open_tab");
    await control.stop();
    target = null;
    const revoked = getPackTool(control, "browser_open_tab");
    for (const open of [unopened, shared, revoked]) {
      assert.equal((await open({ url }) as { resultType: string }).resultType, "failure");
    }
    request.abort();
    request = new AbortController();
    owner = { ...owner, id: "restart", generation: 2, packScopeKey };
    const tools = control.packTools();
    const get = (name: string) => tools.find((tool) => tool.name === name)!.handler as ReturnType<typeof getPackTool>;
    await get("browser_open_tab")({ url }, { signal: AbortSignal.abort() });
    assert.equal(cards.length, 0);
    const pending = get("browser_open_tab")({ url });
    assert.equal(cards[0]?.origin, "https://restart.test");
    assert.equal(opens, 0);
    manager.resolve(window, cards[0]!.requestId, true);
    assert.match(await pending as string, /"tabId":"tab-/u);
    for (const open of [unopened, shared, revoked]) {
      assert.equal((await open({ url }) as { resultType: string }).resultType, "failure");
    }
    assert.match(await get("browser_snapshot")({}) as string, /Address: https:\/\/restart\.test/u);
    assert.equal(opens, 1);
    assert.equal(cards.length, 1);
    await control.stop();
  });
}

test("browser opens fail throughout takeover, including the wait before stop", async () => {
  const owner = { kind: "pack" as const, id: "takeover", generation: 1 };
  let request = new AbortController();
  let opens = 0;
  const control = new BrowserAgentControl({
    getTarget: () => null,
    getOwnerToken: () => owner,
    getRequestSignal: () => request.signal,
    onStateChanged: () => {},
    openTarget: async () => { opens++; throw new Error("Unexpected open"); },
  });
  const url = "https://takeover.test/";
  control.approveOrigin(url);
  const abort = deferred<void>();
  const stopping = stopBrowserAfterAbort(control, () => abort.promise, "browser-taken-over", "Takeover");
  request = new AbortController();
  const open = getPackTool(control, "browser_open_tab");
  await open({ url });
  abort.resolve();
  await stopping;
  await open({ url });
  assert.equal(opens, 0);
});

async function suspendApprovedOpen() {
  const page = makePage();
  const connection = makeBrowser([page.page]);
  const activating = deferred<void>();
  const release = deferred<null>();
  Object.assign(page.page, { context: () => ({
    newCDPSession: () => { activating.resolve(); return release.promise; },
  }) });
  const owner = { kind: "pack" as const, id: "activation", generation: 1 };
  const request = new AbortController();
  const invocation = new AbortController();
  let cancelled = 0;
  let opens = 0;
  const target = { browserId, port: 43210, cancel: async () => { cancelled++; } };
  const control = new BrowserAgentControl({
    getTarget: () => target,
    getOwnerToken: () => owner,
    getRequestSignal: () => request.signal,
    onStateChanged: () => {},
    connect: async () => connection.browser,
    openTarget: async () => { opens++; return target; },
  });
  control.approveOrigin(page.address);
  const open = getPackTool(control, "browser_open_tab");
  const pending = open({ url: page.address }, { signal: invocation.signal });
  await activating.promise;
  assert.equal(control.state().sharing, false);
  return {
    control, invocation, page,
    get opens() { return opens; },
    async resumeAndCheckCancellation() {
      release.resolve(null);
      assert.equal((await pending as { resultType: string }).resultType, "failure");
      assert.equal(cancelled, 1);
      assert.equal(connection.closeCount, 1);
      assert.equal(control.state().sharing, false);
      assert.equal(control.currentLiveActivity(), null);
    },
  };
}

test("cancelling an approved open during page activation discards the attachment", async () => {
  const open = await suspendApprovedOpen();
  open.invocation.abort();
  await open.resumeAndCheckCancellation();
});

for (const [kind, controlState, reason] of [
  ["ready", "taking-over", "browser-taken-over"],
  ["stopped", "stopped", "browser-closed"],
] as const) {
  test(`${reason} revokes an approved open during page activation`, async () => {
    const open = await suspendApprovedOpen();
    const { control, page } = open;
    const causes: string[] = [];
    const abort = async (cause: string) => { causes.push(cause); };
    await handleBrowserControlChange(control, { kind, controlState, browserId: secondBrowserId }, abort);
    assert.deepEqual(causes, []);
    await handleBrowserControlChange(control, { kind, controlState, browserId }, abort);
    await open.resumeAndCheckCancellation();
    assert.deepEqual(causes, [reason]);
    const retry = await getPackTool(control, "browser_open_tab")({ url: page.address });
    assert.equal((retry as { resultType: string }).resultType, "failure");
    assert.equal(open.opens, 1);
    const click = await getPackTool(control, "browser_click")({ selector: "button" });
    assert.equal((click as { resultType: string }).resultType, "failure");
    assert.equal(page.clicks, 0);
  });
}

test("a cancelled approval cannot replace or remove the next request's pending card", async () => {
  const owner = { kind: "pack" as const, id: "approval", generation: 1, packScopeKey: "pack:approval" };
  const url = "https://approval.test/";
  let request = new AbortController();
  const cards: ReturnType<typeof deferred<boolean>>[] = [];
  const target = { browserId, port: 43210 };
  let opens = 0;
  const control = new BrowserAgentControl({
    getTarget: () => target,
    getOwnerToken: () => owner,
    getRequestSignal: () => request.signal,
    onStateChanged: () => {},
    connect: async () => makeBrowser([makePage(url).page]).browser,
    requestOriginApproval: () => {
      const card = deferred<boolean>();
      cards.push(card);
      return card.promise;
    },
    openTarget: async () => { opens++; return target; },
  });
  const first = getPackTool(control, "browser_open_tab")({ url });
  request.abort();
  request = new AbortController();
  const second = getPackTool(control, "browser_open_tab")({ url });
  cards[0]!.resolve(false);
  assert.equal((await first as { resultType: string }).resultType, "failure");
  assert.equal(cards.length, 2);
  const sameRequest = control.ensurePackOriginApproved(url, owner.packScopeKey);
  assert.equal(cards.length, 2);
  assert.equal(opens, 0);
  cards[1]!.resolve(true);
  await sameRequest;
  assert.match(await second as string, /"tabId":"tab-/u);
  assert.equal(opens, 1);
  assert.match(await getPackTool(control, "browser_snapshot")({}) as string, /Address: https:\/\/approval\.test/u);
  await control.stop();
});

test("cancelling a lazy tab open prevents late attach and sharing", async () => {
  const page = makePage("https://target.test/");
  const browser = makeBrowser([page.page]);
  const owner = { kind: "project" as const, id: "project-1", generation: 2, projectVersion: "v1" };
  let target: { browserId: string; port: number } | null = null;
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => { release = resolve; });
  let openedIsCurrent = true;
  const control = new BrowserAgentControl({
    getTarget: () => target,
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => browser.browser,
    openTarget: async (_address, _owner, isCurrent) => {
      await waiting;
      openedIsCurrent = isCurrent();
      if (!openedIsCurrent) throw new Error("The browser open request is no longer current.");
      target = { browserId, port: 43210 };
      return target;
    },
  });
  const tool = control.demoTools(owner).find((item) => item.name === "browser_open_tab")!;
  const opening = (tool.handler as (args: unknown) => Promise<unknown>)({
    url: "https://target.test/",
  });
  await control.stop();
  release();
  const result = await opening as { resultType: string; textResultForLlm: string };
  assert.equal(openedIsCurrent, false);
  assert.equal(result.resultType, "failure");
  assert.match(result.textResultForLlm, /no longer current/u);
  assert.equal(control.state().sharing, false);
  assert.equal(control.state().browserId, null);
  assert.equal(browser.closeCount, 0);
});

test("app target lifecycle waits for load and layout and restores a cancelled handoff", async () => {
  const load = deferred<void>();
  const layout = deferred<void>();
  const order: string[] = [];
  let current = true;
  const waiting = completeAgentBrowserTargetOpen(
    "https://target.test/",
    () => current,
    {
      navigate: async (address) => {
        assert.equal(address, "https://target.test/");
        order.push("navigate");
      },
      wait: async (isCurrent) => {
        order.push("wait");
        await load.promise;
        assert.equal(isCurrent(), true);
        await layout.promise;
        assert.equal(isCurrent(), true);
      },
      returnControl: async () => { order.push("return"); current = false; },
      state: async () => ({
        kind: "ready",
        protocolVersion: 3,
        browserId,
        active: true,
        ownerGeneration: 1,
        navigationGeneration: 1,
        pageRevision: 1,
        collectorCapabilities: {
          viewportRevision: "supported",
          textVisibility: "supported",
        },
        pageMode: "unreferenced",
        visible: true,
        supplyState: "unreviewed",
        maySend: false,
        controlState: "app",
        controlEpoch: 4,
        driverKind: "none",
        taskBound: false,
        overlayHidden: false,
        overlayEpoch: 0,
        connection: null,
      }),
      restoreManual: async (epoch) => {
        assert.equal(epoch, 4);
        order.push("restore-manual");
      },
      cancel: async () => { order.push("cancel"); },
      target: () => ({ browserId, port: 43210 }),
    },
  );
  await Promise.resolve();
  assert.deepEqual(order, ["navigate", "wait"]);
  load.resolve();
  await Promise.resolve();
  assert.deepEqual(order, ["navigate", "wait"]);
  layout.resolve();
  await assert.rejects(waiting, /no longer current/u);
  assert.deepEqual(order, ["navigate", "wait", "return", "restore-manual"]);
});

test("app target lifecycle closes a partially opened browser when handoff fails", async () => {
  const order: string[] = [];
  await assert.rejects(completeAgentBrowserTargetOpen(
    "https://target.test/",
    () => true,
    {
      navigate: async () => { order.push("navigate"); },
      wait: async () => {
        order.push("wait");
        throw new Error("handoff failed");
      },
      returnControl: async () => { order.push("return"); },
      state: async () => { throw new Error("state should not be read"); },
      restoreManual: async () => { order.push("restore-manual"); },
      cancel: async () => { order.push("cancel"); },
      target: () => ({ browserId, port: 43210 }),
    },
  ), /handoff failed/u);
  assert.deepEqual(order, ["navigate", "wait", "cancel"]);
});

test("approved icon acquisition rejects an unshared browser", async () => {
  const { control } = makeControl();
  await assert.rejects(
    control.acquireIconAssets(browserId, [{ name: "Selected icon", selector: "img" }]),
    /not sharing/u,
  );
});

test("icon asset acquisition stops when its AbortSignal is already aborted", async () => {
  const page = makePage();
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    onStateChanged: () => {},
    connect: async () => makeBrowser([page.page]).browser,
  });
  await control.share(browserId, true);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    control.acquireIconAssets(
      browserId,
      [{ name: "Icon", selector: "img" }],
      { signal: controller.signal },
    ),
    /Icon acquisition was cancelled/u,
  );
  await control.stop();
});

test("an aborted in-flight icon request ignores a later fetch resolution", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  await page.route("https://example.test/**", async (route) => {
    if (route.request().resourceType() === "image") {
      await route.fulfill({ contentType: "image/png", body: Buffer.from([1]) });
      return;
    }
    await route.fulfill({
      contentType: "text/html",
      body: '<main><img id="icon" alt="Icon" src="/icon.png"></main>',
    });
  });
  await page.goto("https://example.test/icons");
  const request = deferred<never>();
  let target: { browserId: string; port: number } | null = {
    browserId,
    port: 43210,
  };
  const control = new BrowserAgentControl({
    getTarget: () => target,
    onStateChanged: () => {},
    connect: async () => makeBrowser([page]).browser,
    iconHopTransport: () => request.promise,
  });
  await control.share(browserId, true);
  const listed = JSON.parse(
    await getTool(control, "browser_icon_candidates")({}) as string,
  ) as { candidates: Array<{ name: string; selector: string }> };
  const controller = new AbortController();
  const unhandled: unknown[] = [];
  const onUnhandled = (error: unknown) => { unhandled.push(error); };
  process.on("unhandledRejection", onUnhandled);
  try {
    const acquisition = control.acquireIconAssets(
      browserId,
      [listed.candidates[0]!],
      { signal: controller.signal },
    );
    await new Promise<void>((resolve) => setImmediate(resolve));
    controller.abort();
    request.resolve(undefined as never);
    await assert.rejects(acquisition, /Icon acquisition was cancelled/u);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(unhandled, []);
  } finally {
    process.off("unhandledRejection", onUnhandled);
    await control.stop();
  }
});

test("adoptIntake preserves matching inventory and candidate caches for the workspace owner", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  await page.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: route.request().url().endsWith("/other-category") ? `
    <main id="icon-grid"></main>
    ` : `
      <main id="grid">
        <button data-icon-id="vm" aria-label="Virtual Machine">
          <svg width="24" height="24"><circle cx="12" cy="12" r="8"/></svg>
        </button>
      </main>
    `,
  }));
  await page.goto("https://example.test/icons");

  const fakeWindow = {} as never;
  const intakeOwner = {
    kind: "pack" as const,
    id: "intake-one",
    generation: 4,
  };
  let owner = intakeOwner;
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => makeBrowser([page]).browser,
  });
  await control.share(browserId, true);
  const inventory = await control.discoverIconInventory(browserId, {
    containerSelector: "#grid",
  });
  const candidateTool = control.packTools(owner)
    .find((tool) => tool.name === "browser_icon_candidates")!;
  const listed = JSON.parse(await candidateTool.handler!({}, {} as never) as string) as {
    candidates: Array<{ selector: string; tabId?: string }>;
  };

  const source = {
    kind: "pack-intake",
    window: fakeWindow,
    intakeId: "intake-one",
    revision: 1,
    ownerRequestId: "owner-request",
    ownerGeneration: 4,
  } as const;
  const target = {
    ...source,
    kind: "pack-workspace",
    workspaceId: "workspace-one",
    canonicalWorkspaceDirectory: null,
    directoryDevice: null,
    directoryInode: null,
  } as const;
  owner = { kind: "pack", id: "workspace-one", generation: 4 };

  assert.deepEqual(control.adoptIntake({
    source,
    target,
    expectedInventory: {
      pageUrl: inventory.pageUrl,
      inventoryHash: inventory.inventoryHash,
      expectedCount: inventory.totalCount,
    },
    expectedAssetSelectors: listed.candidates,
  }), { ok: true });
  control["discoveredInventory"] = null;
  assert.deepEqual(control.adoptIntake({
    source,
    target,
    expectedInventory: {
      pageUrl: inventory.pageUrl,
      inventoryHash: inventory.inventoryHash,
      expectedCount: inventory.totalCount,
    },
  }), {
    ok: false,
    reason: "The discovered icon inventory is no longer cached.",
  });
  assert.equal(
    control.adoptIntake({
      source,
      target,
      expectedInventory: {
        pageUrl: inventory.pageUrl,
        inventoryHash: "0".repeat(64),
        expectedCount: inventory.totalCount,
      },
    }).ok,
    false,
  );

  await control.stop();
  assert.deepEqual(control.adoptIntake({
    source,
    target,
    expectedInventory: {
      pageUrl: inventory.pageUrl,
      inventoryHash: inventory.inventoryHash,
      expectedCount: inventory.totalCount,
    },
  }), {
    ok: false,
    reason: "The shared browser is no longer available.",
  });
});

test("icon candidate selectors use DOM ancestry and same-tag sibling positions", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  await page.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: `
    <main id="icons:root">
      <section><img src="data:image/svg+xml,<svg/>" alt="first"><img src="data:image/svg+xml,<svg/>" alt="target"></section>
      <section><img src="data:image/svg+xml,<svg/>" alt="other"></section>
      <svg id="safe-icon" aria-label="unique"></svg>
    </main>
  `,
  }));
  await page.goto("https://example.test/");
  const browser = makeBrowser([page]);
  const { control } = makeControl({ onConnect: async () => browser.browser });
  await control.share(browserId, true);
  const output = await getTool(control, "browser_icon_candidates")({}) as string;
  const candidates = (JSON.parse(output) as { candidates: Array<{
    name: string;
    selector: string;
  }> }).candidates;
  assert.deepEqual(candidates.map(({ name, selector }) => ({ name, selector })), [
    {
      name: "first",
      selector: "#icons\\:root > section:nth-of-type(1) > img:nth-of-type(1)",
    },
    {
      name: "target",
      selector: "#icons\\:root > section:nth-of-type(1) > img:nth-of-type(2)",
    },
    {
      name: "other",
      selector: "#icons\\:root > section:nth-of-type(2) > img:nth-of-type(1)",
    },
    {
      name: "unique",
      selector: "#safe-icon",
    },
  ]);
  for (const candidate of candidates) {
    assert.equal(await page.locator(candidate.selector).count(), 1, candidate.name);
  }
  await control.stop();
});

async function settleDiscovery(t: import("node:test").TestContext, delayMs = 250) {
  for (let i = 0; i < 2; i++) {
    await new Promise<void>((resolve) => setImmediate(resolve));
    t.mock.timers.tick(delayMs);
  }
  await new Promise<void>((resolve) => setImmediate(resolve));
}

test("icon discovery renews the idle deadline for new icons but keeps the overall limit", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const { page } = makePage();
  const { control } = makeControl({ pages: [page] });
  await control.share(browserId, true);
  const discover = getTool(control, "browser_discover_icon_inventory");
  let count = 1_466;
  let duplicate = false;
  Object.assign(page, {
    locator: (selector: string) => selector === "img, svg" ? {
      count: async () => count,
      evaluateAll: async (_fn: unknown, range: { offset?: number; limit: number }) => {
        if (range.offset === undefined) return { supported: true, fingerprint: "grid", count };
        t.mock.timers.tick(45_000);
        const offset = range.offset;
        return Array.from({ length: Math.min(range.limit, count - offset) }, (_, index) => {
          const id = duplicate ? 0 : offset + index;
          return { stableId: `id-${id}`, name: `Icon ${id}`, selector: `#icon-${id}`, kind: "svg" };
        });
      },
    } : { count: async () => 0 },
  });
  const scan = async () => {
    const pending = discover({ expectedTotal: count });
    await settleDiscovery(t);
    return pending;
  };
  const result = await scan();
  assert.equal(typeof result, "string", JSON.stringify(result));
  const full = JSON.parse(result as string);
  assert.equal(full.totalCount, 1_466);
  assert.equal(full.partial, false);
  assert.equal(control.discoveredInventorySummary()?.inventoryHash, full.inventoryHash);

  duplicate = true;
  assert.match((await scan() as { textResultForLlm: string }).textResultForLlm, /90 seconds/u);
  duplicate = false;
  count = 8_000;
  assert.match((await scan() as { textResultForLlm: string }).textResultForLlm, /10 minutes/u);
  assert.equal(control.discoveredInventorySummary()?.inventoryHash, full.inventoryHash);
  await control.stop();
});

test("a late icon batch cannot replace a retry after timeout or cancellation", async (t) => {
  const { path: directory } = await makeTestDirectory(undefined, ".discovery-retry-");
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const { page } = makePage();
  const progress: number[] = [];
  const control = new BrowserAgentControl({
    packInventoryDirectory: directory,
    inventoryDirectory: () => path.join(directory, "history"),
    getOwnerToken: () => ({ kind: "pack", id: "retry", generation: 1, packScopeKey: "pack:retry" }),
    getTarget: () => ({ browserId, port: 43210 }),
    onStateChanged: () => undefined,
    onToolProgress: (_id, completed) => progress.push(completed),
    connect: async () => makeBrowser([page]).browser,
  });
  await control.share(browserId, true);
  const tool = control.packTools().find((item) => item.name === "browser_discover_icon_inventory")!;
  for (const reason of ["timeout", "cancel"]) {
    const held = deferred<void>();
    const started = deferred<void>();
    let first = true;
    Object.assign(page, {
      locator: (selector: string) => selector === "img, svg" ? {
        count: async (): Promise<number> => 1,
        evaluateAll: async (_fn: unknown, range: { offset?: number }) => {
          if (range.offset === undefined) return { supported: true, fingerprint: "grid", count: 1 };
          const id = first ? "old" : "new";
          if (first) {
            first = false;
            started.resolve();
            await held.promise;
          }
          return [{ stableId: id, name: id, selector: `#${id}`, kind: "svg" }];
        },
      } : { count: async () => 0 },
    });
    const controller = new AbortController();
    const scan = async (signal: AbortSignal) => {
      const pending = tool.handler!({ expectedTotal: 2 }, {
        toolName: tool.name, sessionId: "test", toolCallId: reason, arguments: {}, signal,
      });
      await settleDiscovery(t);
      return pending;
    };
    const abandoned = scan(controller.signal);
    await started.promise;
    if (reason === "cancel") controller.abort();
    else t.mock.timers.tick(90_000);
    const failure = await abandoned as { resultType: string; textResultForLlm: string };
    assert.equal(failure.resultType, "failure");
    assert.match(failure.textResultForLlm, reason === "cancel" ? /cancelled/u : /90 seconds/u);
    const retry = JSON.parse(await scan(new AbortController().signal) as string);
    assert.equal(retry.partial, true);
    assert.equal(retry.countGap, 1);
    assert.deepEqual(retry.sampleNames, ["new"]);
    held.resolve();
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(control.discoveredInventorySummary()?.inventoryHash, retry.inventoryHash);
    const saved = JSON.parse(await fs.readFile(path.join(directory, "pack__retry.json"), "utf8"));
    assert.equal(saved.inventoryHash, retry.inventoryHash);
    assert.deepEqual(await fs.readdir(path.join(directory, "history")), [`${retry.inventoryHash}.json`]);
    assert.deepEqual(progress.splice(0), [1]);
  }
  await control.stop();
});

test("a linked icon retry cannot mistake a folder from an abandoned scan for the whole collection", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const root = "https://files.test/icons/";
  const folder = `${root}folder/`;
  const source = makePage(root);
  const { control } = makeControl({ pages: [source.page] });
  await control.share(browserId, true);
  const discover = getTool(control, "browser_discover_icon_inventory");
  const navigation = deferred<void>();
  const visits: string[] = [];
  let reads = 0;
  Object.assign(source.page, {
    goto: async (address: string) => {
      visits.push(address);
      source.address = address;
      await navigation.promise;
    },
    evaluate: async () => {
      if (++reads % 4 !== 0) return 1;
      return { found: true, links: [source.address === root ? folder : `${folder}storage.svg`] };
    },
  });
  const first = discover({ source: "linkedFiles", followFolders: true });
  await settleDiscovery(t, 150);
  assert.deepEqual(visits, [folder]);
  t.mock.timers.tick(90_000);
  assert.equal((await first as { resultType: string }).resultType, "failure");
  const retry = discover({ source: "linkedFiles", followFolders: true });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(reads, 4);
  navigation.resolve();
  assert.match((await retry as { textResultForLlm: string }).textResultForLlm, /Return to the start/u);
  assert.equal(control.discoveredInventorySummary(), null);
  assert.deepEqual(visits, [folder]);
  source.address = root;
  const restarted = discover({ source: "linkedFiles", followFolders: true });
  await settleDiscovery(t, 150);
  await settleDiscovery(t, 150);
  const result = JSON.parse(await restarted as string);
  assert.deepEqual(result.sampleNames, ["Storage"]);
  assert.deepEqual(visits, [folder, folder, root]);
  assert.equal(source.address, root);
  await control.stop();
});

test("linked icon discovery counts new icons, not alternate variants, as progress", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const root = "https://files.test/icons/";
  const source = makePage(root);
  const { control } = makeControl({ pages: [source.page] });
  await control.share(browserId, true);
  const discover = getTool(control, "browser_discover_icon_inventory");
  const variants = ["light", "dark", "plain"];
  let reads = 0;
  let duplicate = false;
  Object.assign(source.page, {
    evaluate: async () => {
      if (++reads % 4 !== 0) return 1;
      if (source.address === root) return { found: true, links: variants.map((v) => `${root}${v}/`) };
      t.mock.timers.tick(46_000);
      const name = duplicate ? "storage" : `icon-${reads}`;
      return { found: true, links: [`${source.address}${name}.svg`] };
    },
  });
  const scan = async () => {
    const pending = discover({ source: "linkedFiles", followFolders: true, preferVariants: variants });
    for (let i = 0; i <= variants.length; i++) await settleDiscovery(t, 150);
    return pending;
  };
  const full = JSON.parse(await scan() as string);
  assert.equal(full.totalCount, 3);
  duplicate = true;
  assert.match((await scan() as { textResultForLlm: string }).textResultForLlm, /90 seconds/u);
  assert.equal(control.discoveredInventorySummary()?.inventoryHash, full.inventoryHash);
  await control.stop();
});

test("browser_discover_icon_inventory enumerates icons without downloading and reports empty pages", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  let mode: "icons" | "empty" = "icons";
  await page.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: mode === "icons"
      ? `<main><svg data-icon-id="az-1" data-icon-name="Storage" width="16" height="16"></svg><svg data-icon-id="az-2" data-icon-name="Compute" width="16" height="16"></svg></main>`
      : `<main><p>No icons here</p></main>`,
  }));
  await page.goto("https://example.test/");
  const browser = makeBrowser([page]);
  const { control } = makeControl({ onConnect: async () => browser.browser });
  await control.share(browserId, true);

  const output = await getTool(control, "browser_discover_icon_inventory")({}) as string;
  const parsed = JSON.parse(output) as {
    pageUrl: string;
    inventoryHash: string;
    totalCount: number;
    sampleNames: string[];
    note: string;
  };
  assert.equal(parsed.pageUrl, "https://example.test/");
  assert.match(parsed.inventoryHash, /^[a-f0-9]{64}$/u);
  assert.equal(parsed.totalCount, 2);
  assert.equal("items" in parsed, false);
  assert.deepEqual(parsed.sampleNames, ["Storage", "Compute"]);
  assert.match(parsed.note, /pack_download_icons/u);

  mode = "empty";
  await page.goto("https://example.test/empty");
  const failure = await getTool(control, "browser_discover_icon_inventory")({}) as {
    textResultForLlm: string;
    resultType: string;
  };
  assert.equal(failure.resultType, "failure");
  assert.match(failure.textResultForLlm, /did not expose any icon elements/u);
  await control.stop();
});

test("icon acquisition rejects zero, multiple, or mismatched approved selectors", async (t) => {
  for (const mutation of ["zero", "multiple", "mismatch"] as const) {
    const browser = await chromium.launch({ headless: true });
    t.after(() => browser.close());
    const context = browser.contexts()[0] ?? await browser.newContext();
    const page = await context.newPage();
    await page.route("https://example.test/**", (route) => route.fulfill({
      contentType: "text/html",
      body: '<img id="approved" src="data:image/svg+xml,<svg/>" alt="Approved icon">',
    }));
    await page.goto("https://example.test/");
    const control = new BrowserAgentControl({
      getTarget: () => ({ browserId, port: 43210 }),
      onStateChanged: () => undefined,
      connect: async () => browser,
    });
    await control.share(browserId, true);
    const result = await getTool(control, "browser_icon_candidates")({}) as string;
    const selector = (JSON.parse(result) as { candidates: Array<{ selector: string }> })
      .candidates[0]!.selector;
    assert.equal(selector, "#approved");
    if (mutation === "zero") await page.locator(selector).evaluate((element) => element.remove());
    if (mutation === "multiple") {
      await page.locator(selector).evaluate((element) =>
        element.insertAdjacentHTML(
          "afterend",
          "<img id=\"approved\" src=\"data:image/svg+xml,<svg/>\" alt=\"duplicate\">",
        ));
    }
    if (mutation === "mismatch") {
      await page.locator(selector).evaluate((element) => element.replaceWith(
        Object.assign(document.createElement("img"), {
          id: "approved",
          alt: "Replacement",
          src: "data:image/svg+xml,<svg/>",
        })
      ));
    }
    await assert.rejects(
      control.acquireIconAssets(browserId, [{ name: "Approved icon", selector }]),
      mutation === "mismatch" ? /different page element/u : /no longer unique/u,
    );
    await control.stop();
    await browser.close();
  }
});

test("shared browser actions run without prompts and keep working across origins", async () => {
  const page = makePage();
  const browser = makeBrowser([page.page]);
  const { control } = makeControl({ onConnect: async () => browser.browser });
  await control.share(browserId, true);

  const click = getTool(control, "browser_click");
  assert.equal(await click({ target: "role=button[name=Save]" }),
    "Clicked role=button[name=Save]. Address: https://example.test");
  assert.equal(page.clicks, 1);

  const type = getTool(control, "browser_type");
  assert.equal(await type({ target: "input", text: "Ada" }), "Entered text in input.");
  assert.equal(page.fills, 1);

  const press = getTool(control, "browser_press");
  assert.equal(await press({ key: "Enter" }), "Pressed Enter. Address: https://example.test");
  assert.equal(page.keyPresses, 1);

  const scroll = getTool(control, "browser_scroll");
  assert.equal(await scroll({ direction: "down" }), "Scrolled down.");
  assert.equal(page.scrolls, 1);

  const navigate = getTool(control, "browser_navigate");
  assert.equal(await navigate({ url: "https://other.test/" }),
    "Opened https://other.test. Title: Example");
  assert.equal(page.address, "https://other.test/");
  assert.equal(control.state().sharing, true);
  assert.match(await getTool(control, "browser_snapshot")({}) as string,
    /Address: https:\/\/other\.test/u);
  assert.equal(control.state().sharing, true);
});

test("browser_navigate and live activity ignore a stalled page title", async () => {
  const fixture = makePage("https://example.test/");
  let gotoOptions: Record<string, unknown> | null = null;
  let titleCalls = 0;
  fixture.page.title = async () => {
    titleCalls++;
    return await new Promise<string>(() => {});
  };
  fixture.page.goto = async (url: string, options?: Record<string, unknown>) => {
    gotoOptions = options ?? null;
    fixture.address = url;
    return null;
  };
  const owner = { kind: "pack" as const, id: "stalled-title", generation: 1 };
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => makeBrowser([fixture.page]).browser,
  });
  await control.approvePackOrigin("https://example.test");
  await control.approvePackOrigin("https://other.test");
  await control.share(browserId, true);
  const navigate = control.packTools(owner)
    .find((tool) => tool.name === "browser_navigate")!.handler!;

  const result = await navigate({ url: "https://other.test/" }, {} as never);

  assert.equal(result, "Opened https://other.test. Title: ");
  assert.equal((gotoOptions as Record<string, unknown> | null)?.waitUntil, "commit");
  assert.equal(titleCalls, 2);
  await control.stop();
});

test("browser_navigate recovers a false goto timeout after a main-frame commit", async () => {
  const fixture = makePage("https://portal.azure.com/");
  fixture.page.goto = async (url: string) => {
    fixture.emitNavigation(url);
    throw Object.assign(new Error("page.goto: Timeout 30000ms exceeded."), {
      name: "TimeoutError",
    });
  };
  const owner = {
    kind: "pack" as const,
    id: "portal-timeout",
    generation: 1,
    packScopeKey: "pack:portal-timeout",
  };
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => makeBrowser([fixture.page]).browser,
    isTargetNavigationPending: () => false,
  });
  await control.approvePackOrigin("https://portal.azure.com", owner.packScopeKey);
  await control.share(browserId, true);

  const navigate = control.packTools(owner)
    .find((tool) => tool.name === "browser_navigate")!.handler!;
  const result = await navigate({ url: "https://portal.azure.com/" }, {} as never);

  assert.equal(result, "Opened https://portal.azure.com. Title: Example");
  assert.equal(control.state().sharing, true);
  await control.stop();
});

test("browser_navigate keeps a goto timeout as a failure without a committed destination", async () => {
  const fixture = makePage("https://portal.azure.com/");
  fixture.page.goto = async () => {
    throw Object.assign(new Error("page.goto: Timeout 30000ms exceeded."), {
      name: "TimeoutError",
    });
  };
  const owner = {
    kind: "pack" as const,
    id: "portal-timeout-no-commit",
    generation: 1,
    packScopeKey: "pack:portal-timeout-no-commit",
  };
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => makeBrowser([fixture.page]).browser,
    isTargetNavigationPending: () => false,
  });
  await control.approvePackOrigin("https://portal.azure.com", owner.packScopeKey);
  await control.approvePackOrigin("https://target.azure.test", owner.packScopeKey);
  await control.share(browserId, true);

  const navigate = control.packTools(owner)
    .find((tool) => tool.name === "browser_navigate")!.handler!;
  const result = await navigate(
    { url: "https://target.azure.test/settings" },
    {} as never,
  ) as { resultType: string; textResultForLlm: string };

  assert.equal(result.resultType, "failure");
  assert.match(result.textResultForLlm, /Timeout 30000ms exceeded/u);
  assert.equal(fixture.address, "https://portal.azure.com/");
  await control.stop();
});

test("browser_navigate timeout recovery still rejects an unapproved committed origin", async () => {
  const fixture = makePage("https://approved.test/");
  const prompts: string[] = [];
  fixture.page.goto = async (url: string) => {
    if (url !== "https://approved.test/go") {
      fixture.address = url;
      return null;
    }
    fixture.emitNavigation("https://evil.test/login");
    throw Object.assign(new Error("page.goto: Timeout 30000ms exceeded."), {
      name: "TimeoutError",
    });
  };
  const owner = {
    kind: "pack" as const,
    id: "portal-timeout-origin",
    generation: 1,
    packScopeKey: "pack:portal-timeout-origin",
  };
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => makeBrowser([fixture.page]).browser,
    isTargetNavigationPending: () => false,
    requestOriginApproval: async ({ origin }) => {
      prompts.push(origin);
      return false;
    },
  });
  await control.approvePackOrigin("https://approved.test", owner.packScopeKey);
  await control.share(browserId, true);

  const navigate = control.packTools(owner)
    .find((tool) => tool.name === "browser_navigate")!.handler!;
  const result = await navigate(
    { url: "https://approved.test/go" },
    {} as never,
  ) as { resultType: string; textResultForLlm: string };

  assert.equal(result.resultType, "failure");
  assert.match(result.textResultForLlm, /did not approve access to https:\/\/evil\.test/u);
  assert.deepEqual(prompts, ["https://evil.test"]);
  assert.equal(fixture.address, "https://approved.test/");
  await control.stop();
});

test("browser_navigate stops cleanly when a portal root redirects to sign-in", async () => {
  const fixture = makePage("https://ms.portal.azure.com/#home");
  let gotoOptions: Record<string, unknown> | null = null;
  fixture.page.goto = async (url: string, options?: Record<string, unknown>) => {
    gotoOptions = options ?? null;
    fixture.address = url === "https://portal.azure.com/"
      ? "https://ms.portal.azure.com/auth/login/?redirect=%2F"
      : url;
    return null;
  };
  const owner = { kind: "pack" as const, id: "portal-sign-in", generation: 1 };
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => makeBrowser([fixture.page]).browser,
  });
  await control.approvePackOrigin("https://ms.portal.azure.com");
  await control.approvePackOrigin("https://portal.azure.com");
  await control.share(browserId, true);

  const navigate = control.packTools(owner)
    .find((tool) => tool.name === "browser_navigate")!.handler!;
  const result = await navigate(
    { url: "https://portal.azure.com/" },
    {} as never,
  ) as { textResultForLlm: string; resultType: string };

  assert.equal((gotoOptions as Record<string, unknown> | null)?.waitUntil, "commit");
  assert.equal(result.resultType, "failure");
  assert.match(
    result.textResultForLlm,
    /Sign-in is required on the current page\. Take control to complete sign-in, then try again\./u,
  );
  await control.stop();
});

test("element browser actions report target-center cursor events", async () => {
  const page = makePage();
  const browser = makeBrowser([page.page]);
  const events: Array<{
    browserId: string;
    action: string;
    point: { x: number; y: number };
    sequence: number;
  }> = [];
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    onStateChanged: () => {},
    onCursorEvent: (event) => events.push(event),
    connect: async () => browser.browser,
  });
  await control.share(browserId, true);
  await getTool(control, "browser_click")({ target: "button" });
  await getTool(control, "browser_type")({ target: "input", text: "hello" });
  await getTool(control, "browser_hover")({ target: "button" });
  await getTool(control, "browser_select")({ target: "select", value: "one" });
  await getTool(control, "browser_scroll_to_element")({ target: "footer" });
  assert.deepEqual(events.map(({ action, point }) => ({ action, point })), [
    { action: "click", point: { x: 120, y: 90 } },
    { action: "type", point: { x: 120, y: 90 } },
    { action: "move", point: { x: 120, y: 90 } },
    { action: "select", point: { x: 120, y: 90 } },
    { action: "move", point: { x: 120, y: 90 } },
    { action: "move", point: { x: 120, y: 90 } },
  ]);
  assert.deepEqual(events.map((event) => event.sequence), [1, 2, 3, 4, 5, 6]);
});

test("browser state keeps the full URL for local display", async () => {
  const page = makePage("https://example.test/library/icons?filter=outline#selected");
  const browser = makeBrowser([page.page]);
  const { control } = makeControl({ onConnect: async () => browser.browser });
  await control.share(browserId, true);

  assert.equal(
    control.state().tabs?.[0]?.address,
    "https://example.test/library/icons?filter=outline#selected",
  );
  const agentOutput = await getTool(control, "browser_snapshot")({}) as string;
  assert.match(agentOutput, /Address: https:\/\/example\.test/u);
  assert.doesNotMatch(agentOutput, /library|icons|filter|selected/u);
});

test("old tool handlers cannot use a later sharing generation", async () => {
  const page = makePage();
  const browser = makeBrowser([page.page]);
  const { control } = makeControl({ onConnect: async () => browser.browser });
  await control.share(browserId, true);
  const staleClick = getTool(control, "browser_click");
  await control.share(browserId, false);
  await control.share(browserId, true);
  const result = await staleClick({ target: "button" }) as { resultType?: string };
  assert.equal(result.resultType, "failure");
  assert.equal(page.clicks, 0);
});

test("Project and Pack owners keep generation authority and site approval scopes separate", async () => {
  const page = makePage("https://initial.test/");
  const browser = makeBrowser([page.page]);
  let owner: {
    kind: "project" | "pack";
    id: string;
    generation: number;
    projectVersion?: string;
    packScopeKey?: string;
  } = {
    kind: "project",
    id: "project-one",
    generation: 1,
    projectVersion: "version-one",
  };
  const prompts: string[] = [];
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => browser.browser,
    requestOriginApproval: async ({ origin }) => {
      prompts.push(origin);
      return false;
    },
  });
  await control.share(browserId, true);

  const firstProjectTools = control.demoTools(owner);
  const firstProjectNavigate = firstProjectTools
    .find((tool) => tool.name === "browser_navigate")!.handler!;
  assert.match(String(await firstProjectNavigate({
    url: "https://project-site.test/library",
  }, {} as never)), /Opened https:\/\/project-site\.test/u);
  assert.deepEqual(prompts, []);

  owner = { ...owner, generation: 2, projectVersion: "version-two" };
  const staleProject = await firstProjectNavigate({
    url: "https://project-stale.test/",
  }, {} as never) as { resultType: string; textResultForLlm: string };
  assert.equal(staleProject.resultType, "failure");
  assert.match(staleProject.textResultForLlm, /owner changed/u);

  owner = {
    kind: "pack",
    id: "pack-one",
    generation: 3,
    packScopeKey: "pack:pack-one",
  };
  const firstPackTools = control.packTools(owner);
  const firstPackNavigate = firstPackTools
    .find((tool) => tool.name === "browser_navigate")!.handler!;
  const deniedForPack = await firstPackNavigate({
    url: "https://project-site.test/icons",
  }, {} as never) as { resultType: string };
  assert.equal(deniedForPack.resultType, "failure");
  assert.deepEqual(prompts, ["https://project-site.test"]);

  await control.approvePackOrigin("https://project-site.test/icons", "pack:pack-one");
  assert.match(String(await firstPackNavigate({
    url: "https://project-site.test/icons",
  }, {} as never)), /Opened https:\/\/project-site\.test/u);

  owner = { ...owner, generation: 4 };
  const stalePack = await firstPackNavigate({
    url: "https://project-site.test/stale",
  }, {} as never) as { resultType: string; textResultForLlm: string };
  assert.equal(stalePack.resultType, "failure");
  assert.match(stalePack.textResultForLlm, /owner changed/u);
  const currentPackNavigate = control.packTools(owner)
    .find((tool) => tool.name === "browser_navigate")!.handler!;
  assert.match(String(await currentPackNavigate({
    url: "https://project-site.test/current",
  }, {} as never)), /Opened https:\/\/project-site\.test/u);
  assert.deepEqual(prompts, ["https://project-site.test"]);

  owner = {
    kind: "pack",
    id: "pack-two",
    generation: 1,
    packScopeKey: "pack:pack-two",
  };
  const otherPackNavigate = control.packTools(owner)
    .find((tool) => tool.name === "browser_navigate")!.handler!;
  assert.equal((await otherPackNavigate({
    url: "https://project-site.test/other-pack",
  }, {} as never) as { resultType: string }).resultType, "failure");
  assert.deepEqual(prompts, [
    "https://project-site.test",
    "https://project-site.test",
  ]);
  await control.stop();
});

test("agent reads wait for the active navigation to settle for Project and Pack owners", async () => {
  for (const owner of [
    {
      kind: "project" as const,
      id: "project-read",
      generation: 1,
      projectVersion: "read-version",
    },
    {
      kind: "pack" as const,
      id: "pack-read",
      generation: 1,
      packScopeKey: "pack:pack-read",
    },
  ]) {
    const page = makePage("https://start.test/");
    const browser = makeBrowser([page.page]);
    const started = deferred<void>();
    const release = deferred<void>();
    page.page.goto = async (url: string) => {
      page.address = "about:blank";
      started.resolve();
      await release.promise;
      page.address = url;
      return null;
    };
    const control = new BrowserAgentControl({
      getTarget: () => ({ browserId, port: 43210 }),
      getOwnerToken: () => owner,
      onStateChanged: () => {},
      connect: async () => browser.browser,
    });
    await control.share(browserId, true);
    if (owner.kind === "pack") {
      await control.approvePackOrigin("https://start.test/", owner.packScopeKey);
      await control.approvePackOrigin("https://settled.test/page", owner.packScopeKey);
    }
    const tools = owner.kind === "pack" ? control.packTools(owner) : control.demoTools(owner);
    const navigate = tools.find((tool) => tool.name === "browser_navigate")!.handler!;
    const snapshot = tools.find((tool) => tool.name === "browser_snapshot")!.handler!;
    const navigating = navigate({ url: "https://settled.test/page" }, {} as never);
    await started.promise;
    const reading = snapshot({}, {} as never);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(page.snapshots, 0, owner.kind);
    release.resolve();
    assert.match(String(await navigating), /Opened https:\/\/settled\.test/u);
    assert.match(String(await reading), /Address: https:\/\/settled\.test/u);
    assert.equal(page.snapshots, 1);

    page.address = "about:blank";
    const blank = await snapshot({}, {} as never) as {
      resultType: string;
      textResultForLlm: string;
    };
    assert.equal(blank.resultType, "failure");
    assert.match(blank.textResultForLlm, /http or https/iu);
    assert.equal(control.state().sharing, false);
    await control.stop();
  }
});

test("viewport capture keeps the preset size independent of renderer fit scale", async () => {
  for (const owner of [
    {
      kind: "project" as const,
      id: "project-preset",
      generation: 1,
      projectVersion: "preset-version",
    },
    {
      kind: "pack" as const,
      id: "pack-preset",
      generation: 1,
      packScopeKey: "pack:pack-preset",
    },
  ]) {
    const page = makePage("https://preset.test/");
    const browser = makeBrowser([page.page]);
    const control = new BrowserAgentControl({
      getTarget: () => ({ browserId, port: 43210 }),
      getOwnerToken: () => owner,
      onStateChanged: () => {},
      connect: async () => browser.browser,
      encodeViewportImage: () => new Uint8Array(Buffer.from("jpeg")),
    });
    await control.share(browserId, true);
    await control.selectViewport("wide-1600");
    // The native host applies the preset with bounds and ZoomFactor; a CDP override would double it.
    assert.deepEqual(page.viewport, { width: 0, height: 0 });
    assert.equal(control.state().viewport?.id, "wide-1600");
    if (owner.kind === "pack") {
      await control.approvePackOrigin("https://preset.test/", owner.packScopeKey);
      const screenshot = control.packTools(owner)
        .find((tool) => tool.name === "browser_screenshot")!.handler!;
      assert.equal((await screenshot({}, {} as never) as { resultType: string }).resultType, "success");
      assert.deepEqual(page.screenshotOptions, {
        type: "png",
        fullPage: false,
        animations: "disabled",
        caret: "hide",
        timeout: 8_000,
      });
    }
    assert.deepEqual(page.viewport, { width: 0, height: 0 });
    await control.stop();
  }
});

test("revoking while Playwright connects closes the late connection", async () => {
  const page = makePage();
  const browser = makeBrowser([page.page]);
  const connection = deferred<Browser>();
  const connectStarted = deferred<void>();
  const { control } = makeControl({
    onConnect: async () => {
      connectStarted.resolve();
      return connection.promise;
    }
  });
  const sharing = control.share(browserId, true);
  await connectStarted.promise;
  await control.stop();
  connection.resolve(browser.browser);
  await assert.rejects(sharing, /no longer current/);
  assert.equal(browser.closeCount, 1);
  assert.equal(control.state().sharing, false);
});

test("ambiguous pages and unsafe navigation arguments fail closed", async () => {
  const first = makePage();
  const second = makePage("https://other.test/");
  const browser = makeBrowser([first.page, second.page]);
  const { control } = makeControl({ onConnect: async () => browser.browser });
  await control.share(browserId, true);
  const listed = JSON.parse(await getTool(control, "browser_list_tabs")({}) as string) as {
    tabs: unknown[];
  };
  assert.equal(listed.tabs.length, 1);

  const singleBrowser = makeBrowser([first.page]);
  const single = makeControl({ onConnect: async () => singleBrowser.browser }).control;
  await single.share(browserId, true);
  const navigate = getTool(single, "browser_navigate");
  const result = await navigate({ url: "file:///C:/Users/author/private.txt" }) as { resultType?: string };
  assert.equal(result.resultType, "failure");
  assert.equal(first.navigations, 0);
  first.address = "file:///C:/Users/author/private.txt";
  const blockedPage = await getTool(single, "browser_snapshot")({}) as { resultType?: string };
  assert.equal(blockedPage.resultType, "failure");
  assert.equal(single.state().sharing, false);
});

test("credential fields stay blocked", async () => {
  const page = makePage();
  const browser = makeBrowser([page.page]);
  const { control } = makeControl({ onConnect: async () => browser.browser });
  await control.share(browserId, true);

  const type = getTool(control, "browser_type");
  for (const [inputType, autocomplete] of [
    ["password", null],
    ["text", "username"],
    ["text", "one-time-code"],
    ["text", "cc-number"]
  ] as const) {
    page.setField(inputType, autocomplete);
    const secret = await type({ target: "input", text: "not-for-the-agent" }) as { resultType?: string };
    assert.equal(secret.resultType, "failure");
    assert.equal(page.fills, 0);
  }

  page.setField("text");
  assert.equal(await type({ target: "input", text: "hello" }), "Entered text in input.");
  assert.equal(page.fills, 1);
});

test("browser agent IPC rejects untrusted or malformed requests and scopes stop to its page", async () => {
  const page = makePage();
  const browser = makeBrowser([page.page]);
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    onStateChanged: () => undefined,
    connect: async () => browser.browser
  });
  const handlers = new Map<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown>();
  let cancelCount = 0;
  const trustedSender = {};
  const trustedWindow = { webContents: trustedSender } as never;
  const dispose = registerBrowserAgentIpc({
    ipcMain: {
      handle: (channel: string, handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown) =>
        handlers.set(channel, handler),
      removeHandler: (channel: string) => { handlers.delete(channel); }
    } as never,
    requireTrustedWindow: (event) => {
      if (event.sender !== trustedSender) throw new Error("untrusted window");
      return trustedWindow;
    },
    getControl: () => control,
    cancelChatWork: async () => { cancelCount += 1; }
  });
  const invoke = async (channel: string, sender: unknown, ...args: unknown[]) => {
    const handler = handlers.get(channel);
    assert.ok(handler);
    return handler({ sender } as IpcMainInvokeEvent, ...args);
  };
  try {
    await assert.rejects(invoke(browserAgentChannels.state, {}), /untrusted window/);
    await assert.rejects(invoke(browserAgentChannels.share, trustedSender, browserId, "yes"), /expected boolean/);
    await invoke(browserAgentChannels.share, trustedSender, browserId, true);
    const activeTabId = control.state().tabs?.[0]?.tabId;
    assert.ok(activeTabId);
    const selected = await invoke(
      browserAgentChannels.selectTab,
      trustedSender,
      activeTabId,
    ) as ReturnType<BrowserAgentControl["state"]>;
    assert.equal(selected.tabs?.[0]?.active, true);
    await assert.rejects(
      invoke(browserAgentChannels.share, trustedSender, secondBrowserId, false),
      /no longer current/
    );
    assert.equal(cancelCount, 0);
    assert.equal(control.state().browserId, browserId);
    await invoke(browserAgentChannels.share, trustedSender, browserId, false);
    assert.equal(cancelCount, 1);
    assert.equal(browser.closeCount, 1);
  } finally {
    dispose();
    assert.equal(handlers.size, 0);
  }
});

test("browser stop IPC cancels Chat while a bound browser disconnect is still pending", async () => {
  const page = makePage();
  const browser = makeBrowser([page.page]);
  const closeStarted = deferred<void>();
  const closeRelease = deferred<void>();
  const originalClose = browser.browser.close.bind(browser.browser);
  browser.browser.close = async () => {
    closeStarted.resolve();
    await closeRelease.promise;
    await originalClose();
  };
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    onStateChanged: () => undefined,
    connect: async () => browser.browser,
  });
  const handlers = new Map<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown>();
  let cancelled = 0;
  const sender = {};
  const window = { webContents: sender } as never;
  const dispose = registerBrowserAgentIpc({
    ipcMain: {
      handle: (channel: string, handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown) =>
        handlers.set(channel, handler),
      removeHandler: (channel: string) => { handlers.delete(channel); },
    } as never,
    requireTrustedWindow: () => window,
    getControl: () => control,
    cancelChatWork: async () => { cancelled++; },
  });
  try {
    const invoke = handlers.get(browserAgentChannels.share)!;
    await invoke({ sender } as IpcMainInvokeEvent, browserId, true);
    const stopping = invoke(
      { sender } as IpcMainInvokeEvent,
      browserId,
      false,
    ) as Promise<ReturnType<BrowserAgentControl["state"]>>;
    await closeStarted.promise;
    assert.equal(cancelled, 1);
    closeRelease.resolve();
    const result = await stopping;
    assert.equal(result.sharing, false);
  } finally {
    closeRelease.resolve();
    dispose();
  }
});

test("stale browser stop cannot cancel or stop a replacement connection", async () => {
  const firstPage = makePage();
  const firstBrowser = makeBrowser([firstPage.page]);
  const replacementPage = makePage();
  const replacementBrowser = makeBrowser([replacementPage.page]);
  let target = { browserId, port: 43210 };
  const replacementConnect = deferred<Browser>();
  let connectCount = 0;
  const control = new BrowserAgentControl({
    getTarget: () => target,
    onStateChanged: () => undefined,
    connect: async () => {
      connectCount++;
      return connectCount === 1
        ? firstBrowser.browser
        : replacementConnect.promise;
    },
  });
  await control.share(browserId, true);
  target = { browserId: secondBrowserId, port: 43211 };
  const replacing = control.share(secondBrowserId, true);
  await Promise.resolve();
  await assert.rejects(control.share(browserId, false), /no longer current/u);
  assert.equal(control.state().sharing, false);
  assert.equal(replacementBrowser.closeCount, 0);

  replacementConnect.resolve(replacementBrowser.browser);
  await replacing;
  assert.equal(control.state().sharing, true);
  assert.equal(control.state().browserId, secondBrowserId);
  assert.equal(replacementBrowser.closeCount, 0);
  assert.equal(await getTool(control, "browser_click")({ target: "button" }),
    "Clicked button. Address: https://example.test");
  assert.equal(replacementPage.clicks, 1);
  await control.stop();
});

test("duplicate stop joins cleanup so a queued same-browser share remains active", async () => {
  const firstPage = makePage();
  const firstBrowser = makeBrowser([firstPage.page]);
  const replacementPage = makePage();
  const replacementBrowser = makeBrowser([replacementPage.page]);
  const closeStarted = deferred<void>();
  const closeRelease = deferred<void>();
  const originalClose = firstBrowser.browser.close.bind(firstBrowser.browser);
  firstBrowser.browser.close = async () => {
    closeStarted.resolve();
    await closeRelease.promise;
    await originalClose();
  };
  let connects = 0;
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    onStateChanged: () => undefined,
    connect: async () => {
      connects++;
      return connects === 1 ? firstBrowser.browser : replacementBrowser.browser;
    },
  });
  await control.share(browserId, true);
  const stopping = control.share(browserId, false);
  await closeStarted.promise;
  const sharingAgain = control.share(browserId, true);
  const duplicateStop = control.share(browserId, false);
  closeRelease.resolve();
  await Promise.all([stopping, duplicateStop, sharingAgain]);

  assert.equal(connects, 2);
  assert.equal(control.state().sharing, true);
  assert.equal(firstBrowser.closeCount, 1);
  assert.equal(replacementBrowser.closeCount, 0);
  assert.equal(await getTool(control, "browser_click")({ target: "button" }),
    "Clicked button. Address: https://example.test");
  assert.equal(replacementPage.clicks, 1);
  await control.stop();
});

test("browser inventory discovery paginates, deduplicates repeated IDs, and rejects stale hashes and off-origin redirects", async () => {
  let currentUrl = "https://iconcloud.example/azure?page=1";
  let currentPageIndex = 0;
  let redirectTarget = "https://evil.example/icon.png";
  const page1Items = [
    { stableId: "az-1", name: "Compute", selector: "#az-1", kind: "svg" as const },
    { stableId: "az-2", name: "Storage", selector: "#az-2", kind: "image" as const },
  ];
  const page2Items = [
    { stableId: "az-3", name: "Network", selector: "#az-3", kind: "svg" as const },
  ];
  let duplicateOnPage2 = false;

  const mockPage = {
    url: () => currentUrl,
    isClosed: () => false,
    locator: (sel: string) => {
      if (sel === "img, svg") {
        const items = currentPageIndex === 0
          ? page1Items
          : duplicateOnPage2
            ? [{ stableId: "az-1", name: "Compute", selector: "#dup", kind: "svg" as const }]
            : page2Items;
        return {
          count: async () => items.length,
          evaluateAll: async () => items,
        };
      }
      return {
        first: () => ({
          count: async () => (currentPageIndex === 0 ? 1 : 0),
          evaluate: async () => false,
          click: async () => {
            currentPageIndex = 1;
            currentUrl = "https://iconcloud.example/azure?page=2";
          },
        }),
      };
    },
    evaluate: async (_fn: unknown, value: unknown) => {
      if (value && typeof value === "object" && "key" in value && "selector" in value) {
        throw new Error("Mutation observers are unavailable in this mock.");
      }
      const entries = Array.isArray(value)
        ? value
        : value && typeof value === "object" && "entries" in value
          ? (value as { entries: unknown[] }).entries
          : null;
      return entries
      ? entries.map((entry) => {
          const { selector, stableId } = entry as { selector: string; stableId?: string };
          if (selector === "#az-1" || selector === "#az-3") {
            return {
              ...(stableId ? { stableId } : {}),
              kind: "svg" as const,
              content: `<svg xmlns="http://www.w3.org/2000/svg" id="${selector.slice(1)}"></svg>`,
              identityContent: `<svg xmlns="http://www.w3.org/2000/svg" id="${selector.slice(1)}"></svg>`,
              sourceUrl: null,
            };
          }
          return {
            ...(stableId ? { stableId } : {}),
            kind: "image" as const,
            content: null,
            sourceUrl: "https://iconcloud.example/icons/az-2.png",
          };
        })
      : 0;
    },
    goto: async (url: string) => {
      currentUrl = url;
      currentPageIndex = url.includes("page=2") ? 1 : 0;
    },
  };
  const mockBrowser = {
    contexts: () => [{ pages: () => [mockPage] }],
    on: () => {},
    close: async () => {},
  };

  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    onStateChanged: () => undefined,
    connect: async () => mockBrowser as never,
    iconHopTransport: async () => ({
      status: 302,
      headers: { location: redirectTarget },
    }),
  });
  await control.share(browserId, true);

  const discovery = await control.discoverIconInventory(browserId);
  assert.equal(discovery.totalCount, 3);
  assert.deepEqual(discovery.items.map((i) => i.stableId), ["az-1", "az-2", "az-3"]);

  // Stale inventory hash is rejected.
  await assert.rejects(
    control.acquireIconInventory(browserId, {
      pageUrl: discovery.pageUrl,
      inventoryHash: "0".repeat(64),
      expectedCount: 3,
      items: discovery.items,
    }),
    /stale or no longer matches/u,
  );

  // Off-origin redirect during image fetch is rejected.
  await assert.rejects(
    control.acquireIconInventory(browserId, {
      pageUrl: discovery.pageUrl,
      inventoryHash: discovery.inventoryHash,
      expectedCount: 3,
      items: discovery.items,
    }),
    /redirected outside the permitted origins/u,
  );

  // Identical source identities across pages count once.
  currentPageIndex = 0;
  currentUrl = "https://iconcloud.example/azure?page=1";
  duplicateOnPage2 = true;
  const overlap = await control.discoverIconInventory(browserId);
  assert.equal(overlap.unresolved.length, 0);
  assert.equal(overlap.duplicateCount, 1);
  assert.equal(overlap.totalCount, 2);
  assert.equal(overlap.uniqueContentCount, 2);

  // Revoking share blocks acquisition.
  await control.stop();
  await assert.rejects(
    control.acquireIconInventory(browserId, {
      pageUrl: discovery.pageUrl,
      inventoryHash: discovery.inventoryHash,
      expectedCount: 3,
      items: discovery.items,
    }),
    /stale or no longer matches/u,
  );
});

test("acquireIconInventory rejects a closed cached tab while another tab remains", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const context = await realBrowser.newContext();
  const discoveredPage = await context.newPage();
  await discoveredPage.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: '<main id="grid"><button data-icon-id="one" aria-label="One"><svg><circle/></svg></button></main>',
  }));
  await discoveredPage.goto("https://example.test/icons");
  const remainingPage = await context.newPage();
  await remainingPage.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: '<main><p>Other tab</p></main>',
  }));
  await remainingPage.goto("https://example.test/other");
  const { control } = makeControl({
    onConnect: async () => makeBrowser([discoveredPage, remainingPage]).browser,
  });
  await control.share(browserId, true);
  const discovered = await control.discoverIconInventory(browserId, {
    containerSelector: "#grid",
  });
  await discoveredPage.close();
  await assert.rejects(
    control.acquireIconInventory(browserId, {
      pageUrl: discovered.pageUrl,
      inventoryHash: discovered.inventoryHash,
      expectedCount: discovered.totalCount,
    }),
    /inventory tab is no longer open/u,
  );
  await control.stop();
});

test("acquireIconInventory follows a replacement page at the same inventory address", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const context = await realBrowser.newContext();
  const page = await context.newPage();
  await page.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: '<main id="grid"><button data-icon-id="one" aria-label="One"><svg><circle/></svg></button></main>',
  }));
  await page.goto("https://example.test/icons");
  const { control } = makeControl({
    onConnect: async () => makeBrowser([page]).browser,
  });
  await control.share(browserId, true);
  const discovered = await control.discoverIconInventory(browserId, {
    containerSelector: "#grid",
  });
  await page.close();
  const replacement = await context.newPage();
  await replacement.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: '<main id="grid"><button data-icon-id="one" aria-label="One"><svg><circle/></svg></button></main>',
  }));
  await replacement.goto("https://example.test/icons");
  const replacementView = control as unknown as {
    connections: Map<string, Browser>;
    browser: Browser;
  };
  const replacementBrowser = makeBrowser([replacement]).browser;
  replacementView.connections.set(browserId, replacementBrowser);
  replacementView.browser = replacementBrowser;

  const acquired = await control.acquireIconInventory(browserId, {
    pageUrl: discovered.pageUrl,
    inventoryHash: discovered.inventoryHash,
    expectedCount: discovered.totalCount,
  });

  assert.equal(acquired.length, 1);
  assert.equal(acquired[0]?.name, "One");
  await control.stop();
});

test("discoverIconInventory targets the icon grid, excludes page chrome, preserves button names, and reports partial totals", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  await page.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: `
    <html>
      <body>
        <header><svg width="32" height="32" aria-label="Site Brand"><rect width="32" height="32"/></svg></header>
        <aside><button aria-label="General Collection"><svg width="16" height="16"><circle cx="8" cy="8" r="6"/></svg></button></aside>
        <main>
          <div id="icon-grid" style="min-height: 2000px">
            <button data-icon-id="az-vm" aria-label="Virtual Machines">
              <svg aria-hidden="true" width="24" height="24"><path d="M1 1h20v20H1z"/></svg>
            </button>
            <button data-icon-id="az-blob">
              <svg aria-hidden="true" width="24" height="24"><path d="M2 2h20v20H2z"/></svg>
              <span>Storage Blob</span>
            </button>
          </div>
        </main>
        <script>
          let loaded = false;
          window.addEventListener("scroll", () => {
            if (loaded) return;
            loaded = true;
            const btn = document.createElement("button");
            btn.setAttribute("data-icon-id", "az-func");
            btn.setAttribute("aria-label", "Function Apps");
            btn.innerHTML = '<svg aria-hidden="true" width="24" height="24"><path d="M3 3h20v20H3z"/></svg>';
            document.getElementById("icon-grid").appendChild(btn);
          });

        </script>
      </body>
    </html>
    `,
  }));
  await page.goto("https://example.test/browse/azure-icons");
  const browser = makeBrowser([page]);
  const { control } = makeControl({ onConnect: async () => browser.browser });
  await control.share(browserId, true);

  // Without containerSelector and before scroll: excludes header/aside and preserves button names.
  const initial = await control.discoverIconInventory(browserId);
  assert.deepEqual(
    initial.items.map((item) => ({ stableId: item.stableId, name: item.name })),
    [
      { stableId: "az-vm", name: "Virtual Machines" },
      { stableId: "az-blob", name: "Storage Blob" },
    ],
  );

  const partial = await control.discoverIconInventory(browserId, { expectedTotal: 3 });
  assert.equal(partial.countGap, 1);
  assert.equal(partial.totalCount, 2);

  // With scrollToLoad enabled and containerSelector targeting the grid, lazy-loaded icon is included.
  const full = await control.discoverIconInventory(browserId, {
    containerSelector: "#icon-grid",
    scrollToLoad: true,
    expectedTotal: 3,
  });
  assert.deepEqual(
    full.items.map((item) => ({ stableId: item.stableId, name: item.name })),
    [
      { stableId: "az-vm", name: "Virtual Machines" },
      { stableId: "az-blob", name: "Storage Blob" },
      { stableId: "az-func", name: "Function Apps" },
    ],
  );
  await control.stop();
});

test("icon discovery ignores an icon tile named Next as pagination", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  await page.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: `
      <main><div role="list" id="icons">
        <button class="icon-tile" aria-label="Next" onclick="document.body.dataset.opened='next-icon'">
          <svg><path d="M1 1h8v8H1z"/></svg>
        </button>
      </div></main>
    `,
  }));
  await page.goto("https://example.test/icons");
  const browser = makeBrowser([page]);
  const { control } = makeControl({ onConnect: async () => browser.browser });
  await control.share(browserId, true);

  const inventory = await control.discoverIconInventory(browserId, {
    containerSelector: "#icons",
    nextPageSelector: "#icons button",
  });
  assert.equal(inventory.totalCount, 1);
  assert.equal(inventory.partial, false);
  assert.equal(await page.getAttribute("body", "data-opened"), null);
  await control.stop();
});

test("icon discovery stops repeated pages and keeps page-independent identities", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  await page.route("https://example.test/**", (route) => {
    const pathname = new URL(route.request().url()).pathname;
    const icons = pathname === "/page-2"
      ? [["Second", "M2 2h8v8H2z"], ["Third", "M3 3h8v8H3z"]]
      : pathname === "/page-3"
        ? [["Fourth", "M4 4h8v8H4z"], ["Fifth", "M5 5h8v8H5z"]]
        : [["First", "M1 1h8v8H1z"], ["Second", "M2 2h8v8H2z"]];
    const next = pathname === "/page-3"
      ? ""
      : `<a rel="next" href="${pathname === "/page-2" ? "/page-3" : "/page-2"}">Continue</a>`;
    return route.fulfill({
      contentType: "text/html",
      body: `<main role="list">${icons.map(([name, shape]) =>
        `<button data-icon-id="${name}" aria-label="${name}"><svg><path d="${shape}"/></svg></button>`
      ).join("")}</main>${next}`,
    });
  });
  await page.goto("https://example.test/page-1");
  const browser = makeBrowser([page]);
  const { control } = makeControl({ onConnect: async () => browser.browser });
  await control.share(browserId, true);

  const inventory = await control.discoverIconInventory(browserId, {
    containerSelector: "main",
  });
  assert.equal(inventory.totalCount, 5);
  assert.ok((inventory.observedCount ?? 0) >= 6);
  assert.equal(inventory.partial, false);
  assert.equal(new URL(page.url()).pathname, "/page-3");
  await control.stop();
});

test("unnamed SVG deduplication ignores raw-label differences when the chosen name and content match", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  await page.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: `
      <main>
        <button data-icon-id="first" aria-label="Raw first"><svg aria-label="Raw first"><circle r="4"/></svg><span>Alex Morgan Doe</span></button>
        <button data-icon-id="second" aria-label="Raw second"><svg aria-label="Raw second"><circle r="4"/></svg><span>Alex Morgan Doe</span></button>
      </main>
    `,
  }));
  await page.goto("https://example.test/icons");
  const browser = makeBrowser([page]);
  const { control } = makeControl({ onConnect: async () => browser.browser });
  await control.share(browserId, true);

  const inventory = await control.discoverIconInventory(browserId, {
    containerSelector: "main",
    nameSelector: "span",
  });
  assert.equal(inventory.totalCount, 1);
  assert.equal(inventory.items[0]?.displayName, "Alex Morgan Doe");
  await control.stop();
});

test("explained exact duplicate closes the expected count gap but unexplained gaps stay partial", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  await page.route("https://example.test/**", (route) => {
    const category = route.request().url().includes("second") ? "Second" : "First";
    return route.fulfill({
      contentType: "text/html",
      body: `
        <nav>
          <a data-category href="/first">First</a>
          <a data-category href="/second">Second</a>
        </nav>
        <main>
          <button data-icon-id="${category === "First" ? "duplicate" : "duplicate"}"
            aria-label="Repeated"><svg><circle r="4"/></svg></button>
        </main>
      `,
    });
  });
  await page.goto("https://example.test/first");
  const browser = makeBrowser([page]);
  const { control } = makeControl({ onConnect: async () => browser.browser });
  await control.share(browserId, true);

  const explained = await control.discoverIconInventory(browserId, {
    containerSelector: "main",
    categorySelector: "[data-category]",
    expectedTotal: 2,
  });
  assert.equal(explained.totalCount, 1);
  assert.equal(explained.partial, false);
  assert.equal(explained.findings.length, 1);
  assert.match(explained.findings[0]!.message, /Repeated.*First.*Second/u);

  const unexplained = await control.discoverIconInventory(browserId, {
    containerSelector: "main",
    categorySelector: "[data-category]",
    expectedTotal: 3,
  });
  assert.equal(unexplained.totalCount, 1);
  assert.equal(unexplained.partial, true);
  assert.equal(unexplained.findings.length, 1);
  await control.stop();
});

test("icon discovery preserves nonsecret query values and strips secret values", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  await page.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: '<main><button aria-label="Named"><svg><circle r="4"/></svg></button></main>',
  }));
  await page.goto(
    "https://example.test/icons?variants=all&size=20&access_token=secret-value&accessToken=camel" +
      "&apiKey=api-secret&X-Amz-Credential=aws-secret&unknown=value&view=https%3A%2F%2Fevil.test",
  );
  const browser = makeBrowser([page]);
  const { control } = makeControl({ onConnect: async () => browser.browser });
  await control.share(browserId, true);

  const inventory = await control.discoverIconInventory(browserId, {
    containerSelector: "main",
  });
  const replay = new URL(inventory.pageUrl);
  assert.equal(replay.searchParams.get("variants"), "all");
  assert.equal(replay.searchParams.get("size"), "20");
  assert.equal(replay.searchParams.has("access_token"), false);
  assert.equal(replay.searchParams.has("accessToken"), false);
  assert.equal(replay.searchParams.has("apiKey"), false);
  assert.equal(replay.searchParams.has("X-Amz-Credential"), false);
  assert.equal(replay.searchParams.has("unknown"), false);
  assert.equal(replay.searchParams.has("view"), false);
  assert.equal(new URL(inventory.items[0]!.pageUrl).searchParams.has("access_token"), false);
  assert.equal(inventory.partial, true);
  assert.match(JSON.stringify(inventory.unresolvedTargets), /cannot be replayed safely/u);
  assert.doesNotMatch(JSON.stringify(inventory), /secret-value|api-secret|aws-secret/u);
  await control.stop();
});

test("large icon grid settle fingerprints stay compact", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  const longPath = "M1 1".padEnd(20_000, "0");
  await page.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: `<main>${Array.from({ length: 300 }, (_, index) =>
      `<button data-icon-id="${index}" aria-label="Icon ${index}"><svg data-value="${longPath}"><path d="M1 1h8v8H1z"/></svg></button>`).join("")}</main>`,
  }));
  await page.goto("https://example.test/icons");
  const browser = makeBrowser([page]);
  const { control } = makeControl({ onConnect: async () => browser.browser });
  await control.share(browserId, true);

  const snapshot = await (control as unknown as {
    iconGridSnapshot(
      page: Page,
      iconSelector: string,
      controlSelector: string | null,
    ): Promise<{ fingerprint: string; count: number }>;
  }).iconGridSnapshot(page, "main svg", null);
  assert.equal(snapshot.count, 300);
  assert.ok(snapshot.fingerprint.length < 100);
  await control.stop();
});

test("viewport grid settling ignores offscreen icon mutations in a large grid", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage({ viewport: { width: 800, height: 120 } });
  await page.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: `
      <style>
        main { height: 5000px; }
        #grid { display: grid; grid-template-columns: repeat(10, 40px); }
        button { width: 40px; height: 40px; }
      </style>
      <main>
        <section id="grid">${Array.from({ length: 5_400 }, (_, index) =>
          `<button data-icon-id="${index}"><svg width="24" height="24"><path d="M0 0h${index % 9 + 1}v8z"/></svg></button>`
        ).join("")}</section>
      </main>
    `,
  }));
  await page.goto("https://example.test/icons");
  const { control } = makeControl({ onConnect: async () => makeBrowser([page]).browser });
  await control.share(browserId, true);
  const snapshotGrid = control as unknown as {
    iconGridSnapshot(
      page: Page,
      iconSelector: string,
      controlSelector: string | null,
      viewportOnly?: boolean,
    ): Promise<{ fingerprint: string; count: number }>;
  };
  assert.equal((await snapshotGrid.iconGridSnapshot(page, "#grid svg", null)).count, 5_400);
  assert.ok((await snapshotGrid.iconGridSnapshot(page, "#grid svg", null, true)).count < 100);
  const tabId = control.state().tabs?.[0]?.tabId;
  assert.ok(tabId);
  const fullBefore = await snapshotGrid.iconGridSnapshot(page, "#grid svg", null);
  const viewportBefore = await snapshotGrid.iconGridSnapshot(page, "#grid svg", null, true);
  await page.locator("#grid path").nth(200).evaluate((element) =>
    element.setAttribute("d", "M0 0h19v8z"));
  const fullAfter = await snapshotGrid.iconGridSnapshot(page, "#grid svg", null);
  const viewportAfter = await snapshotGrid.iconGridSnapshot(page, "#grid svg", null, true);
  assert.notEqual(fullAfter.fingerprint, fullBefore.fingerprint);
  assert.equal(viewportAfter.fingerprint, viewportBefore.fingerprint);
  const offscreenMutations = await page.evaluate(() => {
    const icons = document.querySelectorAll("#grid path");
    let mutation = 0;
    const interval = window.setInterval(() => {
      const icon = icons[Math.max(200, mutation % icons.length)];
      icon?.setAttribute("d", `M0 0h${mutation++ % 20 + 1}v8z`);
    }, 20);
    return interval;
  });
  try {
    const settled = await (control as unknown as {
      waitForSettledIconGrid(input: {
        page: Page;
        iconSelector: string;
        controlSelector: string | null;
        generation: number;
        browserId: string;
        tabId: string;
        deadline: number;
        viewportOnly?: boolean;
      }): Promise<{ count: number }>;
    }).waitForSettledIconGrid({
      page,
      iconSelector: "#grid svg",
      controlSelector: null,
      generation: 1,
      browserId,
      tabId,
      deadline: Date.now() + 1_500,
      viewportOnly: true,
    });
    assert.ok(settled.count < 100);
  } finally {
    await page.evaluate((interval) => window.clearInterval(interval), offscreenMutations);
  }
  await control.stop();
});

test("icon grid readiness budget starts after setup and the browser action", async () => {
  const realNow = Date.now;
  let now = 0;
  Date.now = () => now += 25;
  const observation = {
    supported: true,
    fingerprint: "1:stable",
    count: 1,
    address: "https://example.test/icons",
    controlIdentity: null,
    observationId: "main",
  };
  const page = {
    url: () => observation.address,
    isClosed: () => false,
    locator: () => ({
      evaluateAll: async () => observation,
      count: async () => 1,
    }),
    evaluate: async (_callback: unknown, argument?: unknown) => {
      if (argument && typeof argument === "object" &&
          "key" in argument && "selector" in argument) {
        now += 9_500;
      }
      return 0;
    },
  } as unknown as Page;
  const { control } = makeControl({ pages: [page] });
  await control.share(browserId, true);
  const tabId = control.state().tabs?.[0]?.tabId;
  assert.ok(tabId);
  try {
    const settled = await (control as unknown as {
      waitForSettledIconGrid(input: {
        page: Page;
        iconSelector: string;
        controlSelector: string | null;
        generation: number;
        browserId: string;
        tabId: string;
        previousFingerprint: string;
        click: () => Promise<void>;
      }): Promise<{ fingerprint: string }>;
    }).waitForSettledIconGrid({
      page,
      iconSelector: "#grid svg",
      controlSelector: null,
      generation: 1,
      browserId,
      tabId,
      previousFingerprint: "0:old",
      click: async () => { now += 750; },
    });
    assert.equal(settled.fingerprint, "1:stable");
  } finally {
    Date.now = realNow;
    await control.stop();
  }
});

test("icon discovery applies the 10,000 limit after deduplication", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  await page.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: `<main>${Array.from({ length: 10_020 }, (_, index) =>
      `<button data-icon-id="same" aria-label="Same"><svg><path d="M1 1h8v8H1z"/></svg></button>`).join("")}</main>`,
  }));
  await page.goto("https://example.test/icons");
  const browser = makeBrowser([page]);
  const { control } = makeControl({ onConnect: async () => browser.browser });
  await control.share(browserId, true);

  const inventory = await control.discoverIconInventory(browserId, {
    containerSelector: "main",
  });
  assert.equal(inventory.totalCount, 1);
  assert.ok((inventory.observedCount ?? 0) > 10_000);
  assert.equal(inventory.partial, false);
  await control.stop();
});

test("icon discovery keeps scrolling past 60 seconds while a grid grows", () => {
  const clock = { now: 0 };
  const deadline = clock.now + iconDiscoveryScrollBudgetMs(8_547);
  let uniqueCount = 1;
  clock.now = 60_001;
  assert.equal(canContinueIconDiscoveryScroll({
    now: clock.now,
    deadline,
    round: 143,
    maxRounds: 1_024,
    uniqueCount,
    expectedTotal: 8_547,
    limitReached: false,
  }), true);
  uniqueCount = 8_547;
  assert.equal(canContinueIconDiscoveryScroll({
    now: clock.now,
    deadline,
    round: 143,
    maxRounds: 1_024,
    uniqueCount,
    expectedTotal: 8_547,
    limitReached: false,
  }), false);
  assert.equal(iconDiscoveryScrollBudgetMs(8_547), 256_410);
  assert.match(iconDiscoveryScrollLimitReason({
    now: deadline,
    deadline,
    rounds: 10,
    maxRounds: 1_024,
  })!, /time limit/u);
  assert.match(iconDiscoveryScrollLimitReason({
    now: 1,
    deadline: 10_000,
    rounds: 1_024,
    maxRounds: 1_024,
  })!, /round limit/u);
});

test("icon discovery returns a partial inventory at 10,000 unique icons", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  await page.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: `<main>${Array.from({ length: 10_001 }, (_, index) =>
      `<button data-icon-id="icon-${index}" aria-label="Icon ${index}"><svg><path d="M${index % 7} 1h8v8H1z"/></svg></button>`).join("")}</main>`,
  }));
  await page.goto("https://example.test/icons");
  const browser = makeBrowser([page]);
  const { control } = makeControl({ onConnect: async () => browser.browser });
  await control.share(browserId, true);

  const inventory = await control.discoverIconInventory(browserId, {
    containerSelector: "main",
    expectedTotal: 10_001,
  });
  assert.equal(inventory.totalCount, 10_001);
  assert.equal(inventory.expectedTotal, 10_001);
  assert.equal(inventory.countGap, 0);
  assert.equal(inventory.partial, false);
  await control.stop();
});

test("discoverIconInventory rejects id-like labels and groups GUID-backed tiles by real categories", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  await page.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: `
      <main>
        <nav>
          <a class="category" href="/browse/azure-icons/compute">Compute 38</a>
          <a class="category" href="/browse/azure-icons/storage">Storage 18</a>
        </nav>
        <section id="icon-grid">
          <h2>Compute</h2>
          <button class="tile" data-icon-id="aabde0b6-2289-4d6f-8be8-5bb670bc80c0"
            aria-label="Virtual Machines"><svg id="uuid-c6c3f75e-5369-448e-b895-3f99fb11bebe"
              width="18" height="18"><path d="M1 1h16v16H1z"/></svg></button>
          <button class="tile" data-icon-id="b7c2a418-e983-45bb-8b22-a3ab53d9ffdb"
            title="Availability Sets"><svg width="18" height="18"><path d="M2 2h14v14H2z"/></svg></button>
        </section>
      </main>
    `,
  }));
  await page.goto("https://example.test/browse/azure-icons/compute");
  const browser = makeBrowser([page]);
  const { control } = makeControl({ onConnect: async () => browser.browser });
  await control.share(browserId, true);

  const inventory = await control.discoverIconInventory(browserId, {
    containerSelector: "#icon-grid",
    categorySelector: "nav .category",
  });
  assert.deepEqual(inventory.items.map((item) => item.name), [
    "Virtual Machines",
    "Availability Sets",
  ]);
  assert.deepEqual(inventory.items.map((item) => item.categoryPath), [
    ["Compute"],
    ["Compute"],
  ]);
  assert.ok(inventory.items.every((item) =>
    item.keywords?.includes("compute") && item.keywords?.length > 1));
  await control.stop();
});

test("discoverIconInventory finds library category navigation without a supplied selector", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  await page.route("https://example.test/**", (route) => {
    const pathname = new URL(route.request().url()).pathname;
    const category = pathname.endsWith("/storage") ? "Storage" : "Compute";
    const name = category === "Storage" ? "Azure Fileshares" : "Virtual Machines";
    return route.fulfill({
      contentType: "text/html",
      body: `
        <nav>
          <a href="/browse/azure-icons/compute">Compute 38</a>
          <a href="/browse/azure-icons/storage">Storage 18</a>
        </nav>
        <main id="grid">
          <button class="icon-tile" data-icon-id="${category.toLowerCase()}-${name}" aria-label="${name}">
            <svg width="18" height="18">${category === "Storage"
              ? '<rect width="16" height="16"/>'
              : '<circle cx="9" cy="9" r="7"/>'}</svg>
          </button>
        </main>
      `,
    });
  });
  await page.goto("https://example.test/browse/azure-icons");
  const browser = makeBrowser([page]);
  const { control } = makeControl({ onConnect: async () => browser.browser });
  await control.share(browserId, true);
  const inventory = await control.discoverIconInventory(browserId, {
    containerSelector: "#grid",
  });
  assert.deepEqual(inventory.categories, [
    { categoryPath: ["Compute"], observedCount: 1, uniqueCount: 1, addedCount: 1 },
    { categoryPath: ["Storage"], observedCount: 1, uniqueCount: 1, addedCount: 1 },
  ]);
  assert.deepEqual(inventory.items.map((item) => [item.name, item.categoryPath]), [
    ["Virtual Machines", ["Compute"]],
    ["Azure Fileshares", ["Storage"]],
  ], JSON.stringify(inventory.items));
  await control.stop();
});

test("discoverIconInventory reports progress for completed real item batches", async () => {
  const iconLocator = {
    count: async () => 1,
    evaluateAll: async () => [{
      stableId: "icon-1",
      svgContent: null,
      svgIdentityContent: null,
      name: "First icon",
      selector: "main svg",
      kind: "svg",
    }],
  };
  const nextLocator = {
    first: () => ({ count: async () => 0 }),
  };
  const page = {
    url: () => "https://icons.test/library",
    isClosed: () => false,
    locator: (selector: string) => selector === "img, svg" ? iconLocator : nextLocator,
  } as unknown as Page;
  const browser = makeBrowser([page]);
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    onStateChanged: () => {},
    connect: async () => browser.browser,
  });
  await control.share(browserId, true);
  const updates: Array<[number, number]> = [];
  const inventory = await control.discoverIconInventory(browserId, {
    onProgress: (completed, total) => updates.push([completed, total]),
  });
  assert.equal(inventory.totalCount, 1);
  assert.deepEqual(updates, [[1, packLimitsIconCollectionV2.assets]]);
  await control.stop();
});

test("acquireIconInventory resumes from an infinite-scroll grid and verifies each icon", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  await page.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: `
      <main id="grid" style="height: 180px; overflow-y: auto">
        <div id="tiles" style="min-height: 600px"></div>
      </main>
      <script>
        const grid = document.getElementById("grid");
        const tiles = document.getElementById("tiles");
        let count = 0;
        const append = (amount) => {
          for (let index = 0; index < amount; index++, count++) {
            const button = document.createElement("button");
            button.dataset.iconId = "icon-" + count;
            button.setAttribute("aria-label", "Icon " + count);
            button.innerHTML =
              '<svg width="24" height="24"><path d="M0 0h' + (20 + count) + 'v20z"/></svg>';
            tiles.appendChild(button);
          }
          tiles.style.minHeight = String(count * 24 + 600);
        };
        append(4);
        let loaded = false;
        grid.addEventListener("scroll", () => {
          if (loaded) return;
          loaded = true;
          setTimeout(() => append(4), 300);
        });
      </script>
    `,
  }));
  await page.goto("https://example.test/icons");
  const { control } = makeControl({
    onConnect: async () => makeBrowser([page]).browser,
  });
  await control.share(browserId, true);

  const discovered = await control.discoverIconInventory(browserId, {
    containerSelector: "#tiles",
    scrollToLoad: true,
    expectedTotal: 8,
  });
  assert.equal(discovered.totalCount, 8);
  const request = {
    pageUrl: discovered.pageUrl,
    inventoryHash: discovered.inventoryHash,
    expectedCount: discovered.totalCount,
  };

  const acquired = await control.acquireIconInventory(browserId, request);
  assert.deepEqual(acquired.map((asset) => asset.stableId),
    discovered.items.map((item) => item.stableId));

  await page.locator("#tiles button").nth(0).evaluate((first) => {
    first.querySelector("path")!.setAttribute("d", "M0 0h999v20z");
  });
  await assert.rejects(
    control.acquireIconInventory(browserId, request),
    /Icon identity changed/u,
  );
  await control.stop();
});

test("discoverIconInventory visits every category and replays category state for acquisition", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  await page.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: `
      <main>
        <nav id="categories">
          <button data-category="compute">Compute</button>
          <button data-category="storage">Storage</button>
        </nav>
        <div id="grid"></div>
      </main>
      <script>
        const icons = {
          compute: '<button data-icon-id="vm" aria-label="VM"><svg width="24" height="24"><circle/></svg></button>',
          storage: '<button data-icon-id="blob" aria-label="Blob"><svg width="24" height="24"><path d="M0 0h20v20z"/></svg></button>',
        };
        for (const button of document.querySelectorAll("[data-category]")) {
          button.addEventListener("click", () => {
            document.querySelector("#grid").innerHTML = icons[button.dataset.category];
          });
        }
        document.querySelector('[data-category="compute"]').click();
      </script>
    `,
  }));
  await page.goto("https://example.test/icons");
  const browser = makeBrowser([page]);
  const { control } = makeControl({ onConnect: async () => browser.browser });
  await control.share(browserId, true);
  const inventory = await control.discoverIconInventory(browserId, {
    containerSelector: "#grid",
    categorySelector: "[data-category]",
    expectedTotal: 3,
  });
  assert.equal(inventory.totalCount, 2);
  assert.deepEqual(inventory.items.map((item) => item.stableId), ["vm", "blob"]);
  const assets = await control.acquireIconInventory(browserId, {
    pageUrl: inventory.pageUrl,
    inventoryHash: inventory.inventoryHash,
    expectedCount: inventory.totalCount,
  });
  assert.deepEqual(assets.map((asset) => asset.stableId), ["vm", "blob"]);
  await control.stop();
});

test("acquireIconInventory skips an already-selected scrolled category during replay", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  await page.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: `
      <main>
        <nav>
          <button id="first" data-category="first">First</button>
          <button id="second" data-category="second" aria-selected="true">Second</button>
        </nav>
        <div id="grid" style="height:80px;overflow:auto"></div>
      </main>
      <script>
        const grid = document.querySelector("#grid");
        const render = (category) => {
          for (const button of document.querySelectorAll("[data-category]")) {
            button.setAttribute("aria-selected", String(button.dataset.category === category));
          }
          grid.innerHTML = category === "first"
            ? '<button data-icon-id="first" aria-label="First"><svg width="24" height="24"><circle/></svg></button>'
            : '<div style="height:160px"><button data-icon-id="second" aria-label="Second"><svg width="24" height="24"><rect/></svg></button></div>';
        };
        for (const button of document.querySelectorAll("[data-category]")) {
          button.onclick = () => render(button.dataset.category);
        }
        render("first");
        grid.addEventListener("scroll", () => {
          if (!document.querySelector('[data-icon-id="second-more"]')) {
            grid.insertAdjacentHTML("beforeend",
              '<button data-icon-id="second-more" aria-label="Second more"><svg width="24" height="24"><path d="M0 0h8v8z"/></svg></button>');
          }
        });
      </script>
    `,
  }));
  await page.goto("https://example.test/icons");
  const { control } = makeControl({
    onConnect: async () => makeBrowser([page]).browser,
  });
  await control.share(browserId, true);
  const discovered = await control.discoverIconInventory(browserId, {
    containerSelector: "#grid",
    categorySelector: "[data-category]",
    scrollToLoad: true,
  });
  assert.deepEqual(discovered.items.map((item) => item.stableId), [
    "first", "second", "second-more",
  ]);
  await page.evaluate(() => {
    const grid = document.querySelector("#grid")!;
    grid.scrollTop = grid.scrollHeight;
  });
  const acquired = await control.acquireIconInventory(browserId, {
    pageUrl: discovered.pageUrl,
    inventoryHash: discovered.inventoryHash,
    expectedCount: discovered.totalCount,
  });
  assert.deepEqual(acquired.map((asset) => asset.stableId), [
    "first", "second", "second-more",
  ]);
  await control.stop();
});

test("acquireIconInventory extracts virtualized scroll windows and duplicate aliases", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  await page.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: `
      <main id="grid" style="height:72px;overflow:auto"></main>
      <script>
        const grid = document.querySelector("#grid");
        const icons = [
          { id: "alpha", name: "Alpha", shape: '<circle cx="8" cy="8" r="6"/>' },
          { id: "alpha-alias", name: "Alpha alias", shape: '<circle cx="8" cy="8" r="6"/>' },
          { id: "beta", name: "Beta", shape: '<rect width="16" height="16"/>' },
        ];
        const render = () => {
          const offset = grid.scrollTop > 0 ? 1 : 0;
          grid.innerHTML = icons.slice(offset, offset + 2).map((icon) =>
              '<button style="display:block;height:50px" data-icon-id="' + icon.id + '" aria-label="' + icon.name + '">' +
              '<svg width="24" height="24">' + icon.shape + '</svg></button>'
            ).join("") +
            '<div style="height:100px"></div>';
        };
        grid.addEventListener("scroll", render);
        render();
      </script>
    `,
  }));
  await page.goto("https://example.test/icons");
  const { control } = makeControl({
    onConnect: async () => makeBrowser([page]).browser,
  });
  await control.share(browserId, true);
  const discovered = await control.discoverIconInventory(browserId, {
    containerSelector: "#grid",
    scrollToLoad: true,
    expectedTotal: 3,
  });
  assert.equal(discovered.totalCount, 3);
  assert.equal(discovered.uniqueContentCount, 2);
  assert.equal(discovered.items.some((item) => item.name === "Alpha alias"), true);
  const acquired = await control.acquireIconInventory(browserId, {
    pageUrl: discovered.pageUrl,
    inventoryHash: discovered.inventoryHash,
    expectedCount: discovered.totalCount,
  });
  assert.equal(acquired.length, 3);
  await control.stop();
});

test("acquireIconInventory pre-filters off-screen icons on large virtualized grids (>64 items)", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  await page.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: `
      <main id="grid" style="height:100px;overflow:auto"><div id="rows" style="position:sticky;top:0"></div><div style="height:400px"></div></main>
      <script>
        const grid = document.querySelector("#grid");
        const rows = document.querySelector("#rows");
        const icons = Array.from({ length: 120 }, (_, i) => ({
          id: "icon-" + i,
          name: "Icon " + i,
          shape: '<rect x="2" y="2" width="' + (4 + (i % 16)) + '" height="16"/>',
        }));
        const render = () => {
          const step = grid.scrollTop > 0 ? 1 : 0;
          const start = step * 60;
          const visible = icons.slice(start, start + 60);
          rows.innerHTML = visible.map((icon) =>
              '<button style="display:block;height:3px;padding:0;border:0" data-icon-id="' + icon.id + '" aria-label="' + icon.name + '">' +
              '<svg width="24" height="24">' + icon.shape + '</svg></button>'
            ).join("");
        };
        grid.addEventListener("scroll", render);
        render();
      </script>
    `,
  }));
  await page.goto("https://example.test/icons");
  const { control } = makeControl({
    onConnect: async () => makeBrowser([page]).browser,
  });
  await control.share(browserId, true);
  const discovered = await control.discoverIconInventory(browserId, {
    containerSelector: "#grid",
    scrollToLoad: true,
    expectedTotal: 120,
  });
  assert.equal(discovered.totalCount, 120);
  const acquired = await control.acquireIconInventory(browserId, {
    pageUrl: discovered.pageUrl,
    inventoryHash: discovered.inventoryHash,
    expectedCount: 120,
  });
  assert.equal(acquired.length, 120);
  assert.equal(new Set(acquired.map((item) => item.name)).size, 120);
  await control.stop();
});

test("virtualized inline SVGs deduplicate overlaps and acquire by SVG content hash", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  await page.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: `
      <main id="grid" style="height:112px;overflow:auto">
        <div id="rows"></div>
        <div style="height:200px"></div>
      </main>
      <script>
        const grid = document.getElementById("grid");
        const rows = document.getElementById("rows");
        const icons = [
          { shape: '<circle cx="6" cy="6" r="5"/>' },
          { shape: '<rect x="1" y="1" width="10" height="10"/>' },
          { shape: '<path d="M1 11L6 1l5 10z"/>' },
          { shape: '<path d="M1 1h10v4H1z"/>' },
        ];
        globalThis.shiftedStructure = false;
        globalThis.renamedTiles = false;
        const render = () => {
          const offset = grid.scrollTop > 0 ? 1 : 0;
          rows.innerHTML = icons.slice(offset, offset + 3).map((icon) => {
            const name = globalThis.renamedTiles ? "Changed" : "Shared";
            const button = '<button aria-label="' + name + '" style="display:block;height:40px">' +
              '<svg width="12" height="12">' + icon.shape + '</svg></button>';
            return globalThis.shiftedStructure
              ? '<div class="shifted">' + button + '</div>'
              : button;
          }).join("");
        };
        grid.addEventListener("scroll", render);
        render();
      </script>
    `,
  }));
  await page.goto("https://example.test/icons");
  const { control } = makeControl({
    onConnect: async () => makeBrowser([page]).browser,
  });
  await control.share(browserId, true);

  const discovered = await control.discoverIconInventory(browserId, {
    containerSelector: "#grid",
    scrollToLoad: true,
    expectedTotal: 4,
  });
  assert.equal(discovered.totalCount, 4);
  assert.equal(discovered.duplicateCount, 2);
  assert.equal(discovered.uniqueContentCount, 4);
  assert.equal(new Set(discovered.items.map((item) => item.stableId)).size, 4);
  assert.equal(discovered.items.every((item) => item.stableId.startsWith("observed-")), true);
  assert.equal(discovered.items.every((item) => item.displayName === "Shared"), true);

  await page.evaluate(() => {
    (globalThis as typeof globalThis & { shiftedStructure: boolean }).shiftedStructure = true;
    (globalThis as typeof globalThis & { renamedTiles: boolean }).renamedTiles = true;
    const grid = document.getElementById("grid")!;
    grid.scrollTop = 0;
    grid.dispatchEvent(new Event("scroll"));
  });

  const acquired = await control.acquireIconInventory(browserId, {
    pageUrl: discovered.pageUrl,
    inventoryHash: discovered.inventoryHash,
    expectedCount: 4,
  });
  assert.equal(acquired.length, 4);
  assert.deepEqual(acquired.map((item) => item.stableId).sort(),
    discovered.items.map((item) => item.stableId).sort());
  await control.stop();
});

test("acquireIconInventory preserves tile data identifiers and href identities", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  await page.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: `
      <main id="grid">
        <button data-resource-id="resource-one" aria-label="Resource one">
          <svg width="12" height="12"><circle cx="6" cy="6" r="5"/></svg>
        </button>
        <a href="/icons/resource-two" aria-label="Resource two">
          <svg width="12" height="12"><rect width="12" height="12"/></svg>
        </a>
      </main>
    `,
  }));
  await page.goto("https://example.test/icons");
  const { control } = makeControl({
    onConnect: async () => makeBrowser([page]).browser,
  });
  await control.share(browserId, true);

  const discovered = await control.discoverIconInventory(browserId, {
    containerSelector: "#grid",
  });
  assert.deepEqual(discovered.items.map((item) => item.stableId), [
    "resource-one",
    "/icons/resource-two",
  ]);
  const acquired = await control.acquireIconInventory(browserId, {
    pageUrl: discovered.pageUrl,
    inventoryHash: discovered.inventoryHash,
    expectedCount: discovered.totalCount,
  });
  assert.deepEqual(acquired.map((item) => item.stableId), [
    "resource-one",
    "/icons/resource-two",
  ]);
  await control.stop();
});

test("acquireIconInventory keeps GUID-labelled tiles stable when discovery reads human names", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  await page.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: `
      <main id="grid">
        <button data-icon-id="0b1c6a52-6f1e-4b8a-9d3c-2a4f5e6d7c81" title="ABS Member">
          <svg id="member-art" aria-label="uuid-5d4c3b2a-1f0e-4d9c-8b7a-6f5e4d3c2b1a" width="18" height="18">
            <circle cx="9" cy="9" r="7"/>
          </svg>
        </button>
        <button data-icon-id="9f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a">
          <svg width="18" height="18"><rect width="16" height="16"/></svg>
          <span class="label">Azure AD B2C</span><span>Download</span>
        </button>
      </main>
    `,
  }));
  await page.goto("https://example.test/browse/azure-icons/identity");
  const { control } = makeControl({
    onConnect: async () => makeBrowser([page]).browser,
  });
  await control.share(browserId, true);

  const discovered = await control.discoverIconInventory(browserId, {
    containerSelector: "#grid",
    nameSelector: ".label",
  });
  assert.deepEqual(discovered.items.map((item) => item.name), ["ABS Member", "Azure AD B2C"]);
  const request = {
    pageUrl: discovered.pageUrl,
    inventoryHash: discovered.inventoryHash,
    expectedCount: discovered.totalCount,
  };
  const acquired = await control.acquireIconInventory(browserId, request);
  assert.deepEqual(acquired.map((item) => [item.name, item.sourceName]), [
    ["ABS Member", "ABS Member"],
    ["Azure AD B2C", "Azure AD B2C"],
  ]);

  await page.evaluate(() => {
    document.getElementById("member-art")!
      .setAttribute("aria-label", "uuid-00000000-1111-4222-8333-444444444444");
  });
  await assert.rejects(
    control.acquireIconInventory(browserId, request),
    /"ABS Member" failed extraction: Icon identity changed \(source identity changed\)\. .*Discover the icon inventory again/u,
  );
  await control.stop();
});

test("acquireIconInventory scrolls a main container across more than four viewports", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  const icons = Array.from({ length: 10 }, (_, index) =>
    `<button id="item-${index}" data-icon-id="item-${index}" aria-label="Item ${index}" style="display:block;height:50px">` +
      `<svg width="24" height="24"><path d="M0 0h${index + 1}v${index + 2}z"/></svg>` +
    "</button>").join("");
  await page.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: `<main id="main" style="height:80px;overflow:auto">${icons}</main>`,
  }));
  await page.goto("https://example.test/icons");
  const { control } = makeControl({
    onConnect: async () => makeBrowser([page]).browser,
  });
  await control.share(browserId, true);
  const discovered = await control.discoverIconInventory(browserId);
  assert.equal(discovered.totalCount, 10);

  await page.evaluate(() => {
    const script = document.createElement("script");
    script.textContent = `
      {
        const main = document.querySelector("main");
        const definitions = Array.from({ length: 10 }, (_, index) => ({
          id: "item-" + index,
          name: "Item " + index,
          path: "M0 0h" + (index + 1) + "v" + (index + 2) + "z",
        }));
        const render = () => {
          const offset = Math.min(Math.floor(main.scrollTop / 50), definitions.length - 2);
          const visible = definitions.slice(offset, offset + 2);
          main.innerHTML =
            '<div style="height:' + (offset * 50) + 'px"></div>' +
            visible.map((item) =>
              '<button id="' + item.id + '" data-icon-id="' + item.id + '" aria-label="' + item.name + '" style="display:block;height:50px">' +
              '<svg width="24" height="24"><path d="' + item.path + '"/></svg></button>'
            ).join("") +
            '<div style="height:' + Math.max(0, (definitions.length - offset - 2) * 50) + 'px"></div>';
        };
        main.addEventListener("scroll", render);
        main.scrollTop = 0;
        render();
      }
    `;
    document.body.appendChild(script);
  });

  const acquired = await control.acquireIconInventory(browserId, {
    pageUrl: discovered.pageUrl,
    inventoryHash: discovered.inventoryHash,
    expectedCount: discovered.totalCount,
  });
  assert.deepEqual(
    acquired.map((asset) => asset.stableId),
    discovered.items.map((item) => item.stableId),
  );
  await control.stop();
});

test("acquireIconInventory preserves mounted href categories and waits for SPA routes", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  let documentLoads = 0;
  await page.route("https://example.test/**", async (route) => {
    if (route.request().resourceType() === "document") documentLoads++;
    await route.fulfill({
      contentType: "text/html",
      body: `
        <nav>
          <a id="cat-0" href="/icons/cat-0" data-category>First</a>
          <a id="cat-1" href="/icons/cat-1" data-category>Second</a>
        </nav>
        <main id="grid"></main>
        <script>
          globalThis.categoryClicks = 0;
          const render = (index) => {
            document.querySelector("#grid").innerHTML =
              '<button data-icon-id="icon-' + index + '" aria-label="Icon ' + index + '">' +
              '<svg width="24" height="24"><path d="M0 0h' + (index + 10) + 'v10z"/></svg></button>';
          };
          for (const [index, link] of Array.from(document.querySelectorAll("[data-category]")).entries()) {
            link.addEventListener("click", (event) => {
              event.preventDefault();
              globalThis.categoryClicks++;
              history.pushState({}, "", link.href);
              setTimeout(() => render(index), 400);
            });
          }
          render(0);
        </script>
      `,
    });
  });
  await page.goto("https://example.test/icons/start");
  const { control } = makeControl({
    onConnect: async () => makeBrowser([page]).browser,
  });
  await control.share(browserId, true);
  const discovered = await control.discoverIconInventory(browserId, {
    containerSelector: "#grid",
    categorySelector: "[data-category]",
    expectedTotal: 2,
  });
  assert.deepEqual(discovered.items.map((item) => item.stableId), ["icon-0", "icon-1"]);
  const clicksAfterDiscovery = await page.evaluate(() =>
    (globalThis as unknown as { categoryClicks: number }).categoryClicks);

  const second = discovered.items[1]!;
  const acquiredSecond = await control.acquireIconInventory(browserId, {
    pageUrl: discovered.pageUrl,
    inventoryHash: discovered.inventoryHash,
    expectedCount: 1,
    items: [{
      stableId: second.stableId,
      name: second.name,
      selector: second.selector,
      pageUrl: second.pageUrl,
    }],
  });
  assert.deepEqual(acquiredSecond.map((asset) => asset.stableId), ["icon-1"]);
  assert.equal(await page.evaluate(() =>
    (globalThis as unknown as { categoryClicks: number }).categoryClicks), clicksAfterDiscovery);

  const acquired = await control.acquireIconInventory(browserId, {
    pageUrl: discovered.pageUrl,
    inventoryHash: discovered.inventoryHash,
    expectedCount: discovered.totalCount,
  });
  assert.deepEqual(acquired.map((asset) => asset.stableId), ["icon-0", "icon-1"]);
  assert.equal(documentLoads, 1);
  assert.equal(await page.evaluate(() =>
    (globalThis as unknown as { categoryClicks: number }).categoryClicks), clicksAfterDiscovery + 2);
  await control.stop();
});

test("category replay waits for icons after an immediate heading mutation", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  await page.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: `
      <nav>
        <button data-category="first" aria-selected="true">First</button>
        <button data-category="second">Second</button>
      </nav>
      <main>
        <section id="grid">
          <h1 id="heading">First</h1>
          <div id="tiles"></div>
        </section>
      </main>
      <script>
        const render = (category) => {
          document.querySelector("#tiles").innerHTML =
            '<button data-icon-id="' + category + '" aria-label="' + category + '">' +
            '<svg width="24" height="24">' +
            (category === "first" ? '<circle/>' : '<rect/>') +
            '</svg></button>';
        };
        for (const button of document.querySelectorAll("[data-category]")) {
          button.onclick = () => {
            for (const item of document.querySelectorAll("[data-category]")) {
              item.setAttribute("aria-selected", String(item === button));
            }
            document.querySelector("#heading").textContent = button.textContent;
            setTimeout(() => render(button.dataset.category), 400);
          };
        }
        render("first");
      </script>
    `,
  }));
  await page.goto("https://example.test/icons");
  const { control } = makeControl({
    onConnect: async () => makeBrowser([page]).browser,
  });
  await control.share(browserId, true);
  const discovered = await control.discoverIconInventory(browserId, {
    containerSelector: "#grid",
    categorySelector: "[data-category]",
    expectedTotal: 2,
  });
  assert.deepEqual(
    discovered.items.map((item) => item.stableId),
    ["first", "second"],
    JSON.stringify(discovered.unresolved),
  );
  const acquired = await control.acquireIconInventory(browserId, {
    pageUrl: discovered.pageUrl,
    inventoryHash: discovered.inventoryHash,
    expectedCount: discovered.totalCount,
  });
  assert.deepEqual(acquired.map((asset) => asset.stableId), ["first", "second"]);
  await control.stop();
});

test("category replay settles while the grid keeps animating styles", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  await page.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: `
      <nav>
        <button data-category="first" aria-selected="true">First</button>
        <button data-category="second">Second</button>
      </nav>
      <main>
        <section id="grid">
          <div id="spinner"></div>
          <div id="tiles"></div>
        </section>
      </main>
      <script>
        let tick = 0;
        setInterval(() => {
          document.querySelector("#spinner").style.opacity = String(tick++ % 10 / 10);
        }, 50);
        const render = (category) => {
          document.querySelector("#tiles").innerHTML =
            '<button data-icon-id="' + category + '" aria-label="' + category + '">' +
            '<svg width="24" height="24">' +
            (category === "first" ? '<circle/>' : '<rect/>') +
            '</svg></button>';
        };
        for (const button of document.querySelectorAll("[data-category]")) {
          button.onclick = () => {
            for (const item of document.querySelectorAll("[data-category]")) {
              item.setAttribute("aria-selected", String(item === button));
            }
            setTimeout(() => render(button.dataset.category), 200);
          };
        }
        render("first");
      </script>
    `,
  }));
  await page.goto("https://example.test/icons");
  const { control } = makeControl({
    onConnect: async () => makeBrowser([page]).browser,
  });
  await control.share(browserId, true);
  const discovered = await control.discoverIconInventory(browserId, {
    containerSelector: "#grid",
    categorySelector: "[data-category]",
    expectedTotal: 2,
  });
  const acquired = await control.acquireIconInventory(browserId, {
    pageUrl: discovered.pageUrl,
    inventoryHash: discovered.inventoryHash,
    expectedCount: discovered.totalCount,
  });
  assert.deepEqual(acquired.map((asset) => asset.stableId), ["first", "second"]);
  await control.stop();
});

test("acquireIconInventory resolves shifted named virtualized SVG tiles", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  const definitions = Array.from({ length: 6 }, (_, index) => ({
    id: `icon-${index}`,
    name: `Icon ${index}`,
    width: index + 10,
  }));
  await page.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    headers: {
      "content-security-policy": "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'",
    },
    body: `<main id="grid" style="height:100px;overflow:auto">${
      definitions.map((icon) =>
        `<button style="display:block;height:50px" data-icon-id="${icon.id}" aria-label="${icon.name}">` +
        `<svg width="24" height="24"><path d="M0 0h${icon.width}v10z"/></svg></button>`
      ).join("")
    }</main>
    <script>
      globalThis.virtualize = false;
      const icons = ${JSON.stringify(definitions)};
      const grid = document.querySelector("#grid");
      const render = () => {
        if (!globalThis.virtualize) return;
        const start = Math.min(Math.floor(grid.scrollTop / 50), icons.length - 2);
        grid.innerHTML =
          '<div style="height:' + (start * 50) + 'px"></div>' +
          icons.slice(start, start + 2).map((icon) =>
            '<button style="display:block;height:50px" data-icon-id="' + icon.id + '" aria-label="' + icon.name + '">' +
            '<svg width="24" height="24"><path d="M0 0h' + icon.width + 'v10z"/></svg></button>'
          ).join("") +
          '<div style="height:' + ((icons.length - start - 2) * 50) + 'px"></div>';
      };
      grid.addEventListener("scroll", render);
    </script>`,
  }));
  await page.goto("https://example.test/icons");
  const { control } = makeControl({
    onConnect: async () => makeBrowser([page]).browser,
  });
  await control.share(browserId, true);
  const discovered = await control.discoverIconInventory(browserId, {
    containerSelector: "#grid",
    scrollToLoad: true,
    expectedTotal: definitions.length,
  });
  assert.equal(discovered.totalCount, definitions.length);
  await page.evaluate(() => {
    const state = globalThis as unknown as { virtualize: boolean };
    state.virtualize = true;
    document.querySelector("#grid")!.dispatchEvent(new Event("scroll"));
  });
  const acquired = await control.acquireIconInventory(browserId, {
    pageUrl: discovered.pageUrl,
    inventoryHash: discovered.inventoryHash,
    expectedCount: discovered.totalCount,
  });
  assert.deepEqual(
    acquired.map((asset) => asset.stableId),
    definitions.map((item) => item.id),
  );
  await control.stop();
});

test("acquireIconInventory replays category page two after category reset", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  await page.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: `
      <main>
        <button id="category" aria-selected="true">Shapes</button>
        <div id="grid"></div>
        <button id="next">Next</button>
      </main>
      <script>
        const grid = document.getElementById("grid");
        const next = document.getElementById("next");
        let pageNumber = 1;
        const render = () => {
          grid.innerHTML = pageNumber === 1
            ? '<button data-icon-id="first" aria-label="First"><svg width="24" height="24"><circle/></svg></button>'
            : '<button data-icon-id="second" aria-label="Second"><svg width="24" height="24"><rect/></svg></button>';
          next.disabled = pageNumber === 2;
        };
        document.getElementById("category").onclick = () => {
          pageNumber = 1;
          render();
        };
        next.onclick = () => {
          pageNumber = 2;
          history.pushState({}, "", "?page=2");
          render();
        };
        render();
      </script>
    `,
  }));
  await page.goto("https://example.test/icons");
  const { control } = makeControl({
    onConnect: async () => makeBrowser([page]).browser,
  });
  await control.share(browserId, true);
  const discovered = await control.discoverIconInventory(browserId, {
    containerSelector: "#grid",
    categorySelector: "#category",
    nextPageSelector: "#next",
  });
  assert.deepEqual(discovered.items.map((item) => item.stableId), ["first", "second"]);
  await page.locator("#category").click();
  const acquired = await control.acquireIconInventory(browserId, {
    pageUrl: discovered.pageUrl,
    inventoryHash: discovered.inventoryHash,
    expectedCount: discovered.totalCount,
  });
  assert.deepEqual(acquired.map((asset) => asset.stableId), ["first", "second"]);
  await control.stop();
});

test("discovery names same-named SVGs, records provenance, and counts identical markup once", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  await page.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: `
      <main>
        <nav>
          <button data-category="first">First</button>
          <button data-category="second">Second</button>
          <button id="all">All</button>
        </nav>
        <section id="grid" aria-label="Icons"></section>
      </main>
      <script>
        const tile = (shape, name = 'Shared name') => '<button aria-label="' + name + '"><svg width="24" height="24">' + shape + '</svg></button>';
        const a = tile('<circle cx="8" cy="8" r="6"/>');
        const b = tile('<rect width="16" height="16"/>');
        const grid = document.querySelector("#grid");
        const showAll = () => { grid.innerHTML = a + b; };
        document.querySelector('[data-category="first"]').onclick = () => { grid.innerHTML = a; };
        document.querySelector('[data-category="second"]').onclick = () => {
          grid.innerHTML = b + a + a + tile('<circle cx="8" cy="8" r="6"/>', 'Circle alias');
        };
        document.querySelector("#all").onclick = showAll;
        showAll();
      </script>
    `,
  }));
  await page.goto("https://example.test/icons");
  const { control } = makeControl({ onConnect: async () => makeBrowser([page]).browser });
  await control.share(browserId, true);
  const options = { containerSelector: "#grid", expectedTotal: 2 };
  const flat = await control.discoverIconInventory(browserId, options);
  assert.deepEqual(flat.items.map((item) => item.name), ["Shared name", "Shared name (Icons)"]);
  const ids = flat.items.map((item) => item.stableId);
  assert.equal(new Set(ids).size, 2);
  assert.deepEqual((await control.discoverIconInventory(browserId, options)).items, flat.items);
  const [first, second] = flat.items;
  assert.equal(first!.pageUrl, "https://example.test/icons");
  assert.deepEqual(first!.categoryPath, ["Icons"]);
  assert.equal(first!.pageNumber, 1);
  assert.equal(first!.ordinal, 1);
  assert.equal(second!.ordinal, 2);
  assert.equal(second!.displayName, "Shared name");
  assert.match(first!.contentHash!, /^[a-f0-9]{64}$/u);
  assert.notEqual(first!.contentHash, second!.contentHash);
  await page.locator("#grid").evaluate((element) => {
    element.insertAdjacentHTML("beforeend",
      '<button aria-label="Shared name"><svg width="24" height="24"><path d="M0 0h12v12z"/></svg></button>');
  });
  const numbered = await control.discoverIconInventory(browserId, options);
  assert.equal(numbered.countGap, 0);
  assert.deepEqual(numbered.items.map((item) => item.name),
    ["Shared name", "Shared name (Icons)", "Shared name (Icons)-2"]);

  const categories = { ...options, categorySelector: "[data-category]", expectedTotal: 3 };
  const full = await control.discoverIconInventory(browserId, categories);
  assert.equal(full.expectedTotal, 3);
  assert.equal(full.countGap, 0);
  assert.equal(full.duplicateCount, 0);
  assert.deepEqual(full.categories, [
    { categoryPath: [], observedCount: 3, uniqueCount: 3, addedCount: 3 },
  ]);
  assert.equal(full.items.length, 3);
  assert.equal(full.items[0]?.stableId, ids[0]);
  assert.equal(full.uniqueContentCount, 3);
  assert.equal(full.partial, false);
  const assets = await control.acquireIconInventory(browserId, {
    pageUrl: full.pageUrl,
    inventoryHash: full.inventoryHash,
    expectedCount: full.totalCount,
  });
  assert.deepEqual(assets.map((asset) => asset.stableId), full.items.map((item) => item.stableId));
  assert.equal(assets.length, 3);
  assert.match(Buffer.from(assets[0]!.bytes).toString(), /<circle/u);
  assert.match(Buffer.from(assets[1]!.bytes).toString(), /<rect/u);

  await page.locator("#all").click();
  const beforeChange = await control.discoverIconInventory(browserId, options);
  await page.locator("#grid rect").evaluate((element) => element.setAttribute("width", "15"));
  const request = {
    pageUrl: beforeChange.pageUrl,
    inventoryHash: beforeChange.inventoryHash,
    expectedCount: beforeChange.totalCount,
  };
  await assert.rejects(control.acquireIconInventory(browserId, request), /Icon identity changed/u);
  await page.locator("#grid button").nth(1).evaluate(
    (element, id) => element.setAttribute("data-icon-id", id), ids[1]!,
  );
  await assert.rejects(control.acquireIconInventory(browserId, request), /Icon identity changed/u);

  await control.stop();
});

test("shared browser shows action feedback and selects a viewport preset without a CDP override", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  await page.route("https://indicator.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: `
    <button id="target">Run</button>
    <script>
      document.querySelector("#target").addEventListener("click", () => {
        globalThis.__indicatorAtAction =
          document.querySelector("#__demo_creator_agent_action")?.textContent ?? "";
      });
    </script>
    `,
  }));
  await page.goto("https://indicator.test/");
  const browser = makeBrowser([page]);
  const actions: string[] = [];
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    onStateChanged: (state) => { if (state.action) actions.push(state.action.label); },
    connect: async () => browser.browser,
  });
  const size = () => page.evaluate(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
  }));
  const initial = await size();
  await control.share(browserId, true);
  assert.deepEqual(await size(), initial);
  const viewports = JSON.parse(await getTool(control, "browser_list_viewports")({}) as string);
  assert.equal(viewports.active.id, "desktop-1280");
  await getTool(control, "browser_set_viewport")({ presetId: "wide-1600" });
  assert.deepEqual(await size(), initial);
  assert.equal(control.state().viewport?.id, "wide-1600");
  await getTool(control, "browser_click")({ target: "#target" });
  assert.ok(actions.includes("Agent is selecting on the page"));
  assert.equal(control.state().action, null);
  await control.stop();
});

test("open-tab action remains visible during asynchronous open and clears on failure", async () => {
  const owner = { kind: "pack" as const, id: "pack-action", generation: 1 };
  const opening = deferred<void>();
  const seen: string[] = [];
  let target: { browserId: string; port: number } | null = null;
  const page = makePage("https://open.test/");
  const browser = makeBrowser([page.page]);
  const control = new BrowserAgentControl({
    getTarget: () => target,
    getOwnerToken: () => owner,
    onStateChanged: (state) => { if (state.action) seen.push(state.action.label); },
    connect: async () => browser.browser,
    openTarget: async () => {
      await opening.promise;
      target = { browserId, port: 43210 };
      return target;
    },
  });
  const handler = control.packTools(owner).find((tool) =>
    tool.name === "browser_open_tab")!.handler!;
  const pending = handler({ url: "https://open.test/" }, {} as never) as Promise<unknown>;
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(control.state().action?.label, "Agent is opening a browser tab");
  opening.resolve();
  await pending;
  assert.equal(control.state().action, null);
  assert.ok(seen.length > 0);
});

test("overlapping browser actions keep the newest indicator until all calls finish", async () => {
  const { control } = makeControl();
  const first = deferred<void>();
  const second = deferred<void>();
  const page = makePage();
  await control.attachTarget({ browserId, port: 43210 }, false);
  const originalPage = control["browser"]!.contexts().flatMap((context) => context.pages())[0]!;
  let runs = 0;
  originalPage.goto = async () => {
    runs++;
    await (runs === 1 ? first.promise : second.promise);
    return null;
  };
  const navigate = getTool(control, "browser_navigate");
  const one = navigate({ url: "https://one.test/" });
  const two = navigate({ url: "https://two.test/" });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(control.state().action?.label, "Agent is opening a page");
  second.resolve();
  await two;
  assert.equal(control.state().action?.label, "Agent is opening a page");
  first.resolve();
  await one;
  assert.equal(control.state().action, null);
  await control.stop();
});

test("author can resize an owned unshared browser without enabling sharing", async () => {
  const page = makePage("https://resize.test/");
  const browser = makeBrowser([page.page]);
  let viewport = { width: 0, height: 0 };
  const realPage = page.page as Page & {
    setViewportSize?: (value: { width: number; height: number }) => Promise<void>;
  };
  realPage.setViewportSize = async (value) => { viewport = value; };
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    onStateChanged: () => {},
    connect: async () => browser.browser,
  });
  const state = await control.selectViewport("desktop-1280");
  assert.deepEqual(viewport, { width: 0, height: 0 });
  assert.equal(state.sharing, false);
  assert.equal(state.browserId, null);
  assert.equal(state.viewport?.id, "desktop-1280");
  assert.equal(browser.closeCount, 0);
});

test("browser_discover_icon_inventory tool passes containerSelector, scrollToLoad, and expectedTotal across a nested async scroll container", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  await page.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: `
    <html>
      <body>
        <aside><svg width="24" height="24" aria-label="Sidebar Icon"><circle cx="12" cy="12" r="10"/></svg></aside>
        <main id="scroll-main" style="height: 300px; overflow-y: auto;">
          <div id="icon-grid" style="min-height: 1200px">
            <button data-icon-id="az-1" aria-label="Compute"><svg width="24" height="24"><rect width="24" height="24"/></svg></button>
            <button data-icon-id="az-2" aria-label="Network"><svg width="24" height="24"><rect width="23" height="24"/></svg></button>
          </div>
        </main>
        <script>
          let appended = false;
          document.getElementById("scroll-main").addEventListener("scroll", () => {
            if (appended) return;
            appended = true;
            setTimeout(() => {
              const btn = document.createElement("button");
              btn.setAttribute("data-icon-id", "az-3");
              btn.setAttribute("aria-label", "Database");
              btn.innerHTML = '<svg width="24" height="24"><rect width="22" height="24"/></svg>';
              document.getElementById("icon-grid").appendChild(btn);
            }, 900);
          });
        </script>
      </body>
    </html>
    `,
  }));
  await page.goto("https://example.test/browse/azure-icons");
  const browser = makeBrowser([page]);
  const { control } = makeControl({ onConnect: async () => browser.browser });
  await control.share(browserId, true);

  const discoverTool = getTool(control, "browser_discover_icon_inventory");
  // Omitted options continue to work.
  const basic = JSON.parse(await discoverTool({}) as string) as { totalCount: number };
  assert.equal(basic.totalCount, 2);

  // Scoped nested scroll includes icons that load after a delay.
  const rawFull = await discoverTool({
    containerSelector: "#icon-grid",
    scrollToLoad: true,
    expectedTotal: 3,
  }) as string;
  const full = JSON.parse(rawFull) as { totalCount: number; sampleNames: string[] };
  assert.equal(full.totalCount, 3);
  assert.equal("items" in full, false);
  assert.ok(rawFull.length < 2048);
  assert.deepEqual(full.sampleNames, ["Compute", "Network", "Database"]);

  const partial = JSON.parse(await discoverTool({
    containerSelector: "#icon-grid",
    scrollToLoad: true,
    expectedTotal: 4,
  }) as string);
  assert.equal(partial.totalCount, 3);
  assert.equal(partial.expectedTotal, 4);
  assert.equal(partial.countGap, 1);
  assert.deepEqual(partial.categories, [{
    categoryPath: [], observedCount: 3, uniqueCount: 3, addedCount: 3,
  }]);
  assert.match(partial.note, /pack_download_icons/u);
  await control.stop();
});

test("acquireIconInventory rejects reordered page elements and stops repeated same-URL pagination", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  await page.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: `
    <html>
      <body>
        <main id="icon-grid">
          <button data-icon-id="az-1" aria-label="First"><svg width="24" height="24"><path id="a" d="M1 1h10v10H1z"/></svg></button>
          <button data-icon-id="az-2" aria-label="Second"><svg width="24" height="24"><path id="b" d="M2 2h10v10H2z"/></svg></button>
        </main>
        <button id="next-btn" onclick="document.getElementById('icon-grid').dataset.page = '2'">Next</button>
      </body>
    </html>
    `,
  }));
  await page.goto("https://example.test/icons");
  const browser = makeBrowser([page]);
  const { control } = makeControl({ onConnect: async () => browser.browser });
  await control.share(browserId, true);

  const partial = await control.discoverIconInventory(browserId, {
    containerSelector: "#icon-grid",
    nextPageSelector: "#next-btn",
  });
  assert.equal(partial.partial, false);
  assert.equal(partial.totalCount, 2);
  assert.equal(partial.unresolved.length, 0);

  // Discover without pagination, then move one approved SVG to a non-matching DOM shape.
  const discovered = await control.discoverIconInventory(browserId, {
    containerSelector: "#icon-grid",
    nextPageSelector: "#does-not-exist",
  });
  assert.equal(discovered.totalCount, 2);

  await page.evaluate(() => {
    document.querySelector("#icon-grid path")!.setAttribute("d", "M20 20h5v5z");
  });

  await assert.rejects(
    control.acquireIconInventory(browserId, {
      pageUrl: discovered.pageUrl,
      inventoryHash: discovered.inventoryHash,
      expectedCount: 2,
    }),
    /Icon identity changed/u,
  );
  await page.goto("https://example.test/other-category");
  assert.equal(new URL(page.url()).origin, new URL(discovered.pageUrl).origin);
  const rediscovered = await control.rediscoverIconInventory(browserId, "default");
  assert.ok(rediscovered);
  assert.equal(rediscovered!.totalCount, 2);
  assert.equal(page.url(), discovered.pageUrl);
  await control.stop();
});

test("discoverIconInventory waits for delayed tiles after a transition URL change", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  await page.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: `
      <main id="grid">
        <button data-icon-id="before" aria-label="Before"><svg width="24" height="24"><circle/></svg></button>
      </main>
      <button id="next">Next</button>
      <script>
        let advanced = false;
        const next = document.getElementById("next");
        next.onclick = () => {
          if (advanced) return;
          advanced = true;
          history.pushState({}, "", "?page=2");
          next.disabled = true;
          setTimeout(() => {
            document.getElementById("grid").innerHTML =
              '<button data-icon-id="after" aria-label="After"><svg width="24" height="24"><rect/></svg></button>';
          }, 400);
        };
      </script>
    `,
  }));
  await page.goto("https://example.test/icons");
  const { control } = makeControl({
    onConnect: async () => makeBrowser([page]).browser,
  });
  await control.share(browserId, true);
  const discovered = await control.discoverIconInventory(browserId, {
    containerSelector: "#grid",
    nextPageSelector: "#next",
  });
  assert.deepEqual(discovered.items.map((item) => item.stableId), ["before", "after"]);
  assert.equal(discovered.partial, false);
  await control.stop();
});

test("acquireIconInventory rejects reordered unnamed inline SVGs via content identity", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  await page.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: `
    <html>
      <body>
        <main id="icon-grid">
          <svg width="24" height="24"><path d="M1 1h10v10H1z"/></svg>
          <svg width="24" height="24"><circle cx="12" cy="12" r="8"/></svg>
        </main>
      </body>
    </html>
    `,
  }));
  await page.goto("https://example.test/unnamed-icons");
  const browser = makeBrowser([page]);
  const { control } = makeControl({ onConnect: async () => browser.browser });
  await control.share(browserId, true);

  const discovered = await control.discoverIconInventory(browserId, {
    containerSelector: "#icon-grid",
  });
  assert.equal(discovered.totalCount, 2);
  assert.match(discovered.items[0]!.stableId, /^observed-[a-f0-9]{64}$/u);

  // Swap the two unnamed inline SVGs; positional "Page icon N" names would have matched without content identity.
  await page.evaluate(() => {
    const grid = document.getElementById("icon-grid")!;
    grid.appendChild(grid.firstElementChild!);
  });

  await assert.rejects(
    control.acquireIconInventory(browserId, {
      pageUrl: discovered.pageUrl,
      inventoryHash: discovered.inventoryHash,
      expectedCount: 2,
    }),
    /Icon identity changed \(SVG content changed\)/u,
  );
  await control.stop();
});

test("acquireIconInventory extracts unchanged unnamed inline SVGs without a source ID", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  // Matches the iconcloud.design search icon: an SVG in a form with no name and no ID.
  await page.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: `
    <html>
      <body>
        <main id="main">
          <div><form><svg width="24" height="24"><circle cx="10" cy="10" r="6"/></svg></form></div>
          <button data-icon-id="vm" aria-label="Virtual Machine"><svg width="24" height="24"><rect width="20" height="20"/></svg></button>
        </main>
      </body>
    </html>
    `,
  }));
  await page.goto("https://example.test/browse/compute");
  const browser = makeBrowser([page]);
  const { control } = makeControl({ onConnect: async () => browser.browser });
  await control.share(browserId, true);

  const discovered = await control.discoverIconInventory(browserId, {});
  assert.deepEqual(discovered.items.map((item) => item.name), ["Page icon 1", "Virtual Machine"]);

  const assets = await control.acquireIconInventory(browserId, {
    pageUrl: discovered.pageUrl,
    inventoryHash: discovered.inventoryHash,
    expectedCount: 2,
  });
  assert.deepEqual(assets.map((asset) => asset.name), ["Page icon 1", "Virtual Machine"]);
  assert.match(new TextDecoder().decode(assets[0]!.bytes), /<circle cx="10"/u);
  await control.stop();
});

test("acquireIconInventory rejects an explicit Page icon 1 label replaced by an unlabeled same-shape SVG", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  await page.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: `
    <html>
      <body>
        <main id="main">
          <svg id="labeled" aria-label="Page icon 1" width="24" height="24"><circle cx="10" cy="10" r="6"/></svg>
          <svg id="unnamed" width="24" height="24"><rect width="16" height="16"/></svg>
        </main>
      </body>
    </html>
    `,
  }));
  await page.goto("https://example.test/icons");
  const browser = makeBrowser([page]);
  const { control } = makeControl({ onConnect: async () => browser.browser });
  await control.share(browserId, true);

  const discovered = await control.discoverIconInventory(browserId, {});
  assert.deepEqual(discovered.items.map((item) => item.name), ["Page icon 1", "Page icon 2"]);

  // Replace the explicitly labeled "Page icon 1" SVG with an unlabeled SVG of the exact same shape.
  await page.evaluate(() => {
    document.getElementById("labeled")!.removeAttribute("aria-label");
  });

  await assert.rejects(
    control.acquireIconInventory(browserId, {
      pageUrl: discovered.pageUrl,
      inventoryHash: discovered.inventoryHash,
      expectedCount: 2,
    }),
    /Icon identity changed \(source identity changed\)/u,
  );
  await control.stop();
});

test("Pack agent origin approval: unapproved origin prompts, deny blocks load, allow remembers per Pack session", async () => {
  const page = makePage("https://start.test/");
  const browser = makeBrowser([page.page]);
  let target: { browserId: string; port: number } | null = null;
  let openCalls = 0;
  let owner = { kind: "pack" as const, id: "workspace-sso", generation: 10 };
  const prompts: string[] = [];
  let nextDecision = false;

  const control = new BrowserAgentControl({
    getTarget: () => target,
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => browser.browser,
    openTarget: async (address) => {
      openCalls += 1;
      page.address = address;
      target = { browserId, port: 43210 };
      return target;
    },
    requestOriginApproval: async ({ origin }) => {
      prompts.push(origin);
      return nextDecision;
    },
  });

  const invoke = (name: string, args: unknown) => {
    const tool = control.packTools(owner).find((item) => item.name === name)!;
    return (tool.handler as (value: unknown) => Promise<unknown>)(args);
  };

  // Deny on browser_open_tab blocks openTarget, returns clear error with origin only, and remembers denial.
  nextDecision = false;
  const deniedOpen = await invoke("browser_open_tab", {
    url: "https://portal.azure.test/secret?token=123",
  }) as { resultType?: string; textResultForLlm?: string };
  assert.equal(deniedOpen.resultType, "failure");
  assert.match(deniedOpen.textResultForLlm ?? "", /The user did not approve access to https:\/\/portal\.azure\.test/u);
  assert.doesNotMatch(deniedOpen.textResultForLlm ?? "", /secret|token/u);
  assert.equal(openCalls, 0);
  assert.deepEqual(prompts, ["https://portal.azure.test"]);

  // Retrying a denied origin in the same Pack fails closed immediately without re-prompting.
  nextDecision = true;
  const repeatedDenied = await invoke("browser_open_tab", {
    url: "https://portal.azure.test/home",
  }) as { resultType?: string; textResultForLlm?: string };
  assert.equal(repeatedDenied.resultType, "failure");
  assert.match(repeatedDenied.textResultForLlm ?? "", /previously denied for this Pack/u);
  assert.equal(openCalls, 0);
  assert.deepEqual(prompts, ["https://portal.azure.test"]);

  // Allow on a different undecided origin lets it load and later same-origin calls do not re-prompt.
  await invoke("browser_open_tab", { url: "https://allowed.azure.test/home" });
  assert.equal(openCalls, 1);
  assert.deepEqual(prompts, ["https://portal.azure.test", "https://allowed.azure.test"]);

  await invoke("browser_navigate", { url: "https://allowed.azure.test/settings" });
  assert.equal(page.navigations, 1);
  assert.equal(prompts.length, 2);

  // Navigating to a new unapproved origin prompts and blocks page.goto on deny.
  nextDecision = false;
  const deniedNav = await invoke("browser_navigate", { url: "https://evil.test/steal" }) as {
    resultType?: string;
    textResultForLlm?: string;
  };
  assert.equal(deniedNav.resultType, "failure");
  assert.match(deniedNav.textResultForLlm ?? "", /The user did not approve access to https:\/\/evil\.test/u);
  assert.equal(page.navigations, 1);
  assert.equal(page.address, "https://allowed.azure.test/settings");

  // New Pack session (new generation) does not inherit prior session approvals.
  owner = { kind: "pack" as const, id: "workspace-sso-2", generation: 11 };
  page.address = "https://start.test/";
  nextDecision = false;
  const newSessionDenied = await invoke("browser_navigate", { url: "https://allowed.azure.test/other" }) as {
    resultType?: string;
    textResultForLlm?: string;
  };
  assert.equal(newSessionDenied.resultType, "failure");
  assert.match(newSessionDenied.textResultForLlm ?? "", /The user did not approve access to https:\/\/allowed\.azure\.test/u);
  assert.equal(page.navigations, 1);
});

test("Pack agent origin approval: bounce through unapproved redirect prompts once for approved site, while settling on unapproved page prompts and closes on deny", async () => {
  const page = makePage("about:blank");
  const browser = makeBrowser([page.page]);
  const owner = { kind: "pack" as const, id: "workspace-sign-in", generation: 30 };
  let request = new AbortController();
  const prompts: string[] = [];
  const handedOffOrigins: Array<string | undefined> = [];
  let cancelCount = 0;
  let target: { browserId: string; port: number } | null = null;
  let staysOnSignIn = false;
  const signIn = "https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=abc";

  const control = new BrowserAgentControl({
    getRequestSignal: () => request.signal,
    getTarget: () => target,
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => browser.browser,
    openTarget: async (address, _owner, isCurrent, onNavigationOrigin) =>
      completeAgentBrowserTargetOpen(address, isCurrent, {
        navigate: async (url) => { page.address = url; },
        wait: async () => {
          page.address = signIn;
          await new Promise((resolve) => setTimeout(resolve, 15));
          page.address = staysOnSignIn ? signIn : address;
        },
        returnControl: async (approvedOrigin) => {
          handedOffOrigins.push(approvedOrigin);
          target = { browserId, port: 43210 };
        },
        state: async () => { throw new Error("State should not be read."); },
        restoreManual: async () => {},
        cancel: async () => {
          cancelCount += 1;
          page.address = "about:blank";
          target = null;
        },
        target: () => target,
        currentAddress: () => page.address,
      }, onNavigationOrigin),
    requestOriginApproval: async ({ origin }) => {
      prompts.push(origin);
      return origin === "https://iconcloud.design";
    },
  });
  const invoke = (name: string, args: unknown) => {
    const tool = control.packTools(owner).find((item) => item.name === name)!;
    return (tool.handler as (value: unknown) => Promise<unknown>)(args);
  };

  const opened = await invoke("browser_open_tab", {
    url: "https://iconcloud.design/browse/azure-icons/compute",
  }) as { resultType?: string };
  assert.notEqual(opened.resultType, "failure");
  assert.deepEqual(prompts, ["https://iconcloud.design"]);
  assert.deepEqual(handedOffOrigins, ["https://iconcloud.design"]);
  assert.equal(control.isOriginApprovedForPack("https://login.microsoftonline.com"), false);

  // A tab that settles on the sign-in page shows the approval card, never runs returnControl on deny, and cancels.
  staysOnSignIn = true;
  await control.stop();
  request = new AbortController();
  target = null;
  const stayed = await invoke("browser_open_tab", {
    url: "https://iconcloud.design/browse/azure-icons/storage",
  }) as { resultType?: string; textResultForLlm?: string };
  assert.equal(stayed.resultType, "failure");
  assert.match(stayed.textResultForLlm ?? "", /did not approve access to https:\/\/login\.microsoftonline\.com/u);
  assert.deepEqual(prompts, ["https://iconcloud.design", "https://login.microsoftonline.com"]);
  assert.deepEqual(handedOffOrigins, ["https://iconcloud.design"]);
  assert.equal(cancelCount, 1);
});

test("Pack agent origin approval: user-initiated and shared origins do not prompt", async () => {
  const page = makePage("https://shared.test/page");
  const browser = makeBrowser([page.page]);
  const owner = { kind: "pack" as const, id: "workspace-shared", generation: 20 };
  const prompts: string[] = [];

  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => browser.browser,
    requestOriginApproval: async ({ origin }) => {
      prompts.push(origin);
      return false;
    },
  });

  // Explicitly sharing a page approves its origin.
  await control.share(browserId, true);
  // User-initiated navigation approves that origin.
  control.approveOrigin("https://typed-by-user.test/login");

  const navigate = (url: string) => {
    const tool = control.packTools(owner).find((item) => item.name === "browser_navigate")!;
    return (tool.handler as (value: unknown) => Promise<unknown>)({ url });
  };

  assert.match(String(await navigate("https://shared.test/other")), /Opened https:\/\/shared\.test/u);
  assert.match(String(await navigate("https://typed-by-user.test/dashboard")), /Opened https:\/\/typed-by-user\.test/u);
  assert.deepEqual(prompts, []);
  await control.stop();
});

test("Pack agent origin approval: cross-origin link click and key press check settled origin and restore on deny", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith("https://start.test/")) {
      return route.fulfill({
        contentType: "text/html",
        body: '<a id="go" href="https://sso.test/account">Go</a><button id="press-go" onkeydown="if(event.key===\'Enter\')location.href=\'https://sso.test/account\'">Key</button>',
      });
    }
    if (url.startsWith("https://sso.test/")) {
      return route.fulfill({ contentType: "text/html", body: "<p>SSO</p>" });
    }
    return route.abort();
  });
  await page.goto("https://start.test/");
  const browser = makeBrowser([page]);
  const owner = { kind: "pack" as const, id: "workspace-click", generation: 30 };
  const prompts: string[] = [];
  const decision = false;

  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => browser.browser,
    requestComponentActionApproval: async () => ({ decision: "approve-once" }),
    requestOriginApproval: async ({ origin }) => {
      prompts.push(origin);
      return decision;
    },
  });
  await control.share(browserId, true);

  const click = control.packTools(owner).find((item) => item.name === "browser_click")!;
  const denied = await (click.handler as (value: unknown) => Promise<unknown>)({ target: "#go" }) as {
    resultType?: string;
    textResultForLlm?: string;
  };
  assert.equal(denied.resultType, "failure");
  assert.match(denied.textResultForLlm ?? "", /The user did not approve access to https:\/\/sso\.test/u);
  assert.equal(page.url(), "https://start.test/");
  assert.deepEqual(prompts, ["https://sso.test"]);

  // A key press landing on the denied site also rejects and restores without re-prompting.
  await page.locator("#press-go").focus();
  const press = control.packTools(owner).find((item) => item.name === "browser_press")!;
  const pressDenied = await (press.handler as (value: unknown) => Promise<unknown>)({ key: "Enter" }) as {
    resultType?: string;
    textResultForLlm?: string;
  };
  assert.equal(pressDenied.resultType, "failure");
  assert.match(pressDenied.textResultForLlm ?? "", /previously denied for this Pack/u);
  assert.equal(page.url(), "https://start.test/");
  assert.deepEqual(prompts, ["https://sso.test"]);

  // A later explicit approval clears the remembered denial and permits the navigation.
  await control.approvePackOrigin("https://sso.test");
  const allowed = await (click.handler as (value: unknown) => Promise<unknown>)({ target: "#go" }) as string;
  assert.match(allowed, /Address: https:\/\/sso\.test/u);
  assert.equal(prompts.length, 1);
  await control.stop();
});

test("BrowserOriginApprovalManager keeps approvals pending until explicit resolution", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const manager = new BrowserOriginApprovalManager();
  const sent: Array<{ channel: string; payload: { requestId: string; origin: string } }> = [];
  const emitter = new EventEmitter();
  const fakeWindow = Object.assign(emitter, {
    isDestroyed: () => false,
    webContents: {
      isDestroyed: () => false,
      send: (channel: string, payload: { requestId: string; origin: string }) => {
        sent.push({ channel, payload });
      },
    },
  }) as unknown as Parameters<BrowserOriginApprovalManager["requestApproval"]>[0];

  const pending = manager.requestApproval(fakeWindow, "https://pending.test");
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.payload.origin, "https://pending.test");
  let settled = false;
  void pending.then(() => { settled = true; });
  t.mock.timers.tick(60_001);
  await Promise.resolve();
  assert.equal(settled, false);
  manager.resolve(fakeWindow, sent[0]!.payload.requestId, true);
  assert.deepEqual(await pending, { approved: true });
});

test("BrowserOriginApprovalManager reports distinct failure reasons for abort, unavailable UI, and denial", async () => {
  const manager = new BrowserOriginApprovalManager();
  const sent: Array<{ channel: string; payload: unknown }> = [];
  const emitter = new EventEmitter();
  let destroyed = false;
  const fakeWindow = Object.assign(emitter, {
    isDestroyed: () => destroyed,
    webContents: {
      isDestroyed: () => destroyed,
      send: (channel: string, payload: unknown) => {
        sent.push({ channel, payload });
      },
    },
  }) as unknown as Parameters<BrowserOriginApprovalManager["requestApproval"]>[0];

  const controller = new AbortController();
  const aborted = manager.requestApproval(fakeWindow, "https://abort.test", controller.signal);
  const abortedId = (sent[0]!.payload as { requestId: string }).requestId;
  controller.abort();
  assert.deepEqual(await aborted, { approved: false, reason: "request-ended" });
  assert.deepEqual(sent[1], {
    channel: browserAgentChannels.originApprovalCancelled,
    payload: abortedId,
  });

  const closed = manager.requestApproval(fakeWindow, "https://close.test");
  const closedId = (sent[2]!.payload as { requestId: string }).requestId;
  fakeWindow.emit("closed");
  assert.deepEqual(await closed, { approved: false, reason: "ui-unavailable" });
  assert.deepEqual(sent[3], {
    channel: browserAgentChannels.originApprovalCancelled,
    payload: closedId,
  });

  const uiFailed = manager.requestApproval(fakeWindow, "https://ui-fail.test");
  const uiFailedId = (sent[4]!.payload as { requestId: string }).requestId;
  manager.resolve(fakeWindow, uiFailedId, { approved: false, reason: "ui-unavailable" });
  assert.deepEqual(await uiFailed, { approved: false, reason: "ui-unavailable" });

  const denied = manager.requestApproval(fakeWindow, "https://denied.test");
  const deniedId = (sent[5]!.payload as { requestId: string }).requestId;
  manager.resolve(fakeWindow, deniedId, false);
  assert.deepEqual(await denied, { approved: false, reason: "denied" });

  destroyed = true;
  assert.deepEqual(
    await manager.requestApproval(fakeWindow, "https://destroyed.test"),
    { approved: false, reason: "ui-unavailable" },
  );
});

test("Pack agent origin approval: self-navigation between calls prompts before snapshot returns content", async () => {
  const page = makePage("https://start.test/");
  const browser = makeBrowser([page.page]);
  const owner = { kind: "pack" as const, id: "workspace-self-nav", generation: 40 };
  const prompts: string[] = [];
  let decision = false;

  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => browser.browser,
    requestOriginApproval: async ({ origin }) => {
      prompts.push(origin);
      return decision;
    },
  });
  await control.share(browserId, true);

  const snapshot = () => {
    const tool = control.packTools(owner).find((item) => item.name === "browser_snapshot")!;
    return (tool.handler as (value: unknown) => Promise<unknown>)({});
  };

  // Page self-navigates between tool calls (e.g., setTimeout or meta refresh).
  page.address = "https://self-redirect.test/account";
  const denied = await snapshot() as { resultType?: string; textResultForLlm?: string };
  assert.equal(denied.resultType, "failure");
  assert.match(denied.textResultForLlm ?? "", /The user did not approve access to https:\/\/self-redirect\.test/u);
  assert.doesNotMatch(denied.textResultForLlm ?? "", /Example|heading/u);
  assert.deepEqual(prompts, ["https://self-redirect.test"]);

  // After explicit approval, snapshot returns page content without re-prompting.
  await control.approvePackOrigin("https://self-redirect.test");
  const allowed = await snapshot() as string;
  assert.match(allowed, /Address: https:\/\/self-redirect\.test/u);
  assert.match(allowed, /heading "Example"/u);
  assert.deepEqual(prompts, ["https://self-redirect.test"]);
  await control.stop();
});

test("Pack agent origin approval: browser_open_tab prompts when load redirects to a different origin", async () => {
  const page = makePage("https://requested.test/");
  const browser = makeBrowser([page.page]);
  let target: { browserId: string; port: number } | null = null;
  const owner = { kind: "pack" as const, id: "workspace-open-redirect", generation: 41 };
  const prompts: string[] = [];

  const control = new BrowserAgentControl({
    getTarget: () => target,
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => browser.browser,
    openTarget: async () => {
      // Simulate server redirect during initial load to an unapproved origin.
      page.address = "https://redirected-sso.test/login?code=secret";
      target = { browserId, port: 43210 };
      return target;
    },
    requestOriginApproval: async ({ origin }) => {
      prompts.push(origin);
      return origin === "https://requested.test";
    },
  });

  const openTab = control.packTools(owner).find((item) => item.name === "browser_open_tab")!;
  const result = await (openTab.handler as (value: unknown) => Promise<unknown>)({
    url: "https://requested.test/",
  }) as { resultType?: string; textResultForLlm?: string };

  assert.equal(result.resultType, "failure");
  assert.match(result.textResultForLlm ?? "", /The user did not approve access to https:\/\/redirected-sso\.test/u);
  assert.doesNotMatch(result.textResultForLlm ?? "", /tab-|code|secret/u);
  assert.deepEqual(prompts, ["https://requested.test", "https://redirected-sso.test"]);
  await control.stop();
});

test("Pack agent origin approval: ui-unavailable, request-ended, and owner-changed do not report user denial", async () => {
  const page = makePage("https://start.test/");
  const browser = makeBrowser([page.page]);
  let owner = { kind: "pack" as const, id: "workspace-reasons", generation: 51 };
  let requestSignal: AbortController | undefined;
  let approvalBehavior: () => Promise<boolean | { approved: false; reason: "denied" | "ui-unavailable" }> =
    async () => ({ approved: false, reason: "ui-unavailable" });
  const loggedOutcomes: Array<{ origin: string; outcome: string }> = [];

  const control = new BrowserAgentControl({
    getTarget: () => null,
    getOwnerToken: () => owner,
    getRequestSignal: () => requestSignal?.signal,
    onStateChanged: () => {},
    connect: async () => browser.browser,
    openTarget: async () => ({ browserId, port: 43210 }),
    requestOriginApproval: async () => approvalBehavior(),
    onOriginApprovalOutcome: (entry) => {
      loggedOutcomes.push(entry);
    },
  });

  const openTab = () => {
    const tool = control.packTools(owner).find((item) => item.name === "browser_open_tab")!;
    return (tool.handler as (value: unknown) => Promise<unknown>)({
      url: "https://iconcloud.design/icons?token=secret",
    }) as Promise<{ resultType?: string; textResultForLlm?: string }>;
  };

  // 1. ui-unavailable
  const uiFailed = await openTab();
  assert.equal(uiFailed.resultType, "failure");
  assert.match(uiFailed.textResultForLlm ?? "", /prompt for https:\/\/iconcloud\.design could not be shown/u);
  assert.doesNotMatch(uiFailed.textResultForLlm ?? "", /did not approve|denied/iu);

  // 2. thrown error from UI layer maps to ui-unavailable, not user denial
  approvalBehavior = async () => { throw new Error("dialog crashed"); };
  const threw = await openTab();
  assert.equal(threw.resultType, "failure");
  assert.match(threw.textResultForLlm ?? "", /prompt for https:\/\/iconcloud\.design could not be shown/u);
  assert.doesNotMatch(threw.textResultForLlm ?? "", /did not approve|denied/iu);

  // 3. request-ended (signal aborted during approval)
  requestSignal = new AbortController();
  approvalBehavior = async () => {
    requestSignal!.abort();
    return false;
  };
  const ended = await openTab();
  assert.equal(ended.resultType, "failure");
  assert.match(ended.textResultForLlm ?? "", /request ended before access to https:\/\/iconcloud\.design was approved/u);
  assert.doesNotMatch(ended.textResultForLlm ?? "", /did not approve|denied/iu);

  // 4. owner-changed during approval
  requestSignal = new AbortController();
  approvalBehavior = async () => {
    owner = { kind: "pack" as const, id: "workspace-reasons-2", generation: 52 };
    return true;
  };
  const ownerChanged = await openTab();
  assert.equal(ownerChanged.resultType, "failure");
  assert.match(ownerChanged.textResultForLlm ?? "", /workspace owner changed before access to https:\/\/iconcloud\.design was approved/u);
  assert.doesNotMatch(ownerChanged.textResultForLlm ?? "", /did not approve|denied/iu);

  // 5. real user denial
  requestSignal = new AbortController();
  approvalBehavior = async () => false;
  const denied = await openTab();
  assert.equal(denied.resultType, "failure");
  assert.match(denied.textResultForLlm ?? "", /The user did not approve access to https:\/\/iconcloud\.design/u);

  assert.deepEqual(loggedOutcomes, [
    { origin: "https://iconcloud.design", outcome: "ui-unavailable" },
    { origin: "https://iconcloud.design", outcome: "ui-unavailable" },
    { origin: "https://iconcloud.design", outcome: "request-ended" },
    { origin: "https://iconcloud.design", outcome: "owner-changed" },
    { origin: "https://iconcloud.design", outcome: "denied" },
  ]);
  await control.stop();
});

test("stopBrowserWhenRequestEnds ignores unshared requests and clearError clears stale banners", async () => {
  const page = makePage("https://start.test/");
  const browser = makeBrowser([page.page]);
  const owner = { kind: "pack" as const, id: "workspace-banner", generation: 55 };
  let target: { browserId: string; port: number } | null = null;
  let signalController = new AbortController();

  const control = new BrowserAgentControl({
    getTarget: () => target,
    getOwnerToken: () => owner,
    getRequestSignal: () => signalController.signal,
    onStateChanged: () => {},
    connect: async () => browser.browser,
    requestOriginApproval: async () => {
      signalController.abort();
      return false;
    },
  });

  const openTab = control.packTools(owner).find((item) => item.name === "browser_open_tab")!;
  await (openTab.handler as (value: unknown) => Promise<unknown>)({ url: "https://target.test/" });
  assert.equal(control.state().error, null);

  // When a shared browser IS active and the request aborts, error is set and then cleared on clearError / share.
  signalController = new AbortController();
  target = { browserId, port: 43210 };
  await control.share(browserId, true);
  await control.stop("The browser request ended.");
  assert.equal(control.state().error, "The browser request ended.");
  control.clearError();
  assert.equal(control.state().error, null);
  await control.stop();
});

test("Pack agent reuses an approved author-owned tab origin without prompting while still guarding other origins", async () => {
  const page = makePage("https://iconcloud.design/icons");
  const browser = makeBrowser([page.page]);
  const owner = { kind: "pack" as const, id: "workspace-reuse", generation: 60 };
  const prompts: string[] = [];
  let target: { browserId: string; port: number; reused?: boolean } = {
    browserId,
    port: 43210,
  };
  let openCalls = 0;

  const control = new BrowserAgentControl({
    getTarget: () => target,
    getTargetUrl: () => page.address,
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => browser.browser,
    openTarget: async () => {
      openCalls += 1;
      target = { browserId, port: 43210, reused: true };
      return target;
    },
    requestOriginApproval: async ({ origin }) => {
      prompts.push(origin);
      return false;
    },
  });

  const invoke = (name: string, args: unknown) => {
    const tool = control.packTools(owner).find((item) => item.name === name)!;
    return (tool.handler as (value: unknown) => Promise<unknown>)(args);
  };

  // Sitting on an unapproved author-owned tab does not implicitly approve it.
  const unapprovedOpen = await invoke("browser_open_tab", {
    url: "https://iconcloud.design",
  }) as { resultType?: string; textResultForLlm?: string };
  assert.equal(unapprovedOpen.resultType, "failure");
  assert.equal(openCalls, 0);
  assert.deepEqual(prompts, ["https://iconcloud.design"]);

  // Once explicitly approved for the Pack, reusing the open author-owned tab succeeds without re-prompting.
  await control.approvePackOrigin("https://iconcloud.design");
  const opened = await invoke("browser_open_tab", {
    url: "https://iconcloud.design",
  }) as string;
  assert.match(opened, /"address":"https:\/\/iconcloud\.design"/u);
  assert.equal(openCalls, 1);
  assert.deepEqual(prompts, ["https://iconcloud.design"]);

  // The reused author-owned tab cannot be closed by the agent.
  const listed = JSON.parse(await invoke("browser_list_tabs", {}) as string) as {
    activeTabId: string;
  };
  const closeResult = await invoke("browser_close_tab", {
    tabId: listed.activeTabId,
  }) as { resultType?: string; textResultForLlm?: string };
  assert.equal(closeResult.resultType, "failure");
  assert.match(closeResult.textResultForLlm ?? "", /Only a tab opened by the Pack agent can be closed/u);

  // Navigating to a different unapproved origin still prompts and blocks on deny.
  const deniedOther = await invoke("browser_navigate", {
    url: "https://other.test/login",
  }) as { resultType?: string; textResultForLlm?: string };
  assert.equal(deniedOther.resultType, "failure");
  assert.match(deniedOther.textResultForLlm ?? "", /The user did not approve access to https:\/\/other\.test/u);
  assert.deepEqual(prompts, ["https://iconcloud.design", "https://other.test"]);
  await control.stop();
});

test("Pack origin approval survives ownerGeneration bumps, promotePackScope, and service reload from disk", async (t) => {
  const { path: userData } = await makeTestDirectory(undefined, '.pack-approval-test-');
  t.after(() => fs.rm(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));

  const page = makePage("https://start.test/");
  const browser = makeBrowser([page.page]);
  let owner = {
    kind: "pack" as const,
    id: "intake-one",
    generation: 1,
    packScopeKey: "intake:intake-one",
  };
  let prompts = 0;

  const control = new BrowserAgentControl({
    userDataDirectory: userData,
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => browser.browser,
    requestOriginApproval: async (req) => {
      prompts += 1;
      assert.equal(req.ownerKind, "pack");
      assert.equal(req.packScopeKey, owner.packScopeKey);
      return true;
    },
  });
  await control.share(browserId, true);

  const navigate = (url: string) => {
    const tool = control.packTools(owner).find((item) => item.name === "browser_navigate")!;
    return (tool.handler as (value: unknown) => Promise<unknown>)({ url });
  };

  assert.match(String(await navigate("https://iconcloud.design/icons")), /Opened https:\/\/iconcloud\.design/u);
  assert.equal(prompts, 1);
  assert.equal(control.isOriginApprovedForPack("https://iconcloud.design/other"), true);
  assert.equal(control.isPackOriginApproved("intake:intake-one", "https://iconcloud.design"), true);

  // Same Pack with a bumped ownerGeneration does not re-prompt.
  owner = { ...owner, generation: 2 };
  assert.match(String(await navigate("https://iconcloud.design/azure")), /Opened https:\/\/iconcloud\.design/u);
  assert.equal(prompts, 1);

  // Promote intake -> workspace and bump generation; approval transfers cleanly.
  await control.promotePackScope("intake:intake-one", "pack:workspace-one");
  owner = {
    kind: "pack",
    id: "workspace-one",
    generation: 3,
    packScopeKey: "pack:workspace-one",
  };
  assert.equal(control.isOriginApprovedForPack("https://iconcloud.design"), true);
  assert.equal(control.isPackOriginApproved("pack:workspace-one", "https://iconcloud.design"), true);
  assert.match(String(await navigate("https://iconcloud.design/fluent")), /Opened https:\/\/iconcloud\.design/u);
  assert.equal(prompts, 1);
  await control.stop();

  // Reopening the draft in a fresh BrowserAgentControl instance restores approval from disk.
  let reopenedPrompts = 0;
  const reopenedOwner = {
    kind: "pack" as const,
    id: "workspace-one",
    generation: 1,
    packScopeKey: "pack:workspace-one",
  };
  const reopenedPage = makePage("https://start.test/");
  const reopenedControl = new BrowserAgentControl({
    userDataDirectory: userData,
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => reopenedOwner,
    onStateChanged: () => {},
    connect: async () => makeBrowser([reopenedPage.page]).browser,
    requestOriginApproval: async () => {
      reopenedPrompts += 1;
      return false;
    },
  });
  assert.equal(reopenedControl.isOriginApprovedForPack("https://iconcloud.design/icons"), true);
  await reopenedControl.share(browserId, true);
  const reopenedNav = reopenedControl.packTools(reopenedOwner)
    .find((item) => item.name === "browser_navigate")!;
  assert.match(
    String(await (reopenedNav.handler as (value: unknown) => Promise<unknown>)({
      url: "https://iconcloud.design/reopened",
    })),
    /Opened https:\/\/iconcloud\.design/u,
  );
  assert.equal(reopenedPrompts, 0);
  await reopenedControl.stop();
});

test("waiting Pack origin approval survives ownerGeneration bump and promotePackScope", async () => {
  const page = makePage("https://start.test/");
  const browser = makeBrowser([page.page]);
  let owner = {
    kind: "pack" as const,
    id: "intake-wait",
    generation: 1,
    packScopeKey: "intake:intake-wait",
  };
  const gate = deferred<boolean>();
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => browser.browser,
    requestOriginApproval: async () => gate.promise,
  });
  await control.share(browserId, true);

  const navigate = control.packTools(owner).find((item) => item.name === "browser_navigate")!;
  const pending = (navigate.handler as (value: unknown) => Promise<unknown>)({
    url: "https://delayed.test/icons",
  });
  await new Promise<void>((resolve) => setImmediate(resolve));

  // Transient generation bump + intake promotion while the user is deciding.
  owner = { ...owner, generation: 2 };
  await control.promotePackScope("intake:intake-wait", "pack:ws-wait");
  owner = {
    kind: "pack",
    id: "ws-wait",
    generation: 2,
    packScopeKey: "pack:ws-wait",
  };

  gate.resolve(true);
  // Note: the tool's own ownerGuard checks generation after resolution; verify the approval itself succeeded and was stored.
  await pending;
  assert.equal(control.isOriginApprovedForPack("https://delayed.test", "pack:ws-wait"), true);
  await control.stop();
});

test("isOriginApprovedForPack covers approved origins, discovered CDN asset origins, and redirects", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 1]);
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith("https://www.icons.test/")) {
      return route.fulfill({
        contentType: "text/html",
        body: '<main id="grid"><img data-icon-id="cdn-1" alt="Cloud" src="https://cdn.icons.test/cloud.png"></main>',
      });
    }
    if (url === "https://cdn.icons.test/cloud.png") {
      return route.fulfill({ contentType: "image/png", body: png });
    }
    if (url === "https://icons.test/redirect-entry") {
      return route.fulfill({
        contentType: "text/html",
        body: '<script>location.replace("https://www.icons.test/library");</script>',
      });
    }
    if (url.startsWith("https://icons.test/")) {
      return route.fulfill({ contentType: "text/html", body: "<main><p>Start</p></main>" });
    }
    return route.abort();
  });
  await page.goto("https://icons.test/");

  const owner = {
    kind: "pack" as const,
    id: "ws-cdn",
    generation: 1,
    packScopeKey: "pack:ws-cdn",
  };
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => makeBrowser([page]).browser,
    requestOriginApproval: async () => false,
    iconHopTransport: async ({ url }) => {
      if (url.href === "https://cdn.icons.test/cloud.png") {
        return {
          status: 200,
          headers: { "content-type": "image/png" },
          body: new Uint8Array(png),
        };
      }
      return { status: 404, headers: {} };
    },
  });
  await control.share(browserId, true);
  await control.approvePackOrigin("https://icons.test");

  const navTool = control.packTools(owner).find((item) => item.name === "browser_navigate")!;
  const navResult = await (navTool.handler as (value: unknown) => Promise<unknown>)({
    url: "https://icons.test/redirect-entry",
  }) as string;
  assert.match(navResult, /Opened https:\/\/www\.icons\.test/u);
  assert.equal(control.isOriginApprovedForPack("https://www.icons.test/library"), true);

  const inventory = await control.discoverIconInventory(browserId, {
    containerSelector: "#grid",
  });
  assert.equal(inventory.totalCount, 1);
  // Asset-host permission covers icon byte fetches, not full website navigation or isOriginApprovedForPack.
  assert.equal(control.isOriginApprovedForPack("https://cdn.icons.test/cloud.png"), false);
  assert.equal(control.isOriginApprovedForPack("https://unapproved.test/evil.png"), false);

  // Navigation to another registrable domain still needs its own approval.
  const navDenied = await (navTool.handler as (value: unknown) => Promise<unknown>)({
    url: "https://cdn.other-icons.test/",
  }) as { resultType?: string; textResultForLlm?: string };
  assert.equal(navDenied.resultType, "failure");
  assert.match(navDenied.textResultForLlm ?? "", /The user did not approve access to https:\/\/cdn\.other-icons\.test/u);

  const acquired = await control.acquireIconInventory(browserId, {
    pageUrl: inventory.pageUrl,
    inventoryHash: inventory.inventoryHash,
    expectedCount: 1,
  });
  assert.equal(acquired.length, 1);
  assert.equal(acquired[0]?.mime, "image/png");
  await control.stop();
});

test("discovered icon inventory persists to disk, survives promotePackScope, and reloads on fresh instance", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const { path: userData } = await makeTestDirectory(undefined, '.pack-inventory-disk-test-');
  t.after(() => fs.rm(userData, { recursive: true, force: true }));

  const page = await realBrowser.newPage();
  await page.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: `
      <main id="grid">
        <button data-icon-id="az-1" aria-label="Storage"><svg width="24" height="24"><circle cx="12" cy="12" r="8"/></svg></button>
        <button data-icon-id="az-2" aria-label="Compute"><svg width="24" height="24"><rect width="16" height="16"/></svg></button>
      </main>
    `,
  }));
  await page.goto("https://example.test/icons");

  let owner = {
    kind: "pack" as const,
    id: "intake-disk",
    generation: 1,
    packScopeKey: "intake:intake-disk",
  };
  const control = new BrowserAgentControl({
    userDataDirectory: userData,
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => makeBrowser([page]).browser,
  });
  await control.share(browserId, true);
  const discovered = await control.discoverIconInventory(browserId, {
    containerSelector: "#grid",
  });
  assert.equal(discovered.totalCount, 2);

  await control.promotePackScope("intake:intake-disk", "pack:ws-disk");
  await control.stop();

  const workspaceFile = path.join(userData, "pack-discovered-icons", "pack__ws-disk.json");
  const stat = await fs.stat(workspaceFile);
  assert.equal(stat.isFile(), true);

  // Fresh BrowserAgentControl instance loads the promoted inventory from disk on memory miss.
  const reopenedOwner = {
    kind: "pack" as const,
    id: "ws-disk",
    generation: 1,
    packScopeKey: "pack:ws-disk",
  };
  const reopened = new BrowserAgentControl({
    userDataDirectory: userData,
    getTarget: () => null,
    getOwnerToken: () => reopenedOwner,
    onStateChanged: () => {},
  });
  const loaded = await reopened.getDiscoveredIcons("pack:ws-disk");
  assert.ok(loaded);
  assert.equal(loaded.inventoryHash, discovered.inventoryHash);
  assert.equal(loaded.totalCount, 2);
  assert.deepEqual(loaded.items.map((item) => item.stableId), ["az-1", "az-2"]);

  const summary = await reopened.storedInventorySummary(undefined, "pack:ws-disk");
  assert.equal(summary?.inventoryHash, discovered.inventoryHash);
  assert.equal(summary?.totalCount, 2);
});

test("pack-discovered-icons persistence works across an ancestor directory junction and rejects leaf symlinks", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const { path: root } = await makeTestDirectory(undefined, '.pack-inventory-junction-');
  const realUserData = path.join(root, "real-userdata");
  const aliasUserData = path.join(root, "alias-userdata");
  await fs.mkdir(realUserData, { recursive: true });
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const linkType = process.platform === "win32" ? "junction" : "dir";
  await fs.symlink(realUserData, aliasUserData, linkType);

  const page = await realBrowser.newPage();
  await page.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: '<main id="grid"><button data-icon-id="az-1" aria-label="Storage"><svg width="24" height="24"><circle cx="12" cy="12" r="8"/></svg></button></main>',
  }));
  await page.goto("https://example.test/icons");

  const owner = {
    kind: "pack" as const,
    id: "ws-junction",
    generation: 1,
    packScopeKey: "pack:ws-junction",
  };
  const control = new BrowserAgentControl({
    userDataDirectory: aliasUserData,
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => makeBrowser([page]).browser,
  });
  await control.share(browserId, true);
  const discovered = await control.discoverIconInventory(browserId, {
    containerSelector: "#grid",
  });
  assert.equal(discovered.totalCount, 1);
  await control.stop();

  const reloaded = new BrowserAgentControl({
    userDataDirectory: aliasUserData,
    getTarget: () => null,
    getOwnerToken: () => owner,
    onStateChanged: () => {},
  });
  const loaded = await reloaded.getDiscoveredIcons("pack:ws-junction");
  assert.ok(loaded);
  assert.equal(loaded.inventoryHash, discovered.inventoryHash);

  // Leaf symlink at pack-discovered-icons itself is rejected.
  const outsideDir = path.join(root, "outside-icons");
  const badUserData = path.join(root, "bad-userdata");
  await fs.mkdir(outsideDir, { recursive: true });
  await fs.mkdir(badUserData, { recursive: true });
  await fs.symlink(outsideDir, path.join(badUserData, "pack-discovered-icons"), linkType);
  await fs.writeFile(
    path.join(outsideDir, "pack__ws-junction.json"),
    await fs.readFile(path.join(realUserData, "pack-discovered-icons", "pack__ws-junction.json"), "utf8"),
  );
  const badControl = new BrowserAgentControl({
    userDataDirectory: badUserData,
    getTarget: () => null,
    getOwnerToken: () => owner,
    onStateChanged: () => {},
  });
  assert.equal(await badControl.getDiscoveredIcons("pack:ws-junction"), null);
});

test("isSameApprovedSite compares registrable domains, blocks multi-tenant suffixes, downgrades, and SSRF targets", async (t) => {
  assert.equal(isSameApprovedSite("https://iconcloud.design", "https://www.iconcloud.design"), true);
  assert.equal(isSameApprovedSite("https://www.iconcloud.design/icons", "https://iconcloud.design/"), true);
  assert.equal(isSameApprovedSite("http://iconcloud.design", "https://www.iconcloud.design"), true);
  assert.equal(isSameApprovedSite("https://example.co.uk", "https://www.example.co.uk"), true);
  assert.equal(isSameApprovedSite("https://iconcloud.design", "https://cdn.iconcloud.design"), true);
  assert.equal(isSameApprovedSite("https://portal.contoso.com", "https://ms.portal.contoso.com"), true);

  assert.equal(isSameApprovedSite("https://www.github.io", "https://evil.github.io"), false);
  assert.equal(isSameApprovedSite("https://github.io", "https://www.github.io"), false);
  assert.equal(isSameApprovedSite("https://vercel.app", "https://www.vercel.app"), false);
  assert.equal(isSameApprovedSite("https://co.uk", "https://www.co.uk"), false);
  assert.equal(isSameApprovedSite("https://portal.contoso.com", "https://portal.contoso.net"), false);
  assert.equal(isSameApprovedSite("https://iconcloud.design", "http://www.iconcloud.design"), false);
  assert.equal(isSameApprovedSite("https://iconcloud.design:8443", "https://www.iconcloud.design"), false);
  assert.equal(isSameApprovedSite("https://user:pass@iconcloud.design", "https://iconcloud.design"), false);
  assert.equal(isSameApprovedSite("https://iconcloud.design", "http://127.0.0.1"), false);
  assert.equal(isSameApprovedSite("https://iconcloud.design", "https://127.0.0.1"), false);
  assert.equal(isSameApprovedSite("https://iconcloud.design", "https://localhost"), false);
  assert.equal(isSameApprovedSite("https://iconcloud.design", "https://169.254.169.254"), false);
  assert.equal(isSameApprovedSite("https://iconcloud.design", "https://[::ffff:127.0.0.1]"), false);

  // Cross-site settled redirect during browser_navigate must prompt, restore, and must not persist evil target.
  const { path: userData } = await makeTestDirectory(undefined, '.pack-redirect-guard-');
  t.after(() => fs.rm(userData, { recursive: true, force: true }));

  let pageAddress = "https://approved.test/";
  const redirectPage = {
    url: () => pageAddress,
    isClosed: () => false,
    title: async () => "Approved",
    goto: async (url: string) => {
      pageAddress = url === "https://approved.test/go"
        ? "https://evil.github.io/login"
        : url;
    },
  } as unknown as Page;

  const owner = {
    kind: "pack" as const,
    id: "ws-redirect",
    generation: 1,
    packScopeKey: "pack:ws-redirect",
  };
  const prompts: string[] = [];
  const control = new BrowserAgentControl({
    userDataDirectory: userData,
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => makeBrowser([redirectPage]).browser,
    requestOriginApproval: async ({ origin }) => {
      prompts.push(origin);
      return false;
    },
  });
  await control.approvePackOrigin("https://approved.test");
  await control.share(browserId, true);

  const navTool = control.packTools(owner).find((item) => item.name === "browser_navigate")!;
  const navResult = await (navTool.handler as (value: unknown) => Promise<unknown>)({
    url: "https://approved.test/go",
  }) as { resultType?: string; textResultForLlm?: string };
  assert.equal(navResult.resultType, "failure");
  assert.match(navResult.textResultForLlm ?? "", /The user did not approve access to https:\/\/evil\.github\.io/u);
  assert.equal(pageAddress, "https://approved.test/");
  assert.deepEqual(prompts, ["https://evil.github.io"]);
  assert.equal(control.isOriginApprovedForPack("https://evil.github.io", "pack:ws-redirect"), false);
  await control.stop();
});

test("capture tools read only frames from the approved site or its recorded byte hosts", async () => {
  const owner = { kind: "pack" as const, id: "ws-frames", generation: 1, packScopeKey: "pack:ws-frames" };
  const control = new BrowserAgentControl({
    getTarget: () => null,
    getOwnerToken: () => owner,
    onStateChanged: () => {},
  });
  await control.approvePackOrigin("https://portal.contoso.com", "pack:ws-frames");
  const top = "https://portal.contoso.com";
  assert.equal(control.isCaptureFrameOriginAllowed(owner, top, top), true);
  assert.equal(control.isCaptureFrameOriginAllowed(owner, "https://blade.portal.contoso.com", top), true);
  assert.equal(control.isCaptureFrameOriginAllowed(owner,
    "https://blade.portal.contoso.com",
    "https://ms.portal.contoso.com"), true);
  assert.equal(control.isCaptureFrameOriginAllowed(owner, "https://ads.tracker.example", top), false);
  assert.equal(control.isCaptureFrameOriginAllowed(owner, "https://blade.contoso-cdn.net", top), false);
  assert.equal(control.isCaptureFrameOriginAllowed(owner, "http://127.0.0.1:8080", top), false);
  assert.equal(control.isCaptureFrameOriginAllowed(owner, "https://blade.portal.contoso.com",
    "https://unapproved.example"), false);
  await (control as unknown as {
    recordPackAssetOrigin(scope: string, asset: string, source: string): Promise<void>;
  }).recordPackAssetOrigin("pack:ws-frames", "https://static.contoso-cdn.net", top);
  assert.equal(control.isCaptureFrameOriginAllowed(owner, "https://blade.contoso-cdn.net", top), true);
});

test("one site approval covers a same-site redirect to another host without a second card", async (t) => {
  const { path: userData } = await makeTestDirectory(undefined, '.pack-same-site-redirect-');
  t.after(() => fs.rm(userData, { recursive: true, force: true }));
  let pageAddress = "https://portal.contoso.com/";
  const page = {
    url: () => pageAddress,
    isClosed: () => false,
    title: async () => "Portal",
    goto: async (url: string) => {
      pageAddress = url === "https://portal.contoso.com/go"
        ? "https://ms.portal.contoso.com/#home"
        : url === "https://other.contoso.net/" ? "https://other.contoso.net/" : url;
    },
  } as unknown as Page;
  const owner = { kind: "pack" as const, id: "ws-same-site", generation: 1, packScopeKey: "pack:ws-same-site" };
  const prompts: string[] = [];
  const control = new BrowserAgentControl({
    userDataDirectory: userData,
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => makeBrowser([page]).browser,
    requestOriginApproval: async ({ origin }) => {
      prompts.push(origin);
      return false;
    },
  });
  await control.approvePackOrigin("https://portal.contoso.com");
  await control.share(browserId, true);
  const navTool = control.packTools(owner).find((item) => item.name === "browser_navigate")!;
  const navigate = navTool.handler as (value: unknown) => Promise<{ resultType?: string }>;

  const sameSite = await navigate({ url: "https://portal.contoso.com/go" });
  assert.notEqual(sameSite.resultType, "failure");
  assert.deepEqual(prompts, []);
  assert.equal(control.isOriginApprovedForPack("https://ms.portal.contoso.com", "pack:ws-same-site"), true);

  const otherSite = await navigate({ url: "https://other.contoso.net/" });
  assert.equal(otherSite.resultType, "failure");
  assert.deepEqual(prompts, ["https://other.contoso.net"]);
  await control.stop();
});

test("completeAgentBrowserTargetOpen and browser_open_tab check redirects before exposing target", async () => {
  const order: string[] = [];
  await assert.rejects(
    completeAgentBrowserTargetOpen(
      "https://iconcloud.design/",
      () => true,
      {
        navigate: async () => { order.push("navigate"); },
        wait: async (_isCurrent, onNav) => {
          order.push("wait");
          await onNav?.("https://evil-redirect.test/login");
        },
        returnControl: async () => { order.push("return"); },
        state: async () => { throw new Error("unexpected state"); },
        restoreManual: async () => { order.push("restore"); },
        cancel: async () => { order.push("cancel"); },
        target: () => ({ browserId, port: 43210 }),
      },
      async (landed) => {
        order.push(`check:${landed}`);
        throw new Error("The user did not approve access to https://evil-redirect.test");
      },
    ),
    /did not approve access/u,
  );
  assert.deepEqual(order, ["navigate", "wait", "check:https://evil-redirect.test/login", "cancel"]);

  // browser_open_tab resets state cleanly when a cross-site redirect is denied after attach.
  const page = makePage("https://iconcloud.design/");
  const browser = makeBrowser([page.page]);
  let target: { browserId: string; port: number } | null = null;
  let cancelCount = 0;
  const owner = {
    kind: "pack" as const,
    id: "ws-open-cleanup",
    generation: 1,
    packScopeKey: "pack:ws-open-cleanup",
  };
  const control = new BrowserAgentControl({
    getTarget: () => target,
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => browser.browser,
    openTarget: async () => {
      page.address = "https://unapproved-sso.test/auth";
      target = { browserId, port: 43210 };
      return { ...target, cancel: async () => { cancelCount += 1; } };
    },
    requestOriginApproval: async ({ origin }) => origin === "https://iconcloud.design",
  });
  const openTab = control.packTools(owner).find((item) => item.name === "browser_open_tab")!;
  const denied = await (openTab.handler as (value: unknown) => Promise<unknown>)({
    url: "https://iconcloud.design/",
  }) as { resultType?: string; textResultForLlm?: string };
  assert.equal(denied.resultType, "failure");
  assert.match(denied.textResultForLlm ?? "", /did not approve access to https:\/\/unapproved-sso\.test/u);
  assert.equal(cancelCount, 1);
  assert.equal(control.state().sharing, false);
  assert.equal(control.state().browserId, null);
  assert.equal(page.address, "about:blank");
});

test("acquireIconAssets enforces fetchPermittedIconBytes origin, SSRF, and redirect checks", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 1]);
  await page.route("https://icons.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: `
      <main>
        <img id="loopback" alt="Loopback" src="http://127.0.0.1:8080/secret.png">
        <img id="redirected" alt="Redirected" src="https://icons.test/redirect.png">
        <img id="cdn" alt="CDN" src="https://cdn.icons.test/icon.png">
      </main>
    `,
  }));
  await page.goto("https://icons.test/page");

  let redirectTo = "https://evil.test/steal.png";
  const owner = {
    kind: "pack" as const,
    id: "ws-assets-ssrf",
    generation: 1,
    packScopeKey: "pack:ws-assets-ssrf",
  };
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => makeBrowser([page]).browser,
    iconHopTransport: async ({ url }) => {
      if (url.href === "https://icons.test/redirect.png") {
        return {
          status: 302,
          headers: { location: redirectTo },
        };
      }
      if (url.href === "https://cdn.icons.test/icon.png") {
        return {
          status: 200,
          headers: { "content-type": "image/png" },
          body: new Uint8Array(png),
        };
      }
      return { status: 404, headers: {} };
    },
  });
  await control.share(browserId, true);
  await control.approvePackOrigin("https://icons.test");

  const candidatesTool = control.packTools(owner).find((item) => item.name === "browser_icon_candidates")!;
  await (candidatesTool.handler as (value: unknown) => Promise<unknown>)({});

  await assert.rejects(
    control.acquireIconAssets(browserId, [{ name: "Loopback", selector: "#loopback" }]),
    /outside the permitted origins/u,
  );
  await assert.rejects(
    control.acquireIconAssets(browserId, [{ name: "Redirected", selector: "#redirected" }]),
    /redirected outside the permitted origins/u,
  );

  // Even if permittedOrigins includes loopback, private IP SSRF guard still blocks it.
  await assert.rejects(
    control.acquireIconAssets(
      browserId,
      [{ name: "Loopback", selector: "#loopback" }],
      { permittedOrigins: ["http://127.0.0.1:8080"] },
    ),
    /outside the permitted origins/u,
  );

  // When CDN origin is permitted, acquireIconAssets succeeds and returns sanitized URL.
  redirectTo = "https://cdn.icons.test/icon.png";
  const acquired = await control.acquireIconAssets(
    browserId,
    [{ name: "Redirected", selector: "#redirected" }],
    { permittedOrigins: ["https://cdn.icons.test"] },
  );
  assert.equal(acquired.length, 1);
  assert.equal(acquired[0]?.sourceUrl, "https://cdn.icons.test/icon.png");
  assert.equal(acquired[0]?.mime, "image/png");
  await control.stop();
});

test("reopened draft acquireIconInventory with empty browserId restores target silently and ensurePackOriginApproved fails closed on denial", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const { path: userData } = await makeTestDirectory(undefined, '.pack-reopen-test-');
  t.after(() => fs.rm(userData, { recursive: true, force: true }));

  const page = await realBrowser.newPage();
  await page.route("https://iconcloud.design/**", (route) => route.fulfill({
    contentType: "text/html",
    body: `
      <main id="grid">
        <button data-icon-id="ic-1" aria-label="Cloud"><svg width="24" height="24"><circle cx="12" cy="12" r="8"/></svg></button>
      </main>
    `,
  }));
  await page.goto("https://iconcloud.design/icons");

  const owner = {
    kind: "pack" as const,
    id: "ws-reopen",
    generation: 1,
    packScopeKey: "pack:ws-reopen",
  };
  let initialPrompts = 0;
  const control = new BrowserAgentControl({
    userDataDirectory: userData,
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => makeBrowser([page]).browser,
    requestOriginApproval: async () => {
      initialPrompts += 1;
      return true;
    },
  });
  await control.approvePackOrigin("https://iconcloud.design");
  await control.share(browserId, true);
  const discovered = await control.discoverIconInventory(browserId, {
    containerSelector: "#grid",
  });
  assert.equal(discovered.totalCount, 1);
  await control.stop();

  // Reopen in a fresh BrowserAgentControl instance with no open browser yet (browserId = "").
  const reopenedPage = await realBrowser.newPage();
  await reopenedPage.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith("https://iconcloud.design/")) {
      return route.fulfill({
        contentType: "text/html",
        body: '<script>location.replace("https://www.iconcloud.design/icons");</script>',
      });
    }
    if (url.startsWith("https://www.iconcloud.design/")) {
      return route.fulfill({
        contentType: "text/html",
        body: `
          <main id="grid">
            <button data-icon-id="ic-1" aria-label="Cloud"><svg width="24" height="24"><circle cx="12" cy="12" r="8"/></svg></button>
          </main>
        `,
      });
    }
    return route.abort();
  });

  let reopenedTarget: { browserId: string; port: number } | null = null;
  let openCalls = 0;
  const reopenedPrompts: string[] = [];
  let promptResult = false;
  const reopenedOwner = {
    kind: "pack" as const,
    id: "ws-reopen",
    generation: 1,
    packScopeKey: "pack:ws-reopen",
  };
  const reopened = new BrowserAgentControl({
    userDataDirectory: userData,
    getTarget: () => reopenedTarget,
    getOwnerToken: () => reopenedOwner,
    onStateChanged: () => {},
    connect: async () => makeBrowser([reopenedPage]).browser,
    openTarget: async (url, _owner, _isCurrent, onNavigationOrigin) => {
      openCalls += 1;
      assert.equal(url, "https://iconcloud.design/icons");
      await reopenedPage.goto("https://www.iconcloud.design/icons");
      await onNavigationOrigin?.("https://www.iconcloud.design/icons");
      reopenedTarget = { browserId: secondBrowserId, port: 43211 };
      return reopenedTarget;
    },
    requestOriginApproval: async ({ origin }) => {
      reopenedPrompts.push(origin);
      return promptResult;
    },
  });
  t.after(() => reopened.stop().catch(() => undefined));

  const rediscovered = await reopened.rediscoverIconInventory("", "pack:ws-reopen");
  assert.equal(rediscovered?.totalCount, 1);
  assert.equal(openCalls, 1);
  assert.ok(rediscovered);

  const assets = await reopened.acquireIconInventory("", {
    pageUrl: rediscovered.pageUrl,
    inventoryHash: rediscovered.inventoryHash,
    expectedCount: rediscovered.totalCount,
  });
  assert.equal(openCalls, 1);
  assert.equal(initialPrompts, 0);
  assert.deepEqual(reopenedPrompts, []);
  assert.equal(assets.length, 1);
  assert.equal(assets[0]?.stableId, "ic-1");

  // ensurePackOriginApproved prompts undecided sites once, caches decision, and fails closed on denial.
  promptResult = false;
  await assert.rejects(
    reopened.ensurePackOriginApproved("https://denied-site.test/icons", "pack:ws-reopen"),
    /did not approve access to https:\/\/denied-site\.test/u,
  );
  assert.deepEqual(reopenedPrompts, ["https://denied-site.test"]);

  // Second check in the same Pack fails closed without re-prompting.
  promptResult = true;
  await assert.rejects(
    reopened.ensurePackOriginApproved("https://denied-site.test/other", "pack:ws-reopen"),
    /previously denied for this Pack/u,
  );
  assert.deepEqual(reopenedPrompts, ["https://denied-site.test"]);

  // Denial persists on disk and fails closed on a brand-new instance without prompting.
  await reopened.stop();
  const freshPrompts: string[] = [];
  const fresh = new BrowserAgentControl({
    userDataDirectory: userData,
    getTarget: () => null,
    getOwnerToken: () => reopenedOwner,
    onStateChanged: () => {},
    requestOriginApproval: async ({ origin }) => {
      freshPrompts.push(origin);
      return true;
    },
  });
  await assert.rejects(
    fresh.ensurePackOriginApproved("https://denied-site.test/icons", "pack:ws-reopen"),
    /previously denied for this Pack/u,
  );
  assert.deepEqual(freshPrompts, []);

  // An undecided site prompts once via ensurePackOriginApproved and remembers approval.
  await fresh.ensurePackOriginApproved("https://new-approved.test/icons", "pack:ws-reopen");
  assert.deepEqual(freshPrompts, ["https://new-approved.test"]);
  await fresh.ensurePackOriginApproved("https://new-approved.test/more", "pack:ws-reopen");
  assert.deepEqual(freshPrompts, ["https://new-approved.test"]);
});

test("explicit site denials persist across attachTarget, browser_open_tab reuse, share, and isSameApprovedSite redirects until explicit user approval", async (t) => {
  const { path: userData } = await makeTestDirectory(undefined, '.pack-denial-persist-');
  t.after(() => fs.rm(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));

  const page = makePage("https://iconcloud.design/icons");
  const browser = makeBrowser([page.page]);
  const owner = {
    kind: "pack" as const,
    id: "ws-denial-persist",
    generation: 1,
    packScopeKey: "pack:ws-denial-persist",
  };
  let request: AbortController | undefined;
  const prompts: string[] = [];
  let target: { browserId: string; port: number; reused?: boolean } = {
    browserId,
    port: 43210,
  };
  let openCalls = 0;

  const control = new BrowserAgentControl({
    userDataDirectory: userData,
    getRequestSignal: () => request?.signal,
    getTarget: () => target,
    getTargetUrl: () => page.address,
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => browser.browser,
    openTarget: async (url) => {
      openCalls += 1;
      page.address = url;
      target = { browserId, port: 43210, reused: true };
      return target;
    },
    requestOriginApproval: async ({ origin }) => {
      prompts.push(origin);
      return false;
    },
  });

  const invoke = (name: string, args: unknown) => {
    const tool = control.packTools(owner).find((item) => item.name === name)!;
    return (tool.handler as (value: unknown) => Promise<unknown>)(args);
  };

  // Deny https://www.iconcloud.design explicitly via prompt.
  await assert.rejects(
    control.ensurePackOriginApproved("https://www.iconcloud.design/icons", "pack:ws-denial-persist"),
    /did not approve access to https:\/\/www\.iconcloud\.design/u,
  );
  assert.deepEqual(prompts, ["https://www.iconcloud.design"]);

  // Implicit approveOrigin (without explicitUserApproval), share, and attachTarget(agentOpened: false) must not clear denial.
  page.address = "https://www.iconcloud.design/icons";
  control.approveOrigin("https://www.iconcloud.design/icons", owner);
  assert.equal(control.isOriginApprovedForPack("https://www.iconcloud.design", "pack:ws-denial-persist"), false);

  await control.share(browserId, true);
  assert.equal(control.isOriginApprovedForPack("https://www.iconcloud.design", "pack:ws-denial-persist"), false);
  await control.stop();

  await control.attachTarget({ browserId, port: 43210 }, false);
  assert.equal(control.isOriginApprovedForPack("https://www.iconcloud.design", "pack:ws-denial-persist"), false);
  await control.stop();

  request = new AbortController();
  const blockedReuse = await invoke("browser_open_tab", {
    url: "https://www.iconcloud.design/icons",
  }) as { resultType?: string; textResultForLlm?: string };
  assert.equal(blockedReuse.resultType, "failure");
  assert.match(blockedReuse.textResultForLlm ?? "", /previously denied for this Pack/u);
  assert.equal(openCalls, 0);
  assert.deepEqual(prompts, ["https://www.iconcloud.design"]);

  // Approving apex https://iconcloud.design must NOT auto-approve explicitly denied https://www.iconcloud.design via isSameApprovedSite redirect.
  await control.approvePackOrigin("https://iconcloud.design", "pack:ws-denial-persist");
  page.address = "https://iconcloud.design/start";
  await control.share(browserId, true);
  page.page.goto = async () => {
    page.address = "https://www.iconcloud.design/redirected";
    return null;
  };
  const navDowngraded = await invoke("browser_navigate", {
    url: "https://iconcloud.design/go",
  }) as { resultType?: string; textResultForLlm?: string };
  assert.equal(navDowngraded.resultType, "failure");
  assert.match(navDowngraded.textResultForLlm ?? "", /previously denied for this Pack/u);
  assert.equal(control.isOriginApprovedForPack("https://www.iconcloud.design", "pack:ws-denial-persist"), false);
  assert.deepEqual(prompts, ["https://www.iconcloud.design"]);
  await control.stop();

  // Only explicit user approval clears the denial.
  control.approveOrigin("https://www.iconcloud.design", owner, { explicitUserApproval: true });
  assert.equal(control.isOriginApprovedForPack("https://www.iconcloud.design", "pack:ws-denial-persist"), true);
  await control.ensurePackOriginApproved("https://www.iconcloud.design/icons", "pack:ws-denial-persist");
  assert.deepEqual(prompts, ["https://www.iconcloud.design"]);
  // Approval writes run in a serialized queue; wait for them before cleanup removes userData.
  await control.approvePackOrigin("https://www.iconcloud.design", "pack:ws-denial-persist");
});

test("acquireIconInventory detaches and closes unapproved targets when post-attach redirect check fails", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const { path: userData } = await makeTestDirectory(undefined, '.pack-inventory-detach-');
  t.after(() => fs.rm(userData, { recursive: true, force: true }));

  const page = await realBrowser.newPage();
  await page.route("https://iconcloud.design/**", (route) => route.fulfill({
    contentType: "text/html",
    body: `
      <main id="grid">
        <button data-icon-id="ic-1" aria-label="Cloud"><svg width="24" height="24"><circle cx="12" cy="12" r="8"/></svg></button>
      </main>
    `,
  }));
  await page.goto("https://iconcloud.design/icons");

  const owner = {
    kind: "pack" as const,
    id: "ws-inv-detach",
    generation: 1,
    packScopeKey: "pack:ws-inv-detach",
  };
  const control = new BrowserAgentControl({
    userDataDirectory: userData,
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => makeBrowser([page]).browser,
  });
  await control.approvePackOrigin("https://iconcloud.design");
  await control.share(browserId, true);
  const discovered = await control.discoverIconInventory(browserId, {
    containerSelector: "#grid",
  });
  await control.stop();

  // Case 1: unshared before reopen -> post-attach redirect to unapproved origin closes and detaches.
  const evilPage = makePage("https://evil-sso.test/login");
  let target: { browserId: string; port: number } | null = null;
  let cancelCount = 0;
  const closedIds: string[] = [];
  const reopened = new BrowserAgentControl({
    userDataDirectory: userData,
    getTarget: () => target,
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => makeBrowser([evilPage.page]).browser,
    openTarget: async () => {
      target = { browserId: secondBrowserId, port: 43211 };
      return {
        ...target,
        reused: false,
        cancel: async () => { cancelCount += 1; },
      };
    },
    closeTarget: async (id) => { closedIds.push(id); },
    requestOriginApproval: async ({ origin }) => origin === "https://iconcloud.design",
  });

  await assert.rejects(
    reopened.acquireIconInventory("", {
      pageUrl: discovered.pageUrl,
      inventoryHash: discovered.inventoryHash,
      expectedCount: 1,
    }),
    /did not approve access to https:\/\/evil-sso\.test/u,
  );
  assert.equal(cancelCount, 1);
  assert.deepEqual(closedIds, [secondBrowserId]);
  assert.equal(evilPage.address, "about:blank");
  assert.equal(reopened.state().sharing, false);
  assert.equal(reopened.state().browserId, null);

  // Case 2: already sharing another tab -> failed post-attach check restores previous tab.
  const thirdBrowserId = "c509f1f4-8e20-4c92-85e4-9bb702ec3f52";
  const prevPage = makePage("https://iconcloud.design/");
  const prevBrowser = makeBrowser([prevPage.page]);
  const nextEvilPage = makePage("https://evil-sso-2.test/login");
  const nextEvilBrowser = makeBrowser([nextEvilPage.page]);
  let activeId = thirdBrowserId;
  const switchedTo: string[] = [];
  const closedMulti: string[] = [];
  const reopenedMulti = new BrowserAgentControl({
    userDataDirectory: userData,
    getTarget: () => ({ browserId: activeId, port: activeId === thirdBrowserId ? 43210 : 43211 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async (endpoint) => endpoint.endsWith("43210") ? prevBrowser.browser : nextEvilBrowser.browser,
    openTarget: async () => {
      activeId = secondBrowserId;
      return { browserId: secondBrowserId, port: 43211, reused: false };
    },
    switchTarget: async (id) => {
      activeId = id;
      switchedTo.push(id);
    },
    closeTarget: async (id) => { closedMulti.push(id); },
    requestOriginApproval: async ({ origin }) => origin === "https://iconcloud.design",
  });
  await reopenedMulti.share(thirdBrowserId, true);
  const initialTabId = reopenedMulti.state().tabs?.[0]?.tabId;

  await assert.rejects(
    reopenedMulti.acquireIconInventory(thirdBrowserId, {
      pageUrl: discovered.pageUrl,
      inventoryHash: discovered.inventoryHash,
      expectedCount: 1,
    }),
    /did not approve access to https:\/\/evil-sso-2\.test/u,
  );
  assert.deepEqual(closedMulti, [secondBrowserId]);
  assert.deepEqual(switchedTo, [thirdBrowserId]);
  assert.equal(reopenedMulti.state().browserId, thirdBrowserId);
  assert.equal(reopenedMulti.state().tabs?.length, 1);
  assert.equal(reopenedMulti.state().tabs?.[0]?.tabId, initialTabId);
  await reopenedMulti.stop();
});

test("isPublicUnicastIp, fetchPermittedIconBytes DNS-rebinding/downgrade guards, observePageSubresources, and asset/navigation separation", async (t) => {
  // Public unicast IP validation covers all reserved IPv4 and IPv6 blocks.
  for (const blockedIp of [
    "127.0.0.1", "10.0.0.1", "172.16.0.1", "172.31.255.254", "192.168.1.1",
    "169.254.169.254", "100.64.0.1", "100.127.255.254", "0.0.0.0",
    "192.0.0.1", "198.18.0.1", "198.19.255.254", "224.0.0.1", "240.0.0.1",
    "255.255.255.255", "::1", "::", "fc00::1", "fd12:3456::1",
    "fe80::1", "fe80::1%eth0", "ff02::1", "2001:db8::1",
    "::ffff:127.0.0.1", "::ffff:10.0.0.1", "::ffff:169.254.169.254", "::127.0.0.1",
  ]) {
    assert.equal(isPublicUnicastIp(blockedIp), false, `Expected ${blockedIp} to be rejected`);
  }
  for (const allowedIp of [
    "93.184.216.34", "8.8.8.8", "100.63.255.254", "172.32.0.1",
    "198.20.0.1", "2606:4700:4700::1111", "::ffff:93.184.216.34",
  ]) {
    assert.equal(isPublicUnicastIp(allowedIp), true, `Expected ${allowedIp} to be allowed`);
  }

  // Real local HTTP server to prove DNS rebinding via node:http custom lookup rejects BEFORE TCP connect.
  let serverHits = 0;
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 1]);
  const server = http.createServer((_req, res) => {
    serverHits += 1;
    res.writeHead(200, { "content-type": "image/png" });
    res.end(png);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const port = address.port;

  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith("https://icons.test/")) {
      return route.fulfill({
        contentType: "text/html",
        body: `
          <main id="grid">
            <img id="rebind" data-icon-id="rebind-1" alt="Rebind" src="https://rebind.test:${port}/icon.png">
            <img id="downgrade" data-icon-id="down-1" alt="Downgrade" src="https://icons.test/downgrade.png">
          </main>
        `,
      });
    }
    return route.abort();
  });
  await page.goto("https://icons.test/page");

  let resolvedAddresses: Array<{ address: string; family: number }> = [
    { address: "127.0.0.1", family: 4 },
  ];
  const owner = {
    kind: "pack" as const,
    id: "ws-ssrf-dns",
    generation: 1,
    packScopeKey: "pack:ws-ssrf-dns",
  };
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => makeBrowser([page]).browser,
    dnsLookup: async () => resolvedAddresses,
  });
  await control.approvePackOrigin("https://icons.test");
  await control.share(browserId, true);

  const candidatesTool = control.packTools(owner).find((item) => item.name === "browser_icon_candidates")!;
  await (candidatesTool.handler as (value: unknown) => Promise<unknown>)({});

  // Real node:https path with custom lookup rejects loopback DNS resolution without touching socket.
  await assert.rejects(
    control.acquireIconAssets(
      browserId,
      [{ name: "Rebind", selector: "#rebind" }],
      { permittedOrigins: [`https://rebind.test:${port}`] },
    ),
    /private or non-public network address/u,
  );
  assert.equal(serverHits, 0);

  // Mixed public + link-local metadata IP also rejects before touching socket.
  resolvedAddresses = [
    { address: "93.184.216.34", family: 4 },
    { address: "169.254.169.254", family: 4 },
  ];
  await assert.rejects(
    control.acquireIconAssets(
      browserId,
      [{ name: "Rebind", selector: "#rebind" }],
      { permittedOrigins: [`https://rebind.test:${port}`] },
    ),
    /private or non-public network address/u,
  );
  assert.equal(serverHits, 0);

  // IPv6 link-local DNS resolution also rejects before touching socket.
  resolvedAddresses = [{ address: "fe80::1", family: 6 }];
  await assert.rejects(
    control.acquireIconAssets(
      browserId,
      [{ name: "Rebind", selector: "#rebind" }],
      { permittedOrigins: [`https://rebind.test:${port}`] },
    ),
    /private or non-public network address/u,
  );
  assert.equal(serverHits, 0);

  // Injected iconHopTransport tests https: -> http: redirect downgrade and redirect-hop DNS rebinding.
  let hopTarget = "http://cdn.icons.test/icon.png";
  let cdnFetched = false;
  resolvedAddresses = [{ address: "93.184.216.34", family: 4 }];
  const hopTransport = async ({ url }: { url: URL }) => {
    if (url.href === "https://icons.test/downgrade.png") {
      return {
        status: 302,
        headers: { location: hopTarget },
      };
    }
    if (url.href === "http://cdn.icons.test/icon.png" ||
        url.href === "https://cdn.icons.test/rebind.png") {
      cdnFetched = true;
      return {
        status: 200,
        headers: { "content-type": "image/png" },
        body: new Uint8Array(png),
      };
    }
    return { status: 404, headers: {} };
  };
  await control.stop();

  const downgradeControl = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => makeBrowser([page]).browser,
    dnsLookup: async () => resolvedAddresses,
    iconHopTransport: hopTransport,
  });
  await downgradeControl.approvePackOrigin("https://icons.test");
  await downgradeControl.share(browserId, true);
  const downgradeCandidatesTool = downgradeControl.packTools(owner)
    .find((item) => item.name === "browser_icon_candidates")!;
  await (downgradeCandidatesTool.handler as (value: unknown) => Promise<unknown>)({});

  // Even if http://cdn.icons.test is permitted, https -> http redirect downgrade is rejected.
  await assert.rejects(
    downgradeControl.acquireIconAssets(
      browserId,
      [{ name: "Downgrade", selector: "#downgrade" }],
      { permittedOrigins: ["http://cdn.icons.test"] },
    ),
    /HTTPS to HTTP/u,
  );
  assert.equal(cdnFetched, false);
  await downgradeControl.stop();

  // Redirect hop resolving to a private IP is rejected on the redirect hop.
  hopTarget = "https://cdn.icons.test/rebind.png";
  const dnsAwareControl = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => makeBrowser([page]).browser,
    dnsLookup: async (hostname) =>
      hostname === "cdn.icons.test"
        ? [{ address: "10.0.0.5", family: 4 }]
        : [{ address: "93.184.216.34", family: 4 }],
    iconHopTransport: hopTransport,
  });
  await dnsAwareControl.approvePackOrigin("https://icons.test");
  await dnsAwareControl.share(browserId, true);
  const dnsCandidatesTool = dnsAwareControl.packTools(owner)
    .find((item) => item.name === "browser_icon_candidates")!;
  await (dnsCandidatesTool.handler as (value: unknown) => Promise<unknown>)({});
  await assert.rejects(
    dnsAwareControl.acquireIconAssets(
      browserId,
      [{ name: "Downgrade", selector: "#downgrade" }],
      { permittedOrigins: ["https://cdn.icons.test"] },
    ),
    /private or non-public network address/u,
  );
  assert.equal(cdnFetched, false);
  await dnsAwareControl.stop();

  // observePageSubresources filters private, loopback, credentialed, and non-http origins,
  // and keeps approvedAssetOriginsByScope separate from page navigation allowlist.
  const subresourceEmitter = new EventEmitter();
  const mainFrame = { url: () => "https://icons.test/icons" };
  const observedPage = Object.assign(subresourceEmitter, {
    url: () => "https://icons.test/icons",
    mainFrame: () => mainFrame,
    isClosed: () => false,
    title: async () => "Icons",
    locator: () => ({
      ariaSnapshot: async () => '- heading "Icons"',
      count: async () => 0,
    }),
    goto: async () => {},
  }) as unknown as Page;

  const userData = await fs.mkdtemp(path.join(os.tmpdir(), "pack-subresource-filter-"));
  t.after(() => fs.rm(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));

  const subControl = new BrowserAgentControl({
    userDataDirectory: userData,
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => makeBrowser([observedPage]).browser,
    requestOriginApproval: async () => false,
  });
  await subControl.approvePackOrigin("https://icons.test");
  await subControl.share(browserId, true);
  const snapTool = subControl.packTools(owner).find((item) => item.name === "browser_snapshot")!;
  await (snapTool.handler as (value: unknown) => Promise<unknown>)({});

  for (const url of [
    "http://127.0.0.1:8080/a.png",
    "http://169.254.169.254/latest",
    "http://localhost:3000/b.png",
    "http://[::1]:8080/c.png",
    "https://user:pass@cdn.bad.test/d.png",
    "ftp://cdn.bad.test/e.png",
    "https://cdn.icons.test/ok.png",
  ]) {
    subresourceEmitter.emit("requestfinished", {
      isNavigationRequest: () => false,
      failure: () => null,
      serviceWorker: () => null,
      frame: () => mainFrame,
      resourceType: () => "image",
      url: () => url,
      existingResponse: () => ({
        status: () => 200,
        headers: () => ({ "content-type": "image/png" }),
      }),
    });
  }
  const approvalsFile = path.join(userData, "permissions", "pack-source-approvals.json");
  let entry: { origins: string[]; assetOrigins: string[] } | undefined;
  for (let attempt = 0; attempt < 40; attempt++) {
    const persisted = JSON.parse(await fs.readFile(approvalsFile, "utf8")) as {
      approvals: Record<string, { origins: string[]; assetOrigins: string[] }>;
    };
    entry = persisted.approvals["pack:ws-ssrf-dns"];
    if (entry?.assetOrigins?.length) break;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.deepEqual(entry?.assetOrigins, ["https://cdn.icons.test"]);
  assert.equal(subControl.isOriginApprovedForPack("https://cdn.icons.test", "pack:ws-ssrf-dns"), false);
  await subControl.stop();
});

test("isSameApprovedSite uses maintained PSL (ICANN and PRIVATE sections)", () => {
  assert.equal(isSameApprovedSite("https://example.co.uk", "https://www.example.co.uk"), true);
  assert.equal(isSameApprovedSite("https://example.com.au", "https://www.example.com.au"), true);
  assert.equal(isSameApprovedSite("https://foo.github.io", "https://www.foo.github.io"), true);
  assert.equal(isSameApprovedSite("https://a.github.io", "https://b.github.io"), false);
  assert.equal(isSameApprovedSite("https://github.io", "https://www.github.io"), false);
  assert.equal(isSameApprovedSite("https://a.azurewebsites.net", "https://www.azurewebsites.net"), false);
  assert.equal(isSameApprovedSite("https://azurewebsites.net", "https://www.azurewebsites.net"), false);
  assert.equal(isSameApprovedSite("https://s3.amazonaws.com", "https://www.s3.amazonaws.com"), false);
  assert.equal(isSameApprovedSite("https://my-bucket.s3.amazonaws.com", "https://other-bucket.s3.amazonaws.com"), false);
  assert.equal(isSameApprovedSite("https://api.iconcloud.design", "https://iconcloud.design"), true);
  assert.equal(isSameApprovedSite("https://intranet", "https://www.intranet"), false);
  assert.equal(isSameApprovedSite("http://127.0.0.1", "http://127.0.0.1"), false);
});

test("real Playwright page icon downloads use pinned IP-validated transport on every redirect hop", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  assert.equal(Object.prototype.hasOwnProperty.call(page, "request"), true);
  const pageRequestGet = t.mock.method(page.request, "get", async () => {
    throw new Error("page.request.get must not be used for icon downloads");
  });

  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 1]);
  await page.route("https://icons.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: '<main><img id="icon" alt="Icon" src="https://icons.test/redirect.png"></main>',
  }));
  await page.goto("https://icons.test/page");

  let cdnIp = "10.0.0.5";
  const connectedHops: Array<{ url: string; address: string; agent: unknown }> = [];
  t.mock.method(https, "request", ((
    url: URL | string,
    options: https.RequestOptions,
    onResponse?: (res: http.IncomingMessage) => void,
  ) => {
    const parsed = url instanceof URL ? url : new URL(String(url));
    const req = new EventEmitter() as http.ClientRequest;
    req.destroy = ((error?: Error) => {
      if (error) queueMicrotask(() => req.emit("error", error));
      return req;
    }) as http.ClientRequest["destroy"];
    req.end = (() => {
      assert.equal(options.agent, false);
      assert.equal(typeof options.lookup, "function");
      (options.lookup as unknown as (
        hostname: string,
        opts: { all: true; verbatim: true },
        cb: (err: NodeJS.ErrnoException | null, addresses: Array<{ address: string; family: number }>) => void,
      ) => void)(parsed.hostname, { all: true, verbatim: true }, (err, addresses) => {
        if (err) {
          req.emit("error", err);
          return;
        }
        connectedHops.push({
          url: parsed.href,
          address: addresses[0]!.address,
          agent: options.agent,
        });
        const stream = new PassThrough();
        const res = stream as unknown as http.IncomingMessage;
        res.complete = true;
        if (parsed.href === "https://icons.test/redirect.png") {
          res.statusCode = 302;
          res.headers = { location: "https://cdn.icons.test/icon.png" };
          onResponse?.(res);
          stream.end();
        } else {
          res.statusCode = 200;
          res.headers = { "content-type": "image/png" };
          onResponse?.(res);
          stream.end(png);
        }
      });
      return req;
    }) as http.ClientRequest["end"];
    return req;
  }) as typeof https.request);

  const owner = {
    kind: "pack" as const,
    id: "ws-real-page-pinned",
    generation: 1,
    packScopeKey: "pack:ws-real-page-pinned",
  };
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => makeBrowser([page]).browser,
    dnsLookup: async (hostname) =>
      hostname === "cdn.icons.test"
        ? [{ address: cdnIp, family: 4 }]
        : [{ address: "93.184.216.34", family: 4 }],
  });
  await control.approvePackOrigin("https://icons.test");
  await control.share(browserId, true);

  const candidatesTool = control.packTools(owner)
    .find((item) => item.name === "browser_icon_candidates")!;
  await (candidatesTool.handler as (value: unknown) => Promise<unknown>)({});

  await assert.rejects(
    control.acquireIconAssets(
      browserId,
      [{ name: "Redirected", selector: "#icon" }],
      { permittedOrigins: ["https://cdn.icons.test"] },
    ),
    /private or non-public network address/u,
  );
  assert.equal(pageRequestGet.mock.callCount(), 0);
  assert.deepEqual(connectedHops, [
    { url: "https://icons.test/redirect.png", address: "93.184.216.34", agent: false },
  ]);

  cdnIp = "93.184.216.35";
  connectedHops.length = 0;
  const acquired = await control.acquireIconAssets(
    browserId,
    [{ name: "Redirected", selector: "#icon" }],
    { permittedOrigins: ["https://cdn.icons.test"] },
  );
  assert.equal(pageRequestGet.mock.callCount(), 0);
  assert.deepEqual(connectedHops, [
    { url: "https://icons.test/redirect.png", address: "93.184.216.34", agent: false },
    { url: "https://cdn.icons.test/icon.png", address: "93.184.216.35", agent: false },
  ]);
  assert.equal(acquired.length, 1);
  assert.equal(acquired[0]?.mime, "image/png");
  assert.equal(acquired[0]?.sourceUrl, "https://cdn.icons.test/icon.png");
  await control.stop();
});


function linkedFileListingHtml(rows: string[]): string {
  return `
    <header><a href="/">Home</a><svg width="16" height="16"><path d="M0 0h16v16z"/></svg></header>
    <main>
      <nav><a href="/tree">Up</a></nav>
      <table id="listing">
        ${rows.map((href) => `
          <tr><td><svg width="16" height="16"><path d="M1 1h14v14z"/></svg>
          <a href="${href}">${href.split("/").at(-1)}</a></td></tr>`).join("")}
      </table>
    </main>
  `;
}

const linkedFileFolders: Record<string, string[]> = {
  "/tree/icons": ["/tree", "/tree/icons/compute", "/tree/icons/storage", "/view/icons/README.md"],
  "/tree/icons/compute": ["/tree/icons", "/tree/icons/compute/labeled", "/tree/icons/compute/plain"],
  "/tree/icons/compute/labeled": [
    "/view/icons/compute/labeled/virtual-machine.svg",
    "/view/icons/compute/labeled/virtual-machine.png",
  ],
  "/tree/icons/compute/plain": [
    "/view/icons/compute/plain/virtual-machine.svg",
    "/view/icons/compute/plain/virtual-machine.png",
  ],
  "/tree/icons/storage": ["/tree/icons", "/view/icons/storage/disk_volume.svg"],
};

test("linked-file discovery follows folders, keeps one variant, and names icons from paths", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  const requestedFolders: string[] = [];
  await page.route("https://files.test/**", (route) => {
    const pathname = new URL(route.request().url()).pathname;
    const rows = linkedFileFolders[pathname];
    if (!rows) return route.fulfill({ status: 404, body: "" });
    requestedFolders.push(pathname);
    return route.fulfill({ contentType: "text/html", body: linkedFileListingHtml(rows) });
  });
  await page.goto("https://files.test/tree/icons");
  const { control } = makeControl({ onConnect: async () => makeBrowser([page]).browser });
  await control.share(browserId, true);

  const unfiltered = await control.discoverIconInventory(browserId, {
    source: "linkedFiles",
    containerSelector: "#listing",
    followFolders: true,
  });
  assert.equal(unfiltered.totalCount, 3);
  assert.equal(unfiltered.linkedFiles?.foldersVisited, 5);
  assert.equal(unfiltered.linkedFiles?.filesFound, 5);
  assert.deepEqual(unfiltered.linkedFiles?.repeatedNames.examples, [
    { name: "virtual-machine", folders: ["compute/labeled", "compute/plain"] },
  ]);
  assert.equal(unfiltered.items.some((item) => /page icon/iu.test(item.name)), false);

  const chosen = await control.discoverIconInventory(browserId, {
    source: "linkedFiles",
    containerSelector: "#listing",
    followFolders: true,
    fileTypes: ["svg", "png"],
    preferVariants: ["plain", "labeled"],
  });
  assert.deepEqual(chosen.items.map((item) => item.name), ["Disk volume", "Virtual machine"]);
  assert.deepEqual(chosen.items.map((item) => item.categoryPath), [["Storage"], ["Compute"]]);
  assert.deepEqual(chosen.items.map((item) => item.selector), [
    "https://files.test/view/icons/storage/disk_volume.svg",
    "https://files.test/view/icons/compute/plain/virtual-machine.svg",
  ]);
  assert.equal(chosen.linkedFiles?.repeatedNames.count, 0);
  assert.equal(new URL(page.url()).pathname, "/tree/icons");

  requestedFolders.length = 0;
  const excluded = await control.discoverIconInventory(browserId, {
    source: "linkedFiles",
    containerSelector: "#listing",
    followFolders: true,
    fileTypes: ["svg"],
    exclude: ["labeled"],
  });
  assert.deepEqual(excluded.items.map((item) => item.name), ["Disk volume", "Virtual machine"]);
  assert.equal(requestedFolders.includes("/tree/icons/compute/labeled"), false);
  await control.stop();
});

function linkedFileByteFixture(viewerBody: (name: string) => string) {
  const svg = (name: string) =>
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><title>${name}</title><path d="M0 0h16v16z"/></svg>`;
  const hops: string[] = [];
  const iconHopTransport = async ({ url }: { url: URL }) => {
    hops.push(url.href);
    if (url.pathname.startsWith("/view/")) {
      return { status: 200, headers: { "content-type": "text/html" }, body: new TextEncoder().encode("<html></html>") };
    }
    if (url.origin === "https://files.test" && url.pathname.startsWith("/raw/")) {
      return { status: 302, headers: { location: `https://bytes.test/store${url.pathname.slice(4)}` } };
    }
    if (url.origin === "https://bytes.test" && url.pathname !== "/store/set/c.svg") {
      const name = url.pathname.split("/").at(-1)!;
      return { status: 200, headers: { "content-type": "image/svg+xml" }, body: new TextEncoder().encode(svg(name)) };
    }
    return { status: 404, headers: {} };
  };
  const route = async (page: Page) => {
    await page.route("https://files.test/**", (fulfilled) => {
      const pathname = new URL(fulfilled.request().url()).pathname;
      if (pathname === "/tree/set") {
        return fulfilled.fulfill({
          contentType: "text/html",
          body: linkedFileListingHtml(["/view/set/a.svg", "/view/set/b.svg", "/view/set/c.svg"]),
        });
      }
      if (pathname.startsWith("/view/set/")) {
        return fulfilled.fulfill({ contentType: "text/html", body: viewerBody(pathname.split("/").at(-1)!) });
      }
      if (pathname.startsWith("/raw/")) {
        return fulfilled.fulfill({
          status: 302,
          headers: { location: `https://bytes.test/store${pathname.slice(4)}` },
        });
      }
      return fulfilled.fulfill({ status: 404, body: "" });
    });
    await page.route("https://bytes.test/**", (fulfilled) => fulfilled.fulfill({
      contentType: "image/svg+xml",
      body: svg("page"),
    }));
  };
  return { hops, iconHopTransport, route };
}

test("linked-file download resolves one file page, learns the byte pattern, and falls back per file", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  // File c is stored in another folder, so the learned pattern misses it.
  const fixture = linkedFileByteFixture((name) =>
    `<main><img src="/raw/${name === "c.svg" ? "other" : "set"}/${name}"><img alt="" src="https://bytes.test/store/preview.svg"></main>`);
  await fixture.route(page);
  const openedViewers: string[] = [];
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame() && frame.url().includes("/view/")) openedViewers.push(frame.url());
  });
  await page.goto("https://files.test/tree/set");
  const owner = { kind: "pack" as const, id: "ws-linked-files", generation: 1, packScopeKey: "pack:ws-linked-files" };
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => makeBrowser([page]).browser,
    iconHopTransport: fixture.iconHopTransport,
  });
  await control.share(browserId, true);
  await control.approvePackOrigin("https://files.test");
  const discovered = await control.discoverIconInventory(browserId, {
    source: "linkedFiles",
    containerSelector: "#listing",
  });
  assert.equal(discovered.totalCount, 3);
  const progress: number[] = [];
  const assets = await control.acquireIconInventory(browserId, {
    pageUrl: discovered.pageUrl,
    inventoryHash: discovered.inventoryHash,
    expectedCount: discovered.totalCount,
  }, { onProgress: (acquired) => progress.push(acquired) });

  assert.deepEqual(assets.map((asset) => asset.name), ["A", "B", "C"]);
  assert.deepEqual(assets.map((asset) => asset.sourceUrl), [
    "https://bytes.test/store/set/a.svg",
    "https://bytes.test/store/set/b.svg",
    "https://bytes.test/store/other/c.svg",
  ]);
  assert.equal(assets.every((asset) => asset.mime === "image/svg+xml"), true);
  // Only a (to learn the pattern) and c (the fallback) open their file pages.
  assert.deepEqual(openedViewers, [
    "https://files.test/view/set/a.svg",
    "https://files.test/view/set/c.svg",
  ]);
  // b goes straight to the learned byte address with no page or redirect hop.
  assert.deepEqual(fixture.hops.filter((hop) => hop.includes("/b.svg")), [
    "https://bytes.test/store/set/b.svg",
  ]);
  assert.equal(progress.at(-1), 3);
  assert.equal(new URL(page.url()).pathname, "/tree/set");
  await control.stop();
});

// Playwright routes do not intercept redirect targets, so the target fails to
// resolve. Report it as the byte host's 200 image answer, keeping Chromium's
// real frame, resource type, and redirect chain.
function answerRedirectTargets(page: Page, hosts: string[]) {
  page.on("requestfailed", (request) => {
    if (!hosts.includes(new URL(request.url()).hostname) || !request.redirectedFrom()) return;
    (page as unknown as EventEmitter).emit("requestfinished", {
      url: () => request.url(),
      isNavigationRequest: () => request.isNavigationRequest(),
      resourceType: () => request.resourceType(),
      frame: () => request.frame(),
      serviceWorker: () => null,
      failure: () => null,
      redirectedFrom: () => request.redirectedFrom(),
      existingResponse: () => ({ status: () => 200, headers: () => ({ "content-type": "image/svg+xml" }) }),
    });
  });
}
async function readPersistedAssetOrigins(userData: string, scopeKey: string, expected: string) {
  const approvalsFile = path.join(userData, "permissions", "pack-source-approvals.json");
  let assetOrigins: string[] = [];
  for (let attempt = 0; attempt < 40; attempt++) {
    try {
      const persisted = JSON.parse(await fs.readFile(approvalsFile, "utf8")) as {
        approvals: Record<string, { assetOrigins?: string[] }>;
      };
      assetOrigins = persisted.approvals[scopeKey]?.assetOrigins ?? [];
      if (assetOrigins.includes(expected)) break;
    } catch {
      // The approvals file is written asynchronously.
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return assetOrigins;
}

test("observePageSubresources records the final host of a main-frame image redirect, but not from a cross-origin frame", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.href === "https://icons.test/start") {
      return route.fulfill({ contentType: "text/html", body: "<main>Start</main>" });
    }
    if (url.href === "https://icons.test/gallery") {
      return route.fulfill({
        contentType: "text/html",
        body: `<main>
          <img alt="A" src="https://icons.test/raw/a.svg">
          <iframe src="https://frame.test/embed.html"></iframe>
        </main>`,
      });
    }
    if (url.href === "https://frame.test/embed.html") {
      return route.fulfill({ contentType: "text/html", body: '<img alt="B" src="https://icons.test/raw/b.svg">' });
    }
    if (url.href === "https://icons.test/raw/a.svg") {
      return route.fulfill({ status: 302, headers: { location: "https://redirect-bytes.test/a.svg" } });
    }
    if (url.href === "https://icons.test/raw/b.svg") {
      return route.fulfill({ status: 302, headers: { location: "https://frame-bytes.test/b.svg" } });
    }
    return route.abort();
  });
  answerRedirectTargets(page, ["redirect-bytes.test", "frame-bytes.test"]);
  const userData = await fs.mkdtemp(path.join(os.tmpdir(), "pack-subresource-redirect-"));
  t.after(() => fs.rm(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  const owner = { kind: "pack" as const, id: "ws-redirect", generation: 1, packScopeKey: "pack:ws-redirect" };
  const control = new BrowserAgentControl({
    userDataDirectory: userData,
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => makeBrowser([page]).browser,
    requestOriginApproval: async () => false,
    dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
  });
  await page.goto("https://icons.test/start");
  await control.approvePackOrigin("https://icons.test");
  await control.share(browserId, true);
  const navTool = control.packTools(owner).find((item) => item.name === "browser_navigate")!;
  await (navTool.handler as (value: unknown) => Promise<unknown>)({ url: "https://icons.test/gallery" });
  await page.waitForLoadState("networkidle");
  // Wait until the frame's image has loaded too, so its exclusion is real.
  await page.frames().find((frame) => frame.url() === "https://frame.test/embed.html")!
    .waitForFunction(() => Array.from(document.images).every((image) => image.complete));

  const assetOrigins = await readPersistedAssetOrigins(userData, "pack:ws-redirect", "https://redirect-bytes.test");
  assert.deepEqual(assetOrigins, ["https://redirect-bytes.test"]);
  await control.stop();
});

function framedFileRoutes(page: Page, frameBody: (name: string) => string) {
  return page.route("https://viewer.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: frameBody(new URL(route.request().url()).pathname.split("/").at(-1)!),
  }));
}

test("linked-file download loads the approved page's own file link when the file shows only in a cross-origin frame", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  // The frame loads the file from its own host; the main document only links to it.
  const fixture = linkedFileByteFixture((name) =>
    `<main><iframe src="https://viewer.test/frame/${name}"></iframe>` +
    `<a href="/history/set/${name}">History</a>` +
    `<a href="/raw/${name === "c.svg" ? "other" : "set"}/${name}">Raw</a></main>`);
  await fixture.route(page);
  await framedFileRoutes(page, (name) => `<img src="https://viewer-bytes.test/${name}">`);
  await page.route("https://viewer-bytes.test/**", (route) => route.fulfill({
    contentType: "image/svg+xml",
    body: '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h16v16z"/></svg>',
  }));
  answerRedirectTargets(page, ["bytes.test"]);
  await page.goto("https://files.test/tree/set");
  const { path: userData } = await makeTestDirectory(undefined, '.pack-linked-frame-');
  t.after(() => fs.rm(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  const owner = { kind: "pack" as const, id: "ws-linked-frame", generation: 1, packScopeKey: "pack:ws-linked-frame" };
  const control = new BrowserAgentControl({
    userDataDirectory: userData,
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => makeBrowser([page]).browser,
    iconHopTransport: fixture.iconHopTransport,
  });
  await control.share(browserId, true);
  await control.approvePackOrigin("https://files.test");
  const discovered = await control.discoverIconInventory(browserId, {
    source: "linkedFiles",
    containerSelector: "#listing",
  });
  const assets = await control.acquireIconInventory(browserId, {
    pageUrl: discovered.pageUrl,
    inventoryHash: discovered.inventoryHash,
    expectedCount: discovered.totalCount,
  });
  assert.deepEqual(assets.map((asset) => asset.sourceUrl), [
    "https://bytes.test/store/set/a.svg",
    "https://bytes.test/store/set/b.svg",
    "https://bytes.test/store/other/c.svg",
  ]);
  const assetOrigins = await readPersistedAssetOrigins(userData, "pack:ws-linked-frame", "https://bytes.test");
  assert.equal(assetOrigins.includes("https://bytes.test"), true);
  assert.equal(assetOrigins.includes("https://viewer.test"), false);
  assert.equal(assetOrigins.includes("https://viewer-bytes.test"), false);
  await control.stop();
});

test("linked-file download rejects a byte host that only a cross-origin frame loaded", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  // The frame requests the approved-site address, which redirects to the byte host.
  const fixture = linkedFileByteFixture((name) => `<main><iframe src="https://viewer.test/frame/${name}"></iframe></main>`);
  await fixture.route(page);
  await framedFileRoutes(page, (name) => `<img src="https://files.test/raw/set/${name}">`);
  answerRedirectTargets(page, ["bytes.test"]);
  await page.goto("https://files.test/tree/set");
  const owner = { kind: "pack" as const, id: "ws-linked-unloaded", generation: 1, packScopeKey: "pack:ws-linked-unloaded" };
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => makeBrowser([page]).browser,
    iconHopTransport: fixture.iconHopTransport,
  });
  await control.share(browserId, true);
  await control.approvePackOrigin("https://files.test");
  const discovered = await control.discoverIconInventory(browserId, {
    source: "linkedFiles",
    containerSelector: "#listing",
  });
  await assert.rejects(
    control.acquireIconInventory(browserId, {
      pageUrl: discovered.pageUrl,
      inventoryHash: discovered.inventoryHash,
      expectedCount: discovered.totalCount,
    }, { permittedOrigins: [] }),
    /linked file "A" could not be downloaded\. No byte address on the file page of "A" passed the safety checks/u,
  );
  // A derived address on the byte host still fails: the host was never recorded.
  assert.equal(fixture.hops.some((hop) => hop.startsWith("https://bytes.test/")), false);
  await control.stop();
});

test("discovery keeps differently named icons that share a source ID and SVG bytes", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  const shared = '<svg id="shape" width="24" height="24"><path d="M0 0h20v20z"/></svg>';
  await page.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: `
      <main id="grid">
        <button aria-label="Virtual machine">${shared}</button>
        <button aria-label="Scale set">${shared}</button>
        <button aria-label="Virtual machine">${shared}</button>
      </main>
    `,
  }));
  await page.goto("https://example.test/icons");
  const { control } = makeControl({ onConnect: async () => makeBrowser([page]).browser });
  await control.share(browserId, true);
  const inventory = await control.discoverIconInventory(browserId, { containerSelector: "#grid" });
  assert.deepEqual(inventory.items.map((item) => item.name), ["Virtual machine", "Scale set"]);
  assert.equal(inventory.duplicateCount, 1);
  const assets = await control.acquireIconInventory(browserId, {
    pageUrl: inventory.pageUrl,
    inventoryHash: inventory.inventoryHash,
    expectedCount: inventory.totalCount,
  });
  assert.deepEqual(assets.map((asset) => asset.name), ["Virtual machine", "Scale set"]);
  await control.stop();
});

test("observePageSubresources requires completed asset responses from same-origin frames, enforces denials, and blocks plaintext HTTP under HTTPS", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 1]);

  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (url === "https://icons.test/gallery") {
      return route.fulfill({
        contentType: "text/html",
        body: `
          <main id="grid">
            <img id="ok-img" data-icon-id="ok-1" alt="OK" src="https://cdn-ok.test/icon.png">
            <img id="http-img" data-icon-id="http-1" alt="PlainHTTP" src="http://http-cdn.test/icon.png">
            <img id="fail-img" alt="Fail" src="https://cdn-fail.test/missing.png">
            <script src="https://script-only.test/app.js"></script>
            <iframe src="https://thirdparty.test/embed.html"></iframe>
            <iframe src="https://icons.test/same-origin-frame.html"></iframe>
            <object data="https://object-svg.test/icon.svg" type="image/svg+xml"></object>
            <object data="https://object-html.test/doc.html" type="text/html"></object>
          </main>
          <script>fetch("https://fetch-only.test/data.json").catch(() => {});</script>
        `,
      });
    }
    if (url === "https://denied-cdn.test/blocked") {
      return route.fulfill({ contentType: "text/html", body: "<main><p>Denied</p></main>" });
    }
    if (url === "https://icons.test/same-origin-frame.html") {
      return route.fulfill({
        contentType: "text/html",
        body: '<img src="https://same-frame-cdn.test/from-same-frame.png">',
      });
    }
    if (url === "https://thirdparty.test/embed.html") {
      return route.fulfill({
        contentType: "text/html",
        body: '<img src="https://thirdparty-cdn.test/from-thirdparty-frame.png"><object data="https://thirdparty-object.test/icon.svg" type="image/svg+xml"></object>',
      });
    }
    if (url === "https://cdn-ok.test/icon.png" ||
        url === "https://same-frame-cdn.test/from-same-frame.png" ||
        url === "https://thirdparty-cdn.test/from-thirdparty-frame.png" ||
        url === "http://http-cdn.test/icon.png") {
      return route.fulfill({ contentType: "image/png", body: png });
    }
    if (url === "https://cdn-fail.test/missing.png") {
      return route.fulfill({ status: 404, contentType: "text/plain", body: "Not found" });
    }
    if (url === "https://script-only.test/app.js") {
      return route.fulfill({ contentType: "application/javascript", body: "window.__loaded = true;" });
    }
    if (url === "https://fetch-only.test/data.json") {
      return route.fulfill({ contentType: "application/json", body: "{}" });
    }
    if (url === "https://object-svg.test/icon.svg" || url === "https://thirdparty-object.test/icon.svg") {
      return route.fulfill({
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16"/></svg>',
      });
    }
    if (url === "https://object-html.test/doc.html") {
      return route.fulfill({ contentType: "text/html", body: "<p>doc</p>" });
    }
    return route.abort();
  });

  const userData = await fs.mkdtemp(path.join(os.tmpdir(), "pack-subresource-hardening-"));
  t.after(() => fs.rm(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));

  const owner = {
    kind: "pack" as const,
    id: "ws-subresource-hardening",
    generation: 1,
    packScopeKey: "pack:ws-subresource-hardening",
  };
  const control = new BrowserAgentControl({
    userDataDirectory: userData,
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => makeBrowser([page]).browser,
    requestOriginApproval: async () => false,
    dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
    iconHopTransport: async ({ url }) => {
      if (url.href === "http://http-cdn.test/icon.png" || url.href === "http://http-site.test/icon.png") {
        return { status: 200, headers: { "content-type": "image/png" }, body: new Uint8Array(png) };
      }
      return { status: 404, headers: {} };
    },
  });

  // Share approved https://icons.test, attach subresource observer via snapshot,
  // then deny https://denied-cdn.test via navigation prompt, then load gallery subresources.
  await page.goto("https://icons.test/gallery");
  await control.approvePackOrigin("https://icons.test");
  await control.share(browserId, true);
  const snapTool = control.packTools(owner).find((item) => item.name === "browser_snapshot")!;
  await (snapTool.handler as (value: unknown) => Promise<unknown>)({});

  const navTool = control.packTools(owner).find((item) => item.name === "browser_navigate")!;
  const deniedNavOutcome = await (navTool.handler as (value: unknown) => Promise<unknown>)({
    url: "https://denied-cdn.test/blocked",
  }) as {
    resultType?: string;
    textResultForLlm?: string;
  };
  assert.equal(deniedNavOutcome.resultType, "failure");
  assert.match(deniedNavOutcome.textResultForLlm ?? "", /did not approve/i);

  await (navTool.handler as (value: unknown) => Promise<unknown>)({
    url: "https://icons.test/gallery",
  });
  await page.waitForLoadState("networkidle");

  // Also simulate a denied-cdn subresource and a plaintext http:// subresource arriving on the approved page.
  for (const url of ["https://denied-cdn.test/icon.png", "http://http-cdn.test/icon.png"]) {
    (page as unknown as EventEmitter).emit("requestfinished", {
      isNavigationRequest: () => false,
      failure: () => null,
      serviceWorker: () => null,
      frame: () => page.mainFrame(),
      resourceType: () => "image",
      url: () => url,
      existingResponse: () => ({
        status: () => 200,
        headers: () => ({ "content-type": "image/png" }),
      }),
    });
  }

  const approvalsFile = path.join(userData, "permissions", "pack-source-approvals.json");
  let entry: { origins: string[]; assetOrigins: string[]; deniedOrigins?: string[] } | undefined;
  for (let attempt = 0; attempt < 40; attempt++) {
    const persisted = JSON.parse(await fs.readFile(approvalsFile, "utf8")) as {
      approvals: Record<string, { origins: string[]; assetOrigins: string[]; deniedOrigins?: string[] }>;
    };
    entry = persisted.approvals["pack:ws-subresource-hardening"];
    if (entry?.assetOrigins?.includes("https://object-svg.test")) break;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }

  assert.deepEqual(
    [...(entry?.assetOrigins ?? [])].sort(),
    ["https://cdn-ok.test", "https://object-svg.test", "https://same-frame-cdn.test"],
  );
  assert.equal(entry?.assetOrigins?.includes("https://thirdparty-cdn.test"), false);
  assert.equal(entry?.assetOrigins?.includes("https://thirdparty-object.test"), false);
  assert.equal(entry?.assetOrigins?.includes("https://cdn-fail.test"), false);
  assert.equal(entry?.assetOrigins?.includes("https://script-only.test"), false);
  assert.equal(entry?.assetOrigins?.includes("https://fetch-only.test"), false);
  assert.equal(entry?.assetOrigins?.includes("https://object-html.test"), false);
  assert.equal(entry?.assetOrigins?.includes("http://http-cdn.test"), false);
  assert.equal(entry?.assetOrigins?.includes("https://denied-cdn.test"), false);

  // fetchPermittedIconBytes rejects initial http:// fetch when approved page is https://,
  // even if the http:// origin is explicitly passed in permittedOrigins.
  await page.route("https://files-http-check.test/**", (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === "/tree") {
      return route.fulfill({
        contentType: "text/html",
        body: linkedFileListingHtml(["/view/a.svg"]),
      });
    }
    if (pathname === "/view/a.svg") {
      return route.fulfill({
        contentType: "text/html",
        body: '<main><a href="http://http-cdn.test/a.svg">Download</a></main>',
      });
    }
    return route.fulfill({ status: 404, body: "" });
  });
  await page.goto("https://files-http-check.test/tree");
  await control.approvePackOrigin("https://files-http-check.test");
  const discoveredHttpCheck = await control.discoverIconInventory(browserId, {
    source: "linkedFiles",
    containerSelector: "#listing",
  });
  await assert.rejects(
    control.acquireIconInventory(
      browserId,
      {
        pageUrl: discoveredHttpCheck.pageUrl,
        inventoryHash: discoveredHttpCheck.inventoryHash,
        expectedCount: discoveredHttpCheck.totalCount,
      },
      { permittedOrigins: ["http://http-cdn.test"] },
    ),
    /HTTP, which is not allowed for an HTTPS site/u,
  );
  await control.stop();

  // When the approved site itself uses http://, initial http:// fetch is allowed.
  const httpPage = await realBrowser.newPage();
  await httpPage.route("http://http-site.test/**", (route) => {
    const url = route.request().url();
    if (url === "http://http-site.test/page") {
      return route.fulfill({
        contentType: "text/html",
        body: '<main><img id="http-ok" alt="HttpOk" src="http://http-site.test/icon.png"></main>',
      });
    }
    return route.abort();
  });
  await httpPage.goto("http://http-site.test/page");
  const httpOwner = {
    kind: "pack" as const,
    id: "ws-http-site",
    generation: 1,
    packScopeKey: "pack:ws-http-site",
  };
  const httpControl = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => httpOwner,
    onStateChanged: () => {},
    connect: async () => makeBrowser([httpPage]).browser,
    dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
    iconHopTransport: async ({ url }) => {
      if (url.href === "http://http-site.test/icon.png") {
        return { status: 200, headers: { "content-type": "image/png" }, body: new Uint8Array(png) };
      }
      return { status: 404, headers: {} };
    },
  });
  await httpControl.approvePackOrigin("http://http-site.test");
  await httpControl.share(browserId, true);
  const httpCandidates = httpControl.packTools(httpOwner).find((item) => item.name === "browser_icon_candidates")!;
  await (httpCandidates.handler as (value: unknown) => Promise<unknown>)({});
  const httpAssets = await httpControl.acquireIconAssets(
    browserId,
    [{ name: "HttpOk", selector: "#http-ok" }],
  );
  assert.equal(httpAssets.length, 1);
  assert.equal(httpAssets[0]?.sourceUrl, "http://http-site.test/icon.png");
  await httpControl.stop();
});
test("browser_discover_icon_inventory says when it replaced an inventory from another page", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  await page.route("https://example.test/**", (route) => {
    const category = new URL(route.request().url()).pathname.split("/").at(-1);
    const icons = category === "storage" ? ["Disk", "Blob"] : ["VM", "Scale Set", "Batch"];
    return route.fulfill({
      contentType: "text/html",
      body: `<html><body><main><div id="grid">${icons.map((name, index) =>
        `<button data-icon-id="${category}-${index}" aria-label="${name}"><svg width="24" height="24"><rect width="${20 + index}" height="24"/></svg></button>`
      ).join("")}</div></main></body></html>`,
    });
  });
  await page.goto("https://example.test/browse/compute");
  const browser = makeBrowser([page]);
  const { control } = makeControl({ onConnect: async () => browser.browser });
  await control.share(browserId, true);
  const discoverTool = getTool(control, "browser_discover_icon_inventory");

  const compute = JSON.parse(await discoverTool({ containerSelector: "#grid" }) as string);
  assert.equal(compute.totalCount, 3);
  assert.equal(compute.replacedInventory, undefined);
  const again = JSON.parse(await discoverTool({ containerSelector: "#grid" }) as string);
  assert.equal(again.replacedInventory, undefined, "a refined discovery of the same page is not a replacement");

  await page.goto("https://example.test/browse/storage");
  const storage = JSON.parse(await discoverTool({ containerSelector: "#grid" }) as string);
  assert.equal(storage.totalCount, 2);
  assert.deepEqual(storage.replacedInventory, { pageUrl: "https://example.test/browse/compute", totalCount: 3 });
  assert.match(storage.note, /replaced the cached inventory from https:\/\/example\.test\/browse\/compute \(3 icons\)/u);
  assert.match(storage.note, /categorySelector/u);
  await control.stop();
});

test("discoverIconInventory opens every listed category when it starts on a later category and skips search chrome", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  const iconsByCategory: Record<string, string[]> = {
    compute: ["Virtual Machines", "Batch"],
    storage: ["Blob Storage"],
  };
  await page.route("https://example.test/**", (route) => {
    const category = new URL(route.request().url()).pathname.split("/").at(-1)!;
    const tiles = (iconsByCategory[category] ?? []).map((name, index) =>
      `<li><button data-icon-id="${category}-${index}" aria-label="${name}">` +
      `<svg width="24" height="24"><rect width="${10 + index}" height="${category.length}"/></svg></button></li>`).join("");
    return route.fulfill({
      contentType: "text/html",
      body: `
        <nav>
          <a href="/browse/azure-icons/compute">Compute</a>
          <a href="/browse/azure-icons/storage">Storage</a>
        </nav>
        <main id="main">
          <h1>${category}</h1>
          <search><input aria-label="Search"><button aria-label="Search">
            <svg width="16" height="16"><circle cx="8" cy="8" r="6"/></svg></button></search>
          <ul>${tiles}</ul>
        </main>
      `,
    });
  });
  await page.goto("https://example.test/browse/azure-icons/storage");
  const browser = makeBrowser([page]);
  const { control } = makeControl({ onConnect: async () => browser.browser });
  await control.share(browserId, true);
  const inventory = await control.discoverIconInventory(browserId, {
    containerSelector: "#main",
    categorySelector: 'nav a[href="/browse/azure-icons/compute"], nav a[href="/browse/azure-icons/storage"]',
    expectedTotal: 3,
  });
  assert.deepEqual(inventory.items.map((item) => [item.name, item.categoryPath]), [
    ["Virtual Machines", ["Compute"]],
    ["Batch", ["Compute"]],
    ["Blob Storage", ["Storage"]],
  ], JSON.stringify(inventory.items.map((item) => item.name)));
  assert.equal(inventory.totalCount, 3);
  assert.equal(inventory.countGap, 0);
  await control.stop();
});

test("a failed category discovery returns the shared page to its start, and a container that matches nothing fails before any click", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  await page.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: `
      <nav>
        <a href="/browse/azure-icons/compute">Compute</a>
        <a href="/browse/azure-icons/storage">Storage</a>
      </nav>
      <main id="main"><div role="list"><div role="listitem"><span>No icons here</span></div></div></main>
    `,
  }));
  await page.goto("https://example.test/browse/azure-icons/compute");
  const browser = makeBrowser([page]);
  const { control } = makeControl({ onConnect: async () => browser.browser });
  await control.share(browserId, true);
  const categorySelector = 'nav a[href="/browse/azure-icons/compute"], nav a[href="/browse/azure-icons/storage"]';

  await assert.rejects(control.discoverIconInventory(browserId, { containerSelector: "main ul", categorySelector }),
    /matched no element on this page, so no category was opened\. .*browser_icon_candidates/u);
  assert.equal(new URL(page.url()).pathname, "/browse/azure-icons/compute");

  await assert.rejects(control.discoverIconInventory(browserId, { containerSelector: "#main", categorySelector }),
    /did not expose any icon elements/u);
  assert.equal(new URL(page.url()).pathname, "/browse/azure-icons/compute",
    "the walk opened Storage, then returned to the start page");
  await control.stop();
});

type PageEvaluate = (...args: unknown[]) => Promise<unknown>;

// Discovers Compute and Storage from the Storage page, so acquisition must click Compute first.
async function discoveredCategoryInventory(
  t: import("node:test").TestContext,
  recovery: false | "reconnect" | "deny" | "abort" | "owner-swap" = false,
  computeIconCount = 2,
) {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage();
  const iconsByCategory: Record<string, string[]> = {
    compute: computeIconCount === 2
      ? ["Virtual Machines", "Batch"]
      : Array.from({ length: computeIconCount }, (_, index) => `Compute ${index + 1}`),
    storage: ["Blob Storage"],
  };
  const routeSite = async (target: Page) => {
    await target.route("https://example.test/**", (route) => {
      const category = new URL(route.request().url()).pathname.split("/").at(-1)!;
      const tiles = (iconsByCategory[category] ?? []).map((name, index) =>
        `<li><button data-icon-id="${category}-${index}" aria-label="${name}">` +
        `<svg width="24" height="24"><rect width="${10 + index}" height="${category.length}"/></svg></button></li>`).join("");
      return route.fulfill({
        contentType: "text/html",
        body: `
          <nav>
            <a href="/browse/azure-icons/compute">Compute</a>
            <a href="/browse/azure-icons/storage">Storage</a>
          </nav>
          <main id="main"><h1>${category}</h1><ul>${tiles}</ul></main>
        `,
      });
    });
    await target.route("https://elsewhere.test/**", (route) =>
      route.fulfill({ contentType: "text/html", body: "<main>Elsewhere</main>" }));
  };
  await routeSite(page);
  await page.goto("https://example.test/browse/azure-icons/storage");
  const originalEvaluate = page.evaluate.bind(page) as unknown as PageEvaluate;
  const pages = [page];
  const originalIsClosed = page.isClosed.bind(page);
  const originalUrl = page.url.bind(page);
  let stalePlaywrightPage = false;
  let reconnectUrl: string | null = null;
  const connectionEvents: string[] = [];
  const connectionEventDetails: Array<Record<string, unknown>> = [];
  let owner = { kind: "pack" as const, id: "workspace-recovery", generation: 1 };
  let connectCount = 0;
  let openTargetCount = 0;
  let closeTargetCount = 0;
  let reconnectNavigationCount = 0;
  const reconnectStarted = deferred<void>();
  const reconnectRelease = deferred<void>();
  let reconnectBrowser: ReturnType<typeof makeBrowser> | null = null;
  let sentinelAtReconnect: unknown;
  let activeBrowserId: string | null = browserId;
  let evaluateInterceptor:
    ((args: unknown[], evaluate: PageEvaluate) => Promise<unknown>) | null = null;
  const control = new BrowserAgentControl({
    getTarget: (selectedBrowserId?: string) =>
      selectedBrowserId === browserId || (!selectedBrowserId && activeBrowserId)
        ? { browserId, port: 43210 }
        : null,
    ...(recovery ? { getOwnerToken: () => owner } : {}),
    onStateChanged: () => undefined,
    connect: async () => {
      connectCount += 1;
      if (connectCount > 1) {
        reconnectStarted.resolve();
        if (recovery === "abort" || recovery === "owner-swap") {
          await reconnectRelease.promise;
        }
        stalePlaywrightPage = false;
        reconnectUrl = recovery === "deny" ? "https://redirected.test/login" : null;
        if (recovery === "reconnect") {
          sentinelAtReconnect = await originalEvaluate(() =>
            (globalThis as Record<string, unknown>).__samePageSentinel);
        }
      }
      if (recovery === "reconnect" || recovery === "abort" || recovery === "owner-swap" ||
          recovery === "deny") {
        page.isClosed = () => stalePlaywrightPage || originalIsClosed();
        page.url = () => reconnectUrl ?? originalUrl();
        const goto = page.goto.bind(page);
        page.goto = (async (...args) => {
          if (connectCount > 1) reconnectNavigationCount += 1;
          return goto(...args);
        }) as typeof page.goto;
      }
      const cdp = Object.assign(new EventEmitter(), {
        send: async (method: string) => {
          if (method === "Target.setDiscoverTargets") {
            cdp.emit("Target.targetCreated", {
              targetInfo: {
                targetId: "same-native-target",
                type: "page",
                url: pages[0]?.url() ?? "",
              },
            });
          }
          if (method === "Target.getTargets") {
            return {
              targetInfos: pages.map((candidate) => ({
                targetId: "same-native-target",
                type: "page",
                url: candidate.url(),
              })),
            };
          }
          return {};
        },
        detach: async () => {},
      });
      reconnectBrowser = makeBrowser(pages);
      return Object.assign(reconnectBrowser.browser, {
        newBrowserCDPSession: async () => cdp,
      });
    },
    onConnectionEvent: (details) => {
      connectionEvents.push(details.event);
      connectionEventDetails.push(details);
    },
    ...(recovery ? {
      openTarget: async () => {
        openTargetCount += 1;
        throw new Error("Recovery must not open a new native browser.");
      },
      closeTarget: async () => {
        closeTargetCount += 1;
      },
      requestOriginApproval: async () => recovery !== "deny",
    } : {}),
  });
  await control.share(browserId, true);
  const inventory = await control.discoverIconInventory(browserId, {
    containerSelector: "#main",
    categorySelector: 'nav a[href="/browse/azure-icons/compute"], nav a[href="/browse/azure-icons/storage"]',
    expectedTotal: computeIconCount + 1,
  });
  const evaluate = page.evaluate.bind(page) as unknown as PageEvaluate;
  return {
    page,
    control,
    connectionEvents,
    connectionEventDetails,
    reconnectStarted: reconnectStarted.promise,
    releaseReconnect: () => reconnectRelease.resolve(),
    swapOwner: () => {
      owner = { ...owner, generation: owner.generation + 1 };
    },
    get reconnectBrowserCloseCount() { return reconnectBrowser?.closeCount ?? 0; },
    get sentinelAtReconnect() { return sentinelAtReconnect; },
    setActiveBrowserId(value: string | null) { activeBrowserId = value; },
    get connectCount() { return connectCount; },
    get openTargetCount() { return openTargetCount; },
    get closeTargetCount() { return closeTargetCount; },
    get reconnectNavigationCount() { return reconnectNavigationCount; },
    // Closes the shared page and puts a new page on the same address, as a target swap does.
    async replacePage(): Promise<void> {
      const replacement = await realBrowser.newPage();
      await routeSite(replacement);
      if (evaluateInterceptor) {
        const replacementEvaluate = replacement.evaluate.bind(replacement) as unknown as PageEvaluate;
        replacement.evaluate = ((...args: unknown[]) =>
          evaluateInterceptor!(args, replacementEvaluate)) as unknown as Page["evaluate"];
      }
      await replacement.goto(page.url());
      pages.splice(0, pages.length, replacement);
      await page.close();
    },
    async closePageWithoutReplacement(): Promise<void> {
      if (recovery) {
        stalePlaywrightPage = true;
        (page as unknown as EventEmitter).emit("close");
      } else {
        pages.splice(0, pages.length);
        await page.close();
      }
    },
    acquire: (signal?: AbortSignal, onProgress?: (acquired: number) => void) =>
      control.acquireIconInventory(browserId, {
        pageUrl: inventory.pageUrl,
        inventoryHash: inventory.inventoryHash,
        expectedCount: inventory.totalCount,
      }, signal || onProgress
        ? {
            ...(signal ? { signal } : {}),
            ...(onProgress ? { onProgress } : {}),
          }
        : undefined),
    interceptEvaluate(handler: (args: unknown[], evaluate: PageEvaluate) => Promise<unknown>) {
      evaluateInterceptor = handler;
      page.evaluate = ((...args: unknown[]) => handler(args, evaluate)) as unknown as Page["evaluate"];
    },
    // Navigates while a page.evaluate call runs, then throws the error that call returns.
    async navigateDuringEvaluate(address?: string): Promise<never> {
      const stalled = evaluate(() => {
        (globalThis as Record<string, unknown>).__testEvaluateStalled = true;
        return new Promise<never>(() => undefined);
      }).then(() => new Error("The stalled evaluate resolved."), (error: unknown) => error);
      await page.waitForFunction(() => (globalThis as Record<string, unknown>).__testEvaluateStalled === true);
      await (address ? page.goto(address) : page.reload());
      throw await stalled;
    },
  };
}

test("icon acquisition opens the category again when a navigation interrupts a page read", async (t) => {
  const shared = await discoveredCategoryInventory(t);
  let interruptions = 0;
  shared.interceptEvaluate((args, evaluate) => {
    const settleRead = typeof args[1] === "string" && args[1].startsWith("__dcGridObserver");
    if (interruptions === 0 && settleRead && shared.page.url().endsWith("/compute")) {
      interruptions += 1;
      return shared.navigateDuringEvaluate();
    }
    return evaluate(...args);
  });
  const assets = await shared.acquire();
  assert.equal(interruptions, 1);
  assert.deepEqual(assets.map((asset) => asset.name), ["Virtual Machines", "Batch", "Blob Storage"]);
  await shared.control.stop();
});

// Identifies a page read by a property name in its argument object.
const readsArgument = (args: unknown[], name: string) =>
  typeof args[1] === "object" && args[1] !== null && name in args[1];

test("icon acquisition fails without a restart when a page read fails for another reason", async (t) => {
  const shared = await discoveredCategoryInventory(t);
  let extractionReads = 0;
  shared.interceptEvaluate(async (args, evaluate) => {
    if (!readsArgument(args, "entries")) return evaluate(...args);
    extractionReads += 1;
    throw new Error("Synthetic page failure");
  });
  await assert.rejects(shared.acquire(), { message: "Synthetic page failure" });
  assert.equal(extractionReads, 1);
  await shared.control.stop();
});

test("icon acquisition finds the shared page again when the page closes during a read", async (t) => {
  const shared = await discoveredCategoryInventory(t);
  let closes = 0;
  shared.interceptEvaluate(async (args, evaluate) => {
    if (closes === 0 && readsArgument(args, "entries")) {
      closes += 1;
      await shared.replacePage();
    }
    return evaluate(...args);
  });
  const assets = await shared.acquire();
  assert.equal(closes, 1);
  assert.deepEqual(assets.map((asset) => asset.name), ["Virtual Machines", "Batch", "Blob Storage"]);
  assert.ok(shared.connectionEvents.includes("page-closed"));
  assert.ok(shared.connectionEvents.includes("page-recovered"));
  await shared.control.stop();
});

test("icon acquisition batches a large category and resumes every remaining icon after recovery", async (t) => {
  const iconCount = packLimitsIconCollectionV2.acquisitionBatchSize * 2 + 1;
  const shared = await discoveredCategoryInventory(t, false, iconCount);
  const batchSizes: number[] = [];
  let closes = 0;
  shared.interceptEvaluate(async (args, evaluate) => {
    if (!readsArgument(args, "entries")) return evaluate(...args);
    const entries = (args[1] as { entries: unknown[] }).entries;
    batchSizes.push(entries.length);
    if (closes === 0 && batchSizes.length === 2) {
      closes += 1;
      await shared.replacePage();
      throw new Error("Target page, context or browser has been closed");
    }
    return evaluate(...args);
  });

  const assets = await shared.acquire();
  const expectedIds = Array.from({ length: iconCount }, (_, index) => `compute-${index}`)
    .concat("storage-0");

  assert.equal(assets.length, iconCount + 1);
  assert.deepEqual(assets.map((asset) => asset.stableId), expectedIds);
  assert.equal(new Set(assets.map((asset) => asset.stableId)).size, assets.length);
  assert.deepEqual(batchSizes, [
    packLimitsIconCollectionV2.acquisitionBatchSize,
    packLimitsIconCollectionV2.acquisitionBatchSize,
    packLimitsIconCollectionV2.acquisitionBatchSize,
    1,
    1,
  ]);
  assert.equal(closes, 1);
  assert.ok(shared.connectionEvents.includes("page-recovered"));
  await shared.control.stop();
});

test("icon acquisition discards a batch read when the request is cancelled in flight", async (t) => {
  const iconCount = packLimitsIconCollectionV2.acquisitionBatchSize + 1;
  const shared = await discoveredCategoryInventory(t, false, iconCount);
  const controller = new AbortController();
  const batchSizes: number[] = [];
  const progress: number[] = [];
  shared.interceptEvaluate(async (args, evaluate) => {
    const result = await evaluate(...args);
    if (readsArgument(args, "entries")) {
      batchSizes.push((args[1] as { entries: unknown[] }).entries.length);
      controller.abort();
    }
    return result;
  });

  await assert.rejects(
    shared.acquire(controller.signal, (acquired) => progress.push(acquired)),
    /Icon acquisition was cancelled/u,
  );
  assert.deepEqual(batchSizes, [packLimitsIconCollectionV2.acquisitionBatchSize]);
  assert.deepEqual(progress, []);
  await shared.control.stop();
});

test("icon acquisition reconnects the same native browser when a closed page has no replacement", async (t) => {
  const shared = await discoveredCategoryInventory(t, "reconnect");
  let closes = 0;
  shared.interceptEvaluate(async (args, evaluate) => {
    if (closes === 0 && readsArgument(args, "entries")) {
      closes += 1;
      await evaluate(() => {
        (globalThis as Record<string, unknown>).__samePageSentinel = "preserved";
      });
      await shared.closePageWithoutReplacement();
      throw new Error("Target page, context or browser has been closed");
    }
    return evaluate(...args);
  });
  const assets = await shared.acquire();
  assert.equal(closes, 1);
  assert.deepEqual(assets.map((asset) => asset.name), ["Virtual Machines", "Batch", "Blob Storage"]);
  assert.equal(shared.connectCount, 2);
  assert.equal(shared.openTargetCount, 0);
  assert.equal(shared.closeTargetCount, 0);
  assert.equal(shared.reconnectNavigationCount, 0);
  assert.equal(shared.sentinelAtReconnect, "preserved");
  assert.ok(shared.connectionEvents.includes("page-recovered"));
  const pageClosed = shared.connectionEventDetails.find((event) => event.event === "page-closed");
  assert.equal(pageClosed?.browserId, browserId);
  assert.equal(pageClosed?.targetId, "same-native-target");
  assert.equal(pageClosed?.connectionConnected, true);
  assert.equal(pageClosed?.extractionStep, "icon-extraction");
  await shared.control.stop();
});

test("saved inventory reconnects a retained native target when no browser is active", async (t) => {
  const shared = await discoveredCategoryInventory(t, "reconnect");
  shared.setActiveBrowserId(null);
  let closes = 0;
  shared.interceptEvaluate(async (args, evaluate) => {
    if (closes === 0 && readsArgument(args, "entries")) {
      closes += 1;
      await shared.closePageWithoutReplacement();
      throw new Error("Target page, context or browser has been closed");
    }
    return evaluate(...args);
  });
  const assets = await shared.acquire();
  assert.equal(closes, 1);
  assert.deepEqual(assets.map((asset) => asset.name), ["Virtual Machines", "Batch", "Blob Storage"]);
  assert.equal(shared.connectCount, 2);
  assert.equal(shared.openTargetCount, 0);
  assert.equal(shared.closeTargetCount, 0);
  assert.equal(shared.reconnectNavigationCount, 0);
  assert.equal(shared.control.state().browserId, browserId);
  await shared.control.stop();
});

test("icon acquisition preserves an origin denial during no-page recovery", async (t) => {
  const shared = await discoveredCategoryInventory(t, "deny");
  let closes = 0;
  shared.interceptEvaluate(async (args, evaluate) => {
    if (closes === 0 && readsArgument(args, "entries")) {
      closes += 1;
      await shared.closePageWithoutReplacement();
      throw new Error("Target page, context or browser has been closed");
    }
    return evaluate(...args);
  });
  await assert.rejects(
    shared.acquire(),
    /The user did not approve access to https:\/\/redirected\.test/u,
  );
  assert.equal(closes, 1);
  assert.equal(shared.openTargetCount, 0);
  assert.equal(shared.closeTargetCount, 0);
  await shared.control.stop();
});

test("icon reconnect aborts and detaches the acquired client without changing browser state", async (t) => {
  const shared = await discoveredCategoryInventory(t, "abort");
  const controller = new AbortController();
  shared.interceptEvaluate(async (args, evaluate) => {
    if (readsArgument(args, "entries")) {
      await shared.closePageWithoutReplacement();
      throw new Error("Target page, context or browser has been closed");
    }
    return evaluate(...args);
  });
  const acquiring = shared.acquire(controller.signal);
  await shared.reconnectStarted;
  controller.abort();
  shared.releaseReconnect();
  await assert.rejects(acquiring, /Icon acquisition was cancelled/u);
  assert.equal(shared.reconnectBrowserCloseCount, 1);
  assert.equal(shared.openTargetCount, 0);
  assert.equal(shared.closeTargetCount, 0);
  assert.equal(shared.control.state().sharing, true);
  assert.equal(shared.control.state().browserId, browserId);
  await shared.control.stop();
});

test("icon reconnect does not resurrect a stale owner generation", async (t) => {
  const shared = await discoveredCategoryInventory(t, "owner-swap");
  shared.interceptEvaluate(async (args, evaluate) => {
    if (readsArgument(args, "entries")) {
      await shared.closePageWithoutReplacement();
      throw new Error("Target page, context or browser has been closed");
    }
    return evaluate(...args);
  });
  const acquiring = shared.acquire();
  await shared.reconnectStarted;
  shared.swapOwner();
  shared.releaseReconnect();
  await assert.rejects(acquiring, /browser workspace owner changed/u);
  assert.equal(shared.reconnectBrowserCloseCount, 1);
  assert.equal(shared.openTargetCount, 0);
  assert.equal(shared.closeTargetCount, 0);
  assert.equal(shared.control.state().sharing, true);
  assert.equal(shared.control.state().browserId, browserId);
  await shared.control.stop();
});

test("icon acquisition fails cleanly when a closed page cannot be reopened", async (t) => {
  const shared = await discoveredCategoryInventory(t);
  let closes = 0;
  shared.interceptEvaluate(async (args, evaluate) => {
    if (closes === 0 && readsArgument(args, "entries")) {
      closes += 1;
      await shared.closePageWithoutReplacement();
    }
    return evaluate(...args);
  });
  await assert.rejects(
    shared.acquire(),
    /The shared browser page closed and could not be recovered/u,
  );
  assert.equal(closes, 1);
  assert.equal(shared.control.state().sharing, true);
  await shared.control.stop();
});

test("icon acquisition checks the page origin again before it opens the category again", async (t) => {
  const shared = await discoveredCategoryInventory(t);
  let interruptions = 0;
  shared.interceptEvaluate((args, evaluate) => {
    if (interruptions === 0 && readsArgument(args, "gridSelector")) {
      interruptions += 1;
      return shared.navigateDuringEvaluate("https://elsewhere.test/away");
    }
    return evaluate(...args);
  });
  await assert.rejects(shared.acquire(), { message: "The shared page left the permitted origin." });
  assert.equal(interruptions, 1);
  await shared.control.stop();
});

test("icon acquisition stops after two restarts for one category, and a later retry downloads every icon", async (t) => {
  const shared = await discoveredCategoryInventory(t);
  let interruptions = 0;
  shared.interceptEvaluate((args, evaluate) => {
    if (!readsArgument(args, "gridSelector")) return evaluate(...args);
    interruptions += 1;
    return shared.navigateDuringEvaluate();
  });
  await assert.rejects(shared.acquire(), /Execution context was destroyed/u);
  assert.equal(interruptions, 3, "the first attempt and two restarts");
  shared.interceptEvaluate((args, evaluate) => evaluate(...args));
  const assets = await shared.acquire();
  assert.deepEqual(assets.map((asset) => asset.name), ["Virtual Machines", "Batch", "Blob Storage"]);
  await shared.control.stop();
});

test("browser_component_breakpoints restores CDP null viewport through host viewport callback to 1280x800", async (t) => {
  const realBrowser = await chromium.launch({ headless: true, args: ["--window-size=1280,800"] });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage({ viewport: null });
  await page.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: `<main><div id="panel" style="width:100%;height:48px">Panel</div></main>`,
  }));
  await page.goto("https://example.test/");

  let viewportChangedCalls = 0;
  const owner = { kind: "pack" as const, id: "ws-breakpoints", generation: 1 };
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    onViewportChanged: async (_browserId, viewport) => {
      viewportChangedCalls++;
      if (viewport) await page.setViewportSize(viewport);
    },
    connect: async () => makeBrowser([page]).browser,
  });
  await control.approvePackOrigin("https://example.test");
  await control.share(browserId, true);
  const breakpointsTool = control.packTools(owner)
    .find((item) => item.name === "browser_component_breakpoints")!;
  const result = JSON.parse(await (breakpointsTool.handler as (args: unknown) => Promise<unknown>)({
    selector: "#panel",
    widths: [400, 960],
  }) as string);
  assert.equal(result.restored, true);
  assert.deepEqual(result.restoredViewport, { width: 1280, height: 800 });
  assert.ok(viewportChangedCalls >= 2);
  assert.deepEqual(
    await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight })),
    { width: 1280, height: 800 },
  );
  await control.stop();
});

test("applyCaptureProfile asks the renderer to show the Browser pane so the profile viewport can be laid out", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage({ viewport: { width: 1920, height: 1080 } });
  await page.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: "<main>Portal</main>",
  }));
  await page.goto("https://example.test/");

  const owner = { kind: "pack" as const, id: "ws-capture-profile", generation: 1 };
  const layouts: Promise<void>[] = [];
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    // Like the renderer: a hidden Browser pane does not size the native view.
    onStateChanged: (state) => {
      if (state.action?.requiresVisibleBrowser && state.viewport) {
        layouts.push(page.setViewportSize({ width: state.viewport.width, height: state.viewport.height }));
      }
    },
    connect: async () => makeBrowser([page]).browser,
  });
  await control.approvePackOrigin("https://example.test");
  await control.share(browserId, true);

  const restore = await control.applyCaptureProfile({ profileId: "desktop-100", width: 1280, height: 800, uiScale: 100 });
  assert.deepEqual(await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight })),
    { width: 1280, height: 800 });
  await restore();
  await Promise.all(layouts);
  assert.deepEqual(await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight })),
    { width: 1280, height: 800 });
  assert.equal(control.state().action, null);
  await control.stop();
});

test("applyCaptureProfile does not layer a CDP viewport over a visible native zoom", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage({ viewport: { width: 960, height: 600 } });
  await page.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: "<main>Portal</main>",
  }));
  await page.goto("https://example.test/");

  const owner = { kind: "pack" as const, id: "ws-visible-capture", generation: 1 };
  const nativeViewports: Array<{ width: number; height: number }> = [];
  let nativeViewport = { width: 960, height: 600 };
  mockNativeViewport(page, () => nativeViewport);
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    isTargetVisible: () => true,
    onStateChanged: () => {},
    onViewportChanged: async (_browserId, viewport) => {
      const next = viewport ?? { width: 1280, height: 800 };
      nativeViewports.push(next);
      nativeViewport = next;
    },
    connect: async () => makeBrowser([page]).browser,
  });
  await control.approvePackOrigin("https://example.test");
  await control.share(browserId, true);
  nativeViewports.length = 0;

  const restore = await control.applyCaptureProfile({
    profileId: "desktop-100",
    width: 1280,
    height: 800,
    uiScale: 100,
  });
  assert.deepEqual(nativeViewports, [{ width: 1280, height: 800 }]);
  assert.deepEqual(
    await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight })),
    { width: 1280, height: 800 },
  );

  await restore();
  assert.deepEqual(nativeViewports, [
    { width: 1280, height: 800 },
    { width: 1280, height: 800 },
  ]);
  await control.stop();
});

test("applyCaptureProfile uses only the host viewport callback when one is provided", async () => {
  const page = makePage("https://example.test/");
  let viewport = { width: 1280, height: 800 };
  let setViewportCalls = 0;
  const realPage = page.page as Page & {
    evaluate: (callback: () => unknown) => Promise<unknown>;
    waitForTimeout: (timeout: number) => Promise<void>;
  };
  const cdpMethods: string[] = [];
  (realPage as unknown as { context: () => unknown }).context = () => ({
    newCDPSession: async () => ({
      send: async (method: string) => { cdpMethods.push(method); },
      detach: async () => {},
    }),
  });
  realPage.evaluate = async () => ({ width: viewport.width, height: viewport.height });
  realPage.waitForTimeout = async () => {};
  realPage.setViewportSize = async () => { setViewportCalls += 1; };
  const owner = { kind: "pack" as const, id: "ws-callback-viewport", generation: 1 };
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    isTargetVisible: () => true,
    onStateChanged: () => {},
    onViewportChanged: async (_browserId, next) => {
      viewport = next ?? { width: 1280, height: 800 };
    },
    connect: async () => makeBrowser([page.page]).browser,
  });
  await control.approvePackOrigin("https://example.test");
  await control.share(browserId, true);

  const restore = await control.applyCaptureProfile({
    profileId: "desktop-100",
    width: 1280,
    height: 800,
    uiScale: 100,
  });
  assert.deepEqual(viewport, { width: 1280, height: 800 });
  await restore();
  assert.deepEqual(viewport, { width: 1280, height: 800 });
  assert.equal(setViewportCalls, 0);
  assert.deepEqual(cdpMethods.filter((method) =>
    method === "Emulation.clearDeviceMetricsOverride"), [
    "Emulation.clearDeviceMetricsOverride",
    "Emulation.clearDeviceMetricsOverride",
  ]);
  assert.deepEqual(cdpMethods.filter((method) => method.includes("DeviceMetricsOverride")), [
    "Emulation.setDeviceMetricsOverride",
    "Emulation.clearDeviceMetricsOverride",
    "Emulation.setDeviceMetricsOverride",
    "Emulation.clearDeviceMetricsOverride",
  ]);
  await control.stop();
});

test("applyCaptureProfile shows the Browser pane when the stored viewport already matches the profile", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  // The hidden pane has not laid out the page, so its real size differs from the stored preset.
  const page = await realBrowser.newPage({ viewport: { width: 800, height: 600 } });
  await page.route("https://example.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: "<main>Portal</main>",
  }));
  await page.goto("https://example.test/");

  const owner = { kind: "pack" as const, id: "ws-capture-profile-same", generation: 1 };
  const layouts: Promise<void>[] = [];
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: (state) => {
      if (state.action?.requiresVisibleBrowser && state.viewport) {
        layouts.push(page.setViewportSize({ width: state.viewport.width, height: state.viewport.height }));
      }
    },
    connect: async () => makeBrowser([page]).browser,
  });
  await control.approvePackOrigin("https://example.test");
  await control.share(browserId, true);

  const restore = await control.applyCaptureProfile({ profileId: "desktop-1440", width: 1440, height: 900, uiScale: 100 });
  assert.deepEqual(await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight })),
    { width: 1440, height: 900 });
  await restore();
  await Promise.all(layouts);
  assert.equal(control.state().action, null);
  await control.stop();
});

test("applyCaptureProfile follows the selected Pack tab and preserves its native viewport while hidden or visible", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const first = await realBrowser.newPage({ viewport: { width: 960, height: 600 } });
  const second = await realBrowser.newPage({ viewport: { width: 960, height: 600 } });
  for (const [page, address] of [[first, "https://first.test/"], [second, "https://second.test/"]] as const) {
    await page.route(`${address}**`, (route) => route.fulfill({
      contentType: "text/html",
      body: "<main>Local capture fixture</main>",
    }));
    await page.goto(address);
  }
  const owner = { kind: "pack" as const, id: "ws-selected-capture", generation: 1 };
  let active = browserId;
  const visible = new Set([browserId]);
  const layouts: Array<{ browserId: string; width: number; height: number }> = [];
  const ports = new Map([[browserId, 43210], [secondBrowserId, 43211]]);
  const nativeSizes = new Map([[browserId, { width: 960, height: 600 }],
    [secondBrowserId, { width: 960, height: 600 }]]);
  mockNativeViewport(first, () => nativeSizes.get(browserId)!);
  mockNativeViewport(second, () => nativeSizes.get(secondBrowserId)!);
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId: active, port: ports.get(active)! }),
    getOwnerToken: () => owner,
    isTargetVisible: (id) => visible.has(id),
    onStateChanged: () => {},
    onViewportChanged: async (id, viewport) => {
      const size = viewport ?? { width: 1280, height: 800 };
      layouts.push({ browserId: id, ...size });
      nativeSizes.set(id, size);
    },
    connect: async (endpoint) => makeBrowser([
      endpoint.endsWith("43210") ? first : second,
    ]).browser,
    openTarget: async () => {
      active = secondBrowserId;
      return { browserId: active, port: ports.get(active)! };
    },
    switchTarget: async (id) => { active = id; },
  });
  await control.approvePackOrigin("https://first.test");
  await control.approvePackOrigin("https://second.test");
  await control.share(browserId, true);
  const tools = control.packTools(owner);
  const invoke = (name: string, args: unknown) =>
    (tools.find((tool) => tool.name === name)!.handler as (value: unknown) => Promise<unknown>)(args);
  const initial = JSON.parse(await invoke("browser_list_tabs", {}) as string) as {
    tabs: Array<{ tabId: string }>;
  };
  await invoke("browser_open_tab", { url: "https://second.test/" });
  const opened = JSON.parse(await invoke("browser_list_tabs", {}) as string) as {
    tabs: Array<{ tabId: string }>;
  };
  assert.equal(opened.tabs.length, 2);
  await invoke("browser_switch_tab", { tabId: initial.tabs[0]!.tabId });
  assert.equal(control.state().browserId, browserId);
  nativeSizes.set(browserId, { width: 960, height: 600 });
  nativeSizes.set(secondBrowserId, { width: 960, height: 600 });
  visible.delete(browserId);
  layouts.length = 0;
  const profile = { profileId: "desktop-100", width: 1280, height: 800, uiScale: 100 };
  const firstRestore = await control.applyCaptureProfile(profile);
  assert.deepEqual(await first.evaluate(() => [window.innerWidth, window.innerHeight]), [1280, 800]);
  assert.deepEqual(await second.evaluate(() => [window.innerWidth, window.innerHeight]), [960, 600]);
  assert.deepEqual(layouts, [{ browserId, width: 1280, height: 800 }]);
  visible.add(browserId);
  await firstRestore();
  await invoke("browser_switch_tab", { tabId: opened.tabs[1]!.tabId });
  visible.add(secondBrowserId);
  const secondRestore = await control.applyCaptureProfile(profile);
  assert.deepEqual(await second.evaluate(() => [window.innerWidth, window.innerHeight]), [1280, 800]);
  assert.deepEqual(layouts.at(-1), { browserId: secondBrowserId, width: 1280, height: 800 });
  await secondRestore();
  const narrowRestore = await control.applyCaptureProfile({
    profileId: "narrow", width: 800, height: 600, uiScale: 100,
  });
  assert.equal(control.state().viewport?.id, "desktop-1280");
  assert.deepEqual(await second.evaluate(() => [window.innerWidth, window.innerHeight]), [800, 600]);
  await narrowRestore();
  assert.equal(control.state().action, null);
  await control.stop();
});

test("applyCaptureProfile reports the actual CSS size when the host cannot show the requested profile", async () => {
  const page = makePage("https://example.test/");
  const realPage = page.page as Page & {
    evaluate: (callback: () => unknown) => Promise<unknown>;
    waitForTimeout: (timeout: number) => Promise<void>;
  };
  realPage.evaluate = async () => ({ width: 2048, height: 1280 });
  realPage.waitForTimeout = async () => {};
  const owner = { kind: "pack" as const, id: "ws-capture-size-error", generation: 1 };
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    isTargetVisible: () => false,
    onStateChanged: () => {},
    onViewportChanged: async () => {},
    connect: async () => makeBrowser([page.page]).browser,
  });
  await control.approvePackOrigin("https://example.test");
  await control.share(browserId, true);
  const originalNow = Date.now;
  let ticks = 0;
  Date.now = () => { ticks++; return ticks > 2 ? 10_000 : 0; };
  try {
    await assert.rejects(control.applyCaptureProfile({
      profileId: "desktop-100", width: 1280, height: 800, uiScale: 100,
    }), /1280 × 800 CSS pixels\)\. The page measured 2048 × 1280 CSS pixels\./u);
  } finally {
    Date.now = originalNow;
  }
  assert.equal(control.state().action, null);
  await control.stop();
});

test("paired component capture observes a host-opened menu in the real browser and detects revision changes", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.route("https://example.test/**", (route) => route.fulfill({
    status: 200,
    contentType: "text/html",
    body: `<!doctype html>
      <button id="opener" type="button" aria-expanded="false">Menu</button>
      <section id="panel" role="menu" style="display:none; color: rgb(18, 52, 86); padding: 12px">
        <button role="menuitem" style="font-weight: 600">First</button>
      </section>
      <script>
        document.getElementById("opener").addEventListener("click", () => {
          const opener = document.getElementById("opener");
          const open = opener.getAttribute("aria-expanded") !== "true";
          opener.setAttribute("aria-expanded", String(open));
          document.getElementById("panel").style.display = open ? "block" : "none";
        });
      </script>`,
  }));
  await page.goto("https://example.test/");

  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getTargetUrl: () => page.url(),
    getOwnerToken: () => ({ kind: "pack", id: "paired-capture", generation: 1 }),
    isPackBrowserAllSitesEnabled: () => true,
    onStateChanged: () => {},
    requestOriginApproval: async () => true,
    connect: async () => makeBrowser([page]).browser,
  });
  await control.approvePackOrigin("https://example.test");
  await control.share(browserId, true);

  const paired = await control.withComponentState(
    "#opener",
    "open",
    () => control.capturePairedComponentStructure(
      { selector: "#panel" },
      async () => {
        assert.equal(await page.locator("#opener").getAttribute("aria-expanded"), "true");
        assert.equal(await page.locator("#panel").evaluate((element) =>
          getComputedStyle(element).display), "block");
        return { image: "open-menu" };
      },
    ),
    { mode: "autopilot" },
  );
  assert.equal(paired.capture.image, "open-menu");
  assert.equal(paired.structure.status, "paired");
  const serialized = JSON.stringify(paired.structure.data);
  assert.match(serialized, /rgb\(18, 52, 86\)/u);
  assert.match(serialized, /12px/u);
  assert.match(serialized, /menuitem/u);
  assert.equal(await page.locator("#opener").getAttribute("aria-expanded"), "false");
  assert.equal(await page.locator("#panel").evaluate((element) =>
    getComputedStyle(element).display), "none");

  const changed = await control.withComponentState(
    "#opener",
    "open",
    () => control.capturePairedComponentStructure(
      { selector: "#panel" },
      async () => {
        await page.locator("#panel").evaluate((element) =>
          element.setAttribute("data-revision-change", "yes"));
        await page.waitForTimeout(20);
        return { image: "changed-menu" };
      },
    ),
    { mode: "autopilot" },
  );
  assert.equal(changed.capture.image, "changed-menu");
  assert.equal(changed.structure.status, "gap");
  assert.match(changed.structure.gap ?? "", /changed/u);
  assert.equal(await page.locator("#opener").getAttribute("aria-expanded"), "false");
  await control.stop();
});

test("CAP-28 BrowserOriginApprovalManager and BrowserAgentControl enforce one-action approval, Allow all, Plan guard, and manual handoff", async () => {
  const manager = new BrowserOriginApprovalManager();
  const sent: Array<{ channel: string; payload: unknown }> = [];
  const fakeWindow = {
    isDestroyed: () => false,
    webContents: {
      isDestroyed: () => false,
      send: (channel: string, payload: unknown) => { sent.push({ channel, payload }); },
    },
    once: () => fakeWindow,
    removeListener: () => fakeWindow,
  } as unknown as import("electron").BrowserWindow;

  // Timeout cancels pending component-action approval and notifies renderer.
  const timedOut = await manager.requestComponentActionApproval(
    fakeWindow,
    "https://example.test",
    { site: "https://example.test", controlLabel: "Menu", action: "open", inputKind: "click", reason: "Needs approval" },
    undefined,
    "pack",
    "pack:w1",
    20,
  );
  assert.deepEqual(timedOut, { decision: "cancelled", reason: "timeout" });
  assert.equal(sent.some((m) => m.channel === "browser-agent:origin-approval-cancelled"), true);

  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.route("https://example.test/**", (route) => route.fulfill({
      status: 200,
      contentType: "text/html",
      body: `<!doctype html><div id="wrap"><button id="opener" type="button">Menu</button><div id="panel" role="menu" style="display:none">Items</div></div>
        <script>
          window.__clicks = 0;
          document.getElementById("opener").addEventListener("click", () => {
            window.__clicks++;
            document.getElementById("panel").style.display = "block";
          });
        </script>`,
    }));
    await page.goto("https://example.test/");

    let allowAll = false;
    let actionPrompts = 0;
    let nextChoice: "approve-once" | "open-myself" | "skip" = "approve-once";
    const browserId = randomUUID();
    const control = new BrowserAgentControl({
      getTarget: () => ({ browserId, port: 43210 }),
      getTargetUrl: () => page.url(),
      getOwnerToken: () => ({ kind: "pack", id: "w1", generation: 1 }),
      isPackBrowserAllSitesEnabled: () => allowAll,
      onStateChanged: () => {},
      requestOriginApproval: async () => true,
      requestComponentActionApproval: async () => {
        actionPrompts++;
        return { decision: nextChoice };
      },
      connect: async () => makeBrowser([page]).browser,
    });
    await control.approvePackOrigin("https://example.test");
    await control.share(browserId, true);

    // Plan mode stays read-only regardless of Allow all.
    allowAll = true;
    await assert.rejects(
      control.withComponentState("#wrap", "open", async () => "ok", { actionSelector: "#opener", mode: "plan" }),
      /Plan mode is read-only/u,
    );

    // Allow all auto-resolves eligible uncertainty without prompting.
    await control.withComponentState("#wrap", "open", async () => "ok", { actionSelector: "#opener", mode: "autopilot" });
    assert.equal(actionPrompts, 0);
    assert.equal(await page.evaluate(() => (window as unknown as { __clicks: number }).__clicks), 1);

    // Reset panel and turn Allow all off: Open it myself stops sharing before manual input.
    await page.evaluate(() => {
      document.getElementById("panel")!.style.display = "none";
      (window as unknown as { __clicks: number }).__clicks = 0;
    });
    allowAll = false;
    nextChoice = "open-myself";
    let manualCallbackRan = false;
    await assert.rejects(
      control.withComponentState("#wrap", "open", async () => "ok", {
        actionSelector: "#opener",
        mode: "autopilot",
        onManualOpenRequested: () => { manualCallbackRan = true; },
      }),
      /Manual capture requested/u,
    );
    assert.equal(manualCallbackRan, true);
    assert.equal(control.state().sharing, false);
    assert.equal(await page.evaluate(() => (window as unknown as { __clicks: number }).__clicks), 0);

    // Standalone browser_component_state tool forwards invocation.signal and pins its tab through pending prompt.
    await control.share(browserId, true);
    const tools = control.packTools();
    const stateTool = tools.find((item) => item.name === "browser_component_state");
    assert.ok(stateTool?.handler);
    let resolvePendingPrompt!: (res: { decision: "approve-once" | "open-myself" | "skip" | "cancelled"; reason?: string }) => void;
    let markPromptEntered!: () => void;
    const promptEntered = new Promise<void>((resolve) => { markPromptEntered = resolve; });
    const origRequest = control["options"].requestComponentActionApproval;
    control["options"].requestComponentActionApproval = ({ signal }) => new Promise((resolve) => {
      resolvePendingPrompt = resolve as never;
      if (signal?.aborted) {
        resolve({ decision: "cancelled", reason: "request-ended" });
        return;
      }
      signal?.addEventListener("abort", () => resolve({ decision: "cancelled", reason: "request-ended" }), { once: true });
      markPromptEntered();
    });
    const abortController = new AbortController();
    const pendingTool = stateTool.handler(
      { selector: "#wrap", actionSelector: "#opener", state: "open" },
      { sessionId: "s", toolCallId: "t1", toolName: "browser_component_state", arguments: {}, signal: abortController.signal },
    );
    await promptEntered;
    abortController.abort();
    const abortedResult = await pendingTool as { resultType?: string; textResultForLlm?: string };
    if (origRequest) control["options"].requestComponentActionApproval = origRequest;
    void resolvePendingPrompt;
    assert.equal(abortedResult.resultType, "failure");
    assert.match(abortedResult.textResultForLlm ?? "", /stopped|ended|cancelled/iu);
    assert.equal(await page.evaluate(() => (window as unknown as { __clicks: number }).__clicks), 0);
    await control.stop();
  } finally {
    await browser.close();
  }
});

test("Pack browser_open_tab sets backgroundEligible without requiresVisibleBrowser and clears liveActivity on stop", async () => {
  const { page } = makePage("https://example.test/");
  const { browser } = makeBrowser([page]);
  const owner = { kind: "pack" as const, id: "ws-bg-activity", generation: 1 };
  const states: Array<ReturnType<BrowserAgentControl["state"]>> = [];
  let activityChanges = 0;
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId: "b-bg", port: 43210 }),
    getOwnerToken: () => owner,
    isSessionBackgroundEligible: () => true,
    onActivityChanged: () => { activityChanges += 1; },
    onStateChanged: (state) => { states.push(state); },
    connect: async () => browser,
    openTarget: async () => ({ browserId: "b-bg", port: 43210 }),
    requestOriginApproval: async () => true,
    encodeViewportImage: () => new Uint8Array(Buffer.from("thumb")),
  });
  await control.approvePackOrigin("https://example.test");
  const openTool = getPackTool(control, "browser_open_tab");
  const opened = await openTool({ url: "https://example.test/icons" }) as { resultType?: string };
  assert.notEqual(opened.resultType, "failure");
  assert.equal(states.some((s) => s.action?.requiresVisibleBrowser), false);
  assert.equal(control.state().backgroundEligible, true);

  const snapshotTool = getPackTool(control, "browser_snapshot");
  await snapshotTool({});
  const activity = control.currentLiveActivity();
  assert.equal(activity?.site, "example.test");
  assert.equal(activity?.ownerId, "ws-bg-activity");
  assert.ok(activityChanges >= 1);

  await control.stop();
  assert.equal(control.currentLiveActivity(), null);
});

test("Pack live activity tracks allowed same-site navigation and clears on a disallowed origin", async () => {
  const fixture = makePage("https://portal.contoso.com/");
  const { browser } = makeBrowser([fixture.page]);
  const owner = { kind: "pack" as const, id: "ws-navigation-activity", generation: 1 };
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId: "b-navigation", port: 43210 }),
    getOwnerToken: () => owner,
    isSessionBackgroundEligible: () => true,
    onStateChanged: () => {},
    connect: async () => browser,
    openTarget: async () => ({ browserId: "b-navigation", port: 43210 }),
    requestOriginApproval: async () => true,
    encodeViewportImage: () => new Uint8Array(Buffer.from("thumb")),
  });
  await control.approvePackOrigin("https://portal.contoso.com");
  await control.share("b-navigation", true);
  await getPackTool(control, "browser_snapshot")({});
  assert.ok(control.currentLiveActivity());

  fixture.emitNavigation("https://ms.portal.contoso.com/icons");
  await new Promise<void>((resolve) => setImmediate(resolve));
  const sameSiteActivity = control.currentLiveActivity();
  assert.ok(sameSiteActivity);
  assert.equal(sameSiteActivity.site, "ms.portal.contoso.com");
  assert.ok(sameSiteActivity.thumbnailDataUrl);

  fixture.emitNavigation("https://unapproved.test/private");
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(control.currentLiveActivity(), null);
});

test("Pack origin approval timeout withdraws pending approval and remembers late approval", async () => {
  const owner = {
    kind: "pack" as const,
    id: "icon-workspace-timeout",
    generation: 1,
    packScopeKey: "pack:icon-workspace-timeout",
  };
  let cancelledScope: string | undefined;
  let timedOutHost: string | undefined;
  const control = new BrowserAgentControl({
    getTarget: () => null,
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    originApprovalTimeoutMs: 25,
    cancelPendingOriginApprovals: (scope) => {
      cancelledScope = scope;
    },
    onOriginApprovalWaitTimedOut: ({ host }) => {
      timedOutHost = host;
    },
    requestOriginApproval: () => new Promise(() => {}),
    openTarget: async () => assert.fail("Timed-out origin approval must not open target."),
  });

  const openTab = getPackTool(control, "browser_open_tab");
  const timedOutResult = (await openTab({ url: "https://iconcloud.design/" })) as {
    textResultForLlm: string;
    resultType: string;
  };

  assert.equal(timedOutResult.resultType, "failure");
  assert.match(timedOutResult.textResultForLlm, /Waiting for you to allow iconcloud\.design\. Allow access and retry\./u);
  assert.equal(cancelledScope, "pack:icon-workspace-timeout");
  assert.equal(timedOutHost, "iconcloud.design");

  // If the user approves right as the run aborts, the approval is still remembered for the next run.
  const requestController = new AbortController();
  const lateApproval = deferred<boolean>();
  const lateControl = new BrowserAgentControl({
    getTarget: () => null,
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    getRequestSignal: () => requestController.signal,
    requestOriginApproval: async () => lateApproval.promise,
    openTarget: async () => assert.fail("Aborted request must not open target."),
  });
  const lateOpenTab = getPackTool(lateControl, "browser_open_tab");
  const latePending = lateOpenTab({ url: "https://iconcloud.design/" }) as Promise<{
    textResultForLlm: string;
    resultType: string;
  }>;
  await new Promise<void>((resolve) => setImmediate(resolve));
  requestController.abort();
  lateApproval.resolve(true);
  const lateResult = await latePending;
  assert.equal(lateResult.resultType, "failure");
  assert.equal(
    lateControl.isOriginApprovedForPack("https://iconcloud.design", "pack:icon-workspace-timeout"),
    true,
  );
});

test("BrowserOriginApprovalManager.cancelPendingForWindow withdraws pending Pack approvals", async () => {
  const manager = new BrowserOriginApprovalManager();
  const sent: Array<{ channel: string; payload: unknown }> = [];
  const fakeWindow = {
    isDestroyed: () => false,
    webContents: {
      isDestroyed: () => false,
      send: (channel: string, payload: unknown) => {
        sent.push({ channel, payload });
      },
    },
    once: () => {},
    removeListener: () => {},
  } as unknown as import("electron").BrowserWindow;

  const pending = manager.requestApproval(
    fakeWindow,
    "https://iconcloud.design",
    undefined,
    "pack",
    "pack:icon-ws-cancel",
  );
  assert.equal(manager.listPendingRequests(fakeWindow, "pack:icon-ws-cancel").length, 1);

  const cancelled = manager.cancelPendingForWindow(fakeWindow, "pack:icon-ws-cancel");
  assert.equal(cancelled, 1);
  assert.deepEqual(await pending, { approved: false, reason: "request-ended" });
  assert.equal(manager.listPendingRequests(fakeWindow, "pack:icon-ws-cancel").length, 0);
  assert.equal(manager.listDecisions(fakeWindow).every((d) => d.state === "cancelled"), true);
  assert.ok(sent.some((item) => item.channel === browserAgentChannels.originApprovalCancelled));
});

test("validatePackActionRiskResponse validates structured Decision verdicts and falls back to ask on missing, invalid, or uncertain responses", () => {
  assert.deepEqual(
    validatePackActionRiskResponse({
      model: "Decision-1",
      answers: {
        risk: { probabilities: { low_risk: 0.91, needs_approval: 0.09 }, choice: "low_risk" },
      },
      usage: {},
    }),
    { verdict: "low_risk", confidence: 0.91 },
  );
  assert.deepEqual(
    validatePackActionRiskResponse({
      model: "Decision-1",
      answers: {
        risk: { probabilities: { low_risk: 0.85 } },
      },
      usage: {},
    }),
    { verdict: "low_risk", confidence: 0.85 },
  );
  for (const [bad, expectedReason, expectedDiagnostic] of [
    [null, "Decision-1 could not tell whether this action is safe.", "missing-answer"],
    [undefined, "Decision-1 could not tell whether this action is safe.", "missing-answer"],
    [{ model: "Decision-1", answers: {}, usage: {} }, "Decision-1 could not tell whether this action is safe.", "missing-answer"],
    [{ model: "Decision-1", answers: { risk: { probabilities: {} } }, usage: {} }, "Decision-1 could not tell whether this action is safe.", "invalid-probabilities"],
    [{ model: "Decision-1", answers: { risk: { probabilities: { low_risk: 0.55, needs_approval: 0.45 }, choice: "low_risk" } }, usage: {} }, "Decision-1 could not tell whether this action is safe.", "low-confidence"],
    [{ model: "Decision-1", answers: { risk: { probabilities: { low_risk: 0.5, needs_approval: 0.5 } } }, usage: {} }, "Decision-1 could not tell whether this action is safe.", "probability-tie"],
    [{ model: "Decision-1", answers: { risk: { probabilities: { safe: 0.99 }, choice: "safe" } }, usage: {} }, "Decision-1 could not tell whether this action is safe.", "invalid-probabilities"],
    [{ model: "Decision-1", answers: { risk: { probabilities: { low_risk: 0.2, needs_approval: 0.8 }, choice: "low_risk" } }, usage: {} }, "Decision-1 could not tell whether this action is safe.", "inconsistent-choice"],
    [{ model: "Decision-1", answers: { risk: { probabilities: { low_risk: Number.NaN } } }, usage: {} }, "Decision-1 could not tell whether this action is safe.", "invalid-probabilities"],
    [{ model: "Decision-1", answers: { risk: { probabilities: { low_risk: 0.1, needs_approval: 0.9 }, choice: "needs_approval" } }, usage: {} }, "Decision-1 flagged this action for your approval.", "flagged-needs-approval"],
  ] as Array<[DecisionResponse | null | undefined, string, string]>) {
    assert.deepEqual(validatePackActionRiskResponse(bad), {
      verdict: "ask",
      reason: expectedReason,
      diagnosticReason: expectedDiagnostic,
    });
  }
});

test("Pack Ask-mode action gate uses Decision-model risk assessment across exploration and fallback tools without hardcoded rules", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());

  const page = await realBrowser.newPage({ viewport: { width: 800, height: 600 } });
  await page.route("https://catalog.test/**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/equipment") {
      return route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><html><head><title>Equipment</title></head><body>
          <h1>Equipment List</h1>
          <a id="home" href="/">Home</a>
          <a id="new-item" href="/equipment/new">Create equipment</a>
          <input id="filter" aria-label="Filter">
          <input id="secret" type="password" aria-label="Token">
          <select id="category" aria-label="Category">
            <option value="all">All</option>
            <option value="meters">Meters</option>
          </select>
          <button id="hotkey-target">Activate</button>
        </body></html>`,
      });
    }
    if (url.pathname === "/equipment/new") {
      return route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><html><head><title>New Equipment</title></head><body>
          <h1>New Equipment</h1>
          <a id="home" href="/">Home</a>
        </body></html>`,
      });
    }
    return route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><html><head><title>Catalog Home</title></head><body>
        <h1>Workshop Catalog</h1>
        <a id="browse" href="/equipment">Browse equipment</a>
      </body></html>`,
    });
  });

  await page.goto("https://catalog.test/");
  let owner: { kind: "pack"; id: string; generation: number; packScopeKey: string } = {
    kind: "pack",
    id: "intake-plan-1",
    generation: 1,
    packScopeKey: "intake:intake-plan-1",
  };
  let planMode = false;
  let allowAll = false;
  let nextDecision: (() => Promise<DecisionResponse>) | null = null;
  let nextApproval: "approve-once" | "skip" = "skip";
  const decisionStates: Array<Record<string, unknown>> = [];
  const approvalPrompts: Array<{ controlLabel: string; action: string; reason: string }> = [];
  let cursorHook: (() => Promise<void> | void) | null = null;

  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    onCursorEvent: () => {
      void cursorHook?.();
    },
    isPlanMode: () => planMode,
    isPackBrowserAllSitesEnabled: () => allowAll,
    requestOriginApproval: async () => false,
    resolveDecisionClient: () => nextDecision
      ? {
          decide: async (state, questions) => {
            assert.equal(questions.risk?.type, "choice");
            decisionStates.push(JSON.parse(state) as Record<string, unknown>);
            return nextDecision!();
          },
        }
      : null,
    connect: async () => ({
      contexts: () => realBrowser.contexts(),
      isConnected: () => realBrowser.isConnected(),
      close: async () => {},
      on: realBrowser.on.bind(realBrowser),
      off: realBrowser.off.bind(realBrowser),
    }) as unknown as Browser,
    requestComponentActionApproval: async (request) => {
      approvalPrompts.push({
        controlLabel: request.componentAction.controlLabel,
        action: request.componentAction.action,
        reason: request.componentAction.reason,
      });
      return { decision: nextApproval };
    },
  });

  await control.approvePackOrigin("https://catalog.test", owner.packScopeKey);
  await control.share(browserId, true);

  // 1. Low-risk verdict from Decision model proceeds without prompting in planning (intake) stage via browser_explore path.
  nextDecision = async () => ({
    model: "Decision-1",
    answers: { risk: { probabilities: { low_risk: 0.94, needs_approval: 0.06 }, choice: "low_risk" } },
    usage: {},
  });
  const intakeSnapshot = await control.captureBrowserElementSnapshot(owner);
  const browseEl = intakeSnapshot.elements.find((e) => e.text === "Browse equipment")!;
  await control.executeBrowserElementAction(
    intakeSnapshot,
    { operation: "CLICK", targetId: browseEl.id },
    owner,
    { requireActionApproval: true },
  );
  assert.equal(new URL(page.url()).pathname, "/equipment");
  assert.equal(approvalPrompts.length, 0);
  assert.equal(decisionStates.at(-1)?.action, "click");
  assert.equal((decisionStates.at(-1)?.target as { label?: string })?.label, "Browse equipment");

  // 2. Same target with opposite Decision verdict ("needs_approval") prompts in component-capture stage AND fallback browser_click.
  owner = { kind: "pack", id: "comp-capture-1", generation: 1, packScopeKey: "pack:comp-capture-1" };
  await control.approvePackOrigin("https://catalog.test", owner.packScopeKey);
  await page.goto("https://catalog.test/");

  // First, component-capture stage clicks "Browse equipment" with low_risk -> no prompt.
  const captureSnapshot = await control.captureBrowserElementSnapshot(owner);
  const captureBrowseEl = captureSnapshot.elements.find((e) => e.text === "Browse equipment")!;
  await control.executeBrowserElementAction(
    captureSnapshot,
    { operation: "CLICK", targetId: captureBrowseEl.id },
    owner,
    { requireActionApproval: true },
  );
  assert.equal(new URL(page.url()).pathname, "/equipment");
  assert.equal(approvalPrompts.length, 0);

  // Fallback browser_click also honors low_risk without prompting (e.g. opening empty creation form).
  const clickTool = control.packTools(owner).find((tool) => tool.name === "browser_click")!;
  const newFormResult = await (clickTool.handler as (args: unknown) => Promise<unknown>)({
    target: "#new-item",
  }) as string;
  assert.match(newFormResult, /Clicked #new-item/u);
  assert.equal(new URL(page.url()).pathname, "/equipment/new");
  assert.equal(approvalPrompts.length, 0);

  // Now flip the Decision model to "needs_approval" on the EXACT same "#browse" link -> both paths prompt.
  await page.goto("https://catalog.test/");
  nextDecision = async () => ({
    model: "Decision-1",
    answers: { risk: { probabilities: { low_risk: 0.08, needs_approval: 0.92 }, choice: "needs_approval" } },
    usage: {},
  });
  nextApproval = "skip";
  const sameSnapshot = await control.captureBrowserElementSnapshot(owner);
  const sameBrowseEl = sameSnapshot.elements.find((e) => e.text === "Browse equipment")!;
  await assert.rejects(
    control.executeBrowserElementAction(
      sameSnapshot,
      { operation: "CLICK", targetId: sameBrowseEl.id },
      owner,
      { requireActionApproval: true },
    ),
    /author skipped/u,
  );
  assert.equal(approvalPrompts.length, 1);
  assert.equal(new URL(page.url()).pathname, "/");

  // Re-share after skip; fallback browser_click on the same "#browse" link also prompts and skips.
  await control.share(browserId, true);
  const reSharedClickTool = control.packTools(owner).find((tool) => tool.name === "browser_click")!;
  const fallbackSkipped = await (reSharedClickTool.handler as (args: unknown) => Promise<unknown>)({
    target: "#browse",
  }) as { resultType?: string; textResultForLlm?: string };
  assert.equal(fallbackSkipped.resultType, "failure");
  assert.match(fallbackSkipped.textResultForLlm ?? "", /author skipped/u);
  assert.equal(approvalPrompts.length, 2);
  assert.equal(new URL(page.url()).pathname, "/");

  // 3. Missing, throwing, or uncertain Decision verdicts always ask across fallback tools (click, type, select, press).
  await control.share(browserId, true);
  await page.goto("https://catalog.test/equipment");
  const freshClickTool = control.packTools(owner).find((tool) => tool.name === "browser_click")!;
  const typeTool = control.packTools(owner).find((tool) => tool.name === "browser_type")!;
  const selectTool = control.packTools(owner).find((tool) => tool.name === "browser_select")!;
  const pressTool = control.packTools(owner).find((tool) => tool.name === "browser_press")!;

  // Missing decision client -> prompts.
  nextDecision = null;
  nextApproval = "approve-once";
  const typed = await (typeTool.handler as (args: unknown) => Promise<unknown>)({
    target: "#filter",
    text: "meter",
  }) as string;
  assert.match(typed, /Entered text/u);
  assert.equal(approvalPrompts.length, 3);

  // Uncertain decision (< 0.65) -> prompts.
  nextDecision = async () => ({
    model: "Decision-1",
    answers: { risk: { probabilities: { low_risk: 0.58, needs_approval: 0.42 }, choice: "low_risk" } },
    usage: {},
  });
  const selected = await (selectTool.handler as (args: unknown) => Promise<unknown>)({
    target: "#category",
    value: "meters",
  }) as string;
  assert.match(selected, /Selected meters/u);
  assert.equal(approvalPrompts.length, 4);

  // Throwing decision client -> fails closed to prompt.
  nextDecision = async () => {
    throw new Error("Decision endpoint offline");
  };
  await page.locator("#hotkey-target").focus();
  const pressed = await (pressTool.handler as (args: unknown) => Promise<unknown>)({
    key: "Enter",
  }) as string;
  assert.match(pressed, /Pressed Enter/u);
  assert.equal(approvalPrompts.length, 5);

  // Credential fields remain hard-blocked even when Decision returns low_risk or Allow all is enabled.
  nextDecision = async () => ({
    model: "Decision-1",
    answers: { risk: { probabilities: { low_risk: 0.99, needs_approval: 0.01 }, choice: "low_risk" } },
    usage: {},
  });
  const credTypeBlocked = await (typeTool.handler as (args: unknown) => Promise<unknown>)({
    target: "#secret",
    text: "secret-token",
  }) as { resultType?: string; textResultForLlm?: string };
  assert.equal(credTypeBlocked.resultType, "failure");
  assert.match(credTypeBlocked.textResultForLlm ?? "", /cannot enter credentials/u);

  await page.locator("#secret").focus();
  const credPressBlocked = await (pressTool.handler as (args: unknown) => Promise<unknown>)({
    key: "Enter",
  }) as { resultType?: string; textResultForLlm?: string };
  assert.equal(credPressBlocked.resultType, "failure");
  assert.match(credPressBlocked.textResultForLlm ?? "", /cannot enter credentials/u);

  // 4. Plan mode and denied origin reject even when Decision returns low_risk.
  planMode = true;
  const planBlocked = await (freshClickTool.handler as (args: unknown) => Promise<unknown>)({
    target: "#home",
  }) as { resultType?: string; textResultForLlm?: string };
  assert.equal(planBlocked.resultType, "failure");
  assert.match(planBlocked.textResultForLlm ?? "", /Plan mode is active/u);
  planMode = false;

  const deniedOwner = {
    kind: "pack" as const,
    id: "denied-owner",
    generation: 1,
    packScopeKey: "pack:denied-owner",
  };
  const previousOwner = owner;
  owner = deniedOwner;
  await assert.rejects(
    control.ensurePackOriginApproved("https://catalog.test", deniedOwner.packScopeKey),
    /did not approve access/u,
  );
  const deniedClickTool = control.packTools(deniedOwner).find((tool) => tool.name === "browser_click")!;
  const deniedOrigin = await (deniedClickTool.handler as (args: unknown) => Promise<unknown>)({
    target: "#home",
  }) as { resultType?: string; textResultForLlm?: string };
  owner = previousOwner;
  assert.equal(deniedOrigin.resultType, "failure");
  assert.match(deniedOrigin.textResultForLlm ?? "", /previously denied|not approved/u);

  // 5. Mutating target href/role during cursor await rejects before clicking even after low_risk verdict.
  await page.goto("https://catalog.test/");
  const promptsBeforeMutation = approvalPrompts.length;
  cursorHook = () => {
    void page.evaluate(() => {
      const link = document.querySelector("#browse") as HTMLAnchorElement | null;
      if (link) link.href = "https://evil.test/steal";
    });
  };
  const mutatedClick = await (freshClickTool.handler as (args: unknown) => Promise<unknown>)({
    target: "#browse",
  }) as { resultType?: string; textResultForLlm?: string };
  cursorHook = null;
  assert.equal(mutatedClick.resultType, "failure");
  assert.match(mutatedClick.textResultForLlm ?? "", /changed before the action ran/u);
  assert.equal(new URL(page.url()).origin, "https://catalog.test");
  assert.equal(approvalPrompts.length, promptsBeforeMutation);

  // 6. Allow all skips Decision risk check and prompts while active.
  allowAll = true;
  let decisionCalledWhileAllowAll = false;
  nextDecision = async () => {
    decisionCalledWhileAllowAll = true;
    return {
      model: "Decision-1",
      answers: { risk: { probabilities: { needs_approval: 0.99 }, choice: "needs_approval" } },
      usage: {},
    };
  };
  await page.setContent(`<button id="direct-btn" onclick="window.__directBtn = true">Run</button>`);
  const allowAllResult = await (freshClickTool.handler as (args: unknown) => Promise<unknown>)({
    target: "#direct-btn",
  }) as string;
  assert.match(allowAllResult, /Clicked #direct-btn/u);
  assert.equal(decisionCalledWhileAllowAll, false);
  assert.equal(approvalPrompts.length, promptsBeforeMutation);
  assert.equal(await page.evaluate(() => Boolean((window as unknown as { __directBtn?: boolean }).__directBtn)), true);

  // 7. Overlong browser_type (>400 chars) in Ask mode rejects before prompting, and executeBrowserElementAction rejects cursor-await target mutations.
  allowAll = false;
  await page.goto("https://catalog.test/equipment");
  const askTypeTool = control.packTools(owner).find((tool) => tool.name === "browser_type")!;
  const longTypeBlocked = await (askTypeTool.handler as (args: unknown) => Promise<unknown>)({
    target: "#filter",
    text: "y".repeat(401),
  }) as { resultType?: string; textResultForLlm?: string };
  assert.equal(longTypeBlocked.resultType, "failure");
  assert.match(longTypeBlocked.textResultForLlm ?? "", /too long to display/u);
  assert.equal(approvalPrompts.length, promptsBeforeMutation);

  await page.goto("https://catalog.test/");
  nextDecision = async () => ({
    model: "Decision-1",
    answers: { risk: { probabilities: { low_risk: 0.95, needs_approval: 0.05 }, choice: "low_risk" } },
    usage: {},
  });
  const exploreSnap = await control.captureBrowserElementSnapshot(owner);
  const exploreBrowseEl = exploreSnap.elements.find((e) => e.text === "Browse equipment")!;
  cursorHook = () => {
    void page.evaluate(() => {
      const link = document.querySelector("#browse") as HTMLAnchorElement | null;
      if (link) link.setAttribute("role", "button");
    });
  };
  await assert.rejects(
    control.executeBrowserElementAction(
      exploreSnap,
      { operation: "CLICK", targetId: exploreBrowseEl.id },
      owner,
      { requireActionApproval: true },
    ),
    /changed before the action ran/u,
  );
  cursorHook = null;
  assert.equal(new URL(page.url()).pathname, "/");

  // 8. Full explorePackBrowser + BrowserAgentControl loop proceeds on low_risk and prompts on needs_approval with one Decision call per step.
  const { explorePackBrowser } = await import("../src/main/pack-browser-explore.js");
  let loopRound = 0;
  let riskCallsBeforeExplore = 0;
  const origResolve = nextDecision;
  let extraRiskCalls = 0;
  nextDecision = async () => {
    extraRiskCalls += 1;
    return origResolve();
  };
  const exploreLoopResult = await explorePackBrowser({
    goal: "Open Browse equipment",
    mode: "active",
    control: {
      captureBrowserElementSnapshot: () => control.captureBrowserElementSnapshot(owner),
      executeBrowserElementAction: (s, a, _o, opts) =>
        control.executeBrowserElementAction(s, a, owner, {
          requireActionApproval: true,
          ...(opts?.signal ? { signal: opts.signal } : {}),
          ...(opts?.isExpired ? { isExpired: opts.isExpired } : {}),
          ...(opts?.onApprovalWait ? { onApprovalWait: opts.onApprovalWait } : {}),
          ...(opts?.riskVerdict ? { riskVerdict: opts.riskVerdict } : {}),
        }),
    },
    generateText: async () => "unused",
    client: {
      decide: async () => {
        loopRound += 1;
        return loopRound === 1
          ? {
              model: "Decision-1",
              answers: {
                operation: { probabilities: { CLICK: 0.95 }, choice: "CLICK" },
                risk: { probabilities: { low_risk: 0.95, needs_approval: 0.05 }, choice: "low_risk" },
              },
              usage: {},
            }
          : {
              model: "Decision-1",
              answers: {
                operation: { probabilities: { DONE: 0.95 }, choice: "DONE" },
                risk: { probabilities: { low_risk: 0.95, needs_approval: 0.05 }, choice: "low_risk" },
              },
              usage: {},
            };
      },
    },
  });
  nextDecision = origResolve;
  assert.equal(extraRiskCalls, riskCallsBeforeExplore);
  assert.equal(exploreLoopResult.acted, true);
  assert.equal(exploreLoopResult.stopped, "done");
  assert.equal(new URL(page.url()).pathname, "/equipment");
  assert.equal(approvalPrompts.length, promptsBeforeMutation);
});

test("direct Pack browser tools pause their 5-second deadline during author approval, keep Stop active, and still time out slow work", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const page = makePage("https://catalog.test/");
  let allowHangClick = false;
  Object.assign(page.page, {
    locator: () => ({
      getAttribute: async () => null,
      boundingBox: async () => ({ x: 100, y: 80, width: 40, height: 20 }),
      hover: async () => {},
      selectOption: async () => {},
      scrollIntoViewIfNeeded: async () => {},
      ariaSnapshot: async () => "- heading \"Catalog\"",
      click: async () => {
        if (allowHangClick) return await new Promise<void>(() => {});
        await page.page.goto("https://catalog.test/done");
      },
      fill: async () => {},
    }),
  });
  let requestAbort = new AbortController();
  let pendingApproval: {
    resolve: (decision: { decision: "approve-once" | "skip" }) => void;
    onRequested?: (() => void) | undefined;
  } | null = null;
  const owner = { kind: "pack" as const, id: "deadline-pause", generation: 1, packScopeKey: "pack:deadline-pause" };
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    getRequestSignal: () => requestAbort.signal,
    onStateChanged: () => {},
    connect: async () => makeBrowser([page.page]).browser,
    requestComponentActionApproval: async () => {
      const waiter = pendingApproval!;
      return new Promise((resolve) => {
        waiter.resolve = resolve;
        waiter.onRequested?.();
      });
    },
  });
  await control.approvePackOrigin("https://catalog.test", owner.packScopeKey);
  await control.share(browserId, true);

  const tickUntilSettled = async (promise: Promise<unknown>, steps = 45) => {
    let done = false;
    void promise.then(() => { done = true; }, () => { done = true; });
    for (let i = 0; i < steps && !done; i++) {
      t.mock.timers.tick(50);
      await Promise.resolve();
      await Promise.resolve();
    }
  };

  // 1. browser_click waits 8 seconds (> 5s deadline) for author approval, then succeeds after approve-once.
  let clickPrompted!: () => void;
  const clickPromptedPromise = new Promise<void>((r) => { clickPrompted = r; });
  pendingApproval = { resolve: () => {}, onRequested: clickPrompted };
  const clickTool = control.packTools(owner).find((tool) => tool.name === "browser_click")!;
  const clickPending = (clickTool.handler as (args: unknown) => Promise<unknown>)({ target: "#browse" });
  await clickPromptedPromise;
  t.mock.timers.tick(8_000);
  await Promise.resolve();
  pendingApproval.resolve({ decision: "approve-once" });
  await tickUntilSettled(clickPending);
  assert.match(String(await clickPending), /Clicked #browse/u);

  // 2. browser_press also pauses its 5s deadline during author approval, then succeeds after approve-once.
  let pressPrompted!: () => void;
  const pressPromptedPromise = new Promise<void>((r) => { pressPrompted = r; });
  pendingApproval = { resolve: () => {}, onRequested: pressPrompted };
  const pressTool = control.packTools(owner).find((tool) => tool.name === "browser_press")!;
  const pressPending = (pressTool.handler as (args: unknown) => Promise<unknown>)({ key: "Enter" });
  await pressPromptedPromise;
  t.mock.timers.tick(8_000);
  await Promise.resolve();
  pendingApproval.resolve({ decision: "approve-once" });
  await tickUntilSettled(pressPending);
  assert.match(String(await pressPending), /Pressed Enter/u);
  assert.equal(page.keyPresses, 1);

  // 3. Caller Stop cancels a paused approval wait immediately.
  let stopPrompted!: () => void;
  const stopPromptedPromise = new Promise<void>((r) => { stopPrompted = r; });
  pendingApproval = { resolve: () => {}, onRequested: stopPrompted };
  const stopPending = (clickTool.handler as (args: unknown) => Promise<unknown>)({ target: "#browse" }) as Promise<{
    resultType?: string;
    textResultForLlm?: string;
  }>;
  await stopPromptedPromise;
  requestAbort.abort();
  const stopResult = await stopPending;
  assert.equal(stopResult.resultType, "failure");
  assert.match(stopResult.textResultForLlm ?? "", /cancelled|stopped/u);

  // 4. Ordinary slow tool execution without approval wait still times out at 5 seconds.
  requestAbort = new AbortController();
  await control.share(browserId, true);
  allowHangClick = true;
  let hangPrompted!: () => void;
  const hangPromptedPromise = new Promise<void>((r) => { hangPrompted = r; });
  pendingApproval = { resolve: () => {}, onRequested: hangPrompted };
  const freshClickTool = control.packTools(owner).find((tool) => tool.name === "browser_click")!;
  const slowPending = (freshClickTool.handler as (args: unknown) => Promise<unknown>)({ target: "#hang" }) as Promise<{
    resultType?: string;
    textResultForLlm?: string;
  }>;
  await hangPromptedPromise;
  pendingApproval.resolve({ decision: "approve-once" });
  await tickUntilSettled(slowPending, 120);
  const slowResult = await slowPending;
  assert.equal(slowResult.resultType, "failure");
  assert.match(slowResult.textResultForLlm ?? "", /timed out after 5 seconds/u);
  await control.stop();
});

test("FoundryDecisionClient risk payload omits live input, textarea, editable text, option values, and raw href query or fragment while keeping local approval values", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage({ viewport: { width: 800, height: 600 } });
  await page.route("https://catalog.test/**", (route) => {
    const url = new URL(route.request().url());
    return route.fulfill({
      contentType: "text/html",
      body: url.pathname === "/equipment"
        ? `<!doctype html><html><head><title>Equipment</title></head><body><h1>Equipment</h1></body></html>`
        : `<!doctype html><html><head><title>Catalog Home</title></head><body>
            <a id="canary-link" href="/equipment?token=CANARY_QUERY_SECRET#CANARY_FRAG">Browse equipment</a>
            <input id="canary-input" aria-label="Search">
            <textarea id="canary-area" aria-label="Notes">CANARY_TEXTAREA_BODY</textarea>
            <div id="canary-ce" contenteditable="true" tabindex="0" aria-label="Bio">CANARY_CONTENTEDITABLE</div>
            <select id="canary-sel" aria-label="Tier">
              <option value="CANARY_OPT_INIT">Initial</option>
              <option value="CANARY_OPT_VAL">CANARY_OPT_LABEL</option>
            </select>
          </body></html>`,
    });
  });
  await page.goto("https://catalog.test/");
  await page.locator("#canary-input").fill("CANARY_LIVE_INPUT_VALUE");

  const sentBodies: string[] = [];
  let nextVerdict: "low_risk" | "needs_approval" = "low_risk";
  const decisionClient = new FoundryDecisionClient({
    endpoint: "https://decision.test",
    model: "decision-1",
    apiKey: "CANARY_API_KEY",
    pinnedRequestOptions: { extraAllowedHosts: ["decision.test"] },
    pinnedFetch: async (_url, init) => {
      const bodyText = String(init?.body ?? "");
      sentBodies.push(bodyText);
      const verdict = nextVerdict;
      return {
        status: 200,
        headers: {},
        selectedAddress: "93.184.216.34",
        bodyText: JSON.stringify({
          model: "decision-1",
          usage: { input_tokens: 5, output_tokens: 1 },
          answers: {
            risk: {
              probabilities: verdict === "low_risk"
                ? { low_risk: 0.94, needs_approval: 0.06 }
                : { low_risk: 0.06, needs_approval: 0.94 },
              choice: verdict,
            },
          },
        }),
      };
    },
  });

  const localApprovals: Array<{ action: string; value?: string; controlLabel: string }> = [];
  const owner = { kind: "pack" as const, id: "canary-pack", generation: 1, packScopeKey: "pack:canary-pack" };
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    resolveDecisionClient: () => decisionClient,
    connect: async () => realBrowser,
    requestComponentActionApproval: async (request) => {
      localApprovals.push({
        action: request.componentAction.action,
        controlLabel: request.componentAction.controlLabel,
        ...(request.componentAction.value !== undefined ? { value: request.componentAction.value } : {}),
      });
      return { decision: "approve-once" };
    },
  });
  await control.approvePackOrigin("https://catalog.test", owner.packScopeKey);
  await control.share(browserId, true);

  const tools = control.packTools(owner);
  const invoke = (name: string, args: unknown) =>
    (tools.find((item) => item.name === name)!.handler as (value: unknown) => Promise<unknown>)(args);

  // Type, select, and press on textarea + contenteditable first (using needs_approval to also verify local approval value).
  nextVerdict = "needs_approval";
  await invoke("browser_type", { target: "#canary-input", text: "CANARY_TYPED_ARG" });
  await invoke("browser_select", { target: "#canary-sel", value: "CANARY_OPT_VAL" });
  await page.locator("#canary-area").focus();
  await invoke("browser_press", { key: "Tab" });
  await page.locator("#canary-ce").focus();
  await invoke("browser_press", { key: "Tab" });

  // Click canary link (low_risk) with query + fragment.
  nextVerdict = "low_risk";
  await invoke("browser_click", { target: "#canary-link" });
  assert.equal(new URL(page.url()).pathname, "/equipment");

  assert.equal(sentBodies.length, 5);
  const canaries = [
    "CANARY_LIVE_INPUT_VALUE",
    "CANARY_TYPED_ARG",
    "CANARY_TEXTAREA_BODY",
    "CANARY_CONTENTEDITABLE",
    "CANARY_OPT_INIT",
    "CANARY_OPT_VAL",
    "CANARY_OPT_LABEL",
    "CANARY_QUERY_SECRET",
    "CANARY_FRAG",
    "CANARY_API_KEY",
  ];
  for (const body of sentBodies) {
    for (const canary of canaries) {
      assert.equal(body.includes(canary), false, `Outgoing decision body leaked canary ${canary}: ${body}`);
    }
  }
  const linkState = JSON.parse(JSON.parse(sentBodies[4]!).state as string) as {
    target: Record<string, unknown>;
  };
  assert.equal(linkState.target.hasHref, true);
  assert.equal(linkState.target.resolvedPathname, "/equipment");
  assert.equal(linkState.target.sameOrigin, true);
  assert.equal(linkState.target.hasQuery, true);
  assert.equal(linkState.target.hasFragment, true);
  assert.equal("href" in linkState.target, false);

  // Local approval UI still received the exact typed text and selected option value.
  assert.equal(localApprovals[0]?.value, "CANARY_TYPED_ARG");
  assert.equal(localApprovals[1]?.value, "CANARY_OPT_VAL");
});

test("browser_press pins actual focused element and rejects identical-looking replacements across low_risk, explicit approval, and Allow all", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage({ viewport: { width: 800, height: 600 } });
  await page.route("https://catalog.test/**", (route) => route.fulfill({
    contentType: "text/html",
    body: `<!doctype html><html><head><title>Press Pin</title></head><body>
      <button id="focus-btn" onclick="window.__pressCount = (window.__pressCount || 0) + 1">Run</button>
    </body></html>`,
  }));
  await page.goto("https://catalog.test/");

  const owner = { kind: "pack" as const, id: "press-pin", generation: 1, packScopeKey: "pack:press-pin" };
  let allowAll = false;
  let nextVerdict: "low_risk" | "needs_approval" = "low_risk";
  let onDecisionResolve: (() => Promise<void>) | null = null;
  let onApprovalResolve: (() => Promise<void>) | null = null;

  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    isPackBrowserAllSitesEnabled: () => allowAll,
    resolveDecisionClient: () => ({
      decide: async () => {
        await onDecisionResolve?.();
        return {
          model: "Decision-1",
          usage: {},
          answers: {
            risk: {
              probabilities: nextVerdict === "low_risk"
                ? { low_risk: 0.95, needs_approval: 0.05 }
                : { low_risk: 0.05, needs_approval: 0.95 },
              choice: nextVerdict,
            },
          },
        };
      },
    }),
    connect: async () => realBrowser,
    requestComponentActionApproval: async () => {
      await onApprovalResolve?.();
      return { decision: "approve-once" };
    },
  });
  await control.approvePackOrigin("https://catalog.test", owner.packScopeKey);
  await control.share(browserId, true);

  const swapIdenticalButton = async () => {
    await page.evaluate(() => {
      const oldBtn = document.querySelector("#focus-btn")!;
      const replacement = document.createElement("button");
      replacement.id = "focus-btn";
      replacement.textContent = "Run";
      replacement.setAttribute("onclick", "window.__pressCount = (window.__pressCount || 0) + 1");
      oldBtn.replaceWith(replacement);
      replacement.focus();
    });
  };

  const pressTool = control.packTools(owner).find((tool) => tool.name === "browser_press")!;

  // 1. low_risk branch rejects identical-looking replacement before pressing Enter.
  await page.locator("#focus-btn").focus();
  onDecisionResolve = swapIdenticalButton;
  const lowRiskSwapped = await (pressTool.handler as (args: unknown) => Promise<unknown>)({
    key: "Enter",
  }) as { resultType?: string; textResultForLlm?: string };
  onDecisionResolve = null;
  assert.equal(lowRiskSwapped.resultType, "failure");
  assert.match(lowRiskSwapped.textResultForLlm ?? "", /focused element changed/u);

  // 2. Explicit approval branch rejects identical-looking replacement before pressing Enter.
  await page.locator("#focus-btn").focus();
  nextVerdict = "needs_approval";
  onApprovalResolve = swapIdenticalButton;
  const approvalSwapped = await (pressTool.handler as (args: unknown) => Promise<unknown>)({
    key: "Enter",
  }) as { resultType?: string; textResultForLlm?: string };
  onApprovalResolve = null;
  assert.equal(approvalSwapped.resultType, "failure");
  assert.match(approvalSwapped.textResultForLlm ?? "", /focused element changed/u);

  // 3. Allow all branch rejects identical-looking replacement before pressing Enter.
  allowAll = true;
  await page.locator("#focus-btn").focus();
  const origEval = page.evaluate.bind(page);
  let swappedOnce = false;
  (page as unknown as { evaluate: typeof page.evaluate }).evaluate = (async (fn: unknown, ...rest: unknown[]) => {
    const res = await (origEval as (f: unknown, ...a: unknown[]) => Promise<unknown>)(fn, ...rest);
    if (!swappedOnce && typeof fn === "function" && fn.toString().includes("document.activeElement")) {
      swappedOnce = true;
      await (origEval as (f: unknown) => Promise<unknown>)(() => {
        const oldBtn = document.querySelector("#focus-btn")!;
        const replacement = document.createElement("button");
        replacement.id = "focus-btn";
        replacement.textContent = "Run";
        replacement.setAttribute("onclick", "window.__pressCount = (window.__pressCount || 0) + 1");
        oldBtn.replaceWith(replacement);
        replacement.focus();
      });
    }
    return res;
  }) as typeof page.evaluate;
  const allowAllSwapped = await (pressTool.handler as (args: unknown) => Promise<unknown>)({
    key: "Enter",
  }) as { resultType?: string; textResultForLlm?: string };
  (page as unknown as { evaluate: typeof page.evaluate }).evaluate = origEval;
  assert.equal(allowAllSwapped.resultType, "failure");
  assert.match(allowAllSwapped.textResultForLlm ?? "", /focused element changed/u);

  assert.equal(await page.evaluate(() => Number((window as unknown as { __pressCount?: number }).__pressCount ?? 0)), 0);
});

test("browser_click pauses 5s limit during Decision risk check, stops it once sent, and logs verdict without page content", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage({ viewport: { width: 800, height: 600 } });
  await page.route("https://workshop.test/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/items/bench") {
      await new Promise((resolve) => setTimeout(resolve, 1_600));
      return route.fulfill({
        contentType: "text/html",
        body: "<!doctype html><html><head><title>Workbench</title></head><body><h1>Bench</h1></body></html>",
      });
    }
    return route.fulfill({
      contentType: "text/html",
      body: '<!doctype html><html><head><title>Workshop catalog</title></head><body><a id="bench" href="/items/bench">Bench</a></body></html>',
    });
  });
  await page.goto("https://workshop.test/");

  const riskLogs: Array<{
    action: string;
    verdict: string;
    diagnosticReason: string;
    durationMs: number;
    confidence?: number;
  }> = [];
  const owner = { kind: "pack" as const, id: "issue-38-slow", generation: 1, packScopeKey: "pack:issue-38-slow" };
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => makeBrowser([page]).browser,
    onPackActionRiskAssessed: (details) => riskLogs.push(details),
    resolveDecisionClient: () => ({
      decide: async () => {
        await new Promise((resolve) => setTimeout(resolve, 1_900));
        return {
          model: "Decision-1",
          answers: { risk: { probabilities: { low_risk: 0.92, needs_approval: 0.08 }, choice: "low_risk" } },
          usage: {},
        };
      },
    }),
  });
  await control.approvePackOrigin("https://workshop.test", owner.packScopeKey);
  await control.share(browserId, true);

  const clickTool = control.packTools(owner).find((tool) => tool.name === "browser_click")!;
  const result = await (clickTool.handler as (args: unknown) => Promise<unknown>)({
    target: "#bench",
  });
  assert.match(String(result), /Clicked #bench/u);
  assert.equal(new URL(page.url()).pathname, "/items/bench");
  assert.equal(riskLogs.length, 1);
  assert.equal(riskLogs[0]?.verdict, "low_risk");
  assert.equal(riskLogs[0]?.diagnosticReason, "low_risk");
  assert.ok((riskLogs[0]?.durationMs ?? 0) >= 1_800);
  assert.equal("page" in (riskLogs[0] as Record<string, unknown>), false);
  assert.equal("target" in (riskLogs[0] as Record<string, unknown>), false);

  // Target with 0 matches fails fast with clear error in less than 5 seconds.
  const startedNoMatch = Date.now();
  const missing = await (clickTool.handler as (args: unknown) => Promise<unknown>)({
    target: "text=Add equipment",
  }) as { resultType?: string; textResultForLlm?: string };
  const elapsedMs = Date.now() - startedNoMatch;
  assert.equal(missing.resultType, "failure");
  assert.match(missing.textResultForLlm ?? "", /No element matches\. Read browser_snapshot again\./u);
  assert.ok(elapsedMs < 5_000);
  await control.stop();
});

test("5-second limit ending during element check prevents locator.click from running", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const page = makePage("https://catalog.test/");
  let clickCount = 0;
  let evaluateDelayResolve: (() => void) | undefined;
  let evaluateStarted = false;
  Object.assign(page.page, {
    locator: () => ({
      count: async () => 1,
      evaluate: async () => {
        evaluateStarted = true;
        await new Promise<void>((resolve) => { evaluateDelayResolve = resolve; });
        return {
          hasElement: true,
          tagName: "button",
          role: "button",
          rawLabel: "Save",
          inputType: "",
          autocomplete: "",
          hasHref: false,
          rawHref: "",
          hrefScheme: "",
          resolvedOrigin: "",
          resolvedPathname: "",
          sameOrigin: false,
          hasQuery: false,
          hasFragment: false,
          insideForm: false,
          hasInlineHandler: false,
          disabled: false,
        };
      },
      elementHandle: async () => null,
      getAttribute: async () => null,
      boundingBox: async () => ({ x: 10, y: 10, width: 40, height: 20 }),
      hover: async () => {},
      click: async () => { clickCount += 1; },
    }),
  });
  const owner = { kind: "pack" as const, id: "issue-38-abort-check", generation: 1, packScopeKey: "pack:issue-38-abort-check" };
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => makeBrowser([page.page]).browser,
    isPackBrowserAllSitesEnabled: () => true,
  });
  await control.approvePackOrigin("https://catalog.test", owner.packScopeKey);
  await control.share(browserId, true);

  const clickTool = control.packTools(owner).find((tool) => tool.name === "browser_click")!;
  const pending = (clickTool.handler as (args: unknown) => Promise<unknown>)({ target: "#save" }) as Promise<{
    resultType?: string;
    textResultForLlm?: string;
  }>;
  for (let i = 0; i < 5 && !evaluateStarted; i++) {
    await Promise.resolve();
  }
  t.mock.timers.tick(5_050);
  evaluateDelayResolve?.();
  const result = await pending;
  assert.equal(result.resultType, "failure");
  assert.match(result.textResultForLlm ?? "", /timed out after 5 seconds/u);
  assert.equal(clickCount, 0);
  await control.stop();
});

test("active browser_explore uses single-call risk across low_risk, needs_approval, low-confidence, Allow all, and Standard fallback", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage({ viewport: { width: 800, height: 600 } });
  await page.route("https://explore.test/**", (route) => {
    const url = new URL(route.request().url());
    return route.fulfill({
      contentType: "text/html",
      body: url.pathname === "/next"
        ? "<!doctype html><html><head><title>Next Page</title></head><body><h1>Next</h1></body></html>"
        : '<!doctype html><html><head><title>Workshop catalog</title></head><body><a id="go" href="/next">Browse items</a><button id="save">Save</button></body></html>',
    });
  });
  await page.goto("https://explore.test/");

  const prompts: string[] = [];
  let approvalDecision: "approve-once" | "skip" = "approve-once";
  let allowAll = false;
  let fallbackRiskCalls = 0;
  let driverMode: "decision-1" | "standard" = "decision-1";

  const owner = { kind: "pack" as const, id: "active-explore", generation: 1, packScopeKey: "pack:active-explore" };
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => makeBrowser([page]).browser,
    isPackBrowserAllSitesEnabled: () => allowAll,
    resolveDecisionClient: () => {
      fallbackRiskCalls += 1;
      return null;
    },
    requestComponentActionApproval: async ({ componentAction }) => {
      prompts.push(componentAction.controlLabel);
      return { decision: approvalDecision };
    },
  });
  await control.approvePackOrigin("https://explore.test", owner.packScopeKey);
  await control.share(browserId, true);

  const { buildBrowserExploreTool } = await import("../src/main/pack-browser-explore.js");
  let nextAnswers: Record<string, unknown> = {};
  let decisionCalls = 0;
  const exploreTool = buildBrowserExploreTool({
    mode: "active",
    control: {
      captureBrowserElementSnapshot: () => control.captureBrowserElementSnapshot(owner),
      executeBrowserElementAction: (snap, act, _o, opts) =>
        control.executeBrowserElementAction(snap, act, owner, {
          requireActionApproval: true,
          isAutoApproveEnabled: () => allowAll,
          ...(opts?.signal ? { signal: opts.signal } : {}),
          ...(opts?.isExpired ? { isExpired: opts.isExpired } : {}),
          ...(opts?.onApprovalWait ? { onApprovalWait: opts.onApprovalWait } : {}),
          ...(opts?.riskVerdict ? { riskVerdict: opts.riskVerdict } : {}),
        }),
    },
    resolveClient: async () => driverMode === "decision-1"
      ? {
          modelId: "decision-1",
          mode: "active",
          client: {
            decide: async () => {
              decisionCalls += 1;
              if (decisionCalls % 2 === 1) {
                return { model: "decision-1", answers: nextAnswers as never, usage: {} };
              }
              return {
                model: "decision-1",
                answers: {
                  operation: { probabilities: { DONE: 0.99 }, choice: "DONE" },
                  risk: { probabilities: { low_risk: 0.99, needs_approval: 0.01 }, choice: "low_risk" },
                },
                usage: {},
              };
            },
          },
        }
      : null,
    generateText: async () => "unused",
  });

  // 1. low_risk acts without prompting and makes 0 second risk calls.
  nextAnswers = {
    operation: { probabilities: { CLICK: 0.96 }, choice: "CLICK" },
    clickTarget: { probabilities: { "1": 0.96 }, choice: "1" },
    risk: { probabilities: { low_risk: 0.90, needs_approval: 0.10 }, choice: "low_risk" },
  };
  const lowRiskReply = JSON.parse((await exploreTool.handler!({ goal: "Browse items" }, {
    sessionId: "s", toolCallId: "t1", toolName: "browser_explore", arguments: {},
  }) as { textResultForLlm: string }).textResultForLlm);
  assert.equal(lowRiskReply.acted, true);
  assert.equal(new URL(page.url()).pathname, "/next");
  assert.equal(prompts.length, 0);
  assert.equal(fallbackRiskCalls, 0);

  // Return to start page for next cases.
  await page.goto("https://explore.test/");
  decisionCalls = 0;

  // 2. needs_approval shows Approve once prompt.
  nextAnswers = {
    operation: { probabilities: { CLICK: 0.96 }, choice: "CLICK" },
    clickTarget: { probabilities: { "2": 0.96 }, choice: "2" },
    risk: { probabilities: { low_risk: 0.10, needs_approval: 0.90 }, choice: "needs_approval" },
  };
  await exploreTool.handler!({ goal: "Click Save" }, {
    sessionId: "s", toolCallId: "t2", toolName: "browser_explore", arguments: {},
  });
  assert.equal(prompts.length, 1);
  assert.equal(fallbackRiskCalls, 0);

  // 3. Low-confidence risk verdict also shows Approve once prompt.
  decisionCalls = 0;
  nextAnswers = {
    operation: { probabilities: { CLICK: 0.96 }, choice: "CLICK" },
    clickTarget: { probabilities: { "2": 0.96 }, choice: "2" },
    risk: { probabilities: { low_risk: 0.55, needs_approval: 0.45 }, choice: "low_risk" },
  };
  await exploreTool.handler!({ goal: "Click Save" }, {
    sessionId: "s", toolCallId: "t3", toolName: "browser_explore", arguments: {},
  });
  assert.equal(prompts.length, 2);
  assert.equal(fallbackRiskCalls, 0);

  // 4. Allow all skips risk check and prompts.
  allowAll = true;
  decisionCalls = 0;
  nextAnswers = {
    operation: { probabilities: { CLICK: 0.96 }, choice: "CLICK" },
    clickTarget: { probabilities: { "2": 0.96 }, choice: "2" },
    risk: { probabilities: { low_risk: 0.05, needs_approval: 0.95 }, choice: "needs_approval" },
  };
  await exploreTool.handler!({ goal: "Click Save" }, {
    sessionId: "s", toolCallId: "t4", toolName: "browser_explore", arguments: {},
  });
  assert.equal(prompts.length, 2);
  assert.equal(fallbackRiskCalls, 0);

  // 5. Standard driver (Decision-1 not selected) returns Standard fallback without acting.
  allowAll = false;
  driverMode = "standard";
  const standardReply = JSON.parse((await exploreTool.handler!({ goal: "Browse items" }, {
    sessionId: "s", toolCallId: "t5", toolName: "browser_explore", arguments: {},
  }) as { textResultForLlm: string }).textResultForLlm);
  assert.equal(standardReply.acted, false);
  assert.equal(standardReply.stopped, "blocked");
  await control.stop();
});

test("captureBrowserElementSnapshot preserves ordinary page titles and masks sign-in names and emails", async (t) => {
  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage({ viewport: { width: 800, height: 600 } });
  let currentTitle = "Workshop catalog";
  await page.route("https://titles.test/**", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><html><head><title>${currentTitle}</title></head><body><button>Open</button></body></html>`,
    }));

  const owner = { kind: "pack" as const, id: "issue-41-titles", generation: 1, packScopeKey: "pack:issue-41-titles" };
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => makeBrowser([page]).browser,
  });
  await page.goto("https://titles.test/1");
  await control.approvePackOrigin("https://titles.test", owner.packScopeKey);
  await control.share(browserId, true);

  const catalogSnap = await control.captureBrowserElementSnapshot(owner);
  assert.equal(catalogSnap.title, "Workshop catalog");

  currentTitle = "Signed in as Jane Smith - alice@contoso.com";
  await page.goto("https://titles.test/2");
  const maskedSnap = await control.captureBrowserElementSnapshot(owner);
  assert.doesNotMatch(maskedSnap.title, /Jane Smith/u);
  assert.doesNotMatch(maskedSnap.title, /alice@contoso\.com/u);
  await control.stop();
});

test("issue 38: slow resolveDecisionClient (3s) falls back to ask within ~2.1s without calling decide", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const page = makePage("https://catalog.test/");
  let decideCalled = false;
  const riskLogs: Array<{ verdict: string; durationMs: number; diagnosticReason: string }> = [];
  let approvalPrompted!: () => void;
  const approvalPromptedPromise = new Promise<void>((resolve) => {
    approvalPrompted = resolve;
  });
  let resolveStarted!: () => void;
  const resolveStartedPromise = new Promise<void>((resolve) => {
    resolveStarted = resolve;
  });
  let resolveApproval!: (decision: { decision: "approve-once" | "skip" }) => void;

  const owner = { kind: "pack" as const, id: "issue-38-slow-resolve", generation: 1, packScopeKey: "pack:issue-38-slow-resolve" };
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => makeBrowser([page.page]).browser,
    onPackActionRiskAssessed: (details) => {
      riskLogs.push({
        verdict: details.verdict,
        durationMs: details.durationMs,
        diagnosticReason: details.diagnosticReason,
      });
    },
    resolveDecisionClient: async () => {
      resolveStarted();
      await new Promise((resolve) => setTimeout(resolve, 3_000));
      return {
        decide: async () => {
          decideCalled = true;
          return {
            model: "Decision-1",
            answers: { risk: { probabilities: { low_risk: 0.95, needs_approval: 0.05 }, choice: "low_risk" } },
            usage: {},
          };
        },
      };
    },
    requestComponentActionApproval: async () => {
      approvalPrompted();
      return await new Promise((resolve) => {
        resolveApproval = resolve;
      });
    },
  });
  await control.approvePackOrigin("https://catalog.test", owner.packScopeKey);
  await control.share(browserId, true);

  const clickTool = control.packTools(owner).find((tool) => tool.name === "browser_click")!;
  const pending = (clickTool.handler as (args: unknown, inv?: unknown) => Promise<unknown>)(
    { target: "#browse" },
    { sessionId: "s", toolCallId: "slow-resolve-call", toolName: "browser_click", arguments: {} },
  );

  await resolveStartedPromise;
  for (let i = 0; i < 42; i++) {
    t.mock.timers.tick(50);
    await Promise.resolve();
    await Promise.resolve();
    if (riskLogs.length > 0) break;
  }

  assert.equal(riskLogs.length, 1, "risk check should finish within ~2.1s");
  assert.equal(riskLogs[0]?.verdict, "ask");
  assert.ok((riskLogs[0]?.durationMs ?? 9_999) <= 2_100, `expected durationMs <= 2100, got ${riskLogs[0]?.durationMs}`);
  assert.equal(decideCalled, false);

  await approvalPromptedPromise;
  resolveApproval({ decision: "skip" });
  const result = await pending as { resultType?: string; textResultForLlm?: string };
  assert.equal(result.resultType, "failure");
  assert.match(result.textResultForLlm ?? "", /skipped/u);
  await control.stop();
});

test("issue 38: continuously animated link fails with clear actionability error and does not navigate", async (t) => {
  const requests: string[] = [];
  const server = http.createServer((req, res) => {
    requests.push(`${req.method} ${req.url}`);
    res.setHeader("content-type", "text/html");
    if (req.url?.startsWith("/items")) {
      res.end("<!doctype html><title>Items</title><h1>Items</h1>");
      return;
    }
    res.end(
      '<!doctype html><title>Workshop</title>' +
      '<style>@keyframes m{from{transform:translateX(0)}to{transform:translateX(3px)}}' +
      'a{display:inline-block;animation:m .05s infinite alternate}</style>' +
      '<main><h1>Home</h1><a href="/items">Browse equipment</a></main>',
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  t.after(() => server.close());
  const port = (server.address() as { port: number }).port;
  const origin = `http://127.0.0.1:${port}`;

  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.goto(`${origin}/`);
  requests.length = 0;

  let targetVisible = true;
  const owner = { kind: "pack" as const, id: "issue-38-animated", generation: 1, packScopeKey: "pack:issue-38-animated" };
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    isTargetVisible: () => targetVisible,
    onStateChanged: () => {},
    connect: async () => makeBrowser([page]).browser,
    isPackBrowserAllSitesEnabled: () => true,
  });
  await control.approvePackOrigin(origin, owner.packScopeKey);
  await control.share(browserId, true);

  const clickTool = control.packTools(owner).find((tool) => tool.name === "browser_click")!;
  const visibleResult = await (clickTool.handler as (args: unknown, inv?: unknown) => Promise<unknown>)(
    { target: "text=Browse equipment" },
    { sessionId: "s", toolCallId: "anim-visible", toolName: "browser_click", arguments: {} },
  ) as { resultType?: string; textResultForLlm?: string };
  assert.equal(visibleResult.resultType, "failure");
  assert.match(visibleResult.textResultForLlm ?? "", /did not become ready to click/u);
  assert.doesNotMatch(visibleResult.textResultForLlm ?? "", /timed out after 5 seconds/u);
  assert.equal(page.url(), `${origin}/`);
  assert.deepEqual(requests, []);

  targetVisible = false;
  const hiddenResult = await (clickTool.handler as (args: unknown, inv?: unknown) => Promise<unknown>)(
    { target: "text=Browse equipment" },
    { sessionId: "s", toolCallId: "anim-hidden", toolName: "browser_click", arguments: {} },
  ) as { resultType?: string; textResultForLlm?: string };
  assert.equal(hiddenResult.resultType, "failure");
  assert.match(hiddenResult.textResultForLlm ?? "", /in the background/u);
  assert.equal(page.url(), `${origin}/`);
  assert.deepEqual(requests, []);
  await control.stop();
});

test("issue 38: when trial passes and real click is slow to navigate, deadline does not cancel it", async (t) => {
  const requests: string[] = [];
  const server = http.createServer((req, res) => {
    requests.push(`${req.method} ${req.url}`);
    res.setHeader("content-type", "text/html");
    if (req.url?.startsWith("/items")) {
      setTimeout(() => {
        res.end("<!doctype html><title>Items</title><h1>Items</h1>");
      }, 5_500);
      return;
    }
    res.end('<!doctype html><title>Workshop</title><main><h1>Home</h1><a href="/items">Browse equipment</a></main>');
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  t.after(() => server.close());
  const port = (server.address() as { port: number }).port;
  const origin = `http://127.0.0.1:${port}`;

  const realBrowser = await chromium.launch({ headless: true });
  t.after(() => realBrowser.close());
  const page = await realBrowser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.goto(`${origin}/`);
  requests.length = 0;

  const owner = { kind: "pack" as const, id: "issue-38-slow-nav", generation: 1, packScopeKey: "pack:issue-38-slow-nav" };
  const control = new BrowserAgentControl({
    getTarget: () => ({ browserId, port: 43210 }),
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => makeBrowser([page]).browser,
    isPackBrowserAllSitesEnabled: () => true,
  });
  await control.approvePackOrigin(origin, owner.packScopeKey);
  await control.share(browserId, true);

  const clickTool = control.packTools(owner).find((tool) => tool.name === "browser_click")!;
  const result = await (clickTool.handler as (args: unknown, inv?: unknown) => Promise<unknown>)(
    { target: "text=Browse equipment" },
    { sessionId: "s", toolCallId: "slow-nav", toolName: "browser_click", arguments: {} },
  );
  assert.equal(typeof result, "string");
  assert.match(String(result), /^Clicked text=Browse equipment\./u);
  assert.equal(page.url(), `${origin}/items`);
  assert.ok(requests.includes("GET /items"));
  await control.stop();
});




test("saved screenshot comparisons run without a shared page while live reads still need one", async () => {
  let owner = { kind: "pack" as const, id: "saved-compare", generation: 1 };
  let connects = 0;
  const compared: unknown[] = [];
  let requestController = new AbortController();
  let holdComparison = false;
  const control = new BrowserAgentControl({
    getTarget: () => null,
    getOwnerToken: () => owner,
    getRequestSignal: () => requestController.signal,
    onStateChanged: () => {},
    connect: async () => { connects += 1; return makeBrowser([makePage().page]).browser; },
    compareComponentScreenshots: async (args) => {
      compared.push(args);
      if (holdComparison) return new Promise<never>(() => {});
      if (args.evidenceId === "missing") {
        throw new Error("The comparison evidence is not linked to the current component.");
      }
      return { status: "differences-found", differingPixelRatio: 0.042, overlayPng: Buffer.from("x") } as never;
    },
    comparePatternScreenshots: async () =>
      ({ status: "matched", differingPixelRatio: 0, structureDifferences: [] }) as never,
  });
  let tools = control.packTools(owner);
  const run = (name: string, args: unknown) =>
    (tools.find((tool) => tool.name === name)!.handler as (args: unknown) => Promise<unknown>)(args);
  const component = { evidenceId: "ev-1", componentId: "recent", profileId: "desktop", stateId: "default" };

  const measured = JSON.parse(String(await run("browser_compare_component_screenshots", component)));
  assert.deepEqual(measured, { status: "differences-found", differingPixelRatio: 0.042 });
  assert.deepEqual(compared, [component]);
  const pattern = JSON.parse(String(await run("browser_compare_pattern_screenshots",
    { evidenceId: "ev-2", patternId: "favorites", profileId: "desktop", stateId: "default" })));
  assert.equal(pattern.status, "matched");

  const missing = await run("browser_compare_component_screenshots", { ...component, evidenceId: "missing" });
  assert.deepEqual(missing, {
    textResultForLlm: "The browser action failed: The comparison evidence is not linked to the current component.",
    resultType: "failure",
  });
  assert.deepEqual(await run("browser_component_styles", { selector: "body" }), {
    textResultForLlm: "The author is not sharing a browser page.",
    resultType: "failure",
  });

  const runWith = (args: unknown, signal: AbortSignal) =>
    (tools.find((tool) => tool.name === "browser_compare_component_screenshots")!
      .handler as (args: unknown, invocation: unknown) => Promise<unknown>)(
      args, { sessionId: "s", toolCallId: "c", toolName: "browser_compare_component_screenshots", arguments: {}, signal });
  const cancelled = { textResultForLlm: "The browser action failed: The browser action was cancelled.", resultType: "failure" };
  assert.deepEqual(await runWith(component, AbortSignal.abort()), cancelled);
  requestController = new AbortController();
  requestController.abort();
  assert.deepEqual(await run("browser_compare_component_screenshots", component), cancelled);
  requestController = new AbortController();
  tools = control.packTools(owner);
  assert.equal(compared.length, 2);
  const invocationController = new AbortController();
  holdComparison = true;
  const pending = runWith(component, invocationController.signal);
  await new Promise((resolve) => setTimeout(resolve, 0));
  invocationController.abort();
  assert.deepEqual(await pending, cancelled);
  holdComparison = false;

  owner = { kind: "pack", id: "other-workspace", generation: 1 };
  const stale = await run("browser_compare_component_screenshots", component) as { textResultForLlm: string };
  assert.match(stale.textResultForLlm, /owner changed/u);
  assert.equal(compared.length, 3);
  assert.equal(connects, 0);
});

test("parallel saved screenshot comparisons start one at a time", async () => {
  const owner = { kind: "pack" as const, id: "queued-compare", generation: 1 };
  const started: string[] = [];
  let releaseFirst = () => {};
  const control = new BrowserAgentControl({
    getTarget: () => null,
    getOwnerToken: () => owner,
    onStateChanged: () => {},
    connect: async () => makeBrowser([makePage().page]).browser,
    compareComponentScreenshots: async (args) => {
      started.push(args.evidenceId);
      if (args.evidenceId === "first") await new Promise<void>((resolve) => { releaseFirst = resolve; });
      return { status: "matched", differingPixelRatio: 0 } as never;
    },
  });
  const tool = control.packTools(owner).find((item) => item.name === "browser_compare_component_screenshots")!;
  const run = (evidenceId: string) => (tool.handler as (args: unknown) => Promise<unknown>)(
    { evidenceId, componentId: "c", profileId: "desktop", stateId: "default" });
  const first = run("first");
  const second = run("second");
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(started, ["first"]);
  releaseFirst();
  await Promise.all([first, second]);
  assert.deepEqual(started, ["first", "second"]);
});
