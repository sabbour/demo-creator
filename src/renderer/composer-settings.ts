import React, { type ReactElement } from "react";
import {
  Button, Input, Menu, MenuTrigger, MenuPopover, MenuList, MenuItem,
  Spinner,
  MenuItemRadio, MenuGroup, MenuGroupHeader, MenuDivider
} from "@fluentui/react-components";
import type { ModelChoice } from "../shared/ipc.js";
import type { PackChatExecutionMode } from "../shared/pack-chat.js";
import { ProviderIcon } from "./provider-icons.js";

export interface ComposerToolPermissionsState {
  allSitesEnabled: boolean;
  allSitesBusy: boolean;
  allSitesError: string | null;
  onAllSitesChange(enabled: boolean): void;
}

export interface ComposerPackControlsState {
  mode: PackChatExecutionMode;
  onMode(mode: PackChatExecutionMode): void;
}

export interface ComposerBrowserDriverState {
  models: ModelChoice[];
  modelId: string;
  onModel(value: string): void;
}

export interface ComposerSettingsState {
  models: ModelChoice[];
  modelId: string;
  effort: string;
  disabled: boolean;
  busy?: boolean;
  onModel(value: string): void;
  onEffort(value: string): void;
  packControls?: ComposerPackControlsState;
  browserDriver?: ComposerBrowserDriverState;
  toolPermissions?: ComposerToolPermissionsState;
  onMenuOpenChange?(token: object, open: boolean): void | Promise<void>;
}

export function modelPicker(
  state: ComposerSettingsState,
  options: { id: string; label: string; compact?: boolean } = {
    id: "chat-model-picker",
    label: "Choose model",
  },
): ReactElement {
  const [query, setQuery] = React.useState("");
  const selected = state.models.find((model) => model.id === state.modelId);
  return h(Menu, {
    positioning: {
      position: "below",
      fallbackPositions: ["above"],
      autoSize: true,
    },
    children: [
      h(MenuTrigger, { key: "trigger", disableButtonEnhancement: true },
        h(Button, {
          id: options.id,
          appearance: options.compact ? "transparent" : "secondary",
          size: "small",
          disabled: state.disabled,
          "aria-label": options.label,
        }, selected?.name ?? options.label)),
      h(MenuPopover, { key: "popover", className: "composer-menu model-menu" },
        h(ModelChoiceList, {
          id: `${options.id}-search`,
          models: state.models,
          selectedId: state.modelId,
          query,
          onQuery: setQuery,
          onSelect: state.onModel,
        })),
    ],
  });
}

export function ModelChoiceList({
  id,
  models,
  selectedId,
  query,
  onQuery,
  onSelect,
}: {
  id: string;
  models: readonly ModelChoice[];
  selectedId: string;
  query: string;
  onQuery(value: string): void;
  onSelect(value: string): void;
}): ReactElement {
  const choices = models.filter((item) =>
    `${item.id} ${item.name} ${item.vendorGroup}`.toLocaleLowerCase()
      .includes(query.toLocaleLowerCase()));
  return h(React.Fragment, null,
    h(Input, {
      id, appearance: "underline", placeholder: "Search models",
      "aria-label": "Search models", value: query,
      onChange: (_event, data) => onQuery(data.value),
    }),
    h(MenuList, { checkedValues: { model: [selectedId] }, "aria-label": "Available models" },
      ...orderedModelGroups(choices).map(({ name, choices: grouped }) =>
        h(MenuGroup, { key: name },
          h(MenuGroupHeader, null, name),
          ...grouped.map((item) => h(MenuItemRadio, {
            key: item.id, name: "model", value: item.id,
            icon: h(ProviderIcon, { modelId: item.id }),
            disabled: Boolean((item as SelectableModelChoice).unavailableReason),
            ...(item.unavailableReason ? { secondaryContent: item.unavailableReason } : {}),
            onClick: () => onSelect(item.id),
          }, h("span", null, item.name,
            item.unavailableReason
              ? h("span", { className: "composer-menu-subtitle" }, item.unavailableReason)
              : null))))),
      ...(!choices.length ? [h(MenuItem, { key: "empty", disabled: true }, "No matching models")] : []),
    ));
}

const h = React.createElement;
type SelectableModelChoice = ModelChoice & {
  customVendorGroup?: string;
  unavailableReason?: string;
};

export function orderedModelGroups(models: readonly ModelChoice[]): Array<{
  name: string;
  choices: SelectableModelChoice[];
}> {
  const standard = ["Anthropic", "OpenAI", "Google", "xAI", "Microsoft", "Other"];
  const groups = new Map<string, SelectableModelChoice[]>();
  for (const model of models as readonly SelectableModelChoice[]) {
    const name = model.customVendorGroup ?? model.vendorGroup;
    groups.set(name, [...(groups.get(name) ?? []), model]);
  }
  return [...standard.filter((name) => groups.has(name)),
    ...[...groups.keys()].filter((name) => !standard.includes(name)).sort()]
    .map((name) => ({ name, choices: groups.get(name)!.sort((a, b) => a.name.localeCompare(b.name)) }));
}

export function ComposerToolPermissionItems({
  state,
  toolPermissions,
}: {
  state: Pick<ComposerSettingsState, "disabled">;
  toolPermissions: ComposerToolPermissionsState;
}): ReactElement {
  return h(React.Fragment, null,
    h(MenuItemRadio, {
      key: "ask-per-site",
      id: "pack-browser-access-per-site",
      name: "packBrowserAccess",
      value: "ask-per-site",
      disabled: toolPermissions.allSitesBusy,
      onClick: () => toolPermissions.onAllSitesChange(false),
    }, h("span", { className: "composer-menu-item-copy" },
      h("span", null, "Ask before running (default)"),
      h("span", { className: "composer-menu-subtitle" },
        "Approve tools and websites per request."))),
    h(MenuItemRadio, {
      key: "approve-all",
      id: "pack-browser-access-all-sites",
      name: "packBrowserAccess",
      value: "approve-all",
      disabled: state.disabled || toolPermissions.allSitesBusy,
      onClick: () => {
        if (!state.disabled) toolPermissions.onAllSitesChange(true);
      },
    }, h("span", { className: "composer-menu-item-copy" },
      h("span", null, "Allow all"),
      h("span", { className: "composer-menu-subtitle" },
        "Allow tool approvals (fetch links, open links, clipboard, apply changes) and Pack browser access to all websites across sessions until turned off. Uses your browser's signed-in sessions (Windows SSO and cookies)."))),
    h("div", { className: "composer-context-readonly" },
      "Keeps URL, redirect, frame, download, credential-field, takeover, rights declaration, and publishing approvals active."),
    ...(toolPermissions.allSitesError ? [
      h("div", { key: "error", className: "composer-menu-error", role: "alert" },
        toolPermissions.allSitesError),
    ] : []));
}

function OverlayMenu({
  state,
  trigger,
  popup,
  onOpenChange,
  ...props
}: Omit<React.ComponentProps<typeof Menu>, "children" | "onOpenChange" | "open"> & {
  state: ComposerSettingsState;
  trigger: ReactElement;
  popup: ReactElement;
  onOpenChange?: React.ComponentProps<typeof Menu>["onOpenChange"];
}): ReactElement {
  const token = React.useRef<object>({});
  const sequence = React.useRef(0);
  const mounted = React.useRef(true);
  const [open, setOpen] = React.useState(false);
  React.useEffect(() => () => {
    mounted.current = false;
    sequence.current++;
    void state.onMenuOpenChange?.(token.current, false);
  }, []);
  return h(Menu, {
    ...props,
    open,
    onOpenChange: (event, data) => {
      const nextSequence = ++sequence.current;
      onOpenChange?.(event, data);
      if (!data.open) {
        setOpen(false);
        void state.onMenuOpenChange?.(token.current, false);
        return;
      }
      void Promise.resolve(state.onMenuOpenChange?.(token.current, true)).then(() => {
        if (mounted.current && sequence.current === nextSequence) setOpen(true);
      }).catch(() => {
        if (mounted.current && sequence.current === nextSequence) setOpen(false);
      });
    },
    children: [trigger, popup]
  });
}

export function ComposerModeMenuList({
  state,
  packControls,
  toolPermissions,
}: {
  state: Pick<ComposerSettingsState, "disabled">;
  packControls?: ComposerPackControlsState;
  toolPermissions?: ComposerToolPermissionsState;
}): ReactElement {
  const activeMode = packControls?.mode ?? "interactive";
  const modeItems: Array<[string, string, string, boolean]> = packControls
    ? [
        ["interactive", "Interactive", "Step-by-step collaboration", false],
        ["plan", "Plan", "Plan first, execute when ready", false],
        ["autopilot", "Autopilot", "End-to-end execution without interruption", false],
      ]
    : [
        ["interactive", "Interactive", "Step-by-step collaboration", false],
        ["plan", "Plan", "Unavailable: no candidate output.", true],
        ["autopilot", "Autopilot", "Unavailable: no multi-step execution.", true],
      ];
  return h(MenuList, {
    checkedValues: {
      mode: [activeMode],
      packBrowserAccess: [toolPermissions?.allSitesEnabled ? "approve-all" : "ask-per-site"],
    },
    "aria-label": "Mode and tool permissions",
  },
  h(MenuGroupHeader, null, "Mode"),
  ...modeItems.map(([value, name, subtitle, disabled]) => h(MenuItemRadio, {
    key: value,
    id: `chat-mode-${value}`,
    name: "mode",
    value,
    disabled: disabled || state.disabled,
    onClick: () => {
      if (!disabled && !state.disabled && packControls) {
        packControls.onMode(value as PackChatExecutionMode);
      }
    },
  }, h("span", { className: "composer-menu-item-copy" },
    h("span", null, name), h("span", { className: "composer-menu-subtitle" }, subtitle)))),
  ...(toolPermissions ? [
    h(MenuDivider, { key: "pack-permissions-divider" }),
    h(MenuGroupHeader, { key: "pack-permissions-heading" }, "Tool permissions"),
    h(ComposerToolPermissionItems, { state, toolPermissions }),
  ] : []));
}

export function ComposerSettings({ state }: { state: ComposerSettingsState }): ReactElement {
  const [query, setQuery] = React.useState("");
  const menu = (
    props: Omit<React.ComponentProps<typeof Menu>, "children" | "open"> & { key?: string },
    trigger: ReactElement,
    popup: ReactElement
  ): ReactElement => h(OverlayMenu, { ...props, state, trigger, popup });
  const model = state.models.find((item) => item.id === state.modelId);
  const effort = state.effort || model?.defaultReasoningEffort || "Default";
  const effortLabel = effort.charAt(0).toUpperCase() + effort.slice(1);
  const trigger = (id: string, label: string) => h(MenuTrigger, { disableButtonEnhancement: true },
    h(Button, { id, appearance: "transparent", size: "small", className: "composer-text-trigger",
      disabled: state.disabled, title: id === "chat-model-trigger" ? label : undefined,
      "aria-label": id === "chat-mode-trigger" ? "Choose mode" : "Model settings",
      "aria-busy": id === "chat-model-trigger" && state.busy ? "true" : undefined },
      id === "chat-model-trigger" && state.busy
        ? h(Spinner, { size: "extra-tiny", "aria-hidden": true })
        : id === "chat-model-trigger" && model
          ? h(ProviderIcon, { modelId: model.id })
          : null,
      h("span", { className: "composer-trigger-label" }, label)));
  const packControls = state.packControls;
  const browserDriver = state.browserDriver;
  const toolPermissions = state.toolPermissions;
  const activeMode = packControls?.mode ?? "interactive";
  const activeModeLabel = activeMode === "plan" ? "Plan"
    : activeMode === "autopilot" ? "Autopilot"
      : "Interactive";
  const modeLabel = toolPermissions?.allSitesEnabled
    ? `${activeModeLabel} · Allow all`
    : activeModeLabel;
  const modeTrigger = h(MenuTrigger, { disableButtonEnhancement: true },
    h(Button, {
      id: "chat-mode-trigger",
      appearance: "transparent",
      size: "small",
      className: toolPermissions?.allSitesEnabled
        ? "composer-text-trigger composer-text-trigger-active"
        : "composer-text-trigger",
      disabled: state.disabled && !toolPermissions?.allSitesEnabled,
      title: toolPermissions?.allSitesEnabled
        ? `${activeModeLabel} · Allow all: Tool approvals and Pack browser site access are allowed across sessions until turned off.`
        : activeModeLabel,
      "aria-label": toolPermissions
        ? `Mode: ${activeModeLabel}. Tool permissions: ${toolPermissions.allSitesEnabled ? "Allow all" : "Ask before running"}`
        : "Choose mode",
    }, h("span", { className: "composer-trigger-label" }, modeLabel)));
  const mode = menu({ positioning: { position: "above", align: "start" } },
    modeTrigger,
    h(MenuPopover, { className: "composer-menu mode-menu" },
      h(ComposerModeMenuList, {
        state,
        ...(packControls ? { packControls } : {}),
        ...(toolPermissions ? { toolPermissions } : {}),
      })));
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
          h(ModelChoiceList, {
            id: "composer-model-search",
            models: state.models,
            selectedId: state.modelId,
            query,
            onQuery: setQuery,
            onSelect: state.onModel,
          }))),
      ...(browserDriver ? [
        menu({ key: "browser-driver", positioning: { position: "after", align: "end" } },
          h(MenuTrigger, { disableButtonEnhancement: true },
            h(MenuItem, {
              secondaryContent: browserDriver.models.find(item => item.id === browserDriver.modelId)?.name ??
                "Standard",
              "aria-label": "Choose Browser driver",
            }, "Browser driver")),
          h(MenuPopover, { className: "composer-menu model-menu" },
            h(ModelChoiceList, {
              id: "composer-browser-driver-search",
              models: browserDriver.models,
              selectedId: browserDriver.modelId,
              query,
              onQuery: setQuery,
              onSelect: browserDriver.onModel,
            }))),
      ] : []),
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
