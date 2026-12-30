import { createHash } from "node:crypto";
import type { Page, Request } from "playwright-core";
import { captureIdentityTuple, sanitizedCaptureUrl } from "../shared/pack-capture-identity.js";

type Resource = { url: string; hash: string };
type Navigation = {
  url: string; hash: string | null; resources: Map<string, Set<string>>; gaps: Set<string>; pendingResources: Set<Request>;
  pending: Set<Promise<void>>;
};
const captureResponseTimeoutMs = 5_000;

export class PackCaptureResponses {
  private readonly pages = new WeakMap<Page, { navigation: Navigation | null }>();

  observe(page: Page): void {
    if (this.pages.has(page) || typeof page.on !== "function") return;
    const state = { navigation: null as Navigation | null };
    const requests = new WeakMap<Request, Navigation>();
    this.pages.set(page, state);
    page.on("request", (request) => {
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
        const url = sanitizedCaptureUrl(request.url());
        if (url) {
          state.navigation = { url, hash: null, resources: new Map(), gaps: new Set(), pendingResources: new Set(), pending: new Set() };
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
  }

  async snapshot(page: Page, groupId: string, expectedUrl: string) {
    const state = this.pages.get(page);
    const navigation = state?.navigation;
    const url = sanitizedCaptureUrl(expectedUrl);
    if (!navigation || !url || new URL(navigation.url).origin !== new URL(url).origin ||
        sanitizedCaptureUrl(page.url()) !== url) return null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([Promise.all(navigation.pending), new Promise<void>((resolve) => {
        timer = setTimeout(resolve, captureResponseTimeoutMs);
      })]);
    } finally {
      if (timer) clearTimeout(timer);
    }
    if (state?.navigation !== navigation || sanitizedCaptureUrl(page.url()) !== url) return null;
    const tuple = captureIdentityTuple(groupId, {
      documentUrl: navigation.url, documentHash: navigation.hash,
      resources: [...navigation.resources].flatMap(([url, hashes]) =>
        [...hashes].map((hash): Resource => ({ url, hash }))),
    });
    if (!tuple) return null;
    return navigation.gaps.size || navigation.pendingResources.size ? { ...tuple, missingResources: true } : tuple;
  }
}
