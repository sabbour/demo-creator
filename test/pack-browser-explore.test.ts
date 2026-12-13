import assert from "node:assert/strict";
import test from "node:test";
import type { BrowserElementSnapshot } from "../src/main/browser-agent-control.js";
import type { DecisionResponse } from "../src/main/foundry-decision-client.js";
import {
  buildBrowserExploreTool,
  createPackBrowserQuickChecks,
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

test("one stale browser state recovers from a fresh snapshot", async () => {
  let captures = 0;
  let actions = 0;
  const result = await explorePackBrowser(baseOptions({
    client: { decide: async () => actions === 0 ? decision("CLICK") : decision("DONE") },
    control: {
      captureBrowserElementSnapshot: async () => snapshot(++captures),
      executeBrowserElementAction: async () => {
        actions += 1;
        if (actions === 1) throw new Error("The observed browser element is stale or covered.");
        return "acted";
      },
    },
  }));
  assert.equal(result.stopped, "done");
  assert.equal(captures, 2);
});

test("a detached capture snapshot is retried once with a fresh snapshot", async () => {
  let captures = 0;
  const recovered = await explorePackBrowser(baseOptions({
    client: { decide: async () => decision("DONE") },
    control: {
      captureBrowserElementSnapshot: async () => {
        captures += 1;
        if (captures === 1) {
          throw new Error("The requested browser tab is not attached to this browser.");
        }
        return snapshot(captures);
      },
      executeBrowserElementAction: async () => "acted",
    },
  }));
  assert.equal(recovered.stopped, "done");
  assert.equal(recovered.observations[0]?.revision, 2);
  assert.equal(recovered.decisions.length, 1);
  assert.equal(captures, 2);

  let repeatedCaptures = 0;
  const bounded = await explorePackBrowser(baseOptions({
    control: {
      captureBrowserElementSnapshot: async () => {
        repeatedCaptures += 1;
        throw new Error("The requested browser tab is not attached to this browser.");
      },
      executeBrowserElementAction: async () => "acted",
    },
  }));
  assert.equal(bounded.stopped, "error");
  assert.equal(repeatedCaptures, 2);
  assert.equal(bounded.observations.length, 0);
});

test("repeated stale targets and provider errors return control to the caller", async () => {
  const result = await explorePackBrowser(baseOptions({
    client: { decide: async () => decision("CLICK") },
    control: {
      captureBrowserElementSnapshot: async () => snapshot(),
      executeBrowserElementAction: async () => {
        throw new Error("The observed browser element is stale or covered.");
      },
    },
  }));
  assert.equal(result.stopped, "error");
  assert.match(result.message, /stale or covered/u);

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
  assert.ok(parsed.summary.length <= 2_000);
  assert.ok(parsed.evidence.length <= 5);
  assert.ok(parsed.evidence[0].elementIds.length <= 80);
  assert.equal(parsed.evidence[0].elementIds[0], "1");
  assert.equal(parsed.page.documentKey, current.documentKey);
  assert.equal("decisions" in parsed, false);
  assert.equal("observations" in parsed, false);
  assert.equal("snapshot" in parsed, false);
  assert.equal(parsed.continuation.available, false);
});

test("step limit exposes a continuation marker and evidence reference", () => {
  const output = summarizePackBrowserExplore({
    observations: [snapshot()],
    decisions: [decision("WAIT")],
    steps: 8,
    acted: true,
    stopped: "step-limit",
    message: "More page evidence may be available.",
    packCompletion: false,
  });
  const parsed = JSON.parse(output);
  assert.deepEqual(parsed.continuation, {
    available: true,
    reason: "step-limit",
  });
  assert.match(parsed.evidence[0].id, /^browser:/u);
});

test("the explore tool returns a bounded targeted read by evidence ID", async () => {
  const tool = buildBrowserExploreTool({
    control: {
      captureBrowserElementSnapshot: async () => snapshot(),
      executeBrowserElementAction: async () => "acted",
    },
    client: { decide: async () => decision("DONE") },
    generateText: async () => "query",
  });
  const first = await tool.handler!({ goal: "Find evidence" }, {
    sessionId: "session",
    toolCallId: "call",
    toolName: "browser_explore",
    arguments: {},
  });
  const initial = JSON.parse((first as { textResultForLlm: string }).textResultForLlm);
  const detail = await tool.handler!({ evidenceId: initial.evidence[0].id }, {
    sessionId: "session",
    toolCallId: "detail",
    toolName: "browser_explore",
    arguments: {},
  });
  const text = (detail as { textResultForLlm: string }).textResultForLlm;
  assert.ok(text.length <= 12_000);
  const parsed = JSON.parse(text);
  assert.equal(parsed.evidenceId, initial.evidence[0].id);
  assert.equal(parsed.elements[0].id, "1");
});

test("explorer metrics keep Decision usage separate from Standard fallback", async () => {
  const metrics: unknown[] = [];
  const tool = buildBrowserExploreTool({
    control: {
      captureBrowserElementSnapshot: async () => snapshot(),
      executeBrowserElementAction: async () => "acted",
    },
    resolveClient: async () => ({
      modelId: "decision-test",
      client: {
        decide: async () => ({
          ...decision("DONE"),
          usage: { inputTokens: 12, outputTokens: 3 },
        }),
      },
    }),
    generateText: async () => "query",
    recordMetrics: (value) => { metrics.push(value); },
  });
  await tool.handler!({ goal: "Find evidence" }, {
    sessionId: "session",
    toolCallId: "call-decision",
    toolName: "browser_explore",
    arguments: {},
  });
  assert.equal((metrics[0] as { driver: string }).driver, "decision-1");
  assert.equal((metrics[0] as { inputTokens: number }).inputTokens, 12);
  assert.equal((metrics[0] as { outputTokens: number }).outputTokens, 3);
  assert.equal((metrics[0] as { toolCallId: string }).toolCallId, "call-decision");
});

test("quickChecks rankCandidates sends choice question with candidate criteria and omits single-target questions", async () => {
  let capturedQuestions: Record<string, unknown> | undefined;
  const quickChecks = createPackBrowserQuickChecks({
    decide: async (_state, questions) => {
      capturedQuestions = questions as Record<string, unknown>;
      return {
        model: "Decision-1",
        answers: {
          rank: {
            probabilities: { "btn-1": 0.2, "btn-2": 0.8 },
            choice: "btn-2",
          },
        },
        usage: { total_tokens: 8 },
      };
    },
  });

  const answer = await quickChecks.rankCandidates("page state", ["btn-1", "btn-2"]);
  assert.equal(answer.choice, "btn-2");
  assert.equal(answer.probabilities["btn-2"], 0.8);
  const rank = capturedQuestions?.rank as Record<string, unknown>;
  assert.equal(rank.type, "choice");
  assert.deepEqual(rank.criteria, {
    "btn-1": "Candidate btn-1.",
    "btn-2": "Candidate btn-2.",
  });
  assert.equal("options" in rank, false);

  await assert.rejects(
    quickChecks.rankCandidates("page state", ["only-one"]),
    /At least two candidates/u,
  );

  let stepCaptured: Record<string, Record<string, unknown>> | undefined;
  await explorePackBrowser(baseOptions({
    control: {
      captureBrowserElementSnapshot: async () => ({ ...snapshot(), elements: [] }),
      executeBrowserElementAction: async () => "acted",
    },
    client: {
      decide: async (_state, questions) => {
        stepCaptured = questions as unknown as Record<string, Record<string, unknown>>;
        return decision("DONE");
      },
    },
  }));
  for (const key of ["clickTarget", "typeTarget", "selectTarget"]) {
    assert.equal(stepCaptured?.[key], undefined);
  }
});

test("exploration resolves one observed target locally instead of sending a one-option question", async () => {
  let questions: Record<string, Record<string, unknown>> | undefined;
  let acted = "";
  const result = await explorePackBrowser(baseOptions({
    control: {
      captureBrowserElementSnapshot: async () => ({
        ...snapshot(),
        elements: [{ id: "1", role: "button", text: "Continue", targetType: "click" }],
      }),
      executeBrowserElementAction: async (_seen, action) => {
        acted = action.targetId;
        return "acted";
      },
    },
    client: {
      decide: async (_state, sent) => {
        questions = sent as unknown as Record<string, Record<string, unknown>>;
        return decision("CLICK");
      },
    },
  }));
  assert.equal(result.stopped, "step-limit");
  assert.equal(acted, "1");
  assert.equal(questions?.clickTarget, undefined);
  assert.equal("options" in (questions?.operation ?? {}), false);
});
