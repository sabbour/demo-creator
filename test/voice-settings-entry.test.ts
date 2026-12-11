import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { access, mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import * as ts from "typescript";
import { voiceShortcutAction } from "../src/renderer/voice-settings.js";
import { makeTestDirectory } from "./helpers.js";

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
  assert.doesNotMatch(source, /id="chat-voice-inline-download"/u);
  assert.match(source, /<div class="chat-voice-status-row"[^>]*>\s*<p id="chat-voice-status"[^>]*><\/p>\s*<button id="chat-voice-cancel"/u);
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
    pendingVoiceGestureSnapshot: null as Record<string, unknown> | null,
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
    welcomeSetupOpen: false,
    packScreen: false,
    home: true,
    isHomeDestination: () => context.home,
    isProjectChatComposer: () => context.home && context.welcomeSetupOpen && !context.packScreen,
    directorSendPending: false,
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
  api.microphoneClick({ isTrusted: true });
  await pending;
  assert.deepEqual(actions, ["start", "cancel"]);
  context.voiceModelDownloadPending = false;
  state.phase = "recording";
  api.microphoneClick({ isTrusted: true });
  await pending;
  assert.deepEqual(actions, ["start", "cancel", "stop"]);

  state.phase = "cancelled";
  context.pendingVoiceGestureSnapshot = { ...snapshot, projectId: null, editionIds: [], contextId: "director:old" };
  api.microphoneClick({ isTrusted: true });
  await pending;
  assert.deepEqual(actions, ["start", "cancel", "stop", "start"]);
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
  const modelDownloads: Array<typeof snapshot> = [];
  const actions: string[] = [];
  let pending: Promise<void> = Promise.resolve();
  const context = {
    localVoiceController: {
      state: { phase: "idle" },
      start: async (_snapshot: typeof snapshot, allowDownload: boolean) => {
        startRequests.push({ allowDownload });
        return true;
      },
      downloadModel: async (target: typeof snapshot) => {
        modelDownloads.push(target);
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
    welcomeSetupOpen: false,
    packScreen: false,
    home: true,
    isHomeDestination: () => context.home,
    isProjectChatComposer: () => context.home && context.welcomeSetupOpen && !context.packScreen,
    directorSendPending: false,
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

  context.welcomeChatLoading = true;
  context.home = true;
  context.welcomeSetupOpen = false;
  context.packScreen = false;
  api.microphoneClick({ isTrusted: true });
  await pending;
  assert.deepEqual(actions.slice(-3), [
    "Download the speech model in Voice dictation settings before recording.",
    "open-settings",
    "settings-voice"
  ], "Chief Director must reach the missing-model action while Project Chat is loading");
  context.packScreen = true;
  api.microphoneClick({ isTrusted: true });
  await pending;
  assert.deepEqual(actions.slice(-3), [
    "Download the speech model in Voice dictation settings before recording.",
    "open-settings",
    "settings-voice"
  ], "Pack Chat must reach the missing-model action while Project Chat is loading");
  context.packScreen = false;
  context.welcomeSetupOpen = true;
  actions.length = 0;
  api.microphoneClick({ isTrusted: true });
  await pending;
  assert.deepEqual(actions, ["Wait for the current chat operation before starting dictation."],
    "Project Chat must still block dictation while loading");
  context.welcomeChatLoading = false;
  context.welcomeSetupOpen = false;

  api.downloadClick({ isTrusted: true });
  await pending;
  assert.deepEqual(startRequests, []);
  assert.deepEqual(modelDownloads, [snapshot]);

  context.chatBusy = true;
  api.downloadClick({ isTrusted: true });
  await pending;
  assert.equal(context.voiceModelInstallMessage, "Wait for the current chat operation to finish, then download the speech model.");
  assert.deepEqual(modelDownloads, [snapshot]);

  context.chatBusy = false;
  context.localVoiceController.state.phase = "review";
  api.downloadClick({ isTrusted: true });
  await pending;
  assert.equal(context.voiceModelInstallMessage, "In Chat, insert or discard the transcript, then download the speech model.");
  assert.deepEqual(modelDownloads, [snapshot]);

  context.localVoiceController.state.phase = "idle";
  context.localVoiceController.downloadModel = async () => { throw new Error("Unexpected failure"); };
  api.downloadClick({ isTrusted: true });
  await pending;
  assert.equal(context.voiceModelInstallMessage, "Could not start the model download. Try again.");
});

test("static button upgrade keeps every element that startup looks up", async () => {
  const source = await readFile(path.join("src", "renderer", "index.ts"), "utf8");
  const lookedUp = new Set([...source.matchAll(/mustGet(?:<[^>]+>)?\("#([\w-]+)"\)/gu)].map((match) => match[1]));
  for (const [, attributes, children] of source.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/gu)) {
    if (attributes?.includes("data-native-button")) {
      continue;
    }
    for (const [, id] of (children ?? "").matchAll(/\bid="([\w-]+)"/gu)) {
      assert.ok(!lookedUp.has(id), `#${id} is inside an upgraded button, so mustGet("#${id}") stops startup`);
    }
  }

  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const upgrade = file.statements.find((statement) =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === "upgradeStaticControls"
  );
  assert.ok(upgrade);
  const replaced: string[] = [];
  const button = (id: string, native: boolean) => ({
    id, isConnected: true, className: "", type: "button", disabled: false, hidden: false, textContent: "",
    attributes: [{ name: "id", value: id }],
    hasAttribute: (name: string) => native && name === "data-native-button",
    replaceWith: () => replaced.push(id)
  });
  const buttons = [button("native", true), button("fluent", false)];
  const context = {
    Array,
    fluentButton: () => ({ querySelector: () => null }),
    container: { querySelectorAll: (selector: string) => selector === "button" ? buttons : [] }
  };
  runInNewContext(`${ts.transpile(upgrade.getText(file))}\nupgradeStaticControls(container);`, context);
  assert.deepEqual(replaced, ["fluent"]);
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
  assert.doesNotMatch(source, /id="chat-voice-inline-download"/u);
  assert.doesNotMatch(source, /id="chat-voice-preview"/u);
});

test("composer controls keep the same Fluent buttons across Director content replacement", async (t) => {
  const edge = path.join(
    process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)",
    "Microsoft", "Edge", "Application", "msedge.exe"
  );
  if (process.platform !== "win32" || !(await access(edge).then(() => true, () => false))) {
    t.skip("Microsoft Edge is not available.");
    return;
  }
  const source = await readFile(path.join("src", "renderer", "index.ts"), "utf8");
  const parkingIndex = source.indexOf("parkFluentControlsBeforeReplace(content, chatComposerParking");
  const replaceIndex = source.indexOf("content.replaceChildren()", parkingIndex);
  assert.ok(parkingIndex >= 0 && replaceIndex > parkingIndex,
    "Director content must park shared Fluent controls before replacing the page");
  assert.match(
    source.slice(parkingIndex, replaceIndex),
    /copilotUsageControl,[\s\S]*chatMicrophoneHost,[\s\S]*chatVoiceStatusRow,[\s\S]*chatVoiceReview/,
  );
  const usageMarkup = source.match(
    /<div class="copilot-usage-control">[\s\S]*?<\/section>\s*<\/div>/u,
  )?.[0];
  assert.ok(usageMarkup, "Expected production Copilot usage markup.");
  const parsed = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const upgrade = parsed.statements.find((statement) =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === "upgradeStaticControls"
  );
  assert.ok(upgrade);
  const fluentBundle = await build({
    stdin: {
      contents: `export * from ${JSON.stringify(path.resolve("src", "renderer", "fluent.ts"))};
        import { fluentButton } from ${JSON.stringify(path.resolve("src", "renderer", "fluent.ts"))};
        ${upgrade.getText(parsed)}
        export { upgradeStaticControls };`,
      resolveDir: process.cwd(),
      loader: "ts"
    },
    bundle: true, write: false, platform: "browser", format: "iife", globalName: "FluentFixture"
  });
  const profile = (await makeTestDirectory(undefined, "voice-fluent-lifecycle-")).path;
  await mkdir(path.dirname(profile), { recursive: true });
  await mkdir(profile);
  try {
    const browser = await chromium.launchPersistentContext(profile, {
      executablePath: edge,
      headless: true,
      env: { ...process.env, TEMP: profile, TMP: profile },
      args: [
        "--disable-background-networking", "--disable-component-update", "--disable-sync",
        "--no-first-run", "--no-default-browser-check", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost"
      ]
    });
    try {
      const page = browser.pages()[0] ?? await browser.newPage();
      await page.setContent(`
        <div id="root">
          <main id="content"><section id="old-composer"></section></main>
          <div id="parking" hidden></div>
        </div>
      `);
      await page.addScriptTag({ content: fluentBundle.outputFiles[0]!.text });
      await page.addScriptTag({ content: `
        (async () => {
        const fluent = window.FluentFixture;
        const upgrade = fluent.upgradeStaticControls;
        const root = document.querySelector("#root");
        fluent.installFluentProvider(root);
        const content = document.querySelector("#content");
        const parking = document.querySelector("#parking");
        const nextTurn = () => new Promise((resolve) => setTimeout(resolve, 0));
        const runCycle = async (park, keepNativeMarkers = true) => {
          const oldComposer = document.createElement("section");
          content.append(oldComposer);
          const microphoneHost = fluent.fluentButton("", { id: "chat-microphone", type: "button" }, "microphone");
          const usageFixture = document.createElement("div");
          usageFixture.innerHTML = keepNativeMarkers
            ? ${JSON.stringify(usageMarkup)}
            : ${JSON.stringify(usageMarkup)}.replaceAll(" data-native-button", "");
          oldComposer.append(usageFixture);
          upgrade(usageFixture);
          const usageControl = usageFixture.firstElementChild;
          const usageButton = usageControl.querySelector("#copilot-usage-button");
          const ring = usageControl.querySelector("#copilot-usage-ring");
          const buckets = usageControl.querySelector("#copilot-usage-buckets");
          const popover = usageControl.querySelector("#copilot-usage-popover");
          const closeButton = usageControl.querySelector("#copilot-usage-close");
          const refreshButton = usageControl.querySelector("#copilot-usage-refresh");
          const usageRoot = usageButton.closest(".fluent-button-host") ?? usageButton;
          const closeRoot = closeButton.closest(".fluent-button-host") ?? closeButton;
          const refreshRoot = refreshButton.closest(".fluent-button-host") ?? refreshButton;
          buckets.replaceChildren(document.createTextNode("14% used"));
          const markerCount = usageControl.querySelectorAll("[data-native-button]").length;
          const hostCount = usageControl.querySelectorAll(".fluent-button-host").length;
          oldComposer.replaceChildren(usageControl, microphoneHost);
          const originalMicrophone = microphoneHost.querySelector("button");
          let microphoneClicks = 0;
          let usageClicks = 0;
          let closeClicks = 0;
          let refreshClicks = 0;
          originalMicrophone.addEventListener("click", () => { microphoneClicks += 1; });
          usageButton.addEventListener("click", () => { usageClicks += 1; });
          closeButton.addEventListener("click", () => { closeClicks += 1; });
          refreshButton.addEventListener("click", () => { refreshClicks += 1; });
          if (park) {
            fluent.parkFluentControlsBeforeReplace(
              content,
              parking,
              [usageControl, microphoneHost],
            );
          }
          content.replaceChildren();
          await nextTurn();
          const nextComposer = document.createElement("section");
          nextComposer.append(usageControl, microphoneHost);
          content.append(nextComposer);
          fluent.updateFluentButton(microphoneHost, {
            disabled: false,
            ariaLabel: "Dictate",
            icon: "microphone",
          });
          ring.style.setProperty("--copilot-usage-used", "14%");
          usageButton.setAttribute("aria-label", "Premium requests: 14% used. Open details.");
          await nextTurn();
          const currentMicrophone = microphoneHost.querySelector("button");
          const currentUsage = usageRoot.matches("button") ? usageRoot : usageRoot.querySelector("button");
          const currentClose = closeRoot.matches("button") ? closeRoot : closeRoot.querySelector("button");
          const currentRefresh = refreshRoot.matches("button") ? refreshRoot : refreshRoot.querySelector("button");
          currentMicrophone.click();
          currentUsage?.click();
          currentClose?.click();
          currentRefresh?.click();
          return {
            microphoneSame: currentMicrophone === originalMicrophone,
            usageSame: usageButton === currentUsage,
            closeNative: closeButton === currentClose,
            refreshNative: refreshButton === currentRefresh,
            usageRing: ring.style.getPropertyValue("--copilot-usage-used"),
            usageBody: buckets.textContent,
            microphoneClicks,
            usageClicks,
            closeClicks,
            refreshClicks,
            markerCount,
            hostCount,
          };
        };
        window.composerLifecycleResult = {
          detached: await runCycle(false),
          parked: await runCycle(true),
          withoutNativeMarkers: await runCycle(false, false),
        };
        })();
      ` });
      await page.waitForFunction("window.composerLifecycleResult");
      const result = await page.evaluate("window.composerLifecycleResult") as {
        detached: { microphoneSame: boolean; usageSame: boolean; closeNative: boolean; refreshNative: boolean; usageRing: string; usageBody: string; microphoneClicks: number; usageClicks: number; closeClicks: number; refreshClicks: number; markerCount: number; hostCount: number };
        parked: { microphoneSame: boolean; usageSame: boolean; closeNative: boolean; refreshNative: boolean; usageRing: string; usageBody: string; microphoneClicks: number; usageClicks: number; closeClicks: number; refreshClicks: number; markerCount: number; hostCount: number };
        withoutNativeMarkers: { microphoneSame: boolean; usageSame: boolean; closeNative: boolean; refreshNative: boolean; usageRing: string; usageBody: string; microphoneClicks: number; usageClicks: number; closeClicks: number; refreshClicks: number; markerCount: number; hostCount: number };
      };
      assert.deepEqual(result.detached, {
        microphoneSame: false,
        usageSame: true,
        closeNative: true,
        refreshNative: true,
        usageRing: "14%",
        usageBody: "14% used",
        microphoneClicks: 0,
        usageClicks: 1,
        closeClicks: 1,
        refreshClicks: 1,
        markerCount: 3,
        hostCount: 0,
      });
      assert.deepEqual(result.parked, {
        microphoneSame: true,
        usageSame: true,
        closeNative: true,
        refreshNative: true,
        usageRing: "14%",
        usageBody: "14% used",
        microphoneClicks: 1,
        usageClicks: 1,
        closeClicks: 1,
        refreshClicks: 1,
        markerCount: 3,
        hostCount: 0,
      });
      assert.deepEqual(result.withoutNativeMarkers, {
        microphoneSame: false,
        usageSame: false,
        closeNative: false,
        refreshNative: false,
        usageRing: "14%",
        usageBody: "14% used",
        microphoneClicks: 0,
        usageClicks: 0,
        closeClicks: 0,
        refreshClicks: 0,
        markerCount: 0,
        hostCount: 3,
      });
    } finally {
      await browser.close();
    }
  } finally {
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("the bottom voice status follows download, loading, and recording", async () => {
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
  const statusText = file.statements.find((statement) =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === "voiceControllerStatusText"
  );
  const projectComposer = file.statements.find((statement) =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === "isProjectChatComposer"
  );
  assert.equal(declarations.length, 6);
  assert.ok(render);
  assert.ok(statusText);
  assert.ok(projectComposer);
  const state: { phase: string; preparation?: string; progress?: number; error?: string; transcript?: string; modelDownloaded?: boolean } = {
    phase: "preparing", preparation: "downloading", progress: 12
  };
  const element = () => ({ hidden: false, disabled: false, textContent: "", title: "", value: "", dataset: {} as Record<string, string> });
  const announcement = element();
  const microphone = element();
  const cancel = element();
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
    welcomeSetupOpen: false, packScreen: false, home: true,
    isHomeDestination: () => context.home,
    isDirectorChatComposer: () => false,
    voiceModelInstallCompleted: false, voiceModelInstallMessage: "",
    chatMicrophone: microphone,
    chatVoiceDownloadCancelButton: downloadCancel,
    chatVoiceStatusRow: element(),
    chatVoiceCancelButton: cancel, chatVoiceStatus: element(),
    voiceInstallSettingsStatus: element(),
    chatVoiceAnnouncement: announcement, chatVoiceReview: review, chatVoiceTranscript: transcript,
    chatVoiceInsertButton: insert, chatVoiceDiscardButton: discard,
    renderVoiceSettingsControlsUi() {},
    invalidateVoiceSetupStatus() {},
    updateFluentButton: (control: object, update: Record<string, unknown>) => updates.set(control, update),
    setTimeout: (callback: () => void, delay: number) => {
      timers.set(delay, callback);
      return delay;
    },
    clearTimeout(delay: number) { timers.delete(delay); },
    renderChatPanel() {}
  };
  const code = `${declarations.map((statement) => statement.getText(file)).join("\n")}
    ${statusText.getText(file)}
    ${projectComposer.getText(file)}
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
  assert.equal(context.chatVoiceStatus.textContent, "Downloading the speech model: 12%.");
  assert.equal(context.chatVoiceStatus.title, "Downloading the speech model: 12%.");
  assert.equal(context.chatVoiceStatus.hidden, false);
  assert.equal(context.chatVoiceStatusRow.hidden, false);
  assert.equal(updates.get(microphone)?.icon, "microphone");
  assert.equal(updates.get(microphone)?.children, "");
  assert.equal(updates.get(microphone)?.ariaLabel, "Dictate");
  assert.equal(updates.get(microphone)?.disabled, true);
  assert.equal(microphone.dataset.voiceAction, undefined);
  assert.equal(updates.get(microphone)?.ariaLabel, updates.get(microphone)?.tooltip);
  assert.equal(cancel.hidden, false);
  assert.equal(updates.get(cancel)?.icon, "dismiss");
  assert.equal(updates.get(cancel)?.ariaLabel, "Cancel download");
  assert.equal(updates.get(cancel)?.tooltip, "Cancel download");
  assert.equal(updates.get(cancel)?.disabled, false);
  assert.equal(announcement.textContent, "");
  assert.ok(timers.has(500));
  timers.get(500)?.();
  timers.delete(500);
  assert.equal(announcement.textContent, "Downloading the speech model: 12%.");
  state.progress = 19;
  api.render();
  assert.equal(context.chatVoiceStatus.textContent, "Downloading the speech model: 19%.");
  assert.equal(announcement.textContent, "Downloading the speech model: 12%.");
  state.progress = 20;
  api.render();
  assert.equal(context.chatVoiceStatus.textContent, "Downloading the speech model: 20%.");
  assert.equal(announcement.textContent, "Downloading the speech model: 20%.");
  delete state.progress;
  api.render();
  assert.equal(context.chatVoiceStatus.textContent, "Downloading the speech model.");
  state.progress = 20;
  state.preparation = "loading";
  api.render();
  assert.equal(context.localVoiceModelInstalled, false);
  assert.equal(context.chatVoiceStatus.textContent, "Loading the speech model.");
  assert.equal(updates.get(microphone)?.ariaLabel, "Dictate");
  assert.equal(updates.get(microphone)?.disabled, true);
  assert.equal(microphone.dataset.voiceAction, undefined);
  state.phase = "cancelling";
  api.render();
  assert.equal(cancel.hidden, false);
  assert.equal(updates.get(cancel)?.disabled, true);
  assert.equal(context.chatVoiceStatus.textContent, "Stopping voice input and confirming cleanup.");
  delete state.preparation;
  state.phase = "idle";
  state.modelDownloaded = true;
  controller.sendBlocked = false;
  api.render();
  assert.equal(context.localVoiceModelInstalled, true);
  assert.equal(api.voiceModelDownloadState().pending, false);
  assert.equal(api.voiceModelDownloadState().succeeded, true);
  assert.equal(context.chatVoiceStatus.textContent, "Speech model downloaded. Select Dictate to start.");
  assert.equal(context.chatVoiceStatus.dataset.error, "false");
  assert.ok(timers.has(3000));
  assert.equal(cancel.hidden, true);
  timers.get(3000)?.();
  timers.delete(3000);
  assert.equal(api.voiceModelDownloadState().succeeded, false);
  delete state.modelDownloaded;
  api.render();
  assert.equal(context.chatVoiceStatusRow.hidden, true);

  context.welcomeChatLoading = true;
  context.home = true;
  context.welcomeSetupOpen = false;
  context.packScreen = false;
  api.render();
  assert.equal(updates.get(microphone)?.disabled, false,
    "Chief Director must ignore Project Chat loading");
  context.packScreen = true;
  api.render();
  assert.equal(updates.get(microphone)?.disabled, false,
    "Pack Chat must ignore Project Chat loading");
  context.packScreen = false;
  context.welcomeSetupOpen = true;
  api.render();
  assert.equal(updates.get(microphone)?.disabled, true,
    "Project Chat must stay disabled while its state loads");
  context.welcomeChatLoading = false;
  context.welcomeSetupOpen = false;
  context.packScreen = false;

  state.phase = "preparing";
  state.preparation = "loading";
  controller.sendBlocked = true;
  api.render();
  assert.equal(updates.get(microphone)?.icon, "dismiss");
  assert.equal(updates.get(microphone)?.children, "Cancel loading");
  assert.equal(updates.get(microphone)?.ariaLabel, "Cancel loading");
  assert.equal(updates.get(microphone)?.disabled, false);
  assert.equal(microphone.dataset.voiceAction, "cancel-loading");
  state.phase = "recording";
  delete state.preparation;
  api.render();
  assert.equal(updates.get(microphone)?.icon, "stop");
  assert.equal(updates.get(microphone)?.children, "Stop");
  assert.equal(updates.get(microphone)?.ariaLabel, "Stop dictation");
  assert.equal(updates.get(microphone)?.tooltip, "Stop dictation");
  assert.equal(context.chatVoiceStatus.textContent, "Recording. Select Stop when finished.");

  state.phase = "error";
  state.error = "cleanup-failed";
  controller.sendBlocked = false;
  api.beginVoiceDownload();
  api.render();
  assert.equal(context.voiceModelInstallMessage, "Voice cleanup failed. Close and reopen Demo Creator, then try again.");
  assert.equal(cancel.hidden, true);
  controller.sendBlocked = true;
  api.beginVoiceDownload();
  api.render();
  assert.equal(context.voiceModelInstallMessage, "Voice cleanup failed. Close Settings and select Retry cleanup in Chat.");
  assert.equal(cancel.hidden, false);
});

test("active voice input blocks Chat send and clear while preserving Stop", async () => {
  const source = await readFile(path.join("src", "renderer", "index.ts"), "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const send = file.statements.find((statement) =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === "sendCurrentChatRequest"
  );
  assert.ok(send && ts.isFunctionDeclaration(send));
  const calls: string[] = [];
  const controller = { sendBlocked: true };
  const context = {
    localVoiceController: controller,
    packScreen: false,
    packIntakeRequestActive: false,
    packChatRequestActive: false,
    chatRequestActive: false,
    welcomeRequestActive: false,
    home: true,
    chatMessageInput: { value: "draft live words" },
    isClearChatCommand: (value: string) => value === "/clear",
    parsePackSlashCommand: () => null,
    isHomeDestination: () => context.home,
    clearCurrentChat: async () => { calls.push("clear"); },
    preparePackChatMessage: async () => { calls.push("prepare-pack"); },
    stopPackIntakeRequest: async () => { calls.push("stop-intake"); },
    stopPackChatRequest: async () => { calls.push("stop-pack"); },
    stopChatRequest: async () => { calls.push("stop-chat"); },
    sendWelcomeChatMessage: async () => { calls.push("welcome"); },
    sendM1dReviewedPage: async () => { calls.push("page"); },
    sendChatRequest: async () => { calls.push("chat"); },
    setNotice: (message: string) => { calls.push(message); },
    renderChatPanel: () => { calls.push("render"); },
    m1dPageEvidence: { requestId: "page" },
    m1dPageReview: { maySend: true },
    m1dPageReviewDirty: false
  };
  runInNewContext(ts.transpileModule(
    `${send.getText(file)}\nglobalThis.send = sendCurrentChatRequest;`,
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }
  ).outputText, context);
  const run = (context as typeof context & { send(): Promise<void> }).send;

  for (const mode of ["home", "clear", "project", "pack"] as const) {
    context.home = mode === "home" || mode === "clear";
    context.packScreen = mode === "pack";
    context.chatMessageInput.value = mode === "clear" ? "/clear" : "draft live words";
    await run();
    assert.deepEqual(calls.splice(0), ["Stop local voice input before you send.", "render"], mode);
  }

  context.packScreen = false;
  context.chatRequestActive = true;
  await run();
  assert.deepEqual(calls.splice(0), ["stop-chat"]);
  context.chatRequestActive = false;
  context.home = true;
  context.welcomeRequestActive = true;
  await run();
  assert.deepEqual(calls.splice(0), ["welcome"]);
  context.welcomeRequestActive = false;
  context.packScreen = true;
  context.packChatRequestActive = true;
  await run();
  assert.deepEqual(calls.splice(0), ["stop-pack"]);
  context.packChatRequestActive = false;
  context.packScreen = false;
  controller.sendBlocked = false;
  await run();
  assert.deepEqual(calls, ["welcome"]);

  const render = file.statements.find((statement) =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === "renderChatPanel"
  );
  assert.ok(render && ts.isFunctionDeclaration(render) && render.body);
  const welcome = render.body.statements.find((statement) =>
    ts.isIfStatement(statement) && statement.expression.getText(file) === "isWelcome"
  );
  assert.ok(welcome && ts.isIfStatement(welcome) && ts.isBlock(welcome.thenStatement));
  const availability = welcome.thenStatement.statements.find((statement) =>
    ts.isVariableStatement(statement) && statement.declarationList.declarations.some(
      (declaration) => declaration.name.getText(file) === "canSend"
    )
  );
  const update = welcome.thenStatement.statements.find((statement) =>
    ts.isExpressionStatement(statement) && ts.isCallExpression(statement.expression) &&
    statement.expression.expression.getText(file) === "updateFluentButton"
  );
  assert.ok(availability && update);
  let sendButton: Record<string, unknown> = {};
  const welcomeContext = {
    localVoiceController: controller,
    isClearChatCommand: context.isClearChatCommand,
    parsePackSlashCommand: () => null,
    chatMessageInput: context.chatMessageInput,
    welcomeChatLoading: false, welcomeChatContextId: "home", welcomeChatLoadError: "",
    welcomeSetupContinuationInFlight: false, welcomeMetadataNeedsRetry: false,
    welcomeChatState: { draft: "draft live words", creationAttempt: null },
    welcomeRequestActive: false, welcomeStopping: false, welcomeProposal: null,
    copilotReady: true, selectedModelId: "model",
    updateFluentButton: (_button: unknown, options: Record<string, unknown>) => { sendButton = options; }
  };
  runInNewContext(ts.transpileModule(
    `function renderSend() { ${availability.getText(file)} const sendButton = {}; ${update.getText(file)} }
     globalThis.renderSend = renderSend;`,
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }
  ).outputText, welcomeContext);
  const renderSend = (welcomeContext as typeof welcomeContext & { renderSend(): void }).renderSend;
  controller.sendBlocked = true;
  renderSend();
  assert.equal(sendButton.disabled, true);
  assert.equal(sendButton.tooltip, "Stop local voice input before sending");
  welcomeContext.welcomeRequestActive = true;
  renderSend();
  assert.equal(sendButton.disabled, false);
  assert.equal(sendButton.ariaLabel, "Stop response");
  assert.equal(sendButton.icon, "stop");
  welcomeContext.welcomeRequestActive = false;
  controller.sendBlocked = false;
  renderSend();
  assert.equal(sendButton.disabled, false);

  const storyUpdate = render.body.statements.find((statement) =>
    ts.isExpressionStatement(statement) && ts.isCallExpression(statement.expression) &&
    statement.expression.expression.getText(file) === "updateFluentButton" &&
    statement.getText(file).includes("chatRequestActive")
  );
  assert.ok(storyUpdate);
  const storyContext = {
    chatRequestActive: true,
    canSend: false,
    getSendDisabledReason: () => "",
    updateFluentButton: (_button: unknown, options: Record<string, unknown>) => { sendButton = options; }
  };
  runInNewContext(ts.transpileModule(
    `function renderStorySend() { const sendButton = {}; ${storyUpdate.getText(file)} }
     globalThis.renderStorySend = renderStorySend;`,
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }
  ).outputText, storyContext);
  (storyContext as typeof storyContext & { renderStorySend(): void }).renderStorySend();
  assert.equal(sendButton.disabled, false);
  assert.equal(sendButton.icon, "stop");
  assert.equal(sendButton.ariaLabel, "Stop response");

  const reviewedPage = file.statements.find((statement) =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === "sendM1dReviewedPage"
  );
  assert.ok(reviewedPage && ts.isFunctionDeclaration(reviewedPage));
  calls.length = 0;
  const pageContext = {
    localVoiceController: controller,
    setNotice: context.setNotice,
    renderChatPanel: context.renderChatPanel,
    runM1dBrowserOperation: async () => { calls.push("reviewed-page"); }
  };
  runInNewContext(ts.transpileModule(
    `${reviewedPage.getText(file)}\nglobalThis.sendPage = sendM1dReviewedPage;`,
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }
  ).outputText, pageContext);
  const sendPage = (pageContext as typeof pageContext & { sendPage(): Promise<void> }).sendPage;
  controller.sendBlocked = true;
  await sendPage();
  assert.deepEqual(calls.splice(0), ["Stop local voice input before you send.", "render"]);
  controller.sendBlocked = false;
  await sendPage();
  assert.deepEqual(calls, ["reviewed-page"]);
});

test("the real composer preserves mentions and aligns voice status", async (t) => {
  const edge = path.join(
    process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)",
    "Microsoft", "Edge", "Application", "msedge.exe"
  );
  if (process.platform !== "win32" || !(await access(edge).then(() => true, () => false))) {
    t.skip("Microsoft Edge is not available.");
    return;
  }
  const source = await readFile(path.join("src", "renderer", "index.ts"), "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const variables = new Set([
    "chatMentions", "voiceMentionState", "voiceTextEdit", "composerValueBeforeInput",
    "composerDraftRevision", "composerSelectionRevision", "chatImeComposing", "lastComposerSelection",
    "localVoiceController", "voiceComposerPort"
  ]);
  const functions = new Set([
    "cancelVoiceBeforeComposerSwitch", "markComposerDraftChange", "voiceComposerContextId",
    "recordComposerSelection", "updateMentionRanges", "restoreVoiceMentions", "getChatSelection"
  ]);
  const declarations = file.statements.filter((statement) =>
    (ts.isVariableStatement(statement) && statement.declarationList.declarations.some(
      (declaration) => variables.has(declaration.name.getText(file))
    )) || (ts.isFunctionDeclaration(statement) && Boolean(statement.name && functions.has(statement.name.text)))
  );
  const listeners = file.statements.filter((statement) =>
    ts.isExpressionStatement(statement) && ts.isCallExpression(statement.expression) &&
    ((statement.expression.expression.getText(file) === "chatMessageInput.addEventListener" &&
      ['"input"', '"select"', '"compositionstart"', '"compositionend"'].includes(
        statement.expression.arguments[0]?.getText(file) ?? ""
      )) || (statement.expression.expression.getText(file) === "document.addEventListener" &&
        statement.expression.arguments[0]?.getText(file) === '"selectionchange"'))
  );
  assert.equal(declarations.length, variables.size + functions.size);
  assert.equal(listeners.length, 5);
  const bundle = await build({
    entryPoints: [path.join("src", "renderer", "voice-controller.ts")],
    bundle: true, write: false, platform: "browser", format: "iife", globalName: "VoiceFixture"
  });
  const fluentBundle = await build({
    stdin: {
      contents: `export * from ${JSON.stringify(path.resolve("src", "renderer", "fluent.ts"))};
        export { createVoiceSettingsLayout, formatVoiceShortcut } from
          ${JSON.stringify(path.resolve("src", "renderer", "voice-settings.ts"))};`,
      resolveDir: process.cwd(),
      loader: "ts"
    },
    bundle: true, write: false, platform: "browser", format: "iife", globalName: "FluentFixture"
  });
  const program = ts.transpileModule(`
    const chatMessageInput = document.querySelector("#chat-message");
    let project = { id: "p", editions: [{ id: "edition-a" }, { id: "edition-b" }], references: [] };
    let packScreen = false, packChatWorkspaceSnapshot = null, chatSelectedEditionId = "edition-b";
    let chatSessionScopeOverride = null, selectedResourceContent = new Set(), selectedModelId = "";
    let chatCommandPickerDismissed = false, mentionPickerCount = 0, voiceModelDownloadPending = false, notice = "";
    function isHomeDestination() { return false; }
    function isDirectorChatComposer() { return false; }
    function resizeChatComposer() {}
    function openMentionPicker() { mentionPickerCount++; }
    function setNotice(message) { notice = message; }
    function renderChatPanel() { if (localVoiceController) void localVoiceController.onTargetChanged(); }
    ${declarations.map((statement) => statement.getText(file)).join("\n")}
    ${listeners.map((statement) => statement.getText(file)).join("\n")}
    let receive, cancelCount = 0, finalText = "final words";
    const identity = { schemaVersion: 1, jobId: "00000000-0000-4000-8000-000000000001", generation: 1 };
    const api = {
      onDictationChanged(listener) { receive = listener; return () => {}; },
      async startDictation() { return { ...identity, kind: "started" }; },
      async cancelDictation() { cancelCount++; return { ...identity, kind: "cancelled" }; },
      async finishDictationInput() { return { ...identity, kind: "transcript", text: finalText }; }
    };
    const capture = { async start() { return { async stopAndRelease() {}, async cancelAndRelease() {} }; } };
    localVoiceController = new VoiceFixture.LocalVoiceController(api, capture, voiceComposerPort, renderChatPanel);
    globalThis.fixture = {
      setup() {
        chatMessageInput.value = "Ask @Marketing today";
        composerValueBeforeInput = chatMessageInput.value;
        chatMentions.push({ kind: "edition", editionId: "edition-a", label: "Marketing", start: 4, end: 14 });
        this.select();
      },
      plainDraft() {
        chatMessageInput.value = "Say ";
        composerValueBeforeInput = chatMessageInput.value;
        chatMessageInput.focus();
        chatMessageInput.setSelectionRange(4, 4);
        recordComposerSelection();
      },
      select() { chatMessageInput.focus(); chatMessageInput.setSelectionRange(4, 14); recordComposerSelection(); },
      start() { return localVoiceController.start(); },
      update(text) { receive({ ...identity, phase: "transcript", text }); },
      cancel() { return localVoiceController.cancel(); },
      stop() { return localVoiceController.stop(); },
      switchComposer() { return cancelVoiceBeforeComposerSwitch(); },
      composeStart() { chatMessageInput.dispatchEvent(new CompositionEvent("compositionstart")); },
      composeEnd() { chatMessageInput.dispatchEvent(new CompositionEvent("compositionend")); },
      blocked() { return localVoiceController.sendBlocked; },
      notice() { return notice; },
      state() {
        return { text: chatMessageInput.value, scope: voiceComposerPort.snapshot().editionIds,
          mentions: chatMentions.map((mention) => mention.label), phase: localVoiceController.state.phase,
          cancelCount, mentionPickerCount };
      }
    };
  `, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
  const profile = (await makeTestDirectory(undefined, "voice-dom-")).path;
  await mkdir(path.dirname(profile), { recursive: true });
  await mkdir(profile);
  try {
    const browser = await chromium.launchPersistentContext(profile, {
      executablePath: edge, headless: true,
      env: { ...process.env, TEMP: profile, TMP: profile },
      args: [
        "--disable-background-networking", "--disable-component-update", "--disable-sync",
        "--no-first-run", "--no-default-browser-check", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost"
      ]
    });
    try {
      const page = browser.pages()[0] ?? await browser.newPage();
      await page.setContent('<textarea id="chat-message"></textarea>');
      await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
      await page.addScriptTag({ content: program });
      const run = (script: string) => page.evaluate((code) => eval(code) as unknown, script);
      await run("fixture.setup(); fixture.start()");
      await run('fixture.update("live");');
      await run('fixture.update("live words");');
      assert.deepEqual(await run("fixture.state()"), {
        text: "Ask live words today", scope: ["edition-a"], mentions: [], phase: "preparing",
        cancelCount: 0, mentionPickerCount: 0
      });
      await run("fixture.cancel()");
      assert.deepEqual(await run("fixture.state()"), {
        text: "Ask @Marketing today", scope: ["edition-a"], mentions: ["Marketing"], phase: "cancelled",
        cancelCount: 1, mentionPickerCount: 0
      });
      await run("fixture.select(); fixture.start()");
      await run('fixture.update("live"); fixture.switchComposer();');
      assert.deepEqual(await run("fixture.state()"), {
        text: "Ask @Marketing today", scope: ["edition-a"], mentions: ["Marketing"], phase: "cancelled",
        cancelCount: 2, mentionPickerCount: 0
      });
      await run("fixture.select(); fixture.start()");
      await run('fixture.update("live");');
      await run("fixture.stop()");
      assert.deepEqual(await run("fixture.state()"), {
        text: "Ask final words today", scope: ["edition-b"], mentions: [], phase: "idle",
        cancelCount: 2, mentionPickerCount: 0
      });
      await run("fixture.plainDraft(); fixture.start()");
      await run('fixture.update("@");');
      assert.deepEqual(await run("fixture.state()"), {
        text: "Say @", scope: ["edition-b"], mentions: [], phase: "preparing", cancelCount: 2, mentionPickerCount: 0
      });
      await run("fixture.cancel()");

      await run("fixture.start();");
      await run('fixture.update("live"); fixture.composeStart();');
      assert.equal(await run("fixture.switchComposer()"), false);
      assert.equal(await run("fixture.notice()"), "Finish typing before switching chats.");
      await run("fixture.cancel()");
      assert.equal(await run("fixture.blocked()"), true);
      assert.equal(await run("fixture.switchComposer()"), false);
      assert.equal((await run("fixture.state()") as { text: string }).text, "Say live");
      await run("fixture.composeEnd()");
      assert.equal(await run("fixture.blocked()"), false);
      assert.equal((await run("fixture.state()") as { text: string }).text, "Say ");
      assert.equal(await run("fixture.switchComposer()"), true);

      const form = source.match(/<form id="chat-form"[\s\S]*?<\/form>/u)?.[0];
      assert.ok(form);
      const styles = await readFile(path.join("src", "renderer", "styles.css"), "utf8");
      await page.setContent(`<div class="chat-panel" style="width: 420px">${form}</div>`);
      await page.addStyleTag({ content: styles });
      await page.addScriptTag({ content: fluentBundle.outputFiles[0]!.text });
      const geometry = await run(`(() => {
        const panel = document.querySelector(".chat-panel");
        panel.style.cssText += ";--size40:4px;--size80:8px;--size120:12px;--size320:32px;--fontSizeCaption:12px;--lineHeightCaption:16px";
        for (const [id, label, icon] of [
          ["chat-microphone", "Dictate", "microphone"],
          ["chat-voice-cancel", "Cancel voice input", "dismiss"]
        ]) {
          const original = document.getElementById(id);
          const host = FluentFixture.fluentButton("", {
            id, title: label, type: "button", className: original.className,
            appearance: "secondary", size: "small"
          }, icon);
          original.replaceWith(host);
        }
        const microphone = document.getElementById("chat-microphone");
        const cancel = document.getElementById("chat-voice-cancel");
        const row = document.querySelector(".chat-voice-status-row");
        const status = document.getElementById("chat-voice-status");
        const toolbar = document.querySelector(".chat-composer-toolbar");
        const before = microphone.getBoundingClientRect();
        FluentFixture.updateFluentButton(microphone, {
          icon: "microphone", disabled: true, ariaLabel: "Dictate", tooltip: "Dictate", children: ""
        });
        FluentFixture.updateFluentButton(cancel, {
          icon: "dismiss", ariaLabel: "Cancel download", tooltip: "Cancel download", children: "Cancel download"
        });
        cancel.dataset.voiceAction = "cancel-download";
        row.hidden = false;
        status.hidden = false;
        status.textContent = "Downloading the speech model: 0%.";
        const first = {
          microphone: microphone.getBoundingClientRect().toJSON(),
          toolbar: toolbar.getBoundingClientRect().toJSON(),
          status: status.getBoundingClientRect().toJSON(),
          cancel: cancel.getBoundingClientRect().toJSON()
        };
        status.textContent = "Downloading the speech model: 100%.";
        const last = {
          status: status.getBoundingClientRect().toJSON(),
          cancel: cancel.getBoundingClientRect().toJSON()
        };
        status.textContent = "A long voice status ".repeat(20);
        return {
          before: before.toJSON(), first, last,
          truncated: status.scrollWidth > status.clientWidth,
          overflow: getComputedStyle(status).textOverflow,
          wrapping: getComputedStyle(status).whiteSpace
        };
      })()`) as {
        before: DOMRect;
        first: { microphone: DOMRect; toolbar: DOMRect; status: DOMRect; cancel: DOMRect };
        last: { status: DOMRect; cancel: DOMRect };
        truncated: boolean; overflow: string; wrapping: string;
      };
      assert.equal(geometry.first.microphone.width, 32);
      assert.equal(geometry.first.microphone.x, geometry.before.x);
      assert.equal(geometry.first.status.x, geometry.first.toolbar.x);
      assert.equal(geometry.first.status.width, geometry.last.status.width);
      assert.equal(geometry.first.cancel.x, geometry.last.cancel.x);
      assert.ok(Math.abs(
        geometry.first.status.y + geometry.first.status.height / 2 -
        geometry.first.cancel.y - geometry.first.cancel.height / 2
      ) < 1);
      assert.equal(geometry.truncated, true);
      assert.equal(geometry.overflow, "ellipsis");
      assert.equal(geometry.wrapping, "nowrap");

      const requiredFunctions = [
        "voiceControllerStatusText", "renderVoiceSettingsControlsUi", "renderVoiceControllerUi",
        "startChatDictation", "cancelVoiceModelDownload"
      ].map((name) => {
        const declaration = file.statements.find((statement) =>
          ts.isFunctionDeclaration(statement) && statement.name?.text === name
        );
        assert.ok(declaration, `Missing ${name}.`);
        return declaration.getText(file);
      });
      const clickListeners = ["chatVoiceDownloadButton", "chatVoiceCancelButton"].map((name) => {
        const listener = file.statements.find((statement) =>
          ts.isExpressionStatement(statement) && ts.isCallExpression(statement.expression) &&
          statement.expression.expression.getText(file) === `${name}.addEventListener` &&
          statement.expression.arguments[0]?.getText(file) === '"click"'
        );
        assert.ok(listener, `Missing ${name} click handler.`);
        return listener.getText(file);
      });
      await page.setContent(form);
      await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
      await page.addScriptTag({ content: fluentBundle.outputFiles[0]!.text });
      const downloadProgram = ts.transpileModule(`(() => {
        const chatMessageInput = document.querySelector("#chat-message");
        chatMessageInput.value = "Keep this draft.";
        const actions = document.createElement("div");
        actions.innerHTML = ["zip", "folder", "cancel", "retry"].map(
          (name) => '<button id="settings-local-voice-' +
            (name === "retry" ? "retry" : "install-" + name) + '"></button>'
        ).join("");
        const element = () => document.createElement("p");
        const elements = {
          status: element(), engine: element(), model: element(), verification: element(),
          policy: element(), destination: element(), licenseNotes: element(),
          installStatus: element(), actions, details: document.createElement("details")
        };
        const voiceSettingsControls = FluentFixture.createVoiceSettingsLayout(elements);
        document.body.append(voiceSettingsControls.element);
        for (const [id, label, icon] of [
          ["chat-microphone", "Dictate", "microphone"],
          ["chat-voice-cancel", "Cancel voice input", "dismiss"]
        ]) {
          const original = document.getElementById(id);
          const host = FluentFixture.fluentButton("", {
            id, title: label, type: "button", className: original.className,
            appearance: "secondary", size: "small"
          }, icon);
          original.replaceWith(host);
        }
        const chatMicrophone = document.getElementById("chat-microphone");
        const chatVoiceCancelButton = document.getElementById("chat-voice-cancel");
        const chatVoiceStatus = document.getElementById("chat-voice-status");
        const chatVoiceStatusRow = document.querySelector(".chat-voice-status-row");
        const chatVoiceAnnouncement = document.getElementById("chat-voice-announcement");
        const chatVoiceReview = document.getElementById("chat-voice-review");
        const chatVoiceTranscript = document.getElementById("chat-voice-transcript");
        const chatVoiceInsertButton = document.getElementById("chat-voice-insert");
        const chatVoiceDiscardButton = document.getElementById("chat-voice-discard");
        const chatVoiceDownloadButton = voiceSettingsControls.downloadButton;
        const chatVoiceDownloadCancelButton = voiceSettingsControls.cancelDownloadButton;
        const voiceInstallSettingsStatus = elements.installStatus;
        const updateFluentButton = FluentFixture.updateFluentButton;
        const formatVoiceShortcut = FluentFixture.formatVoiceShortcut;
        const voicePreferences = {
          selectedModel: voiceSettingsControls.modelRadio.value, deviceId: "", pushToTalk: false,
          shortcut: { key: " ", ctrl: true, alt: false, shift: true, meta: false }
        };
        let voiceModelDownloadPending = false, voiceModelDownloadSucceeded = false;
        let voiceModelDownloadSuccessTimer = null, voiceModelInstallMessage = "", voiceModelInstallPending = false;
        let voiceSetupAttemptPending = false, localVoiceModelInstalled = false;
        let voiceAnnouncementPhase = "", voiceAnnouncementTimer = null, voiceAnnouncedProgress = -1;
        let voiceMicrophoneTestPending = false, voiceDeviceNote = "", voiceShortcutRecording = false;
        let voiceInputDevices = [], chatRequestActive = false, chatBusy = false;
        let packChatRequestActive = false, packChatBusy = false;
        let welcomeRequestActive = false, welcomeStopping = false, welcomeChatLoading = false;
        let directorSendPending = false;
        let localVoiceController, receive, generation = 0, cancels = 0, captures = 0;
        const starts = [];
        const identity = () => ({
          schemaVersion: 1, jobId: "00000000-0000-4000-8000-000000000001", generation
        });
        const api = {
          onDictationChanged(listener) { receive = listener; return () => {}; },
          async startDictation(request) { starts.push(request); generation++; return { ...identity(), kind: "started" }; },
          async cancelDictation() { cancels++; return { ...identity(), kind: "cancelled" }; }
        };
        const composer = {
          snapshot() { return { projectId: null, editionIds: [], contextId: "home",
            text: chatMessageInput.value, draftRevision: 0, selectionRevision: 0,
            selectionStart: 0, selectionEnd: 0, composing: false }; },
          insertPlainText() { throw new Error("A download must not edit the draft."); },
          focus() {}
        };
        const voiceComposerPort = composer;
        const capture = { async start() { captures++; throw new Error("A download must not start capture."); } };
        function invalidateVoiceSetupStatus() {}
        function isDirectorChatComposer() { return false; }
        function isProjectChatComposer() { return false; }
        function setNotice() {}
        function run(callback) { return Promise.resolve().then(callback); }
        function renderChatPanel() { renderVoiceControllerUi(); }
        ${requiredFunctions.join("\n")}
        localVoiceController = new VoiceFixture.LocalVoiceController(api, capture, composer, renderChatPanel);
        const originalButton = chatVoiceDownloadButton.querySelector("button");
        ${clickListeners.join("\n")}
        renderChatPanel();
        globalThis.downloadFixture = {
          buttonSurvived() { return originalButton === document.querySelector("#settings-local-voice-download"); },
          state() { return { starts, cancels, captures, phase: localVoiceController.state.phase }; },
          update(phase, extra = {}) { receive({ ...identity(), phase, ...extra }); },
          showSettings(show) { voiceSettingsControls.element.hidden = !show; }
        };
      })();`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
      await page.addScriptTag({ content: downloadProgram });
      assert.equal(await run("downloadFixture.buttonSurvived()"), true);
      await run('document.querySelector("#settings-local-voice-download").click()');
      assert.equal((await run("downloadFixture.state()") as { starts: unknown[] }).starts.length, 0);
      await page.locator("#settings-local-voice-download").click();
      await page.waitForFunction("downloadFixture.state().starts.length === 1");
      const download = await run("downloadFixture.state()") as {
        starts: Array<{ allowDownload: boolean; downloadOnly: boolean }>; captures: number;
      };
      assert.equal(download.starts[0]?.allowDownload, true);
      assert.equal(download.starts[0]?.downloadOnly, true);
      assert.equal(download.captures, 0);
      await run('downloadFixture.update("downloading", { progress: 35 })');
      assert.equal(await page.locator("#chat-voice-status").textContent(), "Downloading the speech model: 35%.");
      assert.equal(await page.locator("#chat-microphone").isDisabled(), true);
      assert.equal(await page.locator("#chat-microphone").getAttribute("data-voice-action"), null);
      const chatCancels = page.locator("#chat-form").getByRole("button", { name: /^Cancel (download|loading)$/ });
      assert.equal(await chatCancels.count(), 1);
      assert.equal(await chatCancels.getAttribute("id"), "chat-voice-cancel");
      await run("downloadFixture.showSettings(false)");
      await page.locator("#chat-voice-cancel").click();
      await page.waitForFunction('downloadFixture.state().phase === "cancelled"');
      assert.equal((await run("downloadFixture.state()") as { cancels: number }).cancels, 1);
      assert.equal(await page.locator("#chat-message").inputValue(), "Keep this draft.");
      await run("downloadFixture.showSettings(true)");
      await page.locator("#settings-local-voice-download").click();
      await page.waitForFunction("downloadFixture.state().starts.length === 2");
      await run('downloadFixture.update("error", { code: "network", message: "Connection failed." })');
      await page.waitForFunction('downloadFixture.state().phase === "error"');
      assert.match(await page.locator("#chat-voice-status").textContent() ?? "", /Check your connection/);

      const originalBundle = fluentBundle.outputFiles[0]!.text;
      const mutant = originalBundle.replace('title: "Download Nemotron 3.5 (Multilingual)"', "");
      assert.notEqual(mutant, originalBundle);
      const mutationPage = await browser.newPage();
      try {
        await mutationPage.setContent(form);
        await mutationPage.addScriptTag({ content: bundle.outputFiles[0]!.text });
        await mutationPage.addScriptTag({ content: mutant });
        await mutationPage.addScriptTag({ content: downloadProgram });
        assert.equal(await mutationPage.evaluate("downloadFixture.buttonSurvived()"), false);
        await mutationPage.locator(".voice-model-row button").click();
        assert.equal(await mutationPage.evaluate("downloadFixture.state().starts.length"), 0);
      } finally {
        await mutationPage.close();
      }
    } finally {
      await browser.close();
    }
  } finally {
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("the chat cancel control cancels only a trusted active download", async () => {
  const source = await readFile(path.join("src", "renderer", "index.ts"), "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const listener = file.statements.find((statement) =>
    ts.isExpressionStatement(statement) && ts.isCallExpression(statement.expression) &&
    statement.expression.expression.getText(file) === "chatVoiceCancelButton.addEventListener" &&
    statement.expression.arguments[0]?.getText(file) === '"click"'
  );
  assert.ok(listener && ts.isExpressionStatement(listener) && ts.isCallExpression(listener.expression));
  const handler = listener.expression.arguments[1];
  assert.ok(handler && ts.isArrowFunction(handler));
  const cancel = file.statements.find((statement) =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === "cancelVoiceModelDownload"
  );
  assert.ok(cancel && ts.isFunctionDeclaration(cancel));
  let cancelCalls = 0;
  let retryCalls = 0;
  let renders = 0;
  let pending: Promise<void> = Promise.resolve();
  const context = {
    voiceModelDownloadPending: true,
    localVoiceController: {
      state: { error: "" },
      cancel: async () => { cancelCalls += 1; },
      retryCleanup: async () => { retryCalls += 1; return true; }
    },
    voiceModelInstallMessage: "",
    run: (callback: () => void | Promise<void>) => { pending = Promise.resolve().then(callback); },
    renderChatPanel: () => { renders += 1; }
  };
  const javascript = ts.transpileModule(
    `${cancel.getText(file)}\nglobalThis.cancelDownload = ${handler.getText(file)};`,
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
  context.voiceModelDownloadPending = false;
  context.localVoiceController.state.error = "cleanup-failed";
  api.cancelDownload({ isTrusted: true });
  await pending;
  assert.equal(retryCalls, 1);
  context.localVoiceController.state.error = "";
  api.cancelDownload({ isTrusted: true });
  await pending;
  assert.equal(cancelCalls, 2);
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
  assert.equal(api.status(), "Loading the speech model timed out. Try again.");
  delete state.detail;
  assert.equal(api.status(), "Local voice input timed out. Try again.");
  state.error = "engine-failed";
  assert.equal(api.status(), "Local voice input failed. Try again.");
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
  const statusRow = styles.match(/\.chat-voice-status-row\s*\{([^}]*)\}/u)?.[1] ?? "";
  const status = styles.match(/#chat-voice-status\s*\{([^}]*)\}/u)?.[1] ?? "";
  assert.match(statusRow, /align-items:\s*center/u);
  assert.match(statusRow, /padding-inline:\s*calc\(var\(--size120\)\s*\+\s*1px\)/u);
  assert.match(status, /flex:\s*1/u);
  assert.match(status, /min-width:\s*0/u);
  assert.match(status, /font-variant-numeric:\s*tabular-nums/u);
  assert.match(status, /overflow:\s*hidden/u);
  assert.match(status, /text-overflow:\s*ellipsis/u);
  assert.match(status, /white-space:\s*nowrap/u);
  assert.match(styles, /@container chat \(inline-size <= 460px\)[\s\S]*?\.chat-voice-status-row\s*\{[^}]*padding-inline:\s*calc\(var\(--size80\)\s*\+\s*1px\)/u);
  assert.doesNotMatch(styles, /#chat-microphone\[data-voice-phase=/);
  assert.doesNotMatch(renderer, /Select the microphone to cancel/);
  assert.doesNotMatch(renderer, /Demo Creator downloads it/);
  assert.doesNotMatch(renderer, /id="chat-voice-inline-download"/);
});
