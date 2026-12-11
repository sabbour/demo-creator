import type { ChatModelPreference } from "../shared/app-settings.js";
import type { ModelChoice } from "../shared/ipc.js";

/**
 * The model that the app selects when the author has no valid saved choice. The author chose
 * GPT-6.2-Sol on 2026-11-27 for Pack and Chat agents; another OpenAI model is next.
 */
export const preferredDefaultModelIds = ["gpt-6.2-sol"] as const;

export function defaultChatModelId(models: readonly ModelChoice[]): string {
  for (const id of preferredDefaultModelIds) {
    if (models.some((model) => model.id === id)) return id;
  }
  return models.find((model) => model.vendorGroup === "OpenAI")?.id ?? models[0]?.id ?? "";
}

export function restoreChatModelSelection(
  models: readonly ModelChoice[],
  current: ChatModelPreference,
  saved: ChatModelPreference | null,
  selectionIsExplicit: boolean
): ChatModelPreference {
  const desired = !selectionIsExplicit && saved && models.some(model => model.id === saved.modelId)
    ? saved : current;
  const model = models.find(item => item.id === desired.modelId);
  if (!model || (model as ModelChoice & { unavailableReason?: string }).unavailableReason) {
    return {
      modelId: defaultChatModelId(models.filter(item =>
        !(item as ModelChoice & { unavailableReason?: string }).unavailableReason)),
      reasoningEffort: "",
    };
  }
  return {
    modelId: model.id,
    reasoningEffort: model.supportedReasoningEfforts.includes(desired.reasoningEffort) ? desired.reasoningEffort : ""
  };
}

export function missingCustomModelNotice(
  saved: ChatModelPreference | null,
  restored: ChatModelPreference,
): string | null {
  return saved && saved.modelId.includes("/") && saved.modelId !== restored.modelId
    ? "The saved custom model endpoint, model, or key is unavailable. The eligible Copilot default is selected."
    : null;
}

export type DefaultModelRole = "chat" | "browser" | "director-worker";

export interface DefaultModelPreferences {
  chat?: string | undefined;
  browser?: string | undefined;
  "director-worker"?: string | undefined;
}

export function resolveRoleDefault(
  role: DefaultModelRole,
  preferences: DefaultModelPreferences,
  models: readonly ModelChoice[],
): { modelId: string; fallback: boolean } {
  const saved = preferences[role];
  if (saved && models.some((model) =>
    model.id === saved &&
    !(model as ModelChoice & { unavailableReason?: string }).unavailableReason)) {
    return { modelId: saved, fallback: false };
  }
  return {
    modelId: defaultChatModelId(models.filter((model) =>
      !(model as ModelChoice & { unavailableReason?: string }).unavailableReason)),
    fallback: Boolean(saved),
  };
}
