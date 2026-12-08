import assert from "node:assert/strict";
import test from "node:test";
import { packCreatorIpcChannels } from "../src/shared/pack-creator-ipc.js";
import {
  registerPackCreatorIpc,
  type PackCreatorIpcOptions,
} from "../src/main/pack-creator-ipc.js";
import { packIconCollectionIpcChannels } from "../src/shared/pack-icon-collection-ipc.js";
import type { PackIconCollectionWorkspaceService } from "../src/main/pack-icon-collection-workspace.js";
import type { PackCreatorWorkspaceService } from "../src/main/pack-creator-workspace.js";
import type { ReferenceBrowserWindow } from "../src/main/reference-browser.js";

type TestHandler = (event: unknown, ...args: unknown[]) => Promise<unknown>;

function harness(onChanged?: () => void) {
  const handlers = new Map<string, TestHandler>();
  const removed: string[] = [];
  const calls: Array<{ name: string; args: unknown[] }> = [];
  const sent: Array<{ channel: string; value: unknown }> = [];
  const window = {
    isDestroyed: () => false,
    webContents: {
      isDestroyed: () => false,
      send: (channel: string, value: unknown) => sent.push({ channel, value }),
    },
  } as unknown as ReferenceBrowserWindow;
  const workspaces = {
    createSaved: (...args: unknown[]) => { calls.push({ name: "create", args }); return "created"; },
    load: (...args: unknown[]) => { calls.push({ name: "load", args }); return "loaded"; },
    currentSnapshot: (...args: unknown[]) => { calls.push({ name: "current", args }); return "current"; },
    command: (...args: unknown[]) => { calls.push({ name: "command", args }); return "commanded"; },
    close: (...args: unknown[]) => { calls.push({ name: "close", args }); return "closed"; },
    listWorkspaces: (...args: unknown[]) => { calls.push({ name: "listWorkspaces", args }); return "listed"; },
    listAcceptedPacks: (...args: unknown[]) => { calls.push({ name: "listAcceptedPacks", args }); return "accepted-packs"; },
    listAcceptedPackReferences: (...args: unknown[]) => { calls.push({ name: "listAcceptedPackReferences", args }); return "accepted-pack-references"; },
    loadAcceptedPack: (...args: unknown[]) => { calls.push({ name: "loadAcceptedPack", args }); return "loaded-accepted-pack"; },
    saveBrief: (...args: unknown[]) => { calls.push({ name: "saveBrief", args }); return "brief-saved"; },
    saveCandidate: (...args: unknown[]) => { calls.push({ name: "saveCandidate", args }); return "candidate-saved"; },
    listEvidence: (...args: unknown[]) => { calls.push({ name: "listEvidence", args }); return "evidence"; },
    selectEvidence: (...args: unknown[]) => { calls.push({ name: "selectEvidence", args }); return "selected"; },
    captureBrowserEvidence: (...args: unknown[]) => { calls.push({ name: "captureBrowserEvidence", args }); return "captured"; },
    discardBrowserCapture: (...args: unknown[]) => { calls.push({ name: "discardBrowserCapture", args }); return true; },
    reviewBrowserEvidence: (...args: unknown[]) => { calls.push({ name: "reviewBrowserEvidence", args }); return "evidence-reviewed"; },
    getSendDisclosure: (...args: unknown[]) => { calls.push({ name: "sendDisclosure", args }); return "disclosure"; },
    getLibraryAcceptanceData: (...args: unknown[]) => { calls.push({ name: "acceptanceData", args }); return "acceptance-data"; },
    acceptLibrary: (...args: unknown[]) => { calls.push({ name: "acceptLibrary", args }); return "accepted"; },
    cancelBuild: (...args: unknown[]) => { calls.push({ name: "cancelBuild", args }); return "build-cancelled"; },
    loadPackChat: (...args: unknown[]) => { calls.push({ name: "loadPackChat", args }); return "chat"; },
    cancelIconPackChatForClose: async () => {},
    savePackChatDraft: (...args: unknown[]) => { calls.push({ name: "savePackChatDraft", args }); return "chat-draft"; },
    preparePackChat: (...args: unknown[]) => { calls.push({ name: "preparePackChat", args }); return "chat-review"; },
    sendPackChat: (...args: unknown[]) => { calls.push({ name: "sendPackChat", args }); return "chat-response"; },
    stopPackChat: (...args: unknown[]) => { calls.push({ name: "stopPackChat", args }); return "chat-stopped"; },
    updatePackChatFromCanvas: (...args: unknown[]) => { calls.push({ name: "updatePackChatFromCanvas", args }); return "canvas-updated"; },
    acceptPackChatChangeSet: (...args: unknown[]) => { calls.push({ name: "acceptPackChatChangeSet", args }); return "change-accepted"; },
    rejectPackChatChangeSet: (...args: unknown[]) => { calls.push({ name: "rejectPackChatChangeSet", args }); return "change-rejected"; },
    resolvePackChoice: (...args: unknown[]) => { calls.push({ name: "resolvePackChoice", args }); return "choice-resolved"; },
    startPackIntake: (...args: unknown[]) => { calls.push({ name: "startPackIntake", args }); return "intake-started"; },
    releaseIconCollectionOwner: (...args: unknown[]) => { calls.push({ name: "releaseIconCollectionOwner", args }); },
  } as unknown as PackCreatorWorkspaceService;
  const iconCollections = {
    create: (...args: unknown[]) => { calls.push({ name: "iconCreate", args }); return "icon-created"; },
    load: (...args: unknown[]) => { calls.push({ name: "iconLoad", args }); return "icon-loaded"; },
    currentSnapshot: (...args: unknown[]) => { calls.push({ name: "iconCurrent", args }); return "icon-current"; },
    list: (...args: unknown[]) => { calls.push({ name: "iconList", args }); return "icon-list"; },
    close: (...args: unknown[]) => { calls.push({ name: "iconClose", args }); return "icon-closed"; },
    addFiles: (...args: unknown[]) => { calls.push({ name: "iconAddFiles", args }); return "icon-files-added"; },
    selectAssets: (...args: unknown[]) => { calls.push({ name: "iconSelectAssets", args }); return "icon-assets-selected"; },
    startCreationTask: (...args: unknown[]) => { calls.push({ name: "iconStartTask", args }); return "icon-task-started"; },
    stopCreationTask: (...args: unknown[]) => { calls.push({ name: "iconStopTask", args }); return "icon-task-stopped"; },
    preview: (...args: unknown[]) => { calls.push({ name: "iconPreview", args }); return "icon-preview"; },
    readPreview: (...args: unknown[]) => { calls.push({ name: "iconReadPreview", args }); return "icon-preview-read"; },
    page: (...args: unknown[]) => { calls.push({ name: "iconPage", args }); return "icon-page"; },
    removeAssets: (...args: unknown[]) => { calls.push({ name: "iconRemoveAssets", args }); return "icon-removed"; },
    restoreAssets: (...args: unknown[]) => { calls.push({ name: "iconRestoreAssets", args }); return "icon-restored"; },
    safetyPage: (...args: unknown[]) => { calls.push({ name: "iconSafetyPage", args }); return "icon-safety-page"; },
    acceptLibrary: (...args: unknown[]) => {
      calls.push({ name: "iconAcceptLibrary", args });
      const progress = args[2] as ((value: unknown) => void) | undefined;
      progress?.({ stage: "checking", completed: 0, total: 1, message: "Checking icons..." });
      return "icon-accepted";
    },
    loadAcceptedPack: (...args: unknown[]) => { calls.push({ name: "iconLoadAccepted", args }); return "icon-accepted-loaded"; },
    loadAcceptedSummary: (...args: unknown[]) => { calls.push({ name: "iconLoadAccepted", args }); return "icon-accepted-loaded"; },
  } as unknown as PackIconCollectionWorkspaceService;
  const options: PackCreatorIpcOptions = {
    ipcMain: {
      handle: (channel, handler) => handlers.set(channel, handler as TestHandler),
      removeHandler: (channel) => { removed.push(channel); },
    },
    workspaces,
    iconCollections,
    requireTrustedWindow: (event) => {
      if ((event as unknown) !== "trusted") throw new Error("Untrusted window.");
      return window as never;
    },
    ...(onChanged ? { onChanged } : {}),
  };
  const unregister = registerPackCreatorIpc(options);
  return { handlers, removed, calls, window, sent, unregister };
}

test("registers trusted Pack IPC calls with exact channel arguments", async () => {
  const { handlers, calls, window, sent, unregister, removed } = harness();
  assert.deepEqual([...handlers.keys()].sort(), [
    ...Object.values(packCreatorIpcChannels).filter((channel) =>
      channel !== packCreatorIpcChannels.changed &&
      channel !== packCreatorIpcChannels.intakeChanged &&
      channel !== packCreatorIpcChannels.chatActiveRequestChanged &&
      channel !== packCreatorIpcChannels.chatToolStatusChanged),
    ...Object.values(packIconCollectionIpcChannels).filter((channel) =>
      channel !== packIconCollectionIpcChannels.changed &&
      channel !== packIconCollectionIpcChannels.acceptProgress),
  ].sort());
  assert.equal(await handlers.get(packCreatorIpcChannels.create)!(
    "trusted",
    { schemaVersion: 1 },
  ), "created");
  assert.equal(await handlers.get(packCreatorIpcChannels.load)!(
    "trusted",
    "workspace-1",
  ), "loaded");
  assert.equal(await handlers.get(packCreatorIpcChannels.current)!("trusted"), "current");
  assert.equal(await handlers.get(packCreatorIpcChannels.command)!(
    "trusted",
    { kind: "save-draft" },
  ), "commanded");
  const owner = { workspaceId: "workspace-1", revision: 1, ownerGeneration: 2 };
  assert.equal(await handlers.get(packCreatorIpcChannels.close)!("trusted", owner), "closed");
  assert.equal(await handlers.get(packCreatorIpcChannels.listWorkspaces)!(
    "trusted",
  ), "listed");
  assert.equal(await handlers.get(packCreatorIpcChannels.listAcceptedPacks)!(
    "trusted",
  ), "accepted-packs");
  assert.equal(await handlers.get(packCreatorIpcChannels.loadAcceptedPack)!(
    "trusted",
    "sample-pack",
    "1.0.0",
  ), "loaded-accepted-pack");
  assert.equal(await handlers.get(packCreatorIpcChannels.listAcceptedPackReferences)!(
    "trusted",
    "Azure",
  ), "accepted-pack-references");
  assert.equal(await handlers.get(packCreatorIpcChannels.saveBrief)!(
    "trusted",
    { workspaceId: "workspace-1" },
  ), "brief-saved");
  assert.equal(await handlers.get(packCreatorIpcChannels.saveCandidate)!(
    "trusted",
    { workspaceId: "workspace-1" },
  ), "candidate-saved");
  assert.equal(await handlers.get(packCreatorIpcChannels.listEvidence)!(
    "trusted",
  ), "evidence");
  assert.equal(await handlers.get(packCreatorIpcChannels.selectEvidence)!(
    "trusted",
    { workspaceId: "workspace-1" },
    ["evidence-1"],
  ), "selected");
  assert.equal(await handlers.get(packCreatorIpcChannels.captureBrowserEvidence)!(
    "trusted",
    { schemaVersion: 1, binding: { workspaceId: "workspace-1" }, browserId: "browser-1" },
  ), "captured");
  assert.equal(await handlers.get(packCreatorIpcChannels.discardBrowserCapture)!(
    "trusted",
    { binding: { workspaceId: "workspace-1" }, captureId: "capture-1" },
  ), true);
  assert.equal(await handlers.get(packCreatorIpcChannels.reviewBrowserEvidence)!(
    "trusted",
    { schemaVersion: 1, captureId: "capture-1" },
  ), "evidence-reviewed");
  assert.equal(await handlers.get(packCreatorIpcChannels.sendDisclosure)!(
    "trusted",
    "model-1",
  ), "disclosure");
  assert.equal(await handlers.get(packCreatorIpcChannels.acceptanceData)!(
    "trusted",
    { workspaceId: "workspace-1" },
  ), "acceptance-data");
  assert.equal(await handlers.get(packCreatorIpcChannels.acceptLibrary)!(
    "trusted",
    { workspaceId: "workspace-1" },
    "a".repeat(64),
  ), "accepted");
  assert.equal(await handlers.get(packCreatorIpcChannels.cancelBuild)!(
    "trusted",
    { workspaceId: "workspace-1" },
  ), "build-cancelled");
  assert.equal(await handlers.get(packCreatorIpcChannels.chatLoad)!(
    "trusted",
    { workspaceId: "workspace-1" },
  ), "chat");
  assert.equal(await handlers.get(packCreatorIpcChannels.chatSaveDraft)!(
    "trusted",
    { workspaceId: "workspace-1" },
    "draft",
    [],
  ), "chat-draft");
  assert.equal(await handlers.get(packCreatorIpcChannels.chatPrepare)!(
    "trusted",
    { binding: { workspaceId: "workspace-1" }, message: "question", modelId: "model-1" },
  ), "chat-review");
  assert.equal(await handlers.get(packCreatorIpcChannels.chatSend)!(
    "trusted",
    { binding: { workspaceId: "workspace-1" }, reviewId: "review-1" },
  ), "chat-response");
  assert.equal(await handlers.get(packCreatorIpcChannels.chatStop)!(
    "trusted",
    { binding: { workspaceId: "workspace-1" }, requestId: "request-1" },
  ), "chat-stopped");
  assert.equal(await handlers.get(packCreatorIpcChannels.chatCanvasEdit)!(
    "trusted",
    { binding: { workspaceId: "workspace-1" }, summary: "Canvas update", change: { kind: "capture-setup" } },
  ), "canvas-updated");
  assert.equal(await handlers.get(packCreatorIpcChannels.chatAcceptChangeSet)!(
    "trusted",
    { binding: { workspaceId: "workspace-1" }, changeSetId: "change-1" },
  ), "change-accepted");
  assert.equal(await handlers.get(packCreatorIpcChannels.chatRejectChangeSet)!(
    "trusted",
    { binding: { workspaceId: "workspace-1" }, changeSetId: "change-1" },
  ), "change-rejected");
  assert.equal(await handlers.get(packCreatorIpcChannels.resolveChoice)!(
    "trusted",
    { choiceId: "choice-1", optionId: "approve-change", owner: { kind: "pack-workspace" } },
  ), "choice-resolved");
  assert.equal(await handlers.get(packCreatorIpcChannels.intakeStart)!(
    "trusted",
    "intake-8b2a7e3e-85f0-45e4-bbf9-0f0d4f3c6c5a",
    "icons",
  ), "intake-started");
  assert.equal(await handlers.get(packIconCollectionIpcChannels.create)!(
    "trusted",
    { schemaVersion: 2 },
  ), "icon-created");
  assert.equal(await handlers.get(packIconCollectionIpcChannels.load)!(
    "trusted",
    "icon-workspace-1",
  ), "icon-loaded");
  assert.equal(await handlers.get(packIconCollectionIpcChannels.current)!(
    "trusted",
  ), "icon-current");
  assert.equal(await handlers.get(packIconCollectionIpcChannels.listDrafts)!(
    "trusted",
  ), "icon-list");
  assert.equal(await handlers.get(packIconCollectionIpcChannels.close)!(
    "trusted",
    { workspaceId: "icon-workspace-1" },
  ), "icon-closed");
  assert.equal(await handlers.get(packIconCollectionIpcChannels.addFiles)!(
    "trusted",
    { binding: { workspaceId: "icon-workspace-1" }, sourceLabel: "Source" },
  ), "icon-files-added");
  assert.equal(await handlers.get(packIconCollectionIpcChannels.selectAssets)!(
    "trusted",
    { binding: { workspaceId: "icon-workspace-1" }, assetIds: ["asset-1"] },
  ), "icon-assets-selected");
  assert.equal(await handlers.get(packIconCollectionIpcChannels.startTask)!(
    "trusted",
    { binding: { workspaceId: "icon-workspace-1" } },
  ), "icon-task-started");
  assert.equal(await handlers.get(packIconCollectionIpcChannels.stopTask)!(
    "trusted",
    { workspaceId: "icon-workspace-1" },
    "task-1",
  ), "icon-task-stopped");
  assert.equal(await handlers.get(packIconCollectionIpcChannels.preview)!(
    "trusted",
    { binding: { workspaceId: "icon-workspace-1" }, assetId: "asset-1", variant: "original" },
  ), "icon-preview");
  assert.equal(await handlers.get(packIconCollectionIpcChannels.readPreview)!(
    "trusted",
    { binding: { workspaceId: "icon-workspace-1" }, handleId: "handle-1" },
  ), "icon-preview-read");
  assert.equal(await handlers.get(packIconCollectionIpcChannels.page)!(
    "trusted",
    { binding: { workspaceId: "icon-workspace-1" }, list: "active", page: 1 },
  ), "icon-page");
  assert.equal(await handlers.get(packIconCollectionIpcChannels.removeAssets)!(
    "trusted",
    { binding: { workspaceId: "icon-workspace-1" }, assetIds: ["asset-1"] },
  ), "icon-removed");
  assert.equal(await handlers.get(packIconCollectionIpcChannels.restoreAssets)!(
    "trusted",
    { binding: { workspaceId: "icon-workspace-1" }, assetIds: ["asset-1"] },
  ), "icon-restored");
  assert.equal(await handlers.get(packIconCollectionIpcChannels.safetyPage)!(
    "trusted",
    { packId: "icon-pack", version: "1.0.0", contentHash: "a".repeat(64), page: 1 },
  ), "icon-safety-page");
  assert.equal(await handlers.get(packIconCollectionIpcChannels.acceptLibrary)!(
    "trusted",
    { binding: { workspaceId: "icon-workspace-1" }, packageContentHash: "a".repeat(64) },
  ), "icon-accepted");
  assert.deepEqual(sent, [{
    channel: packIconCollectionIpcChannels.acceptProgress,
    value: { stage: "checking", completed: 0, total: 1, message: "Checking icons..." },
  }]);
  assert.equal(await handlers.get(packIconCollectionIpcChannels.loadAccepted)!(
    "trusted",
    "icon-pack",
    "1.0.0",
  ), "icon-accepted-loaded");
  assert.deepEqual(calls.map(({ name }) => name), [
    "create", "load", "current", "command", "close", "listWorkspaces", "listAcceptedPacks",
    "loadAcceptedPack", "listAcceptedPackReferences", "saveBrief", "saveCandidate",
    "listEvidence", "selectEvidence", "captureBrowserEvidence", "discardBrowserCapture",
    "reviewBrowserEvidence",
    "sendDisclosure", "acceptanceData", "acceptLibrary", "cancelBuild",
    "loadPackChat", "savePackChatDraft", "preparePackChat", "sendPackChat", "stopPackChat",
    "updatePackChatFromCanvas",
    "acceptPackChatChangeSet", "rejectPackChatChangeSet", "resolvePackChoice", "startPackIntake",
    "iconCreate", "iconLoad", "iconCurrent", "iconList", "iconClose",
    "releaseIconCollectionOwner", "iconAddFiles",
    "iconSelectAssets", "iconStartTask", "iconStopTask", "iconPreview",
    "iconReadPreview", "iconPage", "iconRemoveAssets", "iconRestoreAssets",
    "iconSafetyPage", "iconAcceptLibrary", "iconLoadAccepted",
  ]);
  assert.deepEqual(calls[4]?.args, [window, owner]);
  assert.deepEqual(calls.find(({ name }) => name === "startPackIntake")?.args, [
    window,
    "intake-8b2a7e3e-85f0-45e4-bbf9-0f0d4f3c6c5a",
    "icons",
  ]);

  assert.equal(handlers.has("pack-icon-collection:add-browser-assets"), false);
  assert.equal("addBrowserAssets" in packIconCollectionIpcChannels, false);

  unregister();
  assert.deepEqual(removed.sort(), [
    ...Object.values(packCreatorIpcChannels).filter((channel) =>
      channel !== packCreatorIpcChannels.changed &&
      channel !== packCreatorIpcChannels.intakeChanged &&
      channel !== packCreatorIpcChannels.chatToolStatusChanged),
    ...Object.values(packIconCollectionIpcChannels).filter((channel) =>
      channel !== packIconCollectionIpcChannels.changed &&
      channel !== packIconCollectionIpcChannels.acceptProgress),
  ].sort());
});

test("notifies changes only after mutating Pack IPC calls", async () => {
  let changes = 0;
  const { handlers } = harness(() => { changes += 1; });

  await handlers.get(packCreatorIpcChannels.listWorkspaces)!("trusted");
  assert.equal(changes, 0);
  await handlers.get(packIconCollectionIpcChannels.listDrafts)!("trusted");
  assert.equal(changes, 0);
  await handlers.get(packCreatorIpcChannels.listAcceptedPacks)!("trusted");
  assert.equal(changes, 0);

  await handlers.get(packCreatorIpcChannels.load)!("trusted", "workspace-1");
  assert.equal(changes, 1);
});

test("rejects untrusted callers, extra arguments, and invalid workspace IDs", async () => {
  const { handlers } = harness();
  await assert.rejects(handlers.get(packCreatorIpcChannels.current)!("untrusted"), /untrusted/i);
  await assert.rejects(handlers.get(packCreatorIpcChannels.close)!("untrusted"), /untrusted/i);
  await assert.rejects(handlers.get(packIconCollectionIpcChannels.current)!("untrusted"), /untrusted/i);
  await assert.rejects(handlers.get(packCreatorIpcChannels.current)!(
    "trusted",
    "unexpected",
  ), /invalid arguments/i);
  await assert.rejects(handlers.get(packCreatorIpcChannels.close)!(
    "trusted",
    "unexpected",
  ), /owner is invalid/i);
  await assert.rejects(handlers.get(packCreatorIpcChannels.close)!("trusted"), /invalid arguments/i);
  await assert.rejects(handlers.get(packCreatorIpcChannels.listWorkspaces)!(
    "trusted",
    "unexpected",
  ), /invalid arguments/i);
  await assert.rejects(handlers.get(packCreatorIpcChannels.listAcceptedPacks)!(
    "trusted",
    "unexpected",
  ), /invalid arguments/i);
  await assert.rejects(handlers.get(packCreatorIpcChannels.saveCandidate)!(
    "trusted",
    { workspaceId: "workspace-1" },
    "unexpected",
  ), /invalid arguments/i);
  await assert.rejects(handlers.get(packCreatorIpcChannels.loadAcceptedPack)!(
    "trusted",
    "../other",
    "1.0.0",
  ));
  await assert.rejects(handlers.get(packCreatorIpcChannels.selectEvidence)!(
    "trusted",
    { workspaceId: "workspace-1" },
  ), /invalid arguments/i);
  await assert.rejects(handlers.get(packCreatorIpcChannels.captureBrowserEvidence)!(
    "untrusted",
    { schemaVersion: 1 },
  ), /untrusted/i);
  await assert.rejects(handlers.get(packCreatorIpcChannels.reviewBrowserEvidence)!(
    "untrusted",
    { schemaVersion: 1 },
  ), /untrusted/i);
  await assert.rejects(handlers.get(packCreatorIpcChannels.discardBrowserCapture)!(
    "untrusted",
    { captureId: "capture-1" },
  ), /untrusted/i);
  await assert.rejects(handlers.get(packCreatorIpcChannels.captureBrowserEvidence)!(
    "trusted",
    { schemaVersion: 1 },
    "unexpected",
  ), /invalid arguments/i);
  await assert.rejects(handlers.get(packCreatorIpcChannels.reviewBrowserEvidence)!(
    "trusted",
    { schemaVersion: 1 },
    "unexpected",
  ), /invalid arguments/i);
  await assert.rejects(handlers.get(packCreatorIpcChannels.discardBrowserCapture)!(
    "trusted",
    { captureId: "capture-1" },
    "unexpected",
  ), /invalid arguments/i);
  await assert.rejects(handlers.get(packCreatorIpcChannels.acceptLibrary)!(
    "trusted",
    { workspaceId: "workspace-1" },
  ), /invalid arguments/i);
  await assert.rejects(handlers.get(packCreatorIpcChannels.sendDisclosure)!(
    "trusted",
    "../model",
  ));
  await assert.rejects(handlers.get(packCreatorIpcChannels.load)!(
    "trusted",
    "../other",
  ));
});
