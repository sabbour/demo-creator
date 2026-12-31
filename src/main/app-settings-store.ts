import { randomUUID } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { lstat, mkdir, open, readFile, readdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import {
  appAlertSettingsSchema,
  chatModelPreferenceSchema,
  customModelEndpointSchema,
  customModelEndpointsListSchema,
  decisionConnectionSchema,
  defaultAppAlertSettings,
  packBrowserAllSitesSettingSchema,
  packBrowserDriverSchema,
  modelDefaultsSchema,
  requestDiagnosticsSettingSchema,
  type ChatModelPreference,
  type AppAlertSettings,
  type CustomModelEndpoint,
  type DecisionConnection,
  type PackBrowserAllSitesStatus,
  type PackBrowserDriver,
  type PackBrowserDriverStatus,
  type ModelDefaults,
  type ModelDefaultsStatus,
  type ModelRole,
} from "../shared/app-settings.js";
import { normalizeDecisionEndpoint, normalizeModelEndpointBaseUrl } from "./model-endpoint-security.js";
import { defaultVoicePreferences, voicePreferencesSchema, type VoicePreferences } from "../shared/voice.js";
import { parseProjectSettings } from "./project-settings-format.js";
import { isSavedTools } from "./video-tools-settings-format.js";
import { savedSpeechConfigurationSchema, type SavedSpeechConfiguration } from "../shared/narration.js";

export const appSettingsReadErrorMessage =
  "Demo Creator could not read app-settings.json. Saved settings are not available, and setting changes cannot be saved.";
export const appSettingsMigrationWarningMessage =
  "Demo Creator imported settings but could not save the upgrade. The imported settings are available for this session only.";
const maxBytes = 1_048_576;
const invalidLegacy = Object.freeze({ invalidLegacyFile: true });
const identityPattern = /^[a-f0-9]{64}$/;

interface DocumentV2 {
  schemaVersion: 2;
  copilot?: unknown;
  videoTools?: unknown;
  voice?: unknown;
  projects?: Record<string, unknown>;
  packPreview?: unknown;
  showRequestDiagnostics?: boolean;
  packBrowserAllSites?: boolean;
  alerts?: unknown;
  customModelEndpoints?: CustomModelEndpoint[];
  decisionConnection?: DecisionConnection;
  packBrowserDriver?: PackBrowserDriver;
  modelDefaults?: ModelDefaults;
  narration?: SavedSpeechConfiguration;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isInvalidLegacy(value: unknown): boolean {
  return isRecord(value) && Object.keys(value).length === 1 && value.invalidLegacyFile === true;
}

function code(error: unknown): string | undefined {
  return isRecord(error) && typeof error.code === "string" ? error.code : undefined;
}

function migrateCustomModelSettings(raw: unknown): { value: unknown; changed: boolean } {
  if (!isRecord(raw)) {
    return { value: raw, changed: false };
  }
  let changed = false;
  let endpoints = raw.customModelEndpoints;
  if (Array.isArray(endpoints)) {
    endpoints = endpoints.map((endpoint) => {
      if (!isRecord(endpoint) || endpoint.auth !== "entra") return endpoint;
      changed = true;
      return { ...endpoint, auth: "apiKey" };
    });
  }
  let defaults = raw.modelDefaults;
  if ((!isRecord(defaults) || defaults.browser === undefined) &&
      (raw.packBrowserDriver === "standard" || raw.packBrowserDriver === "decision-1")) {
    changed = true;
    defaults = {
      ...(isRecord(defaults) ? defaults : {}),
      browser: raw.packBrowserDriver,
    };
  }
  return {
    value: changed
      ? {
          ...raw,
          ...(Array.isArray(endpoints) ? { customModelEndpoints: endpoints } : {}),
          ...(isRecord(defaults) ? { modelDefaults: defaults } : {}),
        }
      : raw,
    changed,
  };
}

function validateSettingsDocument(raw: unknown): DocumentV2 {
  if (!isRecord(raw) || (raw.schemaVersion !== 1 && raw.schemaVersion !== 2)) throw new Error();
  const allowed = raw.schemaVersion === 1
    ? ["schemaVersion", "copilot"]
    : [
        "schemaVersion",
        "copilot",
        "videoTools",
        "voice",
        "projects",
        "packPreview",
        "showRequestDiagnostics",
        "packBrowserAllSites",
        "alerts",
        "customModelEndpoints",
        "decisionConnection",
        "packBrowserDriver",
        "modelDefaults",
        "narration",
      ];
  if (Object.keys(raw).some(key => !allowed.includes(key)) ||
      (raw.showRequestDiagnostics !== undefined && typeof raw.showRequestDiagnostics !== "boolean") ||
      (raw.packBrowserAllSites !== undefined && typeof raw.packBrowserAllSites !== "boolean") ||
      (raw.alerts !== undefined && !appAlertSettingsSchema.safeParse(raw.alerts).success) ||
      (raw.customModelEndpoints !== undefined && !customModelEndpointsListSchema.safeParse(raw.customModelEndpoints).success) ||
      (raw.decisionConnection !== undefined && !decisionConnectionSchema.safeParse(raw.decisionConnection).success) ||
      (raw.packBrowserDriver !== undefined && !packBrowserDriverSchema.safeParse(raw.packBrowserDriver).success) ||
      (raw.modelDefaults !== undefined && !modelDefaultsSchema.safeParse(raw.modelDefaults).success) ||
      (raw.narration !== undefined && !savedSpeechConfigurationSchema.safeParse(raw.narration).success) ||
      (raw.copilot !== undefined && !isRecord(raw.copilot)) ||
      (raw.videoTools !== undefined && !isRecord(raw.videoTools)) ||
      (raw.projects !== undefined && (!isRecord(raw.projects) ||
        (!isInvalidLegacy(raw.projects) && Object.entries(raw.projects).some(
          ([identity, entry]) => !identityPattern.test(identity) || !isRecord(entry)))))) {
    throw new Error();
  }
  const parsedEndpoints = raw.customModelEndpoints !== undefined
    ? customModelEndpointsListSchema.parse(raw.customModelEndpoints)
    : undefined;
  const parsedDecision = raw.decisionConnection !== undefined
    ? decisionConnectionSchema.parse(raw.decisionConnection)
    : undefined;
  const parsedDriver = raw.packBrowserDriver !== undefined
    ? packBrowserDriverSchema.parse(raw.packBrowserDriver)
    : undefined;
  const parsedModelDefaults = raw.modelDefaults !== undefined
    ? modelDefaultsSchema.parse({
        ...(parsedDriver !== undefined ? { browser: parsedDriver } : {}),
        ...modelDefaultsSchema.parse(raw.modelDefaults),
      })
    : parsedDriver !== undefined
      ? { browser: parsedDriver }
      : undefined;
  return {
    schemaVersion: 2,
    ...(raw.copilot === undefined ? {} : { copilot: raw.copilot }),
    ...(raw.videoTools === undefined ? {} : { videoTools: raw.videoTools }),
    ...(raw.voice === undefined ? {} : { voice: raw.voice }),
    ...(raw.packPreview === undefined ? {} : { packPreview: raw.packPreview }),
    ...(typeof raw.showRequestDiagnostics === "boolean" ? { showRequestDiagnostics: raw.showRequestDiagnostics } : {}),
    ...(typeof raw.packBrowserAllSites === "boolean" ? { packBrowserAllSites: raw.packBrowserAllSites } : {}),
    ...(raw.alerts === undefined ? {} : { alerts: raw.alerts }),
    ...(parsedEndpoints === undefined ? {} : { customModelEndpoints: parsedEndpoints }),
    ...(parsedDecision === undefined ? {} : { decisionConnection: parsedDecision }),
    ...(parsedDriver === undefined ? {} : { packBrowserDriver: parsedDriver }),
    ...(parsedModelDefaults === undefined ? {} : { modelDefaults: parsedModelDefaults }),
    ...(raw.narration === undefined ? {} : { narration: savedSpeechConfigurationSchema.parse(raw.narration) }),
    ...(isRecord(raw.projects) ? { projects: raw.projects } : {})
  };
}

export class AppSettingsStore {
  private readonly file: string;
  private document: DocumentV2 = { schemaVersion: 2 };
  private failed = false;
  private loaded = false;
  private packBrowserAllSitesForcedOff = false;
  private packBrowserAllSitesGeneration = 0;
  private migrationWarning: string | null = null;
  private loading: Promise<void> | undefined;
  private queue: Promise<void> = Promise.resolve();

  constructor(userDataDirectory: string, private readonly renameFile = rename) {
    this.file = path.join(userDataDirectory, "app-settings.json");
  }

  private async load(): Promise<void> {
    try {
      let document: DocumentV2 = { schemaVersion: 2 };
      let upgrade = false;
      try {
        const info = await lstat(this.file);
        if (!info.isFile() || info.isSymbolicLink() || info.size > maxBytes) throw new Error();
        const bytes = await readFile(this.file);
        if (bytes.length > maxBytes) throw new Error();
        const parsedRaw: unknown = JSON.parse(bytes.toString("utf8"));
        const migration = migrateCustomModelSettings(parsedRaw);
        const rawVersion = isRecord(migration.value) ? migration.value.schemaVersion : undefined;
        document = validateSettingsDocument(migration.value);
        upgrade ||= migration.changed;
        if (rawVersion === 2 && !upgrade) {
          this.document = document;
          this.failed = false;
          this.loaded = true;
          return;
        }
        upgrade = true;
      } catch (error) {
        if (code(error) !== "ENOENT") throw error;
      }

      let video: unknown;
      let projects: Record<string, unknown> | undefined;
      video = await this.readLegacyVideoTools();
      projects = await this.readLegacyProjects();
      if (video !== undefined) document.videoTools = video;
      if (projects !== undefined) document.projects = projects;
      this.document = document;
      if (upgrade || video !== undefined || projects !== undefined) {
        try {
          await this.writeDocument(document);
        } catch {
          this.migrationWarning = appSettingsMigrationWarningMessage;
        }
      }
      this.failed = false;
      this.loaded = true;
    } catch {
      this.failed = true;
      this.loaded = true;
    }
  }

  private async readLegacyVideoTools(): Promise<unknown> {
    const file = path.join(path.dirname(this.file), "video-tools.json");
    let info: Awaited<ReturnType<typeof lstat>>;
    try {
      info = await lstat(file);
    } catch (error) {
      if (code(error) === "ENOENT") return undefined;
      throw error;
    }
    if (!info.isFile() || info.isSymbolicLink()) return invalidLegacy;
    if (info.size > 16_384) throw new Error();
    const bytes = await readFile(file);
    if (bytes.length > 16_384) throw new Error();
    let value: unknown;
    try { value = JSON.parse(bytes.toString("utf8")); } catch { return invalidLegacy; }
    if (isRecord(value) && typeof value.schemaVersion === "number" && value.schemaVersion > 2) throw new Error();
    return isSavedTools(value) ? value : invalidLegacy;
  }

  private async readLegacyProjects(): Promise<Record<string, unknown> | undefined> {
    const directory = path.join(path.dirname(this.file), "project-settings");
    let info: Awaited<ReturnType<typeof lstat>>;
    try {
      info = await lstat(directory);
    } catch (error) {
      if (code(error) === "ENOENT") return undefined;
      throw error;
    }
    if (!info.isDirectory() || info.isSymbolicLink()) return invalidLegacy;
    const names = await readdir(directory);
    const projects: Record<string, unknown> = {};
    for (const name of names) {
      if (!/^[a-f0-9]{64}\.json$/.test(name)) continue;
      const file = path.join(directory, name);
      const item = await lstat(file);
      if (!item.isFile() || item.isSymbolicLink()) {
        projects[name.slice(0, -5)] = invalidLegacy;
        continue;
      }
      const bytes = await readFile(file, "utf8");
      let value: unknown;
      try { value = JSON.parse(bytes); } catch {
        projects[name.slice(0, -5)] = invalidLegacy;
        continue;
      }
      if (isRecord(value) && typeof value.schemaVersion === "number" && value.schemaVersion > 1) throw new Error();
      try { projects[name.slice(0, -5)] = parseProjectSettings(value); } catch {
        projects[name.slice(0, -5)] = invalidLegacy;
      }
    }
    return Object.keys(projects).length ? projects : undefined;
  }

  private async loadIfNeeded(): Promise<void> {
    const loading = this.loading ??= this.load();
    await loading;
    if (this.failed && this.loading === loading) this.loading = undefined;
  }

  private async ensureLoaded(): Promise<void> {
    await this.loadIfNeeded();
    if (this.failed) throw new Error(appSettingsReadErrorMessage);
  }

  async getChatModelPreference() {
    await this.loadIfNeeded();
    const parsed = chatModelPreferenceSchema.safeParse(this.document.copilot);
    return {
      preference: parsed.success ? parsed.data : null,
      storageError: this.failed ? appSettingsReadErrorMessage : null,
      migrationWarning: this.migrationWarning
    };
  }

  async setChatModelPreference(preference: ChatModelPreference): Promise<void> {
    const validated = chatModelPreferenceSchema.parse(preference);
    return this.update(document => { document.copilot = validated; });
  }

  async getModelDefaults(): Promise<ModelDefaultsStatus> {
    await this.loadIfNeeded();
    if (this.failed) return { defaults: {}, storageError: appSettingsReadErrorMessage };
    const parsed = modelDefaultsSchema.safeParse(this.document.modelDefaults);
    return {
      defaults: parsed.success ? structuredClone(parsed.data) : {},
      storageError: null,
    };
  }

  async setModelDefault(role: ModelRole, modelId: string): Promise<ModelDefaultsStatus> {
    const parsed = modelDefaultsSchema.shape[role].parse(modelId);
    await this.update(document => {
      document.modelDefaults = {
        ...(document.modelDefaults ?? {}),
        [role]: parsed,
      };
    });
    return this.getModelDefaults();
  }

  async getCustomModelEndpoints(): Promise<CustomModelEndpoint[]> {
    await this.ensureLoaded();
    return structuredClone(this.document.customModelEndpoints ?? []);
  }

  async getCustomModelEndpoint(id: string): Promise<CustomModelEndpoint | null> {
    const endpoints = await this.getCustomModelEndpoints();
    return endpoints.find(endpoint => endpoint.id === id) ?? null;
  }

  async saveCustomModelEndpoint(
    endpoint: CustomModelEndpoint,
    extraAllowedHosts: readonly string[] = [],
    onPublished?: () => void,
  ): Promise<{ endpoint: CustomModelEndpoint; previousEndpoint: CustomModelEndpoint | null }> {
    const parsed = customModelEndpointSchema.parse(endpoint);
    const normalizedBaseUrl = normalizeModelEndpointBaseUrl(
      parsed.baseUrl,
      parsed.type,
      { extraAllowedHosts },
    );
    const normalized: CustomModelEndpoint = {
      ...parsed,
      baseUrl: normalizedBaseUrl,
    };
    let previousEndpoint: CustomModelEndpoint | null = null;
    await this.update(document => {
      const existing = document.customModelEndpoints ?? [];
      const index = existing.findIndex(item => item.id === normalized.id);
      previousEndpoint = index >= 0 ? structuredClone(existing[index]!) : null;
      const next = index >= 0
        ? existing.map((item, i) => (i === index ? normalized : item))
        : [...existing, normalized];
      customModelEndpointsListSchema.parse(next);
      document.customModelEndpoints = next;
    }, onPublished);
    return { endpoint: structuredClone(normalized), previousEndpoint };
  }

  async removeCustomModelEndpoint(id: string, onPublished?: () => void): Promise<boolean> {
    let removed = false;
    await this.update(document => {
      const existing = document.customModelEndpoints ?? [];
      const next = existing.filter(item => item.id !== id);
      removed = next.length !== existing.length;
      if (next.length > 0) {
        document.customModelEndpoints = next;
      } else {
        delete document.customModelEndpoints;
      }
    }, onPublished);
    return removed;
  }

  async getDecisionConnection(): Promise<{ connection: DecisionConnection | null; storageError: string | null }> {
    await this.loadIfNeeded();
    if (this.failed) {
      return { connection: null, storageError: appSettingsReadErrorMessage };
    }
    const parsed = decisionConnectionSchema.safeParse(this.document.decisionConnection);
    return {
      connection: parsed.success ? structuredClone(parsed.data) : null,
      storageError: null,
    };
  }

  async saveDecisionConnection(
    connection: DecisionConnection,
    extraAllowedHosts: readonly string[] = [],
    onPublished?: () => void,
  ): Promise<{ connection: DecisionConnection; previousConnection: DecisionConnection | null }> {
    const parsed = decisionConnectionSchema.parse(connection);
    const normalizedEndpoint = normalizeDecisionEndpoint(parsed.endpoint, { extraAllowedHosts });
    const normalized: DecisionConnection = {
      ...parsed,
      endpoint: normalizedEndpoint,
    };
    let previousConnection: DecisionConnection | null = null;
    await this.update(document => {
      previousConnection = document.decisionConnection
        ? structuredClone(document.decisionConnection)
        : null;
      document.decisionConnection = normalized;
    }, onPublished);
    return { connection: structuredClone(normalized), previousConnection };
  }

  async removeDecisionConnection(onPublished?: () => void): Promise<boolean> {
    let removed = false;
    await this.update(document => {
      if (document.decisionConnection !== undefined) {
        removed = true;
        delete document.decisionConnection;
      }
    }, onPublished);
    return removed;
  }

  async getPackBrowserDriver(): Promise<PackBrowserDriverStatus> {
    await this.loadIfNeeded();
    if (this.failed) {
      return { driver: "standard", storageError: appSettingsReadErrorMessage };
    }
    const parsed = packBrowserDriverSchema.safeParse(this.document.packBrowserDriver);
    return {
      driver: parsed.success ? parsed.data : "standard",
      storageError: null,
    };
  }

  async setPackBrowserDriver(driver: PackBrowserDriver): Promise<PackBrowserDriverStatus> {
    const validated = packBrowserDriverSchema.parse(driver);
    await this.update(document => {
      document.packBrowserDriver = validated;
      document.modelDefaults = { ...document.modelDefaults, browser: validated };
    });
    return { driver: validated, storageError: null };
  }

  async getRequestDiagnostics(): Promise<boolean> {
    await this.ensureLoaded();
    return this.document.showRequestDiagnostics ?? false;
  }

  setRequestDiagnostics(enabled: boolean): Promise<void> {
    const validated = requestDiagnosticsSettingSchema.parse(enabled);
    return this.update(document => { document.showRequestDiagnostics = validated; });
  }

  async getAlerts(): Promise<AppAlertSettings> {
    await this.ensureLoaded();
    const parsed = appAlertSettingsSchema.safeParse(this.document.alerts);
    return parsed.success ? structuredClone(parsed.data) : structuredClone(defaultAppAlertSettings);
  }

  setAlerts(value: unknown): Promise<void> {
    const validated = appAlertSettingsSchema.parse(value);
    return this.update(document => { document.alerts = validated; });
  }

  isPackBrowserAllSitesEnabledSync(): boolean {
    if (this.packBrowserAllSitesForcedOff) return false;
    if (this.loaded) {
      return !this.failed && this.document.packBrowserAllSites === true;
    }
    try {
      const info = lstatSync(this.file);
      if (!info.isFile() || info.isSymbolicLink() || info.size > maxBytes) return false;
      const bytes = readFileSync(this.file);
      if (bytes.length > maxBytes) return false;
      const raw: unknown = JSON.parse(bytes.toString("utf8"));
      if (!isRecord(raw) || raw.schemaVersion !== 2) return false;
      const validated = validateSettingsDocument(raw);
      return validated.packBrowserAllSites === true;
    } catch {
      return false;
    }
  }

  async getPackBrowserAllSites(): Promise<PackBrowserAllSitesStatus> {
    await this.loadIfNeeded();
    if (this.failed) {
      return { enabled: false, storageError: appSettingsReadErrorMessage };
    }
    if (this.packBrowserAllSitesForcedOff) {
      return { enabled: false, storageError: null };
    }
    return { enabled: this.document.packBrowserAllSites === true, storageError: null };
  }

  async setPackBrowserAllSites(enabled: boolean): Promise<PackBrowserAllSitesStatus> {
    const validated = packBrowserAllSitesSettingSchema.parse(enabled);
    const generation = ++this.packBrowserAllSitesGeneration;
    if (!validated) {
      // Disable immediately in memory even if durable storage fails.
      this.packBrowserAllSitesForcedOff = true;
      this.document.packBrowserAllSites = false;
      await this.update(document => { document.packBrowserAllSites = false; });
      if (this.packBrowserAllSitesGeneration === generation) {
        this.packBrowserAllSitesForcedOff = false;
      }
      return { enabled: false, storageError: null };
    }
    await this.update(document => {
      if (this.packBrowserAllSitesGeneration !== generation) {
        document.packBrowserAllSites = false;
        return;
      }
      document.packBrowserAllSites = true;
    });
    if (this.packBrowserAllSitesGeneration !== generation) {
      return { enabled: false, storageError: null };
    }
    this.packBrowserAllSitesForcedOff = false;
    return { enabled: true, storageError: null };
  }

  async getVoicePreferences(): Promise<VoicePreferences> {
    await this.ensureLoaded();
    const parsed = voicePreferencesSchema.safeParse(this.document.voice);
    return parsed.success ? structuredClone(parsed.data) : structuredClone(defaultVoicePreferences);
  }

  setVoicePreferences(value: unknown): Promise<void> {
    const validated = voicePreferencesSchema.parse(value);
    return this.update(document => { document.voice = validated; });
  }

  async getSpeechConfiguration(): Promise<SavedSpeechConfiguration | null> {
    await this.ensureLoaded();
    const parsed = savedSpeechConfigurationSchema.safeParse(this.document.narration);
    return parsed.success ? structuredClone(parsed.data) : null;
  }

  setSpeechConfiguration(value: unknown): Promise<void> {
    const validated = savedSpeechConfigurationSchema.parse(value);
    return this.update(document => { document.narration = validated; });
  }

  async getVideoTools(): Promise<unknown> {
    await this.ensureLoaded();
    return structuredClone(this.document.videoTools);
  }

  async getPackPreview(): Promise<unknown> {
    await this.ensureLoaded();
    return structuredClone(this.document.packPreview);
  }

  setPackPreview(value: unknown): Promise<void> {
    if (!isRecord(value)) throw new Error("Pack preview settings are invalid.");
    return this.update(document => { document.packPreview = structuredClone(value); });
  }

  setVideoTools(value: unknown): Promise<void> {
    return this.update(document => {
      if (value === undefined) delete document.videoTools;
      else if (isRecord(value)) document.videoTools = structuredClone(value);
      else throw new Error("Decoder settings are invalid.");
    });
  }

  async getProjectSetting(identity: string): Promise<unknown> {
    if (!identityPattern.test(identity)) throw new Error("Project settings have an invalid identity.");
    await this.ensureLoaded();
    const projects = this.document.projects;
    if (isInvalidLegacy(projects)) return invalidLegacy;
    return structuredClone(projects?.[identity]);
  }

  setProjectSetting(identity: string, value: unknown): Promise<void> {
    if (!identityPattern.test(identity)) throw new Error("Project settings have an invalid identity.");
    const validated = parseProjectSettings(value);
    return this.update(document => {
      if (isInvalidLegacy(document.projects)) throw new Error("Project settings could not be saved.");
      document.projects = { ...document.projects, [identity]: validated };
    });
  }

  private update(change: (document: DocumentV2) => void, onPublished?: () => void): Promise<void> {
    const write = this.queue.then(async () => {
      await this.ensureLoaded();
      const next = structuredClone(this.document);
      change(next);
      await this.writeDocument(next);
      this.document = next;
      this.migrationWarning = null;
      onPublished?.();
    });
    this.queue = write.catch(() => undefined);
    return write;
  }

  private async writeDocument(document: DocumentV2): Promise<void> {
    const bytes = Buffer.from(`${JSON.stringify(document, null, 2)}\n`);
    if (bytes.length > maxBytes) throw new Error("App settings exceed the size limit.");
    await mkdir(path.dirname(this.file), { recursive: true });
    const temporary = `${this.file}.${randomUUID()}.tmp`;
    let handle: Awaited<ReturnType<typeof open>> | undefined;
    let created = false;
    try {
      handle = await open(temporary, "wx", 0o600);
      created = true;
      await handle.writeFile(bytes);
      await handle.sync();
      await handle.close();
      handle = undefined;
      if (!(await readFile(temporary)).equals(bytes)) throw new Error("App settings verification failed.");
      for (let attempt = 0; ; attempt++) {
        try {
          await this.renameFile(temporary, this.file);
          break;
        } catch (error) {
          if (process.platform !== "win32" || code(error) !== "EPERM" || attempt === 4) throw error;
          await new Promise(resolve => setTimeout(resolve, 25 * (attempt + 1)));
        }
      }
    } finally {
      await handle?.close().catch(() => undefined);
      if (created) await rm(temporary, { force: true }).catch(() => undefined);
    }
  }

  async flush(): Promise<void> {
    await this.queue;
    await this.loading;
  }
}
