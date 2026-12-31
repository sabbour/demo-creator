import {
  createFluentDropdown,
  fluentButton,
  fluentField,
  fluentInput,
  fluentResourceError,
  fluentTextarea,
} from "./fluent.js";
import { settingsRow, settingsSection } from "./settings-layout.js";
import React, { type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import type { ModelChoice } from "../shared/ipc.js";
import { modelPicker, type ComposerSettingsState } from "./composer-settings.js";
import type { CustomModelEndpoint, CustomModelEntry } from "../shared/app-settings.js";
import { settingsErrorText } from "./renderer-error-text.js";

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
  role?: "chat" | "decision";
  wireApi?: "completions" | "responses";
  keySaved: boolean;
  customHeadersSaved?: boolean;
  readyModelIds?: string[];
  persisted?: boolean;
  models: RendererCustomModel[];
  raw: CustomModelEndpoint;
}

export type CustomCredentialAction = "keep" | "replace" | "clear";

export interface RendererCredentialDraft {
  keyAction: CustomCredentialAction;
  apiKey?: string;
  customHeadersAction: CustomCredentialAction;
  customHeaders?: string;
}

export interface RendererProviderTestResult {
  ok: boolean;
  ready: boolean;
  message: string;
  field?: string;
}

export interface CustomModelSettingsApi {
  list(): Promise<RendererCustomEndpoint[]>;
  save(endpoint: RendererCustomEndpoint, draftKey?: string): Promise<void>;
  remove(endpointId: string): Promise<void>;
  test(endpointId: string, modelId: string, draftKey?: string): Promise<string>;
  listEndpoints?(role: "chat" | "decision"): Promise<RendererCustomEndpoint[]>;
  saveEndpoint?(
    endpoint: RendererCustomEndpoint,
    credentials: RendererCredentialDraft,
  ): Promise<void>;
  removeEndpoint?(endpointId: string, role: "chat" | "decision"): Promise<void>;
  testEndpoint?(
    endpoint: RendererCustomEndpoint,
    modelId: string,
    credentials: RendererCredentialDraft,
  ): Promise<RendererProviderTestResult>;
  decision?: {
    load(): Promise<{
      endpoint: string;
      deployment: string;
      keySaved: boolean;
      configRevision?: string;
    } | null>;
    save(
      endpoint: string,
      deployment: string,
      draftKey?: string,
      configRevision?: string,
    ): Promise<{ keySaved: boolean; configRevision?: string }>;
    test(
      endpoint: string,
      deployment: string,
      draftKey?: string,
      configRevision?: string,
    ): Promise<string>;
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
  wireApi: "completions" | "responses" | null;
  apiKey: string;
  keyAction: CustomCredentialAction;
  customHeaders: string;
  customHeadersAction: CustomCredentialAction;
  models: CustomEndpointModelDraft[];
  original: RendererCustomEndpoint | null;
  testResults: Record<string, RendererProviderTestResult>;
}

export interface CustomEndpointFormValues {
  name: string;
  baseUrl: string;
  apiKey: string;
  customHeaders?: string;
  wireApi?: "completions" | "responses" | null;
  keyAction?: CustomCredentialAction;
  customHeadersAction?: CustomCredentialAction;
  models: Array<Pick<CustomEndpointModelDraft,
    "key" | "id" | "label" | "deployment" | "modelId">>;
}

const errorText = (error: unknown, fallback = "The endpoint could not be saved.", secrets: string[] = []): string =>
  error instanceof EndpointFieldError && !secrets.some(secret => secret.trim() && error.message.includes(secret.trim()))
    ? error.message : settingsErrorText(error, fallback, secrets);

const errorField = (error: unknown): string | null => {
  if (typeof error === "object" && error !== null && "field" in error && typeof error.field === "string") return error.field;
  const message = error instanceof Error ? error.message : "";
  if (message.startsWith("Endpoint ")) return "baseUrl";
  if (message.startsWith("Enter up to 16 unique custom headers")) return "customHeaders";
  if (message.startsWith("Enter a valid API key")) return "key";
  return null;
};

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

function endpointDraft(
  endpoint: RendererCustomEndpoint | null,
  role: "chat" | "decision" = "chat",
): CustomEndpointDraft {
  const providerType = endpoint?.providerType ?? "openai";
  return {
    id: endpoint?.id ?? crypto.randomUUID(),
    name: endpoint?.name ?? "",
    providerType,
    baseUrl: endpoint?.baseUrl ?? "",
    wireApi: providerType === "anthropic"
      ? null
      : endpoint?.wireApi ?? endpoint?.raw.wireApi ?? "completions",
    apiKey: "",
    keyAction: "keep",
    customHeaders: "",
    customHeadersAction: "keep",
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
    testResults: {},
  };
}

class EndpointFieldError extends Error {
  constructor(message: string, readonly field: string) {
    super(message);
  }
}

function endpointFromDraft(
  draft: CustomEndpointDraft,
  role: "chat" | "decision" = "chat",
): RendererCustomEndpoint {
  const name = draft.name.trim();
  const baseUrl = draft.baseUrl.trim();
  if (!name) throw new EndpointFieldError("Enter an endpoint name.", "name");
  if (name.length > 100) throw new EndpointFieldError("Use an endpoint name with 100 characters or fewer.", "name");
  if (!baseUrl) throw new EndpointFieldError("Enter an endpoint URL.", "baseUrl");
  if (baseUrl.length > 500) throw new EndpointFieldError("Use an endpoint URL with 500 characters or fewer.", "baseUrl");
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(baseUrl);
  } catch {
    throw new EndpointFieldError("Enter a valid HTTPS endpoint URL.", "baseUrl");
  }
  if (parsedUrl.protocol !== "https:") {
    throw new EndpointFieldError("The endpoint URL must use HTTPS.", "baseUrl");
  }
  if (parsedUrl.username || parsedUrl.password || parsedUrl.port && parsedUrl.port !== "443" ||
      parsedUrl.search || parsedUrl.hash) {
    throw new EndpointFieldError("Use an HTTPS endpoint URL without credentials, a custom port, a query, or a fragment.", "baseUrl");
  }
  if (draft.models.length === 0) throw new EndpointFieldError("Add at least one model.", "models");
  if (draft.models.length > 64) throw new EndpointFieldError("Use up to 64 models per endpoint.", "models");

  const seenIds = new Set<string>();
  const models = draft.models.map((model, index): CustomModelEntry => {
    const id = model.id.trim();
    const label = model.label.trim();
    const deployment = model.deployment.trim();
    const modelId = model.modelId.trim();
    if (!id) throw new EndpointFieldError(`Enter an ID for model ${index + 1}.`, `model-${index}-id`);
    if (id.length > 128 || !/^[A-Za-z0-9._-]+$/.test(id)) {
      throw new EndpointFieldError(`Use up to 128 letters, numbers, dots, underscores, or hyphens for model ${index + 1}.`, `model-${index}-id`);
    }
    if (!label) {
      throw new EndpointFieldError(`Enter a display name for model ${index + 1}.`, `model-${index}-label`);
    }
    if (label.length > 128) throw new EndpointFieldError(`Use 128 characters or fewer for model ${index + 1}.`, `model-${index}-label`);
    if (!deployment) {
      throw new EndpointFieldError(
        `Enter a service model or deployment for model ${index + 1}.`,
        `model-${index}-deployment`,
      );
    }
    if (deployment.length > 128) throw new EndpointFieldError(`Use 128 characters or fewer for the deployment of model ${index + 1}.`, `model-${index}-deployment`);
    if (modelId.length > 128) throw new EndpointFieldError(`Use 128 characters or fewer for the base model ID of model ${index + 1}.`, `model-${index}-modelId`);
    if (seenIds.has(id)) {
      throw new EndpointFieldError(
        `Model ID "${id}" is used more than once in this endpoint.`,
        `model-${index}-id`,
      );
    }
    seenIds.add(id);
    const existing = draft.original?.raw.models.find(item => item.id === model.sourceId);
    const capabilities = existing?.capabilities ?? {
      structuredOutput: role === "chat",
      toolCalling: role === "chat",
      vision: { enabled: false },
      reasoningEfforts: [],
    };
    const needsBaseModel = capabilities.structuredOutput ||
      capabilities.toolCalling ||
      capabilities.reasoningEfforts.length > 0;
    if (needsBaseModel && !modelId) {
      throw new EndpointFieldError(
        `Enter a supported base model ID for model ${index + 1}.`,
        `model-${index}-modelId`,
      );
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
            structuredOutput: role === "chat",
            toolCalling: role === "chat",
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
    role,
    ...(draft.providerType !== "anthropic"
      ? { wireApi: draft.wireApi ?? (draft.providerType === "azure" ? "responses" : "completions") }
      : {}),
    baseUrl,
    auth: draft.original?.raw.auth ?? "apiKey",
    models,
  };
  if (draft.providerType === "anthropic") delete raw.wireApi;
  return {
    id: draft.id,
    name,
    providerType: draft.providerType,
    baseUrl,
    role,
    ...(raw.wireApi ? { wireApi: raw.wireApi } : {}),
    keySaved: draft.original?.keySaved ?? false,
    customHeadersSaved: draft.original?.customHeadersSaved ?? false,
    persisted: Boolean(draft.original),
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
  fieldErrors: Record<string, string> = {};
  testingModelKey: string | null = null;
  private revision = 0;

  constructor(
    private readonly api: CustomModelSettingsApi,
    readonly role: "chat" | "decision" = "chat",
  ) {}

  async refresh(): Promise<void> {
    const endpoints = this.api.listEndpoints
      ? await this.api.listEndpoints(this.role)
      : this.role === "chat"
        ? await this.api.list()
        : [];
    this.endpoints = endpoints.map(endpoint => ({ ...endpoint, role: this.role }));
  }

  add(): void {
    this.draft = endpointDraft(null, this.role);
    this.pendingRemoveId = null;
    this.error = "";
    this.fieldErrors = {};
    this.invalidateTests();
  }

  edit(endpoint: RendererCustomEndpoint): void {
    this.draft = endpointDraft(endpoint, this.role);
    this.pendingRemoveId = null;
    this.error = "";
    this.fieldErrors = {};
    this.invalidateTests();
  }

  cancel(): void {
    if (this.draft) this.draft.apiKey = "";
    if (this.draft) this.draft.customHeaders = "";
    this.draft = null;
    this.error = "";
    this.fieldErrors = {};
    this.invalidateTests();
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
    this.draft.customHeaders = values.customHeaders ?? "";
    this.draft.wireApi = values.wireApi ?? this.draft.wireApi;
    this.draft.keyAction = values.keyAction ?? this.draft.keyAction;
    this.draft.customHeadersAction =
      values.customHeadersAction ?? this.draft.customHeadersAction;
    const byKey = new Map(values.models.map(model => [model.key, model]));
    for (const model of this.draft.models) {
      const captured = byKey.get(model.key);
      if (!captured) continue;
      model.id = captured.id;
      model.label = captured.label;
      model.deployment = captured.deployment;
      model.modelId = captured.modelId;
    }
    this.invalidateTests();
  }

  markChanged(): void {
    this.error = "";
    this.fieldErrors = {};
    this.invalidateTests();
  }

  setProviderType(providerType: RendererCustomEndpoint["providerType"]): void {
    if (!this.draft) return;
    this.draft.providerType = providerType;
    if (!this.draft.original) {
      this.draft.wireApi = providerType === "azure" ? "responses"
        : providerType === "openai" ? "completions" : null;
    } else if (providerType === "anthropic") {
      this.draft.wireApi = null;
    } else if (!this.draft.wireApi) {
      this.draft.wireApi = "completions";
    }
    this.invalidateTests();
  }

  requestRemove(endpointId: string): void {
    this.pendingRemoveId = endpointId;
  }

  cancelRemove(): void {
    this.pendingRemoveId = null;
  }

  async remove(endpointId: string): Promise<void> {
    if (this.api.removeEndpoint) await this.api.removeEndpoint(endpointId, this.role);
    else await this.api.remove(endpointId);
    if (this.draft?.id === endpointId) this.cancel();
    this.pendingRemoveId = null;
    await this.refresh();
  }

  async save(): Promise<boolean> {
    if (!this.draft) return false;
    const draft = this.draft;
    const revision = this.revision;
    this.error = "";
    this.fieldErrors = {};
    try {
      if (!this.validateDraftCredentials()) return false;
      const endpoint = endpointFromDraft(draft, this.role);
      const credentials = this.credentials();
      if (this.api.saveEndpoint) {
        await this.api.saveEndpoint(endpoint, credentials);
      } else {
        if (this.role === "decision" || credentials.customHeadersAction !== "keep" ||
            credentials.keyAction === "clear") {
          throw new Error("This settings adapter does not support these credential changes.");
        }
        await this.api.save(endpoint, credentials.apiKey);
      }
      if (this.draft !== draft) return false;
      if (this.revision !== revision) {
        await this.refresh();
        this.error = "Settings changed. Save again to keep your edits.";
        return false;
      }
      draft.apiKey = "";
      draft.customHeaders = "";
      this.draft = null;
      await this.refresh();
      return true;
    } catch (error) {
      if (this.draft !== draft || this.revision !== revision) return false;
      this.error = errorText(error, "The endpoint could not be saved.", [draft.apiKey, draft.customHeaders]);
      const field = error instanceof EndpointFieldError ? error.field : errorField(error);
      if (field) this.fieldErrors[field] = this.error;
      return false;
    }
  }

  async test(modelKey: string): Promise<RendererProviderTestResult | null> {
    if (!this.draft) return null;
    const revision = this.revision;
    const draft = this.draft;
    this.testingModelKey = modelKey;
    this.error = "";
    this.fieldErrors = {};
    try {
      if (!this.validateDraftCredentials()) return { ok: false, ready: false, message: this.error };
      const endpoint = endpointFromDraft(draft, this.role);
      const model = draft.models.find(item => item.key === modelKey);
      if (!model) return null;
      const credentials = this.credentials();
      const result = this.api.testEndpoint
        ? await this.api.testEndpoint(endpoint, model.id, credentials)
        : this.role === "decision" || credentials.customHeadersAction !== "keep" ||
            credentials.keyAction === "clear"
          ? {
              ok: false,
              ready: false,
              message: "This settings adapter does not support these draft credential actions.",
            }
          : {
            ok: true,
            ready: true,
            message: await this.api.test(endpoint.id, model.id, credentials.apiKey),
          };
      if (this.draft !== draft || this.revision !== revision) return null;
      result.message = settingsErrorText(result.message, "The model connection could not be tested.", [
        credentials.apiKey ?? "", credentials.customHeaders ?? "",
      ]);
      draft.testResults[modelKey] = result;
      if (result.field && !result.ok) {
        const field = result.field === "endpoint" ? "baseUrl"
          : result.field === "key" ? credentials.keyAction === "replace" ? "key" : "keyAction"
          : result.field === "deployment" ? `model-${draft.models.indexOf(model)}-deployment` : result.field;
        this.fieldErrors[field] = result.message;
      }
      return result;
    } catch (error) {
      if (this.draft !== draft || this.revision !== revision) return null;
      this.error = errorText(error, "The model connection could not be tested.", [draft.apiKey, draft.customHeaders]);
      const field = error instanceof EndpointFieldError ? error.field : errorField(error);
      if (field) this.fieldErrors[field] = this.error;
      return { ok: false, ready: false, message: this.error };
    } finally {
      if (this.draft === draft && this.revision === revision) this.testingModelKey = null;
    }
  }

  credentials(): RendererCredentialDraft {
    if (!this.draft) {
      return { keyAction: "keep", customHeadersAction: "keep" };
    }
    return {
      keyAction: this.draft.keyAction,
      ...(this.draft.keyAction === "replace" && this.draft.apiKey
        ? { apiKey: this.draft.apiKey }
        : {}),
      customHeadersAction: this.draft.customHeadersAction,
      ...(this.draft.customHeadersAction === "replace" && this.draft.customHeaders
        ? { customHeaders: this.draft.customHeaders }
        : {}),
    };
  }

  validateDraftCredentials(): boolean {
    const credentials = this.credentials();
    this.fieldErrors = {};
    if (this.draft?.providerType === "anthropic" &&
        (credentials.keyAction === "clear" ||
          (credentials.keyAction === "keep" && !this.draft.original?.keySaved))) {
      this.error = "Enter an API key for the Anthropic endpoint. Choose Replace to enter it.";
      this.fieldErrors.keyAction = this.error;
      return false;
    }
    if (credentials.keyAction === "replace" && !credentials.apiKey) {
      this.error = "Enter a replacement API key.";
      this.fieldErrors.key = this.error;
      return false;
    }
    if (credentials.apiKey && credentials.apiKey.length > 4096) {
      this.error = "Use an API key with 4096 characters or fewer.";
      this.fieldErrors.key = this.error;
      return false;
    }
    if (credentials.customHeadersAction === "replace" && !credentials.customHeaders) {
      this.error = "Enter replacement custom headers.";
      this.fieldErrors.customHeaders = this.error;
      return false;
    }
    if (credentials.customHeaders && credentials.customHeaders.length > 100_000) {
      this.error = "Use custom headers with 100000 characters or fewer.";
      this.fieldErrors.customHeaders = this.error;
      return false;
    }
    if (credentials.customHeadersAction === "replace") {
      try {
        const parsed: unknown = JSON.parse(credentials.customHeaders ?? "");
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          throw new Error();
        }
      } catch {
        this.error = "Enter custom headers as a JSON object.";
        this.fieldErrors.customHeaders = this.error;
        return false;
      }
    }
    return true;
  }

  private invalidateTests(): void {
    this.revision++;
    if (this.draft) this.draft.testResults = {};
  }

  dispose(): void {
    this.cancel();
    this.pendingRemoveId = null;
  }
}

export function DefaultModelsSettings({
  models,
  decisionModels = [],
  defaults,
  decisionReady,
  onChange,
}: {
  models: ModelChoice[];
  decisionModels?: ModelChoice[];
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
    ...decisionModels,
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
  const chat = new CustomEndpointSettingsController(api, "chat");
  const decision = new CustomEndpointSettingsController(api, "decision");
  const controller = chat;
  const controllers = [chat, decision];
  const editorOpeners = new Map<"chat" | "decision", string>();
  let busy = "";
  let actionError = "";
  let actionErrorRole: "chat" | "decision" | null = null;
  let hostedEndpoint = "";
  let hostedDeployment = "";
  let hostedKey = "";
  let hostedConfigRevision: string | undefined;
  let pendingFocusId = "";
  let hostedKeySaved = false;
  let hostedStatus = "";
  let hostedEndpointDirty = false;
  let hostedDeploymentDirty = false;
  let hostedFieldErrors: Record<string, string> = {};
  let hostedRevision = 0;

  const queryInput = (element: HTMLElement) =>
    element.querySelector<HTMLInputElement | HTMLTextAreaElement>("input, textarea");
  const inputValue = (element: HTMLElement): string => queryInput(element)?.value.trim() ?? "";
  const onInput = (element: HTMLElement, update: (value: string) => void) => {
    element.addEventListener("input", () => update(queryInput(element)?.value ?? ""));
  };
  const applyFocus = (id: string) => queueMicrotask(() => {
    const target = host.querySelector<HTMLElement>(`#${CSS.escape(id)}`);
    const control = target?.matches("input, textarea, button, [role='combobox']")
      ? target
      : target?.querySelector<HTMLElement>("input, textarea, button, [role='combobox']");
    (control ?? target)?.focus();
  });
  const focus = (id: string) => {
    pendingFocusId = id;
    applyFocus(id);
  };
  const render = () => {
    host.replaceChildren();
    host.setAttribute("aria-busy", String(Boolean(busy)));
    host.append(renderChatSection(), renderDecisionSection());
    if (pendingFocusId) {
      const id = pendingFocusId;
      pendingFocusId = "";
      applyFocus(id);
    }
  };
  const run = async (
    label: string,
    action: () => Promise<void>,
    options: {
      errorTarget?: "chat" | "decision" | "hosted";
      status?: () => void;
      before?: () => void;
    } = {},
  ) => {
    if (busy) return;
    const revision = hostedRevision;
    options.before?.();
    busy = label;
    actionError = "";
    actionErrorRole = null;
    if (options.errorTarget === "hosted") hostedStatus = "";
    render();
    try {
      await action();
    } catch (error) {
      if (options.errorTarget === "hosted" && revision !== hostedRevision) return;
      const message = errorText(error, options.errorTarget === "hosted"
        ? label === "Test connection" ? "The Decision-1 connection could not be tested." : "The Decision-1 connection could not be saved."
        : "The endpoint could not be saved.", [hostedKey, chat.draft?.apiKey ?? "", chat.draft?.customHeaders ?? "",
          decision.draft?.apiKey ?? "", decision.draft?.customHeaders ?? ""]);
      if (options.errorTarget === "hosted") {
        hostedStatus = message;
        if (/^Endpoint\b/u.test(message)) {
          hostedFieldErrors.endpoint = message;
          focus("decision-model-endpoint");
        }
      }
      else {
        actionError = message;
        actionErrorRole = options.errorTarget ?? "chat";
      }
    } finally {
      busy = "";
      options.status?.();
      render();
    }
  };
  const actionButton = (
    label: string,
    action: () => Promise<void>,
    options: {
      primary?: boolean;
      target?: "chat" | "decision" | "hosted";
      disabled?: boolean;
      before?: () => void;
    } = {},
  ) => fluentButton(busy === label ? `${label}…` : label, {
    disabled: Boolean(busy) || options.disabled,
    ...(options.primary ? { appearance: "primary" as const } : {}),
    onClick: () => void run(
      label,
      action,
      {
        ...(options.target ? { errorTarget: options.target } : {}),
        ...(options.before ? { before: options.before } : {}),
      },
    ),
  });

  const focusField = (controller: CustomEndpointSettingsController, key: string) => {
    const field = key.startsWith("model-") ? key
      : key === "baseUrl" ? "endpoint-url"
      : key === "keyAction" ? "key-action"
      : key === "customHeadersAction" ? "headers-action"
      : `endpoint-${key}`;
    focus(`${controller.role}-${field}`);
  };

  const fieldError = (controller: CustomEndpointSettingsController, key: string) => {
    const message = controller.fieldErrors[key];
    if (!message) return null;
    const error = document.createElement("p");
    error.id = `${controller.role}-${key}-error`;
    error.className = "field-error-text";
    error.textContent = message;
    return error;
  };
  const markInvalid = (
    controller: CustomEndpointSettingsController,
    key: string,
    control: HTMLElement,
  ) => {
    const message = controller.fieldErrors[key];
    if (!message) return control;
    const input = control.querySelector<HTMLElement>("input, textarea, [role='combobox']");
    input?.setAttribute("aria-invalid", "true");
    input?.setAttribute("aria-describedby", `${controller.role}-${key}-error`);
    return control;
  };
  const appendField = (
    fields: HTMLElement,
    controller: CustomEndpointSettingsController,
    key: string,
    label: string,
    control: HTMLElement,
    hint?: string,
  ) => {
    const wrapper = document.createElement("div");
    wrapper.className = "custom-model-field";
    wrapper.append(fluentField(label, markInvalid(controller, key, control), hint));
    const error = fieldError(controller, key);
    if (error) wrapper.append(error);
    fields.append(wrapper);
  };
  const captureForm = (
    controller: CustomEndpointSettingsController,
    values: {
      name: HTMLElement;
      endpoint: HTMLElement;
      api: HTMLElement;
      key: HTMLElement;
      headers: HTMLElement;
      keyAction: string;
      headersAction: string;
      models: Array<{
        draft: CustomEndpointModelDraft;
        id: HTMLElement;
        label: HTMLElement;
        deployment: HTMLElement;
        modelId: HTMLElement;
      }>;
    },
  ) => {
    const currentWireApi = controller.draft?.wireApi;
    controller.captureForm({
      name: inputValue(values.name),
      baseUrl: inputValue(values.endpoint),
      apiKey: inputValue(values.key),
      customHeaders: inputValue(values.headers),
      ...(currentWireApi ? { wireApi: currentWireApi } : {}),
      keyAction: values.keyAction as CustomCredentialAction,
      customHeadersAction: values.headersAction as CustomCredentialAction,
      models: values.models.map(row => ({
        key: row.draft.key,
        id: inputValue(row.id),
        label: inputValue(row.label),
        deployment: inputValue(row.deployment),
        modelId: inputValue(row.modelId),
      })),
    });
  };

  const renderEditor = (
    section: HTMLElement,
    controller: CustomEndpointSettingsController,
  ): void => {
    const draft = controller.draft;
    if (!draft) return;
    const form = document.createElement("form");
    form.className = "custom-model-endpoint-form";
    form.noValidate = true;
    form.setAttribute("aria-label", draft.original
      ? `Edit ${draft.original.name}`
      : `Add ${controller.role === "chat" ? "chat" : "browser decision"} endpoint`);
    const heading = document.createElement("h4");
    heading.textContent = draft.original ? "Edit endpoint" : "Add endpoint";
    form.append(heading);

    const name = fluentInput({
      id: `${controller.role}-endpoint-name`,
      value: draft.name,
      placeholder: controller.role === "chat" ? "Production models" : "Production browser model",
      disabled: Boolean(busy),
    });
    const provider = createFluentDropdown(
      [
        { value: "openai", label: "OpenAI-compatible" },
        ...(controller.role === "chat" ? [
          { value: "azure", label: "Azure OpenAI" },
          { value: "anthropic", label: "Anthropic" },
        ] : []),
      ],
      draft.providerType,
      value => {
        controller.setProviderType(value as RendererCustomEndpoint["providerType"]);
        render();
      },
      "Provider type",
    );
    provider.id = `${controller.role}-endpoint-provider`;
    provider.disabled = Boolean(busy);
    const endpoint = fluentInput({
      id: `${controller.role}-endpoint-url`,
      type: "url",
      value: draft.baseUrl,
      placeholder: "https://models.example.com/v1",
      disabled: Boolean(busy),
    });
    const api = createFluentDropdown(
      [
        { value: "completions", label: "Chat Completions" },
        { value: "responses", label: "Responses" },
      ],
      draft.wireApi ?? "completions",
      value => {
        draft.wireApi = value as "completions" | "responses";
        controller.markChanged();
      },
      "API format",
    );
    api.id = `${controller.role}-endpoint-api`;
    api.disabled = Boolean(busy) || draft.providerType === "anthropic";
    const fields = document.createElement("div");
    fields.className = "custom-model-endpoint-fields";
    appendField(fields, controller, "name", "Name", name);
    appendField(fields, controller, "provider", "Provider type", provider);
    appendField(fields, controller, "baseUrl", "Endpoint URL", endpoint);
    if (draft.providerType !== "anthropic") {
      appendField(fields, controller, "wireApi", "API format", api);
    }
    form.append(fields);

    const credentialFields = document.createElement("div");
    credentialFields.className = "custom-model-endpoint-fields custom-model-credentials";
    let keyAction = draft.keyAction;
    const keyActionControl = createFluentDropdown(
      [
        { value: "keep", label: draft.original ? "Keep" : "None" },
        { value: "replace", label: "Replace" },
        { value: "clear", label: "Clear" },
      ],
      keyAction,
      value => {
        keyAction = value as CustomCredentialAction;
        draft.keyAction = keyAction;
        if (keyAction !== "replace") draft.apiKey = "";
        controller.markChanged();
        render();
      },
      "API key action",
    );
    keyActionControl.id = `${controller.role}-key-action`;
    keyActionControl.disabled = Boolean(busy);
    const key = fluentInput({
      id: `${controller.role}-endpoint-key`,
      type: "password",
      placeholder: keyAction === "replace" ? "Enter API key" : draft.original?.keySaved ? "Saved API key is kept" : "No API key",
      autocomplete: "new-password",
      value: draft.apiKey,
      disabled: Boolean(busy) || keyAction !== "replace",
    });
    let headersAction = draft.customHeadersAction;
    const headersActionControl = createFluentDropdown(
      [
        { value: "keep", label: "Keep" },
        { value: "replace", label: "Replace" },
        { value: "clear", label: "Clear" },
      ],
      headersAction,
      value => {
        headersAction = value as CustomCredentialAction;
        draft.customHeadersAction = headersAction;
        if (headersAction !== "replace") draft.customHeaders = "";
        controller.markChanged();
        render();
      },
      "Custom headers action",
    );
    headersActionControl.id = `${controller.role}-headers-action`;
    headersActionControl.disabled = Boolean(busy);
    const headers = fluentTextarea({
      id: `${controller.role}-endpoint-headers`,
      placeholder: headersAction === "replace"
        ? '{"X-Organization":"value"}'
        : draft.original?.customHeadersSaved ? "Saved headers are kept" : "No custom headers",
      resize: "vertical",
      value: draft.customHeaders,
      disabled: Boolean(busy) || headersAction !== "replace",
    });
    onInput(name, value => { draft.name = value; controller.markChanged(); });
    onInput(endpoint, value => { draft.baseUrl = value; controller.markChanged(); });
    onInput(key, value => { draft.apiKey = value; controller.markChanged(); });
    onInput(headers, value => { draft.customHeaders = value; controller.markChanged(); });
    appendField(credentialFields, controller, "key", "API key", key,
      draft.original?.keySaved ? "A saved key is configured." : "No saved key is configured. Choose Replace to enter one.");
    appendField(credentialFields, controller, "keyAction", "API key action", keyActionControl);
    appendField(credentialFields, controller, "customHeaders", "Custom headers", headers,
      draft.original?.customHeadersSaved ? "Saved custom headers are configured." : "No saved custom headers are configured.");
    appendField(
      credentialFields,
      controller,
      "customHeadersAction",
      "Custom headers action",
      headersActionControl,
    );
    form.append(credentialFields);

    const modelsHeading = document.createElement("h5");
    modelsHeading.textContent = controller.role === "decision" ? "Decision model" : "Models";
    form.append(modelsHeading);
    const modelRows: Array<{
      draft: CustomEndpointModelDraft;
      id: HTMLElement;
      label: HTMLElement;
      deployment: HTMLElement;
      modelId: HTMLElement;
    }> = [];
    for (const [index, model] of draft.models.entries()) {
      const row = document.createElement("div");
      row.className = "custom-model-endpoint-model-form";
      const id = fluentInput({ value: model.id, placeholder: "model-id", disabled: Boolean(busy) });
      const label = fluentInput({ value: model.label, placeholder: "Model name", disabled: Boolean(busy) });
      const deployment = fluentInput({
        value: model.deployment,
        placeholder: "service-model",
        disabled: Boolean(busy),
      });
      const modelId = fluentInput({
        value: model.modelId,
        placeholder: "base-model-id",
        disabled: Boolean(busy) || controller.role === "decision",
      });
      id.id = `${controller.role}-model-${index}-id`;
      label.id = `${controller.role}-model-${index}-label`;
      deployment.id = `${controller.role}-model-${index}-deployment`;
      modelId.id = `${controller.role}-model-${index}-modelId`;
      onInput(id, value => { model.id = value; controller.markChanged(); });
      onInput(label, value => { model.label = value; controller.markChanged(); });
      onInput(deployment, value => { model.deployment = value; controller.markChanged(); });
      onInput(modelId, value => { model.modelId = value; controller.markChanged(); });
      const modelFields = document.createElement("div");
      modelFields.className = "custom-model-endpoint-fields";
      appendField(modelFields, controller, `model-${index}-id`, "Model ID", id,
        "Demo Creator uses this ID to save the selection.");
      appendField(modelFields, controller, `model-${index}-label`, "Display name", label,
        "This name appears in the model menu.");
      appendField(modelFields, controller, `model-${index}-deployment`,
        "Service model or deployment", deployment,
        "The exact model or deployment sent to this endpoint.");
      if (controller.role === "chat") {
        appendField(modelFields, controller, `model-${index}-modelId`,
          "Supported base model ID", modelId,
          "Required for structured output, tools, or reasoning.");
      }
      row.append(modelFields);
      const modelActions = document.createElement("div");
      modelActions.className = "section-actions";
      modelActions.append(actionButton(
        "Test",
        async () => {
          captureForm(controller, {
            name, endpoint, api, key, headers, keyAction, headersAction, models: modelRows,
          });
          const result = await controller.test(model.key);
          if (result?.ok) hostedStatus = "";
          else if (result) {
            const field = Object.keys(controller.fieldErrors)[0];
            if (field) focusField(controller, field);
          }
        },
        { target: controller.role, disabled: controller.testingModelKey === model.key },
      ));
      if (draft.models.length > 1 && controller.role === "chat") {
        modelActions.append(fluentButton("Remove model", {
          disabled: Boolean(busy),
          appearance: "subtle",
          onClick: () => {
            captureForm(controller, {
              name, endpoint, api, key, headers, keyAction, headersAction, models: modelRows,
            });
            controller.removeModel(model.key);
            render();
          },
        }));
      }
      const result = draft.testResults[model.key];
      if (result) {
        const status = document.createElement("p");
        status.className = "settings-status";
        status.setAttribute("role", "status");
        status.textContent = result.message;
        row.append(modelActions, status);
      } else {
        row.append(modelActions);
      }
      modelRows.push({ draft: model, id, label, deployment, modelId });
      form.append(row);
    }
    if (controller.role === "chat") {
      form.append(fluentButton("Add model", {
        disabled: Boolean(busy),
        appearance: "subtle",
        onClick: () => {
          captureForm(controller, {
            name, endpoint, api, key, headers, keyAction, headersAction, models: modelRows,
          });
          controller.addModel();
          render();
        },
      }));
    }

    const actions = document.createElement("div");
    actions.className = "section-actions";
    actions.append(
      actionButton("Save endpoint", async () => {
        captureForm(controller, {
          name, endpoint, api, key, headers, keyAction, headersAction, models: modelRows,
        });
        const saved = await controller.save();
        if (saved) {
          focus(`${controller.role}-add-endpoint`);
        } else {
          const firstError = Object.keys(controller.fieldErrors)[0];
          if (firstError) focusField(controller, firstError);
        }
      }, { primary: true, target: controller.role }),
      fluentButton("Cancel", {
        disabled: Boolean(busy),
        onClick: () => {
          controller.cancel();
          render();
          focus(editorOpeners.get(controller.role) ?? `${controller.role}-add-endpoint`);
        },
      }),
    );
    form.append(actions);
    if (controller.error) form.append(fluentResourceError(controller.error));
    form.addEventListener("submit", event => event.preventDefault());
    section.append(form);
  };

  const renderCatalog = (
    title: string,
    description: string,
    controller: CustomEndpointSettingsController,
  ): HTMLElement => {
    const section = settingsSection(title, description);
    const layout = document.createElement("div");
    layout.className = "custom-model-settings-layout";
    const list = document.createElement("div");
    list.className = "custom-model-endpoint-list";
    if (!controller.endpoints.length && !controller.draft) {
      const empty = document.createElement("p");
      empty.className = "settings-status";
      empty.textContent = controller.role === "chat"
        ? "No custom chat endpoints saved."
        : "No custom browser decision endpoints saved.";
      list.append(empty);
    }
    for (const endpoint of controller.endpoints) {
      const group = document.createElement("section");
      group.className = "custom-model-endpoint-group";
      group.setAttribute("aria-label", endpoint.name);
      const row = settingsRow(
        endpoint.name,
        `${endpoint.providerType}${endpoint.wireApi ? ` · ${endpoint.wireApi}` : ""} · ${endpoint.baseUrl}`,
      );
      const credentials = document.createElement("p");
      credentials.className = "settings-status";
      credentials.textContent =
        `${endpoint.keySaved ? "API key saved." : "No API key saved."} ` +
        `${endpoint.customHeadersSaved ? "Custom headers saved." : "No custom headers saved."}`;
      row.copy.append(credentials);
      const controls = document.createElement("div");
      controls.className = "section-actions";
      controls.append(
        fluentButton("Edit", {
          id: `${controller.role}-edit-${endpoint.id}`,
          disabled: Boolean(busy),
          onClick: () => {
            const openerId = `${controller.role}-edit-${endpoint.id}`;
            editorOpeners.set(controller.role, openerId);
            controller.edit(endpoint);
            render();
            focus(`${controller.role}-endpoint-name`);
          },
        }),
        fluentButton("Remove endpoint", {
          disabled: Boolean(busy),
          onClick: () => {
            controller.requestRemove(endpoint.id);
            render();
          },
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
          `Remove "${endpoint.name}" and its saved API key and custom headers for this role?`;
        const confirmationActions = document.createElement("div");
        confirmationActions.className = "section-actions";
        confirmationActions.append(
          actionButton("Remove endpoint", async () => controller.remove(endpoint.id), {
            target: controller.role,
          }),
          fluentButton("Cancel", {
            disabled: Boolean(busy),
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
        const test = fluentButton("Test", {
          id: `${controller.role}-test-${endpoint.id}-${model.id}`,
          disabled: Boolean(busy),
          onClick: () => {
            const openerId = `${controller.role}-test-${endpoint.id}-${model.id}`;
            editorOpeners.set(controller.role, openerId);
            controller.edit(endpoint);
            void run("Test", async () => {
              await controller.test(controller.draft!.models.find(item => item.sourceId === model.id)!.key);
            }, { errorTarget: controller.role });
          },
        });
        modelRow.controls.append(test);
        group.append(modelRow.element);
      }
      list.append(group);
    }
    if (!controller.draft) {
      const add = fluentButton("Add endpoint", {
        id: `${controller.role}-add-endpoint`,
        disabled: Boolean(busy),
        appearance: "primary",
        onClick: (event: Event) => {
          editorOpeners.set(controller.role, `${controller.role}-add-endpoint`);
          controller.add();
          render();
          focus(`${controller.role}-endpoint-name`);
        },
      });
      list.append(add);
    }
    layout.append(list);
    renderEditor(layout, controller);
    section.append(layout);
    if (actionError && actionErrorRole === controller.role) {
      section.append(fluentResourceError(actionError));
    }
    return section;
  };

  function renderChatSection(): HTMLElement {
    return renderCatalog(
      "Chat and generation",
      "Use custom OpenAI-compatible, Azure OpenAI, or Anthropic endpoints for chat. Requests send chat and shared page content to the selected endpoint; screenshots go when the request includes images.",
      chat,
    );
  }

  function renderDecisionSection(): HTMLElement {
    const outer = settingsSection(
      "Browser decisions",
      "The browser driver sends redacted page text to the selected Decision connection.",
    );
    const hosted = document.createElement("section");
    hosted.className = "custom-decision-hosted";
    hosted.setAttribute("aria-label", "Foundry Decision-1");
    const heading = document.createElement("h4");
    heading.textContent = "Foundry Decision-1";
    const endpoint = fluentInput({
      id: "decision-model-endpoint",
      required: true,
      value: hostedEndpoint,
      placeholder: "https://resource.services.ai.azure.com",
      disabled: Boolean(busy),
    });
    const deployment = fluentInput({
      id: "decision-model-deployment",
      required: true,
      value: hostedDeployment,
      placeholder: "Microsoft-Decision-1.1",
      disabled: Boolean(busy),
    });
    const key = fluentInput({
      id: "decision-model-key",
      type: "password",
      placeholder: hostedKeySaved ? "Replace saved key" : "API key",
      autocomplete: "new-password",
      value: hostedKey,
      disabled: Boolean(busy),
    });
    const clearHostedStatus = () => {
      hostedRevision++;
      hostedStatus = "";
      host.querySelector(".custom-decision-hosted .settings-status")?.remove();
    };
    const markHostedInvalid = (field: string, control: HTMLElement) => {
      const message = hostedFieldErrors[field];
      if (!message) return;
      const input = control.querySelector<HTMLElement>("input, textarea, [role='combobox']");
      input?.setAttribute("aria-invalid", "true");
      input?.setAttribute("aria-describedby", `decision-model-${field}-error`);
    };
    const hostedField = (field: string, label: string, control: HTMLElement, hint?: string) => {
      markHostedInvalid(field, control);
      const wrapper = document.createElement("div");
      wrapper.className = "custom-model-field";
      wrapper.append(fluentField(label, control, hint));
      const message = hostedFieldErrors[field];
      if (message) {
        const error = document.createElement("p");
        error.id = `decision-model-${field}-error`;
        error.className = "field-error-text";
        error.textContent = message;
        wrapper.append(error);
      }
      return wrapper;
    };
    const clearHostedFieldError = (field: string, control: HTMLElement) => {
      if (!hostedFieldErrors[field]) return;
      delete hostedFieldErrors[field];
      const input = control.querySelector<HTMLElement>("input, textarea, [role='combobox']");
      input?.removeAttribute("aria-invalid");
      input?.removeAttribute("aria-describedby");
      host.querySelector(`#decision-model-${field}-error`)?.remove();
    };
    onInput(endpoint, value => {
      hostedEndpoint = value;
      hostedEndpointDirty = true;
      clearHostedFieldError("endpoint", endpoint);
      clearHostedStatus();
    });
    onInput(deployment, value => {
      hostedDeployment = value;
      hostedDeploymentDirty = true;
      clearHostedFieldError("deployment", deployment);
      clearHostedStatus();
    });
    onInput(key, value => {
      hostedKey = value;
      clearHostedFieldError("key", key);
      clearHostedStatus();
    });
    const fields = document.createElement("div");
    fields.className = "custom-model-endpoint-fields";
    fields.append(
      hostedField("endpoint", "Endpoint URL", endpoint),
      hostedField("deployment", "Deployment name", deployment),
      hostedField("key", "API key", key, hostedKeySaved
        ? "A saved key is configured."
        : "No saved key is configured."),
    );
    hosted.append(heading, fields);
    const actions = document.createElement("div");
    actions.className = "section-actions";
    actions.append(
      actionButton("Save connection", async () => {
        if (!validateHostedConnection()) return;
        const revision = hostedRevision;
        const result = await api.decision?.save(
          hostedEndpoint.trim(),
          hostedDeployment.trim(),
          hostedKey.trim() || undefined,
          hostedConfigRevision,
        );
        if (revision !== hostedRevision) return;
        hostedKeySaved = result?.keySaved ?? hostedKeySaved;
        hostedKey = "";
        hostedConfigRevision = result?.configRevision ?? hostedConfigRevision;
        hostedEndpointDirty = false;
        hostedDeploymentDirty = false;
        hostedStatus = "Decision-1 connection saved.";
      }, {
        primary: true,
        target: "hosted",
        before: () => {
          captureHostedForm(endpoint, deployment, key);
          hostedFieldErrors = {};
        },
      }),
      actionButton("Test connection", async () => {
        if (!validateHostedConnection()) return;
        const revision = hostedRevision;
        const result = await api.decision?.test(
          hostedEndpoint.trim(),
          hostedDeployment.trim(),
          hostedKey.trim() || undefined,
          hostedConfigRevision,
        ) ?? "Decision-1 is not connected.";
        if (revision !== hostedRevision) return;
        hostedStatus = errorText(result, "The Decision-1 connection could not be tested.", [hostedKey]);
        if (/enter (?:the |an )?API key|check the API key/i.test(hostedStatus)) {
          hostedFieldErrors.key = hostedStatus;
          focus("decision-model-key");
        } else if (/deployment was not found|check the deployment/i.test(hostedStatus)) {
          hostedFieldErrors.deployment = hostedStatus;
          focus("decision-model-deployment");
        }
      }, {
        target: "hosted",
        before: () => {
          captureHostedForm(endpoint, deployment, key);
          hostedFieldErrors = {};
        },
      }),
    );
    hosted.append(actions);
    if (hostedStatus) {
      const status = document.createElement("p");
      status.className = "settings-status";
      status.setAttribute("role", "status");
      status.textContent = hostedStatus;
      hosted.append(status);
    }
    outer.append(hosted);
    outer.append(renderCatalog(
      "OpenAI-compatible connections",
      "Add Decision models with an HTTPS endpoint, API format, and optional API key and custom headers.",
      decision,
    ));
    return outer;
  }

  const captureHostedForm = (
    endpoint: HTMLElement,
    deployment: HTMLElement,
    key: HTMLElement,
  ) => {
    hostedEndpoint = queryInput(endpoint)?.value ?? "";
    hostedDeployment = queryInput(deployment)?.value ?? "";
    hostedKey = queryInput(key)?.value ?? "";
  };

  const validateHostedConnection = (): boolean => {
    hostedFieldErrors = {};
    if (!hostedEndpoint.trim()) {
      hostedFieldErrors.endpoint = "Enter an endpoint URL.";
    } else if (hostedEndpoint.trim().length > 500) {
      hostedFieldErrors.endpoint = "Use an endpoint URL with 500 characters or fewer.";
    } else {
      try {
        const value = new URL(hostedEndpoint.trim());
        if (value.protocol !== "https:") hostedFieldErrors.endpoint = "The endpoint URL must use HTTPS.";
        else if (value.username || value.password || value.port && value.port !== "443" ||
            value.search || value.hash) {
          hostedFieldErrors.endpoint = "Use an HTTPS endpoint URL without credentials, a custom port, a query, or a fragment.";
        }
      } catch {
        hostedFieldErrors.endpoint = "Enter a valid HTTPS endpoint URL.";
      }
    }
    if (!hostedDeployment.trim()) {
      hostedFieldErrors.deployment = "Enter a deployment name.";
    } else if (hostedDeployment.trim().length > 128) {
      hostedFieldErrors.deployment = "Use a deployment name with 128 characters or fewer.";
    }
    const firstError = Object.keys(hostedFieldErrors)[0];
    if (firstError) {
      hostedStatus = "";
      focus(`decision-model-${firstError}`);
      return false;
    }
    return true;
  };

  const refresh = async () => {
    await Promise.all(controllers.map(controller => controller.refresh()));
    const connection = await api.decision?.load();
    if (!hostedEndpointDirty && !hostedDeploymentDirty &&
        (connection?.endpoint !== undefined && connection.endpoint !== hostedEndpoint ||
          connection?.deployment !== undefined && connection.deployment !== hostedDeployment ||
          !connection && (hostedEndpoint || hostedDeployment) ||
          connection && hostedKeySaved && !connection.keySaved)) {
      hostedStatus = "";
    }
    if (!hostedEndpointDirty) {
      hostedEndpoint = connection?.endpoint ?? "";
    }
    if (!hostedDeploymentDirty) {
      hostedDeployment = connection?.deployment ?? "";
    }
    if (!hostedEndpointDirty && !hostedDeploymentDirty) {
      hostedConfigRevision = connection?.configRevision;
    } else if (connection && !hostedConfigRevision) {
      hostedConfigRevision = connection.configRevision;
    }
    if (connection) hostedKeySaved = connection.keySaved;
    else if (!hostedEndpointDirty && !hostedDeploymentDirty) hostedKeySaved = false;
    render();
  };
  render();
  return {
    host,
    refresh,
    dispose: () => {
      controller.dispose();
      decision.dispose();
      hostedEndpoint = "";
      hostedDeployment = "";
      hostedKey = "";
      hostedConfigRevision = undefined;
      hostedKeySaved = false;
      hostedEndpointDirty = false;
      hostedDeploymentDirty = false;
      hostedFieldErrors = {};
      hostedStatus = "";
      hostedRevision++;
      actionError = "";
      actionErrorRole = null;
      render();
    },
  };
}
