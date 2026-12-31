import type { IpcMain, IpcMainInvokeEvent } from "electron";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import {
  appAlertSettingsSchema,
  appAlertSettingsStatusSchema,
  appSettingsChannels,
  chatModelPreferenceSchema,
  connectionTestResultSchema,
  customModelEndpointWithStatusSchema,
  decisionConnectionStateSchema,
  endpointIdRequestSchema,
  modelDefaultsStatusSchema,
  setModelDefaultRequestSchema,
  packBrowserAllSitesSettingSchema,
  packBrowserDriverSchema,
  packBrowserDriverStatusSchema,
  requestDiagnosticsSettingSchema,
  saveCustomModelEndpointRequestSchema,
  saveDecisionConnectionRequestSchema,
  setModelEndpointKeyRequestSchema,
  testCustomModelRequestSchema,
  testDecisionConnectionRequestSchema,
  type AppAlertSettingsStatus,
  type DecisionConnection,
  type SaveCustomModelEndpointRequest,
  type ConnectionTestResult,
  type CustomModelEndpoint,
  type CustomModelEntry,
  type ModelEndpointKeyStatus,
  type PackBrowserAllSitesStatus,
} from "../shared/app-settings.js";
import { voicePreferencesSchema } from "../shared/voice.js";
import { appSettingsReadErrorMessage, type AppSettingsStore } from "./app-settings-store.js";
import {
  credentialBinding,
  credentialSlot,
  DECISION_SECRET_KEY_ID,
  parseCustomHeaders,
  publishConnection,
  readCredentials,
  validateApiKey,
  type ProviderConnection,
  type ProviderCredentials,
  safeStorageUnavailableMessage,
  type ModelEndpointSecretStore,
} from "./model-endpoint-secret-store.js";
import {
  createPinnedFetch,
  EndpointSecurityError,
  normalizeModelEndpointBaseUrl,
  normalizeDecisionEndpoint,
  type PinnedFetch,
  type PinnedRequestOptions,
} from "./model-endpoint-security.js";
import { FoundryDecisionClient } from "./foundry-decision-client.js";
import { CustomDecisionClient } from "./custom-decision-client.js";

export interface DecisionTestClient {
  testConnection(options: {
    endpoint: string;
    deployment: string;
    apiKey: string;
    timeoutMs?: number;
  }): Promise<ConnectionTestResult>;
}

export interface AppSettingsModelIpcOptions {
  secretStore?: ModelEndpointSecretStore;
  pinnedFetch?: PinnedFetch;
  pinnedRequestOptions?: Partial<PinnedRequestOptions>;
  decisionTestClient?: DecisionTestClient;
  onDecisionConfigChanged?: (endpointId?: string) => void;
  onChatConfigChanged?: (endpointId: string, revoke: boolean) => void;
}

function unavailableKeyStatus(): ModelEndpointKeyStatus {
  return { configured: false, available: false, error: safeStorageUnavailableMessage };
}

function modelIdentity({ label: _label, ...model }: CustomModelEntry) {
  return JSON.stringify(model);
}

function testError(error: unknown): ConnectionTestResult {
  return error instanceof EndpointSecurityError
    ? { ok: false, code: error.code, message: error.message,
        ...(error.code === "key_required" ? { field: "key" } :
          error.code === "auth_rejected" ? { field: "key" } :
          error.code === "endpoint_invalid" && error.message.startsWith("Endpoint ") ? { field: "endpoint" } :
          error.code === "forbidden_destination" ? { field: "endpoint" } :
          error.code === "deployment_unknown" ? { field: "deployment" } : {}) }
    : { ok: false, code: "provider_unavailable", message: "The connection could not be tested. Try again." };
}

export function registerAppSettingsIpc(
  ipc: Pick<IpcMain, "handle" | "removeHandler">,
  requireTrustedWindow: (event: IpcMainInvokeEvent) => unknown,
  settings: AppSettingsStore,
  isModelAvailable: (model: string) => boolean,
  isEffortAvailable: (model: string, effort: string) => boolean,
  onPackBrowserAllSitesChanged?: (status: PackBrowserAllSitesStatus) => void,
  notificationsSupported: () => boolean = () => false,
  onAlertsChanged?: (status: AppAlertSettingsStatus) => void,
  modelOptions: AppSettingsModelIpcOptions = {},
): () => void {
  const pinnedFetch = modelOptions.pinnedFetch ?? createPinnedFetch(modelOptions.pinnedRequestOptions);
  const pinnedRequestOptions = modelOptions.pinnedRequestOptions ?? {};
  const extraAllowedHosts = pinnedRequestOptions.extraAllowedHosts ?? [];
  const decisionClient = modelOptions.decisionTestClient ??
    new FoundryDecisionClient({
      endpoint: "",
      model: "",
      apiKey: "",
      pinnedFetch,
      pinnedRequestOptions,
    });

  const store = modelOptions.secretStore;
  const hostedId = DECISION_SECRET_KEY_ID;
  let writes = Promise.resolve();
  function serialize<T>(work: () => Promise<T>): Promise<T> {
    const pending = writes.then(work);
    writes = pending.then(() => undefined, () => undefined);
    return pending;
  }
  const passed = new Map<string, string>();
  const latest = new Map<string, symbol>();
  const salt = randomBytes(32);
  function testIdentity(connection: ProviderConnection, credentials: ProviderCredentials, model?: CustomModelEntry) {
    return createHmac("sha256", salt).update(JSON.stringify([
      credentialBinding(connection), credentials, model ? modelIdentity(model) : (connection as DecisionConnection).deployment,
    ])).digest("hex");
  }
  function discardDrafts(id: string) {
    for (const key of [...latest.keys(), ...passed.keys()]) {
      if (key.startsWith(`${id}/`)) {
        latest.delete(key);
        passed.delete(key);
      }
    }
  }
  async function keyStatus(connection: ProviderConnection | null): Promise<ModelEndpointKeyStatus> {
    if (!connection || (connection.auth === "none" && "models" in connection && !connection.hasCustomHeaders)) {
      return { configured: false, available: true, error: null };
    }
    if (!store) return unavailableKeyStatus();
    if (!connection.credentialRevision) {
      const status = await store.getKeyStatus(credentialSlot(connection));
      return { ...status, configured: false, error: status.configured
        ? "Enter the API key again and save this connection."
        : status.error };
    }
    try {
      const credentials = await readCredentials(store, connection);
      return { configured: Boolean(credentials.apiKey), available: true, error: null };
    } catch {
      return unavailableKeyStatus();
    }
  }
  async function status(endpoint: CustomModelEndpoint) {
    const key = await keyStatus(endpoint);
    return customModelEndpointWithStatusSchema.parse({
      endpoint, keyStatus: key, customHeadersSaved: Boolean(endpoint.hasCustomHeaders),
      readyModelIds: key.available && (endpoint.auth === "none" || key.configured) ? endpoint.readyModelIds ?? [] : [],
    });
  }
  type Changes = Omit<SaveCustomModelEndpointRequest, "endpoint">;
  async function prepare<T extends ProviderConnection>(next: T, previous: T | null, changes: Changes) {
    if (next.configRevision !== previous?.configRevision ||
        (next.credentialRevision && next.credentialRevision !== previous?.credentialRevision)) {
      throw new EndpointSecurityError("endpoint_invalid", "The saved connection changed. Reopen it before editing.");
    }
    delete next.credentialRevision;
    if ("models" in next) {
      delete next.readyModelIds;
      delete next.hasCustomHeaders;
      next.baseUrl = normalizeModelEndpointBaseUrl(next.baseUrl, next.type, { extraAllowedHosts });
      if (next.type !== "anthropic") next.wireApi ??= !previous && next.type === "azure" ? "responses" : "completions";
      if (next.type === "azure" && !previous && next.wireApi === "responses" &&
          new URL(next.baseUrl).pathname === "/") next.baseUrl += "/openai/v1";
      if (previous && "models" in previous && (next.role ?? "chat") !== (previous.role ?? "chat")) {
        throw new EndpointSecurityError("endpoint_invalid", "Add a separate endpoint for this role.");
      }
    } else {
      delete next.ready;
      next.endpoint = normalizeDecisionEndpoint(next.endpoint, { extraAllowedHosts });
    }
    const same = previous && credentialBinding(previous) === credentialBinding(next);
    const keyAction = changes.keyAction ?? (changes.apiKey?.trim() ? "replace" : "keep");
    const headersAction = changes.customHeadersAction ?? (changes.customHeaders ? "replace" : "keep");
    const keepKey = keyAction === "keep" && previous?.auth === "apiKey";
    const keepHeaders = headersAction === "keep" && previous && "models" in previous && previous.hasCustomHeaders;
    if (!same && (keepKey || keepHeaders)) {
      throw new EndpointSecurityError("key_required", "Replace or clear saved credentials for the new destination or API format.");
    }
    if (keyAction === "replace" && next.auth !== "apiKey") {
      throw new EndpointSecurityError("key_required", "Select API key authentication to replace the key.");
    }
    if ((keyAction !== "replace" && changes.apiKey?.trim()) || (headersAction !== "replace" && changes.customHeaders)) {
      throw new EndpointSecurityError("endpoint_invalid", "Select Replace before entering new credentials.");
    }
    const retained = (keepKey || keepHeaders) && previous?.credentialRevision
      ? await readCredentials(store, previous) : { headers: {} };
    const apiKey = keyAction === "replace" ? validateApiKey(changes.apiKey ?? "") : keepKey ? retained.apiKey : undefined;
    const headers = headersAction === "replace" ? parseCustomHeaders(changes.customHeaders ?? "") : keepHeaders ? retained.headers : {};
    if ("models" in next && Object.keys(headers).length) next.hasCustomHeaders = true;
    if (next.auth === "apiKey" && !apiKey && Object.keys(headers).length) {
      throw new EndpointSecurityError("key_required", "Replace or clear the API key.");
    }
    const unchanged = Boolean(same && keyAction === "keep" && headersAction === "keep");
    if (unchanged && previous?.credentialRevision) next.credentialRevision = previous.credentialRevision;
    else if (apiKey || Object.keys(headers).length || next.auth === "none") next.credentialRevision = randomUUID();
    return { next, unchanged, credentials: { ...(apiKey ? { apiKey } : {}), headers } };
  }
  async function saveEndpoint(payload: SaveCustomModelEndpointRequest) {
    const previous = await settings.getCustomModelEndpoint(payload.endpoint.id);
    const { next, unchanged, credentials } = await prepare(payload.endpoint, previous, payload);
    next.configRevision = randomUUID();
    next.readyModelIds = next.models.filter(model =>
      (unchanged && previous?.readyModelIds?.includes(model.id) &&
        previous.models.some(item => modelIdentity(item) === modelIdentity(model))) ||
      passed.get(`${next.id}/${model.id}`) === testIdentity(next, credentials, model)
    ).map(model => model.id);
    const changed = !unchanged || JSON.stringify(previous?.models.map(modelIdentity)) !== JSON.stringify(next.models.map(modelIdentity));
    const invalidate = () => {
      discardDrafts(next.id);
      if (next.role !== "decision") modelOptions.onChatConfigChanged?.(next.id, changed);
      else if (changed) modelOptions.onDecisionConfigChanged?.(next.id);
    };
    await publishConnection(store, previous, next, credentials,
      () => settings.saveCustomModelEndpoint(next, extraAllowedHosts, invalidate),
      () => previous ? settings.saveCustomModelEndpoint(previous, extraAllowedHosts, invalidate)
        : settings.removeCustomModelEndpoint(next.id, invalidate));
    return status(next);
  }
  async function saveHosted(connection: DecisionConnection, changes: Changes) {
    const previous = (await settings.getDecisionConnection()).connection;
    const { next, unchanged, credentials } = await prepare(connection, previous, changes);
    next.configRevision = randomUUID();
    next.ready = Boolean((unchanged && previous?.ready && previous.deployment === next.deployment) ||
      passed.get(`${hostedId}/`) === testIdentity(next, credentials));
    await publishConnection(store, previous, next, credentials,
      () => settings.saveDecisionConnection(next, extraAllowedHosts, invalidateHosted),
      () => previous ? settings.saveDecisionConnection(previous, extraAllowedHosts, invalidateHosted)
        : settings.removeDecisionConnection(invalidateHosted));
    return decisionConnectionStateSchema.parse({ connection: next, keyStatus: await keyStatus(next), storageError: null });
  }
  async function missingKey(previous: ProviderConnection | null): Promise<EndpointSecurityError> {
    if (previous && previous.auth === "apiKey") {
      const status = await keyStatus(previous);
      if (!status.available) return new EndpointSecurityError("store_unavailable", status.error ?? safeStorageUnavailableMessage);
      if (status.error) return new EndpointSecurityError("key_required", status.error);
    }
    return new EndpointSecurityError("key_required", "Enter an API key to test this connection.");
  }
  function invalidateHosted() {
    discardDrafts(hostedId);
    modelOptions.onDecisionConfigChanged?.(hostedId);
  }
  ipc.handle(appSettingsChannels.getRequestDiagnostics, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length) throw new Error("Request diagnostics settings do not accept a payload.");
    return settings.getRequestDiagnostics();
  });
  ipc.handle(appSettingsChannels.setRequestDiagnostics, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length !== 1) throw new Error("Request diagnostics settings need one boolean.");
    await settings.setRequestDiagnostics(requestDiagnosticsSettingSchema.parse(args[0]));
  });
  ipc.handle(appSettingsChannels.getAlerts, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length) throw new Error("Alert settings do not accept a payload.");
    try {
      return appAlertSettingsStatusSchema.parse({
        settings: await settings.getAlerts(),
        storageError: null,
        notificationsSupported: notificationsSupported(),
      });
    } catch {
      return appAlertSettingsStatusSchema.parse({
        settings: { ...await settings.getAlerts().catch(() => ({
          decisionChime: true,
          decisionPopup: true,
          completionChime: true,
          completionPopup: true,
        })) },
        storageError: appSettingsReadErrorMessage,
        notificationsSupported: notificationsSupported(),
      });
    }
  });
  ipc.handle(appSettingsChannels.setAlerts, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length !== 1) throw new Error("Alert settings need one settings object.");
    const value = appAlertSettingsSchema.parse(args[0]);
    await settings.setAlerts(value);
    const status = appAlertSettingsStatusSchema.parse({
      settings: await settings.getAlerts(),
      storageError: null,
      notificationsSupported: notificationsSupported(),
    });
    onAlertsChanged?.(status);
    return status;
  });
  ipc.handle(appSettingsChannels.getChatModel, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length) throw new Error("Chat model settings do not accept a payload.");
    return settings.getChatModelPreference();
  });
  ipc.handle(appSettingsChannels.setChatModel, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length !== 2) throw new Error("Chat model settings need a model and reasoning effort.");
    const preference = chatModelPreferenceSchema.parse({ modelId: args[0], reasoningEffort: args[1] });
    if (!isModelAvailable(preference.modelId)) throw new Error("Choose an available model.");
    if (preference.reasoningEffort && !isEffortAvailable(preference.modelId, preference.reasoningEffort)) {
      throw new Error("Choose a reasoning effort that is available for this model.");
    }
    await settings.setChatModelPreference(preference);
  });
  ipc.handle(appSettingsChannels.getModelDefaults, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length) throw new Error("Model defaults do not accept a payload.");
    return modelDefaultsStatusSchema.parse(await settings.getModelDefaults());
  });
  ipc.handle(appSettingsChannels.setModelDefault, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length !== 1) throw new Error("A model default needs a role and model ID.");
    const request = setModelDefaultRequestSchema.parse(args[0]);
    return serialize(async () => {
      const browser = request.role === "browser";
      const builtinDriver = request.modelId === "standard" || request.modelId === "decision-1";
      const custom = request.modelId.includes("/")
        ? (await settings.getCustomModelEndpoints()).find(endpoint =>
          endpoint.models.some(model => `${endpoint.id}/${model.id}` === request.modelId))
        : undefined;
      const allowed = browser
        ? builtinDriver || custom?.role === "decision"
        : !builtinDriver && custom?.role !== "decision" && isModelAvailable(request.modelId);
      if (!allowed) throw new Error("Choose an available model.");
      const status = modelDefaultsStatusSchema.parse(await settings.setModelDefault(request.role, request.modelId));
      if (browser) modelOptions.onDecisionConfigChanged?.();
      return status;
    });
  });
  ipc.handle(appSettingsChannels.getVoicePreferences, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length) throw new Error("Voice settings do not accept a payload.");
    return settings.getVoicePreferences();
  });
  ipc.handle(appSettingsChannels.setVoicePreferences, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length !== 1) throw new Error("Voice settings need one preferences object.");
    await settings.setVoicePreferences(voicePreferencesSchema.parse(args[0]));
  });
  ipc.handle(appSettingsChannels.getPackBrowserAllSites, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length) throw new Error("Pack browser access settings do not accept a payload.");
    return settings.getPackBrowserAllSites();
  });
  ipc.handle(appSettingsChannels.setPackBrowserAllSites, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length !== 1) throw new Error("Pack browser access settings need one boolean.");
    const enabled = packBrowserAllSitesSettingSchema.parse(args[0]);
    try {
      const status = await settings.setPackBrowserAllSites(enabled);
      onPackBrowserAllSitesChanged?.(status);
      return status;
    } catch (error) {
      if (!enabled) {
        onPackBrowserAllSitesChanged?.({ enabled: false, storageError: null });
      }
      throw error;
    }
  });

  ipc.handle(appSettingsChannels.listCustomModelEndpoints, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length) throw new Error("Listing custom model endpoints does not accept a payload.");
    return serialize(async () => Promise.all((await settings.getCustomModelEndpoints()).map(status)));
  });

  ipc.handle(appSettingsChannels.saveCustomModelEndpoint, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length !== 1) throw new Error("Saving a custom model endpoint needs one payload.");
    const payload = saveCustomModelEndpointRequestSchema.parse(args[0]);
    return serialize(() => saveEndpoint(payload));
  });

  ipc.handle(appSettingsChannels.removeCustomModelEndpoint, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length !== 1) throw new Error("Removing a custom model endpoint needs an endpoint ID.");
    const { endpointId } = endpointIdRequestSchema.parse(args[0]);
    return serialize(async () => {
      const previous = await settings.getCustomModelEndpoint(endpointId);
      if (!previous) return { removed: false };
      const invalidate = () => {
        discardDrafts(endpointId);
        if (previous.role === "decision") modelOptions.onDecisionConfigChanged?.(endpointId);
        else modelOptions.onChatConfigChanged?.(endpointId, true);
      };
      await publishConnection(store, previous, null, { headers: {} },
        () => settings.removeCustomModelEndpoint(endpointId, invalidate),
        () => settings.saveCustomModelEndpoint(previous, extraAllowedHosts, invalidate));
      return { removed: true };
    });
  });

  ipc.handle(appSettingsChannels.getCustomModelEndpointKeyStatus, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length !== 1) throw new Error("Key status needs an endpoint ID.");
    const { endpointId } = endpointIdRequestSchema.parse(args[0]);
    return serialize(async () => keyStatus(await settings.getCustomModelEndpoint(endpointId)));
  });

  ipc.handle(appSettingsChannels.setCustomModelEndpointKey, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length !== 1) throw new Error("Saving a key needs an endpoint ID and key.");
    const { endpointId, apiKey } = setModelEndpointKeyRequestSchema.parse(args[0]);
    return serialize(async () => {
      const endpoint = await settings.getCustomModelEndpoint(endpointId);
      if (!endpoint) throw new Error("Save the endpoint first.");
      return (await saveEndpoint({ endpoint, apiKey })).keyStatus;
    });
  });

  ipc.handle(appSettingsChannels.removeCustomModelEndpointKey, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length !== 1) throw new Error("Removing a key needs an endpoint ID.");
    const { endpointId } = endpointIdRequestSchema.parse(args[0]);
    return serialize(async () => {
      const endpoint = await settings.getCustomModelEndpoint(endpointId);
      if (!endpoint) throw new Error("Save the endpoint first.");
      return (await saveEndpoint({ endpoint, keyAction: "clear" })).keyStatus;
    });
  });

  ipc.handle(appSettingsChannels.testCustomModelEndpointModel, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length !== 1) throw new Error("Testing a custom model needs one payload.");
    const payload = testCustomModelRequestSchema.parse(args[0]);
    const id = `${payload.endpointId}/${payload.modelId}`;
    const token = Symbol();
    try {
      const { next, credentials, unchanged, model } = await serialize(async () => {
        const previous = await settings.getCustomModelEndpoint(payload.endpointId);
        const endpoint = payload.endpoint ?? structuredClone(previous);
        if (endpoint?.id !== payload.endpointId) throw new EndpointSecurityError("endpoint_invalid", "Save the endpoint first.");
        const model = endpoint.models.find(item => item.id === payload.modelId);
        if (!model) throw new EndpointSecurityError("deployment_unknown", "Choose a model on this endpoint.");
        const draft = await prepare(endpoint, previous, { ...payload, apiKey: payload.draftKey });
        latest.set(id, token);
        passed.delete(id);
        if (draft.next.auth === "apiKey" && !draft.credentials.apiKey) {
          throw await missingKey(previous);
        }
        return { ...draft, model };
      });
      let result: ConnectionTestResult = { ok: true, code: "ok", message: "Model connection works." };
      try {
        await new CustomDecisionClient(next, model, credentials, pinnedFetch).test();
      } catch (error) {
        result = testError(error);
      }
      return await serialize(async () => {
        if (latest.get(id) !== token) return { ok: false, code: "endpoint_invalid", message: "Settings changed. Test again." };
        latest.delete(id);
        const saved = await settings.getCustomModelEndpoint(next.id);
        const exact = unchanged && saved && saved.configRevision === next.configRevision &&
          saved.credentialRevision === next.credentialRevision &&
          saved.models.some(item => modelIdentity(item) === modelIdentity(model));
        if (exact) {
          const ready = new Set(saved.readyModelIds);
          if (result.ok) ready.add(model.id);
          else ready.delete(model.id);
          try {
            await settings.saveCustomModelEndpoint({ ...saved, readyModelIds: [...ready] }, extraAllowedHosts);
          } catch {
            throw new EndpointSecurityError("store_unavailable", "Could not save the connection status. Check storage access.");
          }
          if (!result.ok && saved.role === "decision") modelOptions.onDecisionConfigChanged?.(saved.id);
        } else if (result.ok) {
          passed.set(id, testIdentity(next, credentials, model));
        }
        return connectionTestResultSchema.parse({ ...result, ready: Boolean(exact && result.ok) });
      });
    } catch (error) {
      if (latest.get(id) === token) latest.delete(id);
      return testError(error);
    }
  });

  ipc.handle(appSettingsChannels.getDecisionConnection, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length) throw new Error("Decision connection settings do not accept a payload.");
    return serialize(async () => {
      const { connection, storageError } = await settings.getDecisionConnection();
      return decisionConnectionStateSchema.parse({ connection, keyStatus: await keyStatus(connection), storageError });
    });
  });

  ipc.handle(appSettingsChannels.saveDecisionConnection, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length !== 1) throw new Error("Saving the Decision connection needs one payload.");
    const payload = saveDecisionConnectionRequestSchema.parse(args[0]);
    return serialize(() => saveHosted(payload.connection, payload));
  });

  ipc.handle(appSettingsChannels.removeDecisionConnection, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length) throw new Error("Removing the Decision connection does not accept a payload.");
    return serialize(async () => {
      const previous = (await settings.getDecisionConnection()).connection;
      if (previous) await publishConnection(store, previous, null, { headers: {} },
        () => settings.removeDecisionConnection(invalidateHosted),
        () => settings.saveDecisionConnection(previous, extraAllowedHosts, invalidateHosted));
      return decisionConnectionStateSchema.parse({ connection: null, keyStatus: await keyStatus(null), storageError: null });
    });
  });

  ipc.handle(appSettingsChannels.getDecisionConnectionKeyStatus, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length) throw new Error("Decision key status does not accept a payload.");
    return serialize(async () => keyStatus((await settings.getDecisionConnection()).connection));
  });

  ipc.handle(appSettingsChannels.setDecisionConnectionKey, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length !== 1) throw new Error("Saving the Decision key needs one payload.");
    const { apiKey } = z.object({ apiKey: z.string().min(1).max(4096) }).strict().parse(args[0]);
    return serialize(async () => {
      const connection = (await settings.getDecisionConnection()).connection;
      if (!connection) throw new Error("Save the connection first.");
      return (await saveHosted(connection, { apiKey })).keyStatus;
    });
  });

  ipc.handle(appSettingsChannels.removeDecisionConnectionKey, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length) throw new Error("Removing the Decision key does not accept a payload.");
    return serialize(async () => {
      const connection = (await settings.getDecisionConnection()).connection;
      if (!connection) throw new Error("Save the connection first.");
      return (await saveHosted(connection, { keyAction: "clear" })).keyStatus;
    });
  });

  ipc.handle(appSettingsChannels.testDecisionConnection, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length > 1) throw new Error("Testing the Decision connection accepts at most one payload.");
    const payload = testDecisionConnectionRequestSchema.parse(args[0] ?? {});
    const id = `${hostedId}/`;
    const token = Symbol();
    try {
      const { next, apiKey, credentials, unchanged } = await serialize(async () => {
        const previous = (await settings.getDecisionConnection()).connection;
        const connection = payload.connection ?? structuredClone(previous);
        if (!connection) throw new EndpointSecurityError("endpoint_invalid", "Configure a Foundry Decision-1 endpoint and deployment first.");
        const draft = await prepare(connection, previous, { apiKey: payload.draftKey });
        latest.set(id, token);
        passed.delete(id);
        const apiKey = draft.credentials.apiKey;
        if (!apiKey) throw await missingKey(previous);
        return { ...draft, apiKey };
      });
      const result = await decisionClient.testConnection({
        endpoint: next.endpoint, deployment: next.deployment, apiKey,
      });
      if (result.code === "auth_rejected" || result.code === "key_required") result.field = "key";
      else if (result.code === "deployment_unknown") result.field = "deployment";
      return await serialize(async () => {
        if (latest.get(id) !== token) return { ok: false, code: "endpoint_invalid", message: "Settings changed. Test again." };
        latest.delete(id);
        const saved = (await settings.getDecisionConnection()).connection;
        const exact = unchanged && saved && saved.configRevision === next.configRevision &&
          saved.credentialRevision === next.credentialRevision &&
          saved.deployment === next.deployment;
        if (exact) {
          try {
            await settings.saveDecisionConnection({ ...saved, ready: result.ok }, extraAllowedHosts);
          } catch {
            throw new EndpointSecurityError("store_unavailable", "Could not save the connection status. Check storage access.");
          }
          if (!result.ok) modelOptions.onDecisionConfigChanged?.(hostedId);
        } else if (result.ok) {
          passed.set(id, testIdentity(next, credentials));
        }
        return connectionTestResultSchema.parse({ ...result, ready: Boolean(exact && result.ok) });
      });
    } catch (error) {
      if (latest.get(id) === token) latest.delete(id);
      return testError(error);
    }
  });

  ipc.handle(appSettingsChannels.getPackBrowserDriver, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length) throw new Error("Browser driver settings do not accept a payload.");
    return packBrowserDriverStatusSchema.parse(await settings.getPackBrowserDriver());
  });

  ipc.handle(appSettingsChannels.setPackBrowserDriver, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length !== 1) throw new Error("Browser driver settings need one driver value.");
    const driver = packBrowserDriverSchema.parse(args[0]);
    const status = packBrowserDriverStatusSchema.parse(await settings.setPackBrowserDriver(driver));
    modelOptions.onDecisionConfigChanged?.();
    return status;
  });

  return () => {
    ipc.removeHandler(appSettingsChannels.getRequestDiagnostics);
    ipc.removeHandler(appSettingsChannels.setRequestDiagnostics);
    ipc.removeHandler(appSettingsChannels.getChatModel);
    ipc.removeHandler(appSettingsChannels.setChatModel);
    ipc.removeHandler(appSettingsChannels.getModelDefaults);
    ipc.removeHandler(appSettingsChannels.setModelDefault);
    ipc.removeHandler(appSettingsChannels.getVoicePreferences);
    ipc.removeHandler(appSettingsChannels.setVoicePreferences);
    ipc.removeHandler(appSettingsChannels.getPackBrowserAllSites);
    ipc.removeHandler(appSettingsChannels.setPackBrowserAllSites);
    ipc.removeHandler(appSettingsChannels.getAlerts);
    ipc.removeHandler(appSettingsChannels.setAlerts);
    ipc.removeHandler(appSettingsChannels.listCustomModelEndpoints);
    ipc.removeHandler(appSettingsChannels.saveCustomModelEndpoint);
    ipc.removeHandler(appSettingsChannels.removeCustomModelEndpoint);
    ipc.removeHandler(appSettingsChannels.getCustomModelEndpointKeyStatus);
    ipc.removeHandler(appSettingsChannels.setCustomModelEndpointKey);
    ipc.removeHandler(appSettingsChannels.removeCustomModelEndpointKey);
    ipc.removeHandler(appSettingsChannels.testCustomModelEndpointModel);
    ipc.removeHandler(appSettingsChannels.getDecisionConnection);
    ipc.removeHandler(appSettingsChannels.saveDecisionConnection);
    ipc.removeHandler(appSettingsChannels.removeDecisionConnection);
    ipc.removeHandler(appSettingsChannels.getDecisionConnectionKeyStatus);
    ipc.removeHandler(appSettingsChannels.setDecisionConnectionKey);
    ipc.removeHandler(appSettingsChannels.removeDecisionConnectionKey);
    ipc.removeHandler(appSettingsChannels.testDecisionConnection);
    ipc.removeHandler(appSettingsChannels.getPackBrowserDriver);
    ipc.removeHandler(appSettingsChannels.setPackBrowserDriver);
  };
}
