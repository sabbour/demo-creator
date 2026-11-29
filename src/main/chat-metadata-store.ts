import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, open, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import type { DemoProject } from "../shared/model.js";
import {
  defaultChatUiState,
  validateCanvasState,
  validateChatUiState,
  type ChatConversationTurn,
  type ChatHistoryEntry,
  type ChatUiState
} from "../shared/chat.js";
import type { OpenProjectContext } from "./project-store.js";

export interface ChatMetadataLoad {
  state: ChatUiState;
  notice: string;
  needsRetry: boolean;
  status: "restored" | "missing" | "failed";
}

export class ChatMetadataStore {
  private saveQueue: Promise<void> = Promise.resolve();
  private readonly pendingCompletedTurns = new Map<string, ChatUiState>();

  constructor(
    private readonly userDataDirectory: string,
    private readonly renameFile: typeof rename = rename
  ) {}

  async load(context: OpenProjectContext): Promise<ChatMetadataLoad> {
    const filePath = this.filePath(context.filePath, context.project.id);
    const pending = this.pendingCompletedTurns.get(filePath);
    if (pending) {
      return {
        state: structuredClone(pending),
        notice: "Response complete. Retry saving chat metadata before another Send.",
        needsRetry: true,
        status: "restored"
      };
    }
    try {
      const contents = await readFile(filePath, "utf8");
      const parsed = JSON.parse(contents) as { schemaVersion?: unknown };
      const migrated = parsed.schemaVersion === 1;
      const state = validateChatUiState(parsed);
      if (state.projectId !== context.project.id) {
        return this.empty(
          context,
          "failed",
          "Saved chat and canvas state did not match this project. The project editor is open."
        );
      }
      const recovered = state.projectVersion !== context.version;
      const interruptedRequest = state.messages.some((entry) => entry.outcome === "pending");
      const current = recovered
        ? {
            ...state,
            projectVersion: context.version,
            messages: state.messages.map((entry) => ({
              ...entry,
              outcome: "historical" as const,
              deliveryOutcome: entry.deliveryOutcome === "pending" || entry.outcome === "pending"
                ? "interrupted" as const : entry.deliveryOutcome
            }))
          }
        : {
            ...state,
            messages: state.messages.map((entry) => entry.outcome === "pending"
              ? { ...entry, outcome: "interrupted" as const, deliveryOutcome: "interrupted" as const }
              : entry)
          };
      const validated = validateCanvasState(current, context.project);
      const targetsChanged = JSON.stringify(validated.canvases) !== JSON.stringify(current.canvases);
      const noCanvasRemains = validated.canvases.length === 0;
      const restored = noCanvasRemains
        ? {
            ...defaultChatUiState(context.project.id, context.version, randomUUID()),
            messages: validated.messages,
            sessions: validated.sessions,
            selectedEditionId: validated.selectedEditionId
          }
        : validated;
      let needsRetry = false;
      if (migrated || recovered || targetsChanged || noCanvasRemains ||
          JSON.stringify(restored) !== JSON.stringify(state)) {
        try {
          await this.writeState(context, restored);
        } catch {
          needsRetry = true;
        }
      }
      const notices = [
        recovered ? "The project changed after the saved chat state. Earlier outcomes are historical." : "",
        targetsChanged ? "Some saved editor targets no longer exist. Valid editor context was restored." : "",
        noCanvasRemains ? "No saved editor remains. The project editor is open." : "",
        migrated ? "Earlier chat text was kept as unscoped history with inactive controls." : "",
        needsRetry ? "Chat metadata needs saving before you send. Retry saving chat state." : "",
        interruptedRequest
          ? "An earlier request was interrupted. It will not be sent again."
          : ""
      ].filter(Boolean);
      return {
        state: validateChatUiState(restored),
        notice: notices.join(" "),
        needsRetry,
        status: "restored"
      };
    } catch (error) {
      if (isMissing(error)) {
        return this.empty(context, "missing", "No saved chat and canvas state was found. The project editor is open.");
      }
      return this.empty(context, "failed", "Saved chat and canvas state could not be read. The project editor is open.");
    }
  }

  save(context: OpenProjectContext, value: unknown): Promise<ChatUiState> {
    const incoming = validateChatUiState(value);
    const current = incoming;
    if (current.projectId !== context.project.id) {
      throw new Error("Chat state belongs to another project.");
    }
    const operation = this.saveQueue.then(async () => {
      const key = this.filePath(context.filePath, context.project.id);
      const pending = this.pendingCompletedTurns.get(key);
      const stored = pending ?? await this.readState(context).catch(() => undefined);
      const state = validateCanvasState(pruneChatHistory({
        ...current,
        projectVersion: context.version,
        sessions: stored?.sessions.length ? stored.sessions : current.sessions,
        messages: mergeMessages(stored?.messages ?? [], current.messages, stored?.sessions.length ? stored.sessions : current.sessions)
      }), context.project);
      const saved = await this.writeState(context, state);
      if (this.pendingCompletedTurns.get(key) === pending) this.pendingCompletedTurns.delete(key);
      return saved;
    });
    this.saveQueue = operation.then(() => undefined, () => undefined);
    return operation;
  }

  async ensureSession(context: OpenProjectContext, editionIds: string[]): Promise<string> {
    await this.saveQueue;
    const scope = normalizeScope(context.project, editionIds);
    const loaded = await this.load(context);
    if (loaded.needsRetry) throw new Error("Retry saving chat metadata before sending.");
    const existing = loaded.state.sessions.find((session) =>
      !session.archived && sameScope(session.editionIds, scope));
    if (existing) return existing.id;
    const session = { id: randomUUID(), editionIds: scope, archived: false };
    const next = validateChatUiState({ ...loaded.state, sessions: [...loaded.state.sessions, session] });
    await this.writeState(context, next);
    return session.id;
  }

  async resetSession(context: OpenProjectContext, editionIds: string[]): Promise<ChatUiState> {
    await this.saveQueue;
    const scope = normalizeScope(context.project, editionIds);
    const loaded = await this.load(context);
    if (loaded.needsRetry) throw new Error("Retry saving chat metadata before starting a new chat.");
    const session = loaded.state.sessions.find((item) =>
      !item.archived && sameScope(item.editionIds, scope));
    if (!session || !loaded.state.messages.some((message) => message.sessionId === session.id)) {
      return loaded.state;
    }
    const next = validateChatUiState({
      ...loaded.state,
      sessions: [
        ...loaded.state.sessions.map((item) => item.id === session.id ? { ...item, archived: true } : item),
        { id: randomUUID(), editionIds: scope, archived: false }
      ]
    });
    await this.writeState(context, pruneChatHistory(next));
    return next;
  }

  async recordCompletedTurn(
    context: OpenProjectContext,
    sessionId: string,
    editionIds: string[],
    userMessageId: string,
    message: string,
    response: string,
    requestId: string,
    options?: {
      outcome?: "candidate" | "applied" | "sent";
      omitCardKind?: boolean;
    }
  ): Promise<{ state: ChatUiState; assistantMessageId: string; metadataError?: string }> {
    const operation = this.saveQueue.then(async () => {
      const scope = normalizeScope(context.project, editionIds);
      const loaded = await this.load(context);
      const session = loaded.state.sessions.find((item) =>
        item.id === sessionId && !item.archived && sameScope(item.editionIds, scope));
      if (!session) throw new Error("The chat session changed before the response was saved.");
      const user = loaded.state.messages.find((item) => item.id === userMessageId);
      if (!user || user.role !== "user" || user.sessionId !== sessionId ||
          user.text !== message || JSON.stringify(user.targetEditionIds) !== JSON.stringify(scope)) {
        throw new Error("The sent message no longer matches the saved chat session.");
      }
      const assistantMessageId = randomUUID();
      const updatedUser: ChatHistoryEntry = {
        ...user,
        outcome: "sent",
        deliveryOutcome: "sent",
        requestId
      };
      const assistant: ChatHistoryEntry = {
        id: assistantMessageId,
        role: "assistant",
        text: response.slice(0, 16_000),
        createdAt: new Date().toISOString(),
        outcome: options?.outcome ?? "candidate",
        ...(options?.omitCardKind ? {} : { cardKind: "candidate-diff" }),
        sessionId,
        targetEditionIds: scope,
        requestId,
        deliveryOutcome: "sent"
      };
      const state = validateChatUiState(pruneChatHistory({
        ...loaded.state,
        messages: [
          ...loaded.state.messages.map((item) => item.id === userMessageId ? updatedUser : item),
          assistant
        ]
      }));
      const key = this.filePath(context.filePath, context.project.id);
      this.pendingCompletedTurns.set(key, state);
      try {
        await this.writeState(context, state);
      } catch (error) {
        return {
          state,
          assistantMessageId,
          metadataError: `Response complete. Chat metadata was not saved: ${error instanceof Error ? error.message : String(error)} Retry saving chat metadata before another Send.`
        };
      }
      if (this.pendingCompletedTurns.get(key) === state) this.pendingCompletedTurns.delete(key);
      return { state, assistantMessageId };
    });
    this.saveQueue = operation.then(() => undefined, () => undefined);
    return operation;
  }

  async markFailedTurn(
    context: OpenProjectContext,
    userMessageId: string,
    sessionId: string,
    message: string,
    editionIds: string[]
  ): Promise<void> {
    const loaded = await this.load(context);
    const entry = loaded.state.messages.find((item) =>
      item.id === userMessageId && item.sessionId === sessionId);
    if (!entry || entry.text !== message || !sameScope(entry.targetEditionIds ?? [], editionIds)) return;
    const state = validateChatUiState({
      ...loaded.state,
      messages: loaded.state.messages.map((item) => item.id === entry.id
        ? { ...item, outcome: "failed" as const, deliveryOutcome: "failed" as const }
        : item)
    });
    await this.writeState(context, state);
  }

  async history(context: OpenProjectContext, sessionId: string): Promise<ChatConversationTurn[]> {
    await this.saveQueue;
    const loaded = await this.load(context);
    if (loaded.needsRetry) throw new Error("Retry saving chat metadata before sending.");
    const messages = loaded.state.messages.filter((entry) =>
      entry.sessionId === sessionId && entry.deliveryOutcome === "sent" && entry.text.trim());
    const selected: ChatConversationTurn[] = [];
    let characters = 0;
    for (let index = messages.length - 1; index >= 0 && selected.length < 40; index -= 1) {
      const entry = messages[index]!;
      if (characters + entry.text.length > 48_000) break;
      characters += entry.text.length;
      selected.unshift({ role: entry.role, text: entry.text });
    }
    return selected;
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

  private empty(
    context: OpenProjectContext,
    status: "missing" | "failed",
    notice: string
  ): ChatMetadataLoad {
    return {
      state: defaultChatUiState(context.project.id, context.version, randomUUID()),
      notice,
      needsRetry: false,
      status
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

  private async readState(context: OpenProjectContext): Promise<ChatUiState> {
    try {
      return validateChatUiState(JSON.parse(await readFile(
        this.filePath(context.filePath, context.project.id),
        "utf8"
      )));
    } catch (error) {
      if (isMissing(error)) {
        return defaultChatUiState(context.project.id, context.version, randomUUID());
      }
      throw error;
    }
  }
}

function normalizeScope(project: DemoProject, editionIds: string[]): string[] {
    if (!Array.isArray(editionIds) || editionIds.length < 1 ||
        editionIds.some((id) => typeof id !== "string" || !project.editions.some((edition) => edition.id === id)) ||
        new Set(editionIds).size !== editionIds.length) {
      throw new Error("Choose current target editions before using Story chat.");
    }
    return [...editionIds].sort();
  }

function sameScope(left: readonly string[], right: readonly string[]): boolean {
    return left.length === right.length && left.every((id, index) => id === right[index]);
  }

function mergeMessages(
    stored: ChatHistoryEntry[],
    incoming: ChatHistoryEntry[],
    sessions: ChatUiState["sessions"]
  ): ChatHistoryEntry[] {
    const activeIds = new Set(sessions.filter((session) => !session.archived).map((session) => session.id));
    const merged = new Map(stored.map((entry) => [entry.id, entry]));
    for (const entry of incoming) {
      const previous = merged.get(entry.id);
      if (entry.sessionId && !activeIds.has(entry.sessionId)) continue;
      if (previous) {
        merged.set(entry.id, {
          ...entry,
          sessionId: previous.sessionId,
          targetEditionIds: previous.targetEditionIds,
          requestId: previous.requestId ?? entry.requestId,
          deliveryOutcome: previous.deliveryOutcome ?? entry.deliveryOutcome
        });
      } else {
        merged.set(entry.id, entry);
      }
    }
    return [...merged.values()].sort((left, right) => left.createdAt.localeCompare(right.createdAt));
  }

function pruneChatHistory(state: ChatUiState): ChatUiState {
    if (state.messages.length <= 200) return state;
    const archivedIds = new Set(state.sessions.filter((session) => session.archived).map((session) => session.id));
    const remove = new Set<string>();
    let excess = state.messages.length - 200;
    for (const entry of state.messages) {
      if (excess > 0 && (!entry.sessionId || archivedIds.has(entry.sessionId))) {
        remove.add(entry.id);
        excess -= 1;
      }
    }
    for (const entry of state.messages) {
      if (excess > 0 && !remove.has(entry.id)) {
        remove.add(entry.id);
        excess -= 1;
      }
    }
    const messages = state.messages.filter((entry) => !remove.has(entry.id));
    const usedSessionIds = new Set(messages.flatMap((entry) => entry.sessionId ? [entry.sessionId] : []));
    const sessions = state.sessions.filter((session) => !session.archived || usedSessionIds.has(session.id));
    return validateChatUiState({ ...state, messages, sessions });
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
