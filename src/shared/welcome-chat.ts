import { z } from "zod";
import {
  a2uiWelcomeFormSchema,
  type A2UIWelcomeForm,
  type A2UIWelcomeSurface
} from "./a2ui.js";

export const welcomeChatChannels = {
  load: "welcome-chat:load",
  enterHome: "welcome-chat:enter-home",
  leave: "welcome-chat:leave",
  save: "welcome-chat:save",
  send: "welcome-chat:send",
  requestStarted: "welcome-chat:request-started",
  clear: "welcome-chat:clear",
  cancel: "welcome-chat:cancel",
  discardProposal: "welcome-chat:discard-proposal",
  continueProposal: "welcome-chat:continue-proposal",
  retireProposal: "welcome-chat:retire-proposal",
  beginCreation: "welcome-chat:begin-creation",
  createProject: "welcome-chat:create-project",
  retryCreation: "welcome-chat:retry-creation"
} as const;

export const welcomeProjectSetupResponseSchema = z.object({
  message: z.string().max(16_000),
  a2uiMessages: z.array(z.string().max(64 * 1024))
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
  projectDescription: z.string().max(12_000),
  a2uiForm: a2uiWelcomeFormSchema.optional(),
  proposalMessageId: z.string().min(1).max(128).optional(),
  creationAttempt: z.object({
    creationId: z.string().uuid(),
    projectId: z.string().uuid(),
    projectName: z.string().max(120).refine((value) => value.trim().length > 0),
    projectDescription: z.string().max(12_000).refine((value) => value.trim().length > 0),
    recoveryDirectory: z.string().min(1).max(32_767).optional()
  }).strict().optional()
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
  surface?: A2UIWelcomeSurface;
  creationIntentId?: string;
}

export type WelcomeProjectSetupForm = A2UIWelcomeForm;

export interface WelcomeProjectSetupContinuation {
  creationIntentId: string;
  messageId: string;
  surface?: A2UIWelcomeSurface;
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

export interface WelcomeSetupTurn {
  role: WelcomeChatMessage["role"];
  text: string;
}

const maxSetupHistoryTurns = 40;
const maxSetupHistoryCharacters = 48_000;

// Returns earlier completed turns, oldest first. When a bound applies, the newest turns are kept.
// Pending, failed, interrupted, and not-sent messages are excluded.
export function welcomeSetupHistory(messages: readonly WelcomeChatMessage[]): WelcomeSetupTurn[] {
  const turns: WelcomeSetupTurn[] = [];
  let characters = 0;
  for (let index = messages.length - 1; index >= 0 && turns.length < maxSetupHistoryTurns; index -= 1) {
    const message = messages[index]!;
    if (message.outcome !== "sent" || !message.text.trim()) continue;
    characters += message.text.length;
    if (characters > maxSetupHistoryCharacters) break;
    turns.unshift({ role: message.role, text: message.text });
  }
  return turns;
}

export function welcomeSetupPrompt(message: string, history: readonly WelcomeSetupTurn[]): string {
  return JSON.stringify(history.length
    ? { history: history.map(({ role, text }) => ({ role, text })), message }
    : { message });
}
