import { z } from "zod";

export const agentAlertChannels = {
  show: "agent-alert:show",
  clicked: "agent-alert:clicked",
} as const;

export const agentAlertNavigationSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("decision"), decisionId: z.string().min(1).max(256) }),
  z.strictObject({
    kind: z.literal("workspace"),
    ownerType: z.enum(["project", "pack"]),
    ownerId: z.string().min(1).max(256),
  }),
]);
export type AgentAlertNavigation = z.infer<typeof agentAlertNavigationSchema>;

export const agentAlertPopupRequestSchema = z.strictObject({
  id: z.string().min(1).max(512),
  title: z.string().min(1).max(200),
  body: z.string().min(1).max(1000),
  navigation: agentAlertNavigationSchema,
});
export type AgentAlertPopupRequest = z.infer<typeof agentAlertPopupRequestSchema>;

