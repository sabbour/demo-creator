import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import * as fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import type { BrowserWindow, IpcMain, IpcMainInvokeEvent } from "electron";
import { PackExchangeGitHubService } from "../src/main/pack-exchange-github.js";
import { registerPackExchangeIpc } from "../src/main/pack-exchange-ipc.js";
import { PackExchangeService } from "../src/main/pack-exchange-service.js";
import { PackLibraryStore } from "../src/main/pack-library-store.js";
import {
  packExchangeIpcChannels,
  type PackExchangeProgressEvent,
} from "../src/shared/pack-exchange.js";
import {
  computePackContentHashV2IconCollection,
  stringifyPackManifestYamlForFormat,
} from "../src/shared/pack-validation.js";
import { createPackIconCollectionManifestV2, sha256 } from "./pack-creator-fixtures.js";
import { makeTestDirectory } from "./helpers.js";

test("PackExchangeIPC enforces trusted window, exports/imports ZIP, emits progress, and supports cancel", async (t) => {
  const { path: root } = await makeTestDirectory(undefined, '.pack-exchange-ipc-');
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const sourceLibrary = new PackLibraryStore(path.join(root, "source"));
  const targetLibrary = new PackLibraryStore(path.join(root, "target"));
  const iconManifest = createPackIconCollectionManifestV2("ipc-icons", "1.0.0");
  const iconPackage = {
    manifest: iconManifest,
    manifestYaml: stringifyPackManifestYamlForFormat(iconManifest, sha256),
    files: [
      { path: "icons/original.png", bytes: new Uint8Array(Buffer.from("offline icon bytes")) },
      { path: "validation/icons.txt", bytes: new Uint8Array(Buffer.from("offline icon validation evidence")) },
    ],
  };
  const iconHash = computePackContentHashV2IconCollection(
    new TextEncoder().encode(iconPackage.manifestYaml), iconManifest.files, sha256);
  await sourceLibrary.acceptIconCollection(iconPackage, iconHash, "local-author", "2026-11-27T00:00:00.000Z");

  const exportedZipPath = path.join(root, "ipc-icons-1.0.0.zip");
  const progressEvents: PackExchangeProgressEvent[] = [];
  let importedNotifications = 0;

  const github = new PackExchangeGitHubService({
    userDataDirectory: root,
    library: sourceLibrary,
    runCommand: async (exe, args) => {
      if (exe === "git") return { stdout: Buffer.from("git version 2.45.0\n"), stderr: Buffer.alloc(0), exitCode: 0 };
      if (args[0] === "--version") return { stdout: Buffer.from("gh version 2.50.0\n"), stderr: Buffer.alloc(0), exitCode: 0 };
      if (args[0] === "auth" && args[1] === "status") {
        return {
          stdout: Buffer.from(JSON.stringify({ hosts: { "github.com": [{ login: "alice", active: true, state: "success" }] } })),
          stderr: Buffer.alloc(0),
          exitCode: 0,
        };
      }
      return { stdout: Buffer.alloc(0), stderr: Buffer.alloc(0), exitCode: 1 };
    },
  });

  const window = new EventEmitter() as unknown as BrowserWindow;
  const exportService = new PackExchangeService({
    library: sourceLibrary,
    github,
    pickPackExport: async () => exportedZipPath,
    onProgress: (event) => progressEvents.push(event),
  });

  const handlers = new Map<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown>();
  const ipc = {
    handle: (name: string, handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown) => handlers.set(name, handler),
    removeHandler: (name: string) => handlers.delete(name),
  } as unknown as IpcMain;
  const trusted = {} as IpcMainInvokeEvent;
  const dispose = registerPackExchangeIpc({
    ipcMain: ipc,
    requireTrustedWindow: (event) => {
      if (event !== trusted) throw new Error("Untrusted window.");
      return window;
    },
    exchange: exportService,
  });
  t.after(() => dispose());

  // Untrusted window is rejected.
  await assert.rejects(
    async () => handlers.get(packExchangeIpcChannels.listGitHubAccounts)!({} as IpcMainInvokeEvent),
    /Untrusted/,
  );

  // Trusted window lists accounts cleanly.
  const accounts = await handlers.get(packExchangeIpcChannels.listGitHubAccounts)!(trusted) as {
    accounts: Array<{ account: string }>;
  };
  assert.equal(accounts.accounts[0]?.account, "alice");

  // Export ZIP through IPC and confirm progress events.
  const exported = await handlers.get(packExchangeIpcChannels.exportZip)!(trusted, {
    packId: "ipc-icons",
    version: "1.0.0",
  }) as { kind: string; filePath: string; contentHash: string };
  assert.equal(exported.kind, "exported");
  assert.equal(exported.contentHash, iconHash);
  assert.ok(progressEvents.length > 0);

  // Import ZIP into fresh target library through IPC.
  const importService = new PackExchangeService({
    library: targetLibrary,
    github,
    pickPackImport: async () => exportedZipPath,
    onImported: () => { importedNotifications += 1; },
  });
  const targetHandlers = new Map<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown>();
  const targetIpc = {
    handle: (name: string, handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown) => targetHandlers.set(name, handler),
    removeHandler: (name: string) => targetHandlers.delete(name),
  } as unknown as IpcMain;
  const disposeTarget = registerPackExchangeIpc({
    ipcMain: targetIpc,
    requireTrustedWindow: () => window,
    exchange: importService,
  });
  t.after(() => disposeTarget());

  const imported = await targetHandlers.get(packExchangeIpcChannels.importZip)!(trusted, {}) as {
    kind: string;
    record: { contentHash: string };
  };
  assert.equal(imported.kind, "imported");
  assert.equal(imported.record.contentHash, iconHash);
  assert.equal(importedNotifications, 1);

  // Cancel unknown operation returns false; validation errors are plain messages.
  assert.equal(await handlers.get(packExchangeIpcChannels.cancel)!(trusted, "op-missing"), false);
  await assert.rejects(
    async () => handlers.get(packExchangeIpcChannels.exportZip)!(trusted, {
      packId: "../bad",
      version: "1.0.0",
    }),
    /Check the pack id value and try again\./,
  );
});
