import { randomUUID } from "node:crypto";
import { lstat, mkdir, open, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import {
  defaultWelcomeChatState,
  validateWelcomeChatState,
  type WelcomeChatState
} from "../shared/welcome-chat.js";

export interface WelcomeChatMetadataLoad {
  state: WelcomeChatState;
  notice: string;
}

const unreadableNotice = "Saved Welcome chat could not be read. The existing record was kept.";

export class WelcomeChatStore {
  private saveQueue: Promise<void> = Promise.resolve();

  constructor(
    private readonly userDataDirectory: string,
    private readonly renameFile: typeof rename = rename
  ) {}

  async load(): Promise<WelcomeChatMetadataLoad> {
    try {
      const contents = await readFile(this.filePath(), "utf8");
      const state = validateWelcomeChatState(JSON.parse(contents));
      const interrupted = state.messages.some((message) => message.outcome === "pending");
      return {
        state: validateWelcomeChatState({
          ...state,
          messages: state.messages.map((message) => message.outcome === "pending"
            ? { ...message, outcome: "interrupted" }
            : message)
        }),
        notice: interrupted
          ? "An earlier Welcome request was interrupted. It will not be sent again."
          : ""
      };
    } catch (error) {
      if (isMissing(error)) {
        return { state: defaultWelcomeChatState(), notice: "" };
      }
      return {
        state: defaultWelcomeChatState(),
        notice: unreadableNotice
      };
    }
  }

  save(value: unknown): Promise<WelcomeChatState> {
    const state = validateWelcomeChatState(value);
    return this.serialize(() => this.writeState(state));
  }

  update(update: (state: WelcomeChatState) => unknown): Promise<WelcomeChatState> {
    return this.serialize(async () => {
      const loaded = await this.load();
      if (loaded.notice === unreadableNotice) throw new Error(unreadableNotice);
      return this.writeState(validateWelcomeChatState(update(loaded.state)));
    });
  }

  private async writeState(state: WelcomeChatState): Promise<WelcomeChatState> {
    const filePath = this.filePath();
    const directory = path.dirname(filePath);
    await ensureDirectory(directory);
    const temporaryPath = path.join(directory, `.${path.basename(filePath)}.${randomUUID()}.tmp`);
    const bytes = Buffer.from(`${JSON.stringify(state, null, 2)}\n`, "utf8");
    let committed = false;
    try {
      const handle = await open(temporaryPath, "wx", 0o600);
      try {
        await handle.writeFile(bytes);
        await handle.sync();
      } finally {
        await handle.close();
      }
      const written = validateWelcomeChatState(JSON.parse(await readFile(temporaryPath, "utf8")));
      if (JSON.stringify(written) !== JSON.stringify(state)) {
        throw new Error("The temporary Welcome chat record did not match its validated state.");
      }
      await replaceMetadataFile(this.renameFile, temporaryPath, filePath);
      committed = true;
      return state;
    } finally {
      if (!committed) await rm(temporaryPath, { force: true }).catch(() => undefined);
    }
  }

  private serialize<T>(action: () => Promise<T>): Promise<T> {
    const result = this.saveQueue.then(action, action);
    this.saveQueue = result.then(() => undefined, () => undefined);
    return result;
  }

  private filePath(): string {
    return path.join(this.userDataDirectory, "m1b-chat", "welcome.json");
  }
}

async function replaceMetadataFile(
  renameFile: typeof rename,
  source: string,
  destination: string
): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await renameFile(source, destination);
      return;
    } catch (error) {
      const code = typeof error === "object" && error !== null && "code" in error
        ? (error as NodeJS.ErrnoException).code
        : undefined;
      if (process.platform !== "win32" || code !== "EPERM" || attempt === 4) throw error;
      await new Promise((resolve) => setTimeout(resolve, 25 * (attempt + 1)));
    }
  }
}

async function ensureDirectory(directory: string): Promise<void> {
  try {
    const info = await lstat(directory);
    if (!info.isDirectory() || info.isSymbolicLink()) {
      throw new Error("The Welcome metadata folder must be a regular folder.");
    }
  } catch (error) {
    if (!isMissing(error)) throw error;
    await mkdir(directory, { recursive: false });
  }
}

function isMissing(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error &&
    (error as NodeJS.ErrnoException).code === "ENOENT";
}
