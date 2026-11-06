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
      button.onClick = options.onClick as () => void;
      return button;
    },
    fluentInput: (props: Record<string, unknown>) => {
      const wrapper = document.createElement("span");
      const input = document.createElement("input");
      input.id = String(props.id ?? "");
      input.value = String(props.value ?? "");
      input.disabled = Boolean(props.disabled);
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

test("video tools settings keeps setup actions visible and puts technical detail behind disclosure", async () => {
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
  assert.match(visibleText(settings.host), /Not checked\./);
  await settings.refresh();
  assert.equal(
    findElement(settings.host, (element) => element.id === "video-tools-status")?.textContent,
    "Not set up — Choose FFmpeg and its adjacent FFprobe before local video extraction."
  );
  const setupDetails = findElement(settings.host, (element) => element.tagName === "details");
  assert.ok(setupDetails);
  assert.equal(setupDetails.open, false);
  assert.equal(
    setupDetails.children.find((child) => child.tagName === "summary")?.textContent,
    "Setup, trust, and license details"
  );
  assert.match(visibleText(settings.host), /Choose ffmpeg\.exe on this PC/);
  assert.doesNotMatch(visibleText(settings.host), /does not bundle, download, or install/);
  assert.doesNotMatch(visibleText(settings.host), /publisher signature/);

  const detailsText = allText(setupDetails);
  for (const required of [
    "does not bundle, download, or install",
    "A hash is not a publisher signature",
    "After you install Gyan.FFmpeg with WinGet",
    "does not show progress",
    "Some builds include GPL components",
    "Ready means only the local decoder prerequisite is met"
  ]) {
    assert.ok(detailsText.includes(required), `Expected setup details to include: ${required}`);
  }

  const status = findElement(settings.host, (element) => element.id === "video-tools-status");
  assert.equal(status?.getAttribute("role"), "status");
  assert.equal(status?.getAttribute("aria-live"), "polite");
  const input = findElement(settings.host, (element) => element.id === "video-tools-path");
  assert.equal(input?.getAttribute("aria-describedby"), "video-tools-path-help");
  for (const label of [
    "Browse…", "Verify and save", "Detect existing", "Use automatic detection", "Check again",
    "Clear selection", "Open download instructions"
  ]) {
    assert.ok(findElement(settings.host, (element) =>
      element.tagName === "button" && element.textContent === label
    ), `Expected the ${label} action to remain available.`);
  }
});

test("the download action keeps its guided-setup status and the video settings row uses Fluent VideoRegular", async () => {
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
    element.tagName === "button" && element.textContent === "Open download instructions"
  );
  assert.ok(guideButton?.onClick);
  guideButton.onClick();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(guideCalls, 1);
  assert.equal(
    findElement(settings.host, (element) => element.id === "video-tools-status")?.textContent,
    "Download setup — Instructions opened in your browser."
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

test("automatic candidates require an explicit choice and Check again runs a fresh check", async () => {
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
  await click("Use automatic detection");
  assert.equal(JSON.stringify(automaticChoices[0]), "{}");
  await click("Choose and verify");
  assert.equal(JSON.stringify(automaticChoices[1]), JSON.stringify({
    candidateId: candidate.candidateId, generation: 4
  }));
  assert.match(allText(settings.host), /Selected FFmpeg: C:\\Local\\WinGet\\Packages\\ffmpeg\\bin\\ffmpeg\.exe/);
  await click("Check again");
  assert.equal(recheckCalls, 1);
  assert.equal(statusCalls, 0);
});

test("Detect existing renders one manual choice and calls the manual selection API", async () => {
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
  let automaticCalls = 0;
  const api = {
    browseVideoTools: async () => null,
    selectVideoTools: async (executable: string) => {
      selectedPaths.push(executable);
      return {
        state: "ready", mode: "manual", configuredPath: executable, discoveredPath: executable,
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
  await click("Detect existing");
  const buttons = settings.host.descendants().filter((element) => element.tagName === "button");
  assert.equal(buttons.filter((button) => button.textContent === "Use detected").length, 1);
  assert.equal(buttons.filter((button) => button.textContent === "Choose and verify").length, 0);
  assert.equal(buttons.filter((button) => button.textContent === "Replace selection and verify").length, 0);
  assert.equal(settings.host.descendants().filter((element) =>
    element.tagName === "p" && element.textContent === candidate.discoveredPath
  ).length, 1);
  await click("Use detected");
  assert.deepEqual(selectedPaths, [candidate.configuredPath]);
  assert.equal(automaticCalls, 0);
});
