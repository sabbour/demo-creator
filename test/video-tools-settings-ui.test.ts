import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { VideoRegular } from "@fluentui/react-icons";
import * as ts from "typescript";

type Listener = (...args: unknown[]) => void;
type TestContext = Record<string, unknown>;
type TestFunction = (...args: unknown[]) => unknown;

class MockElement {
  readonly children: MockElement[] = [];
  readonly attributes = new Map<string, string>();
  readonly listeners = new Map<string, Listener>();
  readonly style: Record<string, string> = {};
  className = "";
  disabled = false;
  hidden = false;
  id = "";
  open = false;
  textContent = "";
  value = "";
  readOnly = false;
  parent: MockElement | null = null;
  onClick?: () => void;

  constructor(readonly tagName: string) {}

  get childNodes(): MockElement[] {
    return this.children;
  }

  append(...elements: MockElement[]): void {
    for (const element of elements) {
      if (element.parent) {
        const index = element.parent.children.indexOf(element);
        if (index >= 0) element.parent.children.splice(index, 1);
      }
      element.parent = this;
      this.children.push(element);
    }
  }

  replaceChildren(...elements: MockElement[]): void {
    for (const child of this.children) child.parent = null;
    this.children.length = 0;
    this.append(...elements);
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  addEventListener(name: string, listener: Listener): void {
    this.listeners.set(name, listener);
  }

  querySelector(selector: string): MockElement | null {
    return this.descendants().find((element) =>
      selector === "input" ? element.tagName === "input" : false
    ) ?? null;
  }

  contains(element: unknown): boolean {
    return element === this || this.descendants().includes(element as MockElement);
  }

  focus(): void {}

  descendants(): MockElement[] {
    return this.children.flatMap((child) => [child, ...child.descendants()]);
  }
}

function loadComponent(source: string, document: {
  activeElement: MockElement | null;
  createElement(tag: string): MockElement;
  getElementById(id: string): MockElement | null;
}): TestFunction {
  const file = ts.createSourceFile("video-tools-settings.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = file.statements.find((statement) =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === "videoToolsSettings"
  );
  assert.ok(declaration && ts.isFunctionDeclaration(declaration), "Expected videoToolsSettings.");
  const javascript = ts.transpileModule(declaration.getText().replace(/^export\s+/u, ""), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  const context: TestContext = {
    document,
    settingsSection: (title: string, description?: string) => {
      const section = document.createElement("section");
      section.className = "panel-section settings-subsection";
      section.append(document.createElement("h3"));
      section.children[0]!.textContent = title;
      if (description) {
        const copy = document.createElement("p");
        copy.textContent = description;
        section.append(copy);
      }
      return section;
    },
    settingsRow: (label: string, description?: string) => {
      const element = document.createElement("div");
      element.className = "settings-connection-row";
      const copy = document.createElement("div");
      copy.className = "settings-connection-copy";
      const heading = document.createElement("h4");
      heading.textContent = label;
      copy.append(heading);
      if (description) {
        const text = document.createElement("p");
        text.textContent = description;
        text.className = "settings-row-description";
        copy.append(text);
      }
      const controls = document.createElement("div");
      controls.className = "settings-row-control";
      element.append(copy, controls);
      return { element, copy, controls };
    },
    fluentText: (tag: string, value: string, className = "") => {
      const element = document.createElement(tag);
      element.textContent = value;
      element.className = className;
      return element;
    },
    fluentButton: (label: string, options: Record<string, unknown>) => {
      const button = document.createElement("button");
      button.textContent = label;
      button.id = String(options.id ?? "");
      button.disabled = Boolean(options.disabled);
      button.setAttribute("data-appearance", String(options.appearance));
      button.onClick = options.onClick as () => void;
      return button;
    },
    fluentInput: (props: Record<string, unknown>) => {
      const wrapper = document.createElement("span");
      const input = document.createElement("input");
      input.id = String(props.id ?? "");
      input.value = String(props.value ?? "");
      input.disabled = Boolean(props.disabled);
      input.readOnly = Boolean(props.readOnly);
      if (typeof props["aria-describedby"] === "string") {
        input.setAttribute("aria-describedby", props["aria-describedby"]);
      }
      wrapper.append(input);
      return wrapper;
    },
    fluentField: (label: string, control: MockElement) => {
      const field = document.createElement("label");
      field.textContent = label;
      field.append(control);
      return field;
    }
  };
  runInNewContext(`${javascript}\nglobalThis.__rendererFunction = videoToolsSettings;`, context);
  return context.__rendererFunction as TestFunction;
}

function allText(element: MockElement): string {
  return [element.textContent, ...element.children.map(allText)].filter(Boolean).join(" ");
}

function visibleText(element: MockElement): string {
  if (element.tagName === "details" && !element.open) {
    const summary = element.children.find((child) => child.tagName === "summary");
    return summary ? visibleText(summary) : "";
  }
  return [element.textContent, ...element.children.map(visibleText)].filter(Boolean).join(" ");
}

function findElement(
  root: MockElement,
  predicate: (element: MockElement) => boolean
): MockElement | undefined {
  return [root, ...root.descendants()].find(predicate);
}

function createDocument(): {
  document: {
    activeElement: MockElement | null;
    createElement(tag: string): MockElement;
    getElementById(id: string): MockElement | null;
  };
  elements: MockElement[];
} {
  const elements: MockElement[] = [];
  const document = {
    activeElement: null as MockElement | null,
    createElement(tag: string): MockElement {
      const element = new MockElement(tag);
      elements.push(element);
      return element;
    },
    getElementById(id: string): MockElement | null {
      return elements.find((element) => element.id === id) ?? null;
    }
  };
  return { document, elements };
}

test("video tools settings shows one status, two setup actions, and a help link without technical details", async () => {
  const source = await readFile(path.join(process.cwd(), "src", "renderer", "video-tools-settings.ts"), "utf8");
  const { document } = createDocument();
  const createSettings = loadComponent(source, document);
  const api = {
    browseVideoTools: async () => null,
    selectVideoTools: async () => ({
      state: "not-set-up", mode: null, configuredPath: null, discoveredPath: null, generation: 0,
      reason: "Not checked.", files: [], candidates: [], issues: [], attemptPath: null
    }),
    detectVideoTools: async () => ({ generation: 0, complete: true, candidates: [], issues: [] }),
    getVideoToolsStatus: async () => ({
      state: "not-set-up", mode: null, configuredPath: null, discoveredPath: null, generation: 0,
      reason: "Choose FFmpeg and its adjacent FFprobe before local video extraction.", files: [],
      candidates: [], issues: [], attemptPath: null
    }),
    recheckVideoTools: async () => ({
      state: "not-set-up", mode: null, configuredPath: null, discoveredPath: null, generation: 0,
      reason: "Choose automatic detection or save a manual pair before checking again.", files: [],
      candidates: [], issues: [], attemptPath: null
    }),
    useAutomaticVideoTools: async () => ({
      state: "not-found", mode: "automatic", configuredPath: null, discoveredPath: null, generation: 1,
      reason: "No supported decoder pair was found.", files: [], candidates: [], issues: [], attemptPath: null
    }),
    openVideoToolsDownloadGuide: async () => ({
      state: "downloading", mode: null, configuredPath: null, discoveredPath: null, generation: 0,
      reason: "Downloading is managed in your browser. Extract the archive.", files: [],
      candidates: [], issues: [], attemptPath: null
    })
  };
  const settings = createSettings(api) as { host: MockElement; refresh: () => Promise<void> };
  assert.match(visibleText(settings.host), /Not set up\./);
  await settings.refresh();
  assert.equal(
    findElement(settings.host, (element) => element.id === "video-tools-status")?.textContent,
    "Not set up."
  );
  const pathRow = findElement(settings.host, (element) => element.className === "settings-connection-row");
  assert.ok(pathRow, "Video tools use the shared Settings row.");
  assert.equal(pathRow.children[0]?.className, "settings-connection-copy");
  assert.equal(pathRow.children[1]?.className, "settings-row-control");
  assert.match(visibleText(settings.host), /FFmpeg setup/);
  assert.equal(findElement(settings.host, (element) => element.tagName === "details"), undefined);
  assert.match(visibleText(settings.host), /Needs ffmpeg\.exe and ffprobe\.exe in the same folder\./);
  assert.doesNotMatch(allText(settings.host), /SHA-256|GPL|WinGet|trust|license|Not checked/);

  const status = findElement(settings.host, (element) => element.id === "video-tools-status");
  assert.equal(status?.getAttribute("role"), "status");
  assert.equal(status?.getAttribute("aria-live"), "polite");
  const input = findElement(settings.host, (element) => element.id === "video-tools-path");
  assert.equal(input?.getAttribute("aria-describedby"), "video-tools-path-help");
  assert.equal(input?.readOnly, false);
  assert.deepEqual(settings.host.descendants().filter((element) => element.tagName === "button")
    .map((element) => element.textContent), ["Browse…", "Find automatically", "Check again", "Save"]);
  assert.equal(findElement(settings.host, (element) => element.id === "video-tools-browse")
    ?.getAttribute("data-appearance"), "primary");
  assert.ok(findElement(settings.host, (element) => element.tagName === "a" && element.textContent === "How to get FFmpeg"));
  assert.equal(findElement(settings.host, (element) => element.id === "video-tools-install-command")?.textContent,
    "winget install --id Gyan.FFmpeg -e --source winget");
});

test("video setup lets the author enter a path and explicitly checks saved tools", async () => {
  const source = await readFile(path.join(process.cwd(), "src", "renderer", "video-tools-settings.ts"), "utf8");
  const { document } = createDocument();
  const createSettings = loadComponent(source, document);
  const manualPath = "C:\\Tools\\ffmpeg.exe";
  const status = (state: string, configuredPath: string | null = null) => ({
    state, mode: configuredPath ? "manual" : null, configuredPath, discoveredPath: configuredPath,
    generation: 1, reason: "Choose a saved pair.", files: [], candidates: [], issues: [], attemptPath: null
  });
  const selected: string[] = [];
  let checks = 0;
  const settings = createSettings({
    getVideoToolsStatus: async () => status("not-set-up"),
    selectVideoTools: async (value: string) => { selected.push(value); return status("ready", value); },
    recheckVideoTools: async () => { checks++; return status("ready", manualPath); },
  }) as { host: MockElement };
  const save = findElement(settings.host, (element) => element.id === "video-tools-save");
  const input = findElement(settings.host, (element) => element.id === "video-tools-path");
  assert.ok(save && input);
  assert.equal(save.disabled, true);
  input.value = manualPath;
  input.listeners.get("input")?.();
  assert.equal(save.disabled, false);
  save.onClick?.();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(selected, [manualPath]);
  const check = findElement(settings.host, (element) => element.id === "video-tools-recheck");
  assert.ok(check?.onClick);
  check.onClick();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(checks, 1);
});

test("the help link opens the download guide and the video settings row uses Fluent VideoRegular", async () => {
  const componentSource = await readFile(path.join(process.cwd(), "src", "renderer", "video-tools-settings.ts"), "utf8");
  const rendererSource = await readFile(path.join(process.cwd(), "src", "renderer", "index.ts"), "utf8");
  const fluentSource = await readFile(path.join(process.cwd(), "src", "renderer", "fluent.ts"), "utf8");
  const { document } = createDocument();
  const createSettings = loadComponent(componentSource, document);
  let guideCalls = 0;
  const api = {
    browseVideoTools: async () => null,
    selectVideoTools: async () => ({
      state: "not-set-up", mode: null, configuredPath: null, discoveredPath: null, generation: 0,
      reason: "Not checked.", files: [], candidates: [], issues: [], attemptPath: null
    }),
    detectVideoTools: async () => ({ generation: 0, complete: true, candidates: [], issues: [] }),
    getVideoToolsStatus: async () => ({
      state: "not-set-up", mode: null, configuredPath: null, discoveredPath: null, generation: 0,
      reason: "Not checked.", files: [], candidates: [], issues: [], attemptPath: null
    }),
    recheckVideoTools: async () => ({
      state: "not-set-up", mode: null, configuredPath: null, discoveredPath: null, generation: 0,
      reason: "Not checked.", files: [], candidates: [], issues: [], attemptPath: null
    }),
    useAutomaticVideoTools: async () => ({
      state: "not-found", mode: "automatic", configuredPath: null, discoveredPath: null, generation: 1,
      reason: "No supported decoder pair was found.", files: [], candidates: [], issues: [], attemptPath: null
    }),
    openVideoToolsDownloadGuide: async () => {
      guideCalls++;
      return {
        state: "downloading", mode: null, configuredPath: null, discoveredPath: null, generation: 0,
        reason: "Downloading is managed in your browser. Extract the archive.", files: [],
        candidates: [], issues: [], attemptPath: null
      };
    }
  };
  const settings = createSettings(api) as { host: MockElement };
  const guideButton = findElement(settings.host, (element) =>
    element.tagName === "a" && element.textContent === "How to get FFmpeg"
  );
  const guideClick = guideButton?.listeners.get("click");
  assert.ok(guideClick);
  guideClick({ preventDefault() {} });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(guideCalls, 1);
  assert.equal(
    findElement(settings.host, (element) => element.id === "video-tools-status")?.textContent,
    "Not set up."
  );

  assert.match(rendererSource, /id="settings-category-video-icon" class="nav-icon" aria-hidden="true"/);
  assert.match(rendererSource, /\["settings-category-video-icon",\s*"video",\s*"nav-icon"\]/);
  const fluentFile = ts.createSourceFile("fluent.ts", fluentSource, ts.ScriptTarget.Latest, true);
  const iconDeclaration = fluentFile.statements.flatMap((statement) =>
    ts.isVariableStatement(statement) ? [...statement.declarationList.declarations] : []
  ).find((declaration) => ts.isIdentifier(declaration.name) && declaration.name.text === "fluentIcons");
  const iconMap = iconDeclaration?.initializer;
  assert.ok(iconMap && ts.isAsExpression(iconMap) && ts.isObjectLiteralExpression(iconMap.expression));
  const videoIcon = iconMap.expression.properties.find((property) =>
    ts.isPropertyAssignment(property) && ts.isIdentifier(property.name) && property.name.text === "video"
  );
  assert.ok(videoIcon && ts.isPropertyAssignment(videoIcon));
  assert.ok(ts.isIdentifier(videoIcon.initializer) && videoIcon.initializer.text === "VideoRegular");
  const markup = renderToStaticMarkup(React.createElement(VideoRegular, {
    className: "nav-icon",
    "aria-hidden": true
  }));
  assert.match(markup, /<svg/);
  assert.match(markup, /aria-hidden="true"/);
});

test("automatic candidates require an explicit choice and Find automatically runs again", async () => {
  const source = await readFile(path.join(process.cwd(), "src", "renderer", "video-tools-settings.ts"), "utf8");
  const { document } = createDocument();
  const createSettings = loadComponent(source, document);
  const candidate = {
    candidateId: "candidate-1",
    discoveredPath: "C:\\Local\\WinGet\\Links\\ffmpeg.exe",
    configuredPath: "C:\\Local\\WinGet\\Packages\\ffmpeg\\bin\\ffmpeg.exe",
    alias: true
  };
  let automaticChoices: unknown[] = [];
  let recheckCalls = 0, statusCalls = 0;
  const api = {
    browseVideoTools: async () => null,
    selectVideoTools: async () => ({
      state: "not-set-up", mode: null, configuredPath: null, discoveredPath: null, generation: 0,
      reason: "Not checked.", files: [], candidates: [], issues: [], attemptPath: null
    }),
    detectVideoTools: async () => ({ generation: 0, complete: true, candidates: [], issues: [] }),
    getVideoToolsStatus: async () => {
      statusCalls++;
      return {
        state: "not-set-up", mode: null, configuredPath: null, discoveredPath: null, generation: 0,
        reason: "Not checked.", files: [], candidates: [], issues: [], attemptPath: null
      };
    },
    recheckVideoTools: async () => {
      recheckCalls++;
      return {
        state: "needs-check", mode: "automatic", configuredPath: candidate.configuredPath,
        discoveredPath: candidate.discoveredPath, generation: 6, reason: "Pair checked again.",
        files: [], candidates: [], issues: [], attemptPath: null
      };
    },
    useAutomaticVideoTools: async (choice: unknown) => {
      automaticChoices.push(choice);
      if (automaticChoices.length === 1) {
        return {
          state: "choice-needed", mode: "automatic", configuredPath: null, discoveredPath: null,
          generation: 4, reason: "Choose a discovered pair.", files: [], candidates: [candidate],
          issues: [], attemptPath: null
        };
      }
      return {
        state: "ready", mode: "automatic", configuredPath: candidate.configuredPath,
        discoveredPath: candidate.discoveredPath, generation: 5, reason: "Pair verified.",
        files: [], candidates: [], issues: [], attemptPath: null
      };
    },
    openVideoToolsDownloadGuide: async () => ({
      state: "downloading", mode: null, configuredPath: null, discoveredPath: null, generation: 0,
      reason: "Instructions opened.", files: [], candidates: [], issues: [], attemptPath: null
    })
  };
  const settings = createSettings(api) as { host: MockElement };
  const click = async (label: string) => {
    const button = findElement(settings.host, (element) =>
      element.tagName === "button" && element.textContent === label
    );
    assert.ok(button?.onClick, `Expected ${label} action.`);
    button.onClick();
    await new Promise<void>((resolve) => setImmediate(resolve));
  };
  await click("Find automatically");
  assert.equal(JSON.stringify(automaticChoices[0]), "{}");
  await click("Choose and verify");
  assert.equal(JSON.stringify(automaticChoices[1]), JSON.stringify({
    candidateId: candidate.candidateId, generation: 4
  }));
  assert.equal(findElement(settings.host, (element) => element.id === "video-tools-path")?.value, candidate.configuredPath);
  assert.equal(findElement(settings.host, (element) => element.id === "video-tools-status")?.textContent, "Ready.");
  await click("Find automatically");
  assert.equal(automaticChoices.length, 3);
  assert.equal(JSON.stringify(automaticChoices[2]), "{}");
  assert.equal(recheckCalls, 0);
  assert.equal(statusCalls, 0);
});

test("Browse verifies and saves the selected file, cancellation keeps it, and Clear removes it", async () => {
  const source = await readFile(path.join(process.cwd(), "src", "renderer", "video-tools-settings.ts"), "utf8");
  const { document } = createDocument();
  const createSettings = loadComponent(source, document);
  const candidate = {
    candidateId: "manual-candidate-1",
    discoveredPath: "C:\\Tools\\ffmpeg.exe",
    configuredPath: "C:\\Tools\\ffmpeg.exe",
    alias: false
  };
  const discovery = { generation: 8, complete: true, candidates: [candidate], issues: [] };
  let selectedPaths: string[] = [];
  let automaticCalls = 0, browseCalls = 0;
  const api = {
    browseVideoTools: async () => ++browseCalls === 1 ? candidate.configuredPath : null,
    selectVideoTools: async (executable: string) => {
      selectedPaths.push(executable);
      return {
        state: executable ? "ready" : "not-set-up", mode: executable ? "manual" : null, configuredPath: executable || null, discoveredPath: executable || null,
        generation: 9, reason: "Pair verified.", files: [], candidates: [], issues: [], attemptPath: null
      };
    },
    detectVideoTools: async () => discovery,
    getVideoToolsStatus: async () => ({
      state: "choice-needed", mode: null, configuredPath: null, discoveredPath: null,
      generation: discovery.generation, reason: "Choose a discovered pair.", files: [],
      candidates: discovery.candidates, issues: [], attemptPath: null
    }),
    recheckVideoTools: async () => ({
      state: "not-set-up", mode: null, configuredPath: null, discoveredPath: null, generation: 0,
      reason: "Not checked.", files: [], candidates: [], issues: [], attemptPath: null
    }),
    useAutomaticVideoTools: async () => {
      automaticCalls++;
      return {
        state: "failed", mode: null, configuredPath: null, discoveredPath: null, generation: 0,
        reason: "Wrong action.", files: [], candidates: [], issues: [], attemptPath: null
      };
    },
    openVideoToolsDownloadGuide: async () => ({
      state: "downloading", mode: null, configuredPath: null, discoveredPath: null, generation: 0,
      reason: "Instructions opened.", files: [], candidates: [], issues: [], attemptPath: null
    })
  };
  const settings = createSettings(api) as { host: MockElement };
  const click = async (label: string) => {
    const button = findElement(settings.host, (element) =>
      element.tagName === "button" && element.textContent === label
    );
    assert.ok(button?.onClick, `Expected ${label} action.`);
    button.onClick();
    await new Promise<void>((resolve) => setImmediate(resolve));
  };
  assert.equal(findElement(settings.host, (element) => element.id === "video-tools-clear"), undefined);
  await click("Browse…");
  assert.deepEqual(selectedPaths, [candidate.configuredPath]);
  assert.equal(findElement(settings.host, (element) => element.id === "video-tools-status")?.textContent, "Ready.");
  assert.equal(findElement(settings.host, (element) => element.id === "video-tools-path")?.value, candidate.configuredPath);
  await click("Browse…");
  assert.deepEqual(selectedPaths, [candidate.configuredPath]);
  await click("Clear");
  assert.deepEqual(selectedPaths, [candidate.configuredPath, ""]);
  assert.equal(findElement(settings.host, (element) => element.id === "video-tools-clear"), undefined);
  assert.equal(findElement(settings.host, (element) => element.id === "video-tools-path")?.value, "");
  assert.equal(automaticCalls, 0);
});

test("video setup keeps verification busy, reports failure simply, and does not render saved file details", async () => {
  const source = await readFile(path.join(process.cwd(), "src", "renderer", "video-tools-settings.ts"), "utf8");
  const { document } = createDocument();
  const createSettings = loadComponent(source, document);
  let rejectVerification!: (reason: Error) => void;
  const verification = new Promise<never>((_resolve, reject) => { rejectVerification = reject; });
  let selectionCalls = 0;
  const selectedPaths: string[] = [];
  const saved = {
    state: "ready", mode: "manual", configuredPath: "C:\\Tools\\ffmpeg.exe",
    discoveredPath: null, generation: 1, reason: "internal verification details",
    files: [{ name: "ffmpeg.exe", version: "internal-build-version", sha256: "internal-hash", byteLength: 12345 }],
    candidates: [], issues: [], attemptPath: null
  };
  let currentStatus = saved;
  const settings = createSettings({
    getVideoToolsStatus: async () => currentStatus,
    browseVideoTools: async () => "C:\\Other\\ffmpeg.exe",
    selectVideoTools: (filePath: string) => {
      selectionCalls++;
      selectedPaths.push(filePath);
      return verification;
    }
  }) as { host: MockElement; refresh: () => Promise<void> };
  await settings.refresh();
  assert.equal(findElement(settings.host, (element) => element.id === "video-tools-status")?.textContent, "Ready.");
  assert.doesNotMatch(allText(settings.host), /internal|12345|hash|license/i);
  currentStatus = { ...saved, state: "failed", reason: "FFprobe is missing." };
  await settings.refresh();
  assert.equal(findElement(settings.host, (element) => element.id === "video-tools-reason")?.textContent,
    "FFprobe is missing.");
  assert.equal(findElement(settings.host, (element) => element.id === "video-tools-path")?.value,
    saved.configuredPath);
  currentStatus = saved;
  await settings.refresh();
  const browse = findElement(settings.host, (element) => element.id === "video-tools-browse");
  assert.ok(browse?.onClick);
  browse.onClick();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(settings.host.getAttribute("aria-busy"), "true");
  assert.equal(findElement(settings.host, (element) => element.id === "video-tools-status")?.textContent, "Checking…");
  assert.ok(settings.host.descendants().filter((element) => element.tagName === "button").every((button) => button.disabled));
  browse.onClick();
  assert.equal(selectionCalls, 1);
  rejectVerification(new Error("internal stack and provenance"));
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(settings.host.getAttribute("aria-busy"), "false");
  assert.equal(findElement(settings.host, (element) => element.id === "video-tools-status")?.textContent,
    "Could not verify video tools.");
  assert.equal(findElement(settings.host, (element) => element.id === "video-tools-reason")?.textContent,
    "Video tools failed. Try again or browse for a file.");
  assert.deepEqual(selectedPaths, ["C:\\Other\\ffmpeg.exe"]);
  const retry = findElement(settings.host, (element) => element.id === "video-tools-retry");
  const recoveredBrowse = findElement(settings.host, (element) => element.id === "video-tools-browse");
  assert.ok(retry?.onClick);
  assert.ok(recoveredBrowse?.onClick);
  retry.onClick();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(selectedPaths, ["C:\\Other\\ffmpeg.exe", "C:\\Other\\ffmpeg.exe"]);
  assert.equal(selectionCalls, 2);
  assert.doesNotMatch(allText(settings.host), /internal|provenance/);
});

test("video tools Retry uses the last failed path when the setting is not saved", async () => {
  const source = await readFile(path.join(process.cwd(), "src", "renderer", "video-tools-settings.ts"), "utf8");
  const { document } = createDocument();
  const createSettings = loadComponent(source, document);
  const attemptedPath = "C:\\Other\\ffmpeg.exe";
  let selectedPath = "";
  const settings = createSettings({
    getVideoToolsStatus: async () => ({
      state: "failed", mode: "manual", configuredPath: null, discoveredPath: null, generation: 1,
      reason: "FFprobe is missing.", files: [], candidates: [], issues: [], attemptPath: attemptedPath
    }),
    selectVideoTools: async (filePath: string) => {
      selectedPath = filePath;
      return {
        state: "failed", mode: "manual", configuredPath: null, discoveredPath: null, generation: 2,
        reason: "FFprobe is missing.", files: [], candidates: [], issues: [], attemptPath: attemptedPath
      };
    }
  }) as { host: MockElement; refresh: () => Promise<void> };

  await settings.refresh();
  assert.equal(findElement(settings.host, (element) => element.id === "video-tools-path")?.value, attemptedPath);
  const retry = findElement(settings.host, (element) => element.id === "video-tools-retry");
  assert.ok(retry?.onClick);
  retry.onClick();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(selectedPath, attemptedPath);
});
