import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import * as ts from "typescript";

type MockElement = {
  textContent: string;
  hidden: boolean;
  disabled: boolean;
  className: string;
  children: MockElement[];
  attributes: Map<string, string>;
  styleValues: Map<string, string>;
  focusCount: number;
  parentElement: { getBoundingClientRect(): LayoutBounds } | null;
  getBoundingClientRect(): LayoutBounds;
  classList: { toggle(name: string, force?: boolean): void; contains(name: string): boolean };
  style: {
    left: string;
    top: string;
    maxWidth: string;
    maxHeight: string;
    setProperty(name: string, value: string): void;
  };
  append(...items: MockElement[]): void;
  replaceChildren(...items: MockElement[]): void;
  setAttribute(name: string, value: string): void;
  focus(): void;
};

type LayoutBounds = { left: number; right: number; top: number; bottom: number; width: number; height: number };

type TestContext = Record<string, unknown> & {
  copilotUsagePopover: MockElement;
  copilotUsageButton: MockElement;
  copilotUsageCloseButton: MockElement;
};

type TestFunction = (...args: unknown[]) => unknown;

function mockElement(textContent = ""): MockElement {
  const element: MockElement = {
    textContent,
    hidden: false,
    disabled: false,
    className: "",
    children: [],
    attributes: new Map(),
    styleValues: new Map(),
    focusCount: 0,
    parentElement: null,
    getBoundingClientRect: () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }),
    classList: (() => {
      const names = new Set<string>();
      return {
        toggle(name: string, force?: boolean) {
          if (force ?? !names.has(name)) names.add(name);
          else names.delete(name);
        },
        contains: (name: string) => names.has(name),
      };
    })(),
    style: {
      left: "",
      top: "",
      maxWidth: "",
      maxHeight: "",
      setProperty(name, value) {
        element.styleValues.set(name, value);
      }
    },
    append(...items) {
      element.children.push(...items);
    },
    replaceChildren(...items) {
      element.children = [...items];
    },
    setAttribute(name, value) {
      element.attributes.set(name, value);
    },
    focus() {
      element.focusCount += 1;
    }
  };
  return element;
}

function textContent(element: MockElement): string {
  return element.textContent + element.children.map(textContent).join("");
}

function loadFunction(source: string, name: string, context: TestContext): TestFunction {
  const file = ts.createSourceFile("renderer.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = file.statements.find((statement) =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === name
  );
  assert.ok(declaration && ts.isFunctionDeclaration(declaration), `Expected function ${name}.`);
  const javascript = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  runInNewContext(`${javascript}\nglobalThis.__rendererFunction = ${name};`, context);
  return context.__rendererFunction as TestFunction;
}

async function readRendererSource(): Promise<string> {
  return readFile(path.join(process.cwd(), "src", "renderer", "index.ts"), "utf8");
}

test("premium request ring has a clear hit area and focus ring", async () => {
  const styles = await readFile(path.join(process.cwd(), "src", "renderer", "styles.css"), "utf8");
  assert.match(styles, /\.chat-composer \.copilot-usage-trigger,\s*\.director-composer \.copilot-usage-trigger\s*\{[^}]*width:\s*var\(--size280\);[^}]*border:\s*0;[^}]*background:\s*transparent;/s);
  assert.match(styles, /\.chat-composer \.copilot-usage-trigger:focus-visible,\s*\.director-composer \.copilot-usage-trigger:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--colorFocusRing\)/s);
});

test("usage ring and unknown state use the light neutral track", async () => {
  const styles = await readFile(path.join(process.cwd(), "src", "renderer", "styles.css"), "utf8");
  const ring = styles.match(/\.copilot-usage-ring\s*\{([^}]*)\}/)?.[1] ?? "";
  const unknown = styles.match(/\.copilot-usage-ring\.is-unknown\s*\{([^}]*)\}/)?.[1] ?? "";

  assert.match(ring, /var\(--colorNeutralStroke2\)\s+0/);
  assert.match(unknown, /background:\s*var\(--colorNeutralStroke2\)/);
});

test("Settings Copilot card shows checking state and the reported account identity", async () => {
  const source = await readRendererSource();
  const status = mockElement();
  const spinner = mockElement();
  const retry = mockElement();
  const account = mockElement();
  const readyMark = mockElement();
  const context = {
    copilotStatusMessage: "Checking stored Copilot sign-in and available models.",
    copilotStatusIsError: false,
    checkingCopilot: true,
    copilotReady: false,
    copilotAccountIdentity: undefined,
    copilotStatus: status,
    copilotCheckingSpinner: spinner,
    checkCopilotButton: retry,
    copilotAccount: account,
    copilotReadyMark: readyMark
  } as unknown as TestContext;
  const render = loadFunction(source, "renderCopilotConnectionCard", context);

  render();
  assert.match(source, /id="copilot-card-mark"/);
  assert.equal(status.textContent, "Checking stored Copilot sign-in and available models.");
  assert.equal(status.attributes.get("aria-busy"), "true");
  assert.equal(spinner.hidden, false);
  assert.equal(retry.hidden, true);
  assert.equal(account.hidden, true);
  assert.equal(readyMark.hidden, true);

  Object.assign(context, {
    copilotStatusMessage: "No selectable Copilot models are available.",
    copilotStatusIsError: true,
    checkingCopilot: false,
    copilotReady: false,
    copilotAccountIdentity: { login: "alice", host: "https://github.com" }
  });
  render();
  assert.equal(status.attributes.get("aria-busy"), "false");
  assert.equal(spinner.hidden, true);
  assert.equal(retry.hidden, false);
  assert.equal(account.hidden, false);
  assert.equal(account.textContent, "Provided by the GitHub account @alice on https://github.com.");

  Object.assign(context, {
    copilotStatusIsError: false,
    copilotReady: true,
    copilotAccountIdentity: undefined
  });
  render();
  assert.equal(readyMark.hidden, false);
  assert.equal(account.textContent, "Stored Copilot sign-in is ready.");

  Object.assign(context, { copilotAccountIdentity: { login: "alice" } });
  render();
  assert.equal(account.textContent, "Provided by the GitHub account @alice.");
  Object.assign(context, { copilotAccountIdentity: { host: "https://github.example" } });
  render();
  assert.equal(account.textContent, "Provided by the GitHub account on https://github.example.");
});

test("Copilot usage shows only premium requests in the ring and popover", async () => {
  const source = await readRendererSource();
  const ring = mockElement();
  const button = mockElement();
  const status = mockElement();
  const lastChecked = mockElement();
  const buckets = mockElement();
  const usage = {
    state: "available",
    message: "Copilot account usage is available.",
    checkedAt: "2026-11-06T12:00:00.000Z",
    generation: 1,
    accountEpoch: 0,
    source: "account-quota",
    buckets: [
      {
        name: "Chat",
        unlimited: true,
        entitlementRequests: null,
        usedRequests: null,
        remainingPercentage: null,
        overage: null,
        usageAllowedWithExhaustedQuota: null,
        overageAllowedWithExhaustedQuota: null
      },
      {
        name: "Premium Interactions",
        unlimited: false,
        entitlementRequests: 300,
        usedRequests: 279,
        remainingPercentage: 7,
        overage: 0,
        usageAllowedWithExhaustedQuota: null,
        overageAllowedWithExhaustedQuota: null,
        resetDate: "2026-12-01T00:00:00.000Z"
      }
    ]
  };
  const context = {
    copilotUsage: usage,
    copilotUsageRing: ring,
    copilotUsageButton: button,
    copilotUsageStatus: status,
    copilotUsageLastChecked: lastChecked,
    copilotUsageRefreshButton: mockElement(),
    copilotUsageRefreshing: false,
    copilotUsageRefreshError: "",
    copilotUsageBuckets: buckets,
    document: {
      createElement: () => mockElement(),
      createTextNode: (text: string) => mockElement(text)
    }
  } as unknown as TestContext;
  context.premiumQuotaBucket = loadFunction(source, "premiumQuotaBucket", context);
  context.premiumUsedPercentage = loadFunction(source, "premiumUsedPercentage", context);
  context.renderPremiumUsage = loadFunction(source, "renderPremiumUsage", context);
  const render = loadFunction(source, "renderCopilotUsage", context);

  render();
  assert.equal(status.hidden, true);
  assert.equal(button.attributes.get("aria-label"), "Premium requests: 93% used. Open details.");
  assert.equal(ring.styleValues.get("--copilot-usage-used"), "93%");
  assert.equal(ring.classList.contains("is-high"), true);
  assert.equal(lastChecked.hidden, false);
  const rendered = buckets.children.map(textContent).join("\n");
  assert.match(rendered, /93% used/);
  assert.match(rendered, /279 of 300 requests used/);
  assert.match(rendered, /Resets /);
  assert.doesNotMatch(rendered, /Chat|Unlimited/);

  usage.buckets = [usage.buckets[0]!];
  render();
  assert.equal(status.textContent, "This account does not report premium requests.");
  assert.equal(button.attributes.get("aria-label"), "Premium requests: not available. Open details.");
  assert.equal(ring.classList.contains("is-unknown"), true);
  assert.equal(buckets.children.length, 0);

  assert.match(source, /id="copilot-usage-button"[^>]*data-native-button/);
  assert.match(source, /id="copilot-usage-close"[^>]*data-native-button/);
  assert.match(source, /id="copilot-usage-refresh"[^>]*data-native-button/);
  assert.match(source, /<div class="chat-composer-trailing-controls">[\s\S]*class="copilot-usage-control"[\s\S]*id="chat-microphone"/);
  assert.match(source, /trailingControls\.append\(copilotUsageControl\)[\s\S]*trailingControls\.append\(chatMicrophoneHost\)/);
  assert.match(source, /chatComposerTrailingControls\.append\(\s*copilotUsageControl,\s*chatMicrophoneHost,\s*chatSendButtonHost,\s*\)/);
  assert.doesNotMatch(source, /chatComposerTrailingControls\.append\(chatMicrophone, chatSendButton\)/);
  assert.match(source, /function renderChatPanel\(\): void \{[\s\S]*renderPackChatToolStatus\(\);\s*renderCopilotUsage\(\);/);
  assert.match(source, /async function sendReviewedPackChat\([\s\S]*finally \{[\s\S]*refreshCopilotUsage\(true\)/);
  assert.match(source, /async function sendReviewedPackIntake\([\s\S]*finally \{[\s\S]*refreshCopilotUsage\(true\)/);
  assert.match(source, /renderCopilotUsage\(\);\s*renderVoiceControllerUi\(\)/);
});
test("usage popover returns focus and refreshes stale data on open", async () => {
  const source = await readRendererSource();
  const popover = mockElement();
  popover.hidden = true;
  const button = mockElement();
  const closeButton = mockElement();
  const usage = { checkedAt: new Date(Date.now() - 61_000).toISOString() };
  let refreshes = 0;
  let positions = 0;
  const context = {
    copilotUsagePopover: popover,
    copilotUsageButton: button,
    copilotUsageCloseButton: closeButton,
    copilotUsage: usage,
    renderCopilotUsage() {},
    positionCopilotUsagePopover: () => { positions += 1; },
    refreshCopilotUsage: async (refresh: boolean) => {
      assert.equal(refresh, true);
      refreshes += 1;
    }
  } as unknown as TestContext;
  const open = loadFunction(source, "openCopilotUsage", context);
  context.closeCopilotUsage = loadFunction(source, "closeCopilotUsage", context);
  const close = context.closeCopilotUsage as TestFunction;
  const keydown = loadFunction(source, "handleCopilotUsageKeydown", context);

  open();
  await Promise.resolve();
  assert.equal(popover.hidden, false);
  assert.equal(button.attributes.get("aria-expanded"), "true");
  assert.equal(closeButton.focusCount, 1);
  assert.equal(positions, 1);
  assert.equal(refreshes, 1);

  let prevented = false;
  keydown({ key: "Escape", preventDefault: () => { prevented = true; } } as never);
  assert.equal(prevented, true);
  assert.equal(popover.hidden, true);
  assert.equal(button.attributes.get("aria-expanded"), "false");
  assert.equal(button.focusCount, 1);

  usage.checkedAt = new Date().toISOString();
  open();
  await Promise.resolve();
  assert.equal(refreshes, 1, "recent data must not trigger an automatic refresh");
  close();
  assert.equal(popover.hidden, true);
});

test("usage popover clamps to the chat panel and opens below when there is more room", async () => {
  const source = await readRendererSource();
  const panelBounds = { left: 20, right: 320, top: 20, bottom: 400, width: 300, height: 380 };
  const controlBounds = { left: 260, right: 300, top: 30, bottom: 58, width: 40, height: 28 };
  let buttonBounds = { left: 260, right: 300, top: 30, bottom: 58, width: 40, height: 28 };
  const panel = mockElement();
  panel.getBoundingClientRect = () => panelBounds;
  const button = mockElement();
  button.getBoundingClientRect = () => buttonBounds;
  const popover = mockElement();
  popover.parentElement = { getBoundingClientRect: () => controlBounds };
  popover.getBoundingClientRect = () => ({
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    width: Math.min(360, Number.parseFloat(popover.style.maxWidth) || 360),
    height: Math.min(240, Number.parseFloat(popover.style.maxHeight) || 240)
  });

  const context = {
    copilotUsagePopover: popover,
    copilotUsageButton: button,
    chatPanel: panel,
    window: { innerWidth: 1000, innerHeight: 800 },
    getComputedStyle: () => ({ getPropertyValue: () => "8px" })
  } as unknown as TestContext;
  const position = loadFunction(source, "positionCopilotUsagePopover", context);

  position();

  assert.equal(popover.style.maxWidth, "284px");
  assert.equal(controlBounds.left + Number.parseFloat(popover.style.left), 28);
  assert.equal(controlBounds.top + Number.parseFloat(popover.style.top), 66);

  buttonBounds = { left: 260, right: 300, top: 340, bottom: 368, width: 40, height: 28 };
  position();
  assert.equal(controlBounds.top + Number.parseFloat(popover.style.top), 92);
});

test("usage popover uses the full Director pane instead of the short composer", async () => {
  const source = await readRendererSource();
  const directorPane = mockElement();
  directorPane.getBoundingClientRect = () => ({
    left: 20, right: 620, top: 20, bottom: 620, width: 600, height: 600
  });
  const control = mockElement();
  control.getBoundingClientRect = () => ({
    left: 500, right: 540, top: 480, bottom: 508, width: 40, height: 28
  });
  const popover = mockElement();
  popover.parentElement = control;
  popover.getBoundingClientRect = () => ({
    left: 0, right: 0, top: 0, bottom: 0,
    width: Math.min(360, Number.parseFloat(popover.style.maxWidth) || 360),
    height: Math.min(240, Number.parseFloat(popover.style.maxHeight) || 240)
  });
  (popover as MockElement & { closest: (selector: string) => MockElement }).closest = (selector: string) =>
    selector === ".director-thread-pane, .chat-panel" ? directorPane : popover;
  const button = mockElement();
  button.getBoundingClientRect = control.getBoundingClientRect;
  const position = loadFunction(source, "positionCopilotUsagePopover", {
    copilotUsagePopover: popover,
    copilotUsageButton: button,
    chatPanel: mockElement(),
    window: { innerWidth: 1000, innerHeight: 800 },
    getComputedStyle: () => ({ getPropertyValue: () => "8px" })
  } as unknown as TestContext);

  position();

  assert.equal(popover.style.maxHeight, "444px");
  assert.equal(Number.parseFloat(popover.style.maxWidth), 584);
});

test("usage refresh shows checking and ignores old responses, failures, and account epochs", async () => {
  const source = await readRendererSource();
  const pendingResponse = <T>() => {
    let resolve!: (value: T) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<T>((settle, fail) => {
      resolve = settle;
      reject = fail;
    });
    return { promise, resolve, reject };
  };
  const oldResponse = pendingResponse<Record<string, unknown>>();
  const oldFailure = pendingResponse<Record<string, unknown>>();
  const newestResponse = pendingResponse<Record<string, unknown>>();
  const requests = [oldResponse.promise, oldFailure.promise, newestResponse.promise];
  const ring = mockElement();
  const button = mockElement();
  const status = mockElement();
  const refreshButton = mockElement();
  const buckets = mockElement();
  const context = {
    copilotUsage: {
      state: "available",
      message: "Earlier result.",
      buckets: [],
      generation: 1,
      accountEpoch: 0,
      source: "account-quota",
      ring: { name: "Chat", usedPercentage: 10 }
    },
    copilotUsageGeneration: 1,
    copilotUsageAccountEpoch: 0,
    copilotUsageRequestGeneration: 0,
    copilotUsageRefreshing: false,
    copilotUsageRefreshError: "",
    copilotUsageRing: ring,
    copilotUsageButton: button,
    copilotUsageStatus: status,
    copilotUsageLastChecked: mockElement(),
    copilotUsageRefreshButton: refreshButton,
    copilotUsageBuckets: buckets,
    repositionCopilotUsageIfOpen() {},
    window: {
      demoCreator: {
        getCopilotUsage: () => requests.shift() ?? Promise.resolve({
          state: "unavailable",
          message: "No usage.",
          buckets: [],
          generation: 3,
          accountEpoch: 0,
          source: "none"
        })
      }
    }
  } as unknown as TestContext;
  const render = loadFunction(source, "renderCopilotUsage", context);
  context.renderCopilotUsage = render;
  context.premiumQuotaBucket = loadFunction(source, "premiumQuotaBucket", context);
  context.premiumUsedPercentage = loadFunction(source, "premiumUsedPercentage", context);
  context.renderPremiumUsage = loadFunction(source, "renderPremiumUsage", context);
  context.isCurrentCopilotUsageSnapshot = loadFunction(source, "isCurrentCopilotUsageSnapshot", context);
  const refresh = loadFunction(source, "refreshCopilotUsage", context);

  const olderResponse = refresh(true) as Promise<void>;
  assert.equal(status.textContent, "Checking premium requests.");
  assert.equal(refreshButton.disabled, true);
  assert.equal(ring.classList.contains("is-unknown"), true);
  const olderFailure = refresh(true) as Promise<void>;
  const newest = refresh(true) as Promise<void>;
  newestResponse.resolve({
    state: "available",
    message: "Newest result.",
    buckets: [],
    generation: 4,
    accountEpoch: 1,
    source: "account-quota",
    ring: { name: "Chat", usedPercentage: 35 }
  });
  await newest;
  oldResponse.resolve({
    state: "available",
    message: "Old available result.",
    buckets: [],
    generation: 2,
    accountEpoch: 0,
    source: "account-quota"
  });
  oldFailure.reject(new Error("Old refresh failed."));
  await Promise.all([olderResponse, olderFailure]);
  assert.equal((context.copilotUsage as { message: string }).message, "Newest result.");
  assert.equal(status.textContent, "This account does not report premium requests.");

  const staleAccount = refresh(true) as Promise<void>;
  await staleAccount;
  assert.equal((context.copilotUsage as { message: string }).message, "Newest result.");
  assert.match(status.textContent, /newer Copilot usage result/i);
  assert.equal(ring.classList.contains("is-unknown"), true);
});
