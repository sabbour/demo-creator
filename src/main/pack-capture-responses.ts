import { createHash } from "node:crypto";
import type { Page, Request } from "playwright-core";
import {
  captureIdentityTuple,
  sanitizedCaptureUrl,
  type PackCaptureResponseRead,
} from "../shared/pack-capture-identity.js";

type Resource = { url: string; hash: string };
type Navigation = {
  url: string; requestUrl: string; committed: boolean; hash: string | null;
  resources: Map<string, Set<string>>; missingResources: boolean;
  pending: Map<Request, "headers" | "body">; waiters: Set<() => void>;
};
type PageObservation = { navigation: Navigation | null; revision: number; monitoring: boolean; ready: Promise<boolean>;
  allowed: (url: string, main: boolean, documentUrl: string) => boolean };
const captureResponseTimeoutMs = 5_000;
const withoutFragment = (value: string) => value.split("#", 1)[0]!;

function finishRequest(navigation: Navigation, request: Request): void {
  navigation.pending.delete(request);
  if (!navigation.pending.size) for (const finish of navigation.waiters) finish();
}

export class PackCaptureResponses {
  private readonly pages = new WeakMap<Page, PageObservation>();

  observe(page: Page, allowed: PageObservation["allowed"] = () => true): Promise<boolean> {
    const existing = this.pages.get(page);
    if (existing) { existing.allowed = allowed; return existing.ready; }
    if (typeof page.on !== "function" || typeof page.context !== "function" ||
        typeof page.context()?.newCDPSession !== "function") return Promise.resolve(false);
    const state: PageObservation = {
      navigation: null,
      revision: 0,
      monitoring: false,
      allowed,
      ready: this.observeDocumentCommits(page, () => state),
    };
    const requests = new WeakMap<Request, Navigation>();
    this.pages.set(page, state);
    page.on("request", (request) => {
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
        const url = sanitizedCaptureUrl(request.url());
        if (url) {
          const redirectedFrom = request.redirectedFrom();
          const redirectedNavigation = redirectedFrom && requests.get(redirectedFrom);
          if (!redirectedNavigation && redirectedFrom) return;
          const navigation = redirectedNavigation ?? {
            url: withoutFragment(request.url()), requestUrl: request.url(), committed: false, hash: null,
            resources: new Map(), missingResources: false, pending: new Map(), waiters: new Set(),
          };
          if (!permitted(state, request.url(), true, withoutFragment(request.url()))) {
            state.navigation = null;
            return;
          }
          navigation.url = withoutFragment(request.url());
          navigation.requestUrl = request.url();
          navigation.committed = false;
          navigation.hash = null;
          state.navigation = navigation;
          requests.set(request, navigation);
        }
      } else if ((request.resourceType() === "script" || request.resourceType() === "stylesheet") &&
          request.frame() === page.mainFrame()) {
        const url = sanitizedCaptureUrl(request.url());
        const redirectedFrom = request.redirectedFrom();
        const navigation = redirectedFrom ? requests.get(redirectedFrom) : state.navigation;
        if (!navigation) return;
        requests.set(request, navigation);
        if (url && permitted(state, request.url(), false, navigation.url)) {
          navigation.pending.set(request, "headers");
        }
        if (redirectedFrom) finishRequest(navigation, redirectedFrom);
      }
    });
    page.on("requestfailed", (request) => {
      const navigation = requests.get(request);
      if (!navigation || request.redirectedTo() || request.isNavigationRequest()) return;
      if (navigation.pending.get(request) === "body") navigation.missingResources = true;
      finishRequest(navigation, request);
    });
    page.on("response", (response) => {
      const request = response.request();
      const main = request.isNavigationRequest() && request.frame() === page.mainFrame();
      const type = request.resourceType();
      if (!main && type !== "script" && type !== "stylesheet") return;
      const url = sanitizedCaptureUrl(request.url());
      const navigation = requests.get(request);
      if (!url || !navigation || (!main && !navigation.pending.has(request))) return;
      if (!permitted(state, request.url(), main, navigation.url)) {
        finishRequest(navigation, request);
        return;
      }
      if (main && (navigation.url !== withoutFragment(request.url()) ||
          navigation.requestUrl !== request.url())) return;
      if ([301, 302, 303, 307, 308].includes(response.status()) && response.headers().location) return;
      if (response.status() < 200 || response.status() >= 300) {
        if (main) navigation.hash = null;
        else navigation.missingResources = true;
        finishRequest(navigation, request);
        return;
      }
      navigation.pending.set(request, "body");
      const read = async () => {
        try {
          const bytes = await response.body();
          const hash = createHash("sha256").update(bytes).digest("hex");
          if (main) navigation.hash = hash;
          else {
            const hashes = navigation.resources.get(url) ?? new Set<string>();
            hashes.add(hash);
            navigation.resources.set(url, hashes);
          }
        } catch {
          if (main) navigation.hash = null;
          else navigation.missingResources = true;
        } finally {
          finishRequest(navigation, request);
        }
      };
      void read();
    });
    return state.ready;
  }

  ready(page: Page): Promise<boolean> | undefined {
    return this.pages.get(page)?.ready;
  }

  needsInitialNavigation(page: Page): boolean {
    const state = this.pages.get(page);
    return Boolean(state?.monitoring && !state.navigation);
  }

  recoveryFailed(page: Page, address: string): void {
    const state = this.pages.get(page);
    if (state?.navigation && !state.navigation.committed && page.url() === address) state.navigation = null;
  }

  private async observeDocumentCommits(page: Page, observation: () => PageObservation): Promise<boolean> {
    try {
      const session = await page.context().newCDPSession(page);
      let mainFrameId: string | undefined;
      session.on("Page.frameNavigated", ({ frame, type }) => {
        if (frame.parentId) return;
        mainFrameId = frame.id;
        const state = observation();
        state.revision++;
        if (type === "Navigation" && state.navigation && !state.navigation.committed &&
            withoutFragment(frame.url) === state.navigation.url) {
          state.navigation.committed = true;
        } else {
          state.navigation = null;
        }
      });
      session.on("Page.navigatedWithinDocument", ({ frameId }) => {
        if (frameId === mainFrameId) observation().revision++;
      });
      await session.send("Page.enable");
      mainFrameId = (await session.send("Page.getFrameTree")).frameTree.frame.id;
      observation().monitoring = true;
      return true;
    } catch (error) {
      if (!page.isClosed()) {
        console.warn("Pack navigation observation could not start.", error instanceof Error ? error.name : "Browser connection error");
      }
      return false;
    }
  }

  bind(page: Page) {
    const state = this.pages.get(page);
    const navigation = state?.navigation;
    const revision = state?.revision;
    const address = page.url();
    return (groupId: string, expectedUrl: string) =>
      this.snapshot(page, state, navigation, revision, address, groupId, expectedUrl);
  }

  private async snapshot(
    page: Page, state: PageObservation | undefined,
    navigation: Navigation | null | undefined, revision: number | undefined,
    address: string, groupId: string, expectedUrl: string,
  ): Promise<PackCaptureResponseRead> {
    const current = this.pages.get(page);
    const expected = withoutFragment(expectedUrl);
    const sanitizedExpected = sanitizedCaptureUrl(expected);
    if (!state || !state.monitoring || current !== state) {
      return { tuple: null, reason: "observation-unavailable" };
    }
    if (!navigation) return { tuple: null, reason: "page-already-loaded" };
    if (!navigation.committed || state.navigation !== navigation || state.revision !== revision ||
        !sanitizedExpected || new URL(navigation.url).origin !== new URL(expected).origin ||
        address !== page.url() || withoutFragment(address) !== expected) {
      return { tuple: null, reason: "route-changed" };
    }
    if (navigation.pending.size) await new Promise<void>((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        navigation.waiters.delete(finish);
        resolve();
      };
      const timer = setTimeout(finish, captureResponseTimeoutMs);
      navigation.waiters.add(finish);
    });
    if (state.navigation !== navigation || state.revision !== revision || address !== page.url()) {
      return { tuple: null, reason: "route-changed" };
    }
    const tuple = captureIdentityTuple(groupId, {
      documentUrl: navigation.url, documentHash: navigation.hash,
      resources: [...navigation.resources].flatMap(([url, hashes]) =>
        [...hashes].map((hash): Resource => ({ url, hash }))),
    });
    if (!tuple) return { tuple: null, reason: "route-changed" };
    if (!tuple.documentHash) {
      return { tuple, reason: "document-body-missing" };
    }
    if (navigation.missingResources) {
      return { tuple: { ...tuple, missingResources: true }, reason: "resource-body-missing" };
    }
    if (navigation.pending.size) return { tuple, reason: "resource-pending" };
    return { tuple, reason: null };
  }
}

function permitted(state: PageObservation, url: string, main: boolean, documentUrl: string): boolean {
  try {
    return state.allowed(url, main, documentUrl);
  } catch {
    return false;
  }
}
