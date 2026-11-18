import assert from "node:assert/strict";
import test from "node:test";
import type { IpcMain, IpcMainInvokeEvent } from "electron";
import {
  reviewScriptClipboardChannel,
  type ReviewScriptPayload
} from "../src/shared/ipc.js";
import { isTrustedAppWindow } from "../src/main/trusted-app-window.js";
import {
  formatReviewScript,
  registerReviewScriptClipboardHandler
} from "../src/main/review-script-clipboard.js";

type InvokeHandler = (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<unknown>;

const payload: ReviewScriptPayload = {
  projectName: "Launch & Learn",
  editionName: "Wide 🧭",
  cues: [
    {
      narration: "First line\nSecond <line>",
      actions: [
        { kind: "click", target: "Start button", summary: "Click it" },
        { kind: "type", summary: "" },
        { kind: "select", target: " \t ", summary: "Choose an option" },
        { kind: "scroll", target: "List\nbottom", summary: "Scroll down" },
        { kind: "altTab", summary: "Switch window" },
        { kind: "zoom", summary: "Zoom in" },
        { kind: "hover", summary: "Show help" },
        { kind: "hold", summary: "Hold the key" }
      ]
    },
    { narration: "", actions: [] },
    { narration: "Last cue", actions: [{ kind: "click", summary: "" }] }
  ]
};

function createHarness(clipboard: {
  write?: (data: { html: string; text: string }) => void;
  writeText: (text: string) => void;
  readText?: () => string;
}) {
  const handlers = new Map<string, InvokeHandler>();
  const ipcMain = {
    handle: (channel: string, handler: InvokeHandler) => handlers.set(channel, handler)
  } as unknown as Pick<IpcMain, "handle">;
  const mainFrame = { url: "file:///app/index.html" };
  const trustedWindow = {
    webContents: {
      mainFrame,
      getURL: () => "file:///app/index.html"
    }
  };
  const trustedEvent = {
    sender: trustedWindow.webContents,
    senderFrame: mainFrame
  } as unknown as IpcMainInvokeEvent;
  const untrustedEvent = {
    sender: {},
    senderFrame: mainFrame
  } as unknown as IpcMainInvokeEvent;
  registerReviewScriptClipboardHandler(
    ipcMain,
    (event) => {
      if (!isTrustedAppWindow(event, trustedWindow)) {
        throw new Error("This operation is only available to the Demo Creator window.");
      }
    },
    clipboard
  );
  const handler = handlers.get(reviewScriptClipboardChannel);
  assert.ok(handler, `Missing handler for ${reviewScriptClipboardChannel}`);
  return { handler, trustedEvent, untrustedEvent };
}

test("review script formatter preserves the full reading order and action labels", () => {
  const result = formatReviewScript(payload);
  assert.equal(result.text, [
    "Launch & Learn",
    "Edition: Wide 🧭",
    "",
    "Cue 1",
    "Narration",
    "First line",
    "Second <line>",
    "",
    "Planned actions",
    "Action 1",
    "Action type: Click",
    "Target: Start button",
    "Action summary: Click it",
    "",
    "Action 2",
    "Action type: Type",
    "Action summary: (empty)",
    "",
    "Action 3",
    "Action type: Select",
    "Action summary: Choose an option",
    "",
    "Action 4",
    "Action type: Scroll",
    "Target: List",
    "bottom",
    "Action summary: Scroll down",
    "",
    "Action 5",
    "Action type: AltTab",
    "Action summary: Switch window",
    "",
    "Action 6",
    "Action type: Zoom",
    "Action summary: Zoom in",
    "",
    "Action 7",
    "Action type: Hover",
    "Action summary: Show help",
    "",
    "Action 8",
    "Action type: Hold",
    "Action summary: Hold the key",
    "",
    "Cue 2",
    "Narration",
    "(empty)",
    "",
    "Planned actions",
    "No planned actions.",
    "",
    "Cue 3",
    "Narration",
    "Last cue",
    "",
    "Planned actions",
    "Action 1",
    "Action type: Click",
    "Action summary: (empty)"
  ].join("\n"));
  assert.equal(result.html, [
    "<h1>Launch &amp; Learn</h1>",
    "<p><strong>Edition:</strong> Wide 🧭</p>",
    "<h2>Cue 1</h2>",
    "<p><strong>Narration</strong></p>",
    "<p>First line<br>Second &lt;line&gt;</p>",
    "<p><strong>Planned actions</strong></p>",
    "<ol>",
    "<li><p><strong>Action type:</strong> Click</p><p><strong>Target:</strong> Start button</p><p><strong>Action summary:</strong> Click it</p></li>",
    "<li><p><strong>Action type:</strong> Type</p><p><strong>Action summary:</strong> (empty)</p></li>",
    "<li><p><strong>Action type:</strong> Select</p><p><strong>Action summary:</strong> Choose an option</p></li>",
    "<li><p><strong>Action type:</strong> Scroll</p><p><strong>Target:</strong> List<br>bottom</p><p><strong>Action summary:</strong> Scroll down</p></li>",
    "<li><p><strong>Action type:</strong> AltTab</p><p><strong>Action summary:</strong> Switch window</p></li>",
    "<li><p><strong>Action type:</strong> Zoom</p><p><strong>Action summary:</strong> Zoom in</p></li>",
    "<li><p><strong>Action type:</strong> Hover</p><p><strong>Action summary:</strong> Show help</p></li>",
    "<li><p><strong>Action type:</strong> Hold</p><p><strong>Action summary:</strong> Hold the key</p></li>",
    "</ol>",
    "<h2>Cue 2</h2>",
    "<p><strong>Narration</strong></p>",
    "<p>(empty)</p>",
    "<p><strong>Planned actions</strong></p>",
    "<p>No planned actions.</p>",
    "<h2>Cue 3</h2>",
    "<p><strong>Narration</strong></p>",
    "<p>Last cue</p>",
    "<p><strong>Planned actions</strong></p>",
    "<ol>",
    "<li><p><strong>Action type:</strong> Click</p><p><strong>Action summary:</strong> (empty)</p></li>",
    "</ol>"
  ].join(""));
});

test("review script formatter escapes authored markup and keeps URLs as literal text", () => {
  const hostile = {
    projectName: `<img src="pixel.png" onerror="run()"> & '`,
    editionName: "",
    cues: [{
      narration: "<script>run()</script>\n<a href=\"https://example.test\">literal</a>",
      actions: [{
        kind: "type",
        target: "https://example.test/?q=\"&x=1",
        summary: "<svg onload='run()'>"
      }]
    }]
  };
  const result = formatReviewScript(hostile);
  assert.match(result.text, /<img src="pixel\.png" onerror="run\(\)"> & '/);
  assert.match(result.text, /Target: https:\/\/example\.test\/\?q="&x=1/);
  assert.match(result.html, /&lt;img src=&quot;pixel\.png&quot; onerror=&quot;run\(\)&quot;&gt; &amp; &#39;/);
  assert.match(result.html, /&lt;script&gt;run\(\)&lt;\/script&gt;<br>&lt;a href=&quot;https:\/\/example\.test&quot;&gt;literal&lt;\/a&gt;/);
  assert.match(result.html, /<p><strong>Target:<\/strong> https:\/\/example\.test\/\?q=&quot;&amp;x=1<\/p>/);
  assert.doesNotMatch(result.html, /<(?:script|img|svg|a)\b/i);
  const tags = result.html.match(/<\/?[a-z][^>]*>/gi) ?? [];
  assert.ok(tags.every((tag) => /^<\/?(?:h1|h2|p|strong|ol|li|br)>$/i.test(tag)), tags.join("\n"));
});

test("review script formatter shows empty names and rejects empty or expanded payloads", () => {
  const emptyNames = formatReviewScript({
    projectName: "",
    editionName: "",
    cues: [{ narration: "", actions: [] }]
  });
  assert.match(emptyNames.text, /^\(empty\)\nEdition: \(empty\)/);
  assert.match(emptyNames.html, /^<h1>\(empty\)<\/h1><p><strong>Edition:<\/strong> \(empty\)<\/p>/);
  assert.throws(() => formatReviewScript({ ...payload, cues: [] }), /unavailable or invalid/);
  assert.throws(() => formatReviewScript({ ...payload, internalId: "hidden" }), /unavailable or invalid/);
  assert.throws(() => formatReviewScript({
    ...payload,
    cues: [{ ...payload.cues[0]!, id: "cue-id" }]
  }), /unavailable or invalid/);
  assert.throws(() => formatReviewScript({
    ...payload,
    cues: [{ ...payload.cues[0]!, actions: [{ ...payload.cues[0]!.actions[0]!, componentRef: "hidden" }] }]
  }), /unavailable or invalid/);
  assert.throws(() => formatReviewScript({
    ...payload,
    cues: [{ narration: "Draft", actions: [{ kind: "launch", summary: "Not allowed" }] }]
  }), /unavailable or invalid/);
});

test("review script IPC writes both formats once for a trusted caller", async () => {
  const writes: unknown[] = [];
  const { handler, trustedEvent } = createHarness({
    write: (data) => writes.push(["formatted", data]),
    writeText: (text) => writes.push(["plain", text])
  });
  const result = await handler(trustedEvent, payload);
  const expected = formatReviewScript(payload);
  assert.deepEqual(result, { kind: "formatted" });
  assert.deepEqual(writes, [["formatted", expected]]);
});

test("review script IPC falls back once and reports a double failure", async () => {
  const writes: unknown[] = [];
  const { handler, trustedEvent } = createHarness({
    write: async () => {
      writes.push(["formatted"]);
      throw new Error("Formatted clipboard write failed.");
    },
    writeText: (text) => writes.push(["plain", text])
  });
  assert.deepEqual(await handler(trustedEvent, payload), { kind: "plain" });
  assert.deepEqual(writes, [["formatted"], ["plain", formatReviewScript(payload).text]]);

  const failures: string[] = [];
  const failed = createHarness({
    write: async () => {
      failures.push("formatted");
      throw new Error("Formatted clipboard write failed.");
    },
    writeText: async () => {
      failures.push("plain");
      throw new Error("Plain clipboard write failed.");
    }
  });
  await assert.rejects(() => failed.handler(failed.trustedEvent, payload), /Plain clipboard write failed/);
  assert.deepEqual(failures, ["formatted", "plain"]);
});

test("review script IPC uses plain text when formatted writing is unavailable", async () => {
  const writes: unknown[] = [];
  const { handler, trustedEvent } = createHarness({
    writeText: (text) => writes.push(text)
  });
  assert.deepEqual(await handler(trustedEvent, payload), { kind: "plain" });
  assert.deepEqual(writes, [formatReviewScript(payload).text]);
});

test("review script IPC rejects untrusted, empty, and malformed input before clipboard writes", async () => {
  let writeCount = 0;
  let readCount = 0;
  const { handler, trustedEvent, untrustedEvent } = createHarness({
    write: () => { writeCount++; },
    writeText: () => { writeCount++; },
    readText: () => {
      readCount++;
      throw new Error("Review copy must not read the clipboard.");
    }
  });
  await assert.rejects(
    () => handler(untrustedEvent, payload),
    /only available to the Demo Creator window/
  );
  await assert.rejects(() => handler(trustedEvent, { ...payload, cues: [] }), /unavailable or invalid/);
  await assert.rejects(
    () => handler(trustedEvent, { ...payload, projectName: "Name", accountToken: "hidden" }),
    /unavailable or invalid/
  );
  assert.equal(writeCount, 0);
  assert.equal(readCount, 0);
});
