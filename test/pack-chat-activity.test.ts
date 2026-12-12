import assert from "node:assert/strict";
import { mock, test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CreateSessionOptions, Model } from "@microsoft/copilot-sdk";
import type { DraftClient, DraftSession } from "../src/main/copilot.js";
import { PackChatActivity } from "../src/renderer/pack-chat-activity.js";
import { PackChatToolStatusIndicator } from "../src/renderer/pack-chat-tool-status.js";
import { browserToolNames } from "../src/main/browser-tools.js";
import { componentCaptureToolNames } from "../src/main/component-capture-tools.js";
import {
  packChatToolStatusAccessibleText,
  packChatToolStatusTooltip,
  selectPackChatToolStatus,
  type PackChatToolStatusV1,
} from "../src/shared/pack-chat-tool-status.js";
import {
  applyPackChatActivityEvent,
  createPackChatActivityState,
  finalizePackChatActivity,
  isKnownPackChatHostTool,
  packChatActivityEventSchema,
  packChatToolFailureReason,
  sanitizePackChatActivityText,
  summarizePackChatActivity,
  trustedPackChatToolLabel,
  type PackChatActivityEvent,
  type PackChatActivityPayload,
  type PackChatActivityScope,
  type PackChatActivityUpdate,
} from "../src/shared/pack-chat-activity.js";

const moduleMock = mock as unknown as {
  module(specifier: string, options: { exports: Record<string, unknown> }): unknown;
};

type SessionEventHandler = (event: {
  type: string;
  agentId?: string;
  data: Record<string, unknown>;
}) => void;

const sessionHandlers = new Map<string, Set<SessionEventHandler>>();

class FakeSdkSession {
  constructor(private readonly agentName?: string) {}
  rpc = {
    agent: {
      getCurrent: async () => ({ agent: this.agentName ? { name: this.agentName } : null }),
    },
  };
  on(eventType: string, handler: SessionEventHandler): () => void {
    let handlers = sessionHandlers.get(eventType);
    if (!handlers) {
      handlers = new Set();
      sessionHandlers.set(eventType, handlers);
    }
    handlers.add(handler);
    return () => {
      handlers?.delete(handler);
    };
  }
  async sendAndWait(): Promise<unknown> {
    return {
      message: "Checked the shared page.",
      changeSet: null,
      a2uiMessages: [],
    };
  }
  async abort(): Promise<void> {}
  async disconnect(): Promise<void> {}
}

function emitSdkEvent(eventType: string, event: { agentId?: string; data: Record<string, unknown> }): void {
  const handlers = sessionHandlers.get(eventType);
  if (!handlers) return;
  for (const handler of handlers) {
    handler({ type: eventType, ...event });
  }
}

class UnusedSdkExport {}

moduleMock.module("@microsoft/copilot-sdk", {
  exports: {
    CopilotClient: class {
      async start() {}
      async stop() { return []; }
      async getAuthStatus() { return { isAuthenticated: true, authType: "user" }; }
      async listModels(): Promise<Model[]> {
        return [{
          id: "model-live",
          name: "Model Live",
          capabilities: { supports: { vision: false, reasoningEffort: false, structured_outputs: true }, limits: { max_context_window_tokens: 10000 } } as Model["capabilities"],
        }];
      }
      async createSession(config: CreateSessionOptions) {
        return new FakeSdkSession(config.agents?.selected);
      }
    },
    RuntimeConnection: {
      forSpawnedStdio(opts: Record<string, unknown> = {}) {
        return { kind: "spawned-stdio", ...opts };
      },
    },
    CanvasError: UnusedSdkExport,
    createCanvas() { throw new Error("The SDK canvas must not be used."); },
  },
});

moduleMock.module("node:fs/promises", {
  exports: {
    async mkdir() {},
    async readdir() { return []; },
    async rm() {},
  },
});

const copilotModule = import("../src/main/copilot.js");

const intakeScope: PackChatActivityScope = {
  kind: "intake",
  intakeId: "intake-1",
  intakeRevision: 2,
};

const workspaceScope: PackChatActivityScope = {
  kind: "workspace",
  workspaceKind: "components",
  binding: {
    workspaceId: "pack-1",
    expectedWorkspaceRevision: 3,
    requestId: null,
    candidateId: null,
    expectedCandidateRevision: null,
    candidateHash: null,
    browserEpoch: null,
  },
};

function makeEvent(
  sequence: number,
  payload: PackChatActivityPayload,
  overrides: Partial<Pick<PackChatActivityEvent, "requestId" | "scope">> = {},
): PackChatActivityEvent {
  return packChatActivityEventSchema.parse({
    requestId: overrides.requestId ?? "req-1",
    sequence,
    scope: overrides.scope ?? intakeScope,
    ...payload,
  });
}

test("applies incremental ordering and correlates concurrent same-name tool calls out of order", () => {
  let state = createPackChatActivityState("req-1", intakeScope);
  state = applyPackChatActivityEvent(state, makeEvent(1, { type: "start" }));
  state = applyPackChatActivityEvent(state, makeEvent(2, { type: "intent", intent: "Checking the shared page" }));
  assert.equal(summarizePackChatActivity(state), "Checking the shared page");
  state = applyPackChatActivityEvent(state, makeEvent(3, { type: "tool-start", toolCallId: "call-1", label: "Inspecting shared page" }));
  assert.equal(summarizePackChatActivity(state), "Inspecting shared page…");
  state = applyPackChatActivityEvent(state, makeEvent(4, { type: "tool-start", toolCallId: "call-2", label: "Inspecting shared page" }));
  state = applyPackChatActivityEvent(state, makeEvent(5, { type: "tool-progress", toolCallId: "call-1", completed: 2, total: 5 }));
  assert.equal(state.tools[0]?.progressMessage, "2 of 5");
  // Out-of-order completion: call-2 succeeds before call-1 fails.
  state = applyPackChatActivityEvent(state, makeEvent(6, { type: "tool-complete", toolCallId: "call-2", success: true }));
  state = applyPackChatActivityEvent(state, makeEvent(7, { type: "tool-complete", toolCallId: "call-1", success: false }));
  state = applyPackChatActivityEvent(state, makeEvent(8, { type: "skill-invoked", skillName: "pack-canvas-protocol" }));
  state = applyPackChatActivityEvent(state, makeEvent(9, { type: "skill-invoked", skillName: "pack-canvas-protocol" }));

  assert.equal(state.lastSequence, 9);
  assert.equal(state.intent, "Checking the shared page");
  assert.deepEqual(state.skills, ["pack-canvas-protocol"]);
  assert.deepEqual(state.tools, [
    { toolCallId: "call-1", label: "Inspecting shared page", status: "failed" },
    { toolCallId: "call-2", label: "Inspecting shared page", status: "complete" },
  ]);

  // Duplicate or lower sequence events are ignored.
  const unchanged = applyPackChatActivityEvent(state, makeEvent(9, { type: "intent", intent: "Stale" }));
  assert.equal(unchanged, state);

  state = applyPackChatActivityEvent(state, makeEvent(10, { type: "complete" }));
  assert.equal(state.status, "complete");
  assert.equal(summarizePackChatActivity(state), "Used 2 tools");
});

test("ignores events for mismatched requestId, scope, or after terminal stop/error", () => {
  let state = createPackChatActivityState("req-1", workspaceScope);
  state = applyPackChatActivityEvent(state, makeEvent(1, { type: "start" }, { scope: workspaceScope }));
  state = applyPackChatActivityEvent(
    state,
    makeEvent(2, { type: "tool-start", toolCallId: "call-1", label: "Finding icons on page" }, { scope: workspaceScope }),
  );

  // Wrong requestId
  assert.equal(
    applyPackChatActivityEvent(
      state,
      makeEvent(3, { type: "tool-complete", toolCallId: "call-1", success: true }, { requestId: "req-other", scope: workspaceScope }),
    ),
    state,
  );

  // Wrong binding revision
  assert.equal(
    applyPackChatActivityEvent(
      state,
      makeEvent(3, { type: "tool-complete", toolCallId: "call-1", success: true }, {
        scope: {
          ...workspaceScope,
          binding: { ...workspaceScope.binding, expectedWorkspaceRevision: 99 },
        },
      }),
    ),
    state,
  );

  // Stopping marks still-running tools as stopped and ignores late events.
  state = applyPackChatActivityEvent(state, makeEvent(3, { type: "stopped" }, { scope: workspaceScope }));
  assert.equal(state.status, "stopped");
  assert.equal(state.tools[0]?.status, "stopped");
  assert.equal(summarizePackChatActivity(state), "Stopped (1 tool)");

  const afterStop = applyPackChatActivityEvent(
    state,
    makeEvent(4, { type: "tool-complete", toolCallId: "call-1", success: true }, { scope: workspaceScope }),
  );
  assert.equal(afterStop, state);
});

test("terminal caller outcomes finish missed request events and preserve earlier terminal outcomes", () => {
  let state = createPackChatActivityState("req-final", intakeScope);
  state = applyPackChatActivityEvent(state, makeEvent(1, { type: "start" }, { requestId: "req-final" }));
  state = applyPackChatActivityEvent(
    state,
    makeEvent(2, {
      type: "tool-start",
      toolCallId: "call-running",
      label: "Inspecting shared page",
    }, { requestId: "req-final" }),
  );

  const completed = finalizePackChatActivity(state, "complete");
  assert.equal(completed.status, "complete");
  assert.equal(completed.tools[0]?.status, "unknown");

  state = {
    ...createPackChatActivityState("req-final", intakeScope),
    tools: [
      { toolCallId: "call-failed", label: "Inspecting shared page", status: "failed" },
      { toolCallId: "call-missed", label: "Finding icons on page", status: "running" },
    ],
  };
  state = applyPackChatActivityEvent(
    state,
    makeEvent(2, {
      type: "tool-complete",
      toolCallId: "call-failed",
      success: false,
    }, { requestId: "req-final" }),
  );
  const failed = finalizePackChatActivity(state, "error");
  assert.equal(failed.status, "error");
  assert.equal(failed.tools[0]?.status, "failed");
  assert.equal(failed.tools[1]?.status, "failed");
  assert.equal(finalizePackChatActivity(failed, "complete"), failed);
});

test("maps browser and Pack tools to human-readable labels, but not unknown tools", () => {
  const labels = {
    director_get_work_state: "Checking workspace state",
    director_coordinate_request: "Delegating request to owner",
    director_propose_worker_plan: "Planning worker tasks",
    director_report_status: "Reporting task progress",
    browser_list_viewports: "Listing page viewports",
    browser_set_viewport: "Changing browser viewport",
    browser_screenshot: "Capturing browser screenshot",
    browser_hover: "Hovering over element",
    browser_select: "Selecting page option",
    browser_scroll_to_element: "Scrolling to element",
    browser_state: "Reading browser state",
    browser_read_page: "Reading page details",
    browser_viewport_screenshot: "Capturing viewport screenshot",
    browser_component_styles: "Reading component styles",
    browser_component_fonts: "Reading component fonts",
    browser_component_snapshot: "Measuring component structure",
    browser_component_state: "Inspecting component state",
    browser_component_breakpoints: "Measuring responsive breakpoints",
    browser_component_css: "Reading source CSS rules",
    browser_compare_component_screenshots: "Comparing component screenshots",
    browser_compare_pattern_screenshots: "Comparing pattern screenshots",
    pack_list_dependency_choices: "Listing accepted icon Packs",
    pack_propose_dependency_pin: "Pinning icon Pack dependency",
    pack_search_dependency_icons: "Searching pinned icon library",
    pack_pattern_write: "Saving page pattern",
    pack_pattern_remove: "Removing page pattern",
    pack_evidence_list: "Listing Pack evidence",
    pack_evidence_read: "Reading Pack evidence",
    pack_workspace_run: "Running Pack script",
    pack_inventory_status: "Checking icon inventory",
    pack_download_icons: "Downloading icon Pack",
    pack_request_download: "Requesting icon download",
  } as const;
  const knownTools = [
    "director_get_work_state",
    "director_coordinate_request",
    "director_propose_worker_plan",
    "director_report_status",
    ...browserToolNames,
    ...componentCaptureToolNames,
    "browser_state",
    "browser_read_page",
    "browser_viewport_screenshot",
    "pack_fetch_source_file",
    "pack_list_archive_entries",
    "pack_import_source_icons",
    "pack_list_dependency_choices",
    "pack_propose_dependency_pin",
    "pack_search_dependency_icons",
    "pack_workspace_list",
    "pack_workspace_read",
    "pack_workspace_write",
    "pack_component_write",
    "pack_component_remove",
    "pack_pattern_write",
    "pack_pattern_remove",
    "pack_record_schema",
    "pack_capture_evidence",
    "pack_evidence_list",
    "pack_evidence_read",
    "pack_workspace_run",
    "pack_inventory_status",
    "pack_download_icons",
    "pack_request_download",
    "pack_build",
  ];
  for (const toolName of knownTools) {
    assert.equal(isKnownPackChatHostTool(toolName), true, toolName);
    assert.notEqual(trustedPackChatToolLabel(toolName), "Running tool", toolName);
  }
  for (const [toolName, label] of Object.entries(labels)) {
    assert.equal(trustedPackChatToolLabel(toolName), label);
  }
  assert.equal(trustedPackChatToolLabel("browser_snapshot"), "Inspecting shared page");
  assert.equal(trustedPackChatToolLabel("browser_explore"), "Exploring shared page");
  assert.equal(trustedPackChatToolLabel("secret_internal_tool"), "Running tool");
  assert.equal(isKnownPackChatHostTool("secret_internal_tool"), false);
  assert.equal(trustedPackChatToolLabel(null), "Running tool");
});

test("redacts secret sentinels and bounds text", () => {
  const redacted = sanitizePackChatActivityText(
    "Fetching https://alice:SENTINEL_PASS@example.com with Bearer SENTINEL_BEARER token=SENTINEL_TOK ghp_SENTINEL1234567890",
    200,
  );
  assert.ok(redacted);
  assert.equal(redacted.includes("SENTINEL"), false);
  assert.match(redacted, /\[redacted\]/);

  const bounded = sanitizePackChatActivityText("a".repeat(200), 40);
  assert.equal(bounded?.length, 40);
  assert.ok(bounded?.endsWith("…"));
});

test("CopilotService forwards safe SDK tool/intent events, ignores reasoning, and blocks late updates after abort", async () => {
  sessionHandlers.clear();
  const { CopilotService } = await copilotModule;

  let capturedListener: ((update: PackChatActivityUpdate) => void) | undefined;
  let unsubscribed = false;
  let resolveSend!: (value: unknown) => void;
  const sendPromise = new Promise<unknown>((resolve) => { resolveSend = resolve; });

  const customClient: DraftClient = {
    async start() {},
    async stop() { return []; },
    async getAuthStatus() { return { isAuthenticated: true, authType: "user" }; },
    async listModels() {
      return [{
        id: "model-live",
        name: "Model Live",
        capabilities: { supports: { vision: false, reasoningEffort: false, structured_outputs: true }, limits: { max_context_window_tokens: 10000 } } as Model["capabilities"],
      }];
    },
    async createSession(config: CreateSessionOptions): Promise<DraftSession> {
      return {
        getSelectedAgent: async () => config.agents?.selected ?? null,
        onPackActivity(listener) {
          capturedListener = listener;
          return () => { unsubscribed = true; };
        },
        async sendAndWait() {
          return sendPromise;
        },
        async abort() {},
        async disconnect() {},
      };
    },
  };

  const service = new CopilotService("unused-test-path", () => customClient);
  await service.check();

  const controller = new AbortController();
  const updates: PackChatActivityUpdate[] = [];
  const pending = service.generatePackChatResponse(
    "Inspect the page",
    "model-live",
    [],
    controller.signal,
    undefined,
    (update) => updates.push(update),
  );

  // Wait for createSession + onPackActivity subscription.
  await new Promise<void>((resolve) => setTimeout(resolve, 10));
  assert.ok(capturedListener);

  capturedListener({ type: "intent", intent: "Inspecting page" });
  capturedListener({ type: "tool-start", toolCallId: "c1", label: "Inspecting shared page" });
  controller.abort();

  await assert.rejects(pending, /stopped/i);
  assert.equal(unsubscribed, true);

  // Late update after abort must be ignored.
  capturedListener({ type: "tool-complete", toolCallId: "c1", success: true });
  assert.deepEqual(updates, [
    { type: "intent", intent: "Inspecting page" },
    { type: "tool-start", toolCallId: "c1", label: "Inspecting shared page" },
  ]);

  resolveSend({ message: "late", changeSet: null, a2uiMessages: [] });
});

test("default SDK client maps tool/intent events safely without exposing reasoning deltas", async () => {
  sessionHandlers.clear();
  const { CopilotService } = await copilotModule;
  const service = new CopilotService("unused-test-path");
  await service.check();

  const controller = new AbortController();
  const updates: PackChatActivityUpdate[] = [];

  // Override FakeSdkSession.sendAndWait temporarily by spying via sessionHandlers during the call.
  const originalSend = FakeSdkSession.prototype.sendAndWait;
  FakeSdkSession.prototype.sendAndWait = async function () {
    assert.equal(sessionHandlers.has("assistant.reasoning"), false);
    assert.equal(sessionHandlers.has("assistant.reasoning_delta"), true);
    emitSdkEvent("assistant.reasoning_delta", {
      data: { deltaContent: "SECRET_REASONING_SENTINEL" },
    });

    emitSdkEvent("assistant.intent", { data: { intent: "Checking Bearer SECRET_SENTINEL_123" } });
    emitSdkEvent("tool.execution_start", {
      data: {
        toolCallId: "t1",
        toolName: "browser_snapshot",
        toolTitle: "SECRET_PAGE_TITLE",
        arguments: { secret: "SECRET_ARG" },
      },
    });
    emitSdkEvent("tool.execution_start", {
      data: {
        toolCallId: "t-unknown",
        toolName: "custom_unlisted_tool",
      },
    });
    emitSdkEvent("tool.execution_start", {
      agentId: "subagent-1",
      data: { toolCallId: "t-sub", toolName: "browser_click" },
    });
    // Free-form progressMessage with an unlabelled secret sentinel must never be relayed.
    emitSdkEvent("tool.execution_progress", {
      data: {
        toolCallId: "t1",
        progressMessage: "UNLABELLED_PAGE_SECRET_999",
        structuredContent: { completed: 2, total: 5, raw: "SECRET_STRUCTURED" },
      },
    });
    // Unknown tools cannot relay even structured progress.
    emitSdkEvent("tool.execution_progress", {
      data: {
        toolCallId: "t-unknown",
        progressMessage: "UNLABELLED_UNKNOWN_TOOL_SECRET",
        structuredContent: { completed: 1, total: 3 },
      },
    });
    emitSdkEvent("tool.execution_complete", {
      data: {
        toolCallId: "t1",
        success: false,
        error: { message: "The browser action failed: The tab limit is reached. token=SECRET_TOKEN" },
        result: { content: "SECRET_RESULT" },
      },
    });
    emitSdkEvent("skill.invoked", {
      data: {
        name: "pack-canvas-protocol",
        source: "custom",
        content: "SECRET_SKILL_BODY",
        path: "C:\\secret\\path\\SKILL.md",
      },
    });
    return originalSend.call(this);
  };

  try {
    await service.generatePackChatResponse(
      "Inspect the page",
      "model-live",
      [],
      controller.signal,
      undefined,
      (update) => updates.push(update),
    );
  } finally {
    FakeSdkSession.prototype.sendAndWait = originalSend;
  }

  const serialized = JSON.stringify(updates);
  assert.equal(serialized.includes("SECRET_"), false);
  assert.equal(serialized.includes("UNLABELLED_"), false);
  assert.deepEqual(updates, [
    { type: "intent", intent: "Checking Bearer [redacted]" },
    { type: "tool-start", toolCallId: "t1", label: "Inspecting shared page" },
    { type: "tool-start", toolCallId: "t-unknown", label: "Running tool" },
    { type: "tool-progress", toolCallId: "t1", completed: 2, total: 5 },
    { type: "tool-complete", toolCallId: "t1", success: false, reason: "The tab limit is reached. token=[redacted]" },
    { type: "skill-invoked", skillName: "pack-canvas-protocol" },
  ]);

  let uiState = createPackChatActivityState("req-1", intakeScope);
  let seq = 1;
  uiState = applyPackChatActivityEvent(uiState, makeEvent(seq++, { type: "start" }));
  for (const update of updates) {
    uiState = applyPackChatActivityEvent(uiState, makeEvent(seq++, update));
  }
  const uiSerialized = JSON.stringify(uiState);
  assert.equal(uiSerialized.includes("UNLABELLED_"), false);
  assert.equal(uiSerialized.includes("SECRET_"), false);
  assert.equal(uiState.tools[0]?.status, "failed");
});

test("PackChatActivity renders a polite status live region and accessible collapsible toggle", () => {
  let state = createPackChatActivityState("req-a11y", intakeScope);
  state = applyPackChatActivityEvent(state, makeEvent(1, { type: "start" }, { requestId: "req-a11y" }));
  state = applyPackChatActivityEvent(
    state,
    makeEvent(2, { type: "tool-start", toolCallId: "t1", label: "Inspecting shared page" }, { requestId: "req-a11y" }),
  );
  const html = renderToStaticMarkup(React.createElement(PackChatActivity, { state }));
  assert.match(html, /role="status"/u);
  assert.match(html, /aria-live="polite"/u);
  assert.match(html, /aria-atomic="true"/u);
  assert.match(html, /aria-expanded="true"/u);
  assert.match(html, /aria-controls="/u);
  assert.match(html, /Inspecting shared page/u);
  assert.doesNotMatch(html, /— 0 of/u);
});

test("PackChatActivity renders truthful byte progress bars for known and unknown totals", () => {
  const known = createPackChatActivityState("req-known", intakeScope);
  const knownStart = applyPackChatActivityEvent(known, makeEvent(1, {
    type: "tool-start", toolCallId: "download", label: "Downloading icon source",
  }, { requestId: "req-known" }));
  const knownProgress = applyPackChatActivityEvent(knownStart, makeEvent(2, {
    type: "tool-progress",
    toolCallId: "download",
    completed: 79_535_717,
    total: 104_857_600,
    unit: "bytes",
  }, { requestId: "req-known" }));
  const knownMarkup = renderToStaticMarkup(
    React.createElement(PackChatActivity, { state: knownProgress }),
  );
  assert.match(knownMarkup, /aria-label="Downloading icon source progress"/u);
  assert.match(knownMarkup, /role="progressbar"/u);
  assert.match(knownMarkup, /aria-valuenow=/u);
  assert.match(knownMarkup, /76 MB of 100 MB/u);
  assert.match(knownMarkup, />75%/u);

  const unknownProgress = applyPackChatActivityEvent(knownStart, makeEvent(2, {
    type: "tool-progress",
    toolCallId: "download",
    completed: 1_572_864,
    unit: "bytes",
  }, { requestId: "req-known" }));
  const unknownMarkup = renderToStaticMarkup(
    React.createElement(PackChatActivity, { state: unknownProgress }),
  );
  assert.match(unknownMarkup, /role="progressbar"/u);
  assert.doesNotMatch(unknownMarkup, /aria-valuenow=/u);
  assert.match(unknownMarkup, /1\.5 MB received/u);
});

test("Pack Chat tool status has accessible idle, running, and unavailable text", () => {
  for (const status of ["idle", "running", "unavailable"] as const) {
    const html = renderToStaticMarkup(
      React.createElement(PackChatToolStatusIndicator, { status }),
    );
    assert.match(html, /role="status"/u);
    assert.match(html, /aria-live="polite"/u);
    assert.ok(html.includes(packChatToolStatusAccessibleText(status)));
    assert.ok(html.includes(packChatToolStatusTooltip(status)));
  }
  assert.match(packChatToolStatusTooltip("running"), /Chat, browser, and canvas remain on the host/u);
  assert.match(packChatToolStatusAccessibleText("idle"), /No isolated Pack workspace tool/u);
  assert.match(packChatToolStatusTooltip("idle"), /No isolated Pack workspace tool/u);
});

test("Pack Chat tool status ignores stale workspace and task updates", () => {
  const status: PackChatToolStatusV1 = {
    schemaVersion: 1,
    workspaceId: "pack-current",
    workspaceKind: "components",
    taskId: "task-current",
    status: "running",
  };
  assert.equal(selectPackChatToolStatus(status, "pack-current", "task-current"), "running");
  assert.equal(selectPackChatToolStatus(status, "pack-other", "task-current"), "idle");
  assert.equal(selectPackChatToolStatus(status, "pack-current", "task-other"), "idle");
  assert.equal(selectPackChatToolStatus(status, null, "task-current"), "idle");
  assert.equal(selectPackChatToolStatus(null, "pack-current", "task-current"), "idle");
});

test.after(() => mock.restoreAll());

test("a failed host tool shows its short reason as secondary text and on hover", () => {
  const reason = packChatToolFailureReason(
    "browser_open_tab",
    "The browser action failed: The browser did not become visible and ready for agent control.",
  );
  assert.equal(reason, "The browser did not become visible and ready for agent control.");
  assert.equal(packChatToolFailureReason("pack_import_source_icons",
    JSON.stringify({ ok: false, error: { code: "BUSY", message: "Wait for the current download to finish." } })),
  "Wait for the current download to finish.");
  assert.equal(packChatToolFailureReason("unknown_tool", "secret detail"), undefined);

  let state = createPackChatActivityState("req-reason", intakeScope);
  state = applyPackChatActivityEvent(state, makeEvent(1, {
    type: "tool-start", toolCallId: "call-open", label: "Opening target tab",
  }, { requestId: "req-reason" }));
  state = applyPackChatActivityEvent(state, makeEvent(2, {
    type: "tool-complete", toolCallId: "call-open", success: false, reason: reason!,
  }, { requestId: "req-reason" }));
  assert.equal(state.tools[0]?.failureReason, reason);
  const markup = renderToStaticMarkup(React.createElement(PackChatActivity, { state }));
  assert.match(markup, /title="The browser did not become visible and ready for agent control\."/u);
  assert.match(markup, /class="pack-chat-activity-tool-reason">The browser did not become visible/u);
});

test("an adopted Pack Chat request ends only on its own terminal stream event", async () => {
  const { endsAdoptedPackChatRequest } = await import("../src/shared/pack-chat-activity.js");
  assert.equal(endsAdoptedPackChatRequest("request-1", { type: "complete", requestId: "request-1" }), true);
  assert.equal(endsAdoptedPackChatRequest("request-1", { type: "error", requestId: "request-1" }), true);
  assert.equal(endsAdoptedPackChatRequest("request-1", { type: "cancelled", requestId: "request-1" }), true);
  assert.equal(endsAdoptedPackChatRequest("request-1", { type: "delta", requestId: "request-1" }), false);
  assert.equal(endsAdoptedPackChatRequest("request-1", { type: "complete", requestId: "request-2" }), false);
  assert.equal(endsAdoptedPackChatRequest(null, { type: "complete", requestId: "request-1" }), false);
});

test("sandbox executionContext enriches a running tool row without duplicating or resetting progress and survives terminal outcomes", async () => {
  const { chatStreamEventSchema } = await import("../src/shared/chat-stream.js");
  assert.throws(() => chatStreamEventSchema.parse({
    agent: "Pack",
    requestId: "req-1",
    sequence: 1,
    binding: { kind: "pack-intake", intakeId: "intake-1", intakeRevision: 1 },
    type: "tool-start",
    toolCallId: "call-1",
    label: "Building Pack",
    executionContext: "host",
  }));

  let state = createPackChatActivityState("req-sandbox", workspaceScope);
  state = applyPackChatActivityEvent(state, makeEvent(1, {
    type: "tool-start",
    toolCallId: "call-1",
    label: "Building Pack",
  }, { requestId: "req-sandbox", scope: workspaceScope }));
  state = applyPackChatActivityEvent(state, makeEvent(2, {
    type: "tool-progress",
    toolCallId: "call-1",
    completed: 3,
    total: 10,
  }, { requestId: "req-sandbox", scope: workspaceScope }));
  // ACK arrives while running: enrich in-place without duplicating or resetting progress.
  state = applyPackChatActivityEvent(state, makeEvent(3, {
    type: "tool-start",
    toolCallId: "call-1",
    label: "Building Pack",
    executionContext: "sandbox",
  }, { requestId: "req-sandbox", scope: workspaceScope }));
  assert.equal(state.tools.length, 1);
  assert.equal(state.tools[0]?.executionContext, "sandbox");
  assert.equal(state.tools[0]?.progressMessage, "3 of 10");

  // Host tool without executionContext stays unlabeled.
  state = applyPackChatActivityEvent(state, makeEvent(4, {
    type: "tool-start",
    toolCallId: "call-host",
    label: "Inspecting shared page",
  }, { requestId: "req-sandbox", scope: workspaceScope }));

  const runningMarkup = renderToStaticMarkup(React.createElement(PackChatActivity, { state }));
  assert.match(runningMarkup, /data-tool-call-id="call-1"[^>]*>.*Building Pack.*Sandbox/u);
  assert.doesNotMatch(runningMarkup, /data-tool-call-id="call-host"[^>]*>.*Sandbox/u);
  assert.doesNotMatch(
    runningMarkup,
    /data-tool-call-id="call-host"[^>]*>.*pack-chat-activity-sandbox-icon/u,
  );
  assert.match(
    runningMarkup,
    /class="pack-chat-activity-tool-context"[^>]*>.*pack-chat-activity-sandbox-icon.*aria-hidden="true".*Sandbox/u,
  );

  // Retained across complete, failed, and stopped.
  const completedState = applyPackChatActivityEvent(state, makeEvent(5, {
    type: "tool-complete",
    toolCallId: "call-1",
    success: true,
  }, { requestId: "req-sandbox", scope: workspaceScope }));
  assert.equal(completedState.tools[0]?.executionContext, "sandbox");

  const failedState = applyPackChatActivityEvent(state, makeEvent(5, {
    type: "tool-complete",
    toolCallId: "call-1",
    success: false,
    reason: "Build failed",
  }, { requestId: "req-sandbox", scope: workspaceScope }));
  assert.equal(failedState.tools[0]?.executionContext, "sandbox");

  const stoppedState = finalizePackChatActivity(state, "stopped");
  assert.equal(stoppedState.tools[0]?.executionContext, "sandbox");
  assert.equal(stoppedState.tools[1]?.executionContext, undefined);
});

test("CopilotService.reportPackToolExecutionContext joins open calls by requestId and toolCallId and ignores stale or finished calls", async () => {
  sessionHandlers.clear();
  const { CopilotService } = await copilotModule;
  const service = new CopilotService("unused-test-dir");
  await service.check();

  const updates: PackChatActivityUpdate[] = [];
  let releaseSend!: () => void;
  const sendGate = new Promise<void>((resolve) => { releaseSend = resolve; });

  const originalSend = FakeSdkSession.prototype.sendAndWait;
  FakeSdkSession.prototype.sendAndWait = async () => {
    emitSdkEvent("tool.execution_start", { data: { toolCallId: "call-1", toolName: "pack_build" } });
    // Mismatched requestId is ignored.
    service.reportPackToolExecutionContext("wrong-req", "call-1", "sandbox");
    // Matching requestId enriches open call.
    service.reportPackToolExecutionContext("req-live", "call-1", "sandbox");
    emitSdkEvent("tool.execution_complete", { data: { toolCallId: "call-1", success: true } });
    // Finished call is ignored.
    service.reportPackToolExecutionContext("req-live", "call-1", "sandbox");
    await sendGate;
    return { message: "Done.", changeSet: null, a2uiMessages: [] };
  };
  try {
    const promise = service.generatePackChatResponse(
      "Build the pack.",
      "model-live",
      [],
      new AbortController().signal,
      undefined,
      (update) => updates.push(update),
      undefined,
      "req-live",
    );
    releaseSend();
    await promise;
  } finally {
    FakeSdkSession.prototype.sendAndWait = originalSend;
  }

  assert.deepEqual(updates, [
    { type: "tool-start", toolCallId: "call-1", label: "Building Pack" },
    { type: "tool-start", toolCallId: "call-1", label: "Building Pack", executionContext: "sandbox" },
    { type: "tool-complete", toolCallId: "call-1", success: true, executionContext: "sandbox" },
  ]);
});

test("tool-status updates running tool progressMessage and summary without requiring a known total", () => {
  const scope: PackChatActivityScope = {
    kind: "intake",
    intakeId: "intake-1",
    intakeRevision: 1,
  };
  let state = createPackChatActivityState("req-1", scope);
  state = applyPackChatActivityEvent(state, {
    requestId: "req-1",
    sequence: 1,
    scope,
    type: "tool-start",
    toolCallId: "dl-1",
    label: "Downloading icon source",
  });
  state = applyPackChatActivityEvent(state, {
    requestId: "req-1",
    sequence: 2,
    scope,
    type: "tool-status",
    toolCallId: "dl-1",
    message: "1024 bytes",
  });
  assert.equal(state.tools[0]?.progressMessage, "1024 bytes");
  assert.equal(summarizePackChatActivity(state), "Downloading icon source: 1024 bytes");
});

test("CopilotService.reportPackToolStatus binds to requestId and ignores finished, mismatched, or late callbacks", async () => {
  sessionHandlers.clear();
  const { CopilotService } = await copilotModule;
  const service = new CopilotService("unused-test-dir");
  await service.check();
  const updates: PackChatActivityUpdate[] = [];

  const originalSend = FakeSdkSession.prototype.sendAndWait;
  FakeSdkSession.prototype.sendAndWait = async () => {
    emitSdkEvent("tool.execution_start", { data: { toolCallId: "dl-1", toolName: "pack_fetch_source_file" } });
    // Mismatched requestId is ignored.
    service.reportPackToolStatus("wrong-req", "dl-1", "512 bytes");
    // Matching requestId and open toolCallId emits tool-status.
    service.reportPackToolStatus("req-live", "dl-1", "512 bytes");
    emitSdkEvent("tool.execution_complete", { data: { toolCallId: "dl-1", success: true } });
    // Finished call is ignored.
    service.reportPackToolStatus("req-live", "dl-1", "1024 bytes");
    return { message: "Done.", changeSet: null, a2uiMessages: [] };
  };
  try {
    await service.generatePackChatResponse(
      "Download icons.",
      "model-live",
      [],
      new AbortController().signal,
      undefined,
      (update) => updates.push(update),
      undefined,
      "req-live",
    );
    // Late callback after request completion is ignored.
    service.reportPackToolStatus("req-live", "dl-1", "Late update");
  } finally {
    FakeSdkSession.prototype.sendAndWait = originalSend;
  }

  assert.deepEqual(updates, [
    { type: "tool-start", toolCallId: "dl-1", label: "Downloading icon source" },
    { type: "tool-status", toolCallId: "dl-1", message: "512 bytes" },
    { type: "tool-complete", toolCallId: "dl-1", success: true },
  ]);
});
