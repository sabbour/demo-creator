import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const addon = path.resolve("native/webview2-host/build/Release/webview2_host.node");

test("real WebView2 captures the selected Pack tab at 1280 x 800 after zoom and pane changes", {
  skip: process.platform !== "win32" || process.env.MXC_NATIVE_TEST_APPROVED !== "1" || !existsSync(addon),
  timeout: 60_000,
}, async () => {
  const electron = path.resolve("node_modules/electron/dist/electron.exe");
  const child = spawn(electron, ["test/native/pack-capture-viewport.cjs"], {
    cwd: process.cwd(),
    env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined },
  });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk) => { stdout += chunk; });
  child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
  const code = await new Promise<number | null>((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", resolve);
  });
  assert.equal(code, 0, `${stdout}\n${stderr}`);
  assert.match(stdout, /"target":"second","captured":\[\d+,\d+\]/u);
});
