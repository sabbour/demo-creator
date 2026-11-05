export const unsupportedModelMessage = "Copilot cannot use the selected model. Choose another model.";
export const copilotRequestFailedMessage = "Copilot could not complete the request. Try again or choose another model.";

export function copilotErrorMessage(error: unknown, sdkError = false): string {
  let message = error instanceof Error ? error.message : String(error);
  message = message.replace(/^Error invoking remote method '[^']+':\s*/i, "").replace(/^Error:\s*/i, "");
  if (/unsupported model|model is not supported|model.{0,30}not supported/i.test(message)) {
    return unsupportedModelMessage;
  }
  if (sdkError || /execution failed|HTTP \d{3}|request[- _]?id\s*[:=]/i.test(message)) {
    return copilotRequestFailedMessage;
  }
  return message;
}
