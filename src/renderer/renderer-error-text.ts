export function rendererErrorText(
  error: unknown,
  fallback = "The request failed.",
  options: { silentBrowserUnavailable?: boolean } = {},
): string {
  const raw = error instanceof Error
    ? error.message
    : error && typeof error === "object" && "message" in error &&
        typeof error.message === "string"
      ? error.message
      : typeof error === "string"
        ? error
        : "";
  const message = raw
    .replace(/Error invoking remote method '[^']+':\s*(?:Error:\s*)?/giu, "")
    .trim();
  if (/^(?:This|The) (?:fixture |saved-reference )?browser is not available to this window\.$/u.test(message)) {
    return options.silentBrowserUnavailable ? "" : "The browser is no longer available.";
  }
  if (/^Execution failed:\s*503\b.*Request ID:/u.test(message)) {
    return "The model service is unavailable. Try again.";
  }
  return message || fallback;
}
