import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import * as ts from "typescript";

type MockNode = {
  id: string;
  className: string;
  textContent: string;
  children: MockNode[];
  childNodes: MockNode[];
  action?: () => unknown;
  classList: { add(...names: string[]): void };
  append(...items: MockNode[]): void;
  replaceChildren(...items: MockNode[]): void;
  setAttribute(name: string, value: string): void;
  remove(): void;
};

type RendererContext = Record<string, unknown> & {
  activeProjectFilePath: string | null;
  activeProjectLayoutVersion: 1 | 2 | undefined;
  settingsProjectFilePath: string | null;
  settingsProjectControls: MockNode;
  project: { id: string; name: string; editions: unknown[] } | null;
  lastDialog?: MockNode;
};

type RendererFunction = (...args: unknown[]) => unknown;

function mockNode(tag: string, textContent = ""): MockNode {
  const children: MockNode[] = [];
  const node: MockNode = {
    id: "",
    className: tag,
    textContent,
    children,
    childNodes: children,
    classList: {
      add(...names) {
        node.className = [node.className, ...names].filter(Boolean).join(" ");
      }
    },
    append(...items) {
      children.push(...items);
    },
    replaceChildren(...items) {
      children.splice(0, children.length, ...items);
    },
    setAttribute() {},
    remove() {}
  };
  return node;
}

function loadFunction(
  source: string,
  name: string,
  context: RendererContext
): RendererFunction {
  const file = ts.createSourceFile("renderer.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = file.statements.find((statement) =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === name
  );
  assert.ok(declaration && ts.isFunctionDeclaration(declaration), `Expected function ${name}.`);
  const javascript = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  runInNewContext(`${javascript}\nglobalThis.__rendererFunction = ${name};`, context);
  return context.__rendererFunction as RendererFunction;
}

function makeRendererContext(): RendererContext {
  const context = {
    activeProjectFilePath: null,
    activeProjectLayoutVersion: undefined,
    settingsProjectFilePath: null,
    project: null,
    m1dReferenceBrowserState: null,
    m1dDialogs: { guard() {} },
    savedProject: null,
    savedFingerprint: "",
    version: "",
    lastQueuedFingerprint: "",
    projectAutosaveState: { status: "saved", pending: false, error: null, version: "" },
    projectConflict: false,
    welcomeChatLoadGeneration: 0,
    resourceBatch: null,
    resourceDetails: null,
    resourcePolicy: null,
    resourcePolicyPath: "",
    resourceNotice: "",
    resourceIntakeDraft: "",
    selectedResourceContent: new Map(),
    referencePreviews: new Map(),
    previewDialog: { open: false },
    view: { kind: "project" },
    editionCanvasPanes: new Map(),
    chatAppliedChange: null,
    chatBatchAppliedChange: null,
    chatBatchCandidate: null,
    chatBatchUndoId: null,
    editionReviewExpanded: new Set<string>(),
    chatMentions: [],
    chatMessageInput: { value: "", selectionStart: 0, selectionEnd: 0 },
    composerValueBeforeInput: "",
    composerDraftRevision: 0,
    composerSelectionRevision: 0,
    chatState: null,
    chatCandidate: null,
    chatUndoId: null,
    settingsTitle: { textContent: "" },
    settingsProjectPath: { textContent: "", setAttribute() {}, tabIndex: -1 },
    settingsProjectControls: mockNode("settings-project-controls"),
    settingsProjectState: null,
    settingsProjectError: "",
    settingsWorkBusy: false,
    settingsDialog: { open: true },
    settingsSearchQuery: "",
    recentProjects: [],
    knownProjects: () => [],
    projectPathIdentity: (filePath: string) => filePath.toLocaleLowerCase("en-US"),
    isActiveProjectPath: (filePath: string) => context.activeProjectFilePath === filePath,
    applySettingsSearch() {},
    renderSettingsProjectListSelection() {},
    renderCopilotConnectionCard() {},
    renderCopilotUsage() {},
    updateHeader() {},
    render() {},
    closePreviewDialog() {},
    makeSection: (title: string, description: string) => {
      const section = mockNode("section");
      section.append(mockNode("h2", title), mockNode("p", description));
      return section;
    },
    textElement: (_tag: string, text: string) => mockNode("text", text),
    button: (label: string, action: () => unknown) => {
      const result = mockNode("button", label);
      result.action = action;
      return result;
    },
    document: {
      createElement: (tag: string) => mockNode(tag),
      body: { append() {} }
    },
    structuredClone,
    clearChatRequestDetails() {},
    flushChatMetadataBeforeProjectSwitch: async () => {},
    isDirty: () => false,
    isWorkspaceBusy: () => false,
    loadChatState: async () => "",
    setNotice() {},
    window: {
      demoCreator: {
        prepareLayoutMigration: async () => ({
          confirmationId: "migration-1",
          projectName: "Legacy",
          editionCount: 1
        }),
        confirmLayoutMigration: async (_id: string, confirmed: boolean) =>
          confirmed
            ? {
                kind: "migrated",
                snapshot: {
                  project: { id: "project-1", name: "Legacy", editions: [] },
                  version: "version-2",
                  layoutVersion: 2
                },
                warnings: []
              }
            : { kind: "cancelled" }
      }
    },
    fluentDialogFromElement: () => ({
      close() {},
      remove() {},
      addEventListener() {},
      showModal() {}
    })
  } as unknown as RendererContext;
  return context;
}

async function readRendererSource(): Promise<string> {
  return readFile(path.join(process.cwd(), "src", "renderer", "index.ts"), "utf8");
}

function hasMigrationSetting(context: RendererContext): boolean {
  return context.settingsProjectControls.children.some((section) =>
    section.className.includes("settings-action-row")
  );
}

test("storage migration setting needs a known legacy layout and the active project", async () => {
  const source = await readRendererSource();
  const context = makeRendererContext();
  const applySnapshot = loadFunction(source, "applySnapshot", context);
  const renderSettings = loadFunction(source, "renderSettingsProjectPane", context);
  context.migrateStorageLayout = loadFunction(source, "migrateStorageLayout", context);
  context.applySnapshot = applySnapshot;
  context.renderSettingsProjectPane = renderSettings;
  const legacyPath = "C:\\projects\\legacy\\demo.yaml";
  context.settingsProjectFilePath = legacyPath;
  const legacy = { id: "project-1", name: "Legacy", editions: [] };

  applySnapshot({ project: legacy, version: "legacy-v1", layoutVersion: 1 }, false, legacyPath);
  renderSettings();
  assert.equal(hasMigrationSetting(context), true);

  applySnapshot({ project: legacy, version: "legacy-v2" });
  renderSettings();
  assert.equal(hasMigrationSetting(context), true, "same-project snapshots without layoutVersion must keep the known layout");

  applySnapshot({ project: legacy, version: "physical-v1", layoutVersion: 2 });
  renderSettings();
  assert.equal(hasMigrationSetting(context), false);

  applySnapshot({ project: { id: "project-2", name: "Unknown", editions: [] }, version: "unknown-v1" });
  renderSettings();
  assert.equal(context.activeProjectLayoutVersion, undefined);
  assert.equal(hasMigrationSetting(context), false);

  applySnapshot({ project: legacy, version: "moved-v1", layoutVersion: 1 }, false, legacyPath);
  applySnapshot({ project: legacy, version: "moved-v2" }, false, "C:\\projects\\moved\\demo.yaml");
  context.settingsProjectFilePath = "C:\\projects\\moved\\demo.yaml";
  renderSettings();
  assert.equal(context.activeProjectLayoutVersion, undefined, "a project path change must not reuse the previous layout");
  assert.equal(hasMigrationSetting(context), false);

  applySnapshot({ project: legacy, version: "legacy-v3", layoutVersion: 1 }, false, legacyPath);
  context.settingsProjectFilePath = "C:\\projects\\other\\demo.yaml";
  renderSettings();
  assert.equal(hasMigrationSetting(context), false, "inactive project settings must not offer migration");

  const clearDeleted = loadFunction(source, "clearDeletedProjectFromWorkspace", context);
  clearDeleted();
  assert.equal(context.activeProjectLayoutVersion, undefined);
});

test("layout migration keeps the legacy setting on cancel and removes it after success", async () => {
  const source = await readRendererSource();
  const context = makeRendererContext();
  const applySnapshot = loadFunction(source, "applySnapshot", context);
  const renderSettings = loadFunction(source, "renderSettingsProjectPane", context);
  const migrateStorageLayout = loadFunction(source, "migrateStorageLayout", context);
  const filePath = "C:\\projects\\legacy\\demo.yaml";
  context.project = { id: "project-1", name: "Legacy", editions: [] };
  context.savedProject = context.project;
  context.activeProjectFilePath = filePath;
  context.activeProjectLayoutVersion = 1;
  context.settingsProjectFilePath = filePath;
  context.version = "version-1";
  context.applySnapshot = applySnapshot;
  context.migrateStorageLayout = migrateStorageLayout;
  let settingsRenders = 0;
  context.renderSettingsProjectPane = () => {
    settingsRenders++;
    renderSettings();
  };

  context.document = {
    createElement: (tag: string) => {
      const dialog = mockNode(tag);
      context.lastDialog = dialog;
      return dialog;
    },
    body: { append() {} }
  };
  renderSettings();
  assert.equal(hasMigrationSetting(context), true);
  const migration = context.window as {
    demoCreator: { confirmLayoutMigration: (_id: string, confirmed: boolean) => Promise<unknown> }
  };
  let migrationResult: "cancelled" | "migrated" = "cancelled";
  migration.demoCreator.confirmLayoutMigration = async (_id, confirmed) => {
    if (!confirmed || migrationResult === "cancelled") return { kind: "cancelled" };
    return {
      kind: "migrated",
      snapshot: {
        project: { id: "project-1", name: "Legacy", editions: [] },
        version: "version-2",
        layoutVersion: 2
      },
      warnings: []
    };
  };

  await migrateStorageLayout();
  const cancel = context.lastDialog!.children.at(-2)!.action!;
  await cancel();
  assert.equal(context.activeProjectLayoutVersion, 1);
  assert.equal(hasMigrationSetting(context), true);

  migrationResult = "migrated";
  await migrateStorageLayout();
  const confirm = context.lastDialog!.children.at(-1)!.action!;
  const rendersBeforeMigration = settingsRenders;
  await confirm();
  assert.equal(context.activeProjectLayoutVersion, 2);
  assert.equal(settingsRenders > rendersBeforeMigration, true);
  assert.equal(hasMigrationSetting(context), false);
});
