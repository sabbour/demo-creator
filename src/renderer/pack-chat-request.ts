import type { ActivePackChatRequestV1 } from "../shared/pack-chat.js";

interface PackChatFailureMessage {
  messageId: string;
  requestId: string;
  role: "user" | "assistant";
  status: "sending" | "complete" | "failed" | "stopped";
  createdAt: string;
}

export function shouldCollapsePackChatFailure(
  ownerId: string,
  currentOwnerId: string,
  messages: ReadonlyArray<PackChatFailureMessage>,
  failure: {
    messageId?: string;
    requestId?: string;
    createdAt: string;
  },
): boolean {
  if (ownerId !== currentOwnerId) return false;
  const failureIndex = failure.messageId
    ? messages.findIndex((message) => message.messageId === failure.messageId)
    : failure.requestId
      ? messages.findIndex((message) =>
        message.role === "assistant" &&
        message.requestId === failure.requestId &&
        (message.status === "failed" || message.status === "stopped"))
      : -1;
  if (failureIndex >= 0) {
    return messages.slice(failureIndex + 1).some((message) =>
      message.role === "user" && message.requestId !== failure.requestId);
  }
  const failedAt = Date.parse(failure.createdAt);
  if (!Number.isFinite(failedAt)) return false;
  return messages.some((message) =>
    message.role === "user" &&
    Date.parse(message.createdAt) > failedAt &&
    message.requestId !== failure.requestId);
}

export function shouldAdoptActivePackChatRequest(
  request: ActivePackChatRequestV1 | null,
  currentWorkspaceId: string | null,
  localRequestId: string | null,
  adoptedRequestId: string | null,
): request is ActivePackChatRequestV1 {
  return Boolean(
    request &&
    request.workspaceId === currentWorkspaceId &&
    request.requestId !== localRequestId &&
    request.requestId !== adoptedRequestId,
  );
}
