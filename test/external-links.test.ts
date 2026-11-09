import assert from "node:assert/strict";
import test from "node:test";
import type { IpcMain, IpcMainInvokeEvent } from "electron";
import { registerExternalLinks } from "../src/main/external-links.js";

test("external Markdown links require a trusted caller and explicit credential-free HTTP(S)", async () => {
  let handler!: (event: IpcMainInvokeEvent, url: unknown) => Promise<void>;
  let trusted = true;
  const opened: string[] = [];
  registerExternalLinks({
    handle: (channel: string, callback: unknown) => {
      assert.equal(channel, "external:open-url");
      handler = callback as typeof handler;
    }
  } as Pick<IpcMain, "handle">, () => {
    if (!trusted) throw new Error("Untrusted window.");
  }, async (url) => { opened.push(url); });
  const event = {} as IpcMainInvokeEvent;
  for (const url of ["https://example.test/guide#step", "http://localhost:3000/demo"]) await handler(event, url);
  assert.deepEqual(opened, ["https://example.test/guide#step", "http://localhost:3000/demo"]);
  for (const value of ["javascript:alert(1)", "file:///C:/private", "data:text/html,test",
    "https://user:password@example.test", "https://user@example.test", "https://example.test\\path",
    "https://example.test\n", "/relative", "", null, "https://example.test/" + "x".repeat(4096)]) {
    await assert.rejects(() => handler(event, value));
  }
  trusted = false;
  await assert.rejects(() => handler(event, "https://example.test"), /Untrusted/);
  assert.equal(opened.length, 2);
});

test("external links validate before permission and never open after denial or owner change", async () => {
  let handler!: (event: IpcMainInvokeEvent, url: unknown) => Promise<void>;
  let trusted = true;
  let deny = true;
  const targets: string[] = [];
  const opened: string[] = [];
  registerExternalLinks({
    handle: (_channel: string, callback: unknown) => { handler = callback as typeof handler; }
  } as Pick<IpcMain, "handle">, () => {
    if (!trusted) throw new Error("Untrusted window.");
  }, async (url) => { opened.push(url); }, async (origin) => {
    targets.push(origin);
    if (deny) throw new Error("Permission denied.");
    trusted = false;
  });
  const event = {} as IpcMainInvokeEvent;
  await assert.rejects(() => handler(event, "file:///C:/private"));
  assert.deepEqual(targets, []);
  await assert.rejects(() => handler(event, "https://example.test/a?token=private"), /Permission denied/);
  assert.deepEqual(targets, ["https://example.test"]);
  deny = false;
  await assert.rejects(() => handler(event, "https://example.test"), /Untrusted/);
  assert.deepEqual(opened, []);
});
