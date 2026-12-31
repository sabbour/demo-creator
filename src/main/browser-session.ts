import type { ReferenceBrowserCapture, ReferenceBrowserStateV3 } from "../shared/reference-browser.js";
import { isAllowedPublicReferenceUrl } from "../shared/reference-browser.js";
import {
  completeAgentBrowserTargetOpen,
  restoreReusedAgentBrowserTarget,
} from "./browser-agent-target.js";
import {
  resolveBrowserOwnerAdapter,
  type BrowserOwnerAdapter,
  type BrowserOwnerToken,
} from "./browser-owner-adapters.js";
import type { PackCreatorBrowserOwnerRegistry } from "./pack-creator-owner.js";
import type { ProjectReferenceOwnerResolverV3 } from "./project-reference-owner.js";
import type {
  ReferenceBrowserController,
  ReferenceBrowserWindow,
} from "./reference-browser.js";

export interface BrowserAgentTarget {
  browserId: string;
  port: number;
  reused?: boolean;
  cancel?(): Promise<void>;
  discard?(): Promise<void>;
}

export interface BrowserSessionOptions {
  controller: ReferenceBrowserController;
  window: ReferenceBrowserWindow;
  packOwners: PackCreatorBrowserOwnerRegistry;
  projectOwners: ProjectReferenceOwnerResolverV3;
  isSharing(): boolean;
}

/**
 * The main-process entry point for one trusted window's native and agent browser.
 * Owner adapters validate Pack and Project authority before native lifecycle calls.
 */
export class BrowserSession {
  private readonly openingTargets = new Map<string, number>();

  constructor(private readonly options: BrowserSessionOptions) {}

  /** True while an agent request is opening or loading this browser, before it is shared. */
  isOpeningTarget(browserId: string): boolean {
    return (this.openingTargets.get(browserId) ?? 0) > 0;
  }

  private async trackOpening<T>(browserId: string, work: () => Promise<T>): Promise<T> {
    this.openingTargets.set(browserId, (this.openingTargets.get(browserId) ?? 0) + 1);
    try {
      return await work();
    } finally {
      const remaining = (this.openingTargets.get(browserId) ?? 1) - 1;
      if (remaining > 0) this.openingTargets.set(browserId, remaining);
      else this.openingTargets.delete(browserId);
    }
  }

  async resolveOwner(expected: BrowserOwnerToken): Promise<BrowserOwnerAdapter> {
    return resolveBrowserOwnerAdapter(
      this.options.window,
      expected,
      this.options.packOwners,
      this.options.projectOwners,
    );
  }

  listOwnedTabs(): ReferenceBrowserStateV3[] {
    return this.options.controller.listOwnedTabs(this.options.window);
  }

  async switchTarget(browserId: string, expected: BrowserOwnerToken): Promise<void> {
    const adapter = await this.resolveOwner(expected);
    await adapter.assertCurrent(expected);
    await this.options.controller.switchOwnedTab(this.options.window, browserId);
  }

  async closeTarget(browserId: string, expected: BrowserOwnerToken): Promise<void> {
    const adapter = await this.resolveOwner(expected);
    await adapter.assertCurrent(expected);
    await this.options.controller.close(this.options.window, browserId);
  }

  async captureViewport(
    owner: BrowserOwnerToken,
    tabId: string,
  ): Promise<ReferenceBrowserCapture> {
    const adapter = await this.resolveOwner(owner);
    await adapter.assertCurrent(owner);
    return this.options.controller.captureLocal(this.options.window, tabId);
  }

  async openTarget(
    address: string,
    expectedOwner: BrowserOwnerToken,
    isCurrent: () => boolean,
    onNavigationOrigin?: (landedUrl: string) => Promise<void>,
    observeTarget?: (target: BrowserAgentTarget) => Promise<void>,
  ): Promise<BrowserAgentTarget> {
    if (!isAllowedPublicReferenceUrl(address)) {
      throw new Error("Use a public HTTP or HTTPS website address.");
    }
    const owner = await this.resolveOwner(expectedOwner);
    await owner.assertCurrent(expectedOwner);
    const { controller, window } = this.options;
    const openOwnedTab = async () => {
      await owner.assertCurrent(expectedOwner);
      const additional = controller.listOwnedTabs(window).length > 0;
      let opened = await owner.open(controller, window, additional);
      if (opened.kind === "cleanup-pending") {
        const cleanup = await controller.retryCleanup(window, opened.browserId);
        if (cleanup.kind === "closed") {
          await owner.assertCurrent(expectedOwner);
          opened = await owner.open(controller, window, additional);
        }
      }
      if (opened.kind === "cleanup-pending") {
        throw new Error("Earlier browser tabs are still closing. Try again in a few seconds.");
      }
      return opened;
    };

    const existingTarget = !this.options.isSharing()
      ? controller.ownedControlTarget(window)
      : null;
    const existingAddress = existingTarget
      ? controller.ownedControlTargetAddress(window, existingTarget.browserId)
      : null;
    const requestedUrl = new URL(address);
    const existingUrl = parseAddress(existingAddress);
    const observeOwned = async (browserId: string) => {
      const target = observeTarget ? controller.ownedControlTarget(window, browserId) : null;
      if (target && isCurrent()) await observeTarget!(target);
    };
    if (existingTarget &&
        (existingAddress === "about:blank" ||
          (existingUrl && existingUrl.origin === requestedUrl.origin))) {
      const reusedId = existingTarget.browserId;
      const alreadyAtTarget = Boolean(
        existingUrl &&
        existingUrl.origin === requestedUrl.origin &&
        (existingUrl.href === requestedUrl.href ||
          (requestedUrl.pathname === "/" && !requestedUrl.search && !requestedUrl.hash)),
      );
      const restoreExistingManual = async () => {
        const state = await controller.stateV3(window, reusedId);
        if (state.kind === "ready" && state.controlState === "app") {
          await controller.takeOver(window, reusedId, state.controlEpoch);
        }
      };
      const restoreExistingTarget = () => restoreReusedAgentBrowserTarget({
        priorAddress: existingAddress,
        currentAddress: () => controller.ownedControlTargetAddress(window, reusedId),
        navigate: (value) => controller.navigateReference(window, reusedId, value),
        waitSettled: () => controller.waitForAgentHandoff(
          window,
          reusedId,
          undefined,
          () => true,
        ),
        restoreBlank: async () => {
          await controller.close(window, reusedId, true);
          await openOwnedTab();
        },
        restoreManual: restoreExistingManual,
        closeTarget: () => controller.close(window, reusedId, true),
      });
      return this.trackOpening(reusedId, () => completeAgentBrowserTargetOpen(address, isCurrent, {
        navigate: async (value) => {
          await observeOwned(reusedId);
          if (!alreadyAtTarget) await controller.navigateReference(window, reusedId, value);
        },
        wait: (current) => controller.waitForAgentHandoff(
          window,
          reusedId,
          undefined,
          current,
        ),
        returnControl: (approvedOrigin) => controller.returnControlForAgent(
          window,
          reusedId,
          undefined,
          isCurrent,
          approvedOrigin,
        ),
        state: () => controller.stateV3(window, reusedId),
        restoreManual: (expectedControlEpoch) =>
          controller.takeOver(window, reusedId, expectedControlEpoch),
        cancel: restoreExistingTarget,
        currentAddress: () => controller.ownedControlTargetAddress(window, reusedId),
        navigationPending: () => controller.ownedControlTargetNavigationPending(window, reusedId),
        ...(onNavigationOrigin ? { onNavigationOrigin } : {}),
        target: () => {
          const target = controller.agentControlTarget(window, reusedId);
          if (!target) return null;
          return {
            ...target,
            reused: true,
            cancel: restoreExistingTarget,
            discard: async () => {
              await controller.close(window, reusedId, true);
            },
          };
        },
      }, onNavigationOrigin));
    }

    const opened = await openOwnedTab();
    return this.trackOpening(opened.browserId, () => completeAgentBrowserTargetOpen(address, isCurrent, {
      navigate: async (value) => {
        await observeOwned(opened.browserId);
        await controller.navigateReference(window, opened.browserId, value);
      },
      wait: (current) => controller.waitForAgentHandoff(
        window,
        opened.browserId,
        undefined,
        current,
      ),
      returnControl: (approvedOrigin) => controller.returnControlForAgent(
        window,
        opened.browserId,
        undefined,
        isCurrent,
        approvedOrigin,
      ),
      state: () => controller.stateV3(window, opened.browserId),
      restoreManual: (expectedControlEpoch) =>
        controller.takeOver(window, opened.browserId, expectedControlEpoch),
      cancel: () => controller.close(window, opened.browserId, true),
      currentAddress: () => controller.ownedControlTargetAddress(window, opened.browserId),
      navigationPending: () => controller.ownedControlTargetNavigationPending(window, opened.browserId),
      ...(onNavigationOrigin ? { onNavigationOrigin } : {}),
      target: () => {
        const target = controller.agentControlTarget(window, opened.browserId);
        if (!target) return null;
        return {
          ...target,
          cancel: async () => {
            const state = await controller.stateV3(window, opened.browserId);
            if (state.kind === "ready" && state.controlState === "app") {
              await controller.takeOver(window, opened.browserId, state.controlEpoch);
            }
          },
          discard: async () => {
            await controller.close(window, opened.browserId, true);
          },
        };
      },
    }, onNavigationOrigin));
  }
}

function parseAddress(address: string | null): URL | null {
  if (!address) return null;
  try {
    return new URL(address);
  } catch {
    return null;
  }
}
