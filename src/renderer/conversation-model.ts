import type { ConversationRecord } from "../shared/conversation.js";

export type ConversationInboxItem = ConversationRecord & {
  action(): void;
};

export function orderConversationInbox(
  items: readonly ConversationInboxItem[],
): ConversationInboxItem[] {
  return [...items].sort((left, right) => {
    const priority = (item: ConversationInboxItem) => item.status === "needs-you" ? 0 : 1;
    return priority(left) - priority(right);
  });
}

export function selectedConversationRecipient(
  record: ConversationRecord,
  replyToTask: boolean,
): string {
  if (replyToTask && record.kind === "agent-task" && record.sessionId) {
    return record.sessionId;
  }
  return record.parentChatId;
}

export function conversationStatusLabel(status: ConversationRecord["status"]): string {
  return status === "needs-you"
    ? "Needs you"
    : status === "running"
      ? "Running"
      : "Idle";
}

export function conversationDeliveryError(delivery?: {
  sent: boolean;
  error?: string | undefined;
}): string | null {
  if (!delivery) return "The task did not report a delivery result.";
  if (delivery.sent) return null;
  return delivery.error || "The task did not receive the message.";
}
