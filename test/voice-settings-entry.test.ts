import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import * as ts from "typescript";
import { voiceShortcutAction } from "../src/renderer/voice-settings.js";

test("the shortcut toggles recording or uses push-to-talk press and release", () => {
  assert.equal(voiceShortcutAction(false, true, "idle"), "start");
  assert.equal(voiceShortcutAction(false, false, "recording"), "none");
  assert.equal(voiceShortcutAction(false, true, "recording"), "stop");
  assert.equal(voiceShortcutAction(true, true, "idle"), "start");
  assert.equal(voiceShortcutAction(true, true, "recording"), "none");
  assert.equal(voiceShortcutAction(true, false, "recording"), "stop");
  assert.equal(voiceShortcutAction(true, false, "preparing"), "cancel");
});

test("the microphone starts dictation without opening Settings and cancels preparation", async () => {
  const source = await readFile(path.join("src", "renderer", "index.ts"), "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const listener = file.statements.find((statement) =>
    ts.isExpressionStatement(statement) && ts.isCallExpression(statement.expression) &&
    statement.expression.expression.getText(file) === "chatMicrophone.addEventListener" &&
    statement.expression.arguments[0]?.getText(file) === '"click"'
  );
  assert.ok(listener && ts.isExpressionStatement(listener) && ts.isCallExpression(listener.expression));
  const handler = listener.expression.arguments[1];
  assert.ok(handler && ts.isArrowFunction(handler));
  const startHelper = file.statements.find((statement) =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === "startChatDictation"
  );
  assert.ok(startHelper && ts.isFunctionDeclaration(startHelper));
  const settings = await readFile(path.join("src", "renderer", "voice-settings.ts"), "utf8");
  assert.match(source, /id="chat-voice-inline-download"/u);
  assert.ok(source.indexOf('id="chat-voice-inline-download"') < source.indexOf('id="chat-send"'));
  assert.doesNotMatch(source, /chat-voice-introduction|chat-voice-download-progress-row/u);
  for (const label of [
    "Input device", "Microphone permissions", "Test microphone", "Shortcut", "Push to talk",
    "Transcription models", "Install from ZIP or folder"
  ]) assert.ok(settings.includes(`"${label}"`), `${label} must be in Voice dictation settings`);
  assert.match(settings, /setAttribute\("role", "switch"\)/u);
  assert.match(settings, /setAttribute\("role", "radiogroup"\)/u);
  assert.match(source, /className = "voice-shortcut-key"/u);
  assert.match(settings, /classList\.add\("voice-shortcut-button"\)/u);
  assert.doesNotMatch(handler.getText(file), /getLocalVoiceSetupStatus|openSettings/);

  const actions: string[] = [];
  let pending: Promise<void> = Promise.resolve();
  const state = { phase: "idle" };
  const snapshot = { composing: false, projectId: "p", editionIds: ["e"] };
  const context = {
    localVoiceController: {
      state,
      start: async (actual: typeof snapshot, allowDownload: boolean) => {
        assert.equal(actual, snapshot);
        assert.equal(allowDownload, false);
        actions.push("start");
      },
      stop: async () => { actions.push("stop"); },
      cancel: async () => { actions.push("cancel"); }
    },
    pendingVoiceGestureSnapshot: null,
    voiceSetupAttemptPending: false,
    voiceModelDownloadPending: false,
    localVoiceModelInstalled: true,
    voiceModelInstallMessage: "",
    voiceModelInstallCompleted: false,
    voiceModelDownloadSuccessTimer: null,
    voiceModelDownloadSucceeded: false,
    chatRequestActive: false,
    chatBusy: false,
    packChatRequestActive: false,
    packChatBusy: false,
    welcomeRequestActive: false,
    welcomeStopping: false,
    welcomeChatLoading: false,
    invalidateVoiceSetupStatus() {},
    voiceComposerPort: { snapshot: () => snapshot },
    renderChatPanel() {},
    run: (callback: () => Promise<void>) => { pending = callback(); },
    setNotice: (message: string) => { throw new Error(message); }
  };
  const javascript = ts.transpileModule(`${startHelper.getText(file)}\nglobalThis.microphoneClick = ${handler.getText(file)};`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  runInNewContext(javascript, context);
  const api = context as typeof context & { microphoneClick(event: { isTrusted: boolean }): void };

  api.microphoneClick({ isTrusted: false });
  assert.deepEqual(actions, []);
  api.microphoneClick({ isTrusted: true });
  await pending;
  assert.deepEqual(actions, ["start"]);
  state.phase = "preparing";
  context.voiceModelDownloadPending = true;
  api.microphoneClick({ isTrusted: true });
  await pending;
  assert.deepEqual(actions, ["start", "cancel"]);
  context.voiceModelDownloadPending = false;
  state.phase = "recording";
  api.microphoneClick({ isTrusted: true });
  await pending;
  assert.deepEqual(actions, ["start", "cancel", "stop"]);
});

test("a missing model opens Voice dictation settings until the user starts a download", async () => {
  const source = await readFile(path.join("src", "renderer", "index.ts"), "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const clickHandler = (target: string) => {
    const listener = file.statements.find((statement) =>
      ts.isExpressionStatement(statement) && ts.isCallExpression(statement.expression) &&
      statement.expression.expression.getText(file) === `${target}.addEventListener` &&
      statement.expression.arguments[0]?.getText(file) === '"click"'
    );
    assert.ok(listener && ts.isExpressionStatement(listener) && ts.isCallExpression(listener.expression));
    const handler = listener.expression.arguments[1];
    assert.ok(handler && ts.isArrowFunction(handler));
    return handler;
  };
  const startHelper = file.statements.find((statement) =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === "startChatDictation"
  );
  assert.ok(startHelper && ts.isFunctionDeclaration(startHelper));
  const microphoneHandler = clickHandler("chatMicrophone");
  const downloadHandler = clickHandler("chatVoiceDownloadButton");
  const snapshot = {
    composing: false, projectId: null, editionIds: [], contextId: "home",
    text: "", draftRevision: 0, selectionRevision: 0, selectionStart: 0, selectionEnd: 0
  };
  const startRequests: Array<{ allowDownload: boolean }> = [];
  const actions: string[] = [];
  let pending: Promise<void> = Promise.resolve();
  const context = {
    localVoiceController: {
      state: { phase: "idle" },
      start: async (_snapshot: typeof snapshot, allowDownload: boolean) => {
        startRequests.push({ allowDownload });
        return true;
      },
      cancel: async () => {}
    },
    voiceComposerPort: { snapshot: () => snapshot },
    localVoiceModelInstalled: false,
    voiceSetupAttemptPending: false,
    voiceModelDownloadPending: false,
    voiceModelDownloadSuccessTimer: null,
    voiceModelDownloadSucceeded: false,
    invalidateVoiceSetupStatus() {},
    voiceModelInstallMessage: "",
    voiceModelInstallCompleted: false,
    chatRequestActive: false,
    chatBusy: false,
    packChatRequestActive: false,
    packChatBusy: false,
    welcomeRequestActive: false,
    welcomeStopping: false,
    welcomeChatLoading: false,
    pendingVoiceGestureSnapshot: null,
    openSettings: () => { actions.push("open-settings"); },
    selectSettingsSection: (section: string) => { actions.push(`settings-${section}`); },
    renderChatPanel() {},
    setNotice: (message: string) => { actions.push(message); },
    run: (callback: () => void | Promise<void>) => { pending = Promise.resolve().then(callback); }
  };
  const javascript = ts.transpileModule(
    `${startHelper.getText(file)}
      globalThis.microphoneClick = ${microphoneHandler.getText(file)};
      globalThis.downloadClick = ${downloadHandler.getText(file)};`,
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }
  ).outputText;
  runInNewContext(javascript, context);
  const api = context as typeof context & {
    microphoneClick(event: { isTrusted: boolean }): void;
    downloadClick(event: { isTrusted: boolean }): void;
  };

  api.microphoneClick({ isTrusted: true });
  await pending;
  assert.deepEqual(startRequests, []);
  assert.deepEqual(actions, [
    "Download the speech model in Voice dictation settings before recording.",
    "open-settings",
    "settings-voice"
  ]);

  api.downloadClick({ isTrusted: true });
  await pending;
  assert.deepEqual(startRequests, [{ allowDownload: true }]);
});

test("dictation controls have icon buttons with accessible names and tooltips", async () => {
  const source = await readFile(path.join("src", "renderer", "index.ts"), "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const upgrade = file.statements.find((statement) =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === "upgradeStaticControls"
  );
  assert.ok(upgrade && ts.isFunctionDeclaration(upgrade) && upgrade.body);
  const declaration = upgrade.body.statements.flatMap((statement) =>
    ts.isVariableStatement(statement) ? [...statement.declarationList.declarations] : []
  ).find((item) => item.name.getText(file) === "iconById");
  assert.ok(declaration?.initializer && ts.isObjectLiteralExpression(declaration.initializer));
  const icons = new Set(declaration.initializer.properties.flatMap((property) =>
    ts.isPropertyAssignment(property) && ts.isStringLiteral(property.name) ? [property.name.text] : []
  ));
  const ids = [
    "chat-microphone", "chat-voice-cancel", "chat-voice-insert", "chat-voice-discard",
    "settings-local-voice-retry", "settings-local-voice-install-zip",
    "settings-local-voice-install-folder", "settings-local-voice-install-cancel"
  ];
  for (const id of ids) {
    const markup = source.match(new RegExp(`<button id="${id}"([^>]*)>([^<]*)</button>`));
    assert.ok(markup, `${id} must be present`);
    const [, attributes, children] = markup;
    assert.ok(attributes !== undefined && children !== undefined);
    const label = attributes.match(/aria-label="([^"]+)"/)?.[1];
    assert.ok(label, `${id} must have an accessible name`);
    assert.equal(attributes.match(/title="([^"]+)"/)?.[1], label, `${id} must have a matching tooltip`);
    if (id.startsWith("settings-local-voice-")) {
      assert.doesNotMatch(attributes, /class="[^"]*\bicon-button\b/u);
      assert.notEqual(children.trim(), "", `${id} must show a visible text label`);
    } else {
      assert.match(attributes, /class="[^"]*\bicon-button\b/u);
      assert.equal(children.trim(), "", `${id} must not show text`);
    }
    assert.ok(icons.has(id), `${id} must be upgraded with a Fluent icon`);
  }
  const settings = await readFile(path.join("src", "renderer", "voice-settings.ts"), "utf8");
  for (const id of [
    "settings-voice-open-preferences", "settings-voice-test-mic", "settings-voice-shortcut",
    "settings-local-voice-download", "settings-local-voice-download-cancel"
  ]) assert.ok(settings.includes(id), `${id} must be present in Voice dictation settings`);
  assert.match(source, /<button id="chat-voice-inline-download"[^>]*aria-label="Cancel download"/u);
});

test("inline composer progress follows download, loading, and recording", async () => {
  const source = await readFile(path.join("src", "renderer", "index.ts"), "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const names = new Set([
    "voiceAnnouncementPhase", "voiceAnnouncementTimer", "voiceAnnouncedProgress",
    "voiceModelDownloadPending", "voiceModelDownloadSucceeded", "voiceModelDownloadSuccessTimer"
  ]);
  const declarations = file.statements.filter((statement) =>
    ts.isVariableStatement(statement) &&
    statement.declarationList.declarations.some((declaration) => names.has(declaration.name.getText(file)))
  );
  const render = file.statements.find((statement) =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === "renderVoiceControllerUi"
  );
  assert.equal(declarations.length, 6);
  assert.ok(render);
  const state: { phase: string; preparation?: string; progress?: number; error?: string; transcript?: string } = {
    phase: "preparing", preparation: "downloading", progress: 12
  };
  const element = () => ({ hidden: false, disabled: false, textContent: "", value: "", dataset: {} as Record<string, string> });
  const announcement = element();
  const microphone = element();
  const cancel = element();
  const inlineAttributes = new Map<string, string>();
  const downloadProgressRow = {
    ...element(),
    setAttribute(name: string, value: string) { inlineAttributes.set(name, value); }
  };
  const progressVariables = new Map<string, string>();
  const downloadProgress = {
    ...element(),
    style: {
      setProperty(name: string, value: string) { progressVariables.set(name, value); },
      removeProperty(name: string) { progressVariables.delete(name); }
    }
  };
  const downloadProgressValue = element();
  const downloadCancel = element();
  const review = element();
  const transcript = element();
  const insert = element();
  const discard = element();
  const updates = new Map<object, Record<string, unknown>>();
  const timers = new Map<number, () => void>();
  const controller = { state, sendBlocked: true };
  const context = {
    localVoiceController: controller,
    localVoiceModelInstalled: false,
    voiceSetupAttemptPending: false,
    chatRequestActive: false, chatBusy: false, voiceModelInstallPending: false,
    packChatRequestActive: false, packChatBusy: false,
    welcomeRequestActive: false, welcomeStopping: false, welcomeChatLoading: false,
    voiceModelInstallCompleted: false, voiceModelInstallMessage: "",
    chatMicrophone: microphone,
    chatVoiceDownloadCancelButton: downloadCancel,
    chatVoiceInlineDownload: downloadProgressRow,
    chatVoiceDownloadRing: downloadProgress,
    chatVoiceDownloadInlineLabel: downloadProgressValue,
    chatVoiceCancelButton: cancel, chatVoiceStatus: element(), chatVoicePreview: element(),
    voiceInstallSettingsStatus: element(),
    chatVoiceAnnouncement: announcement, chatVoiceReview: review, chatVoiceTranscript: transcript,
    chatVoiceInsertButton: insert, chatVoiceDiscardButton: discard,
    renderVoiceSettingsControlsUi() {},
    invalidateVoiceSetupStatus() {},
    updateFluentButton: (control: object, update: Record<string, unknown>) => updates.set(control, update),
    voiceControllerStatusText: () => state.phase,
    setTimeout: (callback: () => void, delay: number) => {
      timers.set(delay, callback);
      return delay;
    },
    clearTimeout(delay: number) { timers.delete(delay); },
    renderChatPanel() {}
  };
  const code = `${declarations.map((statement) => statement.getText(file)).join("\n")}
    ${render.getText(file)}
    globalThis.beginVoiceDownload = () => { voiceModelDownloadPending = true; };
    globalThis.voiceModelDownloadState = () => ({ pending: voiceModelDownloadPending, succeeded: voiceModelDownloadSucceeded });
    globalThis.render = renderVoiceControllerUi;`;
  runInNewContext(ts.transpileModule(code, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText, context);
  const api = context as typeof context & {
    beginVoiceDownload(): void;
    voiceModelDownloadState(): { pending: boolean; succeeded: boolean };
    render(): void;
  };
  api.beginVoiceDownload();
  api.render();
  assert.equal(downloadProgressRow.hidden, false);
  assert.equal(downloadProgressRow.disabled, false);
  assert.equal(inlineAttributes.get("aria-label"), "Cancel download, 12% downloaded");
  assert.equal(downloadProgressRow.textContent, "");
  assert.equal(downloadProgress.dataset.indeterminate, "false");
  assert.equal(progressVariables.get("--voice-download-progress"), "0.12");
  assert.equal(downloadProgressValue.textContent, "Downloading 12%");
  assert.equal(downloadCancel.hidden, false);
  assert.equal(updates.get(microphone)?.icon, "dismiss");
  assert.equal(updates.get(microphone)?.children, "Cancel loading");
  assert.equal(updates.get(microphone)?.ariaLabel, "Cancel loading");
  assert.equal(updates.get(microphone)?.disabled, false);
  assert.equal(updates.get(microphone)?.ariaLabel, updates.get(microphone)?.tooltip);
  assert.equal(cancel.hidden, true);
  assert.equal(updates.get(cancel)?.icon, "dismiss");
  assert.equal(updates.get(cancel)?.ariaLabel, "Cancel voice input");
  assert.equal(updates.get(cancel)?.tooltip, "Cancel voice input");
  assert.equal(updates.get(cancel)?.disabled, false);
  assert.equal(announcement.textContent, "");
  assert.ok(timers.has(500));
  timers.get(500)?.();
  timers.delete(500);
  assert.equal(announcement.textContent, "Downloading the speech model: 12%.");
  state.progress = 19;
  api.render();
  assert.equal(downloadProgressValue.textContent, "Downloading 19%");
  assert.equal(announcement.textContent, "Downloading the speech model: 12%.");
  state.progress = 20;
  api.render();
  assert.equal(downloadProgressValue.textContent, "Downloading 20%");
  assert.equal(announcement.textContent, "Downloading the speech model: 20%.");
  delete state.progress;
  api.render();
  assert.equal(downloadProgress.dataset.indeterminate, "true");
  assert.equal(downloadProgressValue.textContent, "Downloading…");
  state.progress = 20;
  state.preparation = "loading";
  api.render();
  assert.equal(context.localVoiceModelInstalled, false);
  assert.equal(downloadProgress.dataset.indeterminate, "true");
  assert.equal(downloadProgressValue.textContent, "Loading speech model…");
  assert.equal(inlineAttributes.get("aria-label"), "Cancel model loading");
  assert.equal(updates.get(microphone)?.ariaLabel, "Cancel loading");
  delete state.preparation;
  state.phase = "recording";
  api.render();
  assert.equal(context.localVoiceModelInstalled, true);
  assert.equal(api.voiceModelDownloadState().pending, false);
  assert.equal(api.voiceModelDownloadState().succeeded, true);
  assert.equal(context.chatVoiceStatus.textContent, "Speech model downloaded. Recording started.");
  assert.equal(context.chatVoiceStatus.dataset.error, "false");
  assert.ok(timers.has(3000));
  assert.equal(downloadProgressRow.hidden, true);
  assert.equal(updates.get(microphone)?.icon, "stop");
  assert.equal(updates.get(microphone)?.children, "Stop");
  assert.equal(updates.get(microphone)?.ariaLabel, "Stop dictation");
  assert.equal(updates.get(microphone)?.tooltip, "Stop dictation");
  timers.get(3000)?.();
  timers.delete(3000);
  assert.equal(api.voiceModelDownloadState().succeeded, false);
  api.render();
  assert.equal(context.chatVoiceStatus.textContent, "recording");
  assert.equal(downloadProgressRow.hidden, true);
});

test("the inline download control cancels only a trusted active download", async () => {
  const source = await readFile(path.join("src", "renderer", "index.ts"), "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const listener = file.statements.find((statement) =>
    ts.isExpressionStatement(statement) && ts.isCallExpression(statement.expression) &&
    statement.expression.expression.getText(file) === "chatVoiceInlineDownload.addEventListener" &&
    statement.expression.arguments[0]?.getText(file) === '"click"'
  );
  assert.ok(listener && ts.isExpressionStatement(listener) && ts.isCallExpression(listener.expression));
  assert.equal(listener.expression.arguments[1]?.getText(file), "cancelVoiceModelDownload");
  const cancel = file.statements.find((statement) =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === "cancelVoiceModelDownload"
  );
  assert.ok(cancel && ts.isFunctionDeclaration(cancel));
  let cancelCalls = 0;
  let renders = 0;
  let pending: Promise<void> = Promise.resolve();
  const context = {
    voiceModelDownloadPending: true,
    localVoiceController: { cancel: async () => { cancelCalls += 1; } },
    run: (callback: () => void | Promise<void>) => { pending = Promise.resolve().then(callback); },
    renderChatPanel: () => { renders += 1; }
  };
  const javascript = ts.transpileModule(
    `${cancel.getText(file)}\nglobalThis.cancelDownload = cancelVoiceModelDownload;`,
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }
  ).outputText;
  runInNewContext(javascript, context);
  const api = context as typeof context & {
    cancelDownload(event: { isTrusted: boolean }): void;
  };

  api.cancelDownload({ isTrusted: false });
  assert.equal(cancelCalls, 0);
  api.cancelDownload({ isTrusted: true });
  await pending;
  assert.equal(cancelCalls, 1);
  assert.equal(renders, 2);
});

test("loading, download, and recording statuses match the visible voice controls", async () => {
  const source = await readFile(path.join("src", "renderer", "index.ts"), "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const render = file.statements.find((statement) =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === "voiceControllerStatusText"
  );
  assert.ok(render);
  const state: { phase: string; preparation?: string; progress?: number; error?: string; detail?: string } = {
    phase: "preparing", preparation: "loading"
  };
  const context = { localVoiceController: { state } };
  const code = `${render.getText(file)}\n globalThis.status = voiceControllerStatusText;`;
  runInNewContext(ts.transpileModule(code, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText, context);
  const api = context as typeof context & { status(): string };
  assert.equal(api.status(), "Loading the speech model.");
  state.preparation = "downloading";
  state.progress = 42;
  assert.equal(api.status(), "Downloading the speech model: 42%.");
  state.phase = "recording";
  assert.equal(api.status(), "Recording. Select Stop when finished.");
  state.phase = "error";
  state.error = "timeout";
  state.detail = "Loading the speech model timed out.";
  assert.equal(api.status(), "Loading the speech model timed out.");
  delete state.detail;
  assert.equal(api.status(), "Local transcription took too long.");
});

test("dictation controls stay available in Home and Pack Chat", async () => {
  const renderer = await readFile(path.join("src", "renderer", "index.ts"), "utf8");
  const styles = await readFile(path.join("src", "renderer", "styles.css"), "utf8");
  const file = ts.createSourceFile("index.ts", renderer, ts.ScriptTarget.Latest, true);
  const functionText = (name: string): string => {
    const declaration = file.statements.find((statement) =>
      ts.isFunctionDeclaration(statement) && statement.name?.text === name
    );
    assert.ok(declaration && ts.isFunctionDeclaration(declaration));
    return declaration.getText(file);
  };
  const welcomeHideRules = styles.slice(styles.indexOf(".chat-panel-welcome"), styles.indexOf(".welcome-project-proposal"));

  for (const id of ["#chat-microphone", "#chat-voice-cancel", "#chat-voice-status", "#chat-voice-review"]) {
    assert.doesNotMatch(welcomeHideRules, new RegExp(`\\.chat-panel-welcome\\s+${id}\\b`));
  }
  assert.doesNotMatch(functionText("renderChatPanel"), /chatMicrophone\.hidden\s*=/);
  assert.match(functionText("renderChatPanel"),
    /if \(isPackChat\)\s*\{\s*renderPackChatControls\(\);\s*renderVoiceControllerUi\(\);\s*return;/);
  assert.doesNotMatch(functionText("renderPackChatControls"),
    /(?:chatMicrophone|chatVoiceCancelButton|chatVoiceStatus|chatVoiceReview)\.hidden\s*=/);
  assert.match(functionText("renderPackChatControls"), /packChatState!\.draft/);
  assert.match(functionText("queuePackChatDraftSave"), /draft:\s*chatMessageInput\.value/);
  assert.match(functionText("renderPackChatControls"), /!localVoiceController\?\.sendBlocked/);
  assert.match(functionText("preparePackChatMessage"), /localVoiceController\?\.sendBlocked/);
  assert.match(functionText("sendReviewedPackChat"), /localVoiceController\?\.sendBlocked/);
  assert.match(styles, /\.chat-state-status\[data-error="true"\]:not\(:empty\)/);
  assert.doesNotMatch(styles, /\.chat-state-status:not\(:empty\)\s*\{\s*color:\s*var\(--colorStatusWarningForeground1\)/);
  assert.doesNotMatch(styles, /#chat-microphone\[data-voice-phase=/);
  assert.doesNotMatch(renderer, /Select the microphone to cancel/);
  assert.doesNotMatch(renderer, /Demo Creator downloads it/);
  assert.match(renderer, /id="chat-voice-inline-download"[^>]*aria-label="Cancel download"/);
});
