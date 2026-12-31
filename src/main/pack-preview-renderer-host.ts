import { createHash, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import {
  packComponentSchemaV1,
  packBuildResultSchemaV1,
  packHashSchema,
  packIdSchema,
  packLimitsV1,
  packLimitsDependencyV1,
  packPathSchema,
  packRenderProfileSchemaV1,
  type PackComponentV1,
  type PackBuildResultV1,
  type PackJsonValue,
} from "../shared/packs.js";
import {
  packPreviewChannels,
  packPreviewBindingSchemaV1,
  packPreviewEventSchemaV1,
  packSurfaceSnapshotSchemaV1,
  type PackPreviewBindingV1,
  type PackPreviewCommandV1,
  type PackPreviewEventV1,
  type PackSurfaceSnapshotV1,
} from "../shared/pack-runtime.js";
import {
  packPreviewLayoutSchemaV1,
  type PackPreviewLayoutV1,
} from "../shared/pack-preview-layout.js";
import { validatePackPreviewCommand, validatePackPreviewEvent } from "../shared/pack-validation.js";
import { packPreviewConsumerExampleSchemaV1 } from "../shared/pack-preview-process.js";
import { cropPng, inwardPixelCrop } from "./capture-auto-mask.js";
import { selectPackPreviewBuildOutputs } from "./pack-preview-output-selection.js";

export interface PreviewTextRun {
  text: string;
  box: { x: number; y: number; width: number; height: number };
  style: { fontFamily: string; fontSize: string; fontWeight: string; color: string; lineHeight: string };
}

/** Reads each visible text run of the preview, in CSS pixels relative to the compared origin. */
export function previewTextRunsScript(origin: { x: number; y: number }): string {
  return `(() => {
    const root = document.querySelector("#pack-preview-root") ?? document.body;
    const runs = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let node = walker.nextNode(); node && runs.length < 400; node = walker.nextNode()) {
      const text = (node.nodeValue ?? "").replace(/\\s+/gu, " ").trim();
      const parent = node.parentElement;
      if (!text || !parent || ["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE"].includes(parent.tagName)) continue;
      if (typeof parent.checkVisibility === "function" &&
          !parent.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      range.selectNodeContents(node);
      const rects = Array.from(range.getClientRects()).filter((rect) => rect.width > 0 && rect.height > 0);
      if (!rects.length) continue;
      const left = Math.min(...rects.map((rect) => rect.left));
      const top = Math.min(...rects.map((rect) => rect.top));
      const style = getComputedStyle(parent);
      runs.push({
        text: text.slice(0, 401),
        box: {
          x: left - ${origin.x}, y: top - ${origin.y},
          width: Math.max(...rects.map((rect) => rect.right)) - left,
          height: Math.max(...rects.map((rect) => rect.bottom)) - top,
        },
        style: {
          fontFamily: style.fontFamily, fontSize: style.fontSize, fontWeight: style.fontWeight,
          color: style.color, lineHeight: style.lineHeight,
        },
      });
    }
    range.detach();
    return runs;
  })()`;
}

function parsePreviewTextRuns(value: unknown): { runs: PreviewTextRun[]; complete: boolean } {
  if (!Array.isArray(value)) throw new PackPreviewRendererHostError("The isolated Pack preview returned invalid text runs.");
  const text = (item: unknown, max: number) => typeof item === "string" ? item.slice(0, max) : "";
  const number = (item: unknown) => typeof item === "number" && Number.isFinite(item) ? item : 0;
  const runs = value.slice(0, 400).map((run: { text?: unknown; box?: Record<string, unknown>; style?: Record<string, unknown> }) => ({
    text: text(run?.text, 400),
    box: { x: number(run?.box?.x), y: number(run?.box?.y), width: number(run?.box?.width), height: number(run?.box?.height) },
    style: {
      fontFamily: text(run?.style?.fontFamily, 300), fontSize: text(run?.style?.fontSize, 40),
      fontWeight: text(run?.style?.fontWeight, 40), color: text(run?.style?.color, 80),
      lineHeight: text(run?.style?.lineHeight, 40),
    },
  }));
  return { runs, complete: value.length < 400 && value.every((run) =>
    typeof run?.text === "string" && run.text.length <= 400) };
}

export const packPreviewScheme = "pack-preview";
const previewBootstrapPath = "preview-bootstrap.js";
const previewEventLimitPerSecond = 64;
const previewMessageLimitBytes = 64 * 1024;
const previewMessageEncoder = new TextEncoder();

interface PackPreviewMainFramePort {
  url: string;
  executeJavaScript?(source: string, userGesture?: boolean): Promise<unknown>;
}

interface PackPreviewIpcEventPort {
  sender: unknown;
  senderFrame: PackPreviewMainFramePort | null;
}

function previewLockdownScript(binding: PackPreviewBindingV1): string {
  return `(() => {
  const stop = (event) => {
    const fileInput = event.composedPath().find((item) =>
      item instanceof HTMLInputElement && item.type === "file");
    if (fileInput) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  };
  document.addEventListener("click", stop, true);
  for (const type of ["dragenter", "dragover", "drop"]) {
    document.addEventListener(type, (event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
  }
  const input = HTMLInputElement.prototype;
  const click = input.click;
  Object.defineProperty(input, "click", {
    configurable: false,
    writable: false,
    value: function() {
      if (this.type !== "file") Reflect.apply(click, this, []);
    },
  });
  if (typeof input.showPicker === "function") {
    const showPicker = input.showPicker;
    Object.defineProperty(input, "showPicker", {
      configurable: false,
      writable: false,
      value: function() {
        if (this.type !== "file") Reflect.apply(showPicker, this, []);
      },
    });
  }
  const execCommand = Document.prototype.execCommand;
  Object.defineProperty(Document.prototype, "execCommand", {
    configurable: false,
    writable: false,
    value: function(command) {
      if (["copy", "cut", "paste"].includes(String(command).toLowerCase())) return false;
      return Reflect.apply(execCommand, this, arguments);
    },
  });
  const denyGlobal = (name) => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
    if (!descriptor || descriptor.configurable || descriptor.writable) {
      Object.defineProperty(globalThis, name, {
        configurable: false,
        writable: false,
        value: undefined,
      });
      return true;
    }
    return globalThis[name] === undefined;
  };
  for (const name of [
    "fetch", "XMLHttpRequest", "WebSocket", "EventSource", "RTCPeerConnection",
    "webkitRTCPeerConnection", "Worker", "SharedWorker", "WebTransport",
  ]) {
    if (!denyGlobal(name)) {
      window.packPreviewBridge.emitEvent({
        schemaVersion: 1,
        binding: ${JSON.stringify(binding)},
        kind: "closed",
        reason: {
          code: "denied-permission",
          severity: "error",
          message: "The preview cannot disable a browser network API.",
          componentId: null,
          path: null,
        },
      });
      return;
    }
  }
  for (const name of ["clipboard", "sendBeacon", "serviceWorker", "credentials"]) {
    const descriptor = Object.getOwnPropertyDescriptor(navigator, name);
    if (!descriptor || descriptor.configurable || descriptor.writable) {
      Object.defineProperty(navigator, name, {
        configurable: false,
        writable: false,
        value: undefined,
      });
    } else if (navigator[name] !== undefined) {
      window.packPreviewBridge.emitEvent({
        schemaVersion: 1,
        binding: ${JSON.stringify(binding)},
        kind: "closed",
        reason: {
          code: "denied-permission",
          severity: "error",
          message: "The preview cannot disable a browser host API.",
          componentId: null,
          path: null,
        },
      });
      return;
    }
  }
  for (const name of ["showOpenFilePicker", "showSaveFilePicker", "showDirectoryPicker"]) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
    if (!descriptor || descriptor.configurable) {
      Object.defineProperty(globalThis, name, { configurable: false, writable: false, value: undefined });
    } else if (descriptor.writable) {
      Object.defineProperty(globalThis, name, { writable: false, value: undefined });
    } else if (typeof globalThis[name] === "function") {
      window.packPreviewBridge.emitEvent({
        schemaVersion: 1,
        binding: ${JSON.stringify(binding)},
        kind: "closed",
        reason: {
          code: "denied-permission",
          severity: "error",
          message: "The preview cannot disable file-picker access.",
          componentId: null,
          path: null,
        },
      });
      return;
    }
  }
})();`;
}

function previewHtml(
  nonce: string,
  binding: PackPreviewBindingV1,
  componentId: string,
  entryPath: string,
  stylesheetPath: string | null,
  consumerExample?: PackPreviewRendererHostOpenV1["consumerExample"],
): string {
  const config = JSON.stringify({
    binding,
    componentId,
    entryPath,
    ...(consumerExample ? { consumerExample } : {}),
  }).replace(/</g, "\\u003c");
  const stylesheet = stylesheetPath
    ? `<link rel="stylesheet" href="./${stylesheetPath.split("/").map(encodeURIComponent).join("/")}">`
    : "";
  return `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><meta http-equiv="x-dns-prefetch-control" content="off">${stylesheet}</head>
  <body><main id="pack-preview-root"></main><script nonce="${nonce}">globalThis.packPreviewConfig=${config};</script><script nonce="${nonce}">${previewLockdownScript(binding)}</script><script type="module" src="./${previewBootstrapPath}"></script></body>
</html>`;
}
export const packPreviewCsp = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "font-src 'self'",
  "prefetch-src 'none'",
  "connect-src 'none'",
  "media-src 'none'",
  "object-src 'none'",
  "frame-src 'none'",
  "child-src 'none'",
  "worker-src 'none'",
  "manifest-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "navigate-to 'none'",
  "frame-ancestors 'none'",
].join("; ");

export interface PackPreviewResourceV1 {
  path: string;
  mimeType: string;
  sha256: string;
  bytes: Uint8Array;
}

export interface PackPreviewAssetV1 {
  assetId: string;
  handle: string;
  mimeType: string;
  sha256: string;
  bytes: Uint8Array;
}

interface CancelableEvent {
  preventDefault(): void;
}

interface PackPreviewSessionPort {
  webRequest: {
    onBeforeRequest(
      filter: { urls: string[] },
      listener: ((details: { url: string; method: string }, callback: (response: { cancel: boolean }) => void) => void) | null,
    ): void;
  };
  protocol: {
    handle(scheme: string, handler: (request: { url: string; method: string }) => Response): void;
    unhandle(scheme: string): void;
  };
  setPermissionRequestHandler(
    handler: ((webContents: unknown, permission: unknown, callback: (granted: boolean) => void) => void) | null,
  ): void;
  setPermissionCheckHandler(handler: ((...args: unknown[]) => boolean) | null): void;
  setDevicePermissionHandler(handler: ((...args: unknown[]) => boolean) | null): void;
  on(event: "will-download", listener: (event: CancelableEvent, item: { cancel(): void }) => void): void;
  off(event: "will-download", listener: (event: CancelableEvent, item: { cancel(): void }) => void): void;
  clearStorageData(): Promise<void>;
  clearCache(): Promise<void>;
  closeAllConnections(): Promise<void>;
}

interface PackPreviewWebContentsPort {
  mainFrame: PackPreviewMainFramePort;
  getZoomFactor?(): number;
  setZoomFactor?(factor: number): void;
  send(channel: string, value: unknown): void;
  setWindowOpenHandler(handler: () => { action: "deny" }): void;
  setWebRTCIPHandlingPolicy(policy: "disable_non_proxied_udp"): void;
  isDestroyed(): boolean;
  once(event: "destroyed", listener: () => void): void;
  on(event: "before-input-event", listener: (event: CancelableEvent, input: { key: string; control: boolean; meta: boolean; shift: boolean }) => void): void;
  on(event: "context-menu", listener: (event: CancelableEvent) => void): void;
  on(event: "will-navigate", listener: (event: CancelableEvent, url: string) => void): void;
  on(event: "will-redirect", listener: (event: CancelableEvent, url: string) => void): void;
  on(event: "will-attach-webview", listener: (event: CancelableEvent) => void): void;
  on(event: "did-finish-load", listener: () => void): void;
  on(event: "render-process-gone", listener: () => void): void;
  on(event: "ipc-message", listener: (event: PackPreviewIpcEventPort, channel: string, ...args: unknown[]) => void): void;
  capturePage?(
    rect?: { x: number; y: number; width: number; height: number },
    opts?: { stayHidden?: boolean },
  ): Promise<{ toPNG(): Buffer }>;
  debugger?: {
    isAttached(): boolean;
    attach(version?: string): void;
    detach(): void;
    sendCommand(method: string, commandParams?: Record<string, unknown>): Promise<{ data?: string }>;
  };
}

interface PackPreviewWebContentsViewPort {
  webContents: PackPreviewWebContentsPort;
  isDestroyed(): boolean;
  loadURL(url: string): Promise<void>;
  setBounds(bounds: PackPreviewLayoutV1["bounds"]): void;
  setVisible(visible: boolean): void;
  focus(): void;
  close(): Promise<void>;
  once(event: "closed", listener: () => void): void;
}

/** Reads regions, placements, and form items with their boxes from the rendered preview. */
export const previewStructureScript = `(() => {
  const visible = (element) => {
    const style = getComputedStyle(element);
    const box = element.getBoundingClientRect();
    return style.display !== "none" && style.visibility !== "hidden" && box.width > 0 && box.height > 0;
  };
  const regionElements = Array.from(document.querySelectorAll("[data-region-role]"))
    .filter(visible).slice(0, 24);
  const regionIds = new Map(regionElements.map((element, index) =>
    [element, element.id || "region-" + (index + 1)]));
  const parentRegion = (element) => {
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      const id = regionIds.get(parent);
      if (id) return id;
    }
    return null;
  };
  const boxOf = (element) => {
    const box = element.getBoundingClientRect();
    return { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) };
  };
  const regions = regionElements.map((element, index) => {
    const style = getComputedStyle(element);
    return {
      regionId: element.id || "region-" + (index + 1),
      parentRegionId: parentRegion(element),
      role: element.getAttribute("data-region-role") || element.localName,
      bounds: boxOf(element),
      spacing: { gap: style.gap, padding: style.padding },
    };
  });
  const owner = (element) => {
    for (let current = element; current; current = current.parentElement) {
      const id = regionIds.get(current);
      if (id) return id;
    }
    return null;
  };
  const wrappers = Array.from(document.querySelectorAll(
    "[data-pack-placement][data-pack-component]",
  )).filter(visible).slice(0, 96);
  const wrapperIds = new Set(wrappers.map((wrapper) =>
    wrapper.getAttribute("data-pack-placement")).filter(Boolean));
  const wrapperTargets = new Map();
  for (const wrapper of wrappers) {
    const componentId = wrapper.getAttribute("data-pack-component");
    const target = Array.from(wrapper.querySelectorAll("[data-component-id]"))
      .find((element) => visible(element) &&
        element.closest("[data-pack-placement][data-pack-component]") === wrapper &&
        element.getAttribute("data-component-id") === componentId);
    wrapperTargets.set(target ?? wrapper, wrapper);
  }
  const placementElements = [...Array.from(wrapperTargets.keys()), ...Array.from(document.querySelectorAll(
    "[data-component-id], [data-demo-target], button, [role='button'], input, select, textarea, [contenteditable]",
  )).filter((element) => visible(element) && !element.closest("[data-pack-placement][data-pack-component]"))]
    .sort((a, b) => a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1)
    .slice(0, 96);
  const usedPlacementIds = new Set();
  const placementIds = new Map();
  const placements = placementElements.map((element, index) => {
    const wrapper = wrapperTargets.get(element);
    const explicitId = element.getAttribute("data-placement-id");
    const wrapperId = wrapper?.getAttribute("data-pack-placement");
    const placementId = wrapperId && !usedPlacementIds.has(wrapperId)
      ? wrapperId
      : explicitId && !wrapperIds.has(explicitId) && !usedPlacementIds.has(explicitId)
        ? explicitId
        : "auto:" + (index + 1);
    usedPlacementIds.add(placementId);
    placementIds.set(element, placementId);
    return {
      placementId,
      componentId: element.getAttribute("data-component-id") ||
        (wrapper === element ? element.getAttribute("data-pack-component") : null) ||
        element.getAttribute("data-demo-target") || element.localName,
      regionId: owner(element),
      order: index,
      bounds: boxOf(element),
    };
  });
  const controlOwner = (element) => {
    const wrapper = element.closest("[data-pack-placement][data-pack-component]");
    if (wrapper) return wrapper.getAttribute("data-pack-placement") || null;
    return placementIds.get(element) || element.getAttribute("data-placement-id") || null;
  };
  const actionElements = Array.from(document.querySelectorAll("button, [role='button']"))
    .filter(visible)
    .map((element, index) => ({ element, index, box: boxOf(element) }))
    .sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x || a.index - b.index)
    .slice(0, 96);
  const groupElements = Array.from(document.querySelectorAll(
    "fieldset, [data-form-group], [data-pack-form-group]",
  )).filter((element) => element.hasAttribute("data-pack-form-group")
    ? getComputedStyle(element).display !== "none" && getComputedStyle(element).visibility !== "hidden"
    : visible(element)).slice(0, 24);
  const groupIds = new Map(groupElements.map((element, index) => [element,
    element.getAttribute("data-pack-form-group") || element.getAttribute("data-form-group") ||
      element.id || "group-" + (index + 1)]));
  const form = {
    groups: groupElements.map((element) => ({
        groupId: groupIds.get(element),
        fieldPlacementIds: Array.from(new Set([
          ...(element.getAttribute("data-pack-form-fields") || "").split(",")
            .filter((id) => wrapperIds.has(id)),
          ...Array.from(element.querySelectorAll(
            "input, select, textarea, [contenteditable], [data-pack-form-field]",
          )).filter(visible).map((field) =>
            field.getAttribute("data-pack-form-field") || controlOwner(field)).filter(Boolean),
          ...Array.from(document.querySelectorAll("[data-pack-form-groups]"))
            .filter((field) => visible(field) && (field.getAttribute("data-pack-form-groups") || "").split(",")
              .includes(element.getAttribute("data-pack-form-group") || element.id))
            .map((field) => field.getAttribute("data-pack-placement")).filter(Boolean),
        ])),
      })),
    actions: actionElements.map(({ element }, index) => ({
      placementId: controlOwner(element),
      role: (() => {
        const explicit = element.getAttribute("data-pack-form-action") ||
          element.closest("[data-pack-form-action]")?.getAttribute("data-pack-form-action");
        if (explicit === "primary" || explicit === "secondary") return explicit;
        return element.matches("[type='submit'], [data-primary='true']") ||
          (element.textContent || "").match(/\\b(create|save|next|apply|continue)\\b/iu)
          ? "primary" : "secondary";
      })(),
      order: index,
    })),
    steps: Array.from(document.querySelectorAll(
      "[role='step'], [data-wizard-step], [data-pack-form-step], [aria-current='step']",
    )).filter((element) => element.hasAttribute("data-pack-form-step")
      ? getComputedStyle(element).display !== "none" && getComputedStyle(element).visibility !== "hidden"
      : visible(element)).slice(0, 24).map((element, index) => ({
        stepId: element.getAttribute("data-pack-form-step") ||
          element.getAttribute("data-wizard-step") || element.id || "step-" + (index + 1),
        current: element.getAttribute("data-pack-form-step-current") === "true" ||
          element.getAttribute("aria-current") === "step" || element.getAttribute("data-state") === "current",
        groupIds: Array.from(new Set([
          ...(element.getAttribute("data-pack-form-step-groups") || "").split(",").filter(Boolean),
          ...groupElements.filter((group) => element.contains(group)).map((group) => groupIds.get(group)),
        ])),
        navigationActionPlacementIds: Array.from(new Set([
          ...(element.getAttribute("data-pack-form-step-actions") || "").split(",").filter(Boolean),
          ...actionElements.filter(({ element: action }) => element.contains(action) ||
            action.getAttribute("data-step") === String(index + 1)).map(({ element: action }) => controlOwner(action)),
        ].filter(Boolean))),
      })),
  };
  return { regions, placements, form };
})()`;

export interface PackPreviewWindowOptionsV1 {
  webPreferences: {
    session: PackPreviewSessionPort;
    preload: string;
    sandbox: true;
    contextIsolation: true;
    nodeIntegration: false;
    devTools: false;
    webSecurity: true;
    webviewTag: false;
    disableBlinkFeatures: "WebRTC";
    allowRunningInsecureContent: false;
    spellcheck: false;
    backgroundThrottling: false;
  };
}

export interface PackPreviewRendererHostOptions {
  preloadPath: string;
  loadPreviewBootstrap(): Promise<Uint8Array>;
  createSession(partition: string): PackPreviewSessionPort;
  createView(options: PackPreviewWindowOptionsV1): PackPreviewWebContentsViewPort;
  isCurrent(binding: PackPreviewBindingV1): boolean;
  /** Display scale of the preview window, used to render captures at a source pixel ratio. */
  getDeviceScale?(): number;
  onEvent(event: PackPreviewEventV1): void;
  onNativeSandboxProbe?: ((sandboxed: boolean) => void) | undefined;
  onClosed(
    reason: "stale" | "timeout" | "crash" | "policy" | "closed",
    binding: PackPreviewBindingV1,
  ): void;
  now?(): number;
  setInterval?(callback: () => void, milliseconds: number): ReturnType<typeof setInterval>;
  clearInterval?(timer: ReturnType<typeof setInterval>): void;
}

export interface PackPreviewRendererHostOpenV1 {
  binding: PackPreviewBindingV1;
  component: PackComponentV1;
  profile: z.infer<typeof packRenderProfileSchemaV1>;
  build: PackBuildResultV1;
  entryPath: string;
  snapshot: PackSurfaceSnapshotV1;
  resources: readonly PackPreviewResourceV1[];
  assets: readonly PackPreviewAssetV1[];
  consumerExample?: {
    index: number;
    componentFixtures: Record<string, PackJsonValue>;
    profileId?: string | undefined;
    stateId?: string | undefined;
  };
}

export interface PackPreviewRendererHostHandle {
  readonly binding: PackPreviewBindingV1;
  send(command: PackPreviewCommandV1): void;
  setLayout(layout: PackPreviewLayoutV1): void;
  close(): Promise<void>;
}

interface ActivePreview {
  scopeId: string;
  entryUrl: string;
  binding: PackPreviewBindingV1;
  component: PackComponentV1;
  snapshot: PackSurfaceSnapshotV1;
  view: PackPreviewWebContentsViewPort;
  layout: PackPreviewLayoutV1;
  session: PackPreviewSessionPort;
  resources: Map<string, PackPreviewResourceV1>;
  timer: ReturnType<typeof setInterval> | null;
  ready: boolean;
  heartbeatSequence: number;
  lastHeartbeatAt: number;
  eventWindowStart: number;
  eventsInWindow: number;
  scriptNonce: string;
  closed: boolean;
  initialNavigationAllowed: boolean;
  downloadListener: (event: CancelableEvent, item: { cancel(): void }) => void;
  closing: Promise<void> | null;
  stop: AbortController;
}

export class PackPreviewRendererHostError extends Error {
  override name = "PackPreviewRendererHostError";
}

export class PackPreviewRendererHost {
  private active: ActivePreview | undefined;
  private opening = false;
  private openGeneration = 0;
  private openingBinding: PackPreviewBindingV1 | undefined;

  constructor(private readonly options: PackPreviewRendererHostOptions) {}

  // A page can keep sending heartbeats while a renderer call never returns.
  private async rendererCall<T>(active: ActivePreview, work: Promise<T>): Promise<T> {
    const { signal } = active.stop;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onClose: (() => void) | undefined;
    const deadline = new Promise<never>((_, reject) => {
      onClose = () => reject(new PackPreviewRendererHostError(
        "The Pack preview closed during capture. Run the comparison again.",
      ));
      if (signal.aborted) return onClose();
      signal.addEventListener("abort", onClose, { once: true });
      timer = setTimeout(() => {
        reject(new PackPreviewRendererHostError(
          `The Pack preview did not render within ${packLimitsV1.previewDeadlineMs / 1000} seconds. ` +
          "Run the comparison again.",
        ));
        // The handle's close() returns the same cleanup promise, including any failure.
        void this.closeActive(active, "timeout").catch(() => undefined);
      }, packLimitsV1.previewDeadlineMs);
    });
    try {
      return await Promise.race([deadline, work]);
    } finally {
      clearTimeout(timer);
      if (onClose) signal.removeEventListener("abort", onClose);
    }
  }

  async capturePng(bindingValue: PackPreviewBindingV1): Promise<Uint8Array> {
    const binding = packPreviewBindingSchemaV1.parse(bindingValue);
    const active = this.active;
    if (!active || !this.isCurrent(active) || !active.ready ||
        !active.layout.visible || !active.layout.bounds.width || !active.layout.bounds.height ||
        JSON.stringify(active.binding) !== JSON.stringify(binding)) {
      throw new PackPreviewRendererHostError("The isolated Pack preview is not ready for capture.");
    }
    const capturePage = active.view.webContents.capturePage;
    if (typeof capturePage !== "function" || active.view.webContents.isDestroyed()) {
      throw new PackPreviewRendererHostError("The Pack preview capture capability is unavailable.");
    }
    const image = await this.rendererCall(
      active,
      capturePage.call(active.view.webContents, undefined, { stayHidden: true }),
    );
    const png = new Uint8Array(image.toPNG());
    if (!png.byteLength || png.byteLength > packLimitsV1.outputBytes) {
      throw new PackPreviewRendererHostError("The Pack preview screenshot exceeds its byte limit.");
    }
    return png;
  }

  /**
   * Renders the preview at a CSS viewport that matches a source capture and returns the
   * screenshot, cropped to the component root when requested, with its pixel scale.
   */
  async captureAtViewport(
    bindingValue: PackPreviewBindingV1,
    target: {
      cssWidth: number;
      cssHeight: number;
      crop: "root" | "viewport" | "frame";
      pixelRatio?: number;
      /** Sizes the component root to the whole viewport, for a capture of one element. */
      frame?: boolean;
      /**
       * Places the component root at this CSS box instead of the whole viewport. With crop
       * "frame", the capture keeps only the whole device pixels inside the box.
       */
      frameBox?: { x: number; y: number; width: number; height: number };
      /** Also reads the page structure at this viewport. */
      structure?: boolean;
      /** Also reads the visible text runs with their computed text styles. */
      textRuns?: boolean;
    },
  ): Promise<{
    png: Uint8Array;
    pixelRatio: number;
    structure?: Record<string, unknown>;
    textRuns?: PreviewTextRun[];
    textScanComplete?: boolean;
  }> {
    const binding = packPreviewBindingSchemaV1.parse(bindingValue);
    const active = this.active;
    if (!active || !this.isCurrent(active) || !active.ready ||
        JSON.stringify(active.binding) !== JSON.stringify(binding)) {
      throw new PackPreviewRendererHostError("The isolated Pack preview is not ready for capture.");
    }
    const contents = active.view.webContents;
    if (typeof contents.capturePage !== "function" || contents.isDestroyed()) {
      throw new PackPreviewRendererHostError("The Pack preview capture capability is unavailable.");
    }
    const cssWidth = Math.max(1, Math.min(4096, Math.round(target.cssWidth)));
    const cssHeight = Math.max(1, Math.min(4096, Math.round(target.cssHeight)));
    // Render at the source pixel ratio with the page zoom, so the images need no resampling.
    const deviceScale = this.options.getDeviceScale?.() ?? 1;
    const zoom = target.pixelRatio ? Math.max(0.25, Math.min(5, target.pixelRatio / deviceScale)) : 1;
    const width = Math.max(1, Math.round(cssWidth * zoom));
    const height = Math.max(1, Math.round(cssHeight * zoom));
    const previousZoom = contents.getZoomFactor?.() ?? 1;
    let framed: Promise<boolean> | null = null;
    try {
      active.view.setBounds({ x: active.layout.bounds.x, y: active.layout.bounds.y, width, height });
      contents.setZoomFactor?.(zoom);
      const run = contents.mainFrame.executeJavaScript;
      if (!run) throw new PackPreviewRendererHostError("The Pack preview capture capability is unavailable.");
      const execute = (code: string) => this.rendererCall(active, run.call(contents.mainFrame, code));
      if (target.frame) {
        // The source is one element, so the component fills a frame of the element's CSS size.
        const box = target.frameBox;
        const placement = box
          ? [["left", `${box.x}px`], ["top", `${box.y}px`], ["width", `${box.width}px`], ["height", `${box.height}px`]]
          : [["left", "0"], ["top", "0"], ["width", "100vw"], ["height", "100vh"]];
        framed = execute(`(() => {
          const root = document.querySelector("#pack-preview-root");
          const element = root?.firstElementChild;
          if (!root || !element) return false;
          const saved = [document.body, root, element].map((node) => node.getAttribute("style"));
          window.__packCompareFrame = saved;
          document.body.style.setProperty("margin", "0", "important");
          document.body.style.setProperty("overflow", "hidden", "important");
          for (const [name, value] of [["position", "fixed"], ["margin", "0"], ["overflow", "hidden"],
            ...${JSON.stringify(placement)}]) {
            root.style.setProperty(name, value, "important");
          }
          for (const [name, value] of [["box-sizing", "border-box"], ["margin", "0"],
            ["width", "100%"], ["height", "100%"]]) {
            element.style.setProperty(name, value, "important");
          }
          return true;
        })()`).then((value) => value === true);
        if (!await framed) {
          throw new PackPreviewRendererHostError("The Pack preview has no rendered component to compare.");
        }
      } else {
        // Source pages are measured from the viewport origin, so the preview page has no body margin.
        framed = execute(`(() => {
          window.__packCompareFrame = [document.body.getAttribute("style")];
          document.body.style.setProperty("margin", "0", "important");
          return true;
        })()`).then((value) => value === true);
        await framed;
      }
      // Hidden views can suspend animation frames. Flush layout and let capturePage request the paint.
      if (active.layout.visible) {
        await execute("new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(null))))");
        await new Promise((resolve) => setTimeout(resolve, 150));
      } else {
        await execute("document.fonts.ready.then(() => document.documentElement.getBoundingClientRect().width)");
      }
      if (active.closed) throw new PackPreviewRendererHostError("The Pack preview closed during capture. Run the comparison again.");
      const image = await this.rendererCall(
        active,
        contents.capturePage.call(contents, undefined, { stayHidden: true }),
      );
      let png: Uint8Array = new Uint8Array(image.toPNG());
      if (png.byteLength < 24 && contents.debugger) {
        const protocol = contents.debugger;
        const attached = protocol.isAttached();
        try {
          if (!attached) protocol.attach("1.3");
          const captured = await this.rendererCall(active, protocol.sendCommand(
            "Page.captureScreenshot",
            {
              format: "png",
              fromSurface: true,
              captureBeyondViewport: true,
              clip: { x: 0, y: 0, width, height, scale: 1 },
            },
          ));
          if (captured.data) png = Uint8Array.from(Buffer.from(captured.data, "base64"));
        } catch {
          // Keep the native capture error below when the fallback cannot read the hidden frame.
        } finally {
          if (!attached && protocol.isAttached()) protocol.detach();
        }
      }
      if (png.byteLength < 24) throw new PackPreviewRendererHostError("The Pack preview screenshot is empty.");
      const pixelRatio = new DataView(png.buffer, png.byteOffset, png.byteLength).getUint32(16, false) / cssWidth;
      if (target.crop === "frame") {
        if (!target.frameBox) throw new PackPreviewRendererHostError("The Pack preview frame box is missing.");
        const size = new DataView(png.buffer, png.byteOffset, png.byteLength);
        const crop = inwardPixelCrop(target.frameBox, pixelRatio, {
          width: size.getUint32(16, false),
          height: size.getUint32(20, false),
        });
        if (crop.width < 1 || crop.height < 1) {
          throw new PackPreviewRendererHostError("The Pack preview has no rendered component to compare.");
        }
        png = cropPng(png, crop);
      } else if (target.crop === "root") {
        const rect = await execute(`(() => {
          const element = document.querySelector("#pack-preview-root")?.firstElementChild;
          if (!element) return null;
          const box = element.getBoundingClientRect();
          return { x: box.x, y: box.y, width: box.width, height: box.height };
        })()`) as { x: number; y: number; width: number; height: number } | null;
        if (!rect || rect.width < 1 || rect.height < 1) {
          throw new PackPreviewRendererHostError("The Pack preview has no rendered component to compare.");
        }
        png = cropPng(png, {
          x: rect.x * pixelRatio, y: rect.y * pixelRatio,
          width: rect.width * pixelRatio, height: rect.height * pixelRatio,
        });
      }
      if (!png.byteLength || png.byteLength > packLimitsV1.outputBytes) {
        throw new PackPreviewRendererHostError("The Pack preview screenshot exceeds its byte limit.");
      }
      const structure = target.structure
        ? await execute(previewStructureScript) as Record<string, unknown> | null
        : undefined;
      if (target.structure && (!structure || typeof structure !== "object")) {
        throw new PackPreviewRendererHostError("The isolated Pack preview returned an invalid structure.");
      }
      const origin = target.frameBox ? { x: target.frameBox.x, y: target.frameBox.y } : { x: 0, y: 0 };
      const text = target.textRuns
        ? parsePreviewTextRuns(await execute(previewTextRunsScript(origin)))
        : undefined;
      return { png, pixelRatio, ...(structure ? { structure } : {}), ...(text ? {
        textRuns: text.runs, textScanComplete: text.complete,
      } : {}) };
    } finally {
      try {
        if (framed && this.active === active && !active.closed) {
          const restore = contents.mainFrame.executeJavaScript?.call(contents.mainFrame, `(() => {
            const root = document.querySelector("#pack-preview-root");
            const nodes = [document.body, root, root?.firstElementChild];
            (window.__packCompareFrame ?? []).forEach((style, index) => {
              const node = nodes[index];
              if (!node) return;
              if (style === null) node.removeAttribute("style"); else node.setAttribute("style", style);
            });
            delete window.__packCompareFrame;
          })()`);
          if (restore) await this.rendererCall(active, restore);
        }
      } finally {
        if (this.active === active && !active.closed) {
          contents.setZoomFactor?.(previousZoom);
          this.applyLayout(active);
        }
      }
    }
  }

  async capturePatternStructure(bindingValue: PackPreviewBindingV1): Promise<Record<string, unknown>> {
    const binding = packPreviewBindingSchemaV1.parse(bindingValue);
    const active = this.active;
    const execute = active?.view.webContents.mainFrame.executeJavaScript;
    if (!active || !this.isCurrent(active) || !active.ready ||
        JSON.stringify(active.binding) !== JSON.stringify(binding) || !execute) {
      throw new PackPreviewRendererHostError("The isolated Pack preview is not ready for structural capture.");
    }
    const result = await this.rendererCall(
      active,
      execute.call(active.view.webContents.mainFrame, previewStructureScript, true),
    );
    if (!result || typeof result !== "object") {
      throw new PackPreviewRendererHostError("The isolated Pack preview returned an invalid structure.");
    }
    return result as Record<string, unknown>;
  }

  async inspectConsumer(bindingValue: PackPreviewBindingV1): Promise<{
    identities: Array<{
      identityId: string;
      componentId: string;
      exportName: string;
      placementId: string;
      regionId: string;
    }>;
    visibleText: string[];
  }> {
    const binding = packPreviewBindingSchemaV1.parse(bindingValue);
    const active = this.active;
    const execute = active?.view.webContents.mainFrame.executeJavaScript;
    if (!active || !this.isCurrent(active) || !active.ready ||
        JSON.stringify(active.binding) !== JSON.stringify(binding) || !execute) {
      throw new PackPreviewRendererHostError("The isolated consumer preview is unavailable.");
    }
    const result = await this.rendererCall(active, execute.call(active.view.webContents.mainFrame, `(() => {
      const identities = [...document.querySelectorAll("[data-pack-identity]")].map((node) => ({
        identityId: node.getAttribute("data-pack-identity") ?? "",
        componentId: node.getAttribute("data-pack-component") ?? "",
        exportName: node.getAttribute("data-pack-export") ?? "",
        placementId: node.getAttribute("data-pack-placement") ?? "",
        regionId: node.getAttribute("data-pack-region") ?? "",
      }));
      const visibleText = (document.body.innerText ?? "")
        .split(/\\n+/u).map((value) => value.trim()).filter(Boolean);
      return { identities, visibleText };
    })()`, true));
    if (!result || typeof result !== "object") {
      throw new PackPreviewRendererHostError("The isolated consumer preview returned no DOM result.");
    }
    return result as {
      identities: Array<{
        identityId: string; componentId: string; exportName: string;
        placementId: string; regionId: string;
      }>;
      visibleText: string[];
    };
  }

  async driveConsumerControl(
    bindingValue: PackPreviewBindingV1,
    controlId: string,
  ): Promise<void> {
    const binding = packPreviewBindingSchemaV1.parse(bindingValue);
    const active = this.active;
    const execute = active?.view.webContents.mainFrame.executeJavaScript;
    if (!active || !this.isCurrent(active) || !active.ready ||
        JSON.stringify(active.binding) !== JSON.stringify(binding) || !execute) {
      throw new PackPreviewRendererHostError("The isolated consumer preview is unavailable.");
    }
    const clicked = await this.rendererCall(active, execute.call(active.view.webContents.mainFrame, `(() => {
      const expected = ${JSON.stringify(controlId)};
      const control = [...document.querySelectorAll(
        "[data-pack-control-id],[data-control-id],[aria-controls],button,a,input,select,textarea"
      )].find((node) =>
        node.id === expected ||
        node.getAttribute("name") === expected ||
        node.getAttribute("aria-label") === expected ||
        node.getAttribute("data-pack-control-id") === expected ||
        node.getAttribute("data-control-id") === expected);
      if (!(control instanceof HTMLElement)) return false;
      control.click();
      return true;
    })()`, true));
    if (clicked !== true) {
      throw new PackPreviewRendererHostError(`Pack control "${controlId}" is not rendered.`);
    }
  }

  async open(inputValue: PackPreviewRendererHostOpenV1): Promise<PackPreviewRendererHostHandle> {
    if (this.active || this.opening) throw new Error("Close the current Pack preview before opening another.");
    const binding = packPreviewBindingSchemaV1.parse(inputValue.binding);
    this.opening = true;
    const generation = ++this.openGeneration;
    this.openingBinding = binding;
    try {
      return await this.openCurrent(inputValue, generation);
    } finally {
      if (this.openGeneration === generation) {
        this.opening = false;
        this.openingBinding = undefined;
      }
    }
  }

  private async openCurrent(
    inputValue: PackPreviewRendererHostOpenV1,
    generation: number,
  ): Promise<PackPreviewRendererHostHandle> {
    const binding = packPreviewBindingSchemaV1.parse(inputValue.binding);
    const component = packComponentSchemaV1.parse(inputValue.component);
    const profile = packRenderProfileSchemaV1.parse(inputValue.profile);
    const build = packBuildResultSchemaV1.parse(inputValue.build);
    const snapshot = packSurfaceSnapshotSchemaV1.parse(inputValue.snapshot);
    const consumerExample = inputValue.consumerExample
      ? packPreviewConsumerExampleSchemaV1.parse(inputValue.consumerExample)
      : undefined;
    validatePackPreviewCommand({
      schemaVersion: 1,
      binding,
      kind: "render",
      snapshot,
    }, binding, component);
    this.validateResources(inputValue.resources);
    this.validateAssets(inputValue.assets, component);
    this.validateBuild(inputValue, binding, component, build);
    if (!this.options.isCurrent(binding)) throw new PackPreviewRendererHostError("The Pack preview identity is stale.");

    const bootstrapBytes = await this.options.loadPreviewBootstrap();
    if (!(bootstrapBytes instanceof Uint8Array) || bootstrapBytes.byteLength === 0 ||
        bootstrapBytes.byteLength > 1024 * 1024) {
      throw new PackPreviewRendererHostError("The Pack preview bootstrap is invalid.");
    }
    this.assertOpenCurrent(generation, binding);
    const resourceBytes = inputValue.resources.reduce((total, resource) => total + resource.bytes.byteLength, 0) +
      inputValue.assets.reduce((total, asset) => total + asset.bytes.byteLength, 0);
    if (resourceBytes + bootstrapBytes.byteLength > packLimitsV1.outputBytes) {
      throw new PackPreviewRendererHostError("The Pack preview resource limit was reached.");
    }
    const scopeId = randomUUID();
    const scriptNonce = randomBytes(16).toString("base64");
    const partition = `pack-preview-${scopeId}`;
    const entryUrl = resourceUrl(scopeId, "index.html");
    const resources = new Map<string, PackPreviewResourceV1>();
    let session: PackPreviewSessionPort;
    try {
      const assetUrls = new Map(inputValue.assets.map((asset) =>
        [asset.assetId, resourceUrl(scopeId, `assets/${asset.handle}`)]));
      for (const resource of inputValue.resources) {
        const bytes = resource.mimeType === "text/css"
          ? this.rewriteAssetUrls(resource.bytes, assetUrls)
          : new Uint8Array(resource.bytes);
        resources.set(resourceUrl(scopeId, resource.path), {
          ...resource,
          bytes,
          sha256: digest(bytes),
        });
      }
      for (const asset of inputValue.assets) {
        resources.set(resourceUrl(scopeId, `assets/${asset.handle}`), {
          path: `assets/${asset.handle}`,
          mimeType: asset.mimeType,
          bytes: new Uint8Array(asset.bytes),
          sha256: asset.sha256,
        });
      }
      const transformedBytes = [...resources.values()]
        .reduce((total, resource) => total + resource.bytes.byteLength, 0);
      if (transformedBytes + bootstrapBytes.byteLength > packLimitsV1.outputBytes ||
          resources.size + 2 > packLimitsV1.files) {
        throw new PackPreviewRendererHostError("The Pack preview resource limit was reached.");
      }
      resources.set(resourceUrl(scopeId, previewBootstrapPath), {
        path: previewBootstrapPath,
        mimeType: "text/javascript",
        bytes: new Uint8Array(bootstrapBytes),
        sha256: digest(bootstrapBytes),
      });
      const stylesheetPath = inputValue.build.outputs.find((output) =>
        output.path === inputValue.entryPath.replace(/\.js$/u, ".css") &&
        output.role === "built-css" &&
        resources.has(resourceUrl(scopeId, output.path)))?.path ?? null;
      const htmlBytes = new TextEncoder().encode(previewHtml(
        scriptNonce,
        binding,
        component.componentId,
        inputValue.entryPath,
        stylesheetPath,
        consumerExample,
      ));
      resources.set(entryUrl, {
        path: "index.html",
        mimeType: "text/html",
        bytes: htmlBytes,
        sha256: digest(htmlBytes),
      });
      session = this.options.createSession(partition);
    } catch (error) {
      for (const resource of resources.values()) resource.bytes.fill(0);
      resources.clear();
      throw error;
    }

    let view: PackPreviewWebContentsViewPort;
    try {
      view = this.options.createView({
        webPreferences: {
          session,
          preload: this.options.preloadPath,
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          devTools: false,
          webSecurity: true,
          webviewTag: false,
          disableBlinkFeatures: "WebRTC",
          allowRunningInsecureContent: false,
          spellcheck: false,
          // The hidden preview must keep its heartbeat while the host compares it off screen.
          backgroundThrottling: false,
        },
      });
      view.webContents.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
      view.setVisible(false);
    } catch (error) {
      await Promise.allSettled([
        session.closeAllConnections(),
        session.clearStorageData(),
        session.clearCache(),
      ]);
      for (const resource of resources.values()) resource.bytes.fill(0);
      resources.clear();
      throw error;
    }
    const active: ActivePreview = {
      scopeId,
      entryUrl,
      binding,
      component,
      snapshot,
      view,
      layout: {
        schemaVersion: 1,
        visible: false,
        bounds: { x: 0, y: 0, width: 0, height: 0 },
      },
      session,
      resources,
      timer: null,
      ready: false,
      heartbeatSequence: 0,
      lastHeartbeatAt: this.now(),
      eventWindowStart: this.now(),
      eventsInWindow: 0,
      scriptNonce,
      closed: false,
      initialNavigationAllowed: true,
      downloadListener: (event, item) => {
        event.preventDefault();
        item.cancel();
      },
      closing: null,
      stop: new AbortController(),
    };
    this.active = active;
    try {
      this.installPolicy(active, entryUrl);
      active.timer = (this.options.setInterval ?? setInterval)(
        () => this.checkWatchdog(active),
        Math.min(1000, packLimitsV1.previewDeadlineMs),
      );
      view.once("closed", () => { void this.closeActive(active, "closed", false); });
      void view.loadURL(entryUrl).then(() => {
        active.initialNavigationAllowed = false;
      }).catch(() => this.closeActive(active, "policy"));
    } catch (error) {
      await this.closeActive(active, "policy");
      throw error;
    }

    return {
      binding: { ...binding },
      send: (command) => this.send(active, command),
      setLayout: (layout) => this.setLayout(active, layout),
      close: () => this.closeActive(active, "closed"),
    };
  }

  close(reason: "stale" | "timeout" | "crash" | "policy" | "closed" = "closed"): Promise<void> {
    this.openGeneration += 1;
    this.opening = false;
    this.openingBinding = undefined;
    return this.active ? this.closeActive(this.active, reason) : Promise.resolve();
  }

  closeBinding(
    bindingValue: PackPreviewBindingV1,
    reason: "stale" | "timeout" | "crash" | "policy" | "closed" = "closed",
  ): Promise<void> {
    const binding = packPreviewBindingSchemaV1.parse(bindingValue);
    if (this.active && JSON.stringify(this.active.binding) === JSON.stringify(binding)) {
      return this.closeActive(this.active, reason);
    }
    if (this.openingBinding && JSON.stringify(this.openingBinding) === JSON.stringify(binding)) {
      this.openGeneration += 1;
      this.opening = false;
      this.openingBinding = undefined;
    }
    return Promise.resolve();
  }

  private validateBuild(
    input: PackPreviewRendererHostOpenV1,
    binding: PackPreviewBindingV1,
    component: PackComponentV1,
    build: PackBuildResultV1,
  ): void {
    const entryPath = packPathSchema.parse(input.entryPath);
    if (build.status !== "succeeded" ||
        build.buildHash !== binding.buildHash ||
        build.binding.candidateId !== binding.candidateId ||
        build.binding.candidateRevision !== binding.candidateRevision ||
        build.binding.candidateHash !== binding.candidateHash) {
      throw new PackPreviewRendererHostError("The Pack preview build does not match the current candidate.");
    }
    const calculatedBuildHash = digest(new TextEncoder().encode(JSON.stringify([
      build.binding,
      build.outputs.map((output) => [output.path, output.byteCount, output.sha256]),
    ])));
    if (calculatedBuildHash !== build.buildHash) {
      throw new PackPreviewRendererHostError("The Pack preview build hash is invalid.");
    }
    if (!/^build\/(?:[A-Za-z][A-Za-z0-9._-]*|pattern-[A-Za-z][A-Za-z0-9._-]*)\.js$/u.test(entryPath) ||
        !build.outputs.some((output) =>
          output.path === entryPath && output.role === "built-js" && output.mime === "text/javascript")) {
      throw new PackPreviewRendererHostError("The Pack preview component entry is missing.");
    }
    const selectedOutputs = selectPackPreviewBuildOutputs(build.outputs, entryPath);
    if (selectedOutputs.some((output) =>
      !input.resources.some((resource) =>
        resource.path === output.path &&
        resource.sha256 === output.sha256 &&
        resource.bytes.byteLength === output.byteCount &&
        resource.mimeType === output.mime)) ||
        input.resources.some((resource) => !selectedOutputs.some((output) => output.path === resource.path))) {
      throw new PackPreviewRendererHostError("The Pack preview resources do not match the selected build output.");
    }
  }

  private validateResources(resources: readonly PackPreviewResourceV1[]): void {
    if (!Array.isArray(resources) || resources.length === 0 || resources.length > packLimitsV1.files - 2) {
      throw new Error("The Pack preview resource count is invalid.");
    }
    const paths = new Set<string>();
    let totalBytes = 0;
    for (const resource of resources) {
      const path = packPathSchema.parse(resource.path);
      packHashSchema.parse(resource.sha256);
      if (paths.has(path)) throw new Error("The Pack preview has duplicate resource paths.");
      if (path === "index.html" || path === previewBootstrapPath) {
        throw new Error("The Pack preview document and bootstrap are app-owned.");
      }
      paths.add(path);
      totalBytes += resource.bytes instanceof Uint8Array ? resource.bytes.byteLength : 0;
      if (!(resource.bytes instanceof Uint8Array) ||
          resource.bytes.byteLength > 32 * 1024 * 1024 ||
          totalBytes > packLimitsV1.outputBytes ||
          digest(resource.bytes) !== resource.sha256 ||
          !previewMimeTypes.has(resource.mimeType)) {
        throw new Error("A Pack preview resource is invalid.");
      }
    }
  }

  private validateAssets(assets: readonly PackPreviewAssetV1[], component: PackComponentV1): void {
    if (!Array.isArray(assets) || assets.length > packLimitsDependencyV1.icons + 128) {
      throw new PackPreviewRendererHostError("The Pack preview asset count is invalid.");
    }
    const assetIds = new Set<string>();
    const handles = new Set<string>();
    let totalBytes = 0;
    for (const asset of assets) {
      const assetId = packIdSchema.parse(asset.assetId);
      const handle = packIdSchema.parse(asset.handle);
      packHashSchema.parse(asset.sha256);
      if (!component.assetIds.includes(assetId) || assetIds.has(assetId) || handles.has(handle)) {
        throw new PackPreviewRendererHostError("The Pack preview asset identity is invalid.");
      }
      if (!(asset.bytes instanceof Uint8Array) ||
          asset.bytes.byteLength > 32 * 1024 * 1024 ||
          !previewMimeTypes.has(asset.mimeType) ||
          digest(asset.bytes) !== asset.sha256) {
        throw new PackPreviewRendererHostError("A Pack preview asset is invalid.");
      }
      assetIds.add(assetId);
      handles.add(handle);
      totalBytes += asset.bytes.byteLength;
      if (totalBytes > packLimitsDependencyV1.packageBytes) {
        throw new PackPreviewRendererHostError("The Pack preview asset limit was reached.");
      }
    }
    if (assetIds.size !== component.assetIds.length) {
      throw new PackPreviewRendererHostError("A declared Pack preview asset is missing.");
    }
  }

  private rewriteAssetUrls(
    source: Uint8Array,
    assetUrls: ReadonlyMap<string, string>,
  ): Uint8Array {
    let css: string;
    try {
      css = new TextDecoder("utf-8", { fatal: true }).decode(source);
    } catch {
      throw new PackPreviewRendererHostError("A Pack CSS resource is not valid UTF-8.");
    }
    for (const [assetId, url] of assetUrls) {
      const escapedId = assetId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      css = css.replace(new RegExp(`pack-asset://${escapedId}(?![A-Za-z0-9._-])`, "g"), url);
    }
    if (css.includes("pack-asset://")) {
      throw new PackPreviewRendererHostError("Pack CSS references an undeclared asset.");
    }
    return new TextEncoder().encode(css);
  }

  private installPolicy(active: ActivePreview, entryUrl: string): void {
    const { session } = active;
    const allowed = active.resources;
    session.webRequest.onBeforeRequest({ urls: ["<all_urls>"] }, (details, callback) => {
      const requestAllowed = details.method === "GET" && this.isCurrent(active) && allowed.has(details.url);
      callback({ cancel: !requestAllowed });
      if (!requestAllowed) void this.closeActive(active, this.isCurrent(active) ? "policy" : "stale");
    });
    session.protocol.handle(packPreviewScheme, (request) => {
      const resource = request.method === "GET" ? allowed.get(request.url) : undefined;
      if (!resource || !this.isCurrent(active)) {
        void this.closeActive(active, this.isCurrent(active) ? "policy" : "stale");
        return new Response(null, { status: 404, headers: responseHeaders("text/plain") });
      }
      if (digest(resource.bytes) !== resource.sha256) {
        void this.closeActive(active, "policy");
        return new Response(null, { status: 404, headers: responseHeaders("text/plain") });
      }
      return new Response(Buffer.from(resource.bytes), {
        status: 200,
        headers: responseHeaders(resource.mimeType, resource.path === "index.html" ? active.scriptNonce : undefined),
      });
    });
    session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    session.setPermissionCheckHandler(() => false);
    session.setDevicePermissionHandler(() => false);
    session.on("will-download", active.downloadListener);

    const contents = active.view.webContents;
    contents.on("before-input-event", (event, input) => {
      const key = input.key.toLowerCase();
      const modifier = input.control || input.meta;
      if ((modifier && ["c", "x", "v", "insert"].includes(key)) ||
          (input.shift && key === "insert")) {
        event.preventDefault();
      }
    });
    contents.on("context-menu", (event) => event.preventDefault());
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    contents.on("will-navigate", (event, url) => {
      if (active.initialNavigationAllowed && url === entryUrl) {
        active.initialNavigationAllowed = false;
        return;
      }
      event.preventDefault();
      void this.closeActive(active, "policy");
    });
    contents.on("will-redirect", (event) => {
      event.preventDefault();
      void this.closeActive(active, "policy");
    });
    contents.on("will-attach-webview", (event) => event.preventDefault());
    contents.on("render-process-gone", () => { void this.closeActive(active, "crash"); });
    contents.on("did-finish-load", () => { active.initialNavigationAllowed = false; });
    contents.on("did-finish-load", () => {
      try {
        this.send(active, {
          schemaVersion: 1,
          binding: active.binding,
          kind: "render",
          snapshot: this.initialSnapshot(active),
        });
      } catch {
        void this.closeActive(active, "stale");
      }
    });
    let sandboxProbeReceived = false;
    contents.on("ipc-message", (_event, channel, ...args) => {
      if (_event.sender !== contents || _event.senderFrame !== contents.mainFrame ||
          _event.senderFrame.url !== active.entryUrl ||
          args.length !== 1) {
        void this.closeActive(active, "policy");
        return;
      }
      if (channel === "pack-preview:native-sandbox-probe" &&
          this.options.onNativeSandboxProbe && !sandboxProbeReceived && typeof args[0] === "boolean" &&
          this.isCurrent(active)) {
        sandboxProbeReceived = true;
        this.options.onNativeSandboxProbe(args[0]);
        return;
      }
      if (channel !== packPreviewChannels.event) {
        void this.closeActive(active, "policy");
        return;
      }
      this.receive(active, args[0]);
    });
  }

  private receive(active: ActivePreview, value: unknown): void {
    if (!this.isCurrent(active)) {
      void this.closeActive(active, "stale");
      return;
    }
    if (!isBoundedPreviewMessage(value)) {
      void this.closeActive(active, "policy");
      return;
    }
    const now = this.now();
    if (now - active.eventWindowStart >= 1000) {
      active.eventWindowStart = now;
      active.eventsInWindow = 0;
    }
    if (++active.eventsInWindow > previewEventLimitPerSecond) {
      void this.closeActive(active, "policy");
      return;
    }
    let event: PackPreviewEventV1;
    try {
      event = validatePackPreviewEvent(value, active.binding, active.component);
    } catch {
      void this.closeActive(active, "policy");
      return;
    }
    if (event.kind === "ready") {
      if (active.ready) {
        void this.closeActive(active, "policy");
        return;
      }
      active.ready = true;
      active.lastHeartbeatAt = this.now();
      this.applyLayout(active);
      if (active.layout.visible) active.view.focus();
    } else if (event.kind === "closed") {
      try { this.options.onEvent(event); } catch {
        void this.closeActive(active, "policy");
        return;
      }
      void this.closeActive(active, event.reason?.code === "preview-crash" ? "crash" : "closed");
      return;
    } else if (event.kind === "heartbeat") {
      if (!active.ready || event.sequence !== active.heartbeatSequence + 1) {
        void this.closeActive(active, "policy");
        return;
      }
      active.heartbeatSequence = event.sequence;
      active.lastHeartbeatAt = this.now();
    } else if (!active.ready) {
      void this.closeActive(active, "policy");
      return;
    }
    try { this.options.onEvent(event); } catch {
      void this.closeActive(active, "policy");
      return;
    }
  }

  private send(active: ActivePreview, value: unknown): void {
    if (!this.isCurrent(active)) {
      void this.closeActive(active, "stale");
      throw new PackPreviewRendererHostError("The Pack preview identity is stale.");
    }
    const command = validatePackPreviewCommand(value, active.binding, active.component);
    if (active.closed || active.view.isDestroyed() || active.view.webContents.isDestroyed()) {
      throw new PackPreviewRendererHostError("The Pack preview is closed.");
    }
    if (command.kind === "close") {
      void this.closeActive(active, "closed");
      return;
    }
    active.view.webContents.send(packPreviewChannels.command, command);
  }

  private initialSnapshot(active: ActivePreview): PackSurfaceSnapshotV1 {
    return active.snapshot;
  }

  private setLayout(active: ActivePreview, value: PackPreviewLayoutV1): void {
    if (!this.isCurrent(active)) {
      void this.closeActive(active, "stale");
      return;
    }
    const wasVisible = active.layout.visible;
    active.layout = packPreviewLayoutSchemaV1.parse(value);
    this.applyLayout(active);
    if (!wasVisible && active.layout.visible && active.ready) active.view.focus();
  }

  private applyLayout(active: ActivePreview): void {
    if (!active.layout.visible || !active.ready) {
      active.view.setVisible(false);
      return;
    }
    active.view.setBounds(active.layout.bounds);
    active.view.setVisible(true);
  }

  private checkWatchdog(active: ActivePreview): void {
    if (active.closed) return;
    if (!this.isCurrent(active)) {
      void this.closeActive(active, "stale");
      return;
    }
    if (this.now() - active.lastHeartbeatAt >= packLimitsV1.previewDeadlineMs) {
      void this.closeActive(active, "timeout");
    }
  }

  private isCurrent(active: ActivePreview): boolean {
    return this.active === active && !active.closed && this.options.isCurrent(active.binding);
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  private assertOpenCurrent(generation: number, binding: PackPreviewBindingV1): void {
    if (generation !== this.openGeneration || !this.options.isCurrent(binding)) {
      throw new PackPreviewRendererHostError("The Pack preview identity is stale.");
    }
  }

  private closeActive(
    active: ActivePreview,
    reason: "stale" | "timeout" | "crash" | "policy" | "closed",
    closeView = true,
  ): Promise<void> {
    if (active.closing) return active.closing;
    if (active.closed) return Promise.resolve();
    active.closed = true;
    active.stop.abort();
    if (this.active === active) this.active = undefined;
    if (active.timer !== null) (this.options.clearInterval ?? clearInterval)(active.timer);
    active.session.webRequest.onBeforeRequest({ urls: ["<all_urls>"] }, null);
    active.session.protocol.unhandle(packPreviewScheme);
    active.session.setPermissionRequestHandler(null);
    active.session.setPermissionCheckHandler(null);
    active.session.setDevicePermissionHandler(null);
    active.session.off("will-download", active.downloadListener);
    let viewClose = Promise.resolve();
    if (closeView && !active.view.isDestroyed()) {
      try { viewClose = active.view.close(); } catch { /* Continue revoking the session after a view-close error. */ }
    }
    for (const resource of active.resources.values()) resource.bytes.fill(0);
    active.resources.clear();
    active.closing = Promise.allSettled([
      Promise.resolve().then(() => active.session.closeAllConnections()),
      Promise.resolve().then(() => active.session.clearStorageData()),
      Promise.resolve().then(() => active.session.clearCache()),
      viewClose,
    ]).then((results) => {
      try { this.options.onClosed(reason, active.binding); } catch { /* Cleanup must complete even if the owner callback fails. */ }
      const failure = results.find((result) => result.status === "rejected");
      if (failure?.status === "rejected") throw failure.reason;
    });
    return active.closing;
  }
}

export function registerPackPreviewScheme(protocol: {
  registerSchemesAsPrivileged(schemes: Array<{ scheme: string; privileges: {
    standard: boolean;
    secure: boolean;
    supportFetchAPI: boolean;
    corsEnabled: boolean;
  } }>): void;
}, additionalSchemes: readonly string[] = []): void {
  protocol.registerSchemesAsPrivileged([packPreviewScheme, ...additionalSchemes].map((scheme) => ({
    scheme,
    privileges: { standard: true, secure: true, supportFetchAPI: false, corsEnabled: false },
  })));
}

function resourceUrl(scopeId: string, resourcePath: string): string {
  return `${packPreviewScheme}://${scopeId}/${resourcePath.split("/").map(encodeURIComponent).join("/")}`;
}

function digest(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function isBoundedPreviewMessage(value: unknown): boolean {
  const ancestors = new Set<object>();
  let bytes = 0;
  let nodes = 0;
  const add = (count: number) => {
    bytes += count;
    return bytes <= previewMessageLimitBytes;
  };
  const visit = (item: unknown, depth: number): boolean => {
    if (++nodes > packLimitsV1.jsonNodes || depth > packLimitsV1.jsonDepth) return false;
    if (item === null) return add(4);
    if (typeof item === "boolean") return add(item ? 4 : 5);
    if (typeof item === "number") {
      return Number.isFinite(item) && add(previewMessageEncoder.encode(JSON.stringify(item)).byteLength);
    }
    if (typeof item === "string") {
      return add(previewMessageEncoder.encode(JSON.stringify(item)).byteLength);
    }
    if (typeof item !== "object" || ancestors.has(item)) return false;
    const prototype = Object.getPrototypeOf(item);
    if (!Array.isArray(item) && prototype !== Object.prototype && prototype !== null) return false;
    ancestors.add(item);
    try {
      if (Array.isArray(item)) {
        if (!add(2 + Math.max(0, item.length - 1))) return false;
        return item.every((child) => visit(child, depth + 1));
      }
      const entries = Object.entries(item);
      if (!add(2 + Math.max(0, entries.length - 1))) return false;
      return entries.every(([key, child]) =>
        add(previewMessageEncoder.encode(JSON.stringify(key)).byteLength + 1) &&
        visit(child, depth + 1));
    } finally {
      ancestors.delete(item);
    }
  };
  try {
    return visit(value, 0);
  } catch {
    return false;
  }
}

const previewMimeTypes = new Set([
  "text/javascript",
  "text/css",
  "application/json",
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/svg+xml",
  "font/woff2",
]);

function responseHeaders(mimeType: string, scriptNonce?: string): HeadersInit {
  return {
    "Cache-Control": "no-store",
    "Content-Security-Policy": scriptNonce
      ? packPreviewCsp.replace("script-src 'self'", `script-src 'self' 'nonce-${scriptNonce}'`)
      : packPreviewCsp,
    "Content-Type": mimeType,
    "Cross-Origin-Resource-Policy": "same-origin",
    "Permissions-Policy": "clipboard-read=(), clipboard-write=(), camera=(), microphone=(), geolocation=(), usb=(), hid=(), serial=(), bluetooth=(), fullscreen=()",
    "X-Content-Type-Options": "nosniff",
  };
}
