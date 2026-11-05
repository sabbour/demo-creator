import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, open, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import type { DemoProject } from "../shared/model.js";
import {
  defaultChatUiState,
  validateCanvasState,
  validateChatUiState,
  type ChatUiState
} from "../shared/chat.js";
import type { OpenProjectContext } from "./project-store.js";

export interface ChatMetadataLoad {
  state: ChatUiState;
  notice: string;
}

export class ChatMetadataStore {
  private saveQueue: Promise<void> = Promise.resolve();

  constructor(
    private readonly userDataDirectory: string,
    private readonly renameFile: typeof rename = rename
  ) {}

  async load(context: OpenProjectContext): Promise<ChatMetadataLoad> {
    const filePath = this.filePath(context.filePath, context.project.id);
    try {
      const contents = await readFile(filePath, "utf8");
      const state = validateChatUiState(JSON.parse(contents));
      if (state.projectId !== context.project.id) {
        return this.empty(context, "Saved chat and canvas state did not match this project. The project editor is open.");
      }
      const recovered = state.projectVersion !== context.version;
      const interruptedRequest = state.messages.some((entry) => entry.outcome === "pending");
      const current = recovered
        ? {
            ...state,
            projectVersion: context.version,
            messages: state.messages.map((entry) => ({
              ...entry,
              outcome: entry.outcome === "pending" ? "interrupted" as const : "historical" as const
            }))
          }
        : {
            ...state,
            messages: state.messages.map((entry) => entry.outcome === "pending"
              ? { ...entry, outcome: "interrupted" as const }
              : entry)
          };
      const validated = validateCanvasState(current, context.project);
      const targetsChanged = JSON.stringify(validated.canvases) !== JSON.stringify(current.canvases);
      const noCanvasRemains = validated.canvases.length === 0;
      const restored = noCanvasRemains
        ? {
            ...defaultChatUiState(context.project.id, context.version, randomUUID()),
            messages: validated.messages,
            selectedEditionId: validated.selectedEditionId
          }
        : validated;
      const notices = [
        recovered ? "The project changed after the saved chat state. Earlier outcomes are historical." : "",
        targetsChanged ? "Some saved editor targets no longer exist. Valid editor context was restored." : "",
        noCanvasRemains ? "No saved editor remains. The project editor is open." : "",
        interruptedRequest
          ? "An earlier request was interrupted. It will not be sent again."
          : ""
      ].filter(Boolean);
      return {
        state: validateChatUiState(restored),
        notice: notices.join(" ")
      };
    } catch (error) {
      if (isMissing(error)) {
        return this.empty(context, "No saved chat and canvas state was found. The project editor is open.");
      }
      return this.empty(context, "Saved chat and canvas state could not be read. The project editor is open.");
    }
  }

  save(context: OpenProjectContext, value: unknown): Promise<ChatUiState> {
    const current = validateChatUiState(value);
    if (current.projectId !== context.project.id) {
      throw new Error("Chat state belongs to another project.");
    }
    const state = validateCanvasState({
      ...current,
      projectVersion: context.version
    }, context.project);
    const operation = this.saveQueue.then(
      () => this.writeState(context, state),
      () => this.writeState(context, state)
    );
    this.saveQueue = operation.then(() => undefined, () => undefined);
    return operation;
  }

  private async writeState(context: OpenProjectContext, state: ChatUiState): Promise<ChatUiState> {
    const filePath = this.filePath(context.filePath, context.project.id);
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
      const written = await readFile(temporaryPath);
      const verified = validateChatUiState(JSON.parse(written.toString("utf8")));
      if (JSON.stringify(verified) !== JSON.stringify(state)) {
        throw new Error("The temporary chat metadata did not match the validated state.");
      }
      await replaceMetadataFile(this.renameFile, temporaryPath, filePath);
      committed = true;
      return state;
    } finally {
      if (!committed) {
        await rm(temporaryPath, { force: true }).catch(() => undefined);
      }
    }
  }

  private empty(context: OpenProjectContext, notice: string): ChatMetadataLoad {
    return {
      state: defaultChatUiState(context.project.id, context.version, randomUUID()),
      notice
    };
  }

  private filePath(projectFilePath: string, projectId: string): string {
    const canonicalPath = process.platform === "win32"
      ? path.normalize(path.resolve(projectFilePath)).toLowerCase()
      : path.resolve(projectFilePath);
    const key = createHash("sha256")
      .update(canonicalPath)
      .update("\0")
      .update(projectId)
      .digest("hex");
    return path.join(this.userDataDirectory, "m1b-chat", `${key}.json`);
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
      if (process.platform !== "win32" || code !== "EPERM" || attempt === 4) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 25 * (attempt + 1)));
    }
  }
}

async function ensureDirectory(directory: string): Promise<void> {
  try {
    const info = await lstat(directory);
    if (!info.isDirectory() || info.isSymbolicLink()) {
      throw new Error("The chat metadata folder must be a regular folder.");
    }
  } catch (error) {
    if (!isMissing(error)) {
      throw error;
    }
    await mkdir(directory, { recursive: false });
  }
}

function isMissing(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error &&
    (error as NodeJS.ErrnoException).code === "ENOENT";
}

export function projectContextForMetadata(
  filePath: string,
  project: DemoProject,
  version: string
): OpenProjectContext {
  return { filePath, project: structuredClone(project), version };
}
