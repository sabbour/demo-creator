import assert from "node:assert/strict";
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
