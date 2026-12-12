import {
  createFluentDropdown,
  fluentButton,
  fluentField,
  fluentInput,
  fluentResourceError,
} from "./fluent.js";
import { settingsRow, settingsSection } from "./settings-layout.js";
import React, { type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import type { ModelChoice } from "../shared/ipc.js";
import { modelPicker, type ComposerSettingsState } from "./composer-settings.js";
import type { CustomModelEndpoint, CustomModelEntry } from "../shared/app-settings.js";

export interface RendererCustomModel {
  id: string;
  displayName: string;
  wireModel: string;
  modelId?: string;
  testStatus?: string;
}

export interface RendererCustomEndpoint {
  id: string;
  name: string;
  providerType: "openai" | "azure" | "anthropic";
  baseUrl: string;
  keySaved: boolean;
  models: RendererCustomModel[];
  raw: CustomModelEndpoint;
}

export interface CustomModelSettingsApi {
  list(): Promise<RendererCustomEndpoint[]>;
  save(endpoint: RendererCustomEndpoint, draftKey?: string): Promise<void>;
  remove(endpointId: string): Promise<void>;
  test(endpointId: string, modelId: string, draftKey?: string): Promise<string>;
  decision?: {
    load(): Promise<{
      endpoint: string;
      deployment: string;
      keySaved: boolean;
    } | null>;
    save(endpoint: string, deployment: string, draftKey?: string): Promise<{ keySaved: boolean }>;
    test(endpoint: string, deployment: string, draftKey?: string): Promise<string>;
  };
  setDefaultModel?(role: string, modelId: string): Promise<void>;
}

export type DefaultModelRole = "chat" | "browser" | "director-worker";
export const copilotSettingsSearchTerms =
  "custom model byok endpoint default models browser driver decision director worker";

export interface CustomEndpointModelDraft {
  key: string;
  sourceId: string;
  id: string;
  label: string;
  deployment: string;
  modelId: string;
}

export interface CustomEndpointDraft {
  id: string;
  name: string;
  providerType: RendererCustomEndpoint["providerType"];
  baseUrl: string;
  apiKey: string;
  models: CustomEndpointModelDraft[];
  original: RendererCustomEndpoint | null;
}

export interface CustomEndpointFormValues {
  name: string;
  baseUrl: string;
  apiKey: string;
  models: Array<Pick<CustomEndpointModelDraft,
    "key" | "id" | "label" | "deployment" | "modelId">>;
}

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : "The endpoint could not be saved.";

function newModelDraft(): CustomEndpointModelDraft {
  return {
    key: crypto.randomUUID(),
    sourceId: "",
    id: "",
    label: "",
    deployment: "",
    modelId: "",
  };
}

function endpointDraft(endpoint: RendererCustomEndpoint | null): CustomEndpointDraft {
  return {
    id: endpoint?.id ?? crypto.randomUUID(),
    name: endpoint?.name ?? "",
    providerType: endpoint?.providerType ?? "openai",
    baseUrl: endpoint?.baseUrl ?? "",
    apiKey: "",
    models: endpoint
      ? endpoint.raw.models.map(model => ({
          key: crypto.randomUUID(),
          sourceId: model.id,
          id: model.id,
          label: model.label,
          deployment: model.deployment,
          modelId: model.modelId ?? "",
        }))
      : [newModelDraft()],
    original: endpoint,
  };
}

function endpointFromDraft(draft: CustomEndpointDraft): RendererCustomEndpoint {
  const name = draft.name.trim();
  const baseUrl = draft.baseUrl.trim();
  if (!name) throw new Error("Enter an endpoint name.");
  if (!baseUrl) throw new Error("Enter an endpoint URL.");
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(baseUrl);
  } catch {
    throw new Error("Enter a valid HTTPS endpoint URL.");
  }
  if (parsedUrl.protocol !== "https:") throw new Error("The endpoint URL must use HTTPS.");
  if (draft.models.length === 0) throw new Error("Add at least one model.");

  const seenIds = new Set<string>();
  const models = draft.models.map((model, index): CustomModelEntry => {
    const id = model.id.trim();
    const label = model.label.trim();
    const deployment = model.deployment.trim();
    const modelId = model.modelId.trim();
    if (!id) throw new Error(`Enter an ID for model ${index + 1}.`);
    if (!label) throw new Error(`Enter a display name for model ${index + 1}.`);
    if (!deployment) throw new Error(`Enter a service model or deployment for model ${index + 1}.`);
    if (seenIds.has(id)) throw new Error(`Model ID "${id}" is used more than once in this endpoint.`);
    seenIds.add(id);
    const existing = draft.original?.raw.models.find(item => item.id === model.sourceId);
    const capabilities = existing?.capabilities ?? {
      structuredOutput: true,
      toolCalling: true,
      vision: { enabled: false },
      reasoningEfforts: [],
    };
    const needsBaseModel = capabilities.structuredOutput ||
      capabilities.toolCalling ||
      capabilities.reasoningEfforts.length > 0;
    if (needsBaseModel && !modelId) {
      throw new Error(`Enter a supported base model ID for model ${index + 1}.`);
    }
    if (existing) {
      const next = { ...existing, id, label, deployment };
      if (modelId) next.modelId = modelId;
      else delete next.modelId;
      return next;
    }
    return {
          id,
          label,
          deployment,
          ...(modelId ? { modelId } : {}),
          capabilities: {
            structuredOutput: true,
            toolCalling: true,
            vision: { enabled: false },
            reasoningEfforts: [],
          },
          limits: {
            maxPromptTokens: 100_000,
            maxContextWindowTokens: 128_000,
            maxOutputTokens: 16_000,
          },
        };
  });
  const raw: CustomModelEndpoint = {
    ...(draft.original?.raw ?? {}),
    id: draft.id,
    name,
    type: draft.providerType,
    ...(draft.providerType !== "anthropic" ? {
      wireApi: draft.original?.providerType === draft.providerType
        ? draft.original.raw.wireApi ?? "responses"
        : "responses",
    } : {}),
    baseUrl,
    auth: "apiKey",
    models,
  };
  if (draft.providerType === "anthropic") delete raw.wireApi;
  return {
    id: draft.id,
    name,
    providerType: draft.providerType,
    baseUrl,
    keySaved: draft.original?.keySaved ?? false,
    models: models.map(model => ({
      id: model.id,
      displayName: model.label,
      wireModel: model.deployment,
      ...(model.modelId ? { modelId: model.modelId } : {}),
    })),
    raw,
  };
}

export class CustomEndpointSettingsController {
  endpoints: RendererCustomEndpoint[] = [];
  draft: CustomEndpointDraft | null = null;
  pendingRemoveId: string | null = null;
  error = "";

  constructor(private readonly api: CustomModelSettingsApi) {}

  async refresh(): Promise<void> {
    this.endpoints = await this.api.list();
  }

  add(): void {
    this.draft = endpointDraft(null);
    this.pendingRemoveId = null;
    this.error = "";
  }

  edit(endpoint: RendererCustomEndpoint): void {
    this.draft = endpointDraft(endpoint);
    this.pendingRemoveId = null;
    this.error = "";
  }

  cancel(): void {
    if (this.draft) this.draft.apiKey = "";
    this.draft = null;
    this.error = "";
  }

  addModel(): void {
    this.draft?.models.push(newModelDraft());
  }

  removeModel(key: string): void {
    if (!this.draft || this.draft.models.length <= 1) return;
    this.draft.models = this.draft.models.filter(model => model.key !== key);
  }

  captureForm(values: CustomEndpointFormValues): void {
    if (!this.draft) return;
    this.draft.name = values.name;
    this.draft.baseUrl = values.baseUrl;
    this.draft.apiKey = values.apiKey;
    const byKey = new Map(values.models.map(model => [model.key, model]));
    for (const model of this.draft.models) {
      const captured = byKey.get(model.key);
      if (!captured) continue;
      model.id = captured.id;
      model.label = captured.label;
      model.deployment = captured.deployment;
      model.modelId = captured.modelId;
    }
  }

  requestRemove(endpointId: string): void {
    this.pendingRemoveId = endpointId;
  }

  cancelRemove(): void {
    this.pendingRemoveId = null;
  }

  async remove(endpointId: string): Promise<void> {
    await this.api.remove(endpointId);
    if (this.draft?.id === endpointId) this.cancel();
    this.pendingRemoveId = null;
    await this.refresh();
  }

  async save(): Promise<boolean> {
    if (!this.draft) return false;
    this.error = "";
    try {
      const endpoint = endpointFromDraft(this.draft);
      await this.api.save(endpoint, this.draft.apiKey || undefined);
      this.draft.apiKey = "";
      this.draft = null;
      await this.refresh();
      return true;
    } catch (error) {
      this.error = errorText(error);
      return false;
    }
  }

  dispose(): void {
    this.cancel();
    this.pendingRemoveId = null;
  }
}

export function DefaultModelsSettings({
  models,
  defaults,
  decisionReady,
  onChange,
}: {
  models: ModelChoice[];
  defaults: Record<DefaultModelRole, string>;
  decisionReady?: boolean;
  onChange(role: DefaultModelRole, modelId: string): void;
}): ReactElement {
  const roles: Array<[DefaultModelRole, string, string]> = [
    ["chat", "Chat", "Pack Chat and Chief Director chats"],
    ["browser", "Browser driver", "Pack browser steps"],
    ["director-worker", "Director workers", "Chief Director worker sessions"],
  ];
  const browserModels: ModelChoice[] = [
    {
      id: "standard",
      name: "Selected chat model",
      vendorGroup: "Other",
      supportsReasoningEffort: false,
      supportedReasoningEfforts: [],
    },
    {
      id: "decision-1",
      name: "Microsoft Foundry Decision-1",
      vendorGroup: "Microsoft",
      supportsReasoningEffort: false,
      supportedReasoningEfforts: [],
      ...(!decisionReady ? { unavailableReason: "Configure and save a Decision-1 connection first." } : {}),
    },
    ...models,
  ];
  return React.createElement(
    "section",
    { className: "panel-section settings-subsection", "aria-label": "Default models" },
    React.createElement("h3", null, "Default models"),
    React.createElement("p", { className: "section-description" },
      "New sessions start with these models. A chat selection can override the default for that session."),
    ...roles.map(([role, label, description]) => {
      const state: ComposerSettingsState = {
        models: role === "browser" ? browserModels : models,
        modelId: defaults[role],
        effort: "",
        disabled: false,
        onModel: (modelId) => onChange(role, modelId),
        onEffort: () => {},
      };
      return React.createElement("div", { key: role, className: "settings-connection-row" },
        React.createElement("div", { className: "settings-connection-copy" },
          React.createElement("h4", { className: "settings-row-label" }, label),
          React.createElement("p", { className: "settings-row-description" }, description)),
        React.createElement("div", { className: "settings-row-control" },
          modelPicker(state, { id: `default-model-${role}`, label: `${label} model` })));
    }),
  );
}

export function mountDefaultModelsSettings(
  host: HTMLElement,
  getState: () => Parameters<typeof DefaultModelsSettings>[0],
): { refresh(): void; dispose(): void } {
  const root = createRoot(host);
  const refresh = () => root.render(React.createElement(DefaultModelsSettings, getState()));
  refresh();
  return { refresh, dispose: () => root.unmount() };
}

export function customModelSettings(api: CustomModelSettingsApi): {
  host: HTMLElement;
  refresh(): Promise<void>;
  dispose(): void;
} {
  const host = document.createElement("section");
  host.id = "custom-model-settings";
  host.className = "settings-results";
  host.setAttribute("aria-label", "Custom models");
  const controller = new CustomEndpointSettingsController(api);
  let busy = false;
  let actionError = "";
  let status = "";
  let decisionEndpoint = "";
  let decisionDeployment = "";
  let decisionKeySaved = false;

  const run = async (action: () => Promise<void>, errorTarget: "custom" | "decision" = "custom") => {
    if (busy) return;
    busy = true;
    render();
    try {
      await action();
    } catch (error) {
      const message = errorText(error);
      if (errorTarget === "custom") actionError = message;
      else status = message;
    } finally {
      busy = false;
      render();
    }
  };
  const button = (
    label: string,
    action: () => Promise<void>,
    options: { primary?: boolean; errorTarget?: "custom" | "decision" } = {},
  ) => fluentButton(label, {
    disabled: busy,
    ...(options.primary ? { appearance: "primary" as const } : {}),
    onClick: () => void run(action, options.errorTarget),
  });
  const inputValue = (element: HTMLElement): string =>
    element.querySelector<HTMLInputElement>("input")?.value.trim() ?? "";
  const onInput = (element: HTMLElement, update: (value: string) => void) => {
    element.addEventListener("input", () => {
      update(element.querySelector<HTMLInputElement>("input")?.value ?? "");
    });
  };

  const renderEndpointForm = (custom: HTMLElement): void => {
    const draft = controller.draft;
    if (!draft) return;
    const form = document.createElement("form");
    form.className = "custom-model-endpoint-form";
    form.noValidate = true;
    form.setAttribute("aria-label", draft.original ? `Edit ${draft.original.name}` : "Add custom endpoint");
    const heading = document.createElement("h4");
    heading.textContent = draft.original ? "Edit endpoint" : "Add endpoint";
    form.append(heading);

    const nameInput = fluentInput({
      id: "custom-endpoint-name",
      value: draft.name,
      placeholder: "Production models",
      disabled: busy,
    });
    const providerInput = createFluentDropdown([
      { value: "openai", label: "OpenAI-compatible" },
      { value: "azure", label: "Azure OpenAI" },
      { value: "anthropic", label: "Anthropic" },
    ], draft.providerType, value => {
      draft.providerType = value as RendererCustomEndpoint["providerType"];
    }, "Provider type");
    providerInput.disabled = busy;
    providerInput.id = "custom-endpoint-provider";
    const endpointInput = fluentInput({
      id: "custom-endpoint-url",
      type: "url",
      value: draft.baseUrl,
      placeholder: "https://models.example.com/v1",
      disabled: busy,
    });
    const keyInput = fluentInput({
      id: "custom-endpoint-key",
      type: "password",
      placeholder: draft.original?.keySaved ? "Replace saved key" : "API key",
      autocomplete: "new-password",
      value: draft.apiKey,
      disabled: busy,
    });
    onInput(nameInput, value => { draft.name = value; });
    onInput(endpointInput, value => { draft.baseUrl = value; });
    onInput(keyInput, value => { draft.apiKey = value; });
    const fields = document.createElement("div");
    fields.className = "custom-model-endpoint-fields";
    fields.append(
      fluentField("Name", nameInput),
      fluentField("Provider type", providerInput),
      fluentField("Endpoint URL", endpointInput),
      fluentField("API key", keyInput,
        draft.original?.keySaved ? "Leave empty to keep the saved key." : "The key is saved securely."),
    );
    form.append(fields);

    const modelsHeading = document.createElement("h5");
    modelsHeading.textContent = "Models";
    form.append(modelsHeading);
    const modelRows: Array<{
      draft: CustomEndpointModelDraft;
      id: HTMLElement;
      label: HTMLElement;
      deployment: HTMLElement;
      modelId: HTMLElement;
    }> = [];
    const captureFields = () => {
      controller.captureForm({
      name: inputValue(nameInput),
      baseUrl: inputValue(endpointInput),
      apiKey: inputValue(keyInput),
      models: modelRows.map(row => ({
        key: row.draft.key,
        id: inputValue(row.id),
        label: inputValue(row.label),
        deployment: inputValue(row.deployment),
        modelId: inputValue(row.modelId),
      })),
      });
    };
    for (const model of draft.models) {
      const row = document.createElement("div");
      row.className = "custom-model-endpoint-model-form";
      const idInput = fluentInput({
        value: model.id,
        placeholder: "gpt-4.1",
        disabled: busy,
      });
      const labelInput = fluentInput({
        value: model.label,
        placeholder: "GPT-4.1",
        disabled: busy,
      });
      const deploymentInput = fluentInput({
        value: model.deployment,
        placeholder: "gpt-4.1",
        disabled: busy,
      });
      const baseModelInput = fluentInput({
        value: model.modelId,
        placeholder: "gpt-4.1",
        disabled: busy,
      });
      onInput(idInput, value => { model.id = value; });
      onInput(labelInput, value => { model.label = value; });
      onInput(deploymentInput, value => { model.deployment = value; });
      onInput(baseModelInput, value => { model.modelId = value; });
      const modelFields = document.createElement("div");
      modelFields.className = "custom-model-endpoint-fields";
      modelFields.append(
        fluentField("Model ID", idInput,
          "Demo Creator uses this ID to save the model selection."),
        fluentField("Display name", labelInput,
          "This name appears in the model picker."),
        fluentField("Service model or deployment", deploymentInput,
          "The exact model or deployment name sent to this endpoint."),
        fluentField("Supported base model ID", baseModelInput,
          "A compatible base model ID. Required for structured output, tools, or reasoning."),
      );
      row.append(modelFields);
      if (draft.models.length > 1) {
        const remove = fluentButton("Remove model", {
          disabled: busy,
          appearance: "subtle",
          onClick: () => {
            captureFields();
            controller.removeModel(model.key);
            render();
          },
        });
        row.append(remove);
      }
      modelRows.push({
        draft: model,
        id: idInput,
        label: labelInput,
        deployment: deploymentInput,
        modelId: baseModelInput,
      });
      form.append(row);
    }
    form.append(fluentButton("Add model", {
      disabled: busy,
      appearance: "subtle",
      onClick: () => {
        captureFields();
        controller.addModel();
        render();
      },
    }));

    const actions = document.createElement("div");
    actions.className = "section-actions";
    actions.append(
      button("Save endpoint", async () => {
        captureFields();
        actionError = "";
        await controller.save();
      }, { primary: true }),
      fluentButton("Cancel", {
        disabled: busy,
        onClick: () => {
          controller.cancel();
          actionError = "";
          render();
        },
      }),
    );
    form.append(actions);
    form.addEventListener("submit", event => event.preventDefault());
    custom.append(form);
  };

  const render = () => {
    host.replaceChildren();
    host.setAttribute("aria-busy", String(busy));
    const custom = settingsSection(
      "Custom chat endpoints",
      "Use custom OpenAI-compatible, Azure OpenAI, or Anthropic endpoints for chat. Requests send chat and shared page content to the selected endpoint; screenshots are sent when the request includes images."
    );
    if (controller.endpoints.length === 0 && !controller.draft) {
      const empty = document.createElement("p");
      empty.className = "settings-status";
      empty.textContent = "No custom chat endpoints saved.";
      custom.append(empty);
    }
    for (const endpoint of controller.endpoints) {
      const group = document.createElement("section");
      group.className = "custom-model-endpoint-group";
      group.setAttribute("aria-label", endpoint.name);
      const row = settingsRow(endpoint.name, `${endpoint.providerType} · ${endpoint.baseUrl}`);
      const keyStatus = document.createElement("p");
      keyStatus.className = "settings-status";
      keyStatus.textContent = endpoint.keySaved ? "API key saved." : "No API key saved.";
      row.copy.append(keyStatus);
      const editKey = fluentInput({
        type: "password",
        placeholder: endpoint.keySaved ? "Temporary key for Test" : "API key for Test",
        autocomplete: "new-password",
        disabled: busy,
      });
      const controls = document.createElement("div");
      controls.className = "section-actions";
      controls.append(
        editKey,
        button("Edit", async () => {
          controller.edit(endpoint);
          actionError = "";
        }),
        button("Remove endpoint", async () => {
          controller.requestRemove(endpoint.id);
        }),
      );
      row.controls.append(controls);
      group.append(row.element);
      if (controller.pendingRemoveId === endpoint.id) {
        const confirmation = document.createElement("div");
        confirmation.className = "custom-model-remove-confirmation";
        confirmation.setAttribute("role", "alert");
        const message = document.createElement("p");
        message.textContent =
          `Remove "${endpoint.name}"? Its saved API key will also be deleted.`;
        const confirmationActions = document.createElement("div");
        confirmationActions.className = "section-actions";
        confirmationActions.append(
          button("Remove endpoint", async () => {
            await controller.remove(endpoint.id);
          }),
          fluentButton("Cancel", {
            disabled: busy,
            onClick: () => {
              controller.cancelRemove();
              render();
            },
          }),
        );
        confirmation.append(message, confirmationActions);
        group.append(confirmation);
      }
      for (const model of endpoint.models) {
        const modelRow = settingsRow(
          model.displayName || model.wireModel,
          `${model.wireModel}${model.modelId ? ` · base ${model.modelId}` : ""}`,
        );
        modelRow.element.classList.add("custom-model-row");
        const result = document.createElement("p");
        result.className = "settings-status";
        result.textContent = model.testStatus ?? "";
        modelRow.copy.append(result);
        modelRow.controls.append(button("Test", async () => {
          result.textContent = await api.test(endpoint.id, model.id, inputValue(editKey) || undefined);
          model.testStatus = result.textContent;
        }));
        group.append(modelRow.element);
      }
      custom.append(group);
    }
    if (controller.draft) renderEndpointForm(custom);
    else custom.append(button("Add endpoint", async () => {
      controller.add();
      actionError = "";
    }, { primary: true }));
    if (controller.error || actionError) {
      custom.append(fluentResourceError(controller.error || actionError));
    }

    const decision = settingsSection(
      "Foundry Decision-1 browser connection",
      "Used only for Pack browser decisions. The browser driver sends redacted page text to Foundry. This connection is separate from custom chat endpoints."
    );
    const endpointInput = fluentInput({
      id: "decision-model-endpoint",
      value: decisionEndpoint,
      placeholder: "https://resource.services.ai.azure.com",
      disabled: busy,
    });
    const deploymentInput = fluentInput({
      id: "decision-model-deployment",
      value: decisionDeployment,
      placeholder: "Microsoft-Decision-1.1",
      disabled: busy,
    });
    const keyInput = fluentInput({
      id: "decision-model-key",
      type: "password",
      placeholder: decisionKeySaved ? "Replace saved key" : "API key",
      autocomplete: "new-password",
      disabled: busy,
    });
    const endpointRow = settingsRow("Endpoint URL");
    endpointRow.controls.append(endpointInput);
    const deploymentRow = settingsRow("Deployment or model name");
    deploymentRow.controls.append(deploymentInput);
    const keyRow = settingsRow("API key");
    keyRow.controls.append(keyInput);
    decision.append(endpointRow.element, deploymentRow.element, keyRow.element);
    const keyStatus = document.createElement("p");
    keyStatus.className = "settings-status";
    keyStatus.textContent = decisionKeySaved ? "API key saved." : "No API key saved.";
    decision.append(keyStatus);
    const actions = document.createElement("div");
    actions.className = "section-actions";
    actions.append(
      button("Save connection", async () => {
        const endpoint = inputValue(endpointInput);
        const deployment = inputValue(deploymentInput);
        const key = inputValue(keyInput);
        if (!endpoint || !deployment) throw new Error("Enter an endpoint URL and deployment name.");
        const saved = await api.decision?.save(endpoint, deployment, key || undefined);
        decisionEndpoint = endpoint;
        decisionDeployment = deployment;
        decisionKeySaved = saved?.keySaved ?? decisionKeySaved;
        status = "Decision-1 connection saved.";
      }, { errorTarget: "decision", primary: true }),
      button("Test connection", async () => {
        status = await api.decision?.test(
          inputValue(endpointInput),
          inputValue(deploymentInput),
          inputValue(keyInput) || undefined,
        ) ?? "Decision-1 is not connected yet.";
      }, { errorTarget: "decision" }),
    );
    decision.append(actions);
    if (status) {
      const message = document.createElement("p");
      message.className = "settings-status";
      message.setAttribute("role", "status");
      message.textContent = status;
      decision.append(message);
    }
    host.append(custom, decision);
  };
  const refresh = async () => {
    await controller.refresh();
    const connection = await api.decision?.load();
    if (connection) {
      decisionEndpoint = connection.endpoint;
      decisionDeployment = connection.deployment;
      decisionKeySaved = connection.keySaved;
    }
    render();
  };
  render();
  return {
    host,
    refresh,
    dispose: () => {
      controller.dispose();
      actionError = "";
      render();
    },
  };
}
