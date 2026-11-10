import { randomUUID } from "node:crypto";
import { lstat, mkdir, open, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import { chatModelPreferenceSchema, type ChatModelPreference } from "../shared/app-settings.js";

export const appSettingsReadErrorMessage =
  "Demo Creator could not read app-settings.json. Saved settings are not available, and setting changes cannot be saved.";
const maxBytes = 1_048_576;

export class AppSettingsStore {
  private readonly file: string;
  private preference: unknown;
  private failed = false;
  private loading: Promise<void> | undefined;
  private queue: Promise<void> = Promise.resolve();

  constructor(userDataDirectory: string, private readonly renameFile = rename) {
    this.file = path.join(userDataDirectory, "app-settings.json");
  }

  private async load(): Promise<void> {
    try {
      const info = await lstat(this.file);
      if (!info.isFile() || info.isSymbolicLink() || info.size > maxBytes) throw new Error();
      const bytes = await readFile(this.file);
      if (bytes.length > maxBytes) throw new Error();
      const value: unknown = JSON.parse(bytes.toString("utf8"));
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
      const document = value as Record<string, unknown>;
      if (document.schemaVersion !== 1 ||
          Object.keys(document).some(key => key !== "schemaVersion" && key !== "copilot") ||
          (document.copilot !== undefined &&
            (!document.copilot || typeof document.copilot !== "object" || Array.isArray(document.copilot)))) {
        throw new Error();
      }
      this.preference = document.copilot;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") this.failed = true;
    }
  }

  async getChatModelPreference() {
    await (this.loading ??= this.load());
    const parsed = chatModelPreferenceSchema.safeParse(this.preference);
    return {
      preference: parsed.success ? parsed.data : null,
      storageError: this.failed ? appSettingsReadErrorMessage : null
    };
  }

  async setChatModelPreference(preference: ChatModelPreference): Promise<void> {
    const validated = chatModelPreferenceSchema.parse(preference);
    const write = this.queue.then(async () => {
      await (this.loading ??= this.load());
      if (this.failed) throw new Error(appSettingsReadErrorMessage);
      const bytes = Buffer.from(`${JSON.stringify({ schemaVersion: 1, copilot: validated }, null, 2)}\n`);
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
            if (process.platform !== "win32" || (error as NodeJS.ErrnoException).code !== "EPERM" || attempt === 4) throw error;
            await new Promise(resolve => setTimeout(resolve, 25 * (attempt + 1)));
          }
        }
        this.preference = validated;
      } finally {
        await handle?.close().catch(() => undefined);
        if (created) await rm(temporary, { force: true }).catch(() => undefined);
      }
    });
    this.queue = write.catch(() => undefined);
    await write;
  }

  async flush(): Promise<void> {
    await this.queue;
  }
}
