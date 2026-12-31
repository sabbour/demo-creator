import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, open, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import type { CustomModelEndpoint, DecisionConnection, ModelEndpointKeyStatus } from "../shared/app-settings.js";
import { modelRoute, EndpointSecurityError } from "./model-endpoint-security.js";

export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

interface SecretFileDocument {
  version: 1;
  keys: Record<string, string>;
}

const MAX_SECRET_FILE_BYTES = 2_097_152;
const MAX_KEY_LENGTH = 4096;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorCode(error: unknown): string | undefined {
  return isRecord(error) && typeof error.code === "string" ? error.code : undefined;
}

async function getDefaultSafeStorage(): Promise<SafeStorageLike> {
  const electron = await import("electron");
  return electron.safeStorage;
}

export function endpointSecretKeyId(endpointId: string): string {
  return `endpoint:${endpointId}`;
}

export const DECISION_SECRET_KEY_ID = "decision:default";

export const safeStorageUnavailableMessage =
  "Protected credential storage is unavailable on this device.";

export type ProviderConnection = CustomModelEndpoint | DecisionConnection;
export interface ProviderCredentials {
  apiKey?: string;
  headers: Record<string, string>;
}

export function credentialBinding(connection: ProviderConnection): string {
  return JSON.stringify("models" in connection
    ? [connection.role ?? "chat", connection.id, connection.baseUrl, connection.type,
      connection.auth, connection.wireApi ?? "completions", modelRoute(connection)]
    : ["decision", DECISION_SECRET_KEY_ID, connection.endpoint, "foundry", connection.auth, "systemone", connection.endpoint]);
}

export function credentialSlot(connection: ProviderConnection): string {
  if (!connection.credentialRevision) {
    return "models" in connection ? endpointSecretKeyId(connection.id) : DECISION_SECRET_KEY_ID;
  }
  return `bound:${createHash("sha256").update(credentialBinding(connection)).digest("hex")}:${connection.credentialRevision}`;
}

// JSON.parse discards duplicate keys. These two bounded object formats contain no arrays.
export function parseUniqueObject(raw: string, levels: number): Record<string, unknown> {
  const value: unknown = JSON.parse(raw);
  if (!isRecord(value)) throw new Error();
  let count = Object.keys(value).length;
  if (levels === 2) {
    for (const entry of Object.values(value)) {
      if (!isRecord(entry)) throw new Error();
      count += Object.keys(entry).length;
    }
  }
  const tokens = raw.match(/"(?:[^"\\]|\\.)*"\s*:?/g) ?? [];
  if (tokens.filter(token => token.endsWith(":")).length !== count) throw new Error();
  return value;
}

const reservedHeader = /^(?:sec-|proxy-|x-forwarded|forwarded|x-original-|x-rewrite-|x-real-ip|x-http-method|content-|anthropic-|openai-|x-ms-|(?:host|via|authorization|authentication-info|www-authenticate|api-key|x-api-key|ocp-apim-subscription-key|connection|keep-alive|accept|accept-encoding|transfer-encoding|te|trailer|upgrade|expect|cookie|set-cookie|origin|referer|user-agent|__proto__)$)/i;

export function parseCustomHeaders(raw: string): Record<string, string> {
  try {
    const entries = Object.entries(parseUniqueObject(raw, 1));
    if (!entries.length || entries.length > 16) throw new Error();
    const headers: Record<string, string> = Object.create(null);
    let bytes = 0;
    for (const [name, value] of entries) {
      const lower = name.toLowerCase();
      if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,64}$/.test(name) || reservedHeader.test(name) ||
          Object.hasOwn(headers, lower) || typeof value !== "string" ||
          /[^\x20-\x7e\xa0-\xff]/u.test(value) || Buffer.byteLength(value) > 4096) throw new Error();
      bytes += name.length + Buffer.byteLength(value);
      if (bytes > 16_384) throw new Error();
      headers[lower] = value;
    }
    return headers;
  } catch {
    throw new EndpointSecurityError("endpoint_invalid", "Enter up to 16 unique custom headers as JSON. Remove reserved names, control characters, and oversized values.");
  }
}

export async function readCredentials(
  store: ModelEndpointSecretStore | undefined,
  connection: ProviderConnection,
): Promise<ProviderCredentials> {
  const headersRequired = "models" in connection && connection.hasCustomHeaders;
  if (connection.auth === "none" && !headersRequired) return { headers: {} };
  if (!connection.credentialRevision) {
    throw new EndpointSecurityError("key_required", "Enter the API key again and save this connection.");
  }
  try {
    const slot = credentialSlot(connection);
    const raw = await store?.getKey(slot);
    if (!raw) throw new Error();
    const record = JSON.parse(raw);
    if (record.slot !== slot || (connection.auth === "apiKey") !== Boolean(record.apiKey) ||
        Boolean(headersRequired) !== Boolean(Object.keys(record.headers).length)) throw new Error();
    return {
      ...(record.apiKey ? { apiKey: validateApiKey(record.apiKey) } : {}),
      headers: headersRequired ? parseCustomHeaders(JSON.stringify(record.headers)) : {},
    };
  } catch {
    throw new EndpointSecurityError("store_unavailable", safeStorageUnavailableMessage);
  }
}

export function validateApiKey(value: string): string {
  if (!value.trim() || value.length > MAX_KEY_LENGTH || /[^\x20-\x7e]/.test(value)) {
    throw new EndpointSecurityError("key_required", "Enter a valid API key.");
  }
  return value.trim();
}

export async function publishConnection(
  store: ModelEndpointSecretStore | undefined,
  previous: ProviderConnection | null,
  next: ProviderConnection | null,
  credentials: ProviderCredentials,
  publish: () => Promise<unknown>,
  restore: () => Promise<unknown>,
): Promise<void> {
  const oldSlot = previous && credentialSlot(previous);
  const newSlot = next && credentialSlot(next);
  const stage = newSlot && oldSlot !== newSlot && Boolean(credentials.apiKey || Object.keys(credentials.headers).length);
  if (stage) {
    try {
      if (!store) throw new Error();
      await store.setKey(newSlot, JSON.stringify({ slot: newSlot, ...credentials }));
      await readCredentials(store, next!);
    } catch {
      await store?.removeKey(newSlot).catch(() => undefined);
      throw new Error(safeStorageUnavailableMessage);
    }
  }
  let published = false;
  try {
    await publish();
    published = true;
    if (oldSlot && oldSlot !== newSlot) {
      try {
        if (previous?.credentialRevision && (previous.auth === "apiKey" ||
            ("models" in previous && previous.hasCustomHeaders)) && !(await store?.getKeyStatus(oldSlot))?.available) {
          throw new Error();
        }
        await store?.removeKey(oldSlot);
      } catch {
        await restore();
        published = false;
        throw new Error(safeStorageUnavailableMessage);
      }
    }
  } catch (error) {
    if (stage && !published) await store?.removeKey(newSlot).catch(() => undefined);
    throw error;
  }
}

export class ModelEndpointSecretStore {
  private readonly file: string;
  private queue: Promise<void> = Promise.resolve();

  constructor(
    userDataDirectory: string,
    private readonly storageProvider: () => Promise<SafeStorageLike> = getDefaultSafeStorage,
    private readonly renameFile = rename,
  ) {
    this.file = path.join(userDataDirectory, "model-endpoint-keys.json");
  }

  private async isStorageAvailable(): Promise<boolean> {
    try {
      const storage = await this.storageProvider();
      return storage.isEncryptionAvailable();
    } catch {
      return false;
    }
  }

  private async readDocument(): Promise<SecretFileDocument> {
    try {
      const info = await lstat(this.file);
      if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_SECRET_FILE_BYTES) {
        throw new Error("Credential store file is invalid.");
      }
      const bytes = await readFile(this.file);
      if (bytes.length > MAX_SECRET_FILE_BYTES) {
        throw new Error("Credential store file is oversized.");
      }
      const raw: unknown = JSON.parse(bytes.toString("utf8"));
      if (!isRecord(raw) || raw.version !== 1 || !isRecord(raw.keys)) {
        throw new Error("Credential store format is invalid.");
      }
      const keys: Record<string, string> = {};
      for (const [k, v] of Object.entries(raw.keys)) {
        if (typeof v === "string") {
          keys[k] = v;
        }
      }
      return { version: 1, keys };
    } catch (error) {
      if (errorCode(error) === "ENOENT") {
        return { version: 1, keys: {} };
      }
      throw error;
    }
  }

  private async writeDocument(doc: SecretFileDocument): Promise<void> {
    const bytes = Buffer.from(`${JSON.stringify(doc, null, 2)}\n`, "utf8");
    if (bytes.length > MAX_SECRET_FILE_BYTES) {
      throw new Error("Credential store exceeds size limit.");
    }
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
      for (let attempt = 0; ; attempt++) {
        try {
          await this.renameFile(temporary, this.file);
          break;
        } catch (error) {
          if (process.platform !== "win32" || errorCode(error) !== "EPERM" || attempt === 4) throw error;
          await new Promise(resolve => setTimeout(resolve, 25 * (attempt + 1)));
        }
      }
    } finally {
      await handle?.close().catch(() => undefined);
      if (created) await rm(temporary, { force: true }).catch(() => undefined);
    }
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn);
    this.queue = run.then(() => undefined, () => undefined);
    return run;
  }

  async getKeyStatus(keyId: string): Promise<ModelEndpointKeyStatus> {
    const available = await this.isStorageAvailable();
    if (!available) {
      return { configured: false, available: false, error: safeStorageUnavailableMessage };
    }
    try {
      const doc = await this.readDocument();
      const configured = typeof doc.keys[keyId] === "string" && doc.keys[keyId].length > 0;
      return { configured, available: true, error: null };
    } catch {
      return { configured: false, available: false, error: safeStorageUnavailableMessage };
    }
  }

  async setKey(keyId: string, apiKey: string): Promise<void> {
    const trimmed = apiKey.trim();
    if (!trimmed || trimmed.length > (keyId.startsWith("bound:") ? 48_000 : MAX_KEY_LENGTH)) {
      throw new Error("API key is invalid.");
    }
    return this.enqueue(async () => {
      const storage = await this.storageProvider();
      if (!storage.isEncryptionAvailable()) {
        throw new Error(safeStorageUnavailableMessage);
      }
      const encrypted = storage.encryptString(trimmed);
      const doc = await this.readDocument();
      doc.keys[keyId] = encrypted.toString("base64");
      await this.writeDocument(doc);
    });
  }

  async getKey(keyId: string): Promise<string | null> {
    const storage = await this.storageProvider();
    if (!storage.isEncryptionAvailable()) {
      return null;
    }
    const doc = await this.readDocument();
    const encoded = doc.keys[keyId];
    if (!encoded) return null;
    const decrypted = storage.decryptString(Buffer.from(encoded, "base64"));
    return decrypted || null;
  }

  async removeKey(keyId: string): Promise<void> {
    return this.enqueue(async () => {
      const doc = await this.readDocument();
      if (!(keyId in doc.keys)) return;
      delete doc.keys[keyId];
      await this.writeDocument(doc);
    });
  }

  async flush(): Promise<void> {
    await this.queue;
  }
}
