import assert from "node:assert/strict";
import test from "node:test";
import type { BrowserElementSnapshot } from "../src/main/browser-agent-control.js";
import type { DecisionResponse } from "../src/main/foundry-decision-client.js";
import {
  explorePackBrowser,
  packBrowserExploreLimits,
  summarizePackBrowserExplore,
  type PackBrowserExploreOptions,
} from "../src/main/pack-browser-explore.js";

function snapshot(revision = 1): BrowserElementSnapshot {
  return {
    browserId: "browser",
    tabId: "tab",
    address: "https://example.test/",
    origin: "https://example.test",
    title: "Example",
    documentKey: `document-${revision}`,
    revision,
    pageReady: true,
    elements: [
      { id: "1", role: "button", text: "Continue", targetType: "click" },
      { id: "2", role: "textbox", text: "Search", targetType: "text" },
      { id: "3", role: "option", text: "One", targetType: "option", optionValue: "one", selectId: "4" },
    ],
  };
}

function decision(
  operation: string,
  target?: string,
): DecisionResponse {
  return {
    model: "Decision-1",
    answers: {
      operation: { probabilities: { [operation]: 0.99 } },
      clickTarget: { probabilities: { [target ?? "1"]: 0.99 } },
      typeTarget: { probabilities: { [target ?? "2"]: 0.99 } },
      selectTarget: { probabilities: { [target ?? "3"]: 0.99 } },
    },
    usage: {},
  };
}

function baseOptions(
  overrides: Partial<PackBrowserExploreOptions> = {},
): PackBrowserExploreOptions {
  return {
    goal: "Find evidence",
    mode: "active",
    control: {
      captureBrowserElementSnapshot: async () => snapshot(),
      executeBrowserElementAction: async () => "acted",
    },
    client: { decide: async () => decision("DONE") },
    generateText: async () => "query",
    ...overrides,
  };
}

test("deadline expiry cancels late Decision replies before any action or cache update", async () => {
  let now = 0;
  const actions: unknown[] = [];
  const result = await explorePackBrowser(baseOptions({
    now: () => now,
    client: {
      decide: async () => {
        now = packBrowserExploreLimits.totalMs;
        return decision("CLICK");
      },
    },
    control: {
      captureBrowserElementSnapshot: async () => snapshot(),
      executeBrowserElementAction: async (seen) => {
        actions.push(seen);
        return "acted";
      },
    },
  }));
  assert.equal(result.stopped, "timeout");
  assert.deepEqual(actions, []);
  assert.equal(result.decisions.length, 0);
});

test("the ninth decision step never starts", async () => {
  let captures = 0;
  let calls = 0;
  const result = await explorePackBrowser(baseOptions({
    control: {
      captureBrowserElementSnapshot: async () => {
        captures += 1;
        return snapshot(captures);
      },
      executeBrowserElementAction: async () => "acted",
    },
    client: { decide: async () => {
      calls += 1;
      return decision("WAIT");
    } },
    sleep: async () => {},
  }));
  assert.equal(result.stopped, "step-limit");
  assert.equal(result.steps, 8);
  assert.equal(captures, 8);
  assert.equal(calls, 8);
});

test("WAIT is bounded to 500 ms and the remaining deadline", async () => {
  const waits: number[] = [];
  let now = 0;
  await explorePackBrowser(baseOptions({
    now: () => now,
    client: { decide: async () => decision("WAIT") },
    sleep: async (milliseconds) => {
      waits.push(milliseconds);
      now += milliseconds;
    },
  }));
  assert.equal(waits[0], 500);
  assert.ok(waits.every((value) => value <= 500));
});

test("late TYPE_TEXT generation causes no action", async () => {
  let now = 0;
  let actions = 0;
  const result = await explorePackBrowser(baseOptions({
    now: () => now,
    client: { decide: async () => decision("TYPE_TEXT", "2") },
    generateText: async () => {
      now = packBrowserExploreLimits.totalMs + 1;
      return "query";
    },
    control: {
      captureBrowserElementSnapshot: async () => snapshot(),
      executeBrowserElementAction: async () => {
        actions += 1;
        return "acted";
      },
    },
  }));
  assert.equal(result.stopped, "timeout");
  assert.equal(actions, 0);
});

test("stale or covered targets and provider errors return control to the caller", async () => {
  for (const fail of [
    "The observed browser element is stale.",
    "The observed browser element is stale or covered.",
  ]) {
    const result = await explorePackBrowser(baseOptions({
      client: { decide: async () => decision("CLICK") },
      control: {
        captureBrowserElementSnapshot: async () => snapshot(),
        executeBrowserElementAction: async () => { throw new Error(fail); },
      },
    }));
    assert.equal(result.stopped, "error");
    assert.match(result.message, /stale or covered|stale/u);
  }
  const failedRequest = await explorePackBrowser(baseOptions({
    client: { decide: async () => { throw new Error("provider unavailable"); } },
  }));
  assert.equal(failedRequest.stopped, "error");
});

test("BLOCKED and low confidence fall back without actions", async () => {
  for (const response of [
    decision("BLOCKED"),
    {
      ...decision("CLICK"),
      answers: {
        operation: { probabilities: { CLICK: 0.5 } },
        clickTarget: { probabilities: { "1": 0.99 } },
        typeTarget: { probabilities: { NONE: 0.99 } },
        selectTarget: { probabilities: { NONE: 0.99 } },
      },
    },
  ]) {
    let actions = 0;
    const result = await explorePackBrowser(baseOptions({
      client: { decide: async () => response },
      control: {
        captureBrowserElementSnapshot: async () => snapshot(),
        executeBrowserElementAction: async () => {
          actions += 1;
          return "acted";
        },
      },
    }));
    assert.ok(["blocked", "low-confidence"].includes(result.stopped));
    assert.equal(actions, 0);
  }
});

test("DONE never completes a Pack", async () => {
  const result = await explorePackBrowser(baseOptions({
    client: { decide: async () => decision("DONE") },
  }));
  assert.equal(result.stopped, "done");
  assert.equal(result.packCompletion, false);
});

test("shadow mode records decisions and never acts", async () => {
  let actions = 0;
  let calls = 0;
  const result = await explorePackBrowser(baseOptions({
    mode: "shadow",
    client: { decide: async () => {
      calls += 1;
      return calls === 1 ? decision("CLICK") : decision("DONE");
    } },
    control: {
      captureBrowserElementSnapshot: async () => snapshot(),
      executeBrowserElementAction: async () => {
        actions += 1;
        return "acted";
      },
    },
  }));
  assert.equal(result.stopped, "done");
  assert.equal(actions, 0);
  assert.equal(calls, 2);
  assert.equal(result.decisions.length, 2);
});

test("browser exploration result is compact and keeps current element IDs", () => {
  const elements = Array.from({ length: 100 }, (_, index) => ({
    id: String(index + 1),
    role: "button",
    text: "x".repeat(500),
    targetType: "click" as const,
  }));
  const current = { ...snapshot(), elements };
  const output = summarizePackBrowserExplore({
    observations: [current],
    decisions: [decision("DONE")],
    steps: 1,
    acted: false,
    stopped: "done",
    message: "done",
    packCompletion: false,
  });
  assert.ok(output.length <= 12_000);
  const parsed = JSON.parse(output);
  assert.ok(parsed.snapshot.elements.length <= 80);
  assert.ok(parsed.snapshot.elements.length > 0);
  assert.equal(parsed.snapshot.elements[0].id, "1");
  assert.equal(parsed.snapshot.elements[0].text.length, 120);
  assert.equal("decisions" in parsed, false);
  assert.equal("observations" in parsed, false);
});
