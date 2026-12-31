import { createHash } from "node:crypto";
import type { Page, Request } from "playwright-core";
import { captureIdentityTuple, sanitizedCaptureUrl } from "../shared/pack-capture-identity.js";

type Resource = { url: string; hash: string };
type Navigation = {
  url: string; requestUrl: string; committed: boolean; hash: string | null;
  resources: Map<string, Set<string>>; gaps: Set<string>; pendingResources: Set<Request>;
  pending: Set<Promise<void>>;
};
type PageObservation = { navigation: Navigation | null; revision: number; monitoring: boolean; ready: Promise<boolean> };
const captureResponseTimeoutMs = 5_000;

export class PackCaptureResponses {
  private readonly pages = new WeakMap<Page, PageObservation>();

  observe(page: Page): Promise<boolean> {
    const existing = this.pages.get(page);
    if (existing) return existing.ready;
    if (typeof page.on !== "function" || typeof page.context !== "function" ||
        typeof page.context()?.newCDPSession !== "function") return Promise.resolve(false);
    const state: PageObservation = {
      navigation: null,
      revision: 0,
      monitoring: false,
      ready: this.observeDocumentCommits(page, () => state),
    };
    const requests = new WeakMap<Request, Navigation>();
    this.pages.set(page, state);
    page.on("request", (request) => {
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
        const url = sanitizedCaptureUrl(request.url());
        if (url) {
          state.navigation = { url, requestUrl: request.url(), committed: false, hash: null,
            resources: new Map(), gaps: new Set(), pendingResources: new Set(), pending: new Set() };
          requests.set(request, state.navigation);
        }
      } else if (request.resourceType() === "script" || request.resourceType() === "stylesheet") {
        const url = sanitizedCaptureUrl(request.url());
        if (url && state.navigation) {
          requests.set(request, state.navigation);
          state.navigation.pendingResources.add(request);
        }
      }
    });
    page.on("requestfailed", (request) => {
      if (request.resourceType() !== "script" && request.resourceType() !== "stylesheet") return;
      const url = sanitizedCaptureUrl(request.url());
      const navigation = requests.get(request);
      if (url && navigation) {
        navigation.pendingResources.delete(request);
        navigation.gaps.add(url);
      }
    });
    page.on("response", (response) => {
      const request = response.request();
      const main = request.isNavigationRequest() && request.frame() === page.mainFrame();
      const type = request.resourceType();
      if (!main && type !== "script" && type !== "stylesheet") return;
      const url = sanitizedCaptureUrl(request.url());
      const navigation = requests.get(request);
      if (!url || !navigation) return;
      if (main && navigation.url !== url) return;
      const read = async () => {
        if (response.status() < 200 || response.status() >= 300) {
          if (main) navigation.hash = null;
          else navigation.gaps.add(url);
          navigation.pendingResources.delete(request);
          return;
        }
        try {
          const bytes = await response.body();
          const hash = createHash("sha256").update(bytes).digest("hex");
          if (main) navigation.hash = hash;
          else {
            const hashes = navigation.resources.get(url) ?? new Set<string>();
            hashes.add(hash);
            navigation.resources.set(url, hashes);
            navigation.pendingResources.delete(request);
          }
        } catch {
          if (main) navigation.hash = null;
          else navigation.gaps.add(url);
          navigation.pendingResources.delete(request);
        }
      };
      const pending = read();
      navigation.pending.add(pending);
      void pending.finally(() => navigation.pending.delete(pending));
    });
    return state.ready;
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
            frame.url.split("#", 1)[0] === state.navigation.requestUrl) {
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
      this.snapshot(page, navigation, revision, address, groupId, expectedUrl);
  }

  private async snapshot(
    page: Page, navigation: Navigation | null | undefined, revision: number | undefined,
    address: string, groupId: string, expectedUrl: string,
  ) {
    const state = this.pages.get(page);
    const url = sanitizedCaptureUrl(expectedUrl);
    if (!state?.monitoring || !navigation?.committed || state.navigation !== navigation ||
        state.revision !== revision || !url ||
        new URL(navigation.url).origin !== new URL(url).origin ||
        address !== page.url() || sanitizedCaptureUrl(address) !== url) return null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([Promise.all(navigation.pending), new Promise<void>((resolve) => {
        timer = setTimeout(resolve, captureResponseTimeoutMs);
      })]);
    } finally {
      if (timer) clearTimeout(timer);
    }
    if (state.navigation !== navigation || state.revision !== revision || address !== page.url()) return null;
    const tuple = captureIdentityTuple(groupId, {
      documentUrl: navigation.url, documentHash: navigation.hash,
      resources: [...navigation.resources].flatMap(([url, hashes]) =>
        [...hashes].map((hash): Resource => ({ url, hash }))),
    });
    if (!tuple) return null;
    return navigation.gaps.size || navigation.pendingResources.size ? { ...tuple, missingResources: true } : tuple;
  }
}
