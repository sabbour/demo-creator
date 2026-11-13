import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import * as ts from "typescript";

const source = readFileSync(path.resolve("src", "renderer", "index.ts"), "utf8");
const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);

function load(context: Record<string, any>, name: string) {
  const declaration = file.statements.find(statement =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === name);
  assert.ok(declaration);
  const code = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 }
  }).outputText;
  runInNewContext(`${code}\nglobalThis.${name} = ${name};`, context);
}

function fixture(kind: "welcome" | "story" | "batch") {
  const label = { textContent: "" };
  const summary = { textContent: "" };
  const elements: Record<string, any> = {
    "#chat-preview": { hidden: true, querySelector: () => summary },
    "#chat-prompt-preview": { value: "", closest: () => ({ querySelector: () => label }) },
    "#chat-preview-context": { textContent: "" },
    "#chat-instructions-preview": { textContent: "" },
    "#chat-schema-preview": { textContent: "" }
  };
  const details = {
    modelId: "model", prompt: '{"message":"Hello","story":{}}',
    instructions: "Fixed instructions", responseSchema: { type: "object" },
    editionName: "Main", editions: [{ editionId: "main", editionName: "Main" }]
  };
  const context: Record<string, any> = {
    chatPreview: elements["#chat-preview"],
    welcomeRequestDetails: kind === "welcome" ? details : null,
    chatRequestDetails: kind === "story" ? details : null,
    chatBatchRequestDetails: kind === "batch" ? details : null,
    chatRequestActive: true,
    chatState: { messages: [{ role: "user", text: "Hello" }] },
    mustGet: (selector: string) => elements[selector],
    document: { querySelector: () => null, activeElement: null, body: {} },
    getMentionDisplayLabel: () => "Main"
  };
  const setting = file.statements.find(statement =>
    ts.isVariableStatement(statement) &&
    statement.declarationList.declarations.some(declaration =>
      declaration.name.getText() === "showRequestDiagnostics"));
  assert.ok(setting);
  runInNewContext(ts.transpileModule(setting.getText(), {}).outputText, context);
  load(context, "renderChatPreview");
  load(context, "saveRequestDiagnosticsSetting");
  return { context, elements, details };
}

test("Welcome, Story and batch diagnostics stay hidden by default and toggle without changing request state", async () => {
  for (const kind of ["welcome", "story", "batch"] as const) {
    const { context, elements, details } = fixture(kind);
    const history = structuredClone(context.chatState);
    const writes: boolean[] = [];
    let release!: () => void;
    let pending = new Promise<void>(resolve => { release = resolve; });
    context.window = { demoCreator: { setRequestDiagnostics: async (enabled: boolean) => {
      writes.push(enabled);
      await pending;
    } } };
    context.renderChatPreview();
    assert.equal(elements["#chat-preview"].hidden, true);
    assert.equal(elements["#chat-prompt-preview"].value, "");

    const checkbox = { checked: true, disabled: false };
    const status = { textContent: "" };
    const save = context.saveRequestDiagnosticsSetting(checkbox, status);
    assert.equal(elements["#chat-preview"].hidden, false);
    assert.equal(elements["#chat-prompt-preview"].value, details.prompt);
    assert.equal(elements["#chat-instructions-preview"].textContent, details.instructions);
    assert.equal(elements["#chat-schema-preview"].textContent, JSON.stringify(details.responseSchema, null, 2));
    release();
    await save;

    pending = new Promise<void>(resolve => { release = resolve; });
    checkbox.checked = false;
    const hide = context.saveRequestDiagnosticsSetting(checkbox, status);
    assert.equal(elements["#chat-preview"].hidden, true);
    assert.equal(context.chatRequestActive, true);
    assert.deepEqual(context.chatState, history);
    assert.equal(context[`${kind === "welcome" ? "welcome" : kind === "batch" ? "chatBatch" : "chat"}RequestDetails`], details);
    assert.deepEqual(writes, [true, false]);
    release();
    await hide;
    assert.equal(checkbox.disabled, false);
  }
});

test("loading the saved setting updates the labelled control and existing diagnostics", async () => {
  const { context, elements } = fixture("welcome");
  const checkbox = { checked: false, disabled: false, addEventListener() {} };
  const status = { textContent: "" };
  elements["#settings-request-diagnostics-control"] = { append() {} };
  elements["#settings-request-diagnostics-status"] = status;
  const labels: string[] = [];
  context.fluentCheckbox = (label: string) => {
    labels.push(label);
    return { querySelector: () => checkbox };
  };
  context.window = { demoCreator: { getRequestDiagnostics: async () => true } };
  load(context, "initializeRequestDiagnosticsSetting");
  await context.initializeRequestDiagnosticsSetting();
  assert.deepEqual(labels, ["Show request diagnostics"]);
  assert.equal(checkbox.checked, true);
  assert.equal(checkbox.disabled, false);
  assert.equal(elements["#chat-preview"].hidden, false);
});

test("a failed diagnostics save restores the current setting and leaves details available", async () => {
  const { context, elements } = fixture("story");
  let focused = false;
  const checkbox = { checked: true, disabled: false, focus() { focused = true; } };
  context.document.activeElement = checkbox;
  context.window = { demoCreator: {
    setRequestDiagnostics: async () => {
      context.document.activeElement = context.document.body;
      throw new Error("write failed");
    }
  } };
  const status = { textContent: "" };
  await context.saveRequestDiagnosticsSetting(checkbox, status);
  assert.equal(checkbox.checked, false);
  assert.equal(checkbox.disabled, false);
  assert.equal(focused, true);
  assert.equal(elements["#chat-preview"].hidden, true);
  assert.equal(status.textContent, "Request diagnostics settings could not be saved. Try again.");
  assert.ok(context.chatRequestDetails);
});
