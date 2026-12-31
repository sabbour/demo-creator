const assert = require("node:assert/strict");
const path = require("node:path");
const { app } = require("electron");
const expectedElectron = require("../node_modules/electron/package.json").version;

app.disableHardwareAcceleration();

app.whenReady().then(() => {
  assert.equal(process.platform, "win32");
  assert.equal(process.arch, "x64");
  assert.equal(process.versions.electron, expectedElectron);
  const addon = require(path.resolve(__dirname, "../dist/native/webview2_host.node"));
  assert.equal(typeof addon.WebView2Host, "function");
  assert.equal(typeof addon.runtimeVersion, "function");
  const version = addon.runtimeVersion();
  assert.equal(typeof version, "string", "The Windows WebView2 runtime is unavailable.");
  assert.match(version, /^\d+(?:\.\d+){3}$/, "The native host returned an invalid WebView2 runtime version.");
  console.log(`Windows x64 native host loaded in Electron ${expectedElectron}; WebView2 runtime ${version}.`);
  app.exit(0);
}).catch((error) => {
  console.error(error);
  app.exit(1);
});
