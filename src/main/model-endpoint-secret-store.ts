import { randomUUID } from "node:crypto";
import { lstat, mkdir, open, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import type { ModelEndpointKeyStatus } from "../shared/app-settings.js";

export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

interface SecretFileDocument {
  version: 1;
  keys: Record<string, string>;
}

const MAX_SECRET_FILE_BYTES = 262_144;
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
    if (!trimmed || trimmed.length > MAX_KEY_LENGTH) {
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
