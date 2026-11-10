import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import * as ts from "typescript";

test("Settings and microphone reach voice setup without bypassing readiness", async () => {
  const source = await readFile(path.join("src", "renderer", "index.ts"), "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const settings = file.statements.find((statement) =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === "selectCopilotSettings"
  );
  const listener = file.statements.find((statement) =>
    ts.isExpressionStatement(statement) && ts.isCallExpression(statement.expression) &&
    statement.expression.expression.getText(file) === "chatMicrophone.addEventListener" &&
    statement.expression.arguments[0]?.getText(file) === '"click"'
  );
  assert.ok(settings && ts.isFunctionDeclaration(settings));
  assert.ok(listener && ts.isExpressionStatement(listener) && ts.isCallExpression(listener.expression));
  const handler = listener.expression.arguments[1];
  assert.ok(handler && ts.isArrowFunction(handler));
  assert.match(source, /<details>\s*<summary>Voice setup details<\/summary>/);
  assert.match(source, /id="settings-local-voice-download"[^>]*disabled/);

  let refreshed = 0, opened = 0, focused = 0, rendered = 0, started = 0;
  let status = { ready: false, executionEnabled: false };
  let pending: Promise<void> = Promise.resolve();
  const context = {
    permissionSettingsSelected: true, videoSettingsSelected: true,
    settingsProjectFilePath: null, settingsProjectState: null, settingsProjectError: "",
    settingsTitle: { textContent: "" }, settingsProjectControls: { replaceChildren() {} },
    settingsProjectPath: { textContent: "" }, renderSettingsProjectList() {},
    applySettingsSearch() {}, updateSettingsCloseControl() {},
    refreshLocalVoiceSetupStatus: async () => { refreshed++; },
    blockProjectTransitionForSettings: () => false,
    localVoiceController: {
      state: { phase: "idle" }, start: async () => { started++; }, sendBlocked: false
    },
    pendingVoiceGestureSnapshot: null, voiceSetupAttemptPending: false,
    chatRequestActive: false, chatBusy: false, renderChatPanel() {},
    window: { demoCreator: { getLocalVoiceSetupStatus: async () => status } },
    renderVoiceSetupStatus: () => { rendered++; }, voiceSettingsElements: {},
    openSettings: (project: unknown, check: unknown) => {
      assert.equal(project, null); assert.equal(check, false); opened++;
    },
    localVoiceSettingsTitle: { focus: () => { focused++; } },
    voiceComposerPort: { snapshot: () => ({ composing: false, projectId: "p", editionIds: ["e"] }) },
    run: (callback: () => Promise<void>) => { pending = callback(); },
    setNotice: () => {}, renderVoiceSetupLoadError: () => {}
  };
  const javascript = ts.transpileModule(
    `${settings.getText(file)}\nglobalThis.selectSettings = selectCopilotSettings;\nglobalThis.microphoneClick = ${handler.getText(file)};`,
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }
  ).outputText;
  runInNewContext(javascript, context);
  const api = context as typeof context & {
    selectSettings: () => void;
    microphoneClick: (event: { isTrusted: boolean }) => void;
  };
  api.selectSettings();
  assert.equal(refreshed, 1);
  api.microphoneClick({ isTrusted: false });
  assert.equal(rendered, 0);
  api.microphoneClick({ isTrusted: true });
  await pending;
  assert.equal(rendered, 1);
  assert.equal(opened, 1);
  assert.equal(focused, 1);
  assert.equal(started, 0);
  status = { ready: true, executionEnabled: false };
  api.microphoneClick({ isTrusted: true });
  await pending;
  assert.equal(opened, 2);
  assert.equal(started, 0);
  status = { ready: true, executionEnabled: true };
  api.microphoneClick({ isTrusted: true });
  await pending;
  assert.equal(started, 1);
  assert.equal(opened, 2);
});
