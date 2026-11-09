import {
  fluentButton,
  updateFluentButton
} from "./fluent.js";
import { ReferenceBrowserCleanup } from "./reference-browser-cleanup.js";
import type {
  ReferenceBrowserApi,
  ReferenceBrowserCapture,
  ReferenceBrowserCloseResult,
  ReferenceBrowserReadyState,
  ReferenceBrowserState
} from "../shared/reference-browser.js";

const captureLimitBytes = 8 * 1024 * 1024;
const captureLimitPixels = 16 * 1024 * 1024;
const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export function isAcceptedReferenceBrowserState(
  value: unknown,
  browserId: string,
  ownerGeneration: number,
  previous?: ReferenceBrowserState
): value is ReferenceBrowserState {
  if (!isProtocolV2State(value) ||
      value.browserId !== browserId ||
      value.ownerGeneration !== ownerGeneration) {
    return false;
  }
  return !previous || (previous.kind !== "stopped" &&
    value.navigationGeneration >= previous.navigationGeneration &&
    value.controlEpoch >= previous.controlEpoch &&
    value.overlayEpoch >= previous.overlayEpoch
  );
}

export function getReferenceBrowserControlActions(
  state: ReferenceBrowserState | null,
  transitionPending = false
): { takeOver: boolean; giveControlBack: boolean } {
  if (!state || state.kind !== "ready" || state.protocolVersion !== 2 ||
      !state.visible || state.overlayHidden || transitionPending ||
      state.controlState === "taking-over" || state.controlState === "returning" ||
      state.driverKind !== "synthetic-fixture" || !state.taskBound) {
    return { takeOver: false, giveControlBack: false };
  }
  return {
    takeOver: state.controlState === "agent",
    giveControlBack: state.controlState === "manual"
  };
}

export function getReferenceBrowserControlLabel(
  state: ReferenceBrowserState | null
): string {
  if (!state) return "Ready to open the local synthetic fixture.";
  if (state.kind === "stopped") return "Browser stopped.";
  if (state.driverKind !== "synthetic-fixture" || !state.taskBound) {
    return state.controlState === "manual"
      ? "Manual control. No agent task is connected."
      : "No connected synthetic fixture driver.";
  }
  if (state.controlState === "agent") return "Playwright fixture driver is connected.";
  if (state.controlState === "manual") {
    return "Manual control. The Playwright fixture driver is paused.";
  }
  return "Playwright fixture driver handoff is in progress.";
}

export function isCurrentLocalCapture(
  capture: ReferenceBrowserCapture,
  state: ReferenceBrowserReadyState,
  operationIsCurrent = true
): boolean {
  return operationIsCurrent &&
    state.visible &&
    !state.overlayHidden &&
    state.controlState !== "taking-over" &&
    state.controlState !== "returning" &&
    capture.kind === "local-only" &&
    capture.browserId === state.browserId &&
    capture.ownerGeneration === state.ownerGeneration &&
    capture.navigationGeneration === state.navigationGeneration &&
    capture.supplyState === "unreviewed" &&
    capture.maySend === false &&
    capture.png instanceof Uint8Array &&
    capture.png.byteLength > 0 &&
    capture.png.byteLength <= captureLimitBytes &&
    Number.isSafeInteger(capture.pixelWidth) && capture.pixelWidth > 0 &&
    Number.isSafeInteger(capture.pixelHeight) && capture.pixelHeight > 0 &&
    capture.pixelWidth * capture.pixelHeight <= captureLimitPixels &&
    hasPngHeader(capture) &&
    typeof capture.capturedAt === "string" &&
    capture.capturedAt.length <= 64 &&
    Number.isFinite(Date.parse(capture.capturedAt)) &&
    /^[a-f0-9]{64}$/i.test(capture.sha256);
}

function hasPngHeader(capture: ReferenceBrowserCapture): boolean {
  if (capture.png.byteLength < 33 ||
      pngSignature.some((byte, index) => capture.png[index] !== byte)) {
    return false;
  }
  try {
    const header = new DataView(
      capture.png.buffer,
      capture.png.byteOffset,
      capture.png.byteLength
    );
    return header.getUint32(8, false) === 13 &&
      String.fromCharCode(...capture.png.subarray(12, 16)) === "IHDR" &&
      header.getUint32(16, false) === capture.pixelWidth &&
      header.getUint32(20, false) === capture.pixelHeight;
  } catch {
    return false;
  }
}

export async function closeReferenceBrowser(
  api: ReferenceBrowserApi,
  browserId: string,
  action: "close" | "cancel"
): Promise<ReferenceBrowserCloseResult | null> {
  try {
    return action === "cancel"
      ? await api.cancel(browserId)
      : await api.close(browserId);
  } catch {
    return null;
  }
}

export async function hideOverlayAfterAcknowledgement(
  api: ReferenceBrowserApi,
  state: ReferenceBrowserReadyState,
  showOverlay: (acknowledged: ReferenceBrowserReadyState) => void
): Promise<ReferenceBrowserReadyState> {
  if (state.overlayHidden) throw new Error("The browser is already hidden.");
  const result = await api.hideForOverlay(state.browserId, state.overlayEpoch);
  if (!isAcceptedReferenceBrowserState(result, state.browserId, state.ownerGeneration, state) ||
      result.kind !== "ready" ||
      !result.overlayHidden ||
      result.overlayEpoch <= state.overlayEpoch) {
    throw new Error("The browser hide was not acknowledged.");
  }
  showOverlay(result);
  return result;
}

export async function releaseOverlayBeforeLayout(
  api: ReferenceBrowserApi,
  state: ReferenceBrowserReadyState,
  hideOverlay: (released: ReferenceBrowserReadyState) => boolean,
  layout: (overlayEpoch: number) => Promise<void>
): Promise<ReferenceBrowserReadyState> {
  if (!state.overlayHidden) throw new Error("The browser overlay is not active.");
  const result = await api.releaseOverlay(state.browserId, state.overlayEpoch);
  if (!isAcceptedReferenceBrowserState(result, state.browserId, state.ownerGeneration, state) ||
      result.kind !== "ready" ||
      result.overlayHidden ||
      result.overlayEpoch <= state.overlayEpoch ||
      !hideOverlay(result)) {
    throw new Error("The overlay release was not acknowledged.");
  }
  await layout(result.overlayEpoch);
  return result;
}

export function revokeCaptureObjectUrl(
  url: string | null,
  revoke: (value: string) => void = (value) => URL.revokeObjectURL(value)
): void {
  if (url) revoke(url);
}

function isProtocolV2State(value: unknown): value is ReferenceBrowserState {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const state = value as Record<string, unknown>;
  const commonState = state.protocolVersion === 2 &&
    typeof state.browserId === "string" &&
    state.browserId.length > 0 &&
    Number.isSafeInteger(state.ownerGeneration) && (state.ownerGeneration as number) >= 0 &&
    Number.isSafeInteger(state.navigationGeneration) && (state.navigationGeneration as number) >= 0 &&
    Number.isSafeInteger(state.controlEpoch) && (state.controlEpoch as number) >= 0 &&
    Number.isSafeInteger(state.overlayEpoch) && (state.overlayEpoch as number) >= 0 &&
    state.supplyState === "unreviewed" &&
    state.maySend === false &&
    (state.driverKind === "none" || state.driverKind === "synthetic-fixture") &&
    typeof state.overlayHidden === "boolean";
  if (!commonState) return false;
  if (state.kind === "ready") {
    return typeof state.visible === "boolean" &&
      typeof state.taskBound === "boolean" &&
      (state.controlState === "agent" ||
        state.controlState === "taking-over" ||
        state.controlState === "manual" ||
        state.controlState === "returning");
  }
  return state.kind === "stopped" &&
    state.visible === false &&
    state.controlState === "stopped" &&
    state.taskBound === false &&
    (state.reason === "cancelled" ||
      state.reason === "context-changed" ||
      state.reason === "task-ended" ||
      state.reason === "operation-failed");
}

function mustGet<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`The browser fixture is missing ${selector}.`);
  return element;
}

function createButton(
  id: string,
  label: string,
  action: () => void,
  appearance: "primary" | "secondary" = "secondary"
): HTMLButtonElement {
  const button = fluentButton(label, {
    type: "button",
    appearance,
    className: appearance === "primary" ? "button button-primary" : "button button-quiet",
    "aria-label": label,
    title: label,
    disabled: true
  });
  button.id = id;
  button.addEventListener("click", () => action());
  return button;
}

export function mountReferenceBrowser(
  root: HTMLElement,
  api: ReferenceBrowserApi,
  closeHarness: () => void
): () => void {
  const toolbar = mustGet<HTMLElement>(root, "#browser-toolbar");
  const captureToolbar = mustGet<HTMLElement>(root, "#capture-toolbar");
  const harnessActions = mustGet<HTMLElement>(root, "#harness-actions");
  const slot = mustGet<HTMLElement>(root, "#browser-slot");
  const overlay = mustGet<HTMLElement>(root, "#browser-overlay");
  const status = mustGet<HTMLElement>(root, "#browser-control-status");
  const operationStatus = mustGet<HTMLElement>(root, "#browser-operation-status");
  const captureSection = mustGet<HTMLElement>(root, "#capture-result");
  const captureImage = document.createElement("img");
  captureImage.className = "reference-browser-capture";
  captureImage.alt = "Local capture of the synthetic browser viewport";
  const captureDetails = mustGet<HTMLElement>(root, "#capture-details");

  let browserId: string | null = null;
  const cleanup = new ReferenceBrowserCleanup();
  let recovering = true;
  let recoveryFailed = false;
  let ownerGeneration: number | null = null;
  let state: ReferenceBrowserState | null = null;
  let captureUrl: string | null = null;
  let opening = false;
  let controlPending = false;
  let overlayPending = false;
  let capturePending = false;
  let closing = false;
  let closeUncertain = false;
  let invalidated = false;
  let overlayVisible = false;
  let inactiveOverlayLatch = false;
  let disposed = false;
  let operationGeneration = 0;
  let captureGeneration = 0;
  let layoutSequence = 0;
  let layoutFrame: number | null = null;
  let layoutQueue: Promise<void> = Promise.resolve();

  const openButton = createButton("open-browser", "Open synthetic fixture", () => {
    void openBrowser();
  }, "primary");
  const takeOverButton = createButton("take-over", "Take over", () => {
    void changeControl("take-over");
  });
  const giveControlBackButton = createButton("give-control-back", "Give control back", () => {
    void changeControl("give-control-back");
  });
  const overlayButton = createButton("show-overlay", "Show overlay", () => {
    void showOverlay();
  });
  const focusButton = createButton("focus-browser", "Focus page", () => {
    void focusPage();
  });
  const closeButton = createButton("close-browser", "Close browser", () => {
    void closeBrowser("close");
  });
  const cancelButton = createButton("cancel-browser", "Cancel browser", () => {
    void closeBrowser("cancel");
  });
  const releaseButton = createButton("release-overlay", "Release overlay", () => {
    void releaseOverlay();
  }, "primary");
  const captureButton = createButton("capture-browser", "Capture viewport", () => {
    void captureViewport();
  });
  const closeHarnessButton = createButton("close-harness", "Close fixture window", closeHarness);

  toolbar.replaceChildren(
    openButton,
    takeOverButton,
    giveControlBackButton,
    overlayButton,
    focusButton,
    cancelButton,
    closeButton
  );
  mustGet<HTMLElement>(root, "#overlay-actions").replaceChildren(releaseButton);
  captureToolbar.replaceChildren(captureButton);
  harnessActions.replaceChildren(closeHarnessButton);

  function setButtonDisabled(button: HTMLButtonElement, disabled: boolean): void {
    updateFluentButton(button, { disabled });
  }

  function render(): void {
    const ready = state?.kind === "ready" && !invalidated;
    const actions = getReferenceBrowserControlActions(
      state,
      controlPending || closing || closeUncertain
    );
    status.textContent = invalidated
      ? "The browser context changed. Close this fixture before opening another."
      : getReferenceBrowserControlLabel(state);
    operationStatus.textContent = operationMessage;
    operationStatus.hidden = operationMessage.length === 0;
    root.setAttribute("aria-busy", String(opening || controlPending || overlayPending || capturePending || closing));
    setButtonDisabled(openButton, disposed || opening || recovering || recoveryFailed || browserId !== null ||
      controlPending || overlayPending || capturePending || closing || closeUncertain);
    setButtonDisabled(takeOverButton, !actions.takeOver || invalidated);
    setButtonDisabled(giveControlBackButton, !actions.giveControlBack || invalidated);
    const controlTransition = state?.kind === "ready" &&
      (state.controlState === "taking-over" || state.controlState === "returning");
    setButtonDisabled(overlayButton, !ready || !state || state.overlayHidden ||
      controlTransition || controlPending || closing || closeUncertain || overlayPending);
    setButtonDisabled(releaseButton, !ready || !state?.overlayHidden || !overlayVisible ||
      closing || closeUncertain || overlayPending);
    setButtonDisabled(focusButton, !ready || !state || state.controlState !== "manual" ||
      !state.visible || state.overlayHidden || controlPending || closing ||
      closeUncertain || overlayPending);
    setButtonDisabled(captureButton, !ready || !state?.visible || state.overlayHidden ||
      controlTransition || capturePending || controlPending || closing ||
      closeUncertain || overlayPending);
    setButtonDisabled(cancelButton, !ready || closing);
    setButtonDisabled(closeButton, (browserId === null && !recoveryFailed) || closing || recovering);
    setButtonDisabled(closeHarnessButton, disposed);
  }

  let operationMessage = "";

  function setOperationMessage(message: string): void {
    operationMessage = message;
    render();
  }

  function clearCapture(): void {
    captureGeneration++;
    revokeCaptureObjectUrl(captureUrl);
    captureUrl = null;
    captureImage.removeAttribute("src");
    captureImage.remove();
    captureDetails.textContent = "";
    captureSection.hidden = true;
  }

  function applyState(value: unknown): boolean {
    if (!isProtocolV2State(value)) {
      if (browserId) {
        invalidated = true;
        clearCapture();
        setOperationMessage("This fixture needs browser protocol version 2. Close it and open a current fixture.");
      }
      return false;
    }
    if (value.browserId !== browserId) return false;
    if (ownerGeneration !== null && value.ownerGeneration !== ownerGeneration) {
      invalidated = true;
      clearCapture();
      setOperationMessage("The browser context changed. Close this fixture before opening another.");
      return false;
    }
    if (ownerGeneration === null ||
        !isAcceptedReferenceBrowserState(value, browserId, ownerGeneration, state ?? undefined)) {
      return false;
    }
    if (state && (
      value.navigationGeneration !== state.navigationGeneration ||
      value.controlEpoch !== state.controlEpoch
    )) {
      clearCapture();
    }
    state = value;
    if (state.kind === "stopped") {
      clearCapture();
      overlayVisible = false;
      inactiveOverlayLatch = false;
      overlay.hidden = true;
    }
    render();
    return true;
  }

  function activeSlotRect(): DOMRect | null {
    if (disposed ||
        !slot.isConnected ||
        Boolean(slot.closest("[hidden]")) ||
        document.visibilityState !== "visible") {
      return null;
    }
    const rect = slot.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 ? rect : null;
  }

  function sendFreshLayout(expectedOverlayEpoch?: number): Promise<ReferenceBrowserReadyState> {
    const operation = layoutQueue.then(async () => {
      const id = browserId;
      const before = state;
      const rect = activeSlotRect();
      if (disposed || !id || !before || before.kind !== "ready" || invalidated ||
          before.overlayHidden || overlayVisible || !rect) {
        throw new Error("The browser slot is not ready.");
      }
      const overlayEpoch = expectedOverlayEpoch ?? before.overlayEpoch;
      if (overlayEpoch !== before.overlayEpoch) {
        throw new Error("The browser overlay state changed.");
      }
      await api.layout(id, {
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
        sequence: ++layoutSequence,
        overlayEpoch
      });
      if (disposed || browserId !== id) throw new Error("The browser fixture changed.");
      const updated = await api.state(id);
      if (disposed || browserId !== id || !applyState(updated)) {
        throw new Error("The browser fixture changed.");
      }
      const current = state;
      if (!current || current.kind !== "ready" || invalidated ||
          current.overlayEpoch !== overlayEpoch ||
          !current.visible || !activeSlotRect()) {
        throw new Error("The browser slot did not become visible.");
      }
      return current;
    });
    layoutQueue = operation.then(() => undefined, () => undefined);
    return operation;
  }

  async function ensureVisibleLayout(): Promise<ReferenceBrowserReadyState> {
    if (!state || state.kind !== "ready" || state.overlayHidden || overlayVisible ||
        invalidated || !activeSlotRect() || !browserId) {
      throw new Error("The browser slot is not ready.");
    }
    const id = browserId;
    const visible = await sendFreshLayout(state.overlayEpoch);
    if (browserId !== id || disposed || visible.overlayHidden) {
      throw new Error("The browser slot changed.");
    }
    return visible;
  }

  async function hideInactiveSlot(): Promise<void> {
    if (overlayPending || overlayVisible || !state || state.kind !== "ready" ||
        state.overlayHidden || invalidated || !browserId) {
      return;
    }
    overlayPending = true;
    render();
    try {
      await layoutQueue;
      if (disposed) return;
      const current = state;
      if (!current || current.kind !== "ready" || current.overlayHidden ||
          overlayVisible || activeSlotRect() || !browserId) {
        return;
      }
      await hideOverlayAfterAcknowledgement(api, current, (acknowledged) => {
        if (disposed || !applyState(acknowledged)) throw new Error("The browser context changed.");
        inactiveOverlayLatch = true;
      });
    } catch {
      if (!disposed) setOperationMessage("The browser could not be hidden safely.");
    } finally {
      overlayPending = false;
      if (!disposed) render();
      if (!disposed && inactiveOverlayLatch && activeSlotRect() && !overlayVisible) requestLayout();
    }
  }

  async function releaseInactiveLatch(): Promise<void> {
    if (overlayPending || overlayVisible || !inactiveOverlayLatch ||
        !state || state.kind !== "ready" || !state.overlayHidden || !activeSlotRect()) {
      return;
    }
    overlayPending = true;
    render();
    try {
      await layoutQueue;
      if (disposed) return;
      const current = state;
      if (!current || current.kind !== "ready" || !current.overlayHidden ||
          overlayVisible || !activeSlotRect()) {
        return;
      }
      await releaseOverlayBeforeLayout(
        api,
        current,
        (released) => {
          if (disposed || !applyState(released)) return false;
          inactiveOverlayLatch = false;
          return true;
        },
        (epoch) => sendFreshLayout(epoch).then(() => undefined)
      );
    } catch {
      if (!disposed) setOperationMessage("The browser slot could not be shown safely.");
    } finally {
      overlayPending = false;
      if (!disposed) render();
    }
  }

  async function syncLayout(): Promise<void> {
    if (!browserId || !state || state.kind !== "ready" || invalidated || disposed) return;
    if (!activeSlotRect()) {
      await hideInactiveSlot();
      return;
    }
    if (overlayVisible) return;
    if (state.overlayHidden) {
      await releaseInactiveLatch();
      return;
    }
    await sendFreshLayout();
  }

  function requestLayout(): void {
    if (disposed || opening || !browserId || layoutFrame !== null || overlayPending || controlPending) {
      return;
    }
    layoutFrame = requestAnimationFrame(() => {
      layoutFrame = null;
      void syncLayout().catch(() => {
        if (!disposed) setOperationMessage("The fixture layout is unavailable.");
      });
    });
  }

  function onVisibilityChange(): void {
    if (document.visibilityState === "visible") {
      requestLayout();
    } else {
      void hideInactiveSlot();
    }
  }

  async function openBrowser(): Promise<void> {
    if (disposed || opening || recovering || recoveryFailed || browserId !== null ||
        controlPending || overlayPending || capturePending || closing || closeUncertain) return;
    opening = true;
    invalidated = false;
    state = null;
    ownerGeneration = null;
    closeUncertain = false;
    layoutSequence = 0;
    clearCapture();
    operationMessage = "Opening the local synthetic fixture…";
    const generation = ++operationGeneration;
    render();
    try {
      const result = await api.open("synthetic-reference");
      if (disposed || generation !== operationGeneration) {
        if (result.kind === "ready") {
          void closeReferenceBrowser(api, result.browserId, "cancel");
        }
        return;
      }
      if (result.kind === "unavailable") {
        if (result.cleanupBrowserId) {
          cleanup.remember(result.cleanupBrowserId);
          browserId = result.cleanupBrowserId;
          closeUncertain = true;
          operationMessage = "Browser cleanup is still pending. Select Close browser to retry.";
          return;
        }
        const messages = {
          "unsupported-platform": "This fixture is available only on Windows.",
          "native-addon-missing": "The native browser is not available.",
          "runtime-missing": "The WebView2 runtime is not available.",
          "observation-driver-unavailable": "The synthetic fixture driver is not available.",
          "initialization-failed": "The fixture browser could not be opened."
        } as const;
        operationMessage = messages[result.reason];
        return;
      }
      browserId = result.browserId;
      if (isProtocolV2State(result.state)) {
        ownerGeneration = result.state.ownerGeneration;
      }
      if (!applyState(result.state)) {
        invalidated = true;
        operationMessage = "This fixture needs browser protocol version 2. Close it and open a current fixture.";
        return;
      }
      operationMessage = "";
      await syncLayout();
    } catch {
      if (!disposed) {
        operationMessage = browserId
          ? "The fixture opened, but its viewport could not be shown safely."
          : "The fixture browser could not be opened.";
      }
    } finally {
      opening = false;
      if (!disposed) render();
    }
  }

  async function changeControl(action: "take-over" | "give-control-back"): Promise<void> {
    if (controlPending || closing || closeUncertain || disposed || invalidated) return;
    controlPending = true;
    clearCapture();
    operationMessage = "";
    render();
    try {
      const visible = await ensureVisibleLayout();
      if (disposed || browserId !== visible.browserId) return;
      const actions = getReferenceBrowserControlActions(visible);
      if (action === "take-over" ? !actions.takeOver : !actions.giveControlBack) {
        throw new Error("The requested control handoff is not available.");
      }
      const result = action === "take-over"
        ? await api.takeOver(visible.browserId, visible.controlEpoch)
        : await api.giveControlBack(visible.browserId, visible.controlEpoch);
      if (disposed || browserId !== visible.browserId) return;
      if (!applyState(result)) throw new Error("The control state changed.");
      if (action === "take-over" &&
          state?.kind === "ready" &&
          state.controlState === "manual" &&
          state.visible &&
          !state.overlayHidden) {
        try {
          await api.focus(state.browserId);
        } catch {
          if (!disposed) {
            operationMessage = "Manual control is active, but the synthetic page could not receive focus.";
          }
          return;
        }
        if (disposed || browserId !== visible.browserId) return;
      }
      operationMessage = "";
    } catch {
      if (!disposed) {
        await refreshState();
        operationMessage = action === "take-over"
          ? "The browser could not be handed to manual control."
          : "The browser could not return to the same fixture task.";
      }
    } finally {
      controlPending = false;
      if (!disposed) {
        render();
        requestLayout();
      }
    }
  }

  async function refreshState(): Promise<void> {
    if (!browserId || disposed) return;
    const id = browserId;
    try {
      const current = await api.state(id);
      if (!disposed && browserId === id) applyState(current);
    } catch {
      // Keep the last acknowledged state; never retry a handoff automatically.
    }
  }

  async function focusPage(): Promise<void> {
    if (disposed || controlPending || closing || closeUncertain || overlayPending) return;
    try {
      const visible = await ensureVisibleLayout();
      if (disposed || browserId !== visible.browserId || visible.controlState !== "manual") return;
      await api.focus(visible.browserId);
      if (disposed || browserId !== visible.browserId) return;
      operationMessage = "The synthetic page has focus.";
    } catch {
      if (!disposed) operationMessage = "The synthetic page cannot receive focus.";
    }
    if (!disposed) render();
  }

  async function showOverlay(): Promise<void> {
    if (controlPending || closing || closeUncertain || overlayPending || disposed ||
        !state || state.kind !== "ready" ||
        state.overlayHidden || state.controlState === "taking-over" ||
        state.controlState === "returning" || !browserId) {
      return;
    }
    overlayPending = true;
    operationMessage = "";
    render();
    const id = browserId;
    const generation = ownerGeneration;
    let shown = false;
    try {
      await layoutQueue;
      if (disposed || browserId !== id || ownerGeneration !== generation) return;
      const current = state;
      if (!current || current.kind !== "ready" || current.overlayHidden || !id) return;
      await hideOverlayAfterAcknowledgement(api, current, (acknowledged) => {
        if (disposed || !applyState(acknowledged)) throw new Error("The browser context changed.");
        overlayVisible = true;
        overlay.hidden = false;
        shown = true;
      });
    } catch {
      if (!disposed) operationMessage = "The browser could not be hidden safely.";
    } finally {
      overlayPending = false;
      if (!disposed) {
        render();
        if (shown) releaseButton.focus();
      }
    }
  }

  async function releaseOverlay(): Promise<void> {
    if (closing || closeUncertain || overlayPending || disposed || !overlayVisible ||
        !state || state.kind !== "ready" || !state.overlayHidden || !browserId) {
      return;
    }
    overlayPending = true;
    render();
    const id = browserId;
    const generation = ownerGeneration;
    let released = false;
    try {
      await layoutQueue;
      if (disposed || browserId !== id || ownerGeneration !== generation) return;
      const current = state;
      if (!current || current.kind !== "ready" || !current.overlayHidden ||
          !overlayVisible || !id) {
        return;
      }
      await releaseOverlayBeforeLayout(
        api,
        current,
        (nextState) => {
          if (disposed || !applyState(nextState)) return false;
          overlayVisible = false;
          overlay.hidden = true;
          released = true;
          return true;
        },
        (epoch) => sendFreshLayout(epoch).then(() => undefined)
      );
      operationMessage = "";
    } catch {
      if (!disposed) operationMessage = "The overlay handoff is unavailable.";
    } finally {
      overlayPending = false;
      if (!disposed) {
        render();
        if (released) overlayButton.focus();
      }
    }
  }

  async function captureViewport(): Promise<void> {
    if (disposed || capturePending || controlPending || closing ||
        closeUncertain || overlayPending) return;
    capturePending = true;
    clearCapture();
    operationMessage = "Capturing the local viewport…";
    render();
    let result: ReferenceBrowserCapture | undefined;
    const generation = ++captureGeneration;
    try {
      const before = await ensureVisibleLayout();
      const id = before.browserId;
      if (browserId !== id || state?.kind !== "ready" ||
          closing ||
          state.controlState === "taking-over" || state.controlState === "returning") {
        throw new Error("The browser is not ready to capture.");
      }
      result = await api.captureLocal(id);
      const current = state;
      if (!current || current.kind !== "ready" ||
          current.controlEpoch !== before.controlEpoch ||
          current.overlayEpoch !== before.overlayEpoch ||
          !isCurrentLocalCapture(
            result,
            current,
            !disposed && generation === captureGeneration
          )) {
        throw new Error("The local capture is stale.");
      }
      const imageBytes = new ArrayBuffer(result.png.byteLength);
      new Uint8Array(imageBytes).set(result.png);
      const nextUrl = URL.createObjectURL(new Blob([imageBytes], { type: "image/png" }));
      revokeCaptureObjectUrl(captureUrl);
      captureUrl = nextUrl;
      captureImage.src = nextUrl;
      captureDetails.textContent =
        `Local only · Unreviewed · Not available to Send · ${result.pixelWidth} × ${result.pixelHeight} · ` +
        `${result.capturedAt} · SHA-256 ${result.sha256}`;
      captureSection.append(captureImage);
      captureSection.hidden = false;
      operationMessage = "The local viewport capture is ready. It is unreviewed and unavailable to Send.";
    } catch {
      if (!disposed && generation === captureGeneration) {
        operationMessage = "The local viewport capture is unavailable.";
      }
    } finally {
      try {
        result?.png.fill(0);
      } catch {
        // A detached capture buffer is already unavailable to this renderer.
      }
      capturePending = false;
      if (!disposed) render();
    }
  }

  async function closeBrowser(action: "close" | "cancel"): Promise<void> {
    if (recoveryFailed && !disposed && !recovering) {
      await recoverCleanup();
      return;
    }
    if (!browserId || closing || disposed) return;
    closing = true;
    const id = browserId;
    operationGeneration++;
    clearCapture();
    operationMessage = action === "cancel" ? "Cancelling the fixture browser…" : "Closing the fixture browser…";
    render();
    let focusOpen = false;
    let focusClose = false;
    const result = cleanup.has(id)
      ? await api.retryCleanup(id).catch(() => null)
      : await closeReferenceBrowser(api, id, action);
    if (!disposed && browserId === id) {
      if (result?.kind === "closed") {
        cleanup.complete(id, result);
        browserId = cleanup.first ?? null;
        ownerGeneration = null;
        state = null;
        invalidated = false;
        closeUncertain = browserId !== null;
        overlayVisible = false;
        inactiveOverlayLatch = false;
        overlay.hidden = true;
        operationMessage = browserId
          ? "Browser cleanup is still pending. Select Close browser to retry."
          : action === "cancel" ? "The fixture browser was cancelled." : "The fixture browser was closed.";
        focusOpen = browserId === null;
        focusClose = browserId !== null;
      } else if (result?.kind === "cleanup-pending") {
        cleanup.remember(id);
        closeUncertain = true;
        operationMessage = "Browser cleanup is still pending. Select Close browser to retry.";
        focusClose = true;
      } else {
        closeUncertain = true;
        operationMessage = "The browser could not be closed. Select Close browser to retry.";
        focusClose = true;
      }
    }
    closing = false;
    if (!disposed) {
      render();
      if (focusOpen) openButton.focus();
      else if (focusClose) closeButton.focus();
    }
  }

  function onTabOut(event: { browserId: string; direction: "next" | "previous" }): void {
    if (disposed || !event || event.browserId !== browserId ||
        (event.direction !== "next" && event.direction !== "previous")) return;
    const candidates = event.direction === "next"
      ? [captureButton, closeHarnessButton, closeButton]
      : [closeButton, cancelButton, focusButton, overlayButton, giveControlBackButton, takeOverButton, openButton];
    const target = candidates.find((candidate) =>
      !candidate.disabled && !candidate.closest("[hidden]"));
    if (!target) return;
    target.focus();
    operationMessage = `Focus moved to ${target.getAttribute("aria-label") ?? "browser controls"}.`;
    render();
  }

  const unsubscribeState = api.onStateChanged((value) => {
    if (disposed || !browserId) return;
    const previous = state;
    if (!applyState(value)) return;
    if (value.kind === "ready" &&
        (value.overlayHidden !== (previous?.kind === "ready" && previous.overlayHidden) ||
          (previous?.kind === "ready" && previous.visible && !value.visible))) {
      requestLayout();
    }
  });
  const unsubscribeTabOut = api.onTabOut(onTabOut);
  const resizeObserver = new ResizeObserver(requestLayout);
  resizeObserver.observe(slot);
  window.addEventListener("resize", requestLayout);
  document.addEventListener("visibilitychange", onVisibilityChange);

  async function recoverCleanup(): Promise<void> {
    recovering = true;
    render();
    try {
      const pending = await api.pendingCleanup();
      if (disposed) return;
      for (const id of pending) cleanup.remember(id);
      browserId = cleanup.first ?? null;
      closeUncertain = browserId !== null;
      recoveryFailed = false;
      if (browserId) operationMessage = "Browser cleanup is still pending. Select Close browser to retry.";
    } catch {
      if (!disposed) {
        recoveryFailed = true;
        operationMessage = "Browser cleanup status is unavailable. Select Close browser to try again.";
      }
    } finally {
      recovering = false;
      if (!disposed) render();
    }
  }

  render();
  void recoverCleanup();
  return () => {
    if (disposed) return;
    disposed = true;
    operationGeneration++;
    captureGeneration++;
    unsubscribeState();
    unsubscribeTabOut();
    resizeObserver.disconnect();
    window.removeEventListener("resize", requestLayout);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    if (layoutFrame !== null) cancelAnimationFrame(layoutFrame);
    revokeCaptureObjectUrl(captureUrl);
    captureUrl = null;
    const id = browserId;
    browserId = null;
    if (id) void closeReferenceBrowser(api, id, "cancel");
    root.replaceChildren();
  };
}
