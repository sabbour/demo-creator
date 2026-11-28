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
  if (!model) return { modelId: defaultChatModelId(models), reasoningEffort: "" };
  return {
    modelId: model.id,
    reasoningEffort: model.supportedReasoningEfforts.includes(desired.reasoningEffort) ? desired.reasoningEffort : ""
  };
}
