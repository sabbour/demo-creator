import assert from "node:assert/strict";
import test from "node:test";
import type { BrowserElementSnapshot } from "../src/main/browser-agent-control.js";
import type { DecisionResponse } from "../src/main/foundry-decision-client.js";
import {
  buildBrowserExploreTool,
  createPackBrowserQuickChecks,
  explorePackBrowser,
  extractGoalText,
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

test("custom scores rank suggestions without bypassing approval or using native confidence", async () => {
  for (const score of [0.2, 1]) {
    let acted = false;
    const result = await explorePackBrowser(baseOptions({
      client: { custom: true, decide: async (_state, questions) => {
        assert.equal(questions.risk, undefined);
        if (acted) return decision("DONE");
        return { model: "custom", usage: {}, answers: {
          operation: { probabilities: { CLICK: score, DONE: 0.1 } },
          risk: { choice: "low_risk", probabilities: { low_risk: 1, needs_approval: 0 } },
        } };
      } },
      control: {
        captureBrowserElementSnapshot: async () => snapshot(),
        executeBrowserElementAction: async (_snapshot, action, _owner, options) => {
          assert.equal(options?.riskVerdict?.verdict, "ask");
          assert.deepEqual(action, { operation: "CLICK", targetId: "1" });
          acted = true;
          return "clicked";
        },
      },
    }));
    assert.equal(result.stopped, "done");
    assert.equal(acted, true);
  }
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
  let pageRev = 0;
  const result = await explorePackBrowser(baseOptions({
    control: {
      captureBrowserElementSnapshot: async () => ({
        ...snapshot(++pageRev),
        documentKey: `doc-${pageRev}`,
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

test("buildBrowserExploreTool executes Decision-1 actions when resolveClient selects active mode", async () => {
  let executed: { operation: string; targetId: string } | null = null;
  let calls = 0;
  const tool = buildBrowserExploreTool({
    mode: "active",
    control: {
      captureBrowserElementSnapshot: async () => snapshot(),
      executeBrowserElementAction: async (_seen, action) => {
        executed = { operation: action.operation, targetId: action.targetId };
        return "clicked";
      },
    },
    resolveClient: async () => ({
      modelId: "decision-1-active",
      mode: "active",
      client: {
        decide: async () => {
          calls += 1;
          return calls === 1 ? decision("CLICK") : decision("DONE");
        },
      },
    }),
    generateText: async () => {
      throw new Error("not used");
    },
  });
  const reply = await tool.handler!({ goal: "Click Continue" }, {
    sessionId: "session",
    toolCallId: "call-active",
    toolName: "browser_explore",
    arguments: {},
  });
  const parsed = JSON.parse((reply as { textResultForLlm: string }).textResultForLlm);
  assert.equal(parsed.acted, true);
  assert.equal(parsed.stopped, "done");
  assert.deepEqual(executed, { operation: "CLICK", targetId: "1" });
});

test("extractGoalText extracts unambiguous quoted text and rejects missing or ambiguous text", () => {
  assert.equal(extractGoalText('Type "virtual machines" into the search box'), "virtual machines");
  assert.equal(extractGoalText("Search for 'storage'"), "storage");
  assert.equal(extractGoalText("Open the navigation menu"), null);
  assert.equal(extractGoalText('Enter "one" or "two"'), null);
});

test("FoundryDecisionClient integrates with buildBrowserExploreTool in active opt-in trial and sends zero requests in Standard", async () => {
  const { FoundryDecisionClient } = await import("../src/main/foundry-decision-client.js");
  const sentBodies: Array<{ url: string; apiKey: string | null; body: Record<string, unknown> }> = [];
  let round = 0;
  const client = new FoundryDecisionClient({
    endpoint: "https://demo.services.ai.azure.com",
    model: "decision-1-deploy",
    apiKey: "test-key",
    pinnedFetch: async (url, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      sentBodies.push({
        url: String(url),
        apiKey: headers["api-key"] ?? null,
        body: JSON.parse(String(init?.body ?? "{}")),
      });
      round += 1;
      const payload = round === 1
        ? {
            model: "decision-1-deploy",
            usage: { input_tokens: 10, output_tokens: 1 },
            answers: {
              operation: { probabilities: { CLICK: 0.95 }, choice: "CLICK" },
              risk: { probabilities: { low_risk: 0.95, needs_approval: 0.05 }, choice: "low_risk" },
            },
          }
        : {
            model: "decision-1-deploy",
            usage: { input_tokens: 8, output_tokens: 1 },
            answers: {
              operation: { probabilities: { DONE: 0.96 }, choice: "DONE" },
              risk: { probabilities: { low_risk: 0.95, needs_approval: 0.05 }, choice: "low_risk" },
            },
          };
      return {
        status: 200,
        headers: {},
        bodyText: JSON.stringify(payload),
        selectedAddress: "93.184.216.34",
      };
    },
  });

  const executed: Array<{ operation: string; targetId: string }> = [];
  const activeTool = buildBrowserExploreTool({
    mode: "shadow",
    control: {
      captureBrowserElementSnapshot: async () => ({
        ...snapshot(),
        elements: [{ id: "1", role: "button", text: "Continue", targetType: "click" }],
      }),
      executeBrowserElementAction: async (_seen, action) => {
        executed.push({ operation: action.operation, targetId: action.targetId });
        return "clicked";
      },
    },
    resolveClient: async () => ({ modelId: "decision-1-deploy", mode: "active", client }),
    generateText: async () => "unused",
  });
  const activeReply = await activeTool.handler!({ goal: "Click Continue" }, {
    sessionId: "s",
    toolCallId: "c1",
    toolName: "browser_explore",
    arguments: {},
  });
  const parsed = JSON.parse((activeReply as { textResultForLlm: string }).textResultForLlm);
  assert.equal(parsed.acted, true);
  assert.equal(parsed.stopped, "done");
  assert.deepEqual(executed, [{ operation: "CLICK", targetId: "1" }]);
  assert.equal(sentBodies.length, 2);
  assert.equal(sentBodies[0]!.url, "https://demo.services.ai.azure.com/providers/microsoft/v1/systemone");
  assert.equal(sentBodies[0]!.apiKey, "test-key");

  // Standard driver (resolveClient returns null) sends zero Decision-1 requests.
  const standardTool = buildBrowserExploreTool({
    mode: "shadow",
    control: {
      captureBrowserElementSnapshot: async () => snapshot(),
      executeBrowserElementAction: async () => "unexpected",
    },
    resolveClient: async () => null,
    generateText: async () => "unused",
  });
  await standardTool.handler!({ goal: "Click Continue" }, {
    sessionId: "s",
    toolCallId: "c2",
    toolName: "browser_explore",
    arguments: {},
  });
  assert.equal(sentBodies.length, 2);
});

test("explorePackBrowser preserves acted=true when an action completes just as the 15s deadline expires", async () => {
  let fakeNow = 1_000;
  let actions = 0;
  const result = await explorePackBrowser({
    goal: "Click Continue",
    mode: "active",
    now: () => fakeNow,
    control: {
      captureBrowserElementSnapshot: async () => snapshot(),
      executeBrowserElementAction: async () => {
        actions += 1;
        fakeNow = 20_000;
        return "clicked";
      },
    },
    client: { decide: async () => decision("CLICK") },
    generateText: async () => "unused",
  });
  assert.equal(actions, 1);
  assert.equal(result.acted, true);
  assert.equal(result.stopped, "timeout");
});

test("explorePackBrowser passes element state and recentActions, blocks repeated already-selected click without prompting, and allows legitimate repeats", async () => {
  // 1. Clicking Favorites selects it; a second CLICK on already-selected Favorites stops as blocked before acting.
  let selected = false;
  let actions = 0;
  const seenStates: Array<Record<string, unknown>> = [];
  const repeated = await explorePackBrowser({
    goal: "Open Favorites",
    mode: "active",
    control: {
      captureBrowserElementSnapshot: async () => ({
        ...snapshot(selected ? 2 : 1),
        documentKey: selected ? "doc-selected" : "doc-initial",
        elements: [
          { id: "1", role: "tab", text: "Favorites", targetType: "click", ...(selected ? { selected: true } : {}) },
          { id: "2", role: "tab", text: "All", targetType: "click" },
        ],
      }),
      executeBrowserElementAction: async () => {
        actions += 1;
        selected = true;
        return "click completed on element 1.";
      },
    },
    client: {
      decide: async (state) => {
        seenStates.push(JSON.parse(state) as Record<string, unknown>);
        return {
          model: "decision-1",
          usage: {},
          answers: {
            operation: { probabilities: { CLICK: 0.95 }, choice: "CLICK" },
            clickTarget: { probabilities: { "1": 0.95 }, choice: "1" },
          },
        };
      },
    },
    generateText: async () => "unused",
  });
  assert.equal(actions, 1);
  assert.equal(repeated.stopped, "blocked");
  assert.match(repeated.message, /already selected or active/u);
  assert.equal((seenStates[1]?.elements as Array<{ selected?: boolean }>)[0]?.selected, true);
  assert.equal((seenStates[1]?.recentActions as Array<{ targetText?: string }>)[0]?.targetText, "Favorites");

  // 2. Legitimate repeats: multiple scrolls, entering different text, and clicking different same-labeled controls.
  let scrolls = 0;
  let step = 0;
  const legitActions: string[] = [];
  const legit = await explorePackBrowser({
    goal: "Scroll and fill",
    mode: "active",
    scroll: async (direction, seen) => {
      assert.equal(direction, "down");
      assert.equal(seen.documentKey, "doc-static");
      assert.equal(seen.revision, step);
      scrolls += 1;
    },
    control: {
      captureBrowserElementSnapshot: async () => ({
        ...snapshot(step + 1),
        documentKey: "doc-static",
        elements: [
          { id: "1", role: "button", text: "Open", targetType: "click" },
          { id: "2", role: "button", text: "Open", targetType: "click" },
          { id: "3", role: "textbox", text: "Search", targetType: "text" },
        ],
      }),
      executeBrowserElementAction: async (_seen, action) => {
        legitActions.push(action.operation === "TYPE_TEXT" ? `${action.operation}:${action.text}` : `${action.operation}:${action.targetId}`);
        return "ok";
      },
    },
    generateText: async () => (step === 3 ? "first" : "second"),
    client: {
      decide: async () => {
        step += 1;
        if (step <= 2) return decision("SCROLL_DOWN");
        if (step <= 4) return decision("TYPE_TEXT");
        if (step === 5) return decision("CLICK", "1");
        if (step === 6) return decision("CLICK", "2");
        return decision("DONE");
      },
    },
  });
  assert.equal(scrolls, 2);
  assert.deepEqual(legitActions, ["TYPE_TEXT:first", "TYPE_TEXT:second", "CLICK:1", "CLICK:2"]);
  assert.equal(legit.stopped, "done");

  // 3. Open menu -> close menu -> open menu (returns to earlier documentKey) is allowed.
  let menuStep = 0;
  let menuOpen = false;
  const toggleActions: string[] = [];
  const toggled = await explorePackBrowser({
    goal: "Toggle menu",
    mode: "active",
    control: {
      captureBrowserElementSnapshot: async () => ({
        ...snapshot(menuStep + 1),
        documentKey: menuOpen ? "doc-open" : "doc-closed",
        elements: [
          {
            id: "1",
            role: "button",
            text: menuOpen ? "Close menu" : "Open menu",
            targetType: "click",
            elementKey: "menu-toggle",
            expanded: menuOpen,
          },
        ],
      }),
      executeBrowserElementAction: async (_seen, action) => {
        menuOpen = !menuOpen;
        toggleActions.push(`${action.operation}:${menuOpen ? "opened" : "closed"}`);
        return "toggled";
      },
    },
    generateText: async () => "unused",
    client: {
      decide: async () => {
        menuStep += 1;
        return menuStep <= 3 ? decision("CLICK") : decision("DONE");
      },
    },
  });
  assert.deepEqual(toggleActions, ["CLICK:opened", "CLICK:closed", "CLICK:opened"]);
  assert.equal(toggled.stopped, "done");

  // 4. Renumbered same-label control (positional id "1" reassigned to different elementKey) is not blocked.
  let renumberStep = 0;
  const renumberedActions: string[] = [];
  const renumbered = await explorePackBrowser({
    goal: "Click renumbered control",
    mode: "active",
    control: {
      captureBrowserElementSnapshot: async () => ({
        ...snapshot(renumberStep + 1),
        documentKey: `doc-renum-${renumberStep}`,
        elements: [
          {
            id: "1",
            role: "tab",
            text: "Details",
            targetType: "click",
            elementKey: renumberStep === 0 ? "tab-a" : "tab-b",
            ...(renumberStep === 1 ? { selected: true } : {}),
          },
        ],
      }),
      executeBrowserElementAction: async (seen) => {
        renumberedActions.push(seen.elements[0]!.elementKey ?? "");
        return "clicked";
      },
    },
    generateText: async () => "unused",
    client: {
      decide: async () => {
        renumberStep += 1;
        return renumberStep <= 2 ? decision("CLICK") : decision("DONE");
      },
    },
  });
  assert.deepEqual(renumberedActions, ["tab-a", "tab-b"]);
  assert.equal(renumbered.stopped, "done");

  // 5. Consecutive clicks on aria-pressed toggle and checkbox (on -> off) are allowed.
  let pressed = false;
  let checked = false;
  let toggleStep = 0;
  const toggleAndCheckLog: string[] = [];
  const toggleAndCheck = await explorePackBrowser({
    goal: "Toggle mute and checkbox on then off",
    mode: "active",
    control: {
      captureBrowserElementSnapshot: async () => ({
        ...snapshot(toggleStep + 1),
        documentKey: `doc-tc-${pressed}-${checked}`,
        elements: [
          {
            id: "1",
            role: "button",
            text: "Mute",
            targetType: "click",
            elementKey: "mute-btn",
            pressed,
          },
          {
            id: "2",
            role: "checkbox",
            text: "Remember",
            targetType: "click",
            elementKey: "remember-cb",
            checked,
          },
        ],
      }),
      executeBrowserElementAction: async (_seen, action) => {
        if (action.targetId === "1") {
          pressed = !pressed;
          toggleAndCheckLog.push(`mute:${pressed}`);
        } else {
          checked = !checked;
          toggleAndCheckLog.push(`remember:${checked}`);
        }
        return "toggled";
      },
    },
    generateText: async () => "unused",
    client: {
      decide: async () => {
        toggleStep += 1;
        if (toggleStep <= 2) return decision("CLICK", "1");
        if (toggleStep <= 4) return decision("CLICK", "2");
        return decision("DONE");
      },
    },
  });
  assert.deepEqual(toggleAndCheckLog, ["mute:true", "mute:false", "remember:true", "remember:false"]);
  assert.equal(toggleAndCheck.stopped, "done");
});

test("stepQuestions includes risk question tied to the chosen operation and target and forwards riskVerdict", async () => {
  let seenQuestions: Record<string, { type: string; instructions: string; criteria?: Record<string, string> }> | undefined;
  const forwardedVerdicts: Array<unknown> = [];
  const result = await explorePackBrowser(baseOptions({
    mode: "active",
    control: {
      captureBrowserElementSnapshot: async () => snapshot(),
      executeBrowserElementAction: async (_seen, _action, _owner, opts) => {
        forwardedVerdicts.push(opts?.riskVerdict);
        return "acted";
      },
    },
    client: {
      decide: async (_state, questions) => {
        if (!seenQuestions) {
          seenQuestions = questions as unknown as typeof seenQuestions;
          return {
            model: "Decision-1",
            answers: {
              operation: { probabilities: { CLICK: 0.96 }, choice: "CLICK" },
              clickTarget: { probabilities: { "1": 0.96 }, choice: "1" },
              risk: { probabilities: { low_risk: 0.91, needs_approval: 0.09 }, choice: "low_risk" },
            },
            usage: {},
          };
        }
        return {
          model: "Decision-1",
          answers: {
            operation: { probabilities: { DONE: 0.98 }, choice: "DONE" },
            risk: { probabilities: { low_risk: 0.98, needs_approval: 0.02 }, choice: "low_risk" },
          },
          usage: {},
        };
      },
    },
  }));
  assert.equal(result.stopped, "done");
  assert.equal(result.acted, true);
  assert.equal(seenQuestions?.risk?.type, "choice");
  assert.match(seenQuestions?.risk?.instructions ?? "", /operation and target you choose in this same response/iu);
  assert.deepEqual(Object.keys(seenQuestions?.risk?.criteria ?? {}), ["low_risk", "needs_approval"]);
  assert.deepEqual(forwardedVerdicts, [{ verdict: "low_risk", confidence: 0.91 }]);
});

