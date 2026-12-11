import type {
  ReferenceBrowserStateV3,
} from "../shared/reference-browser.js";
import type { BrowserAgentTarget } from "./browser-session.js";

export interface AgentBrowserTargetLifecycle {
  navigate(address: string): Promise<unknown>;
  wait(
    isCurrent: () => boolean,
    onNavigationOrigin?: (landedAddress: string) => Promise<void>,
  ): Promise<void>;
  returnControl(approvedOrigin?: string): Promise<void>;
  state(): Promise<ReferenceBrowserStateV3>;
  restoreManual(expectedControlEpoch: number): Promise<unknown>;
  cancel(): Promise<unknown>;
  target(): BrowserAgentTarget | null;
  currentAddress?: () => string | null | Promise<string | null>;
  navigationPending?: () => boolean;
  onNavigationOrigin?: (landedAddress: string) => Promise<void>;
}

export interface ReusedAgentBrowserTargetRestore {
  priorAddress: string | null;
  currentAddress(): string | null | Promise<string | null>;
  navigate(address: string): Promise<unknown>;
  waitSettled(): Promise<void>;
  restoreBlank?(): Promise<unknown>;
  restoreManual(): Promise<unknown>;
  closeTarget(): Promise<unknown>;
}

const settledQuietPeriodMs = 1500;
const openSettleDeadlineMs = 10_000;
const maxHandoffAttempts = 3;

/** The name of the error that `returnControl` throws when the page moves to another site during handoff. */
export const leftApprovedSiteErrorName = "BrowserLeftApprovedSiteError";

/** The name of the error that `returnControl` throws when handoff runs out of time but the tab stays open. */
export const handoffTimedOutErrorName = "BrowserHandoffTimedOutError";

function isLeftApprovedSiteError(error: unknown): boolean {
  return error instanceof Error && error.name === leftApprovedSiteErrorName;
}

function isHandoffTimedOutError(error: unknown): boolean {
  return error instanceof Error && error.name === handoffTimedOutErrorName;
}

async function settleAndReturnControl(
  isCurrent: () => boolean,
  lifecycle: AgentBrowserTargetLifecycle,
  checkNavigationOrigin: ((landedAddress: string) => Promise<void>) | undefined,
): Promise<void> {
  await lifecycle.wait(isCurrent, checkNavigationOrigin);
  if (!isCurrent()) throw new Error("The browser open request is no longer current.");
  let settledAddress: string | null = null;
  let approvedOrigin: string | undefined;
  if (lifecycle.currentAddress) {
    settledAddress = await lifecycle.currentAddress();
    const overallDeadline = Date.now() + openSettleDeadlineMs;
    let quietUntil = Math.min(overallDeadline, Date.now() + settledQuietPeriodMs);
    while (Date.now() < quietUntil) {
      if (!isCurrent()) throw new Error("The browser open request is no longer current.");
      const delayMs = Math.min(25, Math.max(0, quietUntil - Date.now()));
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      if (!isCurrent()) throw new Error("The browser open request is no longer current.");
      const observed = await lifecycle.currentAddress();
      // A sign-in page that posts back to the site keeps its address until the
      // site answers, so a pending navigation is not a quiet page.
      if (observed !== settledAddress || lifecycle.navigationPending?.()) {
        settledAddress = observed;
        await lifecycle.wait(isCurrent, checkNavigationOrigin);
        if (!isCurrent()) throw new Error("The browser open request is no longer current.");
        settledAddress = await lifecycle.currentAddress();
        quietUntil = Math.min(overallDeadline, Date.now() + settledQuietPeriodMs);
      }
    }
    if (!settledAddress || !isHttpAddress(settledAddress)) {
      throw new Error("The browser did not open an HTTP or HTTPS page.");
    }
    await checkNavigationOrigin?.(settledAddress);
    approvedOrigin = new URL(settledAddress).origin;
  }
  if (!isCurrent()) throw new Error("The browser open request is no longer current.");
  await lifecycle.returnControl(approvedOrigin);
  if (isCurrent() && lifecycle.currentAddress) {
    const handedOffAddress = await lifecycle.currentAddress();
    if (!handedOffAddress || !isHttpAddress(handedOffAddress)) {
      throw new Error("The browser did not open an HTTP or HTTPS page.");
    }
    if (handedOffAddress !== settledAddress) {
      await checkNavigationOrigin?.(handedOffAddress);
    }
  }
}

function isHttpAddress(address: string): boolean {
  try {
    const protocol = new URL(address).protocol;
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

export async function restoreReusedAgentBrowserTarget(
  restore: ReusedAgentBrowserTargetRestore,
): Promise<void> {
  try {
    const currentAddress = await restore.currentAddress();
    if (currentAddress !== restore.priorAddress) {
      if (restore.priorAddress === "about:blank") {
        if (restore.restoreBlank) {
          await restore.restoreBlank();
          return;
        }
        await restore.navigate("about:blank");
        await restore.waitSettled();
        if ((await restore.currentAddress()) !== "about:blank") {
          throw new Error("The browser could not return to a blank page.");
        }
      } else if (restore.priorAddress && isHttpAddress(restore.priorAddress)) {
        await restore.navigate(restore.priorAddress);
        await restore.waitSettled();
        if ((await restore.currentAddress()) !== restore.priorAddress) {
          throw new Error("The browser could not return to the previous page.");
        }
      } else {
        throw new Error("The previous browser address cannot be restored.");
      }
    }
    await restore.restoreManual();
  } catch {
    await restore.closeTarget().catch(() => undefined);
  }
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
    let timeoutRetried = false;
    for (let attempt = 1; ; attempt++) {
      try {
        await settleAndReturnControl(isCurrent, lifecycle, checkNavigationOrigin);
        break;
      } catch (error) {
        // A sign-in redirect chain can pause longer than the quiet period and then move on.
        // The browser stays in manual control, so settle on the new page, check its
        // origin again, and hand off again.
        if (attempt >= maxHandoffAttempts) throw error;
        if (isLeftApprovedSiteError(error)) continue;
        // A slow page can use the whole handoff time. The tab stays open, so try once more.
        if (isHandoffTimedOutError(error) && !timeoutRetried) {
          timeoutRetried = true;
          continue;
        }
        throw error;
      }
    }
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
