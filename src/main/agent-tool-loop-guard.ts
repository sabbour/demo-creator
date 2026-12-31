import { createHash } from "node:crypto";
import type { Tool, ToolInvocation } from "@microsoft/copilot-sdk";
import { trustedPackChatToolLabel } from "../shared/pack-chat-activity.js";

/** Repeats of one tool call without new information before the guard tells the agent to change approach. */
export const repeatedCallWarningLimit = 3;
/** Repeats of one tool call without new information before the guard blocks that call. */
export const repeatedCallStopLimit = 5;
/** Repeats of one failing tool call, with the same arguments and error, before the guard blocks that call. */
export const repeatedFailureStopLimit = 3;
/** Failures with the same error code and message, across any tools and targets, before the guard warns. */
export const repeatedWallWarningLimit = 3;
/** Failures with the same error code and message, across any tools and targets, before the guard ends the turn. */
export const repeatedWallStopLimit = 5;
/** Calls to blocked steps before the guard ends the turn. */
export const blockedCallStopLimit = 3;
/** The number of recent outcomes per tool, and recent failures per turn, that the guard compares. */
export const loopGuardHistorySize = 10;

export interface AgentToolLoopGuardOptions {
  /** Ends the current agent turn and shows `message` to the author. */
  onLoopStop?: (message: string) => void;
  /** Receives each failed tool call, so a later request failure can name the step that failed. */
  onToolFailure?: (failure: { toolName: string; label: string; reason: string }) => void;
  /** Receives each successful tool call, so an earlier failure is not reported as the last failed step. */
  onToolSuccess?: (toolName: string) => void;
}

/** The error that ends a request when the loop guard stops a repeating step. */
export class ToolLoopStopError extends Error {
  override readonly name = "ToolLoopStopError";
}

export function isToolLoopStopError(error: unknown): boolean {
  return error instanceof Error && error.name === "ToolLoopStopError";
}

interface ResultView {
  failed: boolean;
  text: string;
}

function viewResult(result: unknown): ResultView {
  if (typeof result === "string") {
    return { failed: /^\s*\{\s*"ok"\s*:\s*false\b/u.test(result), text: result };
  }
  if (result && typeof result === "object" && "textResultForLlm" in result) {
    const record = result as { textResultForLlm?: unknown; resultType?: unknown };
    const text = typeof record.textResultForLlm === "string" ? record.textResultForLlm : "";
    return { failed: record.resultType !== undefined && record.resultType !== "success", text };
  }
  return { failed: false, text: JSON.stringify(result) ?? "" };
}

function digest(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value) ?? "").digest("hex");
}

function readableError(text: string): string {
  const parsed = parsedError(text);
  const readable = parsed
    ? parsed.message + (parsed.detail ? ` (${parsed.detail})` : "")
    : text;
  const compact = readable.replace(/^The browser action failed:\s*/u, "").replace(/\s+/gu, " ").trim();
  return compact.length > 300 ? `${compact.slice(0, 299)}…` : compact;
}

/** Reads `{ error: { code, message } }` or `{ message }` from a JSON failure text, including one nested level. */
function parsedError(text: string): { code: string; message: string; detail: string } | null {
  let value: unknown = text;
  for (let depth = 0; depth < 2 && typeof value === "string" && value.trim().startsWith("{"); depth++) {
    try {
      const record = JSON.parse(value) as { error?: unknown; message?: unknown; code?: unknown };
      const error = record.error && typeof record.error === "object"
        ? record.error as { code?: unknown; message?: unknown; entryPath?: unknown; path?: unknown }
        : null;
      if (error && typeof error.message === "string") {
        const detail = typeof error.entryPath === "string" ? error.entryPath
          : typeof error.path === "string" ? error.path : "";
        return { code: typeof error.code === "string" ? error.code : "", message: error.message, detail };
      }
      value = record.message;
    } catch {
      return null;
    }
  }
  return typeof value === "string" && value !== text
    ? parsedError(value) ?? { code: "", message: value, detail: "" }
    : null;
}

/** The signature of a failure: its error code and message, without per-call details such as a file path. */
function failureSignature(text: string): string {
  const parsed = parsedError(text);
  return parsed ? `${parsed.code}\n${parsed.message}` : text;
}

/** The outcome of one call: a failure with its target detail, or a success with its result. */
function outcomeKey(view: ResultView, result: unknown, toolName: string): string {
  if (!view.failed) {
    if (toolName === "pack_capture_evidence" && typeof result === "string") {
      try {
        const record = JSON.parse(result) as Record<string, unknown>;
        if (record && typeof record === "object" && typeof record.captureGap === "string") {
          return `capture-gap\n${digest([record.captureReason ?? null, record.captureGap])}`;
        }
      } catch {
        // Non-JSON diagnostics keep their full outcome.
      }
    }
    return `success\n${digest(result)}`;
  }
  const detail = parsedError(view.text)?.detail ?? "";
  return `failure\n${failureSignature(view.text)}\n${detail}`;
}

/** A digest of the call arguments that does not depend on object key order. */
function argumentsDigest(value: unknown): string {
  const normalize = (item: unknown): unknown => Array.isArray(item)
    ? item.map(normalize)
    : item && typeof item === "object"
      ? Object.fromEntries(Object.keys(item as Record<string, unknown>).sort()
        .map((key) => [key, normalize((item as Record<string, unknown>)[key])]))
      : item;
  return digest(normalize(value));
}

function remember<T>(history: T[], value: T): void {
  history.push(value);
  if (history.length > loopGuardHistorySize) history.shift();
}

function failure(text: string) {
  return { textResultForLlm: text, resultType: "failure" as const };
}

/**
 * The largest tool result the agent reads directly. The agent runtime moves a result over about
 * 20 KB to a file that a Pack agent cannot open, so the host shortens longer results.
 */
export const toolResultByteLimit = 18_000;

function compactPackCapture(record: Record<string, unknown>, note?: string): string {
  const keep = ["evidenceId", "captureId", "captureReason", "captureGap", "review", "nextStep"];
  const compact = Object.fromEntries(keep.filter((key) => key in record).map((key) => [key, record[key]]));
  if (Array.isArray(record.captureTargets)) {
    compact.captureTargets = record.captureTargets.filter((item): item is { selector: string; frame?: string } =>
      Boolean(item && typeof item === "object" && typeof item.selector === "string" &&
        item.selector.length <= 256 && (item.frame === undefined || typeof item.frame === "string" && item.frame.length <= 64)))
      .slice(0, 4);
  }
  const omitted = Object.keys(record).filter((key) => !keep.includes(key) && key !== "captureTargets" && key !== "omittedFields" &&
    key !== "omissionReason" && key !== "limitBytes");
  if (Array.isArray(record.omittedFields)) omitted.push(...record.omittedFields.filter((key): key is string => typeof key === "string"));
  return JSON.stringify({ ...compact, ...(note ? { loopGuard: note } : {}),
    omittedFields: [...new Set(omitted)], omissionReason: "capture-result-size-limit", limitBytes: toolResultByteLimit });
}

/** Shortens a tool result over the byte limit and tells the agent to narrow the scope. */
export function capToolResult(result: unknown, toolName: string): unknown {
  const cap = (text: string): string => {
    const bytes = Buffer.byteLength(text);
    if (bytes <= toolResultByteLimit) return text;
    if (toolName === "pack_capture_evidence") {
      try {
        const record = JSON.parse(text) as Record<string, unknown>;
        if (record && typeof record === "object" && !Array.isArray(record) && typeof record.evidenceId === "string") {
          return compactPackCapture(record);
        }
      } catch {
        // Non-JSON diagnostics use the ordinary bounded text path.
      }
    }
    const note = `\n\n[Truncated by Demo Creator: this ${toolName} result has ${Math.ceil(bytes / 1024)} KB, ` +
      `more than the ${toolResultByteLimit / 1000} KB that the agent can read. The text above is incomplete; ` +
      "do not save it back as a whole file. Narrow the scope, for example with a more specific selector, " +
      "one region, or a smaller part.]";
    const kept = Buffer.from(text).subarray(0, toolResultByteLimit - Buffer.byteLength(note)).toString("utf8");
    return kept.replace(/\uFFFD$/u, "") + note;
  };
  if (typeof result === "string") return cap(result);
  if (result && typeof result === "object" && "textResultForLlm" in result) {
    const record = result as { textResultForLlm?: unknown };
    if (typeof record.textResultForLlm === "string") {
      return { ...record, textResultForLlm: cap(record.textResultForLlm) };
    }
  }
  return result;
}

// Page actions can succeed with the same text while the page moves on, so only their failures count as repeats.
const pageActionTools = new Set([
  "browser_click",
  "browser_hover",
  "browser_type",
  "browser_select",
  "browser_press",
  "browser_scroll",
  "browser_scroll_to_element",
]);

function withNote(result: unknown, view: ResultView, note: string, toolName: string): unknown {
  if (view.failed) return failure(`${note} Last error: ${readableError(view.text)}`);
  if (toolName === "pack_capture_evidence" && typeof result === "string") {
    try {
      const record = JSON.parse(result) as Record<string, unknown>;
      if (record && typeof record === "object" && !Array.isArray(record) &&
          typeof record.evidenceId === "string") {
        let text = JSON.stringify({ ...record, loopGuard: note });
        if (Buffer.byteLength(text) > toolResultByteLimit) {
          text = compactPackCapture(record, note);
        }
        return text;
      }
    } catch {
      // The tool can return a non-JSON diagnostic.
    }
  }
  if (typeof result === "string") return `${result}\n\n${note}`;
  if (result && typeof result === "object" && "textResultForLlm" in result) {
    const record = result as { textResultForLlm: string };
    return { ...record, textResultForLlm: `${record.textResultForLlm}\n\n${note}` };
  }
  return result;
}

/**
 * Wraps one request's agent tools so the agent cannot repeat calls that bring no new
 * information. The guard compares the last outcomes of each tool, so calls in between,
 * including alternating calls, do not reset a count.
 *
 * - A repeated call is the same tool with the same arguments and the same outcome. The guard
 *   warns on the third repeated success and blocks that call on the fifth. It warns on the
 *   second identical failure and blocks that call on the third. A blocked call returns a
 *   failure and does not reach the tool; other calls of the tool and other tools still run.
 * - A wall is one error code and message that fails any calls, with any arguments or targets.
 *   The guard warns on the third such failure and ends the turn on the fifth.
 * - The guard also ends the turn when the agent calls blocked steps three times.
 */
export function guardAgentToolLoops(
  tools: readonly Tool[],
  options: AgentToolLoopGuardOptions = {},
): Tool[] {
  const historyByTool = new Map<string, string[]>();
  const recentFailures: string[] = [];
  const blockedCalls = new Map<string, string>();
  let blockedAttempts = 0;
  let stopped: string | null = null;

  const endTurn = (agentText: string, authorMessage: string) => {
    stopped = agentText;
    options.onLoopStop?.(authorMessage);
    return failure(stopped);
  };

  return tools.map((tool) => {
    const handler = tool.handler;
    if (!handler) return tool;
    return {
      ...tool,
      handler: async (args: unknown, invocation: ToolInvocation) => {
        if (stopped) return failure(stopped);
        const label = trustedPackChatToolLabel(tool.name);
        const callKey = `${tool.name}\n${argumentsDigest(args)}`;
        const blocked = blockedCalls.get(callKey);
        if (blocked) {
          blockedAttempts++;
          if (blockedAttempts >= blockedCallStopLimit) {
            return endTurn(
              `Stopped: the agent called blocked steps ${blockedAttempts} times. ` +
                "Return your final answer now and tell the author what blocked you.",
              `The agent stopped because it kept repeating "${label}" after the step was blocked. ` +
                "Send a new message to try a different approach.",
            );
          }
          return failure(blocked);
        }
        const result = capToolResult(await handler(args, invocation), tool.name);
        const view = viewResult(result);
        if (!view.failed) options.onToolSuccess?.(tool.name);
        if (!view.failed && pageActionTools.has(tool.name)) {
          historyByTool.delete(tool.name);
          return result;
        }
        if (view.failed) {
          options.onToolFailure?.({ toolName: tool.name, label, reason: readableError(view.text) });
        }
        const history = historyByTool.get(tool.name) ?? [];
        historyByTool.set(tool.name, history);
        const entry = `${callKey}\n${outcomeKey(view, result, tool.name)}`;
        remember(history, entry);
        const count = history.filter((item) => item === entry).length;
        let wallCount = 0;
        if (view.failed) {
          const signature = failureSignature(view.text);
          remember(recentFailures, signature);
          wallCount = recentFailures.filter((item) => item === signature).length;
        }
        const outcome = view.failed
          ? `failed with the same error: ${readableError(view.text)}`
          : "returned the same result";
        if (wallCount >= repeatedWallStopLimit) {
          return endTurn(
            `Stopped: the same error repeated ${wallCount} times across steps. ` +
              "Return your final answer now and tell the author what blocked you.",
            `The agent stopped because "${label}" ${outcome} ${wallCount} times. ` +
              "Send a new message to try a different approach.",
          );
        }
        const warningLimit = view.failed ? repeatedFailureStopLimit - 1 : repeatedCallWarningLimit;
        const stopLimit = view.failed ? repeatedFailureStopLimit : repeatedCallStopLimit;
        if (count >= stopLimit) {
          const block = `Stopped: ${tool.name} repeated ${count} times without new information. ` +
            `Do not call ${tool.name} with these arguments again in this turn. ` +
            "Change approach, or return your final answer and tell the author what blocked you.";
          blockedCalls.set(callKey, block);
          return failure(view.failed ? `${block} Last error: ${readableError(view.text)}` : block);
        }
        if (count >= warningLimit) {
          return withNote(result, view,
            `Loop guard: ${tool.name} repeated ${count} times without new information. ` +
            "Do not repeat this call. Change approach, or stop and tell the author what blocked you.", tool.name);
        }
        if (wallCount >= repeatedWallWarningLimit) {
          return withNote(result, view,
            `Loop guard: this error repeated ${wallCount} times across steps. ` +
            "Do not retry the same way. Change approach, or stop and tell the author what blocked you.", tool.name);
        }
        return result;
      },
    };
  });
}