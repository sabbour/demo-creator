import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import * as ts from "typescript";
import { defaultChatUiState, validateChatUiState, type ChatHistoryEntry } from "../src/shared/chat.js";
import { rendererErrorText } from "../src/renderer/renderer-error-text.js";

type TestContext = Record<string, unknown>;
type TestFunction = (...args: unknown[]) => unknown;

async function readRendererSource(): Promise<string> {
  return readFile(path.join(process.cwd(), "src", "renderer", "index.ts"), "utf8");
}

function findFunction(source: string, name: string): ts.FunctionDeclaration {
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = file.statements.find((statement) =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === name
  );
  assert.ok(declaration && ts.isFunctionDeclaration(declaration), `Expected function ${name}.`);
  return declaration;
}

function loadFunction(source: string, name: string, context: TestContext): TestFunction {
  context.rendererErrorText = rendererErrorText;
  context.replyToSelectedTask ??= false;
  context.projectPackBusy ??= false;
  context.storyChatExecutionMode ??= "interactive";
  context.directorDecisions ??= null;
  context.currentProjectPackReferences ??= () => [];
  context.getPackReferenceMessageError ??= () => null;
  context.queueChatHistoryBottom ??= () => {};
  if (["sendChatRequest", "sendM1dReviewedPage"].includes(name)) {
    loadFunction(source, "updateChatProposalAfterSend", context);
  }
  const declaration = findFunction(source, name);
  const javascript = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  runInNewContext(`${javascript}\nglobalThis.__errorContractFunction = ${name};`, context);
  return context.__errorContractFunction as TestFunction;
}

function makeDraftContext(
  generateDescriptionDraft: () => Promise<unknown>
): {
  context: TestContext;
  messages: Array<{ id: string; text: string; outcome: string }>;
  notices: Array<[string, boolean]>;
} {
  const messages: Array<{ id: string; text: string; outcome: string }> = [];
  const notices: Array<[string, boolean]> = [];
  const edition = { id: "edition-1", name: "Main edition" };
  let messageNumber = 0;
  return {
    context: {
      Error,
      project: { id: "project-1", editions: [edition] },
      view: { kind: "edition", id: edition.id },
      copilotReady: true,
      metadataNeedsRetry: false,
      selectedModelId: "model-1",
      isWorkspaceBusy: () => false,
      findEdition: () => edition,
      savedProject: { description: "A saved description." },
      chatRequestGeneration: 0,
      chatFailure: null,
      appendChatMessage: (role: string, text: string, outcome: string) => {
        const id = role === "user" ? "user-card" : `assistant-${++messageNumber}`;
        messages.push({ id, text, outcome });
        return id;
      },
      activeChatMessageId: "",
      generating: false,
      chatRequestActive: false,
      chatRequestDispatched: false,
      updateHeader: () => {},
      renderContent: () => {},
      renderChatPanel: () => {},
      setNotice: (text: string, isError = false) => notices.push([text, isError]),
      persistChatState: async () => true,
      beginChatStream: () => () => {},
      markChatStreamIncomplete: () => {},
      getActiveChatStream: () => null,
      window: { demoCreator: {
        generateDescriptionDraft,
        ensureChatSession: async () => "00000000-0000-4000-8000-000000000101"
      } },
      version: "version-1",
      chatState: { messages, sessions: [] },
      chatProposalHistory: new Map(),
      bindChatStreamNode: () => {},
      updateChatOutcome: (id: string, outcome: ChatHistoryEntry["outcome"]) => {
        const message = messages.find((entry) => entry.id === id);
        if (message) message.outcome = outcome;
      },
      chatRequestStatus: { textContent: "" },
      chatHistory: { setAttribute() {} },
      chatTranscriptQuiet: false,
      chatCandidate: null,
      chatRequestDetails: null,
      chatBatchRequestDetails: null,
      chatAppliedChange: null,
      chatUndoId: null,
      chatEditorDiffIndex: 0,
      chatStream: null,
      applyChatProposal: async () => {},
      requestDraft: () => {},
      render: () => {}
    },
    messages,
    notices
  };
}

function makeChatRequestContext(
  sendChatRequest: () => Promise<unknown>,
  options: {
    selection?: { editionIds: string[]; referenceContexts: unknown[]; error: null };
    sendChatBatchRequest?: (...args: unknown[]) => Promise<unknown>;
  } = {}
): {
  context: TestContext;
  messages: ChatHistoryEntry[];
  notices: Array<[string, boolean]>;
  input: { value: string };
  mentions: unknown[];
} {
  const messages: ChatHistoryEntry[] = [];
  const notices: Array<[string, boolean]> = [];
  const input = { value: "Keep this message." };
  const mentions: unknown[] = [];
  let messageNumber = 0;
  const project = { id: "project-1", editions: [{ id: "edition-1", name: "Launch", story: { cues: [] } }] };
  const demoCreator: Record<string, unknown> = {
    sendChatRequest,
    ensureChatSession: async () => "00000000-0000-4000-8000-000000000101",
    cancelChatRequest: async () => {}
  };
  if (options.sendChatBatchRequest) {
    demoCreator.sendChatBatchRequest = options.sendChatBatchRequest;
  }
  const context: TestContext = {
    Error,
    project,
    chatState: { ...defaultChatUiState("project-1", "a".repeat(64), "canvas"), messages },
    metadataNeedsRetry: false,
    chatProposalHistory: new Map(),
    chatRenderedMessageNodes: new Map(),
    chatRequestStatus: { textContent: "" },
    chatHistory: { setAttribute() {} },
    chatTranscriptQuiet: false,
    bindChatStreamNode: () => {},
    getActiveChatStream: () => context.chatStream,
    newId: () => `message-${++messageNumber}`,
    chatMessageInput: input,
    chatModeSelect: { value: "interactive" },
    chatRequestActive: false,
    chatRequestGeneration: 0,
    chatRequestDispatched: false,
    chatBusy: false,
    activeChatMessageId: "",
    chatFailure: null,
    chatStream: null,
    chatCandidate: null,
    chatBatchCandidate: null,
    chatRequestDetails: null,
    chatBatchRequestDetails: null,
    chatMentions: mentions,
    localVoiceController: null,
    composerValueBeforeInput: input.value,
    selectedModelId: "model-1",
    selectedReasoningEffort: "balanced",
    copilotReady: true,
    projectConflict: false,
    version: "version-1",
    isWorkspaceBusy: () => false,
    isDirty: () => false,
    getChatSelection: () => options.selection ?? ({
      editionIds: ["edition-1"],
      referenceContexts: [],
      error: null
    }),
    clearChatRequestDetails: () => {
      context.chatRequestDetails = null;
      context.chatBatchRequestDetails = null;
    },
    updateHeader: () => {},
    refreshCopilotUsage: async () => {},
    renderChatPanel: () => {},
    render: () => {},
    renderChatHistory: () => {},
    markComposerDraftChange: () => {},
    setNotice: (text: string, isError = false) => notices.push([text, isError]),
    appendChatMessage: (role: ChatHistoryEntry["role"], text: string, outcome: ChatHistoryEntry["outcome"], cardKind?: ChatHistoryEntry["cardKind"], _persist?: boolean, messageId?: string, binding?: Partial<ChatHistoryEntry>) => {
      const id = messageId ?? `${role}-${++messageNumber}`;
      messages.push({ id, role, text, outcome, createdAt: new Date().toISOString(), ...(cardKind ? { cardKind } : {}), ...binding });
      return id;
    },
    updateChatOutcome: (id: string, outcome: ChatHistoryEntry["outcome"]) => {
      const message = messages.find((entry) => entry.id === id);
      if (message) message.outcome = outcome;
    },
    persistChatState: async () => true,
    beginChatStream: () => () => {},
    ensureBatchEditionCanvases: () => {},
    openCanvas: () => {},
    markChatStreamIncomplete: () => {},
    applyChatProposal: async () => {},
    applyChatBatchProposal: async () => {},
    window: { demoCreator }
  };
  return {
    context,
    messages,
    notices,
    input,
    mentions
  };
}

function connectChatStream(context: TestContext, source: string): (requestId: string) => void {
  const listeners: Array<(event: Record<string, unknown>) => void> = [];
  const window = context.window as { demoCreator: Record<string, unknown> };
  context.sameStringSet = (left: string[], right: string[]) =>
    left.length === right.length && new Set(left).size === left.length &&
    left.every((value) => right.includes(value));
  context.document = { createElement: () => ({ className: "", dataset: {}, setAttribute() {} }) };
  window.demoCreator.onChatStream = (listener: (event: Record<string, unknown>) => void) => {
    listeners.push(listener);
    return () => {};
  };
  context.beginChatStream = loadFunction(source, "beginChatStream", context);
  context.createPackChatActivityState = (requestId: string, scope: unknown) => ({
    requestId, scope, status: "running", lastSequence: 0, tools: [],
  });
  context.applyPackChatActivityEvent = (state: unknown) => state;
  return (requestId) => {
    const listener = listeners.at(-1);
    assert.ok(listener, "Expected the request to subscribe to chat stream events.");
    listener({
      agent: "Demo",
      binding: {
        kind: "demo-project",
        projectId: "project-1",
        projectVersion: "version-1",
        editionIds: ["edition-1"],
      },
      sequence: 1,
      type: "start",
      requestId
    });
  };
}

function makeReviewedPageContext(sendWithReviewedPage: () => Promise<unknown>) {
  const fixture = makeChatRequestContext(async () => { throw new Error("Use the reviewed-page path."); });
  Object.assign(fixture.context, {
    m1dPageReview: { maySend: true, requestId: "review", reviewId: "review", reviewRevision: "revision", payloadSha256: "digest" },
    m1dPageEvidence: { requestId: "review" },
    m1dPageReviewDirty: false, m1dReferenceId: "", m1dBrowserNotice: "",
    m1dFrozenPageRequest: {
      message: fixture.input.value, modelId: "model-1", reasoningEffort: "balanced",
      targetEditionIds: ["edition-1"], selectedReferenceIds: [], projectVersion: "version-1",
      sessionId: "00000000-0000-4000-8000-000000000101", userMessageId: "page-user"
    },
    runM1dBrowserOperation: async (action: () => Promise<void>) => action(),
    clearM1dPageData: () => {}
  });
  (fixture.context.window as { demoCreator: Record<string, unknown> }).demoCreator.referenceBrowser = { sendWithReviewedPage };
  return fixture;
}

for (const path of ["single", "batch", "reviewed"] as const) {
  test(`CHAT-60 ${path} preflight failures persist a valid retryable turn without an empty request ID`, async () => {
    const source = await readRendererSource();
    const fail = async () => { throw new Error("Save the current source before sending."); };
    const fixture = path === "reviewed" ? makeReviewedPageContext(fail)
      : makeChatRequestContext(fail, path === "batch" ? {
          selection: { editionIds: ["edition-1"], referenceContexts: [{}], error: null },
          sendChatBatchRequest: fail
        } : {});
    let saves = 0;
    fixture.context.persistChatState = async () => {
      validateChatUiState(fixture.context.chatState);
      saves++;
      return true;
    };
    const send = loadFunction(source, path === "reviewed" ? "sendM1dReviewedPage" : "sendChatRequest", fixture.context);
    if (path === "reviewed") await assert.rejects(async () => send(), /Save the current source/);
    else await send();
    assert.equal(saves, 2);
    const failure = fixture.messages.find((entry) => entry.role === "assistant")!;
    assert.equal(failure.text, "Save the current source before sending.");
    assert.equal(failure.deliveryOutcome, "failed");
    assert.equal(Object.hasOwn(failure, "requestId"), false);
    assert.equal(typeof (fixture.context.chatFailure as { retry: unknown }).retry, "function");
    assert.equal(fixture.context.metadataNeedsRetry, false);
    assert.equal(fixture.context.chatBusy, false);
    assert.equal(fixture.input.value, "Keep this message.");
  });

  test(`CHAT-60 ${path} retains a completed proposal and blocks Send until metadata retry`, async () => {
    const source = await readRendererSource();
    const requestId = "00000000-0000-4000-8000-000000000102";
    const candidate = {
      candidateId: "replacement", requestId, projectId: "project-1", projectVersion: "version-1",
      message: "Completed replacement.", story: { cues: [] }, diff: [{}], editionId: "edition-1"
    };
    const returnedCandidate = path === "single" ? candidate : {
      candidateId: candidate.candidateId, requestId, projectId: "project-1", projectVersion: "version-1",
      message: candidate.message, editions: [{ editionId: "edition-1", editionName: "Launch", diff: [{}] }]
    };
    let sends = 0;
    const sendResult = async () => {
      sends++;
      return {
        candidate: returnedCandidate, details: { requestId },
        sessionId: "00000000-0000-4000-8000-000000000101", assistantMessageId: "completed-reply",
        metadataError: "Response complete. Retry saving chat metadata."
      };
    };
    const fixture = path === "reviewed" ? makeReviewedPageContext(sendResult)
      : makeChatRequestContext(sendResult, path === "batch" ? {
          selection: { editionIds: ["edition-1"], referenceContexts: [{}], error: null },
          sendChatBatchRequest: sendResult
        } : {});
    const { context } = fixture;
    context.retryChatStateButton = { classList: { remove() {} } };
    context.setChatStateMessage = () => {};
    loadFunction(source, "retainChatMetadataError", context);
    const send = loadFunction(source, path === "reviewed" ? "sendM1dReviewedPage" : "sendChatRequest", context);
    await send();
    assert.equal(context.chatCandidate ?? context.chatBatchCandidate, returnedCandidate);
    assert.equal(fixture.messages.find((entry) => entry.id === "completed-reply")?.deliveryOutcome, "sent");
    assert.equal(fixture.messages.some((entry) => entry.outcome === "failed"), false);
    assert.equal(context.metadataNeedsRetry, true);
    fixture.input.value = "Another message.";
    if (path === "reviewed") {
      (context.m1dFrozenPageRequest as { message: string }).message = fixture.input.value;
      await assert.rejects(async () => send(), /Finish the current chat operation/);
    } else await send();
    assert.equal(sends, 1);
  });
}

test("draft failures reach workspace status only for the current generation", async () => {
  const source = await readRendererSource();
  const failed = makeDraftContext(async () => {
    throw new Error("Draft service failed.");
  });
  const generate = loadFunction(source, "generateDraft", failed.context);

  await generate();

  assert.deepEqual(failed.notices, [
    ["Generating a draft from the project description…", false],
    ["Draft service failed.", true]
  ]);
  assert.equal(failed.messages[0]?.outcome, "failed");
  assert.equal(failed.messages.some((message) => message.outcome === "failed"), true);
  assert.equal(failed.context.generating, false);
  assert.equal(failed.context.chatRequestActive, false);

  let rejectGeneration!: (error: Error) => void;
  let signalStarted!: () => void;
  const started = new Promise<void>((resolve) => { signalStarted = resolve; });
  const pendingModel = new Promise<never>((_resolve, reject) => { rejectGeneration = reject; });
  const stale = makeDraftContext(() => {
    signalStarted();
    return pendingModel;
  });
  const generateStale = loadFunction(source, "generateDraft", stale.context);
  const pending = generateStale();
  await started;
  stale.context.chatRequestGeneration = Number(stale.context.chatRequestGeneration) + 1;
  rejectGeneration(new Error("Late draft failure."));
  await pending;

  assert.deepEqual(stale.notices, [["Generating a draft from the project description…", false]]);
  assert.equal(stale.messages.some((message) => message.text === "Late draft failure."), false);
});

test("draft failure releases the workspace while chat state saves", async () => {
  const source = await readRendererSource();
  const failed = makeDraftContext(async () => {
    throw new Error("Draft service failed.");
  });
  Object.assign(failed.context, {
    saving: false,
    chatBusy: false,
    welcomeRequestActive: false,
    welcomeStopping: false,
    resourceBusy: false,
    projectTransitioning: false,
    imageMarkupOpen: false
  });
  failed.context.isWorkspaceBusy = loadFunction(source, "isWorkspaceBusy", failed.context);

  let releaseSave!: (saved: boolean) => void;
  let signalSaveStarted!: () => void;
  const saveStarted = new Promise<void>((resolve) => { signalSaveStarted = resolve; });
  const pendingSave = new Promise<boolean>((resolve) => { releaseSave = resolve; });
  let saveCount = 0;
  failed.context.persistChatState = () => {
    saveCount += 1;
    if (saveCount === 1) return Promise.resolve(true);
    signalSaveStarted();
    return pendingSave;
  };

  const generate = loadFunction(source, "generateDraft", failed.context);
  const generation = generate();
  await saveStarted;
  const workspaceBusyDuringSave = (failed.context.isWorkspaceBusy as () => boolean)();
  releaseSave(true);
  await generation;

  assert.equal(workspaceBusyDuringSave, false);
  assert.equal(failed.notices.at(-1)?.[0], "Draft service failed.");
});

test("Changes actions pass Apply and Discard promises to the existing run handler", async () => {
  const source = await readRendererSource();
  const declaration = findFunction(source, "renderEditionChanges");
  const actions = new Map<string, ts.Expression>();
  const visit = (node: ts.Node): void => {
    const label = ts.isCallExpression(node) ? node.arguments[0] : undefined;
    if (ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === "button" &&
        label &&
        ts.isStringLiteral(label) &&
        (label.text === "Discard" || label.text === "Apply changes")) {
      const callback = node.arguments[1];
      if (callback) actions.set(label.text, callback);
    }
    ts.forEachChild(node, visit);
  };
  visit(declaration);

  for (const [label, expected] of [
    ["Discard", "discardChatCandidate"],
    ["Apply changes", "applyChatProposal"]
  ] as const) {
    const callback = actions.get(label);
    assert.ok(callback && ts.isIdentifier(callback), `${label} must pass its async function directly.`);
    assert.equal(callback.text, expected);
  }

  const notices: Array<[string, boolean]> = [];
  let headerUpdates = 0;
  const context: TestContext = {
    Error,
    projectConflict: false,
    updateHeader: () => { headerUpdates++; },
    refreshEditorProposalDisplay: () => {},
    setNotice: (text: string, isError = false) => notices.push([text, isError])
  };
  const run = loadFunction(source, "run", context);
  run(async () => {
    throw new Error("The project changed outside Demo Creator.");
  });
  await new Promise<void>((resolve) => setImmediate(resolve));

  assert.deepEqual(notices, [
    ["", false],
    ["The project changed outside Demo Creator.", true]
  ]);
  assert.equal(context.projectConflict, true);
  assert.equal(headerUpdates, 1);
});

test("chat send failures reach workspace status with the failed card text", async () => {
  const source = await readRendererSource();
  const errorText = "Provider request failed.";
  let emitStart!: (requestId: string) => void;
  const failed = makeChatRequestContext(async () => {
    emitStart("stream-request-1");
    throw new Error(errorText);
  });
  emitStart = connectChatStream(failed.context, source);
  const mentions = [{ kind: "reference", referenceId: "reference-1", label: "Notes", start: 5, end: 11 }];
  failed.mentions.push(...mentions);
  failed.context.composerValueBeforeInput = failed.input.value;
  const send = loadFunction(source, "sendChatRequest", failed.context);

  await send();

  assert.deepEqual(failed.notices.filter(([, isError]) => isError), [[errorText, true]]);
  const failedCard = failed.messages.find((message) =>
    message.role === "assistant" && message.outcome === "failed"
  );
  assert.ok(failedCard, "Expected a failed assistant card.");
  assert.equal(failedCard.text, errorText);
  assert.equal(failed.context.chatBusy, false);
  assert.equal(failed.context.chatRequestActive, false);
  assert.equal(failed.context.activeChatMessageId, "");
  assert.equal(failed.input.value, "Keep this message.");
  assert.deepEqual(failed.mentions, mentions);
  assert.equal((failed.context.chatFailure as { requestId: string }).requestId, "stream-request-1");

  let renderedFailure: { text: string; requestId: string } | null = null;
  const makeNode = () => ({
    children: [] as unknown[],
    className: "",
    title: "",
    scrollTop: 0,
    scrollHeight: 0,
    clientHeight: 100,
    classList: { add: () => {} },
    append(...items: unknown[]) { this.children.push(...items); },
    prepend(...items: unknown[]) { this.children.unshift(...items); },
    replaceChildren(...items: unknown[]) { this.children = items; },
    setAttribute: () => {}
  });
  failed.context.chatHistory = makeNode();
  failed.context.document = { createElement: makeNode };
  failed.context.formatChatTime = () => "";
  failed.context.fluentIcon = () => makeNode();
  failed.context.textElement = () => makeNode();
  failed.context.renderChatMarkdown = () => makeNode();
  failed.context.fluentChatError = (text: string, requestId: string) => {
    renderedFailure = { text, requestId };
    return makeNode();
  };
  failed.context.chatPendingLabel = () => null;
  failed.context.generating = false;
  failed.context.isWorkspaceBusy = () => false;
  failed.context.run = () => {};
  failed.context.window = { demoCreator: { openExternalLink: () => {} } };
  loadFunction(source, "renderChatHistoryEntry", failed.context)(failedCard, makeNode());
  assert.deepEqual(renderedFailure, { text: errorText, requestId: "stream-request-1" });
});

test("an image rejection keeps the prompt, selected image, review work, and model", async () => {
  const source = await readRendererSource();
  const errorText = "The selected model rejected this image.";
  let dispatchCount = 0;
  const selection = {
    editionIds: ["edition-1"],
    referenceContexts: [{ referenceId: "image-1" }],
    error: null
  };
  const failed = makeChatRequestContext(async () => {
    throw new Error("The single-edition request must not run.");
  }, {
    selection,
    sendChatBatchRequest: async () => {
      dispatchCount += 1;
      throw new Error(errorText);
    }
  });
  const project = failed.context.project as {
    editions: Array<{ reviewState?: string }>;
    references?: unknown[];
  };
  const image = {
    id: "image-1",
    kind: "screenshot",
    uri: "references/image.png",
    annotations: { reviewedRenderedSha256: "reviewed-image-digest" }
  };
  project.editions[0]!.reviewState = "reviewed";
  project.references = [image];
  const projectBeforeSend = structuredClone(project);
  const selectedImages = new Set(["image-1"]);
  failed.context.selectedResourceContent = selectedImages;
  failed.input.value = "Use @Image in this scene.";
  failed.context.composerValueBeforeInput = failed.input.value;
  const mention = {
    kind: "reference",
    referenceId: "image-1",
    label: "Image",
    start: 4,
    end: 10
  };
  failed.mentions.push(mention);
  const selectedModelId = "vision-model";
  failed.context.selectedModelId = selectedModelId;
  const send = loadFunction(source, "sendChatRequest", failed.context);

  await send();

  assert.equal(dispatchCount, 1, "The app must not retry a rejected image automatically.");
  assert.deepEqual(failed.notices.filter(([, isError]) => isError), [[errorText, true]]);
  assert.equal(failed.input.value, "Use @Image in this scene.");
  assert.deepEqual(failed.mentions, [mention]);
  assert.equal(selectedImages.has("image-1"), true);
  assert.deepEqual(project, projectBeforeSend);
  assert.equal(failed.context.selectedModelId, selectedModelId);
  assert.equal(failed.context.chatBusy, false);
  assert.equal(failed.context.chatRequestActive, false);
});

test("batch request details identify failures when no stream ID arrives", async () => {
  const source = await readRendererSource();
  const batchSelection = {
    editionIds: ["edition-1"],
    referenceContexts: [{ referenceId: "reference-1" }],
    error: null
  };
  const failed = makeChatRequestContext(async () => {
    throw new Error("The single-edition request must not run.");
  }, {
    selection: batchSelection,
    sendChatBatchRequest: async () => ({
      candidate: {
        message: "The story already matches.",
        editions: [{ editionId: "edition-1", editionName: "Launch", diff: [] }]
      },
      details: { requestId: "batch-details-request" }
    })
  });
  failed.context.ensureBatchEditionCanvases = () => {
    throw new Error("Could not open the target canvas.");
  };
  const send = loadFunction(source, "sendChatRequest", failed.context);

  await send();

  assert.equal((failed.context.chatFailure as { requestId: string }).requestId, "batch-details-request");
  assert.equal(failed.input.value, "Keep this message.");
});

test("no-change single and batch replies keep the exact response and clear the submitted composer", async () => {
  const source = await readRendererSource();
  const response = "The selected stories already match this request.";
  const batchSelection = {
    editionIds: ["edition-1"],
    referenceContexts: [{ referenceId: "reference-1" }],
    error: null
  };
  const batchCalls: unknown[][] = [];
  const batch = makeChatRequestContext(async () => {
    throw new Error("The single-edition request must not run.");
  }, {
    selection: batchSelection,
    sendChatBatchRequest: async (...args: unknown[]) => {
      batchCalls.push(args);
      return {
        candidate: {
          message: response,
          editions: [{ editionId: "edition-1", editionName: "Launch", diff: [] }]
        },
        details: { requestId: "batch-request-1" }
      };
    }
  });
  batch.input.value = "Keep @Notes unchanged.";
  batch.context.composerValueBeforeInput = batch.input.value;
  batch.mentions.push({
    kind: "reference",
    referenceId: "reference-1",
    label: "Notes",
    start: 5,
    end: 11
  });
  const previousMessage: ChatHistoryEntry = { id: "earlier", role: "assistant", text: "Earlier reply.", outcome: "sent", createdAt: new Date().toISOString() };
  batch.messages.push(previousMessage);
  const originalProject = structuredClone(batch.context.project);
  const sendBatch = loadFunction(source, "sendChatRequest", batch.context);

  await sendBatch();

  assert.equal(batch.messages.find((entry) => entry.text === response)?.text, response);
  assert.deepEqual(
    (batch.context.chatBatchCandidate as { editions: Array<{ diff: unknown[] }> }).editions[0]?.diff,
    []
  );
  assert.deepEqual(  JSON.parse(JSON.stringify(batchCalls)), [[
    "Keep @Notes unchanged.",
    ["edition-1"],
    "model-1",
    "version-1",
    "balanced",
    batchSelection.referenceContexts,
    "00000000-0000-4000-8000-000000000101",
    "user-1",
    "interactive"
  ]]);
  assert.equal(batch.input.value, "");
  assert.equal(batch.context.composerValueBeforeInput, "");
  assert.deepEqual(batch.mentions, []);
  assert.equal(batch.messages.find((entry) => entry.id === "earlier"), previousMessage);
  assert.deepEqual(batch.context.project, originalProject);
  assert.equal(batch.context.selectedModelId, "model-1");
  assert.equal(batch.context.selectedReasoningEffort, "balanced");
  assert.deepEqual(batchSelection.editionIds, ["edition-1"]);
  assert.equal(batch.notices.at(-1)?.[0], "No story changes. Discard the proposal to continue.");

  const renderedButtons: Array<{ text: string; disabled: boolean }> = [];
  const makeNode = () => ({
    children: [] as unknown[],
    className: "",
    append(...items: unknown[]) { this.children.push(...items); }
  });
  const liveCard = makeNode() as ReturnType<typeof makeNode> & {
    hidden: boolean;
    replaceChildren(...items: unknown[]): void;
  };
  liveCard.hidden = true;
  liveCard.replaceChildren = (...items) => { liveCard.children = items; };
  batch.context.chatLiveCard = liveCard;
  batch.context.document = { createElement: makeNode };
  batch.context.textElement = (_tag: string, text: string) => ({ text });
  batch.context.getMentionDisplayLabel = () => null;
  batch.context.button = (
    text: string,
    _action: () => void,
    buttonOptions: { disabled?: boolean } = {}
  ) => {
    const button = { text, disabled: Boolean(buttonOptions.disabled) };
    renderedButtons.push(button);
    return button;
  };
  batch.context.openBatchEditionReview = () => {};
  batch.context.discardChatBatchCandidate = () => {};
  batch.context.applyChatBatchProposal = () => {};
  batch.context.proposalMatchesChatScope = () => true;
  loadFunction(source, "renderChatLiveCard", batch.context)();
  assert.equal(renderedButtons.find((button) => button.text === "Apply changes")?.disabled, true);
  assert.equal(renderedButtons.some((button) => button.text === "Discard batch"), true);
  assert.equal(liveCard.children.some((child) =>
    (child as { text?: string }).text === "No story changes."
  ), true);

  const single = makeChatRequestContext(async () => ({
    candidate: {
      message: response,
      diff: [],
      story: { cues: [] },
      editionId: "edition-1"
    },
    details: { requestId: "single-request-1" }
  }));
  const sendSingle = loadFunction(source, "sendChatRequest", single.context);

  await sendSingle();

  assert.equal(single.messages.find((entry) => entry.text === response)?.text, response);
  assert.deepEqual((single.context.chatCandidate as { diff: unknown[] }).diff, []);
  assert.equal(single.input.value, "");
  assert.equal(single.notices.at(-1)?.[0], "No story changes. Discard the proposal to continue.");
});

test("single and batch proposals wait for acceptance and permit a follow-up", async () => {
  const source = await readRendererSource();
  const calls: string[] = [];
  const single = makeChatRequestContext(async () => ({
    candidate: {
      candidateId: "single-candidate",
      projectId: "project-1",
      projectVersion: "version-1",
      editionId: "edition-1",
      message: "Single proposal.",
      story: { cues: [] },
      diff: [{}]
    },
    details: { requestId: "single-request" }
  }));
  single.context.applyChatProposal = async () => {
    assert.equal(single.context.chatBusy, false);
    assert.equal(single.context.chatRequestActive, false);
    calls.push("single");
  };
  await (loadFunction(source, "sendChatRequest", single.context)() as Promise<void>);

  const batch = makeChatRequestContext(async () => {
    throw new Error("The batch path must not use a single-edition request.");
  }, {
    selection: {
      editionIds: ["edition-1"],
      referenceContexts: [{ referenceId: "reference-1" }],
      error: null
    },
    sendChatBatchRequest: async () => ({
      candidate: {
        candidateId: "batch-candidate",
        projectId: "project-1",
        projectVersion: "version-1",
        message: "Batch proposal.",
        editions: [{ editionId: "edition-1", editionName: "Launch", diff: [{}] }]
      },
      details: { requestId: "batch-request" }
    })
  });
  batch.context.applyChatBatchProposal = async () => {
    assert.equal(batch.context.chatBusy, false);
    assert.equal(batch.context.chatRequestActive, false);
    calls.push("batch");
  };
  await (loadFunction(source, "sendChatRequest", batch.context)() as Promise<void>);

  assert.deepEqual(calls, []);
  assert.equal(single.context.chatBusy, false);
  assert.equal(batch.context.chatBusy, false);
  single.context.proposalMatchesChatScope = () => true;
  single.context.isPendingChatProposalStale = () => false;
  single.input.value = "Refine the proposal.";
  await (loadFunction(source, "sendChatRequest", single.context)() as Promise<void>);
  assert.equal(single.messages.filter((entry) => entry.role === "user").length, 2);
  assert.deepEqual(calls, []);
});

test("description drafts wait for explicit acceptance", async () => {
  const source = await readRendererSource();
  const candidate = {
    candidateId: "draft-candidate",
    projectId: "project-1",
    projectVersion: "version-1",
    editionId: "edition-1",
    message: "Draft proposal.",
    story: { cues: [{}] },
    diff: [{}]
  };
  const draft = makeDraftContext(async () => ({
    candidate,
    details: { requestId: "draft-request" }
  }));
  let applyCalls = 0;
  draft.context.applyChatProposal = async () => {
    assert.equal(draft.context.generating, false);
    assert.equal(draft.context.chatRequestActive, false);
    applyCalls += 1;
  };
  await (loadFunction(source, "generateDraft", draft.context)() as Promise<void>);

  assert.equal(applyCalls, 0);
  assert.equal(draft.context.chatCandidate, candidate);
  assert.equal(draft.messages.at(-1)?.outcome, "candidate");
  assert.equal(draft.notices.at(-1)?.[0], "The draft is ready. Review it before you apply changes.");
  assert.equal(draft.notices.some(([notice]) => notice.includes("checking permission")), false);

  await (draft.context.applyChatProposal as () => Promise<void>)();
  assert.equal(applyCalls, 1);
});

test("reviewed-page batch candidates wait for explicit acceptance", async () => {
  const source = await readRendererSource();
  let applyCalls = 0;
  const context: TestContext = {
    Error,
    m1dPageReview: {
      maySend: true,
      requestId: "page-request",
      reviewId: "review-1",
      reviewRevision: "revision-1",
      payloadSha256: "payload-digest"
    },
    m1dPageEvidence: { requestId: "page-request" },
    m1dReferenceId: "",
    m1dPageReviewDirty: false,
    m1dFrozenPageRequest: {
      message: "Use the reviewed page.",
      modelId: "model-1",
      reasoningEffort: undefined,
      targetEditionIds: ["edition-1"],
      selectedReferenceIds: [],
      projectVersion: "version-1",
      sessionId: "00000000-0000-4000-8000-000000000101",
      userMessageId: "page-user"
    },
    m1dBrowserNotice: "",
    chatMessageInput: { value: "Use the reviewed page." },
    selectedModelId: "model-1",
    selectedReasoningEffort: "",
    getChatSelection: () => ({ editionIds: ["edition-1"], referenceContexts: [], error: null }),
    chatRequestGeneration: 0,
    chatRequestActive: false,
    chatRequestDispatched: false,
    chatBusy: false,
    chatStream: null,
    activeChatMessageId: "",
    chatBatchCandidate: null,
    chatCandidate: null,
    metadataNeedsRetry: false,
    chatState: { sessions: [], messages: [] },
    chatProposalHistory: new Map(),
    chatHistory: { setAttribute() {} },
    chatRequestStatus: { textContent: "" },
    bindChatStreamNode: () => {},
    setNotice: () => {},
    chatBatchAppliedChange: null,
    chatBatchUndoId: null,
    chatBatchRequestDetails: null,
    chatRequestDetails: null,
    chatMentions: [],
    localVoiceController: null,
    chatModeSelect: { value: "interactive" },
    version: "version-1",
    runM1dBrowserOperation: async (action: () => Promise<void>) => action(),
    clearM1dPageData: () => {},
    clearChatRequestDetails: () => {},
    updateHeader: () => {},
    renderChatPanel: () => {},
    render: () => {},
    appendChatMessage: () => "user-message",
    updateChatOutcome: () => {},
    markComposerDraftChange: () => {},
    persistChatState: async () => true,
    beginChatStream: () => () => {},
    applyChatBatchProposal: async () => {
      assert.equal(context.chatBusy, false);
      assert.equal(context.chatRequestActive, false);
      applyCalls += 1;
    },
    window: {
      demoCreator: {
        referenceBrowser: {
          sendWithReviewedPage: async () => ({
            sessionId: "00000000-0000-4000-8000-000000000101",
            assistantMessageId: "page-assistant",
            candidate: {
              candidateId: "reviewed-page-candidate",
              projectId: "project-1",
              projectVersion: "version-1",
              message: "Reviewed-page proposal.",
              editions: [{ editionId: "edition-1", editionName: "Launch", diff: [{}] }]
            },
            details: { requestId: "reviewed-page-request" }
          })
        }
      }
    }
  };
  await (loadFunction(source, "sendM1dReviewedPage", context)() as Promise<void>);

  assert.equal(applyCalls, 0);
});

test("pre-dispatch save failure keeps the draft and mention tags", async () => {
  const source = await readRendererSource();
  const preflight = makeChatRequestContext(async () => {
    throw new Error("The request must not be sent.");
  });
  const mention = { kind: "reference", referenceId: "reference-1", label: "Notes", start: 5, end: 11 };
  preflight.input.value = "Keep @Notes in the draft.";
  preflight.context.composerValueBeforeInput = preflight.input.value;
  preflight.mentions.push(mention);
  preflight.context.persistChatState = async () => false;
  const send = loadFunction(source, "sendChatRequest", preflight.context);

  await assert.rejects(() => send() as Promise<unknown>, /chat state could not be saved/);

  assert.equal(preflight.input.value, "Keep @Notes in the draft.");
  assert.equal(preflight.context.composerValueBeforeInput, "Keep @Notes in the draft.");
  assert.deepEqual(preflight.mentions, [mention]);
  assert.equal(preflight.context.chatRequestDispatched, false);
  assert.equal(preflight.messages.at(-1)?.outcome, "not-sent");
});

test("stopping a dispatched request keeps its draft, mentions, and stream request ID", async () => {
  const source = await readRendererSource();
  let emitStart!: (requestId: string) => void;
  let rejectRequest!: (error: Error) => void;
  let signalStarted!: () => void;
  const started = new Promise<void>((resolve) => { signalStarted = resolve; });
  const pendingRequest = new Promise<never>((_resolve, reject) => { rejectRequest = reject; });
  const stopped = makeChatRequestContext(() => {
    emitStart("stopped-request-1");
    signalStarted();
    return pendingRequest;
  });
  const mention = { kind: "reference", referenceId: "reference-1", label: "Notes", start: 5, end: 11 };
  stopped.input.value = "Keep @Notes after stop.";
  stopped.context.composerValueBeforeInput = stopped.input.value;
  stopped.mentions.push(mention);
  emitStart = connectChatStream(stopped.context, source);
  const send = loadFunction(source, "sendChatRequest", stopped.context);
  const pending = send();
  await started;
  await loadFunction(source, "stopChatRequest", stopped.context)();

  assert.equal(stopped.context.chatStream, null);
  assert.equal(stopped.input.value, "Keep @Notes after stop.");
  assert.equal(stopped.context.composerValueBeforeInput, "Keep @Notes after stop.");
  assert.deepEqual(stopped.mentions, [mention]);
  assert.equal(stopped.messages[0]?.outcome, "interrupted");

  rejectRequest(new Error("Late response after stop."));
  await pending;

  assert.equal(stopped.messages.some((entry) => entry.text === "Late response after stop."), false);
  assert.equal(stopped.input.value, "Keep @Notes after stop.");
});

test("stale chat send failures do not replace newer request state", async () => {
  const source = await readRendererSource();
  const errorText = "Late provider failure.";
  let rejectRequest!: (error: Error) => void;
  let signalStarted!: () => void;
  const started = new Promise<void>((resolve) => { signalStarted = resolve; });
  const pendingRequest = new Promise<never>((_resolve, reject) => { rejectRequest = reject; });
  const stale = makeChatRequestContext(() => {
    signalStarted();
    return pendingRequest;
  });
  const send = loadFunction(source, "sendChatRequest", stale.context);
  const pending = send();
  await started;
  stale.context.chatRequestGeneration = Number(stale.context.chatRequestGeneration) + 1;
  stale.context.chatRequestActive = true;
  stale.context.chatRequestDispatched = false;
  stale.context.chatBusy = true;
  stale.context.activeChatMessageId = "newer-user";
  const newerFailure = { messageId: "newer-error", requestId: "newer-request", retry: async () => {} };
  const newerStream = { requestId: "newer-request", sequence: 1, text: "", terminal: false, incomplete: false };
  stale.context.chatFailure = newerFailure;
  stale.context.chatStream = newerStream;
  stale.mentions.push({ kind: "reference", referenceId: "newer-reference" });
  stale.input.value = "Newer composer draft.";
  stale.context.composerValueBeforeInput = "Newer composer draft.";
  rejectRequest(new Error(errorText));
  await pending;

  assert.deepEqual(stale.notices.filter(([, isError]) => isError), []);
  assert.equal(stale.messages.some((message) => message.text === errorText), false);
  assert.equal(stale.context.chatRequestActive, true);
  assert.equal(stale.context.chatRequestDispatched, false);
  assert.equal(stale.context.chatBusy, true);
  assert.equal(stale.context.activeChatMessageId, "newer-user");
  assert.equal(stale.input.value, "Newer composer draft.");
  assert.equal(stale.context.composerValueBeforeInput, "Newer composer draft.");
  assert.equal(stale.context.chatFailure, newerFailure);
  assert.equal(stale.context.chatStream, newerStream);
  assert.deepEqual(stale.mentions, [{ kind: "reference", referenceId: "newer-reference" }]);
});

test("normal Chat Send uses the reviewed page snapshot and blocks unreviewed edits", async () => {
  const source = await readRendererSource();
  const calls: string[] = [];
  const notices: string[] = [];
  const context: TestContext = {
    Error,
    project: { id: "project-1" },
    packScreen: false,
    localVoiceController: null,
    chatMessageInput: { value: "Show the reviewed page." },
    isClearChatCommand: () => false,
    isHomeDestination: () => false,
    chatRequestActive: false,
    m1dPageEvidence: { requestId: "page-request" },
    m1dPageReview: { maySend: true },
    m1dPageReviewDirty: false,
    sendM1dReviewedPage: async () => { calls.push("reviewed-page"); },
    sendChatRequest: async () => { calls.push("chat"); },
    sendWelcomeChatMessage: async () => { calls.push("welcome"); },
    stopChatRequest: async () => { calls.push("stop"); },
    setNotice: (message: string) => notices.push(message),
    render: () => { calls.push("render"); }
  };
  const send = loadFunction(source, "sendCurrentChatRequest", context);

  await send();
  assert.deepEqual(calls, ["reviewed-page"]);

  context.m1dPageReviewDirty = true;
  await send();
  assert.deepEqual(calls, ["reviewed-page", "render"]);
  assert.match(notices[0]!, /Update the selected page preview/);

  context.m1dPageEvidence = null;
  context.m1dPageReviewDirty = false;
  await send();
  assert.deepEqual(calls, ["reviewed-page", "render", "chat"]);
});

test("ordinary reference navigation closes Pack before opening References", async () => {
  const source = await readRendererSource();
  const project = { id: "project-1", editions: [] };
  const chatState = { canvases: [], activeCanvasInstanceId: "" };
  let closedPack = false;
  let rendered = 0;
  let packOperation = Promise.resolve();
  const context: TestContext = {
    Error,
    packScreen: true,
    project,
    chatState,
    isWorkspaceBusy: () => false,
    actionFormDraft: null,
    runPackOperation: (action: () => Promise<void>) => {
      packOperation = action();
      return packOperation;
    },
    closePackWorkspace: async () => {
      closedPack = true;
      context.packScreen = false;
      return true;
    },
    clearChatRequestDetails: () => {},
    newId: () => "reference-canvas",
    render: () => { rendered += 1; },
    persistChatState: async () => true,
    canvasReturnFocusId: "",
    canvasOpeners: new Map(),
    view: { kind: "project" },
    chatSelectedEditionId: ""
  };
  const openCanvas = loadFunction(source, "openCanvas", context);

  openCanvas("references");
  await packOperation;

  assert.equal(closedPack, true);
  assert.equal(context.packScreen, false);
  assert.equal((context.view as { kind: string }).kind, "references");
  assert.equal(chatState.activeCanvasInstanceId, "reference-canvas");
  assert.equal(rendered, 1);
});
