import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as ts from "typescript";
import { ComposerSettings } from "../src/renderer/composer-settings.js";
import { rendererErrorText } from "../src/renderer/renderer-error-text.js";
import type { ChatExecutionMode } from "../src/shared/chat.js";
import { sampleProject } from "./helpers.js";

function loadRendererSendChatRequest(context: Record<string, unknown>, source: string): () => Promise<void> {
  const file = ts.createSourceFile("renderer.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = file.statements.find((statement) =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === "sendChatRequest"
  );
  assert.ok(declaration && ts.isFunctionDeclaration(declaration), "Expected function sendChatRequest.");
  const start = declaration.getStart(file);
  const end = declaration.getEnd();
  const js = ts.transpileModule(source.slice(start, end), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
  }).outputText;
  return runInNewContext(`(function(){ ${js}; return sendChatRequest; })()`, context) as () => Promise<void>;
}

function makeSendChatRequestHarness(mode: ChatExecutionMode) {
  const project = sampleProject();
  const appended: Array<{ role: string; text: string; outcome: string; cardKind: unknown }> = [];
  const appliedSnapshots: Array<{ project: unknown; version: string }> = [];
  const openedCanvases: unknown[][] = [];
  const sendCalls: unknown[][] = [];
  const notices: Array<{ text: string; isError: boolean }> = [];

  const updatedProject = structuredClone(project);
  updatedProject.editions[0]!.story.cues[0]!.narration = "Autopilot applied narration.";

  const context: Record<string, unknown> = {
    project,
    version: "a".repeat(64),
    copilotReady: true,
    metadataNeedsRetry: false,
    selectedModelId: "model-1",
    selectedReasoningEffort: "",
    storyChatExecutionMode: mode,
    chatRequestActive: false,
    chatBusy: false,
    chatCandidate: null,
    chatBatchCandidate: null,
    chatUndoId: null,
    chatBatchUndoId: null,
    chatBatchAppliedChange: null,
    chatRequestDetails: null,
    chatBatchRequestDetails: null,
    chatStream: null,
    chatFailure: null,
    chatRequestDispatched: false,
    chatTranscriptQuiet: false,
    chatRequestGeneration: 0,
    activeChatMessageId: "",
    currentChatSessionId: "",
    chatSessionScopeOverride: null,
    replyToSelectedTask: false,
    selectedProjectConversation: null,
    chatMentions: [],
    composerValueBeforeInput: "Edit the intro",
    localVoiceController: null,
    chatProposalHistory: new Map(),
    chatState: { sessions: [], messages: [] },
    chatMessageInput: { value: "Edit the intro" },
    chatHistory: { setAttribute() {} },
    chatRequestStatus: { textContent: "" },
    isWorkspaceBusy: () => false,
    isDirty: () => false,
    projectConflict: false,
    getChatSelection: () => ({ editionIds: ["edition-1"], referenceContexts: [], error: null }),
    currentProjectPackReferences: () => [],
    getPackReferenceMessageError: () => null,
    queueChatHistoryBottom: () => {},
    proposalMatchesChatScope: () => true,
    isPendingChatProposalStale: () => false,
    renderChatPanel: () => {},
    render: () => {},
    updateHeader: () => {},
    clearChatRequestDetails: () => {},
    beginChatStream: () => () => {},
    bindChatStreamNode: () => {},
    markChatStreamIncomplete: () => {},
    getActiveChatStream: () => null,
    markComposerDraftChange: () => {},
    refreshCopilotUsage: () => {},
    updateChatOutcome: () => {},
    retainChatMetadataError: () => {},
    persistChatState: async () => true,
    openCanvas: (...args: unknown[]) => { openedCanvases.push(args); },
    ensureBatchEditionCanvases: () => {},
    setNotice: (text: string, isError = false) => { notices.push({ text, isError }); },
    applySnapshot: (snapshot: { project: unknown; version: string }) => {
      appliedSnapshots.push(snapshot);
      context.project = snapshot.project;
      context.version = snapshot.version;
    },
    appendChatMessage: (role: string, text: string, outcome: string, cardKind: unknown) => {
      appended.push({ role, text, outcome, cardKind });
      return `msg-${appended.length}`;
    },
    updateChatProposalAfterSend: () => {
      throw new Error("updateChatProposalAfterSend must not run for Plan or applied Autopilot results.");
    },
    rendererErrorText,
    structuredClone,
    newId: () => "id-1",
    window: {
      demoCreator: {
        ensureChatSession: async () => "11111111-1111-4111-8111-111111111111",
        sendChatRequest: async (...args: unknown[]) => {
          sendCalls.push(args);
          if (mode === "plan") {
            return {
              mode: "plan",
              sessionId: "11111111-1111-4111-8111-111111111111",
              assistantMessageId: "22222222-2222-4222-8222-222222222222",
              candidate: {
                message: "1. Update the first cue narration.",
                candidateId: "33333333-3333-4333-8333-333333333333",
                requestId: "44444444-4444-4444-8444-444444444444",
                projectId: project.id,
                editionId: "edition-1",
                projectVersion: "a".repeat(64),
                story: project.editions[0]!.story,
                diff: []
              },
              details: { requestId: "44444444-4444-4444-8444-444444444444" }
            };
          }
          return {
            mode: "autopilot",
            sessionId: "11111111-1111-4111-8111-111111111111",
            assistantMessageId: "22222222-2222-4222-8222-222222222222",
            candidate: {
              message: "Updated the first cue narration.",
              candidateId: "33333333-3333-4333-8333-333333333333",
              requestId: "44444444-4444-4444-8444-444444444444",
              projectId: project.id,
              editionId: "edition-1",
              projectVersion: "a".repeat(64),
              story: updatedProject.editions[0]!.story,
              diff: [{ id: "diff-1", kind: "changed", subject: "cue", cueId: "cue-1", label: "Cue cue-1 narration", before: "old", after: "new" }]
            },
            applied: {
              snapshot: { project: updatedProject, version: "b".repeat(64) },
              warnings: [],
              undoId: "undo-autopilot-1"
            },
            details: { requestId: "44444444-4444-4444-8444-444444444444" }
          };
        }
      }
    }
  };
  return { context, appended, appliedSnapshots, openedCanvases, sendCalls, notices };
}

test("ComposerSettings displays the active Story mode", () => {
  for (const [mode, label] of [
    ["interactive", "Interactive"],
    ["plan", "Plan"],
    ["autopilot", "Autopilot"],
  ] as const) {
    const html = renderToStaticMarkup(
      React.createElement(ComposerSettings, {
        state: {
          models: [{ id: "model-1", name: "Model 1", vendorGroup: "Other", supportsReasoningEffort: false, supportedReasoningEfforts: [] }],
          modelId: "model-1",
          effort: "",
          disabled: false,
          onModel: () => {},
          onEffort: () => {},
          packControls: { mode, onMode: () => {} },
        },
      }),
    );
    assert.match(html, new RegExp(`id="chat-mode-trigger"[^>]*>.*?${label}`, "s"));
  }
});

test("ComposerSettings model trigger shows an icon unless busy or no model matches", () => {
  const renderTrigger = (modelId: string, busy = false) => {
    const html = renderToStaticMarkup(
      React.createElement(ComposerSettings, {
        state: {
          models: [{
            id: "gpt-4.1",
            name: "GPT-4.1",
            vendorGroup: "OpenAI",
            supportsReasoningEffort: false,
            supportedReasoningEfforts: [],
          }],
          modelId,
          effort: "",
          disabled: false,
          busy,
          onModel: () => {},
          onEffort: () => {},
        },
      }),
    );
    return html.match(/<button[^>]*id="chat-model-trigger"[^>]*>[\s\S]*?<\/button>/u)?.[0] ?? "";
  };

  const selected = renderTrigger("gpt-4.1");
  assert.match(selected, /class="model-provider-icon"/u);
  assert.doesNotMatch(selected, /fui-Spinner/u);

  const busy = renderTrigger("gpt-4.1", true);
  assert.match(busy, /fui-Spinner/u);
  assert.doesNotMatch(busy, /model-provider-icon/u);

  const unmatched = renderTrigger("missing-model");
  assert.doesNotMatch(unmatched, /model-provider-icon/u);
  assert.doesNotMatch(unmatched, /fui-Spinner/u);
});

test("Story renderer sendChatRequest applies Autopilot snapshot/undoId without an unapplied diff card", async () => {
  const source = await readFile(path.join(process.cwd(), "src", "renderer", "index.ts"), "utf8");
  const { context, appended, appliedSnapshots, sendCalls, notices } = makeSendChatRequestHarness("autopilot");
  const sendChatRequest = loadRendererSendChatRequest(context, source);

  await sendChatRequest();

  assert.equal(sendCalls.length, 1);
  assert.equal(sendCalls[0]!.at(-1), "autopilot");
  assert.equal(appliedSnapshots.length, 1);
  assert.equal(appliedSnapshots[0]!.version, "b".repeat(64));
  assert.equal(context.chatUndoId, "undo-autopilot-1");
  assert.equal(context.chatCandidate, null);
  assert.deepEqual(appended.at(-1), {
    role: "assistant",
    text: "Updated the first cue narration.",
    outcome: "applied",
    cardKind: undefined
  });
  assert.equal(notices.at(-1)?.text, "Story changes applied and saved.");
});

test("Story renderer sendChatRequest in Plan mode renders no Apply card and does not mutate project state", async () => {
  const source = await readFile(path.join(process.cwd(), "src", "renderer", "index.ts"), "utf8");
  const { context, appended, appliedSnapshots, openedCanvases, sendCalls, notices } = makeSendChatRequestHarness("plan");
  const sendChatRequest = loadRendererSendChatRequest(context, source);

  await sendChatRequest();

  assert.equal(sendCalls.length, 1);
  assert.equal(sendCalls[0]!.at(-1), "plan");
  assert.equal(appliedSnapshots.length, 0);
  assert.equal(openedCanvases.length, 0);
  assert.equal(context.chatCandidate, null);
  assert.equal(context.chatUndoId, null);
  assert.deepEqual(appended.at(-1), {
    role: "assistant",
    text: "1. Update the first cue narration.",
    outcome: "sent",
    cardKind: undefined
  });
  assert.match(notices.at(-1)?.text ?? "", /Plan ready/);
});

test("Project Chat sends exact Pack References and blocks unavailable pins", async () => {
  const source = await readFile(path.join(process.cwd(), "src", "renderer", "index.ts"), "utf8");
  assert.match(source, /const packReferences = currentProjectPackReferences\(\)/);
  assert.match(source, /getPackReferenceMessageError\(message\)/);
  assert.match(source, /packReferences\.length \? \[packReferences\]/);
  assert.match(source, /packReferences\.length > 0/);
  assert.match(source, /Unavailable/);
});
