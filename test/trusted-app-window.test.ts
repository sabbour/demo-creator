import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { isTrustedAppWindow } from "../src/main/trusted-app-window.js";

test("trusted IPC requires the app window, its main frame, and the current URL", () => {
  const mainFrame = { url: "file:///app/index.html" };
  const window = {
    webContents: {
      mainFrame,
      getURL: () => "file:///app/index.html"
    }
  };
  const trusted = {
    sender: window.webContents,
    senderFrame: mainFrame
  };

  assert.equal(isTrustedAppWindow(trusted, window), true);
  assert.equal(isTrustedAppWindow({ ...trusted, sender: {} }, window), false);
  assert.equal(isTrustedAppWindow({ ...trusted, senderFrame: { url: "https://example.test" } }, window), false);
  assert.equal(isTrustedAppWindow({ ...trusted, senderFrame: null }, window), false);
  assert.equal(isTrustedAppWindow(trusted, null), false);
});

test("window close cancels navigation with the retained webContents", async () => {
  const source = await readFile("src/main/index.ts", "utf8");
  const closeHandler = source.split('window.on("closed", () => {')[1]?.split("\n  });")[0];
  assert.ok(closeHandler);
  assert.match(source, /const windowContents = window\.webContents;/);
  assert.match(closeHandler, /sdkCanvasNavigationBroker\.cancelWindow\(windowContents\)/);
  assert.doesNotMatch(closeHandler, /window\.webContents/);
});
