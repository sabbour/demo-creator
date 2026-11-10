import type { ChatModelPreference } from "../shared/app-settings.js";
import type { ModelChoice } from "../shared/ipc.js";

export function restoreChatModelSelection(
  models: readonly ModelChoice[],
  current: ChatModelPreference,
  saved: ChatModelPreference | null,
  selectionIsExplicit: boolean
): ChatModelPreference {
  const desired = !selectionIsExplicit && saved && models.some(model => model.id === saved.modelId)
    ? saved : current;
  const model = models.find(item => item.id === desired.modelId);
  if (!model) return { modelId: models[0]?.id ?? "", reasoningEffort: "" };
  return {
    modelId: model.id,
    reasoningEffort: model.supportedReasoningEfforts.includes(desired.reasoningEffort) ? desired.reasoningEffort : ""
  };
}
