import type { ActivePackChatRequestV1 } from "../shared/pack-chat.js";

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
