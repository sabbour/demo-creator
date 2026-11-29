import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { AppSettingsStore } from "../src/main/app-settings-store.js";
import { PackCreatorEvidenceStore } from "../src/main/pack-creator-evidence.js";
import { PackCreatorBrowserOwnerRegistry } from "../src/main/pack-creator-owner.js";
import type { PackCreatorModel } from "../src/main/pack-creator-service.js";
import {
  PackCreatorWorkspaceService,
  type PackCreatorWorkspaceOptions,
} from "../src/main/pack-creator-workspace.js";
import { PackIconCollectionStore } from "../src/main/pack-icon-collection-store.js";
import { PackIconCollectionWorkspaceService } from "../src/main/pack-icon-collection-workspace.js";
import { PackLibraryStore } from "../src/main/pack-library-store.js";
import type { PackStore, PackStoredWorkspaceV1 } from "../src/main/pack-store.js";
import type { ReferenceBrowserWindow } from "../src/main/reference-browser.js";
import { createPackChatState, type PackChatStateV1 } from "../src/shared/pack-chat.js";
import type { PackWorkspaceSnapshotV1 } from "../src/shared/pack-creator.js";
import type { PackIntakeStateV1 } from "../src/shared/pack-intake.js";
import { makeTestDirectory } from "./helpers.js";
import { makeBinding, makeBrief } from "./pack-creator-fixtures.js";

function createModeHarness(
  directoryPath: string,
  options: {
    generatePackIntakeResponse?: PackCreatorModel["generatePackIntakeResponse"];
    generatePackChatResponse?: PackCreatorModel["generatePackChatResponse"];
    generateIconPackChatResponse?: PackCreatorModel["generateIconPackChatResponse"];
    workspaceAgent?: PackCreatorWorkspaceOptions["workspaceAgent"];
    library?: PackLibraryStore;
  } = {},
) {
  const sent: PackWorkspaceSnapshotV1[] = [];
  const intakes = new Map<string, PackIntakeStateV1>();
  const chatStates = new Map<string, PackChatStateV1>();
  const workspaces = new Map<string, PackStoredWorkspaceV1>();
  const contents = Object.assign(new EventEmitter(), { isDestroyed: () => false });
  const window = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    webContents: contents,
  }) as unknown as ReferenceBrowserWindow;
  const browserOwners = new PackCreatorBrowserOwnerRegistry();
  const library = options.library ?? new PackLibraryStore(directoryPath);
  const iconStore = new PackIconCollectionStore(directoryPath);
  let service!: PackCreatorWorkspaceService;
  const svgPath = path.join(directoryPath, "home.svg");
  writeFileSync(
    svgPath,
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path d="M2 8l6-6 6 6v6H2z"/></svg>',
  );
  const iconService = new PackIconCollectionWorkspaceService({
    store: iconStore,
    library,
    chooseSourceFiles: async () => [svgPath],
    acquireBrowserAssets: async () => { throw new Error("No browser assets in this test."); },
    decodeImage: () => ({ width: 32, height: 32 }),
    onSnapshot: (targetWindow, snapshot) => service.handleIconCollectionSnapshot(targetWindow, snapshot),
  });

  const store = {
    loadPackIntake: async (intakeId: string) => {
      const state = intakes.get(intakeId);
      return state ? structuredClone(state) : null;
    },
    listPackIntakes: async () => [...intakes.values()].map((state) => structuredClone(state)),
    savePackIntake: async (state: PackIntakeStateV1, expectedRevision: number | null) => {
      const current = intakes.get(state.intakeId);
      if ((current?.revision ?? null) !== expectedRevision) {
        throw new Error("The saved Pack intake changed.");
      }
      intakes.set(state.intakeId, structuredClone(state));
    },
    deletePackIntake: async (intakeId: string) => {
      intakes.delete(intakeId);
    },
    listReferences: async () => [],
    loadChat: async (workspaceId: string) =>
      structuredClone(chatStates.get(workspaceId) ?? createPackChatState(workspaceId)),
    saveChat: async (state: PackChatStateV1, expectedRevision: number | null) => {
      const current = chatStates.get(state.workspaceId);
      if (current && expectedRevision !== null && current.revision !== expectedRevision) {
        throw new Error("The saved Pack Chat state changed.");
      }
      const saved = structuredClone(state);
      chatStates.set(state.workspaceId, saved);
      return structuredClone(saved);
    },
    load: async (workspaceId: string) => {
      const item = workspaces.get(workspaceId);
      return item ? structuredClone(item) : null;
    },
    saveBrief: async (workspaceId: string, snapshot: PackWorkspaceSnapshotV1) => {
      workspaces.set(workspaceId, {
        snapshot: structuredClone(snapshot),
        draftPackage: workspaces.get(workspaceId)?.draftPackage ?? null,
      });
    },
    saveDraft: async (
      workspaceId: string,
      snapshot: PackWorkspaceSnapshotV1,
      draftPackage: unknown,
    ) => {
      workspaces.set(workspaceId, {
        snapshot: structuredClone(snapshot),
        draftPackage: structuredClone(draftPackage) as PackStoredWorkspaceV1["draftPackage"],
      });
    },
    savePreview: async () => {},
    workspaceDirectory: (workspaceId: string) => path.join(directoryPath, "workspaces", workspaceId),
  } as unknown as PackStore;

  const model: PackCreatorModel = {
    isModelAvailable: () => true,
    generatePackCandidate: async () => { throw new Error("Unused"); },
    ...(options.generatePackIntakeResponse ? { generatePackIntakeResponse: options.generatePackIntakeResponse } : {}),
    ...(options.generatePackChatResponse ? { generatePackChatResponse: options.generatePackChatResponse } : {}),
    ...(options.generateIconPackChatResponse ? { generateIconPackChatResponse: options.generateIconPackChatResponse } : {}),
  };

  service = new PackCreatorWorkspaceService({
    store,
    model,
    library,
    createEvidenceStore: () => new PackCreatorEvidenceStore(),
    browserOwners,
    workspaceOwnerDirectory: realpathSync("."),
    iconWorkspaceOwnerDirectory: (workspaceId) => iconStore.workspaceDirectory(workspaceId),
    getIconCollections: () => iconService,
    ...(options.workspaceAgent ? { workspaceAgent: options.workspaceAgent } : {}),
    isCopilotReady: () => true,
    onSnapshot: (_targetWindow, snapshot) => {
      sent.push(structuredClone(snapshot));
    },
  });

  return { window, service, iconService, library, browserOwners, chatStates, intakes, sent };
}

test("Plan mode stops before tool execution, workspace promotion, and continuation", async () => {
  const dir = await makeTestDirectory();
  try {
    let intakeToolError = "";
    let componentToolError = "";
    let componentTurns = 0;

    const harness = createModeHarness(dir.path, {
      workspaceAgent: {
        list: async () => [],
        read: async () => "",
        write: async () => ({ path: "notes.txt", sizeBytes: 0 }),
        run: async () => ({ output: "" }),
        build: async () => { throw new Error("No build"); },
      } as never,
      generatePackIntakeResponse: async () => {
        const canvas = harness.service.canvasTools(harness.window);
        const state = JSON.parse(
          await canvas.find((t) => t.name === "canvas_get_state")!.handler!({}, {} as never) as string,
        );
        const invokeResult = await canvas.find((t) => t.name === "canvas_invoke_action")!.handler!({
          action: "set-scope",
          expectedRevision: state.revision,
          input: {
            kind: "icons",
            productName: "Fluent Icons",
            version: "1.0.0",
            intendedContents: "UI icons",
            references: ["https://example.test/icons"],
            sourceLabel: "Example",
          },
        }, {} as never) as { resultType?: string; textResultForLlm?: string };
        intakeToolError = invokeResult.textResultForLlm ?? "";
        return {
          message: "Plan: 1. Inspect source. 2. Download icons.",
          scope: {
            kind: "icons",
            productName: "Fluent Icons",
            version: "1.0.0",
            intendedContents: "UI icons",
            surfaces: [],
            references: ["https://example.test/icons"],
          },
          changeSet: null,
          a2uiMessages: [],
        };
      },
      generatePackChatResponse: async () => {
        componentTurns += 1;
        const tools = harness.service.canvasTools(harness.window);
        const invokeTool = tools.find((t) => t.name === "canvas_invoke_action")!;
        const state = JSON.parse(
          await tools.find((t) => t.name === "canvas_get_state")!.handler!({}, {} as never) as string,
        );
        const res = await invokeTool.handler!({
          action: "update-brief",
          expectedRevision: state.revision,
          input: {},
        }, {} as never) as { resultType?: string; textResultForLlm?: string };
        componentToolError = res?.textResultForLlm ?? "";
        return {
          message: "Plan: 1. Capture components. 2. Build Pack.",
          changeSet: null,
          a2uiMessages: [],
        };
      },
    });

    // 1. Intake in Plan mode blocks canvas_invoke_action and does not auto-promote to a workspace.
    const intake = harness.service.startPackIntake(harness.window, "intake-plan", "icons");
    const intakeReview = await harness.service.preparePackIntake(harness.window, {
      intakeId: intake.intakeId,
      revision: intake.revision,
      message: "Plan an icon pack",
      modelId: "model-live",
      mode: "plan",
    });
    const state = await harness.service.sendPackIntake(harness.window, {
      intakeId: intake.intakeId,
      reviewId: intakeReview.reviewId,
    });
    assert.match(intakeToolError, /Plan mode is active/u);
    assert.equal(harness.browserOwners.getBrowserBinding(harness.window)?.kind, "pack-intake");
    assert.equal(state.messages.at(-1)?.status, "complete", state.messages.at(-1)?.text);

    // 2. Component workspace in Plan mode blocks mutating tools and does not run continuation.
    const snapshot = harness.service.create(harness.window, makeBrief());
    const binding = makeBinding(snapshot);
    const chatReview = await harness.service.preparePackChat(harness.window, {
      binding,
      message: "Plan the component pack",
      modelId: "model-live",
      mode: "plan",
    });
    const chatState = await harness.service.sendPackChat(harness.window, {
      binding,
      reviewId: chatReview.reviewId,
    });
    assert.match(componentToolError, /Plan mode is active/u);
    assert.equal(componentTurns, 1);
    assert.equal(chatState.messages.at(-1)?.status, "complete");

    // 3. guardQueuedDownloadTools & iconWorkspaceTools block pack_build, browser mutations, and downloads in Plan mode while keeping read-only inspection.
    let planGuardedBuildError = "";
    let planBrowserClickError = "";
    let planBrowserNavigateError = "";
    let planDownloadError = "";
    let planSnapshotResult = "";
    const guardedTools = harness.service.guardQueuedDownloadTools(harness.window, [
      ...harness.service.iconWorkspaceTools(harness.window),
      {
        name: "browser_click",
        description: "Click",
        parameters: { type: "object", properties: {} },
        handler: async () => "clicked",
      },
      {
        name: "browser_navigate",
        description: "Navigate",
        parameters: { type: "object", properties: {} },
        handler: async () => "navigated",
      },
      {
        name: "pack_fetch_source_file",
        description: "Fetch",
        parameters: { type: "object", properties: {} },
        handler: async () => "fetched",
      },
      {
        name: "browser_snapshot",
        description: "Snapshot",
        parameters: { type: "object", properties: {} },
        handler: async () => "snapshot-ok",
      },
    ]);
    const iconBuildHarness = createModeHarness(dir.path, {
      generateIconPackChatResponse: async () => {
        const tools = iconBuildHarness.service.guardQueuedDownloadTools(iconBuildHarness.window, [
          ...iconBuildHarness.service.iconWorkspaceTools(iconBuildHarness.window),
          {
            name: "browser_click",
            description: "Click",
            parameters: { type: "object", properties: {} },
            handler: async () => "clicked",
          },
          {
            name: "browser_navigate",
            description: "Navigate",
            parameters: { type: "object", properties: {} },
            handler: async () => "navigated",
          },
          {
            name: "pack_fetch_source_file",
            description: "Fetch",
            parameters: { type: "object", properties: {} },
            handler: async () => "fetched",
          },
          {
            name: "browser_snapshot",
            description: "Snapshot",
            parameters: { type: "object", properties: {} },
            handler: async () => "snapshot-ok",
          },
        ]);
        const runTool = async (name: string) => {
          const t = tools.find((item) => item.name === name)!;
          const res = await t.handler!({}, {} as never) as string | { textResultForLlm?: string };
          return typeof res === "string" ? res : (res?.textResultForLlm ?? "");
        };
        planGuardedBuildError = await runTool("pack_build");
        planBrowserClickError = await runTool("browser_click");
        planBrowserNavigateError = await runTool("browser_navigate");
        planDownloadError = await runTool("pack_fetch_source_file");
        planSnapshotResult = await runTool("browser_snapshot");
        return { message: "Plan ready.", changeSet: null, a2uiMessages: [] };
      },
    });
    const createdIcon = await iconBuildHarness.iconService.create(iconBuildHarness.window, {
      schemaVersion: 2,
      productName: "Plan Icons",
      version: "1.0.0",
      intendedContents: "Test",
      references: [],
    });
    const iconBinding = {
      workspaceId: createdIcon.workspaceId,
      expectedWorkspaceRevision: createdIcon.revision,
      requestId: null,
      candidateId: null,
      expectedCandidateRevision: null,
      candidateHash: null,
      browserEpoch: null,
    };
    const iconPlanReview = await iconBuildHarness.service.preparePackChat(iconBuildHarness.window, {
      binding: iconBinding,
      message: "Plan icon build",
      modelId: "model-live",
      mode: "plan",
    });
    await iconBuildHarness.service.sendPackChat(iconBuildHarness.window, {
      binding: iconBinding,
      reviewId: iconPlanReview.reviewId,
    });
    assert.ok(guardedTools.length > 0);
    assert.match(planGuardedBuildError, /Plan mode is active/u);
    assert.match(planBrowserClickError, /Plan mode is active/u);
    assert.match(planBrowserNavigateError, /Plan mode is active/u);
    assert.match(planDownloadError, /Plan mode is active/u);
    assert.equal(planSnapshotResult, "snapshot-ok");
  } finally {
    await dir.cleanup();
  }
});

test("Interactive mode keeps review flow and does not auto-accept a validated Pack", async () => {
  const dir = await makeTestDirectory();
  try {
    let turns = 0;
    const harness = createModeHarness(dir.path, {
      generatePackChatResponse: async () => {
        turns += 1;
        return {
          message: "Built and validated the Pack.",
          changeSet: null,
          a2uiMessages: [],
        };
      },
    });

    const snapshot = harness.service.create(harness.window, makeBrief());
    const binding = makeBinding(snapshot);
    const review = await harness.service.preparePackChat(harness.window, {
      binding,
      message: "Build the Pack",
      modelId: "model-live",
      mode: "interactive",
    });
    const state = await harness.service.sendPackChat(harness.window, {
      binding,
      reviewId: review.reviewId,
    });
    assert.equal(turns, 1);
    assert.equal(state.messages.at(-1)?.status, "complete");
    assert.deepEqual(await harness.library.listRecords(), []);
  } finally {
    await dir.cleanup();
  }
});

test("Autopilot automatically accepts a validated Icon Pack and rejects unvalidated candidates", async () => {
  const dir = await makeTestDirectory();
  try {
    let shouldValidate = false;
    const harness = createModeHarness(dir.path, {
      generateIconPackChatResponse: async () => {
        if (shouldValidate) {
          const buildTool = harness.service.iconWorkspaceTools(harness.window)
            .find((t) => t.name === "pack_build")!;
          await buildTool.handler!({}, {} as never);
        }
        return {
          message: shouldValidate ? "Built and validated icon Pack." : "Icon Pack validation failed.",
          changeSet: null,
          a2uiMessages: [],
        };
      },
    });

    const created = await harness.iconService.create(harness.window, {
      schemaVersion: 2,
      productName: "Autopilot Icons",
      version: "1.0.0",
      intendedContents: "Test icons",
      references: [],
    });
    const iconWorkspace = await harness.iconService.addFiles(harness.window, {
      binding: {
        workspaceId: created.workspaceId,
        expectedWorkspaceRevision: created.revision,
        requestId: null,
        candidateId: null,
        expectedCandidateRevision: null,
        candidateHash: null,
        browserEpoch: null,
      },
      sourceLabel: "Local test icons",
    });
    const currentIconBinding = () => {
      const snap = harness.iconService.currentSnapshot(harness.window)!;
      return {
        workspaceId: snap.workspaceId,
        expectedWorkspaceRevision: snap.revision,
        requestId: null,
        candidateId: snap.candidate?.candidateId ?? null,
        expectedCandidateRevision: snap.candidate?.revision ?? null,
        candidateHash: snap.candidate?.contentHash ?? null,
        browserEpoch: null,
      };
    };

    // 1. Without a validated candidate, Autopilot must NOT accept or save anything.
    const unvalidatedBinding = currentIconBinding();
    const unvalidatedReview = await harness.service.preparePackChat(harness.window, {
      binding: unvalidatedBinding,
      message: "Build icon pack",
      modelId: "model-live",
      mode: "autopilot",
    });
    await harness.service.sendPackChat(harness.window, {
      binding: unvalidatedBinding,
      reviewId: unvalidatedReview.reviewId,
    });
    assert.deepEqual(await harness.library.listRecords(), []);

    // 2. With a validated candidate, Autopilot automatically accepts and saves into PackLibraryStore.
    shouldValidate = true;
    const validatedBinding = currentIconBinding();
    const validatedReview = await harness.service.preparePackChat(harness.window, {
      binding: validatedBinding,
      message: "Build and accept icon pack",
      modelId: "model-live",
      mode: "autopilot",
    });
    const state = await harness.service.sendPackChat(harness.window, {
      binding: validatedBinding,
      reviewId: validatedReview.reviewId,
    });
    const accepted = await harness.library.listRecords();
    assert.equal(accepted.length, 1, state.messages.at(-1)?.text);
    assert.equal(accepted[0]?.version, "1.0.0");
    assert.match(state.messages.at(-1)?.text ?? "", /Autopilot accepted and saved icon Pack version 1\.0\.0/u);
  } finally {
    await dir.cleanup();
  }
});

test("Mode selection and tool-permission Allow all setting are independent", async () => {
  const dir = await makeTestDirectory();
  try {
    const settings = new AppSettingsStore(dir.path);
    const harness = createModeHarness(dir.path, {
      generatePackChatResponse: async () => ({
        message: "Done.",
        changeSet: null,
        a2uiMessages: [],
      }),
    });

    const snapshot = harness.service.create(harness.window, makeBrief());
    const binding = makeBinding(snapshot);

    assert.equal(settings.isPackBrowserAllSitesEnabledSync(), false);
    const autopilotReview = await harness.service.preparePackChat(harness.window, {
      binding,
      message: "Run in autopilot",
      modelId: "model-live",
      mode: "autopilot",
    });
    await harness.service.sendPackChat(harness.window, {
      binding,
      reviewId: autopilotReview.reviewId,
    });
    // Running Autopilot does NOT enable Allow all.
    assert.equal(settings.isPackBrowserAllSitesEnabledSync(), false);

    // Enabling Allow all does NOT change the requested mode in preparePackChat.
    await settings.setPackBrowserAllSites(true);
    const planReview = await harness.service.preparePackChat(harness.window, {
      binding,
      message: "Run in plan",
      modelId: "model-live",
      mode: "plan",
    });
    const state = await harness.service.sendPackChat(harness.window, {
      binding,
      reviewId: planReview.reviewId,
    });
    assert.equal(settings.isPackBrowserAllSitesEnabledSync(), true);
    assert.equal(state.messages.at(-1)?.text, "Done.");
  } finally {
    await dir.cleanup();
  }
});
