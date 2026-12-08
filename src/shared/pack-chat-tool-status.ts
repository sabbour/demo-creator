import { z } from "zod";
import { packIdSchema } from "./packs.js";

export const packChatToolStatusSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1),
  workspaceId: packIdSchema,
  workspaceKind: z.enum(["components", "icons"]),
  taskId: packIdSchema,
  status: z.enum(["idle", "running", "unavailable"]),
});

export type PackChatToolStatusV1 = z.infer<typeof packChatToolStatusSchemaV1>;

export function selectPackChatToolStatus(
  status: PackChatToolStatusV1 | null,
  workspaceId: string | null,
  taskId: string | null,
): PackChatToolStatusV1["status"] {
  if (!status || !workspaceId || !taskId ||
      status.workspaceId !== workspaceId || status.taskId !== taskId) {
    return "idle";
  }
  return status.status;
}

export function packChatToolStatusAccessibleText(
  status: PackChatToolStatusV1["status"],
): string {
  if (status === "running") return "Pack workspace tool running in MXC";
  if (status === "unavailable") return "Pack workspace tool unavailable";
  return "No isolated Pack workspace tool running";
}

export function packChatToolStatusTooltip(
  status: PackChatToolStatusV1["status"],
): string {
  const state = status === "running"
    ? "A Pack tool call is running in MXC. Chat, browser, and canvas remain on the host."
    : status === "unavailable"
      ? "The Pack tool call could not establish or confirm MXC isolation."
      : "Chat and browser work stays on the host. No isolated Pack workspace tool is running.";
  return state;
}
