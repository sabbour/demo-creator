import { installFluentProvider } from "../../../src/renderer/fluent.js";
import { mountReferenceBrowser } from "../../../src/renderer/reference-browser.js";
import type { ReferenceBrowserApi } from "../../../src/shared/reference-browser.js";

const root = document.querySelector<HTMLElement>("#app");
const status = document.querySelector<HTMLElement>("#browser-control-status");
if (!root || !status) {
  throw new Error("The local browser fixture could not be loaded.");
}

installFluentProvider(root);
const referenceBrowser = (window as Window & {
  referenceBrowser?: ReferenceBrowserApi;
}).referenceBrowser;
if (referenceBrowser) {
  const dispose = mountReferenceBrowser(root, referenceBrowser, () => window.close());
  window.addEventListener("pagehide", dispose, { once: true });
} else {
  status.textContent = "The local browser fixture bridge is not available.";
}
