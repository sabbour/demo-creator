import assert from "node:assert/strict";
import test from "node:test";
import type { Tool, ToolInvocation } from "@microsoft/copilot-sdk";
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

test("Pack capture loop warnings stay valid JSON and retain the concrete gap and next action", async () => {
  let call = 0;
  const capture = fakeTool("pack_capture_evidence", () => JSON.stringify({
    evidenceId: `evidence-${++call}`, captureId: `capture-${call}`, captureReason: "page-already-loaded",
    captureGap: "Open the target again.", review: "auto-masked", nextStep: "Open the target again.",
    captureTargets: [{ selector: "body > section:nth-of-type(1)" }],
    structure: "x".repeat(17_700),
  }));
  const [guarded] = guardAgentToolLoops([capture]);
  for (let index = 0; index < 5; index++) {
    const raw = await guarded!.handler!({}, invocation);
    if (index === 4) {
      assert.equal((raw as { resultType: string }).resultType, "failure");
      assert.match((raw as { textResultForLlm: string }).textResultForLlm, /repeated 5 times/u);
      continue;
    }
    const value = JSON.parse(String(raw)) as { captureGap: string; nextStep: string; loopGuard?: string; omittedFields?: string[]; captureTargets?: unknown[] };
    assert.equal(value.captureGap, "Open the target again.");
    assert.equal(value.nextStep, "Open the target again.");
    assert.deepEqual(value.captureTargets, [{ selector: "body > section:nth-of-type(1)" }]);
    assert.ok(Buffer.byteLength(String(raw)) <= 18_000);
    if (index >= 2) {
      assert.match(value.loopGuard!, /Loop guard/u);
      assert.ok(value.omittedFields?.includes("structure"));
    }
  }
  assert.equal(capture.calls, 5);
});

test("loop guard warns on the 3rd identical browser_list_tabs call, blocks it on the 5th, and ends the turn when the agent keeps calling it", async () => {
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
  assert.match((results[4] as { textResultForLlm: string }).textResultForLlm,
    /^Stopped: browser_list_tabs repeated 5 times without new information\. Do not call browser_list_tabs with these arguments again/u);
  assert.equal((results[5] as { textResultForLlm: string }).textResultForLlm,
    (results[4] as { textResultForLlm: string }).textResultForLlm, "a blocked call returns the block reason");
  assert.deepEqual(stops, [
    "The agent stopped because it kept repeating \"Listing target tabs\" after the step was blocked. " +
      "Send a new message to try a different approach.",
  ]);
  assert.match((results[7] as { textResultForLlm: string }).textResultForLlm, /^Stopped: the agent called blocked steps 3 times/u);
  assert.equal(listTabs.calls, 5, "blocked calls do not reach the tool");
  assert.equal((results[29] as { resultType: string }).resultType, "failure");
});

test("loop guard blocks the same failing call even when other tools run in between, and other tools keep running", async () => {
  const openTab = fakeTool("browser_open_tab", () => ({
    textResultForLlm: "The browser action failed: The browser did not become visible and ready for agent control.",
    resultType: "failure",
  }));
  let snapshots = 0;
  const snapshot = fakeTool("browser_snapshot", () => `Page ${snapshots++}`);
  const stops: string[] = [];
  const [guardedOpen, guardedSnapshot] = guardAgentToolLoops([openTab, snapshot], {
    onLoopStop: (message) => stops.push(message),
  });
  const openResults: Array<{ textResultForLlm: string; resultType: string }> = [];
  for (let call = 1; call <= 4; call++) {
    openResults.push(await guardedOpen!.handler!({ url: "https://github.com/kubernetes/community" }, invocation) as
      { textResultForLlm: string; resultType: string });
    assert.match(String(await guardedSnapshot!.handler!({}, invocation)), /^Page \d+$/u);
  }
  assert.equal(openResults[0]!.textResultForLlm.startsWith("The browser action failed"), true);
  assert.match(openResults[1]!.textResultForLlm,
    /^Loop guard: browser_open_tab repeated 2 times without new information\. .*Last error: The browser did not become visible/u);
  assert.match(openResults[2]!.textResultForLlm, /^Stopped: browser_open_tab repeated 3 times/u);
  assert.match(openResults[3]!.textResultForLlm, /^Stopped: browser_open_tab repeated 3 times/u);
  assert.equal(openTab.calls, 3, "the blocked call does not reach the tool");
  assert.equal(snapshot.calls, 4, "other tools still run after one call is blocked");
  const other = await guardedOpen!.handler!({ url: "https://example.test/" }, invocation) as { textResultForLlm: string };
  assert.match(other.textResultForLlm, /^Loop guard: this error repeated 4 times across steps/u,
    "the same tool with other arguments still runs");
  assert.equal(openTab.calls, 4);
  assert.deepEqual(stops, []);
});

test("loop guard does not block failures on distinct targets, but ends the turn on the fifth failure with the same error", async () => {
  let call = 0;
  const importIcons = fakeTool("pack_import_source_icons", () => JSON.stringify({
    ok: false,
    error: {
      code: "ICON_INVALID",
      message: "This SVG has active or external content and cannot be previewed safely.",
      entryPath: `Category Icons/Icon ${++call}/SVG/icon-${call}.svg`,
    },
  }));
  const listArchive = fakeTool("pack_list_archive_entries", () => JSON.stringify({ ok: true, entryCount: 3 }));
  const stops: string[] = [];
  const failures: string[] = [];
  const [guarded, guardedList] = guardAgentToolLoops([importIcons, listArchive], {
    onLoopStop: (message) => stops.push(message),
    onToolFailure: ({ reason }) => failures.push(reason),
  });
  const results: Array<{ textResultForLlm: string }> = [];
  for (const planId of ["plan-1", "plan-2", "plan-3", "plan-4"]) {
    results.push(await guarded!.handler!({ action: "commit", planId }, invocation) as { textResultForLlm: string });
  }
  assert.doesNotMatch(JSON.stringify(results[1]), /Loop guard|Stopped/u, "distinct targets are not repeats");
  assert.match(results[2]!.textResultForLlm, /^Loop guard: this error repeated 3 times across steps/u);
  assert.equal(importIcons.calls, 4, "no call is blocked");
  assert.deepEqual(stops, []);
  assert.match(String(await guardedList!.handler!({ fileId: "file-1" }, invocation)), /entryCount/u,
    "other tools still run");
  const fifth = await guarded!.handler!({ action: "commit", planId: "plan-5" }, invocation) as { textResultForLlm: string };
  assert.match(fifth.textResultForLlm, /^Stopped: the same error repeated 5 times across steps/u);
  assert.equal(stops.length, 1);
  assert.match(stops[0]!, /failed with the same error: This SVG has active or external content.*5 times/u);
  assert.equal(failures[0],
    "This SVG has active or external content and cannot be previewed safely. (Category Icons/Icon 1/SVG/icon-1.svg)");
});

test("loop guard counts repeats when the agent alternates two failing calls or two no-op calls", async () => {
  const failing = fakeTool("pack_import_source_icons", (args) => JSON.stringify({
    ok: false,
    error: { code: (args as { planId: string }).planId === "a" ? "STALE_HANDLE" : "SELECTION_AMBIGUOUS", message: "Failed." },
  }));
  const [guardedFailing] = guardAgentToolLoops([failing]);
  const failed: string[] = [];
  for (const planId of ["a", "b", "a", "b", "a", "b"]) {
    failed.push((await guardedFailing!.handler!({ action: "commit", planId }, invocation) as { textResultForLlm: string })
      .textResultForLlm);
  }
  assert.match(failed[2]!, /^Loop guard: pack_import_source_icons repeated 2 times/u);
  assert.match(failed[4]!, /^Stopped: pack_import_source_icons repeated 3 times/u);
  assert.match(failed[5]!, /^Stopped: pack_import_source_icons repeated 3 times/u);
  assert.equal(failing.calls, 6);

  const noOp = fakeTool("browser_list_tabs", (args) => `Tabs ${(args as { tabId: string }).tabId}`);
  const [guardedNoOp] = guardAgentToolLoops([noOp]);
  const listed: unknown[] = [];
  for (let call = 0; call < 10; call++) {
    listed.push(await guardedNoOp!.handler!({ tabId: call % 2 ? "b" : "a" }, invocation));
  }
  assert.match(String(listed[4]), /Loop guard: browser_list_tabs repeated 3 times/u);
  assert.match((listed[8] as { textResultForLlm: string }).textResultForLlm, /^Stopped: browser_list_tabs repeated 5 times/u);
  assert.match((listed[9] as { textResultForLlm: string }).textResultForLlm, /^Stopped: browser_list_tabs repeated 5 times/u);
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

test("a successful step after a failed step is reported, so an old failure does not explain a later stop", async () => {
  const events: string[] = [];
  const closeTab = fakeTool("browser_close_tab", () => ({
    textResultForLlm: "tab-1 is the only open tab, so it was not closed.",
    resultType: "failure",
  }));
  const listTabs = fakeTool("browser_list_tabs", () => JSON.stringify({ activeTabId: "tab-1" }));
  const [guardedClose, guardedList] = guardAgentToolLoops([closeTab, listTabs], {
    onToolFailure: ({ toolName }) => events.push(`failure:${toolName}`),
    onToolSuccess: (toolName) => events.push(`success:${toolName}`),
  });
  await guardedClose!.handler!({ tabId: "tab-1" }, invocation);
  await guardedList!.handler!({}, invocation);
  assert.deepEqual(events, ["failure:browser_close_tab", "success:browser_list_tabs"]);
});

test("a tool result over the readable limit is shortened with a hint to narrow the scope", async () => {
  const { toolResultByteLimit } = await import("../src/main/agent-tool-loop-guard.js");
  const large = JSON.stringify({ nodes: Array.from({ length: 2000 }, (_, index) => ({ id: `node-${index}`, role: "region" })) });
  const small = "{\"nodes\":[]}";
  const snapshot = fakeTool("browser_component_snapshot", (args) => (args as { small?: boolean }).small ? small : large);
  const failing = fakeTool("pack_workspace_read", () => ({ textResultForLlm: large, resultType: "failure" }));
  const [guardedSnapshot, guardedRead] = guardAgentToolLoops([snapshot, failing]);
  const capped = String(await guardedSnapshot!.handler!({}, invocation));
  assert.ok(Buffer.byteLength(large) > toolResultByteLimit);
  assert.ok(Buffer.byteLength(capped) <= toolResultByteLimit);
  assert.match(capped, /\[Truncated by Demo Creator: this browser_component_snapshot result has \d+ KB[\s\S]*Narrow the scope/u);
  assert.equal(await guardedSnapshot!.handler!({ small: true }, invocation), small, "a small result is unchanged");
  const failed = await guardedRead!.handler!({}, invocation) as { textResultForLlm: string; resultType: string };
  assert.equal(failed.resultType, "failure");
  assert.ok(Buffer.byteLength(failed.textResultForLlm) <= toolResultByteLimit);
});
