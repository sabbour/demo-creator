import assert from "node:assert/strict";
import test from "node:test";
import { packCreatorIpcChannels } from "../src/shared/pack-creator-ipc.js";
import {
  registerPackCreatorIpc,
  type PackCreatorIpcOptions,
} from "../src/main/pack-creator-ipc.js";
import type { PackCreatorWorkspaceService } from "../src/main/pack-creator-workspace.js";
import type { ReferenceBrowserWindow } from "../src/main/reference-browser.js";

type TestHandler = (event: unknown, ...args: unknown[]) => Promise<unknown>;

function harness() {
  const handlers = new Map<string, TestHandler>();
  const removed: string[] = [];
  const calls: Array<{ name: string; args: unknown[] }> = [];
  const window = { isDestroyed: () => false } as unknown as ReferenceBrowserWindow;
  const workspaces = {
    createSaved: (...args: unknown[]) => { calls.push({ name: "create", args }); return "created"; },
    load: (...args: unknown[]) => { calls.push({ name: "load", args }); return "loaded"; },
    currentSnapshot: (...args: unknown[]) => { calls.push({ name: "current", args }); return "current"; },
    command: (...args: unknown[]) => { calls.push({ name: "command", args }); return "commanded"; },
    close: (...args: unknown[]) => { calls.push({ name: "close", args }); return "closed"; },
    listWorkspaces: (...args: unknown[]) => { calls.push({ name: "listWorkspaces", args }); return "listed"; },
    listAcceptedPacks: (...args: unknown[]) => { calls.push({ name: "listAcceptedPacks", args }); return "accepted-packs"; },
    loadAcceptedPack: (...args: unknown[]) => { calls.push({ name: "loadAcceptedPack", args }); return "loaded-accepted-pack"; },
    saveBrief: (...args: unknown[]) => { calls.push({ name: "saveBrief", args }); return "brief-saved"; },
    listEvidence: (...args: unknown[]) => { calls.push({ name: "listEvidence", args }); return "evidence"; },
    selectEvidence: (...args: unknown[]) => { calls.push({ name: "selectEvidence", args }); return "selected"; },
    captureBrowserEvidence: (...args: unknown[]) => { calls.push({ name: "captureBrowserEvidence", args }); return "captured"; },
    reviewBrowserEvidenceRights: (...args: unknown[]) => { calls.push({ name: "reviewBrowserEvidenceRights", args }); return "rights-reviewed"; },
    getSendDisclosure: (...args: unknown[]) => { calls.push({ name: "sendDisclosure", args }); return "disclosure"; },
    getLibraryAcceptanceData: (...args: unknown[]) => { calls.push({ name: "acceptanceData", args }); return "acceptance-data"; },
    acceptLibrary: (...args: unknown[]) => { calls.push({ name: "acceptLibrary", args }); return "accepted"; },
    cancelBuild: (...args: unknown[]) => { calls.push({ name: "cancelBuild", args }); return "build-cancelled"; },
  } as unknown as PackCreatorWorkspaceService;
  const options: PackCreatorIpcOptions = {
    ipcMain: {
      handle: (channel, handler) => handlers.set(channel, handler as TestHandler),
      removeHandler: (channel) => { removed.push(channel); },
    },
    workspaces,
    requireTrustedWindow: (event) => {
      if ((event as unknown) !== "trusted") throw new Error("Untrusted window.");
      return window as never;
    },
  };
  const unregister = registerPackCreatorIpc(options);
  return { handlers, removed, calls, window, unregister };
}

test("registers trusted Pack IPC calls with exact channel arguments", async () => {
  const { handlers, calls, window, unregister, removed } = harness();
  assert.equal(handlers.size, 17);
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
  assert.equal(await handlers.get(packCreatorIpcChannels.saveBrief)!(
    "trusted",
    { workspaceId: "workspace-1" },
  ), "brief-saved");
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
  assert.equal(await handlers.get(packCreatorIpcChannels.reviewBrowserEvidenceRights)!(
    "trusted",
    { schemaVersion: 1, captureId: "capture-1" },
  ), "rights-reviewed");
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
  assert.deepEqual(calls.map(({ name }) => name), [
    "create", "load", "current", "command", "close", "listWorkspaces", "listAcceptedPacks",
    "loadAcceptedPack", "saveBrief",
    "listEvidence", "selectEvidence", "captureBrowserEvidence", "reviewBrowserEvidenceRights",
    "sendDisclosure", "acceptanceData", "acceptLibrary", "cancelBuild",
  ]);
  assert.deepEqual(calls[4]?.args, [window, owner]);

  unregister();
  assert.deepEqual(removed.sort(), [
    packCreatorIpcChannels.command,
    packCreatorIpcChannels.close,
    packCreatorIpcChannels.create,
    packCreatorIpcChannels.current,
    packCreatorIpcChannels.load,
    packCreatorIpcChannels.listWorkspaces,
    packCreatorIpcChannels.listAcceptedPacks,
    packCreatorIpcChannels.loadAcceptedPack,
    packCreatorIpcChannels.saveBrief,
    packCreatorIpcChannels.listEvidence,
    packCreatorIpcChannels.selectEvidence,
    packCreatorIpcChannels.captureBrowserEvidence,
    packCreatorIpcChannels.reviewBrowserEvidenceRights,
    packCreatorIpcChannels.sendDisclosure,
    packCreatorIpcChannels.acceptanceData,
    packCreatorIpcChannels.acceptLibrary,
    packCreatorIpcChannels.cancelBuild,
  ].sort());
});

test("rejects untrusted callers, extra arguments, and invalid workspace IDs", async () => {
  const { handlers } = harness();
  await assert.rejects(handlers.get(packCreatorIpcChannels.current)!("untrusted"), /untrusted/i);
  await assert.rejects(handlers.get(packCreatorIpcChannels.close)!("untrusted"), /untrusted/i);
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
  await assert.rejects(handlers.get(packCreatorIpcChannels.reviewBrowserEvidenceRights)!(
    "untrusted",
    { schemaVersion: 1 },
  ), /untrusted/i);
  await assert.rejects(handlers.get(packCreatorIpcChannels.captureBrowserEvidence)!(
    "trusted",
    { schemaVersion: 1 },
    "unexpected",
  ), /invalid arguments/i);
  await assert.rejects(handlers.get(packCreatorIpcChannels.reviewBrowserEvidenceRights)!(
    "trusted",
    { schemaVersion: 1 },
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
