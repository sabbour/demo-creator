import React, { type ReactElement } from "react";
import {
  Button, Input, Menu, MenuTrigger, MenuPopover, MenuList, MenuItem,
  MenuItemRadio, MenuGroup, MenuGroupHeader
} from "@fluentui/react-components";
import type { ModelChoice } from "../shared/ipc.js";
import { ProviderIcon } from "./provider-icons.js";

export interface ComposerSettingsState {
  models: ModelChoice[];
  modelId: string;
  effort: string;
  disabled: boolean;
  onModel(value: string): void;
  onEffort(value: string): void;
}

const h = React.createElement;
const menu = (
  props: Omit<React.ComponentProps<typeof Menu>, "children"> & { key?: string },
  trigger: ReactElement,
  popup: ReactElement
): ReactElement => h(Menu, { ...props, children: [trigger, popup] });

export function ComposerSettings({ state }: { state: ComposerSettingsState }): ReactElement {
  const [query, setQuery] = React.useState("");
  const model = state.models.find((item) => item.id === state.modelId);
  const effort = state.effort || model?.defaultReasoningEffort || "Default";
  const effortLabel = effort.charAt(0).toUpperCase() + effort.slice(1);
  const trigger = (id: string, label: string) => h(MenuTrigger, { disableButtonEnhancement: true },
    h(Button, { id, appearance: "transparent", size: "small", className: "composer-text-trigger",
      disabled: state.disabled, title: id === "chat-model-trigger" ? label : undefined,
      "aria-label": id === "chat-mode-trigger" ? "Choose mode" : "Model settings" },
      h("span", { className: "composer-trigger-label" }, label)));
  const mode = menu({ positioning: { position: "above", align: "start" } },
    trigger("chat-mode-trigger", "Interactive"),
    h(MenuPopover, { className: "composer-menu mode-menu" },
      h(MenuList, { checkedValues: { mode: ["interactive"] }, "aria-label": "Mode" },
        h(MenuGroupHeader, null, "Mode"),
        ...[
          ["interactive", "Interactive", "Review changes before applying."],
          ["plan", "Plan", "Unavailable: no candidate output."],
          ["autopilot", "Autopilot", "Unavailable: no multi-step execution."]
        ].map(([value, name, subtitle]) => h(MenuItemRadio, {
          key: value, name: "mode", value: value!, disabled: value !== "interactive"
        }, h("span", { className: "composer-menu-item-copy" },
          h("span", null, name), h("span", { className: "composer-menu-subtitle" }, subtitle))))
      )));
  const models = state.models.filter((item) =>
    `${item.id} ${item.name} ${item.vendorGroup}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
  const settings = menu({
    positioning: { position: "above", align: "start" },
    onOpenChange: (_event, data) => { if (!data.open) setQuery(""); }
  },
  trigger("chat-model-trigger", model ? `${model.name}${model.supportsReasoningEffort ? ` · ${effortLabel}` : ""}` : "Choose model"),
  h(MenuPopover, { className: "composer-menu settings-menu" },
    h(MenuList, { "aria-label": "Model settings" },
      menu({ positioning: { position: "after", align: "end", fallbackPositions: ["before"] } },
        h(MenuTrigger, { disableButtonEnhancement: true },
          h(MenuItem, { secondaryContent: model?.name ?? "Choose model", "aria-label": "Choose model" }, "Model")),
        h(MenuPopover, { className: "composer-menu model-menu" },
          h(Input, {
            id: "composer-model-search", appearance: "underline", placeholder: "Search models",
            "aria-label": "Search models", value: query,
            onChange: (_event, data) => setQuery(data.value),
            onKeyDown: (event) => {
              if (!["Escape", "Tab", "ArrowDown", "ArrowUp"].includes(event.key)) event.stopPropagation();
            }
          }),
          h(MenuList, { checkedValues: { model: [state.modelId] }, "aria-label": "Available models" },
            ...["Anthropic", "OpenAI", "Google", "xAI", "Microsoft", "Other"].flatMap(vendor => {
              const choices = models.filter(item => item.vendorGroup === vendor)
                .sort((a, b) => a.name.localeCompare(b.name));
              return choices.length ? [h(MenuGroup, { key: vendor },
                h(MenuGroupHeader, null, vendor),
                ...choices.map(item => h(MenuItemRadio, {
                  key: item.id, name: "model", value: item.id,
                  icon: h(ProviderIcon, { modelId: item.id }),
                  onClick: () => state.onModel(item.id)
                }, item.name)))] : [];
            }),
            ...(!models.length ? [h(MenuItem, { key: "empty", disabled: true }, "No matching models")] : [])
          ))),
      ...(model?.supportsReasoningEffort && model.supportedReasoningEfforts.length ? [
        menu({ key: "effort", positioning: { position: "after", align: "end" } },
          h(MenuTrigger, { disableButtonEnhancement: true },
            h(MenuItem, { secondaryContent: effortLabel, "aria-label": "Reasoning effort" }, "Effort")),
          h(MenuPopover, { className: "composer-menu effort-menu" },
            h(MenuList, { checkedValues: { effort: [state.effort] }, "aria-label": "Reasoning effort" },
              ...["", ...model.supportedReasoningEfforts].map((value) => h(MenuItemRadio, {
                key: value, name: "effort", value, id: `composer-effort-${value || "default"}`, onClick: () => state.onEffort(value)
              }, value ? value.charAt(0).toUpperCase() + value.slice(1) : "Default")))))
      ] : []),
      ...(model?.maxContextWindowTokens ? [
        h("div", { key: "context", className: "composer-context-readonly",
          "aria-label": `Context window: ${model.maxContextWindowTokens.toLocaleString()} tokens. Fixed by this model.` },
          h("span", null, "Context window"), h("span", null, `${model.maxContextWindowTokens.toLocaleString()} tokens`))
      ] : [])
    )));
  return h("div", { className: "composer-settings-controls" }, mode, settings);
}
