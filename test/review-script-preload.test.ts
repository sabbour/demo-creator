import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { buildSync } from "esbuild";
import type { DesktopApi, ReviewScriptPayload } from "../src/shared/ipc.js";
import { reviewScriptClipboardChannel } from "../src/shared/ipc.js";

test("preload exposes only the typed review-script clipboard operation", async () => {
  const source = buildSync({
    entryPoints: ["src\\preload\\index.ts"],
    bundle: true,
    write: false,
    platform: "node",
    format: "cjs",
    external: ["electron"]
  }).outputFiles[0]!.text;
  let api!: DesktopApi;
  const calls: unknown[][] = [];
  const payload: ReviewScriptPayload = {
    projectName: "Working project",
    editionName: "Draft",
    cues: [{ narration: "Hello", actions: [{ kind: "click", summary: "Start" }] }]
  };
  const result = { kind: "formatted" as const };

  runInNewContext(source, {
    require: (name: string) => {
      assert.equal(name, "electron");
      return {
        contextBridge: { exposeInMainWorld: (_key: string, value: DesktopApi) => { api = value; } },
        ipcRenderer: {
          invoke: async (...args: unknown[]) => {
            calls.push(args);
            return result;
          }
        }
      };
    }
  });

  assert.deepEqual(await api.copyReviewScript(payload), result);
  assert.deepEqual(calls, [[reviewScriptClipboardChannel, payload]]);
  assert.equal(Object.keys(api).filter((key) => key.toLowerCase().includes("clipboard")).length, 0);
});
