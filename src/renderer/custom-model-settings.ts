import { fluentButton, fluentInput } from "./fluent.js";
import { settingsRow, settingsSection } from "./settings-layout.js";
import React, { type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import type { ModelChoice } from "../shared/ipc.js";
import { modelPicker, type ComposerSettingsState } from "./composer-settings.js";
import type { CustomModelEndpoint } from "../shared/app-settings.js";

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
  "custom model byok default models browser driver decision director worker";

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
} {
  const host = document.createElement("section");
  host.id = "custom-model-settings";
  host.className = "settings-results";
  host.setAttribute("aria-label", "Custom models");
  let endpoints: RendererCustomEndpoint[] = [];
  let busy = false;
  let status = "";
  let decisionEndpoint = "";
  let decisionDeployment = "";
  let decisionKeySaved = false;

  const button = (label: string, action: () => Promise<void>) =>
    fluentButton(label, { disabled: busy, onClick: () => void run(action) });
  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    busy = true;
    render();
    try { await action(); }
    catch (error) {
      status = error instanceof Error ? error.message : "The custom model action failed.";
    } finally {
      busy = false;
      render();
    }
  };
  const render = () => {
    host.replaceChildren();
    host.setAttribute("aria-busy", String(busy));
    const custom = settingsSection(
      "Custom models",
      "Requests send chat and shared page content to the selected endpoint. Screenshots are sent when the request includes images."
    );
    for (const endpoint of endpoints) {
      const row = settingsRow(endpoint.name, `${endpoint.providerType} · ${endpoint.baseUrl}`);
      const keyStatus = document.createElement("p");
      keyStatus.className = "settings-status";
      keyStatus.textContent = endpoint.keySaved ? "Key saved." : "No key saved.";
      row.copy.append(keyStatus);
      const editKey = fluentInput({
        id: `custom-model-key-${endpoint.id}`,
        type: "password",
        placeholder: endpoint.keySaved ? "Replace saved key" : "API key",
        autocomplete: "new-password",
        disabled: busy,
      });
      const controls = document.createElement("div");
      controls.className = "section-actions";
      controls.append(
        editKey,
        button("Edit", async () => {
          const input = editKey.querySelector<HTMLInputElement>("input");
          const name = window.prompt("Endpoint name", endpoint.name)?.trim();
          if (!name) return;
          const baseUrl = window.prompt("HTTPS endpoint URL", endpoint.baseUrl)?.trim();
          if (!baseUrl) return;
          await api.save({ ...endpoint, name, baseUrl, raw: { ...endpoint.raw, name, baseUrl } },
            input?.value || undefined);
          await refresh();
        }),
        button("Remove", async () => { await api.remove(endpoint.id); await refresh(); }),
      );
      row.controls.append(controls);
      custom.append(row.element);
      for (const model of endpoint.models) {
        const modelRow = settingsRow(model.displayName || model.wireModel,
          `${model.wireModel}${model.modelId ? ` · base ${model.modelId}` : ""}`);
        const result = document.createElement("p");
        result.className = "settings-status";
        result.textContent = model.testStatus ?? "";
        modelRow.copy.append(result);
        modelRow.controls.append(button("Test", async () => {
          const input = editKey.querySelector<HTMLInputElement>("input");
          result.textContent = await api.test(endpoint.id, model.id, input?.value || undefined);
          model.testStatus = result.textContent;
        }));
        custom.append(modelRow.element);
      }
    }
    custom.append(button("Add endpoint", async () => {
      const name = window.prompt("Endpoint name")?.trim();
      const baseUrl = window.prompt("HTTPS endpoint URL")?.trim();
      const providerText = window.prompt(
        "Provider: openai, azure, or anthropic",
        "openai",
      )?.trim();
      const modelId = window.prompt("Model display ID")?.trim();
      const deployment = window.prompt("Service model or deployment ID")?.trim();
      const baseModelId = window.prompt("Supported base model ID")?.trim();
      if (!name || !baseUrl || !providerText || !modelId || !deployment || !baseModelId) return;
      if (!["openai", "azure", "anthropic"].includes(providerText)) {
        throw new Error("Provider must be openai, azure, or anthropic.");
      }
      const id = crypto.randomUUID();
      const providerType = providerText as CustomModelEndpoint["type"];
      await api.save({
        id,
        name,
        providerType,
        baseUrl,
        keySaved: false,
        models: [],
        raw: {
          id,
          name,
          type: providerType,
          ...(providerType !== "anthropic" ? { wireApi: "responses" as const } : {}),
          baseUrl,
          auth: "apiKey",
          models: [{
            id: modelId,
            deployment,
            label: deployment,
            modelId: baseModelId,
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
          }],
        },
      });
      await refresh();
    }));
    const decision = settingsSection(
      "Foundry Decision-1",
      "The Browser driver sends redacted page text to Foundry. It is separate from the chat model."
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
    keyStatus.textContent = decisionKeySaved ? "Key saved." : "No key saved.";
    decision.append(keyStatus);
    const actions = document.createElement("div");
    actions.className = "section-actions";
    actions.append(
      button("Save", async () => {
        const endpoint = endpointInput.querySelector<HTMLInputElement>("input")?.value.trim() ?? "";
        const deployment = deploymentInput.querySelector<HTMLInputElement>("input")?.value.trim() ?? "";
        const key = keyInput.querySelector<HTMLInputElement>("input")?.value.trim() ?? "";
        if (!endpoint || !deployment) throw new Error("Enter an endpoint URL and deployment name.");
        const saved = await api.decision?.save(endpoint, deployment, key || undefined);
        decisionEndpoint = endpoint;
        decisionDeployment = deployment;
        decisionKeySaved = saved?.keySaved ?? decisionKeySaved;
        const keyControl = keyInput.querySelector<HTMLInputElement>("input");
        if (keyControl) keyControl.value = "";
        status = "Decision-1 connection saved.";
      }),
      button("Test connection", async () => {
        const endpoint = endpointInput.querySelector<HTMLInputElement>("input")?.value.trim() ?? "";
        const deployment = deploymentInput.querySelector<HTMLInputElement>("input")?.value.trim() ?? "";
        const key = keyInput.querySelector<HTMLInputElement>("input")?.value.trim() ?? "";
        status = await api.decision?.test(endpoint, deployment, key || undefined) ??
          "Decision-1 is not connected yet.";
      }),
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
    endpoints = await api.list();
    const connection = await api.decision?.load();
    if (connection) {
      decisionEndpoint = connection.endpoint;
      decisionDeployment = connection.deployment;
      decisionKeySaved = connection.keySaved;
    }
    render();
  };
  render();
  return { host, refresh };
}
