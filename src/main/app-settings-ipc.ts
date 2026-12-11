import type { IpcMain, IpcMainInvokeEvent } from "electron";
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
  modelEndpointKeyStatusSchema,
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
  type ConnectionTestErrorCode,
  type ConnectionTestResult,
  type CustomModelEndpoint,
  type CustomModelEntry,
  type ModelEndpointKeyStatus,
  type PackBrowserAllSitesStatus,
} from "../shared/app-settings.js";
import { voicePreferencesSchema } from "../shared/voice.js";
import { appSettingsReadErrorMessage, type AppSettingsStore } from "./app-settings-store.js";
import {
  DECISION_SECRET_KEY_ID,
  endpointSecretKeyId,
  safeStorageUnavailableMessage,
  type ModelEndpointSecretStore,
} from "./model-endpoint-secret-store.js";
import {
  createPinnedFetch,
  EndpointSecurityError,
  normalizeDecisionEndpoint,
  normalizeModelEndpointBaseUrl,
  type PinnedFetch,
  type PinnedRequestOptions,
} from "./model-endpoint-security.js";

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
  getEntraToken?: () => Promise<string>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function mapHttpStatusToError(status: number): { code: ConnectionTestErrorCode; message: string } {
  if (status === 401 || status === 403) {
    return { code: "auth_rejected", message: "Authentication was rejected. Check your API key or sign-in." };
  }
  if (status === 404) {
    return { code: "deployment_unknown", message: "The deployment or model was not found at this endpoint." };
  }
  if (status === 429) {
    return { code: "rate_limited", message: "The service is rate limited. Try again shortly." };
  }
  if (status >= 500) {
    return { code: "provider_unavailable", message: "The service is unavailable. Check the endpoint and deployment." };
  }
  return { code: "invalid_response", message: `The service returned an unexpected status (${status}).` };
}

function unavailableKeyStatus(): ModelEndpointKeyStatus {
  return { configured: false, available: false, error: safeStorageUnavailableMessage };
}

export function createMinimalDecisionTestClient(
  pinnedFetch: PinnedFetch = createPinnedFetch(),
  requestOptions: Partial<PinnedRequestOptions> = {},
): DecisionTestClient {
  return {
    async testConnection({ endpoint, deployment, apiKey, timeoutMs = 10_000 }): Promise<ConnectionTestResult> {
      let targetUrl: string;
      try {
        targetUrl = normalizeDecisionEndpoint(
          endpoint,
          requestOptions.extraAllowedHosts ? { extraAllowedHosts: requestOptions.extraAllowedHosts } : {},
        );
      } catch (error) {
        if (error instanceof EndpointSecurityError) {
          return { ok: false, code: error.code, message: error.message };
        }
        return { ok: false, code: "endpoint_invalid", message: "Endpoint is invalid. Check the URL and route." };
      }

      try {
        const response = await pinnedFetch(targetUrl, {
          ...requestOptions,
          providerKind: "decision",
          method: "POST",
          timeoutMs,
          headers: {
            "content-type": "application/json",
            "api-key": apiKey,
          },
          body: JSON.stringify({
            model: deployment,
            state: "Page ready: button [1] Continue is visible.",
            questions: [
              { id: "ready", type: "noul", prompt: "Is the page ready?" },
            ],
          }),
        });

        if (response.status < 200 || response.status >= 300) {
          const mapped = mapHttpStatusToError(response.status);
          return { ok: false, code: mapped.code, message: mapped.message };
        }

        let parsed: unknown;
        try {
          parsed = JSON.parse(response.bodyText);
        } catch {
          return { ok: false, code: "invalid_response", message: "The Decision service returned invalid JSON." };
        }
        if (!isRecord(parsed) || parsed.answers === undefined) {
          return { ok: false, code: "invalid_response", message: "The Decision service returned an incomplete response." };
        }
        if (
          typeof parsed.model === "string" &&
          parsed.model !== deployment &&
          parsed.model !== `microsoft-${deployment}`
        ) {
          return { ok: false, code: "invalid_response", message: "The Decision service returned a mismatched model name." };
        }
        return { ok: true, code: "ok", message: "Decision connection works." };
      } catch (error) {
        if (error instanceof EndpointSecurityError) {
          return { ok: false, code: error.code, message: error.message };
        }
        return { ok: false, code: "provider_unavailable", message: "The service is unavailable. Check the endpoint and deployment." };
      }
    },
  };
}

async function testCustomModelConnection(
  endpoint: CustomModelEndpoint,
  model: CustomModelEntry,
  credential: { kind: "apiKey" | "bearer"; value: string },
  pinnedFetch: PinnedFetch,
  requestOptions: Partial<PinnedRequestOptions>,
): Promise<ConnectionTestResult> {
  let baseUrl: string;
  try {
    baseUrl = normalizeModelEndpointBaseUrl(
      endpoint.baseUrl,
      endpoint.type,
      requestOptions.extraAllowedHosts ? { extraAllowedHosts: requestOptions.extraAllowedHosts } : {},
    );
  } catch (error) {
    if (error instanceof EndpointSecurityError) {
      return { ok: false, code: error.code, message: error.message };
    }
    return { ok: false, code: "endpoint_invalid", message: "Endpoint is invalid. Check the URL and route." };
  }

  let targetUrl: string;
  const headers: Record<string, string> = { "content-type": "application/json" };
  let body: string;

  if (endpoint.type === "anthropic") {
    targetUrl = baseUrl.endsWith("/v1") ? `${baseUrl}/messages` : `${baseUrl}/v1/messages`;
    headers["x-api-key"] = credential.value;
    headers["anthropic-version"] = "2023-06-01";
    body = JSON.stringify({
      model: model.deployment,
      max_tokens: 16,
      messages: [{ role: "user", content: "Reply with OK." }],
    });
  } else if (endpoint.wireApi === "responses") {
    targetUrl = `${baseUrl}/responses`;
    if (credential.kind === "bearer" || endpoint.type === "openai") {
      headers["authorization"] = `Bearer ${credential.value}`;
    } else {
      headers["api-key"] = credential.value;
    }
    body = JSON.stringify({
      model: model.deployment,
      input: "Reply with OK.",
      max_output_tokens: 16,
      store: false,
    });
  } else {
    targetUrl = `${baseUrl}/chat/completions`;
    if (credential.kind === "bearer" || endpoint.type === "openai") {
      headers["authorization"] = `Bearer ${credential.value}`;
    } else {
      headers["api-key"] = credential.value;
    }
    body = JSON.stringify({
      model: model.deployment,
      messages: [{ role: "user", content: "Reply with OK." }],
      max_tokens: 16,
    });
  }

  try {
    const response = await pinnedFetch(targetUrl, {
      ...requestOptions,
      providerKind: endpoint.type,
      method: "POST",
      timeoutMs: 10_000,
      headers,
      body,
    });
    if (response.status < 200 || response.status >= 300) {
      const mapped = mapHttpStatusToError(response.status);
      return { ok: false, code: mapped.code, message: mapped.message };
    }
    try {
      const parsed: unknown = JSON.parse(response.bodyText);
      if (!isRecord(parsed)) {
        return { ok: false, code: "invalid_response", message: "The service returned an unexpected response." };
      }
    } catch {
      return { ok: false, code: "invalid_response", message: "The service returned invalid JSON." };
    }
    return { ok: true, code: "ok", message: "Model connection works." };
  } catch (error) {
    if (error instanceof EndpointSecurityError) {
      return { ok: false, code: error.code, message: error.message };
    }
    return { ok: false, code: "provider_unavailable", message: "The service is unavailable. Check the endpoint and deployment." };
  }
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
    createMinimalDecisionTestClient(pinnedFetch, pinnedRequestOptions);

  const getEndpointKeyStatus = async (endpointId: string): Promise<ModelEndpointKeyStatus> => {
    if (!modelOptions.secretStore) return unavailableKeyStatus();
    return modelOptions.secretStore.getKeyStatus(endpointSecretKeyId(endpointId));
  };

  const getDecisionKeyStatus = async (): Promise<ModelEndpointKeyStatus> => {
    if (!modelOptions.secretStore) return unavailableKeyStatus();
    return modelOptions.secretStore.getKeyStatus(DECISION_SECRET_KEY_ID);
  };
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
    if (request.modelId !== "standard" && request.modelId !== "decision-1" &&
        !isModelAvailable(request.modelId)) {
      throw new Error("Choose an available model.");
    }
    return modelDefaultsStatusSchema.parse(
      await settings.setModelDefault(request.role, request.modelId),
    );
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
    const endpoints = await settings.getCustomModelEndpoints();
    const results = await Promise.all(
      endpoints.map(async endpoint => ({
        endpoint,
        keyStatus: endpoint.auth === "apiKey"
          ? await getEndpointKeyStatus(endpoint.id)
          : { configured: false, available: true, error: null },
      })),
    );
    return z.array(customModelEndpointWithStatusSchema).parse(results);
  });

  ipc.handle(appSettingsChannels.saveCustomModelEndpoint, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length !== 1) throw new Error("Saving a custom model endpoint needs one payload.");
    const payload = saveCustomModelEndpointRequestSchema.parse(args[0]);
    const { endpoint: saved, previousEndpoint } = await settings.saveCustomModelEndpoint(
      payload.endpoint,
      extraAllowedHosts,
    );
    const trimmedKey = payload.apiKey?.trim();
    if (trimmedKey && saved.auth === "apiKey") {
      if (!modelOptions.secretStore) throw new Error(safeStorageUnavailableMessage);
      await modelOptions.secretStore.setKey(endpointSecretKeyId(saved.id), trimmedKey);
    } else if (
      modelOptions.secretStore &&
      previousEndpoint &&
      (previousEndpoint.baseUrl !== saved.baseUrl ||
        previousEndpoint.type !== saved.type ||
        saved.auth === "entra")
    ) {
      await modelOptions.secretStore.removeKey(endpointSecretKeyId(saved.id));
    }
    const keyStatus = saved.auth === "apiKey"
      ? await getEndpointKeyStatus(saved.id)
      : { configured: false, available: true, error: null };
    return customModelEndpointWithStatusSchema.parse({ endpoint: saved, keyStatus });
  });

  ipc.handle(appSettingsChannels.removeCustomModelEndpoint, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length !== 1) throw new Error("Removing a custom model endpoint needs an endpoint ID.");
    const { endpointId } = endpointIdRequestSchema.parse(args[0]);
    const removed = await settings.removeCustomModelEndpoint(endpointId);
    if (modelOptions.secretStore) {
      await modelOptions.secretStore.removeKey(endpointSecretKeyId(endpointId));
    }
    return z.object({ removed: z.boolean() }).strict().parse({ removed });
  });

  ipc.handle(appSettingsChannels.getCustomModelEndpointKeyStatus, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length !== 1) throw new Error("Key status needs an endpoint ID.");
    const { endpointId } = endpointIdRequestSchema.parse(args[0]);
    return modelEndpointKeyStatusSchema.parse(await getEndpointKeyStatus(endpointId));
  });

  ipc.handle(appSettingsChannels.setCustomModelEndpointKey, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length !== 1) throw new Error("Saving a key needs an endpoint ID and key.");
    const { endpointId, apiKey } = setModelEndpointKeyRequestSchema.parse(args[0]);
    if (!modelOptions.secretStore) throw new Error(safeStorageUnavailableMessage);
    await modelOptions.secretStore.setKey(endpointSecretKeyId(endpointId), apiKey);
    return modelEndpointKeyStatusSchema.parse(await getEndpointKeyStatus(endpointId));
  });

  ipc.handle(appSettingsChannels.removeCustomModelEndpointKey, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length !== 1) throw new Error("Removing a key needs an endpoint ID.");
    const { endpointId } = endpointIdRequestSchema.parse(args[0]);
    if (modelOptions.secretStore) {
      await modelOptions.secretStore.removeKey(endpointSecretKeyId(endpointId));
    }
    return modelEndpointKeyStatusSchema.parse(await getEndpointKeyStatus(endpointId));
  });

  ipc.handle(appSettingsChannels.testCustomModelEndpointModel, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length !== 1) throw new Error("Testing a custom model needs one payload.");
    const payload = testCustomModelRequestSchema.parse(args[0]);
    const endpoint = payload.endpoint ?? (await settings.getCustomModelEndpoint(payload.endpointId));
    if (!endpoint || endpoint.id !== payload.endpointId) {
      return connectionTestResultSchema.parse({
        ok: false,
        code: "endpoint_invalid",
        message: "The selected endpoint was not found.",
      });
    }
    const model = endpoint.models.find(item => item.id === payload.modelId);
    if (!model) {
      return connectionTestResultSchema.parse({
        ok: false,
        code: "deployment_unknown",
        message: "The selected model was not found on this endpoint.",
      });
    }
    let credential: { kind: "apiKey" | "bearer"; value: string };
    if (endpoint.auth === "entra") {
      if (!modelOptions.getEntraToken) {
        return connectionTestResultSchema.parse({
          ok: false,
          code: "sign_in_unavailable",
          message: "Microsoft Entra ID sign-in is unavailable.",
        });
      }
      try {
        const token = await modelOptions.getEntraToken();
        if (!token) {
          return connectionTestResultSchema.parse({
            ok: false,
            code: "sign_in_unavailable",
            message: "Microsoft Entra ID sign-in is unavailable.",
          });
        }
        credential = { kind: "bearer", value: token };
      } catch {
        return connectionTestResultSchema.parse({
          ok: false,
          code: "sign_in_unavailable",
          message: "Microsoft Entra ID sign-in failed.",
        });
      }
    } else {
      const draft = payload.draftKey?.trim();
      const key = draft || (modelOptions.secretStore
        ? await modelOptions.secretStore.getKey(endpointSecretKeyId(endpoint.id)).catch(() => null)
        : null);
      if (!key) {
        return connectionTestResultSchema.parse({
          ok: false,
          code: "key_required",
          message: "Enter an API key for this endpoint.",
        });
      }
      credential = { kind: "apiKey", value: key };
    }
    const result = await testCustomModelConnection(
      endpoint,
      model,
      credential,
      pinnedFetch,
      pinnedRequestOptions,
    );
    return connectionTestResultSchema.parse(result);
  });

  ipc.handle(appSettingsChannels.getDecisionConnection, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length) throw new Error("Decision connection settings do not accept a payload.");
    const { connection, storageError } = await settings.getDecisionConnection();
    const keyStatus = connection?.auth === "apiKey"
      ? await getDecisionKeyStatus()
      : { configured: false, available: true, error: null };
    return decisionConnectionStateSchema.parse({ connection, keyStatus, storageError });
  });

  ipc.handle(appSettingsChannels.saveDecisionConnection, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length !== 1) throw new Error("Saving the Decision connection needs one payload.");
    const payload = saveDecisionConnectionRequestSchema.parse(args[0]);
    const { connection: saved, previousConnection } = await settings.saveDecisionConnection(
      payload.connection,
      extraAllowedHosts,
    );
    const trimmedKey = payload.apiKey?.trim();
    if (trimmedKey && saved.auth === "apiKey") {
      if (!modelOptions.secretStore) throw new Error(safeStorageUnavailableMessage);
      await modelOptions.secretStore.setKey(DECISION_SECRET_KEY_ID, trimmedKey);
    } else if (
      modelOptions.secretStore &&
      previousConnection &&
      (previousConnection.endpoint !== saved.endpoint || saved.auth === "entra")
    ) {
      await modelOptions.secretStore.removeKey(DECISION_SECRET_KEY_ID);
    }
    const keyStatus = saved.auth === "apiKey"
      ? await getDecisionKeyStatus()
      : { configured: false, available: true, error: null };
    return decisionConnectionStateSchema.parse({
      connection: saved,
      keyStatus,
      storageError: null,
    });
  });

  ipc.handle(appSettingsChannels.removeDecisionConnection, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length) throw new Error("Removing the Decision connection does not accept a payload.");
    await settings.removeDecisionConnection();
    if (modelOptions.secretStore) {
      await modelOptions.secretStore.removeKey(DECISION_SECRET_KEY_ID);
    }
    return decisionConnectionStateSchema.parse({
      connection: null,
      keyStatus: await getDecisionKeyStatus(),
      storageError: null,
    });
  });

  ipc.handle(appSettingsChannels.getDecisionConnectionKeyStatus, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length) throw new Error("Decision key status does not accept a payload.");
    return modelEndpointKeyStatusSchema.parse(await getDecisionKeyStatus());
  });

  ipc.handle(appSettingsChannels.setDecisionConnectionKey, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length !== 1) throw new Error("Saving the Decision key needs one payload.");
    const { apiKey } = z.object({ apiKey: z.string().min(1).max(4096) }).strict().parse(args[0]);
    if (!modelOptions.secretStore) throw new Error(safeStorageUnavailableMessage);
    await modelOptions.secretStore.setKey(DECISION_SECRET_KEY_ID, apiKey);
    return modelEndpointKeyStatusSchema.parse(await getDecisionKeyStatus());
  });

  ipc.handle(appSettingsChannels.removeDecisionConnectionKey, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length) throw new Error("Removing the Decision key does not accept a payload.");
    if (modelOptions.secretStore) {
      await modelOptions.secretStore.removeKey(DECISION_SECRET_KEY_ID);
    }
    return modelEndpointKeyStatusSchema.parse(await getDecisionKeyStatus());
  });

  ipc.handle(appSettingsChannels.testDecisionConnection, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length > 1) throw new Error("Testing the Decision connection accepts at most one payload.");
    const payload = testDecisionConnectionRequestSchema.parse(args[0] ?? {});
    const connection = payload.connection ?? (await settings.getDecisionConnection()).connection;
    if (!connection) {
      return connectionTestResultSchema.parse({
        ok: false,
        code: "endpoint_invalid",
        message: "Configure a Foundry Decision-1 endpoint and deployment first.",
      });
    }
    const draft = payload.draftKey?.trim();
    const apiKey = draft || (modelOptions.secretStore
      ? await modelOptions.secretStore.getKey(DECISION_SECRET_KEY_ID).catch(() => null)
      : null);
    if (!apiKey) {
      return connectionTestResultSchema.parse({
        ok: false,
        code: "key_required",
        message: "Enter an API key for this endpoint.",
      });
    }
    const result = await decisionClient.testConnection({
      endpoint: connection.endpoint,
      deployment: connection.deployment,
      apiKey,
    });
    return connectionTestResultSchema.parse(result);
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
    return packBrowserDriverStatusSchema.parse(await settings.setPackBrowserDriver(driver));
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
