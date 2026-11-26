/** Why the host ended an agent request before the agent finished. */
export type AgentStopCause =
  | "user"
  | "setup-edited"
  | "browser-closed"
  | "browser-taken-over"
  | "browser-share-ended"
  | "window-closed"
  | "timeout"
  | "tool-loop";

/** Returns the short message that the chat shows once when a request ends for `cause`. */
export function agentStopMessage(
  cause: AgentStopCause,
  detail: { timeoutMs?: number; loopMessage?: string } = {},
): string {
  switch (cause) {
    case "user":
      return "You stopped the request.";
    case "setup-edited":
      return "The agent stopped because the Pack setup changed while it worked.";
    case "browser-closed":
      return "The agent stopped because the shared browser closed.";
    case "browser-taken-over":
      return "The agent stopped because you took control of the browser.";
    case "browser-share-ended":
      return "The agent stopped because browser sharing ended.";
    case "window-closed":
      return "The agent stopped because the app window closed.";
    case "timeout": {
      const minutes = Math.max(1, Math.round((detail.timeoutMs ?? 0) / 60_000));
      return `The request timed out after ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`;
    }
    case "tool-loop":
      return detail.loopMessage ?? "The agent stopped because it repeated the same step without progress.";
  }
}

export function isAgentStopCause(value: unknown): value is AgentStopCause {
  return value === "user" || value === "setup-edited" || value === "browser-closed" ||
    value === "browser-taken-over" || value === "browser-share-ended" ||
    value === "window-closed" || value === "timeout" || value === "tool-loop";
}
