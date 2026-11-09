import assert from "node:assert/strict";
import test from "node:test";
import type { IpcMain, IpcMainInvokeEvent } from "electron";
import { SafeLinkFetcher } from "../src/main/safe-link-fetch.js";
import { registerReviewScriptClipboardHandler } from "../src/main/review-script-clipboard.js";

test("network permission is checked per redirect origin before DNS and transport", async () => {
  const calls: string[] = [];
  const fetcher = new SafeLinkFetcher(async (host) => {
    calls.push(`dns:${host}`);
    return [{ address: "8.8.8.8", family: 4 }];
  }, async ({ url }) => {
    calls.push(`fetch:${url.origin}`);
    return { status: 302, headers: { location: "https://second.test/secret?token=hidden" }, bytes: Buffer.alloc(0) };
  }, async (origin) => {
    calls.push(`authorize:${origin}`);
    if (origin === "https://second.test") throw new Error("Permission denied.");
  });
  await assert.rejects(() => fetcher.fetch("https://first.test"), /Permission denied/);
  assert.deepEqual(calls, ["authorize:https://first.test", "dns:first.test",
    "fetch:https://first.test", "authorize:https://second.test"]);
});

test("network permission never overrides private-address checks or cancellation", async () => {
  let requests = 0;
  const controller = new AbortController();
  const privateFetcher = new SafeLinkFetcher(async () => [{ address: "127.0.0.1", family: 4 }],
    async () => { requests++; throw new Error("Unexpected request."); }, async () => {});
  await assert.rejects(() => privateFetcher.fetch("https://local.test"), /private, local/);
  const cancelled = new SafeLinkFetcher(async () => [{ address: "8.8.8.8", family: 4 }],
    async () => { requests++; throw new Error("Unexpected request."); }, async () => { controller.abort(); });
  await assert.rejects(() => cancelled.fetch("https://public.test", { signal: controller.signal }), /stopped/);
  assert.equal(requests, 0);
});

test("metadata time budget excludes permission prompts and records only origins", async (context) => {
  let now = 1000;
  context.mock.method(Date, "now", () => now);
  const outcomes: unknown[] = [];
  const budget = { remainingMs: 100 };
  const fetcher = new SafeLinkFetcher(async () => {
    now += 20;
    return [{ address: "8.8.8.8", family: 4 }];
  }, async () => ({ status: 200, headers: {}, bytes: Buffer.alloc(0) }),
  async () => { now += 60_000; },
  async (origin, outcome) => { outcomes.push({ origin, outcome }); });
  await fetcher.fetch("https://public.test/private-path?token=hidden", { budget });
  assert.equal(budget.remainingMs, 80);
  assert.deepEqual(outcomes, [{ origin: "https://public.test", outcome: "succeeded" }]);
});

test("clipboard validates first, denies without writes, and records the final fallback outcome", async () => {
  let handler!: (event: IpcMainInvokeEvent, value: unknown) => Promise<unknown>;
  let denied = true;
  const calls: string[] = [];
  registerReviewScriptClipboardHandler({
    handle: (_channel: string, callback: unknown) => { handler = callback as typeof handler; }
  } as Pick<IpcMain, "handle">, () => {}, {
    write: () => { calls.push("rich"); throw new Error("Unavailable."); },
    writeText: () => { calls.push("plain"); }
  }, async () => { calls.push("permission"); if (denied) throw new Error("Denied."); },
  async (outcome) => { calls.push(outcome); });
  const event = {} as IpcMainInvokeEvent;
  await assert.rejects(() => handler(event, {}), /invalid/);
  assert.deepEqual(calls, []);
  const value = { projectName: "Project", editionName: "Edition", cues: [{ narration: "Text", actions: [] }] };
  await assert.rejects(() => handler(event, value), /Denied/);
  assert.deepEqual(calls, ["permission"]);
  denied = false;
  assert.deepEqual(await handler(event, value), { kind: "plain" });
  assert.deepEqual(calls, ["permission", "permission", "rich", "plain", "succeeded"]);
});
