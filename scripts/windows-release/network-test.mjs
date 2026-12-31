import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";

const require = createRequire(import.meta.url);
const electron = require("electron");
const script = path.resolve("test/windows-release-network.cjs");
const work = mkdtempSync(path.join(os.tmpdir(), "demo-creator-release-network-"));
try {
  const result = spawnSync(electron, [script], { stdio: "inherit", windowsHide: true, env: { ...process.env, DEMO_CREATOR_NETWORK_TEST_DIR: work } });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Electron network validation failed (${result.status}).`);
} finally {
  rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
