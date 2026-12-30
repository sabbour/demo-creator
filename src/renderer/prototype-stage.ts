import {
  prototypeStageChannel,
  prototypeStageDispatchSchemaV1,
  prototypeStageMessageSchemaV1,
  type PrototypeInteractionManifestV1,
  type PrototypeStageDispatchV1,
  type PrototypeStageHost,
  type PrototypeStageSnapshotV1,
} from "../shared/prototype-stage.js";

interface PrototypeStageHostOptions {
  instanceId?: string;
  timeoutMs?: number;
  onReady?: (snapshot: PrototypeStageSnapshotV1) => void;
  onClose?: (reason: string) => void;
  onSnapshot?: (snapshot: PrototypeStageSnapshotV1) => void;
  onNavigationBlocked?: () => void;
  onMotion?: (event: import("../shared/prototype-motion.js").PrototypeMotionEvent) => void;
  onKey?: (event: KeyboardEvent) => void;
}

const frames = new WeakMap<HTMLIFrameElement, PrototypeStageHost>();
const instances = new Map<string, PrototypeStageHost>();

export function getPrototypeStageHost(frameOrId: HTMLIFrameElement | string): PrototypeStageHost | undefined {
  return typeof frameOrId === "string" ? instances.get(frameOrId) : frames.get(frameOrId);
}

export function createPrototypeStageHost(
  frame: HTMLIFrameElement,
  manifest: PrototypeInteractionManifestV1,
  options: PrototypeStageHostOptions = {},
): PrototypeStageHost {
  getPrototypeStageHost(frame)?.close();
  const instanceId = options.instanceId ?? globalThis.crypto.randomUUID();
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u.test(instanceId) || instances.has(instanceId)) {
    throw new Error("The Prototype stage instance ID is invalid or already active.");
  }
  const timeout = options.timeoutMs ?? 10_000;
  const requests = new Map<string, { resolve: (snapshot: PrototypeStageSnapshotV1) => void; reject: (error: Error) => void; timer: number }>();
  let activeRequest: string | undefined;
  let channel = new MessageChannel();
  let closed = false;
  let sent = false;
  let state: PrototypeStageSnapshotV1 | undefined;
  let resolveReady!: (snapshot: PrototypeStageSnapshotV1) => void;
  let rejectReady!: (error: Error) => void;
  const ready = new Promise<PrototypeStageSnapshotV1>((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
  void ready.catch(() => undefined);
  const readyTimer = window.setTimeout(() => close("The Prototype preview did not become ready."), timeout);
  const observer = new MutationObserver(() => { if (!frame.isConnected) close("The Prototype preview was removed."); });
  observer.observe(document.documentElement, { childList: true, subtree: true });
  const close = (reason = "The Prototype preview closed.") => {
    if (closed) return;
    closed = true;
    clearTimeout(readyTimer);
    observer.disconnect();
    window.removeEventListener("pagehide", pagehide);
    frame.removeEventListener("load", hello);
    frame.removeEventListener("prototype-stage-navigation-blocked", navigationBlocked);
    if (sent) {
      try { channel.port1.postMessage({ type: "close", instanceId }); } catch { /* The frame already closed. */ }
    }
    channel.port1.close();
    channel.port2.close();
    for (const request of requests.values()) {
      clearTimeout(request.timer);
      request.reject(new Error(reason));
    }
    requests.clear();
    if (!state) rejectReady(new Error(reason));
    if (frames.get(frame) === host) frames.delete(frame);
    if (instances.get(instanceId) === host) instances.delete(instanceId);
    options.onClose?.(reason);
  };
  const pagehide = () => close("The Prototype preview closed with the window.");
  const navigationBlocked = () => options.onNavigationBlocked?.();
  const request = (message: "getSnapshot" | "dispatch", action?: PrototypeStageDispatchV1): Promise<PrototypeStageSnapshotV1> => {
    if (closed) return Promise.reject(new Error("The Prototype preview is closed."));
    if (!state) return Promise.reject(new Error("The Prototype preview is not ready."));
    if (message === "dispatch" && action) {
      const parsed = prototypeStageDispatchSchemaV1.safeParse(action);
      if (!parsed.success) return Promise.reject(new Error("Invalid interaction request."));
      const screen = manifest.screens.find((screen) => screen.screenId === state?.activeScreenId);
      if (!screen || !manifest.interactions.some((interaction) =>
        interaction.screenId === screen.screenId && interaction.interactionId === action.interactionId)) {
        return Promise.reject(new Error(`Interaction "${action.interactionId}" is not available on the active screen.`));
      }
    }
    const requestId = globalThis.crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => {
        requests.delete(requestId);
        if (message === "dispatch") channel.port1.postMessage({ type: "cancel", instanceId, requestId });
        reject(new Error("The Prototype interaction timed out."));
      }, timeout);
      requests.set(requestId, { resolve, reject, timer });
      if (message === "dispatch") activeRequest = requestId;
      channel.port1.postMessage(message === "dispatch"
        ? { type: message, instanceId, requestId, action }
        : { type: message, instanceId, requestId });
    });
  };
  const hello = () => {
    if (closed || !frame.contentWindow) return;
    if (sent) {
      channel.port1.close();
      channel.port2.close();
      channel = new MessageChannel();
      listen();
    }
    sent = true;
    frame.contentWindow.postMessage({
      type: "hello", channel: prototypeStageChannel, instanceId,
    }, "*", [channel.port2]);
  };
  const listen = () => { channel.port1.onmessage = (event) => {
    if (closed) return;
    const parsed = prototypeStageMessageSchemaV1.safeParse(event.data);
    if (!parsed.success || parsed.data.instanceId !== instanceId || parsed.data.type === "hello" ||
        parsed.data.type === "getSnapshot" || parsed.data.type === "dispatch" || parsed.data.type === "cancel") return;
    const data = parsed.data;
    if (data.type === "ready") {
      if (state) {
        state = data.snapshot;
        options.onSnapshot?.(state);
        return;
      }
      state = data.snapshot;
      clearTimeout(readyTimer);
      resolveReady(state);
      options.onReady?.(state);
      return;
    }
    if (data.type === "close") {
      if (!frame.isConnected || !frame.src) close();
      return;
    }
    if (data.type === "motion" && data.requestId === activeRequest) { options.onMotion?.(data.event); return; }
    if (data.type === "key") { options.onKey?.(new KeyboardEvent("keydown", data)); return; }
    if (data.type === "snapshot" && !data.requestId) {
      if (state) state = data.snapshot;
      options.onSnapshot?.(data.snapshot);
      return;
    }
    if (data.type === "error" && !data.requestId) { close(data.error); return; }
    if (data.type === "error" || data.type === "result" || data.type === "snapshot") {
      if (!data.requestId) return;
      const pending = requests.get(data.requestId);
      if (!pending) return;
      if (activeRequest === data.requestId) activeRequest = undefined;
      clearTimeout(pending.timer);
      requests.delete(data.requestId);
      if (data.type === "error") pending.reject(new Error(data.error));
      else {
        if (state) state = data.snapshot;
        pending.resolve(data.snapshot);
      }
    }
  }; channel.port1.start(); };
  listen();
  const host: PrototypeStageHost = { instanceId, ready, getSnapshot: () => request("getSnapshot"),
    dispatch: (action) => request("dispatch", action),
    cancel: () => { if (activeRequest) channel.port1.postMessage({ type: "cancel", instanceId, requestId: activeRequest }); }, close: () => close() };
  frames.set(frame, host);
  instances.set(instanceId, host);
  window.addEventListener("pagehide", pagehide);
  frame.addEventListener("load", hello);
  frame.addEventListener("prototype-stage-navigation-blocked", navigationBlocked);
  if (frame.contentWindow && frame.src) {
    // The frame may already be loaded when an existing review is connected.
    if (frame.contentDocument?.readyState === "complete") hello();
  }
  return host;
}
