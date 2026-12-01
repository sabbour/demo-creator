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

export function showHomeOnboarding(
  conversationCount: number,
  recentProjectCount: number,
  packCount: number,
  inventoriesUnavailable = false,
): boolean {
  return !inventoriesUnavailable &&
    conversationCount === 0 &&
    recentProjectCount === 0 &&
    packCount === 0;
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

export function parentConversationTasks(
  records: readonly ConversationRecord[],
  parentChatId: string,
  inspect: (record: ConversationRecord) => void,
): ConversationInboxItem[] {
  return records
    .filter((record) =>
      record.kind === "agent-task" && record.parentChatId === parentChatId)
    .map((record) => ({
      ...record,
      action: () => inspect(record),
    }));
}

export function conversationStatusLabel(status: ConversationRecord["status"]): string {
  return status === "needs-you"
    ? "Needs you"
    : status === "running"
      ? "Running"
      : status === "completed"
        ? "Completed"
        : status === "interrupted"
          ? "Interrupted"
          : "Idle";
}

export function conversationTaskStatusLabel(record: ConversationRecord): string {
  switch (record.taskState) {
    case "running": return "Running";
    case "completed": return "Completed";
    case "interrupted":
    case "cancelled": return "Interrupted";
    case "failed": return "Failed";
    case "idle": return "Idle";
    default:
      return conversationStatusLabel(record.status);
  }
}

export function conversationTaskStatusClass(record: ConversationRecord): string {
  if (record.taskState === "completed") return "completed";
  if (record.taskState === "interrupted" || record.taskState === "cancelled") {
    return "interrupted";
  }
  if (record.taskState === "running") return "running";
  if (record.taskState === "failed") return "failed";
  if (record.taskState === "idle") return "idle";
  return record.status;
}

export function conversationDeliveryError(delivery?: {
  sent: boolean;
  error?: string | undefined;
}): string | null {
  if (!delivery) return "The task did not report a delivery result.";
  if (delivery.sent) return null;
  return delivery.error || "The task did not receive the message.";
}
