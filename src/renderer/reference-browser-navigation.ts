import type { ReferenceBrowserStateV3 } from "../shared/reference-browser.js";

const errors: Record<number, string> = {
  1: "The website certificate does not match its address.",
  2: "The website certificate has expired.",
  3: "The client certificate has errors.",
  4: "The website certificate was revoked.",
  5: "The website certificate is invalid.",
  6: "The server is unreachable.",
  7: "The connection timed out.",
  8: "The server returned an invalid response.",
  9: "The connection was aborted.",
  10: "The connection was reset.",
  11: "The browser is disconnected.",
  12: "The browser cannot connect to the server.",
  13: "The website address could not be resolved.",
  14: "The navigation was cancelled.",
  15: "The redirect failed.",
  16: "The browser reported an unexpected error.",
  17: "The website requires authentication.",
  18: "The proxy requires authentication."
};

export function navigationNotice(state: ReferenceBrowserStateV3): string | null {
  if (state.navigationStatus === "loading") return "Opening the page…";
  if (state.navigationStatus === "loaded") return "Page loaded. Read it again before review.";
  if (state.navigationStatus !== "failed") return null;
  const reason = state.navigationError === undefined ? undefined : errors[state.navigationError];
  return `${reason ?? "The browser could not load the page."} Enter an address and press Enter to retry.`;
}
