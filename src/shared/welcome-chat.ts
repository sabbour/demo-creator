import { z } from "zod";

export const welcomeChatChannels = {
  load: "welcome-chat:load",
  save: "welcome-chat:save",
  send: "welcome-chat:send",
  requestStarted: "welcome-chat:request-started",
  cancel: "welcome-chat:cancel",
  discardProposal: "welcome-chat:discard-proposal",
  createProject: "welcome-chat:create-project"
} as const;

export const welcomeProjectSetupResponseSchema = z.object({
  message: z.string().max(16_000),
  project: z.object({
    name: z.string().max(120).refine((value) => value.trim().length > 0).nullable(),
    description: z.string().max(12_000).refine((value) => value.trim().length > 0).nullable()
  }).strict().nullable()
}).strict();

export type WelcomeProjectSetupResponse = z.infer<typeof welcomeProjectSetupResponseSchema>;

const welcomeMessageSchema = z.object({
  id: z.string().min(1).max(128),
  role: z.enum(["user", "assistant"]),
  text: z.string().max(16_000),
  createdAt: z.string().max(64),
  outcome: z.enum(["pending", "sent", "not-sent", "failed", "interrupted"])
}).strict();

export const welcomeChatStateSchema = z.object({
  schemaVersion: z.literal(1),
  messages: z.array(welcomeMessageSchema).max(200),
  draft: z.string().max(12_000),
  projectName: z.string().max(120),
  projectDescription: z.string().max(12_000)
}).strict();

export type WelcomeChatMessage = z.infer<typeof welcomeMessageSchema>;
export type WelcomeChatState = z.infer<typeof welcomeChatStateSchema>;

export interface WelcomeChatLoad {
  state: WelcomeChatState;
  notice: string;
  contextId: string;
}

export interface WelcomeChatRequestDetails {
  requestId: string;
  modelId: string;
  prompt: string;
  instructions: string;
  responseSchema: Record<string, unknown>;
  reasoningEffort?: string;
}

export interface WelcomeChatSendResult {
  requestId: string;
  response: WelcomeProjectSetupResponse;
  details: WelcomeChatRequestDetails;
  creationIntentId?: string;
}

export interface WelcomeChatRequestStarted {
  contextId: string;
  requestId: string;
}

export function defaultWelcomeChatState(): WelcomeChatState {
  return {
    schemaVersion: 1,
    messages: [],
    draft: "",
    projectName: "",
    projectDescription: ""
  };
}

export function validateWelcomeChatState(value: unknown): WelcomeChatState {
  return welcomeChatStateSchema.parse(value);
}
