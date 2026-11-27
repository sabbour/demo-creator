export const unsupportedModelMessage = "Copilot cannot use the selected model. Choose another model.";
export const copilotRequestFailedMessage = "Copilot could not complete the request. Try again or choose another model.";
export const copilotRuntimeFailedMessage = "The Copilot runtime could not complete this request. Retry the request.";
export const copilotRequestFormatMessage = "Copilot rejected the response format that Demo Creator sent. Retrying or choosing another model does not fix this problem. Report it to the Demo Creator team.";
export const copilotRequestTooComplexMessage = "Copilot could not compile this request because its response fields and tools are too complex.";
const requestFormatPattern = /Invalid schema for response_format|output_config\.format/iu;
const requestTooComplexPattern = /compiled grammar is too large/iu;

function ownValue(value: unknown, key: string): unknown {
  if ((typeof value !== "object" || value === null) && typeof value !== "function") return undefined;
  try {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor && "value" in descriptor ? descriptor.value : undefined;
  } catch {
    return undefined;
  }
}

function valuesFromError(error: unknown, key: string, depth = 0): unknown[] {
  if (depth > 3) return [];
  const direct = ownValue(error, key);
  const values: unknown[] = direct === undefined ? [] : [direct];
  for (const childKey of ["cause", "error", "data", "response"]) {
    const child = ownValue(error, childKey);
    if (child !== undefined && child !== error &&
        ((typeof child === "object" && child !== null) || typeof child === "function")) {
      values.push(...valuesFromError(
        child as object,
        key,
        depth + 1,
      ));
    }
  }
  return values;
}

function errorText(error: unknown): string {
  const rawValue = ownValue(error, "message");
  const raw = typeof rawValue === "string"
    ? rawValue
    : typeof error === "string" ? error : "";
  const nestedMessages = valuesFromError(error, "message")
    .filter((value): value is string => typeof value === "string");
  return [raw, ...nestedMessages].join("\n");
}

export function copilotRuntimeReason(error: unknown): {
  code: -32603;
  category: "request-format" | "request-too-complex" | "timeout" | "disconnected" | "rate-limited" | "unavailable" | "internal" | "unknown";
  message: string;
} | null {
  const text = errorText(error);
  const nestedCodes = valuesFromError(error, "code");
  if (!nestedCodes.includes(-32603) && !/-32603|JSON-RPC.*internal/iu.test(text)) return null;
  if (requestTooComplexPattern.test(text)) {
    return { code: -32603, category: "request-too-complex", message: copilotRequestTooComplexMessage };
  }
  if (requestFormatPattern.test(text)) {
    return { code: -32603, category: "request-format", message: copilotRequestFormatMessage };
  }
  if (/timed?\s*out|timeout|deadline/iu.test(text)) {
    return { code: -32603, category: "timeout", message: "The Copilot runtime timed out. Retry the request." };
  }
  if (/disconnected|connection (?:closed|lost|reset)|socket hang up|ECONNRESET/iu.test(text)) {
    return { code: -32603, category: "disconnected", message: "The Copilot runtime disconnected. Retry the request." };
  }
  if (/rate.?limit|too many requests|429/iu.test(text)) {
    return { code: -32603, category: "rate-limited", message: "The Copilot runtime rate-limited this request. Retry after a short wait." };
  }
  if (/temporarily unavailable|service unavailable|capacity|overload|503/iu.test(text)) {
    return { code: -32603, category: "unavailable", message: "The Copilot runtime is temporarily unavailable. Retry the request." };
  }
  if (/internal (?:json-rpc )?error|internal server error/iu.test(text)) {
    return { code: -32603, category: "internal", message: "The Copilot runtime reported an internal error. Retry the request." };
  }
  return { code: -32603, category: "unknown", message: copilotRuntimeFailedMessage };
}

export function copilotErrorMessage(error: unknown, sdkError = false): string {
  let message = error instanceof Error ? error.message : String(error);
  message = message.replace(/^Error invoking remote method '[^']+':\s*/i, "").replace(/^Error:\s*/i, "");
  const runtime = copilotRuntimeReason(error);
  if (runtime) return runtime.message;
  if (requestTooComplexPattern.test(errorText(error))) return copilotRequestTooComplexMessage;
  if (requestFormatPattern.test(errorText(error))) return copilotRequestFormatMessage;
  if (/unsupported model|model is not supported|model.{0,30}not supported/i.test(message)) {
    return unsupportedModelMessage;
  }
  const format = responseFormatProblem(error);
  if (format) {
    return `The agent's reply did not match the required response format (${format}). ` +
      "Send a new message to try again.";
  }
  if (sdkError || /execution failed|HTTP \d{3}|request[- _]?id\s*[:=]/i.test(message)) {
    return copilotRequestFailedMessage;
  }
  return message;
}

/**
 * Describes why a model reply failed to parse or validate, using only field paths and schema
 * messages. Returns undefined for other errors. Zod keeps `message` in a getter, so a generic
 * reader of own `message` values sees nothing.
 */
export function responseFormatProblem(error: unknown, depth = 0): string | undefined {
  if (depth > 3 || ((typeof error !== "object" || error === null) && typeof error !== "function")) {
    return undefined;
  }
  const issues = ownValue(error, "issues");
  if (Array.isArray(issues) && issues.length) {
    const described = issues.slice(0, 3).map((issue: unknown) => {
      const path = ownValue(issue, "path");
      const text = ownValue(issue, "message");
      const where = Array.isArray(path) && path.length
        ? path.map((part) => typeof part === "number" ? `[${part}]`
          : typeof part === "string" && /^[A-Za-z0-9_$-]{1,64}$/u.test(part) ? `.${part}` : ".[key]")
          .join("").replace(/^\./u, "")
        : "reply";
      const reason = typeof text === "string"
        ? text.replace(/[\u0000-\u001f\u007f]+/gu, " ").trim().slice(0, 120)
        : "invalid value";
      return `${where}: ${reason}`;
    });
    return described.join("; ") + (issues.length > 3 ? `; ${issues.length - 3} more` : "");
  }
  if (error instanceof SyntaxError && /JSON/u.test(error.message)) {
    return "the reply was not complete JSON";
  }
  for (const key of ["cause", "error"]) {
    const child = ownValue(error, key);
    if (child !== undefined && child !== error) {
      const nested = responseFormatProblem(child, depth + 1);
      if (nested) return nested;
    }
  }
  return undefined;
}
