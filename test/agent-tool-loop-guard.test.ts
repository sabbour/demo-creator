import assert from "node:assert/strict";
import test from "node:test";
import type { Tool, ToolInvocation } from "@github/copilot-sdk";
import { guardAgentToolLoops } from "../src/main/agent-tool-loop-guard.js";
import { agentStopMessage } from "../src/shared/agent-stop-reasons.js";

const invocation = { sessionId: "s", toolCallId: "t", toolName: "x", arguments: {} } as ToolInvocation;

function fakeTool(name: string, run: (args: unknown) => unknown): Tool & { calls: number } {
  const tool = {
    name,
    calls: 0,
    handler: async (args: unknown) => {
      tool.calls += 1;
      return run(args);
    },
  };
  return tool;
}

test("loop guard warns on the 3rd identical browser_list_tabs call and ends the turn on the 5th", async () => {
  const listTabs = fakeTool("browser_list_tabs", () =>
    JSON.stringify({ activeTabId: "tab-1", tabs: [{ tabId: "tab-1", address: "https://cloud.google.com" }], limit: 4 }));
  const stops: string[] = [];
  const [guarded] = guardAgentToolLoops([listTabs], { onLoopStop: (message) => stops.push(message) });
  const results: unknown[] = [];
  for (let call = 1; call <= 30; call++) results.push(await guarded!.handler!({}, invocation));

  assert.equal(typeof results[1], "string");
  assert.doesNotMatch(String(results[1]), /Loop guard/u);
  assert.match(String(results[2]), /Loop guard: browser_list_tabs repeated 3 times without new information/u);
  assert.match(String(results[3]), /repeated 4 times/u);
  assert.deepEqual(results[4], {
    textResultForLlm: "Stopped: browser_list_tabs repeated 5 times without new information. " +
      "Return your final answer now and tell the author what blocked you.",
    resultType: "failure",
  });
  assert.deepEqual(stops, [
    "The agent stopped because \"Listing target tabs\" returned the same result 5 times in a row. " +
      "Send a new message to try a different approach.",
  ]);
  assert.equal(listTabs.calls, 5, "calls after the stop do not reach the tool");
  assert.equal((results[29] as { resultType: string }).resultType, "failure");
});

test("loop guard counts the same failure of one tool even when other tools run in between", async () => {
  const openTab = fakeTool("browser_open_tab", () => ({
    textResultForLlm: "The browser action failed: The browser did not become visible and ready for agent control.",
    resultType: "failure",
  }));
  const listTabs = fakeTool("browser_list_tabs", () => JSON.stringify({ activeTabId: null, tabs: [], limit: 4 }));
  const stops: string[] = [];
  const [guardedOpen, guardedList] = guardAgentToolLoops([openTab, listTabs], {
    onLoopStop: (message) => stops.push(message),
  });
  const openResults: Array<{ textResultForLlm: string; resultType: string }> = [];
  for (let call = 1; call <= 5; call++) {
    openResults.push(await guardedOpen!.handler!({ url: "https://github.com/kubernetes/community" }, invocation) as
      { textResultForLlm: string; resultType: string });
    await guardedList!.handler!({}, invocation);
  }
  assert.equal(openResults[0]!.textResultForLlm.startsWith("The browser action failed"), true);
  assert.match(openResults[1]!.textResultForLlm,
    /^Loop guard: browser_open_tab repeated 2 times without new information\. .*Last error: The browser did not become visible/u);
  assert.match(openResults[2]!.textResultForLlm, /^Stopped: browser_open_tab repeated 3 times/u);
  assert.equal(openTab.calls, 3, "calls after the stop do not reach the tool");
  assert.match(stops[0]!, /"Opening target tab" failed with the same error: The browser did not become visible/u);
});

test("loop guard stops the third identical import failure even when arguments and file paths differ", async () => {
  let call = 0;
  const importIcons = fakeTool("pack_import_source_icons", () => JSON.stringify({
    ok: false,
    error: {
      code: "ICON_INVALID",
      message: "This SVG has active or external content and cannot be previewed safely.",
      entryPath: `Category Icons/Icon ${++call}/SVG/icon-${call}.svg`,
    },
  }));
  const stops: string[] = [];
  const failures: string[] = [];
  const [guarded] = guardAgentToolLoops([importIcons], {
    onLoopStop: (message) => stops.push(message),
    onToolFailure: ({ reason }) => failures.push(reason),
  });
  const results: unknown[] = [];
  for (const planId of ["plan-1", "plan-2", "plan-3", "plan-4"]) {
    results.push(await guarded!.handler!({ action: "commit", planId }, invocation));
  }
  assert.match((results[1] as { textResultForLlm: string }).textResultForLlm, /^Loop guard: .* repeated 2 times/u);
  assert.match((results[2] as { textResultForLlm: string }).textResultForLlm, /^Stopped: pack_import_source_icons repeated 3 times/u);
  assert.equal(importIcons.calls, 3);
  assert.equal(stops.length, 1);
  assert.match(stops[0]!, /failed with the same error: This SVG has active or external content.*3 times in a row/u);
  assert.equal(failures[0],
    "This SVG has active or external content and cannot be previewed safely. (Category Icons/Icon 1/SVG/icon-1.svg)");
});

test("a different error code from the same tool starts a new failure count", async () => {
  let call = 0;
  const importIcons = fakeTool("pack_import_source_icons", () => JSON.stringify({
    ok: false,
    error: { code: ++call % 2 ? "ICON_INVALID" : "SELECTION_AMBIGUOUS", message: "Failed." },
  }));
  const stops: string[] = [];
  const [guarded] = guardAgentToolLoops([importIcons], { onLoopStop: (message) => stops.push(message) });
  for (let attempt = 0; attempt < 6; attempt++) await guarded!.handler!({ action: "commit" }, invocation);
  assert.deepEqual(stops, []);
});

test("loop guard ignores repeated successful page actions whose page can still change", async () => {
  const scroll = fakeTool("browser_scroll", () => "Scrolled down.");
  const stops: string[] = [];
  const [guarded] = guardAgentToolLoops([scroll], { onLoopStop: (message) => stops.push(message) });
  for (let call = 1; call <= 8; call++) {
    assert.equal(await guarded!.handler!({ direction: "down" }, invocation), "Scrolled down.");
  }
  assert.deepEqual(stops, []);
});

test("loop guard resets when a call returns new information", async () => {
  let page = 0;
  const snapshot = fakeTool("browser_snapshot", () => `Page ${Math.floor(page++ / 2)}`);
  const [guarded] = guardAgentToolLoops([snapshot]);
  for (let call = 1; call <= 10; call++) {
    assert.doesNotMatch(String(await guarded!.handler!({}, invocation)), /Loop guard|Stopped/u);
  }
});

test("each stop cause maps to one plain message", () => {
  assert.equal(agentStopMessage("user"), "You stopped the request.");
  assert.equal(agentStopMessage("setup-edited"), "The agent stopped because the Pack setup changed while it worked.");
  assert.equal(agentStopMessage("browser-closed"), "The agent stopped because the shared browser closed.");
  assert.equal(agentStopMessage("browser-taken-over"), "The agent stopped because you took control of the browser.");
  assert.equal(agentStopMessage("browser-share-ended"), "The agent stopped because browser sharing ended.");
  assert.equal(agentStopMessage("window-closed"), "The agent stopped because the app window closed.");
  assert.equal(agentStopMessage("timeout", { timeoutMs: 120_000 }), "The request timed out after 2 minutes.");
  assert.equal(agentStopMessage("tool-loop", { loopMessage: "Loop message." }), "Loop message.");
});

test("explainFailureWithLastToolError names the last failed step instead of a generic Copilot failure", async () => {
  const { explainFailureWithLastToolError } = await import("../src/main/copilot.js");
  const { copilotRequestFailedMessage } = await import("../src/shared/copilot-errors.js");
  const explained = explainFailureWithLastToolError(new Error(copilotRequestFailedMessage), {
    label: "Importing icons",
    reason: "This SVG has active or external content and cannot be previewed safely. (Compute/SVG/compute.svg)",
  }) as Error;
  assert.equal(explained.message,
    "The agent stopped before it finished. The last failed step was \"Importing icons\": This SVG has active or " +
    "external content and cannot be previewed safely. (Compute/SVG/compute.svg). Send a new message to try again.");
  const specific = new Error("You stopped the request.");
  assert.equal(explainFailureWithLastToolError(specific, { label: "x", reason: "y" }), specific);
  const generic = new Error(copilotRequestFailedMessage);
  assert.equal(explainFailureWithLastToolError(generic, undefined), generic);
});
