import { z } from "zod";

export const appSettingsChannels = {
  getChatModel: "app-settings:get-chat-model",
  setChatModel: "app-settings:set-chat-model",
  getModelDefaults: "app-settings:get-model-defaults",
  setModelDefault: "app-settings:set-model-default",
  getRequestDiagnostics: "app-settings:get-request-diagnostics",
  setRequestDiagnostics: "app-settings:set-request-diagnostics",
  getVoicePreferences: "app-settings:get-voice-preferences",
  setVoicePreferences: "app-settings:set-voice-preferences",
  getPackBrowserAllSites: "app-settings:get-pack-browser-all-sites",
  setPackBrowserAllSites: "app-settings:set-pack-browser-all-sites",
  packBrowserAllSitesChanged: "app-settings:pack-browser-all-sites-changed",
  getAlerts: "app-settings:get-alerts",
  setAlerts: "app-settings:set-alerts",
  alertsChanged: "app-settings:alerts-changed",
  listCustomModelEndpoints: "app-settings:list-custom-model-endpoints",
  saveCustomModelEndpoint: "app-settings:save-custom-model-endpoint",
  removeCustomModelEndpoint: "app-settings:remove-custom-model-endpoint",
  getCustomModelEndpointKeyStatus: "app-settings:get-custom-model-endpoint-key-status",
  setCustomModelEndpointKey: "app-settings:set-custom-model-endpoint-key",
  removeCustomModelEndpointKey: "app-settings:remove-custom-model-endpoint-key",
  testCustomModelEndpointModel: "app-settings:test-custom-model-endpoint-model",
  getDecisionConnection: "app-settings:get-decision-connection",
  saveDecisionConnection: "app-settings:save-decision-connection",
  removeDecisionConnection: "app-settings:remove-decision-connection",
  getDecisionConnectionKeyStatus: "app-settings:get-decision-connection-key-status",
  setDecisionConnectionKey: "app-settings:set-decision-connection-key",
  removeDecisionConnectionKey: "app-settings:remove-decision-connection-key",
  testDecisionConnection: "app-settings:test-decision-connection",
  getPackBrowserDriver: "app-settings:get-pack-browser-driver",
  setPackBrowserDriver: "app-settings:set-pack-browser-driver",
} as const;

export const requestDiagnosticsSettingSchema = z.boolean();
export const packBrowserAllSitesSettingSchema = z.boolean();
export const appAlertSettingsSchema = z.object({
  decisionChime: z.boolean(),
  decisionPopup: z.boolean(),
  completionChime: z.boolean(),
  completionPopup: z.boolean(),
}).strict();
export type AppAlertSettings = z.infer<typeof appAlertSettingsSchema>;
export const defaultAppAlertSettings: AppAlertSettings = {
  decisionChime: true,
  decisionPopup: true,
  completionChime: true,
  completionPopup: true,
};
export const appAlertSettingsStatusSchema = z.object({
  settings: appAlertSettingsSchema,
  storageError: z.string().nullable(),
  notificationsSupported: z.boolean(),
}).strict();
export type AppAlertSettingsStatus = z.infer<typeof appAlertSettingsStatusSchema>;

export const packBrowserAllSitesStatusSchema = z.object({
  enabled: z.boolean(),
  storageError: z.string().nullable()
}).strict();
export type PackBrowserAllSitesStatus = z.infer<typeof packBrowserAllSitesStatusSchema>;

export const chatModelPreferenceSchema = z.object({
  modelId: z.string().min(1).max(256),
  reasoningEffort: z.string().max(64)
}).strict();

export const chatModelPreferenceResultSchema = z.object({
  preference: chatModelPreferenceSchema.nullable(),
  storageError: z.string().nullable(),
  migrationWarning: z.string().nullable()
}).strict();

export type ChatModelPreference = z.infer<typeof chatModelPreferenceSchema>;
export type ChatModelPreferenceResult = z.infer<typeof chatModelPreferenceResultSchema>;
export const modelRoleSchema = z.enum(["chat", "browser", "director-worker"]);
export type ModelRole = z.infer<typeof modelRoleSchema>;
export const modelDefaultsSchema = z.object({
  chat: z.string().min(1).max(256).optional(),
  browser: z.string().min(1).max(256).optional(),
  "director-worker": z.string().min(1).max(256).optional(),
}).strict();
export type ModelDefaults = z.infer<typeof modelDefaultsSchema>;
export const modelDefaultsStatusSchema = z.object({
  defaults: modelDefaultsSchema,
  storageError: z.string().nullable(),
}).strict();
export type ModelDefaultsStatus = z.infer<typeof modelDefaultsStatusSchema>;
export const setModelDefaultRequestSchema = z.object({
  role: modelRoleSchema,
  modelId: z.string().min(1).max(256),
}).strict();

export const customModelProviderTypeSchema = z.enum(["openai", "azure", "anthropic"]);
export type CustomModelProviderType = z.infer<typeof customModelProviderTypeSchema>;

export const customModelWireApiSchema = z.enum(["responses", "completions"]);
export type CustomModelWireApi = z.infer<typeof customModelWireApiSchema>;

export const customModelAuthMethodSchema = z.enum(["apiKey", "none"]);
export type CustomModelAuthMethod = z.infer<typeof customModelAuthMethodSchema>;
export const decisionAuthMethodSchema = z.enum(["apiKey", "entra"]);

export const customModelReasoningEffortSchema = z.enum([
  "none",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
]);
export type CustomModelReasoningEffort = z.infer<typeof customModelReasoningEffortSchema>;

export const customModelVisionCapabilitiesSchema = z.object({
  enabled: z.boolean(),
  supportedMediaTypes: z.array(z.string().min(1).max(64)).max(16).optional(),
  maxPromptImages: z.number().int().positive().max(100).optional(),
  maxPromptImageSize: z.number().int().positive().max(104_857_600).optional(),
}).strict();
export type CustomModelVisionCapabilities = z.infer<typeof customModelVisionCapabilitiesSchema>;

export const customModelCapabilitiesSchema = z.object({
  structuredOutput: z.boolean(),
  toolCalling: z.boolean(),
  vision: customModelVisionCapabilitiesSchema,
  reasoningEfforts: z.array(customModelReasoningEffortSchema).max(6),
}).strict();
export type CustomModelCapabilities = z.infer<typeof customModelCapabilitiesSchema>;

export const customModelLimitsSchema = z.object({
  maxPromptTokens: z.number().int().positive(),
  maxContextWindowTokens: z.number().int().positive(),
  maxOutputTokens: z.number().int().positive(),
}).strict().superRefine((limits, ctx) => {
  if (limits.maxPromptTokens > limits.maxContextWindowTokens) {
    ctx.addIssue({
      code: "custom",
      path: ["maxPromptTokens"],
      message: "Maximum prompt tokens cannot exceed maximum context window tokens.",
    });
  }
  if (limits.maxOutputTokens > limits.maxContextWindowTokens) {
    ctx.addIssue({
      code: "custom",
      path: ["maxOutputTokens"],
      message: "Maximum output tokens cannot exceed maximum context window tokens.",
    });
  }
});
export type CustomModelLimits = z.infer<typeof customModelLimitsSchema>;

const safeIdentifierPattern = /^[A-Za-z0-9._-]+$/;

export const customModelEntrySchema = z.object({
  id: z.string().min(1).max(128).regex(safeIdentifierPattern, "Model ID may only use letters, numbers, dots, underscores, and hyphens."),
  deployment: z.string().min(1).max(128),
  label: z.string().min(1).max(128),
  modelId: z.string().min(1).max(128).optional(),
  capabilities: customModelCapabilitiesSchema,
  limits: customModelLimitsSchema,
}).strict().superRefine((model, ctx) => {
  const needsBaseModel =
    model.capabilities.structuredOutput ||
    model.capabilities.toolCalling ||
    model.capabilities.reasoningEfforts.length > 0;
  if (needsBaseModel && (!model.modelId || !model.modelId.trim())) {
    ctx.addIssue({
      code: "custom",
      path: ["modelId"],
      message: "A supported base model ID is required when structured output, tool calling, or reasoning effort is enabled.",
    });
  }
});
export type CustomModelEntry = z.infer<typeof customModelEntrySchema>;

export const customModelEndpointSchema = z.object({
  id: z.string().min(1).max(64).regex(safeIdentifierPattern, "Endpoint ID may only use letters, numbers, dots, underscores, and hyphens."),
  name: z.string().min(1).max(100),
  type: customModelProviderTypeSchema,
  role: z.enum(["chat", "decision"]).optional(),
  configRevision: z.string().uuid().optional(),
  credentialRevision: z.string().uuid().optional(),
  hasCustomHeaders: z.boolean().optional(),
  readyModelIds: z.array(z.string()).max(64).optional(),
  wireApi: customModelWireApiSchema.optional(),
  baseUrl: z.string().min(1).max(500),
  auth: customModelAuthMethodSchema,
  models: z.array(customModelEntrySchema).min(1).max(64),
}).strict().superRefine((endpoint, ctx) => {
  if (endpoint.type === "anthropic" && (endpoint.role === "decision" || endpoint.auth === "none")) {
    ctx.addIssue({ code: "custom", message: "Use Anthropic with a Chat API key." });
  }
  const seenIds = new Set<string>();
  for (let i = 0; i < endpoint.models.length; i++) {
    const model = endpoint.models[i]!;
    if (seenIds.has(model.id)) {
      ctx.addIssue({
        code: "custom",
        path: ["models", i, "id"],
        message: `Duplicate model ID "${model.id}" within endpoint.`,
      });
    }
    seenIds.add(model.id);
  }
});
export type CustomModelEndpoint = z.infer<typeof customModelEndpointSchema>;

export const customModelEndpointsListSchema = z.array(customModelEndpointSchema).max(32).superRefine((endpoints, ctx) => {
  const seenIds = new Set<string>();
  for (let i = 0; i < endpoints.length; i++) {
    const endpoint = endpoints[i]!;
    if (seenIds.has(endpoint.id)) {
      ctx.addIssue({
        code: "custom",
        path: [i, "id"],
        message: `Duplicate endpoint ID "${endpoint.id}".`,
      });
    }
    seenIds.add(endpoint.id);
  }
});

export const modelEndpointKeyStatusSchema = z.object({
  configured: z.boolean(),
  available: z.boolean(),
  error: z.string().nullable(),
}).strict();
export type ModelEndpointKeyStatus = z.infer<typeof modelEndpointKeyStatusSchema>;

export const customModelEndpointWithStatusSchema = z.object({
  endpoint: customModelEndpointSchema,
  keyStatus: modelEndpointKeyStatusSchema,
  customHeadersSaved: z.boolean().optional(),
  readyModelIds: z.array(z.string()).optional(),
}).strict();
export type CustomModelEndpointWithStatus = z.infer<typeof customModelEndpointWithStatusSchema>;

const credentialAction = z.enum(["keep", "replace", "clear"]);
const credentialChanges = {
  keyAction: credentialAction.optional(),
  customHeadersAction: credentialAction.optional(),
  customHeaders: z.string().max(100_000).optional(),
};

export const saveCustomModelEndpointRequestSchema = z.object({
  ...credentialChanges,
  endpoint: customModelEndpointSchema,
  apiKey: z.string().max(4096).optional(),
}).strict();
export type SaveCustomModelEndpointRequest = z.infer<typeof saveCustomModelEndpointRequestSchema>;

export const setModelEndpointKeyRequestSchema = z.object({
  endpointId: z.string().min(1).max(64).regex(safeIdentifierPattern),
  apiKey: z.string().min(1).max(4096),
}).strict();
export type SetModelEndpointKeyRequest = z.infer<typeof setModelEndpointKeyRequestSchema>;

export const endpointIdRequestSchema = z.object({
  endpointId: z.string().min(1).max(64).regex(safeIdentifierPattern),
}).strict();

export const testCustomModelRequestSchema = z.object({
  ...credentialChanges,
  endpointId: z.string().min(1).max(64).regex(safeIdentifierPattern),
  modelId: z.string().min(1).max(128).regex(safeIdentifierPattern),
  endpoint: customModelEndpointSchema.optional(),
  draftKey: z.string().max(4096).optional(),
}).strict();
export type TestCustomModelRequest = z.infer<typeof testCustomModelRequestSchema>;

export const connectionTestErrorCodeSchema = z.enum([
  "ok",
  "endpoint_invalid",
  "key_required",
  "sign_in_unavailable",
  "store_unavailable",
  "auth_rejected",
  "deployment_unknown",
  "invalid_response",
  "rate_limited",
  "timeout",
  "redirect_rejected",
  "forbidden_destination",
  "provider_unavailable",
]);
export type ConnectionTestErrorCode = z.infer<typeof connectionTestErrorCodeSchema>;

export const connectionTestResultSchema = z.object({
  ready: z.boolean().optional(),
  ok: z.boolean(),
  code: connectionTestErrorCodeSchema,
  message: z.string().min(1).max(500),
  field: z.enum(["endpoint", "deployment", "key"]).optional(),
}).strict();
export type ConnectionTestResult = z.infer<typeof connectionTestResultSchema>;

export const decisionConnectionSchema = z.object({
  configRevision: z.string().uuid().optional(),
  credentialRevision: z.string().uuid().optional(),
  ready: z.boolean().optional(),
  endpoint: z.string().min(1).max(500),
  deployment: z.string().min(1).max(128),
  auth: decisionAuthMethodSchema,
}).strict();
export type DecisionConnection = z.infer<typeof decisionConnectionSchema>;

export const decisionConnectionStateSchema = z.object({
  connection: decisionConnectionSchema.nullable(),
  keyStatus: modelEndpointKeyStatusSchema,
  storageError: z.string().nullable(),
}).strict();
export type DecisionConnectionState = z.infer<typeof decisionConnectionStateSchema>;

export const saveDecisionConnectionRequestSchema = z.object({
  connection: decisionConnectionSchema,
  apiKey: z.string().max(4096).optional(),
}).strict();
export type SaveDecisionConnectionRequest = z.infer<typeof saveDecisionConnectionRequestSchema>;

export const testDecisionConnectionRequestSchema = z.object({
  connection: decisionConnectionSchema.optional(),
  draftKey: z.string().max(4096).optional(),
}).strict();
export type TestDecisionConnectionRequest = z.infer<typeof testDecisionConnectionRequestSchema>;

export const packBrowserDriverSchema = z.enum(["standard", "decision-1"]);
export type PackBrowserDriver = z.infer<typeof packBrowserDriverSchema>;

export const packBrowserDriverStatusSchema = z.object({
  driver: packBrowserDriverSchema,
  storageError: z.string().nullable(),
}).strict();
export type PackBrowserDriverStatus = z.infer<typeof packBrowserDriverStatusSchema>;
