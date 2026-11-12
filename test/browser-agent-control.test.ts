import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import type { Browser, Page } from "playwright-core";
import type { IpcMainInvokeEvent } from "electron";
import { BrowserAgentControl } from "../src/main/browser-agent-control.js";
import { registerBrowserAgentIpc } from "../src/main/browser-agent-ipc.js";
import { browserAgentChannels } from "../src/shared/browser-agent.js";

const browserId = "e6312725-7228-4a2d-bcb9-8485808d8432";
const secondBrowserId = "920d4ba9-8db9-4af4-89cb-273c65be6597";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => { resolve = settle; });
  return { promise, resolve };
}

function makePage(initialUrl = "https://example.test/") {
  let address = initialUrl;
  let closed = false;
  let clicks = 0;
  let fills = 0;
  let keyPresses = 0;
  let scrolls = 0;
  let navigations = 0;
  let inputType: string | null = null;
  let autocomplete: string | null = null;
  const page = {
    url: () => address,
    isClosed: () => closed,
    close: () => { closed = true; },
    title: async () => "Example",
    locator: () => ({
      getAttribute: async (name: string) => name === "type" ? inputType : name === "autocomplete" ? autocomplete : null,
      ariaSnapshot: async () => "- heading \"Example\"",
      click: async () => { clicks += 1; },
      fill: async () => { fills += 1; }
    }),
    keyboard: { press: async () => { keyPresses += 1; } },
    mouse: { wheel: async () => { scrolls += 1; } },
    goto: async (url: string) => { navigations += 1; address = url; }
  } as unknown as Page;
  return {
    page,
    get address() { return address; },
    set address(value: string) { address = value; },
    setField(type: string | null, autocompleteValue: string | null = null) {
      inputType = type;
      autocomplete = autocompleteValue;
    },
    close: () => { closed = true; },
    get clicks() { return clicks; },
    get fills() { return fills; },
    get keyPresses() { return keyPresses; },
    get scrolls() { return scrolls; },
    get navigations() { return navigations; }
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

test("browser tools are absent until the author shares a valid single web page", async () => {
  const page = makePage();
  const browser = makeBrowser([page.page]);
  const { control } = makeControl({ onConnect: async () => browser.browser });
  assert.deepEqual(control.tools(), []);
  await control.share(browserId, true);
  assert.equal(control.state().sharing, true);
  assert.equal(control.tools().length, 6);
  await control.share(browserId, false);
  assert.equal(control.state().sharing, false);
  assert.equal(browser.closeCount, 1);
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
  await assert.rejects(control.share(browserId, true), /more than one page/);
  assert.equal(control.state().sharing, false);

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
    await assert.rejects(
      invoke(browserAgentChannels.share, trustedSender, secondBrowserId, false),
      /no longer current/
    );
    assert.equal(control.state().browserId, browserId);
    await invoke(browserAgentChannels.share, trustedSender, browserId, false);
    assert.equal(cancelCount, 1);
    assert.equal(browser.closeCount, 1);
  } finally {
    dispose();
    assert.equal(handlers.size, 0);
  }
});
