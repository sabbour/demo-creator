import type {
  ReferenceBrowserStateV3,
} from "../shared/reference-browser.js";
import type { BrowserAgentTarget } from "./browser-agent-control.js";

export interface AgentBrowserTargetLifecycle {
  navigate(address: string): Promise<unknown>;
  wait(
    isCurrent: () => boolean,
    onNavigationOrigin?: (landedAddress: string) => Promise<void>,
  ): Promise<void>;
  returnControl(): Promise<void>;
  state(): Promise<ReferenceBrowserStateV3>;
  restoreManual(expectedControlEpoch: number): Promise<unknown>;
  cancel(): Promise<unknown>;
  target(): BrowserAgentTarget | null;
  currentAddress?: () => string | null | Promise<string | null>;
  onNavigationOrigin?: (landedAddress: string) => Promise<void>;
}

export async function completeAgentBrowserTargetOpen(
  address: string,
  isCurrent: () => boolean,
  lifecycle: AgentBrowserTargetLifecycle,
  onNavigationOrigin?: (landedAddress: string) => Promise<void>,
): Promise<BrowserAgentTarget> {
  const checkNavigationOrigin = onNavigationOrigin ?? lifecycle.onNavigationOrigin;
  if (!isCurrent()) throw new Error("The browser open request is no longer current.");
  try {
    await lifecycle.navigate(address);
    if (checkNavigationOrigin && lifecycle.currentAddress) {
      const navigatedAddress = await lifecycle.currentAddress();
      if (navigatedAddress) await checkNavigationOrigin(navigatedAddress);
    }
    await lifecycle.wait(isCurrent, checkNavigationOrigin);
    if (!isCurrent()) throw new Error("The browser open request is no longer current.");
    if (checkNavigationOrigin && lifecycle.currentAddress) {
      const settledAddress = await lifecycle.currentAddress();
      if (settledAddress) await checkNavigationOrigin(settledAddress);
    }
    await lifecycle.returnControl();
  } catch (error) {
    try {
      await lifecycle.cancel();
    } catch {
      // Cleanup remains recoverable through the browser's pending-cleanup state.
    }
    throw error;
  }
  if (!isCurrent()) {
    const state = await lifecycle.state();
    if (state.kind === "ready" && state.controlState === "app") {
      try {
        await lifecycle.restoreManual(state.controlEpoch);
      } catch {
        // A user takeover or owner change supersedes this cancelled request.
      }
    }
    throw new Error("The browser open request is no longer current.");
  }
  const target = lifecycle.target();
  if (!target) {
    try {
      await lifecycle.cancel();
    } catch {
      // Cleanup remains recoverable through the browser's pending-cleanup state.
    }
    throw new Error("The opened browser has no agent-control target.");
  }
  return target;
}
