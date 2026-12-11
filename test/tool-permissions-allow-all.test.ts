import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppSettingsStore, appSettingsReadErrorMessage } from "../src/main/app-settings-store.js";
import { registerAppSettingsIpc } from "../src/main/app-settings-ipc.js";
import { browserOriginApprovalDiagnostic } from "../src/main/copilot-diagnostics.js";
import { PermissionService } from "../src/main/permissions.js";
import { BrowserAgentControl } from "../src/main/browser-agent-control.js";
import { registerBrowserAgentIpc } from "../src/main/browser-agent-ipc.js";
import { PackDownloadSourceService } from "../src/main/pack-download-sources.js";
import { appSettingsChannels } from "../src/shared/app-settings.js";
import { browserAgentChannels } from "../src/shared/browser-agent.js";
import {
  ComposerSettings,
  ComposerModeMenuList,
  ComposerToolPermissionItems,
} from "../src/renderer/composer-settings.js";
import {
  getPackSlashCommandSuggestions,
  parsePackSlashCommand,
} from "../src/renderer/pack-browser-access.js";

async function makeTempDir(prefix: string): Promise<string> {
  const { path: dir } = await makeTestDirectory(undefined, `${prefix}-`);
  return dir;
}

import { makeTestDirectory } from "./helpers.js";
test("AppSettingsStore defaults packBrowserAllSites off, persists across restart, and fails closed on read/write errors", async () => {
  const dir = await makeTempDir("allow-all-store");
  try {
    const fresh = new AppSettingsStore(dir);
    assert.equal(fresh.isPackBrowserAllSitesEnabledSync(), false);
    assert.deepEqual(await fresh.getPackBrowserAllSites(), {
      enabled: false,
      storageError: null,
    });

    await fresh.setPackBrowserAllSites(true);
    assert.equal(fresh.isPackBrowserAllSitesEnabledSync(), true);

    const restarted = new AppSettingsStore(dir);
    assert.equal(restarted.isPackBrowserAllSitesEnabledSync(), true);
    assert.deepEqual(await restarted.getPackBrowserAllSites(), {
      enabled: true,
      storageError: null,
    });

    // Failed enable write keeps off in memory.
    const failEnable = new AppSettingsStore(dir, async () => {
      throw new Error("disk full");
    });
    await failEnable.setPackBrowserAllSites(false).catch(() => undefined);
    // Use a fresh dir for fail-on-enable so starting state is off.
    const enableDir = await makeTempDir("allow-all-fail-enable");
    try {
      const storeFailOn = new AppSettingsStore(enableDir, async () => {
        throw new Error("rename failed");
      });
      await assert.rejects(() => storeFailOn.setPackBrowserAllSites(true), /rename failed/u);
      assert.equal(storeFailOn.isPackBrowserAllSitesEnabledSync(), false);
      assert.deepEqual(await storeFailOn.getPackBrowserAllSites(), {
        enabled: false,
        storageError: null,
      });
    } finally {
      await rm(enableDir, { recursive: true, force: true });
    }

    // Failed disable write turns off immediately in memory even though disk write failed.
    const failDisable = new AppSettingsStore(dir, async () => {
      throw new Error("disk read-only");
    });
    assert.equal((await failDisable.getPackBrowserAllSites()).enabled, true);
    await assert.rejects(() => failDisable.setPackBrowserAllSites(false), /disk read-only/u);
    assert.equal(failDisable.isPackBrowserAllSitesEnabledSync(), false);
    assert.deepEqual(await failDisable.getPackBrowserAllSites(), {
      enabled: false,
      storageError: null,
    });

    // Corrupt JSON / wrong type fails closed and reports storageError.
    const corruptDir = await makeTempDir("allow-all-corrupt");
    try {
      await writeFile(
        path.join(corruptDir, "app-settings.json"),
        '{"schemaVersion":2,"packBrowserAllSites":"true"}',
      );
      const corrupt = new AppSettingsStore(corruptDir);
      assert.equal(corrupt.isPackBrowserAllSitesEnabledSync(), false);
      assert.deepEqual(await corrupt.getPackBrowserAllSites(), {
        enabled: false,
        storageError: appSettingsReadErrorMessage,
      });
      await assert.rejects(() => corrupt.setPackBrowserAllSites(true));
      assert.equal(corrupt.isPackBrowserAllSitesEnabledSync(), false);
    } finally {
      await rm(corruptDir, { recursive: true, force: true });
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("registerAppSettingsIpc rejects untrusted windows and non-boolean payloads for packBrowserAllSites", async () => {
  const dir = await makeTempDir("allow-all-ipc");
  try {
    const store = new AppSettingsStore(dir);
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => Promise<unknown>>();
    const events: unknown[] = [];
    const cleanup = registerAppSettingsIpc(
      {
        handle: (channel, handler) => {
          handlers.set(channel, handler as (event: unknown, ...args: unknown[]) => Promise<unknown>);
        },
        removeHandler: (channel) => {
          handlers.delete(channel);
        },
      },
      (event) => {
        if ((event as { trusted?: boolean })?.trusted !== true) {
          throw new Error("Untrusted window.");
        }
        return event;
      },
      store,
      () => true,
      () => true,
      (status) => {
        events.push(status);
      },
    );
    try {
      const getHandler = handlers.get(appSettingsChannels.getPackBrowserAllSites)!;
      const setHandler = handlers.get(appSettingsChannels.setPackBrowserAllSites)!;
      await assert.rejects(() => getHandler({ trusted: false }), /Untrusted window/u);
      await assert.rejects(() => setHandler({ trusted: false }, true), /Untrusted window/u);
      await assert.rejects(() => setHandler({ trusted: true }, "true"));
      await assert.rejects(() => setHandler({ trusted: true }, 1));
      await assert.rejects(() => setHandler({ trusted: true }));
      assert.equal(store.isPackBrowserAllSitesEnabledSync(), false);

      await setHandler({ trusted: true }, true);
      assert.equal(store.isPackBrowserAllSitesEnabledSync(), true);
      assert.deepEqual(events, [{ enabled: true, storageError: null }]);
    } finally {
      cleanup();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("PermissionService shares Allow all across tool capabilities while keeping safety boundaries enforced", async () => {
  const dir = await makeTempDir("allow-all-permissions");
  try {
    let allowAll = false;
    let promptCount = 0;
    const service = new PermissionService(
      dir,
      async () => {
        promptCount += 1;
        return "deny";
      },
      {
        isToolPermissionsAllowAllEnabled: () => allowAll,
      },
    );

    // Off: prompts and denies.
    await assert.rejects(
      () => service.authorize({
        capability: "external.open",
        target: "https://example.test",
        facts: {
          kind: "external.open",
          origin: "https://example.test",
          protocol: "https:",
          hasCredentials: false,
        },
      }),
      /Permission was denied/u,
    );
    assert.equal(promptCount, 1);

    // On: allows valid network.fetch, external.open, clipboard.write, project.apply without prompting or saving grants.
    allowAll = true;
    await service.authorize({
      capability: "network.fetch",
      target: "https://example.test",
      facts: {
        kind: "network.fetch",
        origin: "https://example.test",
        protocol: "https:",
        method: "GET",
        hasCredentials: false,
        httpAllowed: false,
      },
    });
    await service.authorize({
      capability: "external.open",
      target: "https://example.test",
      facts: {
        kind: "external.open",
        origin: "https://example.test",
        protocol: "https:",
        hasCredentials: false,
      },
    });
    await service.authorize({
      capability: "clipboard.write",
      target: "review-script",
      facts: {
        kind: "clipboard.write",
        format: "review-script-v1",
        mimeTypes: ["text/plain", "text/html"],
      },
    });
    await service.authorize({
      capability: "project.apply",
      target: "project-1",
      workspace: path.join(dir, "demo.demoproj"),
      facts: {
        kind: "project.apply",
        format: "story-v1",
        projectId: "project-1",
        targetIds: ["cue-1"],
        currentTargetIds: ["cue-1"],
        expectedRevision: "rev-1",
        currentRevision: "rev-1",
        proposalDigestValid: true,
      },
    });
    assert.equal(promptCount, 1);
    assert.deepEqual(await service.list(), []);

    // Safety boundaries stay enforced even when Allow all is on.
    await assert.rejects(
      () => service.authorize({
        capability: "external.open",
        target: "https://example.test",
        facts: {
          kind: "external.open",
          origin: "https://example.test",
          protocol: "https:",
          hasCredentials: true,
        },
      }),
    );
    await assert.rejects(
      () => service.authorize({
        capability: "project.apply",
        target: "project-1",
        workspace: path.join(dir, "demo.demoproj"),
        facts: {
          kind: "project.apply",
          format: "story-v1",
          projectId: "project-1",
          targetIds: ["cue-1"],
          currentTargetIds: ["cue-1"],
          expectedRevision: "rev-1",
          currentRevision: "rev-2",
          proposalDigestValid: true,
        },
      }),
    );

    // Turning off restores prompting immediately.
    allowAll = false;
    await assert.rejects(
      () => service.authorize({
        capability: "clipboard.write",
        target: "review-script",
        facts: {
          kind: "clipboard.write",
          format: "review-script-v1",
          mimeTypes: ["text/plain", "text/html"],
        },
      }),
      /Permission was denied/u,
    );
    assert.equal(promptCount, 2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("BrowserAgentControl overrides prior Pack denials while Allow all is on, preserves saved records, and restores on disable", async () => {
  const dir = await makeTempDir("allow-all-browser");
  try {
    let allowAll = false;
    let promptCalls = 0;
    const outcomes: Array<{ origin: string; outcome: string }> = [];
    const owner = { kind: "pack" as const, id: "ws-allow-all", generation: 1, packScopeKey: "pack:ws-allow-all" };
    const control = new BrowserAgentControl({
      userDataDirectory: dir,
      getTarget: () => null,
      getOwnerToken: () => owner,
      isPackBrowserAllSitesEnabled: () => allowAll,
      onStateChanged: () => {},
      requestOriginApproval: async () => {
        promptCalls += 1;
        return { approved: false, reason: "denied" };
      },
      onOriginApprovalOutcome: (entry) => {
        outcomes.push(entry);
      },
    });

    // User denies iconcloud.design explicitly.
    await assert.rejects(
      () => control.ensurePackOriginApproved("https://iconcloud.design/icons", "pack:ws-allow-all"),
      /The user did not approve access to https:\/\/iconcloud\.design/u,
    );
    assert.equal(promptCalls, 1);
    assert.deepEqual(outcomes.at(-1), { origin: "https://iconcloud.design", outcome: "denied" });

    // Second check distinguishes previous denial without prompting.
    await assert.rejects(
      () => control.ensurePackOriginApproved("https://iconcloud.design/icons", "pack:ws-allow-all"),
      /previously denied for this Pack/u,
    );
    assert.equal(promptCalls, 1);
    assert.deepEqual(outcomes.at(-1), { origin: "https://iconcloud.design", outcome: "previously-denied" });

    // Turn on Allow all: overrides prior denial without deleting saved record, allows frames & downloads.
    allowAll = true;
    await control.ensurePackOriginApproved("https://iconcloud.design/icons", "pack:ws-allow-all");
    await control.ensurePackOriginApproved("https://another-site.test/page", "pack:ws-allow-all");
    assert.equal(control.isOriginApprovedForPack("https://iconcloud.design", "pack:ws-allow-all"), true);
    assert.equal(control.isSiteDeniedForPack("pack:ws-allow-all", "https://iconcloud.design"), false);
    assert.equal(control.isPackDownloadOriginPermitted("pack:ws-allow-all", "https://iconcloud.design", "https://cdn.example.test/icon.svg"), true);
    assert.equal(control.isCaptureFrameOriginAllowed(owner, "https://sub.iconcloud.design", "https://iconcloud.design"), true);
    assert.equal(control.isCaptureFrameOriginAllowed(owner, "https://frame.example.test", "https://iconcloud.design"), false);
    // Private/loopback and non-HTTP remain blocked!
    assert.equal(control.isPackDownloadOriginPermitted("pack:ws-allow-all", "https://iconcloud.design", "http://127.0.0.1/icon.svg"), false);
    assert.equal(control.isCaptureFrameOriginAllowed(owner, "http://127.0.0.1:8080", "https://iconcloud.design"), false);
    assert.equal(control.isOriginApprovedForPack("file:///C:/secret.txt", "pack:ws-allow-all"), false);

    // Turn off Allow all: prior denial is intact and regains effect immediately!
    allowAll = false;
    assert.equal(control.isSiteDeniedForPack("pack:ws-allow-all", "https://iconcloud.design"), true);
    assert.equal(control.isOriginApprovedForPack("https://another-site.test", "pack:ws-allow-all"), false);
    await assert.rejects(
      () => control.ensurePackOriginApproved("https://iconcloud.design/icons", "pack:ws-allow-all"),
      /previously denied for this Pack/u,
    );

    // Verify saved denial file still has iconcloud.design.
    const saved = JSON.parse(
      await readFile(path.join(dir, "permissions", "pack-source-approvals.json"), "utf8"),
    ) as { approvals: Record<string, { deniedOrigins?: string[] }> };
    assert.deepEqual(saved.approvals["pack:ws-allow-all"]?.deniedOrigins, ["https://iconcloud.design"]);
    assert.equal(browserOriginApprovalDiagnostic("https://iconcloud.design", "previously-denied").outcome, "previously-denied");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Slash commands and ComposerSettings synchronize mode, Allow all, and allow disabling while busy", () => {
  assert.deepEqual(parsePackSlashCommand("/allow-all on"), { command: "allow-all", action: "on" });
  assert.deepEqual(parsePackSlashCommand("/allow-all off"), { command: "allow-all", action: "off" });
  assert.deepEqual(parsePackSlashCommand("/allow-all"), { command: "allow-all", action: "toggle" });
  assert.deepEqual(parsePackSlashCommand("/plan"), { command: "mode", mode: "plan" });
  assert.deepEqual(parsePackSlashCommand("/autopilot"), { command: "mode", mode: "autopilot" });
  assert.deepEqual(parsePackSlashCommand("/interactive"), { command: "mode", mode: "interactive" });
  assert.equal(parsePackSlashCommand("hello /allow-all on"), null);

  const suggestionsOff = getPackSlashCommandSuggestions("/", false, true);
  assert.equal(suggestionsOff[0]?.command, "/allow-all on");
  assert.ok(suggestionsOff.some((item) => item.command === "/plan"));
  assert.ok(suggestionsOff.some((item) => item.command === "/autopilot"));

  const suggestionsOn = getPackSlashCommandSuggestions("/allow-all", true, true);
  assert.equal(suggestionsOn[0]?.command, "/allow-all off");

  // When disabled (active request) AND allSitesEnabled=true, #chat-mode-trigger remains enabled so user can revoke.
  const html = renderToStaticMarkup(
    React.createElement(ComposerSettings, {
      state: {
        models: [],
        modelId: "",
        effort: "",
        disabled: true,
        onModel: () => {},
        onEffort: () => {},
        packControls: {
          mode: "autopilot",
          onMode: () => {},
        },
        toolPermissions: {
          allSitesEnabled: true,
          allSitesBusy: false,
          allSitesError: null,
          onAllSitesChange: () => {},
        },
      },
    }),
  );
  assert.match(html, /Autopilot · Allow all/u);
  assert.doesNotMatch(html, /Approve all/u);
  assert.doesNotMatch(html, /id="chat-mode-trigger"[^>]*disabled=""/u);
  assert.match(html, /id="chat-model-trigger"[^>]*disabled=""/u);
  const permissions = renderToStaticMarkup(
    React.createElement(ComposerToolPermissionItems, {
      state: { disabled: false },
      toolPermissions: {
        allSitesEnabled: false,
        allSitesBusy: false,
        allSitesError: null,
        onAllSitesChange: () => {},
      },
    }),
  );
  assert.match(permissions, /id="pack-browser-access-per-site"/u);
  assert.match(permissions, /id="pack-browser-access-all-sites"/u);
  assert.match(permissions, /Ask before running \(default\)/u);
  assert.match(permissions, /Allow all/u);
});

test("mode menu keeps permission radio choices inside one keyboard list", () => {
  const changes: boolean[] = [];
  const toolPermissions = {
        allSitesEnabled: false,
        allSitesBusy: false,
        allSitesError: null,
        onAllSitesChange: (enabled: boolean) => { changes.push(enabled); },
      };
  const list = ComposerModeMenuList({
    state: { disabled: false },
    packControls: { mode: "interactive", onMode: () => {} },
    toolPermissions,
  }) as React.ReactElement<{
    checkedValues: Record<string, string[]>;
    children: React.ReactNode[];
  }>;
  const menu = renderToStaticMarkup(list);
  assert.deepEqual(list.props.checkedValues.packBrowserAccess, ["ask-per-site"]);
  assert.match(menu, /role="menu"/u);
  assert.match(menu, /aria-label="Mode and tool permissions"/u);
  assert.match(menu, /id="chat-mode-interactive"/u);
  assert.match(menu, /id="pack-browser-access-per-site"/u);
  assert.match(menu, /id="pack-browser-access-all-sites"/u);
  assert.equal((menu.match(/role="menuitemradio"/gu) ?? []).length, 5);

  const permissionElement = list.props.children.at(-1) as React.ReactElement;
  assert.equal(permissionElement.type, ComposerToolPermissionItems);
  const items = ComposerToolPermissionItems({
    state: { disabled: false },
    toolPermissions,
  }) as React.ReactElement<{ children: React.ReactElement[] }>;
  const radios = items.props.children
    .flatMap((item) => Array.isArray(item) ? item : [item])
    .filter((item) => item?.props?.id === "pack-browser-access-per-site" ||
      item?.props?.id === "pack-browser-access-all-sites");
  (radios[0] as React.ReactElement<{ onClick(): void }>).props.onClick();
  (radios[1] as React.ReactElement<{ onClick(): void }>).props.onClick();
  assert.deepEqual(changes, [false, true]);

  const enabled = ComposerModeMenuList({
    state: { disabled: false },
    packControls: { mode: "interactive", onMode: () => {} },
    toolPermissions: { ...toolPermissions, allSitesEnabled: true },
  }) as React.ReactElement<{ checkedValues: Record<string, string[]> }>;
  assert.deepEqual(enabled.props.checkedValues.packBrowserAccess, ["approve-all"]);
});

test("Regression (1 & 2): sync read validates full document and concurrent enable+failed-disable stays off", async () => {
  const invalidDir = await makeTempDir("allow-all-invalid-doc");
  try {
    await writeFile(
      path.join(invalidDir, "app-settings.json"),
      JSON.stringify({ schemaVersion: 2, packBrowserAllSites: true, showRequestDiagnostics: "invalid" }),
    );
    const store = new AppSettingsStore(invalidDir);
    assert.equal(store.isPackBrowserAllSitesEnabledSync(), false);
    assert.deepEqual(await store.getPackBrowserAllSites(), {
      enabled: false,
      storageError: appSettingsReadErrorMessage,
    });
  } finally {
    await rm(invalidDir, { recursive: true, force: true });
  }

  const raceDir = await makeTempDir("allow-all-race");
  try {
    let writeCount = 0;
    let releaseEnable!: () => void;
    const enableGate = new Promise<void>((resolve) => { releaseEnable = resolve; });
    let enteredEnable!: () => void;
    const inEnable = new Promise<void>((resolve) => { enteredEnable = resolve; });
    const store = new AppSettingsStore(raceDir, async (from, to) => {
      writeCount += 1;
      if (writeCount === 1) {
        enteredEnable();
        await enableGate;
        const { rename } = await import("node:fs/promises");
        await rename(from, to);
        return;
      }
      throw new Error("disable write failed");
    });

    const enablePromise = store.setPackBrowserAllSites(true);
    await inEnable;
    const disablePromise = store.setPackBrowserAllSites(false);
    releaseEnable();
    await enablePromise;
    await assert.rejects(() => disablePromise, /disable write failed/u);
    assert.equal(store.isPackBrowserAllSitesEnabledSync(), false);
    assert.deepEqual(await store.getPackBrowserAllSites(), {
      enabled: false,
      storageError: null,
    });
  } finally {
    await rm(raceDir, { recursive: true, force: true });
  }
});

test("Regression (3): PermissionService rechecks Allow all after audit write and prompts if revoked mid-write", async () => {
  const dir = await makeTempDir("allow-all-perm-recheck");
  try {
    let allowAll = true;
    let promptCalls = 0;
    const { rename } = await import("node:fs/promises");
    const service = new PermissionService(
      dir,
      async () => {
        promptCalls += 1;
        return "deny";
      },
      {
        isToolPermissionsAllowAllEnabled: () => allowAll,
        fileSystem: {
          rename: async (from, to) => {
            if (allowAll) {
              // Revoke Allow all while the allow-all audit write is in flight.
              allowAll = false;
            }
            await rename(from, to);
          },
        },
      },
    );
    await assert.rejects(
      () => service.authorize({
        capability: "external.open",
        target: "https://example.test",
        facts: {
          kind: "external.open",
          origin: "https://example.test",
          protocol: "https:",
          hasCredentials: false,
        },
      }),
      /Permission was denied/u,
    );
    assert.equal(promptCalls, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Regression (4): isCaptureFrameOriginAllowed rejects unrelated third-party frames while Allow all is on", () => {
  const owner = { kind: "pack" as const, id: "ws-frames", generation: 1, packScopeKey: "pack:ws-frames" };
  const control = new BrowserAgentControl({
    getTarget: () => null,
    getOwnerToken: () => owner,
    isPackBrowserAllSitesEnabled: () => true,
    onStateChanged: () => {},
  });
  assert.equal(
    control.isCaptureFrameOriginAllowed(owner, "https://sub.example.test", "https://example.test"),
    true,
  );
  assert.equal(
    control.isCaptureFrameOriginAllowed(owner, "https://unrelated-third-party.test", "https://example.test"),
    false,
  );
});

test("Regression (7): pack-download-sources rechecks Allow all after transfer and fails before commit on revocation", async () => {
  const dir = await makeTempDir("allow-all-download-recheck");
  try {
    let allowAll = true;
    const owner = { kind: "pack" as const, id: "ws-dl", generation: 1, packScopeKey: "pack:ws-dl" };
    const control = new BrowserAgentControl({
      userDataDirectory: dir,
      getTarget: () => null,
      getOwnerToken: () => owner,
      isPackBrowserAllSitesEnabled: () => allowAll,
      onStateChanged: () => {},
    });
    const service = new PackDownloadSourceService({
      userDataDirectory: dir,
      decodeImage: () => ({ width: 32, height: 32 }),
      resolveWorkspaceContext: () => ({
        workspaceId: "ws-dl",
        ownerGeneration: 1,
        requestId: "req-1",
        draftRevision: 1,
        existingAssetCount: 0,
        existingAssetBytes: 0,
        existingAssetNames: new Set<string>(),
        importIcons: async () => { throw new Error("unused"); },
        signal: new AbortController().signal,
      }),
      browserHost: {
        getPackDownloadPageContext: () => ({
          browserId: "b1",
          generation: 1,
          tabId: "t1",
          pageUrl: "https://example.test/icons",
          origin: "https://example.test",
          scopeKey: "pack:ws-dl",
          approved: control.isOriginApprovedForPack("https://example.test", "pack:ws-dl"),
          denied: control.isSiteDeniedForPack("pack:ws-dl", "https://example.test"),
        }),
        findPackDownloadLink: async () => ({
          matchedUrl: "https://cdn.example.test/icon.svg",
          selector: "a",
        }),
        isOriginApprovedForPack: (_w, url, scope) => control.isOriginApprovedForPack(url, scope),
        isSiteDeniedForPack: (_w, scope, url) => control.isSiteDeniedForPack(scope, url),
        isPackDownloadOriginPermitted: (_w, scope, ref, url) =>
          control.isPackDownloadOriginPermitted(scope, ref, url),
        getPackDownloadPermittedOrigins: (_w, scope, ref) =>
          control.getPackDownloadPermittedOrigins(scope, ref),
        ensurePackOriginApproved: (_w, url, scope) => control.ensurePackOriginApproved(url, scope),
        getDownloadTransportOptions: () => ({
          dnsLookup: (async () => [{ address: "93.184.216.34", family: 4 }]) as never,
          iconHopTransport: async () => {
            // Revoke Allow all during the network transfer before commit!
            allowAll = false;
            return {
              status: 200,
              headers: { "content-type": "image/svg+xml" },
              body: new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'),
            };
          },
        }),
      },
    });
    await assert.rejects(
      () => service.fetchSourceFile({} as never, {
        tabId: "t1",
        url: "https://cdn.example.test/icon.svg",
        format: "svg",
        requestLinkedSiteApproval: false,
      }),
      /not allowed for this Pack/u,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Regression (8): approvePackOrigin fails closed on persistence failure and allowPackSite IPC rejects mismatched scope", async () => {
  const dir = await makeTempDir("allow-all-reallow-ipc");
  try {
    const owner = { kind: "pack" as const, id: "ws-active", generation: 1, packScopeKey: "pack:ws-active" };
    // Create a file at permissions path so PackSiteApprovalStore persistence fails.
    await writeFile(path.join(dir, "permissions"), "not-a-directory");
    const control = new BrowserAgentControl({
      userDataDirectory: dir,
      getTarget: () => null,
      getOwnerToken: () => owner,
      onStateChanged: () => {},
      requestOriginApproval: async () => ({ approved: false, reason: "denied" }),
    });
    await assert.rejects(
      () => control.ensurePackOriginApproved("https://blocked.test/page", "pack:ws-active"),
    );
    await assert.rejects(
      () => control.approvePackOrigin("https://blocked.test", "pack:ws-active"),
    );
    assert.equal(control.isOriginApprovedForPack("https://blocked.test", "pack:ws-active"), false);
    assert.equal(control.isSiteDeniedForPack("pack:ws-active", "https://blocked.test"), true);

    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => Promise<unknown>>();
    const cleanup = registerBrowserAgentIpc({
      ipcMain: {
        handle: (channel, handler) => {
          handlers.set(channel, handler as (event: unknown, ...args: unknown[]) => Promise<unknown>);
        },
        removeHandler: (channel) => {
          handlers.delete(channel);
        },
      },
      requireTrustedWindow: () => ({} as never),
      getControl: () => control,
      cancelChatWork: async () => {},
    });
    try {
      const allowHandler = handlers.get(browserAgentChannels.allowPackSite)!;
      await assert.rejects(
        () => allowHandler({}, "https://blocked.test", "pack:ws-other"),
        /does not match this site approval/u,
      );
    } finally {
      cleanup();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Regression (1 & 3): composer allows /allow-all off during active Welcome, Story, and Pack requests and uses Allow all", async () => {
  const rendererSource = await readFile(path.join("src", "renderer", "index.ts"), "utf8");
  assert.doesNotMatch(rendererSource, /Approve all/u);
  const ts = await import("typescript");
  const { runInNewContext } = await import("node:vm");
  const file = ts.createSourceFile("index.ts", rendererSource, ts.ScriptTarget.Latest, true);
  const fnNames = new Set(["sendCurrentChatRequest", "runSlashToolOrModeCommand", "renderPackChatControls"]);
  const snippets = file.statements
    .filter((stmt) => ts.isFunctionDeclaration(stmt) && stmt.name && fnNames.has(stmt.name.text))
    .map((stmt) => stmt.getText());
  assert.equal(snippets.length, 3);
  const js = ts.transpileModule(snippets.join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;

  let stopPackCalls = 0;
  let stopWelcomeCalls = 0;
  let stopStoryCalls = 0;
  const setCalls: boolean[] = [];
  const chatMessageInput = { value: "/allow-all off", disabled: true };
  const sendButton = { disabled: false };
  const mentionBtn = { disabled: false };
  const context: Record<string, unknown> = {
    packScreen: true,
    packIntakeRequestActive: false,
    packChatRequestActive: true,
    packChoiceResolutionInFlight: false,
    packChatBusy: false,
    packBrowserAllSitesEnabled: true,
    welcomeRequestActive: false,
    chatRequestActive: false,
    localVoiceController: null,
    copilotReady: true,
    selectedModelId: "model-1",
    chatBusy: false,
    packIntakeState: null,
    packChatWorkspaceSnapshot: { workspaceId: "ws-1" },
    packChatState: { workspaceId: "ws-1", draft: "Keep this unsent draft" },
    packLandingChatDraft: "",
    welcomeChatState: { draft: "Welcome draft" },
    chatMessageInput,
    chatModeSelect: { disabled: false },
    chatContextSummary: { hidden: false },
    chatContextButton: { hidden: false },
    chatContextMenu: { hidden: false },
    chatImageTiles: { hidden: false },
    retryChatStateButton: { classList: { add() {} } },
    chatStateStatus: { hidden: false },
    chatPreview: { hidden: false },
    chatRequestStatus: { textContent: "" },
    composerValueBeforeInput: "",
    chatCommandPickerDismissed: false,
    mustGet: (sel: string) => (sel === "#chat-send" ? sendButton : sel === "#chat-mention-action" ? mentionBtn : { hidden: false, replaceChildren() {} }),
    getPackBrowserMessageError: () => null,
    markComposerDraftChange: () => {},
    resizeChatComposer: () => {},
    updateFluentButton: (el: unknown, opts: { icon?: string; disabled?: boolean }) => {
      (el as { disabled: boolean }).disabled = Boolean(opts.disabled);
    },
    renderChatMentionPicker: () => {},
    renderMentionTokens: () => {},
    getMentionOptions: () => [],
    parsePackSlashCommand,
    isClearChatCommand: (v: string) => v.toLowerCase() === "/clear",
    isHomeDestination: () => false,
    stopPackChatRequest: async () => { stopPackCalls += 1; },
    stopPackIntakeRequest: async () => { stopPackCalls += 1; },
    stopWelcomeChatRequest: async () => { stopWelcomeCalls += 1; },
    stopChatRequest: async () => { stopStoryCalls += 1; },
    setPackBrowserAllSitesEnabled: async (enabled: boolean) => {
      setCalls.push(enabled);
      context.packBrowserAllSitesEnabled = enabled;
    },
    setPackChatExecutionMode: () => {},
    setNotice: () => {},
    renderChatPanel: () => {},
    window: { demoCreator: { savePackChatDraft: async () => { throw new Error("Must not overwrite saved draft during active request"); } } },
  };
  runInNewContext(js, context);

  // Active Pack request keeps composer enabled for revocation and preserves saved draft.
  (context.renderPackChatControls as () => void)();
  assert.equal(chatMessageInput.disabled, false);
  assert.equal(sendButton.disabled, false);
  chatMessageInput.value = "/allow-all off";
  await (context.sendCurrentChatRequest as () => Promise<void>)();
  assert.deepEqual(setCalls, [false]);
  assert.equal(stopPackCalls, 0);
  assert.equal(chatMessageInput.value, "Keep this unsent draft");

  // Active Welcome & Story requests also execute /allow-all off without stopping.
  context.packScreen = false;
  context.packBrowserAllSitesEnabled = true;
  context.welcomeRequestActive = true;
  context.isHomeDestination = () => true;
  chatMessageInput.value = "/allow-all off";
  await (context.sendCurrentChatRequest as (source?: string) => Promise<void>)("keyboard");
  assert.deepEqual(setCalls, [false, false]);
  assert.equal(stopWelcomeCalls, 0);

  // Typing plain text or /plan and pressing Enter during an active request does NOT stop it and preserves typed text.
  const notices: string[] = [];
  context.setNotice = (msg: string) => { notices.push(msg); };
  context.packBrowserAllSitesEnabled = true;
  context.welcomeRequestActive = false;
  context.chatRequestActive = true;
  context.isHomeDestination = () => false;
  chatMessageInput.value = "ordinary draft text";
  await (context.sendCurrentChatRequest as (source?: string) => Promise<void>)("keyboard");
  assert.equal(stopStoryCalls, 0);
  assert.equal(chatMessageInput.value, "ordinary draft text");
  assert.match(notices.at(-1) ?? "", /Only \/allow-all off can run while a request is active/u);

  chatMessageInput.value = "/plan";
  await (context.sendCurrentChatRequest as (source?: string) => Promise<void>)("keyboard");
  assert.equal(stopStoryCalls, 0);
  assert.equal(chatMessageInput.value, "/plan");

  // Stop button click still stops the active request.
  await (context.sendCurrentChatRequest as (source?: string, ev?: unknown) => Promise<void>)("submit", { submitter: sendButton });
  assert.equal(stopStoryCalls, 1);

  // /allow-all off during active Story request revokes without stopping.
  context.packBrowserAllSitesEnabled = true;
  context.chatRequestActive = true;
  chatMessageInput.value = "/allow-all off";
  await (context.sendCurrentChatRequest as (source?: string) => Promise<void>)("keyboard");
  assert.deepEqual(setCalls, [false, false, false]);
  assert.equal(stopStoryCalls, 1);
});
