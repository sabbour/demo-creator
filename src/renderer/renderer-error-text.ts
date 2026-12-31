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

export function settingsErrorText(error: unknown, fallback: string, secrets: string[] = []): string {
  const message = rendererErrorText(error, fallback);
  if (secrets.some(secret => secret.trim() && message.includes(secret.trim()))) return fallback;
  const safe = [
    "Enter an API key to test this connection.", "Enter an API key and save this connection.",
    "Enter the API key again and save this connection.", "Enter a valid API key.",
    "Enter an API key for the Anthropic endpoint. Choose Replace to enter it.",
    "Enter a replacement API key.", "Enter replacement custom headers.", "Enter custom headers as a JSON object.",
    "Enter up to 16 unique custom headers as JSON. Remove reserved names, control characters, and oversized values.",
    "Replace or clear saved credentials for the new destination or API format.",
    "Select API key authentication to replace the key.", "Select Replace before entering new credentials.",
    "Replace or clear the API key.", "The saved connection changed. Reopen it before editing.",
    "Add a separate endpoint for this role.", "Save the endpoint first.", "Choose a model on this endpoint.",
    "Settings changed. Test again.", "Settings changed. Save again to keep your edits.",
    "The endpoint could not be saved.", "The model connection could not be tested.",
    "The connection could not be tested. Try again.", "The Decision-1 connection could not be tested.",
    "The Decision-1 connection could not be saved.",
    "Decision-1 is not connected.",
    "Protected credential storage is unavailable on this device.",
    "Could not save the connection status. Check storage access.",
    "Endpoint is invalid. Check the URL and route.", "Endpoint must use HTTPS.",
    "Endpoint URL must not include credentials.", "Endpoint URL must use the default HTTPS port.",
    "Endpoint URL must not include a query string or fragment.", "Endpoint path is invalid.", "Endpoint host is not allowed.",
    "Could not resolve endpoint host.", "The request was cancelled.", "The connection test timed out.",
    "The upstream connection timed out.", "The service redirect was rejected.",
    "The service response exceeded the size limit.", "The service connection failed.",
    "The service is unavailable. Check the endpoint and deployment.", "The service is unavailable. Check the endpoint.",
    "Check the API key and custom headers.", "Check the endpoint and deployment name.",
    "The service rate limit was reached. Try again later.", "The model request timed out or stopped.",
    "The model did not return the expected complete answer. Check the model and API format.",
    "Configure a Foundry Decision-1 endpoint and deployment first.",
    "The Decision service returned invalid JSON.", "The Decision service returned an invalid response.",
    "The Decision service returned incomplete answers.", "The Decision service returned invalid probabilities.",
    "The Decision service returned invalid answers.", "The Decision service returned invalid usage data.",
    "Authentication was rejected. Check the API key.", "The deployment was not found. Check the endpoint and deployment name.",
    "The Decision service is rate limited. Try again later.", "The Decision request timed out.", "The Decision service is unavailable.",
    "The decision model did not recognize the visible button. Check the deployment.",
    "Decision connection works.", "Model connection works.", "Connection succeeded.", "Connection ready.",
    "The connection could not be saved.", "The connection test failed.",
    "The Narration settings could not be saved.", "The Narration settings could not be read.",
    "Check the Azure account again.", "Check the Azure account before testing the Narration voice.",
    "Check the account again.", "The Azure account changed. Check the account and test the voice again.",
    "The Narration test is stale. Test the current selection again.",
    "The Narration selection changed. Test the voice again.",
    "Test the current Narration selection before saving.",
    "The saved Narration selection changed. Get the current revision and try again.",
    "Narration timed out.", "Narration failed. Check the selected account, resource, region, and voice.",
    "Sign in with az login and select the Azure subscription. Then select Check account and test the voice again.",
    "The Azure account no longer matches. Select Check account and test the voice again.",
    "Check the Azure Speech or Foundry resource ID, subscription and region. Then test the voice again.",
    "Check access to the Azure resource and the Speech synthesis role. Then test the voice again.",
    "Choose an available voice short name for this region and test it again.",
    "Azure Speech could not create the narration. Check synthesis access and test the voice again.",
    "Azure Speech returned incomplete or excessive audio or word times. Try a shorter cue.",
    "Azure Speech timed out. Check the connection and try again.",
    "Narration was cancelled.", "Narration is already in progress. Wait for it to finish before trying again.",
    "Azure Speech is still stopping. Wait and try again. If it does not stop, restart Demo Creator.",
    "Azure account check failed. Sign in with az login, then select Check account again.",
    "The Narration voice could not be tested. Check the resource, region, and voice, then try again.",
  ];
  if (safe.includes(message) || /^The Decision service returned status \d{3}\.(?: Check the deployment name and question format\.)?$/u.test(message)) return message;
  return fallback;
}
