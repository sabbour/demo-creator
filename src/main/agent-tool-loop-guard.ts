import { createHash } from "node:crypto";
import type { Tool, ToolInvocation } from "@github/copilot-sdk";
import { trustedPackChatToolLabel } from "../shared/pack-chat-activity.js";

/** Repeats of one tool call without new information before the guard tells the agent to change approach. */
export const repeatedCallWarningLimit = 3;
/** Repeats of one tool call without new information before the guard ends the turn. */
export const repeatedCallStopLimit = 5;

export interface AgentToolLoopGuardOptions {
  /** Ends the current agent turn and shows `message` to the author. */
  onLoopStop?: (message: string) => void;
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
  let readable = text;
  if (readable.trim().startsWith("{")) {
    try {
      const parsed = JSON.parse(readable) as { error?: { message?: unknown } };
      if (typeof parsed.error?.message === "string") readable = parsed.error.message;
    } catch {
      // Keep the raw text.
    }
  }
  const compact = readable.replace(/^The browser action failed:\s*/u, "").replace(/\s+/gu, " ").trim();
  return compact.length > 300 ? `${compact.slice(0, 299)}…` : compact;
}

function failure(text: string) {
  return { textResultForLlm: text, resultType: "failure" as const };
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

function withNote(result: unknown, view: ResultView, note: string): unknown {
  if (view.failed) return failure(`${note} Last error: ${readableError(view.text)}`);
  if (typeof result === "string") return `${result}\n\n${note}`;
  if (result && typeof result === "object" && "textResultForLlm" in result) {
    const record = result as { textResultForLlm: string };
    return { ...record, textResultForLlm: `${record.textResultForLlm}\n\n${note}` };
  }
  return result;
}

/**
 * Wraps one request's agent tools so the agent cannot repeat a call that brings no new
 * information. A repeat is a call of the same tool that returns the same result as its
 * previous call with the same arguments, or that fails with the same error as its previous
 * call with any arguments. Calls of other tools in between do not reset the count.
 */
export function guardAgentToolLoops(
  tools: readonly Tool[],
  options: AgentToolLoopGuardOptions = {},
): Tool[] {
  const lastCalls = new Map<string, { key: string; count: number }>();
  let stopped: string | null = null;

  return tools.map((tool) => {
    const handler = tool.handler;
    if (!handler) return tool;
    return {
      ...tool,
      handler: async (args: unknown, invocation: ToolInvocation) => {
        if (stopped) return failure(stopped);
        const result = await handler(args, invocation);
        const view = viewResult(result);
        if (!view.failed && pageActionTools.has(tool.name)) {
          lastCalls.delete(tool.name);
          return result;
        }
        const key = view.failed
          ? `failure\n${view.text}`
          : `success\n${digest(args)}\n${digest(result)}`;
        const previous = lastCalls.get(tool.name);
        const count = previous?.key === key ? previous.count + 1 : 1;
        lastCalls.set(tool.name, { key, count });
        if (count < repeatedCallWarningLimit) return result;

        const label = trustedPackChatToolLabel(tool.name);
        const outcome = view.failed
          ? `failed with the same error: ${readableError(view.text)}`
          : "returned the same result";
        if (count >= repeatedCallStopLimit) {
          stopped = `Stopped: ${tool.name} repeated ${count} times without new information. ` +
            "Return your final answer now and tell the author what blocked you.";
          options.onLoopStop?.(
            `The agent stopped because "${label}" ${outcome} ${count} times in a row. ` +
            "Send a new message to try a different approach.",
          );
          return failure(stopped);
        }
        return withNote(result, view,
          `Loop guard: ${tool.name} repeated ${count} times without new information. ` +
          "Do not repeat this call. Change approach, or stop and tell the author what blocked you.");
      },
    };
  });
}
