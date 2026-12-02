import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, open, readFile, readdir, rename, rm } from "node:fs/promises";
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
import type { ProjectCopilotSessionBinding } from "../shared/chat.js";
import type { OpenProjectContext } from "./project-store.js";
import {
  validateConversationRecord,
  type ConversationRecord,
  type ConversationRoute,
  type ProjectConversationRouteRequest,
  type ConversationTranscript,
  type ProjectConversationTranscriptRequest,
} from "../shared/conversation.js";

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

  async readProjectCopilotSession(
    projectId: string, projectFilePath: string,
  ): Promise<ProjectCopilotSessionBinding | undefined> {
    let contents: string;
    try {
      contents = await readFile(this.filePath(projectFilePath, projectId), "utf8");
    } catch (error) {
      if (isMissing(error)) return undefined;
      throw error;
    }
    const state = validateChatUiState(JSON.parse(contents));
    const binding = state.copilotSession;
    if (binding && (state.projectId !== projectId || binding.projectId !== projectId ||
        pathIdentity(binding.projectFilePath) !== pathIdentity(projectFilePath))) {
      throw new Error("The Copilot session belongs to another Project.");
    }
    return binding;
  }

  projectCopilotSession(context: OpenProjectContext): Promise<ProjectCopilotSessionBinding> {
    return this.enqueue(async () => {
      const loaded = await this.load(context);
      if (loaded.status === "failed" || loaded.needsRetry) {
        throw new Error(loaded.notice || "Project chat metadata must be restored before sending.");
      }
      const existing = loaded.state.copilotSession;
      if (existing) {
        await this.assertCopilotSessionOwner(context, existing.id);
        return structuredClone(existing);
      }
      const binding = this.newBinding(context);
      await this.assertCopilotSessionOwner(context, binding.id);
      await this.writeState(context, validateChatUiState({ ...loaded.state, copilotSession: binding }));
      return binding;
    });
  }

  async markCopilotSessionCreated(context: OpenProjectContext, sessionId: string): Promise<void> {
    await this.updateCopilotSession(context, sessionId, (binding) => ({ ...binding, created: true }));
  }

  async updateCopilotSessionCanvases(
    context: OpenProjectContext,
    sessionId: string,
    openCanvases: ProjectCopilotSessionBinding["openCanvases"],
    canvasBindings?: Record<string, string>,
  ): Promise<void> {
    await this.updateCopilotSession(context, sessionId, (binding) => ({
      ...binding,
      openCanvases: structuredClone(openCanvases),
      ...(canvasBindings ? { canvasBindings: { ...canvasBindings } } : {})
    }));
  }

  startNewProjectCopilotSession(context: OpenProjectContext): Promise<ProjectCopilotSessionBinding> {
    return this.enqueue(async () => {
      const loaded = await this.load(context);
      if (loaded.status === "failed" || loaded.needsRetry) {
        throw new Error(loaded.notice || "Project chat metadata must be restored before starting a session.");
      }
      const binding = this.newBinding(context);
      await this.assertCopilotSessionOwner(context, binding.id);
      await this.writeState(context, validateChatUiState({ ...loaded.state, copilotSession: binding }));
      return binding;
    });
  }

  private newBinding(context: OpenProjectContext): ProjectCopilotSessionBinding {
    return {
      id: randomUUID(),
      projectId: context.project.id,
      projectFilePath: context.filePath,
      created: false,
      openCanvases: []
    };
  }

  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const operation = this.saveQueue.then(work);
    this.saveQueue = operation.then(() => undefined, () => undefined);
    return operation;
  }

  private async updateCopilotSession(
    context: OpenProjectContext,
    sessionId: string,
    update: (binding: ProjectCopilotSessionBinding) => ProjectCopilotSessionBinding,
  ): Promise<void> {
    return this.enqueue(async () => {
      const loaded = await this.load(context);
      const binding = loaded.state.copilotSession;
      if (!binding || binding.id !== sessionId) {
        throw new Error("The Project Copilot session changed before its state was saved.");
      }
      await this.assertCopilotSessionOwner(context, sessionId);
      await this.writeState(context, validateChatUiState({
        ...loaded.state,
        copilotSession: update(binding)
      }));
    });
  }

  private async assertCopilotSessionOwner(
    context: OpenProjectContext,
    sessionId: string,
  ): Promise<void> {
    const directory = path.join(this.userDataDirectory, "m1b-chat");
    let entries;
    try {
      entries = await readdir(directory);
    } catch (error) {
      if (isMissing(error)) return;
      throw error;
    }
    for (const entry of entries) {
      if (!entry.endsWith(".json")) continue;
      let contents: string;
      try {
        contents = await readFile(path.join(directory, entry), "utf8");
      } catch (error) {
        if (isMissing(error)) continue;
        throw error;
      }
      let binding: unknown;
      try {
        binding = (JSON.parse(contents) as { copilotSession?: unknown }).copilotSession;
      } catch {
        // Unparseable files cannot hold a usable binding; load() reports them for their own Project.
        continue;
      }
      if (!binding || typeof binding !== "object" || (binding as { id?: unknown }).id !== sessionId) continue;
      const owner = binding as { projectId?: unknown; projectFilePath?: unknown };
      if (owner.projectId !== context.project.id ||
          typeof owner.projectFilePath !== "string" ||
          pathIdentity(owner.projectFilePath) !== pathIdentity(context.filePath)) {
        throw new Error("The Project Copilot session belongs to another Project.");
      }
    }
  }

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
            ...(validated.copilotSession ? { copilotSession: validated.copilotSession } : {}),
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
      const stored = pending ?? await this.readState(context);
      if (stored &&
          (stored.conversationRevision ?? 0) !== (current.conversationRevision ?? 0)) {
        throw new Error("The conversation changed. Reload chat state before saving.");
      }
      const state = validateCanvasState(pruneChatHistory({
        ...current,
        projectVersion: context.version,
        copilotSession: stored.copilotSession,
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
      !session.archived && !session.agentTaskId && sameScope(session.editionIds, scope));
    if (existing) return existing.id;
    const session = {
      id: randomUUID(),
      editionIds: scope,
      archived: false,
      parentChatId: loaded.state.parentChatId!
    };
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
      !item.archived && !item.agentTaskId && sameScope(item.editionIds, scope));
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
        item.id === sessionId && !item.archived && !item.agentTaskId &&
        sameScope(item.editionIds, scope));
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

  async listConversations(context: OpenProjectContext): Promise<ConversationRecord[]> {
    const loaded = await this.load(context);
    if (loaded.status === "failed") {
      throw new Error(loaded.notice || "The saved conversation metadata could not be read.");
    }
    return projectConversationRecords(context, loaded.state);
  }

  async syncAgentTasks(
    context: OpenProjectContext,
    parentSessionId: string,
    tasks: Array<{
      task: {
        id: string;
        displayName?: string;
        description: string;
        status: "running" | "idle" | "completed" | "failed" | "cancelled";
        startedAt: string;
        completedAt?: string;
      };
      progress: unknown;
    }>,
  ): Promise<void> {
    const operation = this.saveQueue.then(async () => {
      const loaded = await this.load(context);
      if (loaded.status === "failed" || loaded.needsRetry) {
        throw new Error(loaded.notice || "Conversation metadata must be restored before syncing tasks.");
      }
      const sessions = [...loaded.state.sessions];
      const reported = new Set(tasks.map(({ task }) => task.id));
      for (let index = 0; index < sessions.length; index += 1) {
        const session = sessions[index]!;
        if (!session.agentTaskId || session.parentSessionId !== parentSessionId ||
            session.agentStatus !== "running" || reported.has(session.agentTaskId)) continue;
        sessions[index] = {
          ...session,
          agentStatus: "interrupted",
          agentRevision: (session.agentRevision ?? 0) + 1,
          updatedAt: new Date().toISOString(),
        };
      }
      for (const { task } of tasks) {
        const existingIndex = sessions.findIndex((session) => session.agentTaskId === task.id);
        const existing = existingIndex >= 0 ? sessions[existingIndex]! : undefined;
        const unchanged = existing &&
          existing.parentSessionId === parentSessionId &&
          existing.agentStatus === task.status &&
          existing.label === (task.displayName ?? task.description);
        if (unchanged) continue;
        const next = {
          id: existing?.id ?? randomUUID(),
          editionIds: existing?.editionIds ?? [],
          archived: existing?.archived ?? false,
          parentChatId: loaded.state.parentChatId!,
          parentSessionId,
          agentTaskId: task.id,
          agentStatus: task.status,
          agentRevision: (existing?.agentRevision ?? 0) + 1,
          updatedAt: task.completedAt ?? task.startedAt,
          label: task.displayName ?? task.description,
          description: task.description,
        };
        if (existingIndex >= 0) sessions.splice(existingIndex, 1, next);
        else sessions.push(next);
      }
      if (sessions.length === loaded.state.sessions.length &&
          sessions.every((session, index) =>
            JSON.stringify(session) === JSON.stringify(loaded.state.sessions[index]))) {
        return;
      }
      await this.writeState(context, validateChatUiState({ ...loaded.state, sessions }));
    });
    this.saveQueue = operation.then(() => undefined, () => undefined);
    return operation;
  }

  async agentTaskBinding(
    context: OpenProjectContext,
    conversationId: string,
  ): Promise<{
    sessionId: string;
    parentChatId: string;
    parentSessionId: string;
    agentTaskId: string;
    conversationRevision: number;
    canvas: ConversationRecord["canvas"];
  } | null> {
    const loaded = await this.load(context);
    const session = loaded.state.sessions.find((item) =>
      item.id === conversationId && item.agentTaskId && !item.archived);
    if (!session) return null;
    const conversation = projectConversationRecords(context, loaded.state).find(
      (record) => record.id === conversationId,
    );
    if (!conversation) return null;
    return {
      sessionId: session.id,
      parentChatId: loaded.state.parentChatId!,
      parentSessionId: session.parentSessionId!,
      agentTaskId: session.agentTaskId!,
      conversationRevision: loaded.state.conversationRevision ?? 0,
      canvas: conversation.canvas,
    };
  }

  async recordAgentTaskMessages(
    context: OpenProjectContext,
    parentSessionId: string,
    messages: Array<{ agentTaskId: string; message: ChatHistoryEntry }>,
  ): Promise<void> {
    await this.enqueue(async () => {
      const loaded = await this.load(context);
      if (loaded.status === "failed" || loaded.needsRetry) {
        throw new Error(loaded.notice || "Restore chat metadata before saving agent messages.");
      }
      const sessions = new Map(loaded.state.sessions
        .filter((session) => session.parentSessionId === parentSessionId && session.agentTaskId)
        .map((session) => [session.agentTaskId!, session]));
      const incoming = messages.flatMap(({ agentTaskId, message }) => {
        const session = sessions.get(agentTaskId);
        return session ? [{
          ...message, sessionId: session.id, targetEditionIds: [...session.editionIds],
        }] : [];
      });
      if (!incoming.length) return;
      const state = validateChatUiState(pruneChatHistory({
        ...loaded.state,
        messages: mergeMessages(loaded.state.messages, incoming, loaded.state.sessions),
      }));
      await this.writeState(context, state);
    });
  }

  async transcript(
    context: OpenProjectContext,
    request: ProjectConversationTranscriptRequest,
  ): Promise<ConversationTranscript> {
    this.assertConversationOwner(context, request);
    if (request.expectedProjectVersion !== context.version) {
      throw new Error("The project changed. Reload its conversations before opening a transcript.");
    }
    const loaded = await this.load(context);
    const record = projectConversationRecords(context, loaded.state).find(
      (item) => item.id === request.conversationId,
    );
    if (!record) throw new Error("The conversation is no longer available.");
    return projectConversationTranscript(context, loaded.state, record);
  }

  async setConversationRoute(
    context: OpenProjectContext,
    request: ProjectConversationRouteRequest,
  ): Promise<ConversationRoute> {
    this.assertConversationOwner(context, request);
    if (request.expectedProjectVersion !== context.version) {
      throw new Error("The project changed. Reload its conversations before changing the recipient.");
    }
    const loaded = await this.load(context);
    if (loaded.needsRetry) throw new Error("Retry saving chat metadata before changing the recipient.");
    if (request.expectedConversationRevision !== (loaded.state.conversationRevision ?? 0)) {
      throw new Error("The conversation changed. Reload it before changing the recipient.");
    }
    if (!loaded.state.canvases.some((canvas) => canvas.instanceId === request.canvasInstanceId)) {
      throw new Error("The selected Canvas does not belong to this Project conversation.");
    }
    const records = projectConversationRecords(context, loaded.state);
    const conversation = records.find((item) => item.id === request.conversationId);
    if (!conversation) throw new Error("The conversation is no longer available.");
    const allowedRecipients = [loaded.state.parentChatId, conversation.sessionId].filter(
      (value): value is string => Boolean(value),
    );
    if (!allowedRecipients.includes(request.recipientId)) {
      throw new Error("The reply recipient does not belong to the selected conversation.");
    }
    const next = validateChatUiState({
      ...loaded.state,
      selectedConversationId: conversation.id,
      recipientId: request.recipientId,
      activeCanvasInstanceId: request.canvasInstanceId,
      conversationRevision: (loaded.state.conversationRevision ?? 0) + 1,
    });
    await this.writeState(context, next);
    return {
      conversationId: next.selectedConversationId!,
      recipientId: next.recipientId!,
      parentChatId: next.parentChatId!,
      canvasInstanceId: next.activeCanvasInstanceId!,
      projectId: next.projectId,
      projectVersion: next.projectVersion,
      conversationRevision: next.conversationRevision!,
    };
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

  private assertConversationOwner(
    context: OpenProjectContext,
    request: Pick<ProjectConversationTranscriptRequest, "owner">,
  ): void {
    if (request.owner.ownerType !== "project" ||
        request.owner.ownerId !== context.project.id ||
        pathIdentity(request.owner.projectFilePath) !== pathIdentity(context.filePath)) {
      throw new Error("The conversation owner does not match the open Project.");
    }
  }
}

export function projectConversationRecords(
  context: OpenProjectContext,
  input: ChatUiState,
): ConversationRecord[] {
  const state = validateChatUiState(input);
  const activeCanvas = state.canvases.find(
    (canvas) => canvas.instanceId === state.activeCanvasInstanceId,
  );
  const activeSessions = new Set(
    state.sessions.filter((item) => !item.archived).map((item) => item.id),
  );
  const taskSessionIds = new Set(
    state.sessions.filter((session) => session.agentTaskId && !session.archived).map((session) => session.id),
  );
  const messages = state.messages.filter((message) =>
    message.sessionId && activeSessions.has(message.sessionId));
  const parentMessages = messages.filter((message) => !taskSessionIds.has(message.sessionId!));
  const pending = [...parentMessages].reverse().find((message) => message.outcome === "pending");
  const needsYou = [...parentMessages].reverse().find((message) =>
    message.outcome === "candidate" || message.outcome === "failed");
  const source = pending ?? needsYou ?? parentMessages.at(-1);
  const updatedAt = source?.createdAt ?? new Date(0).toISOString();
  const canvas = {
    type: activeCanvas?.type ?? "project",
    instanceId: activeCanvas?.instanceId ?? null,
    ...(activeCanvas?.editionId ? { editionId: activeCanvas.editionId } : {}),
    ...(activeCanvas?.selectedCueId ? { selectedCueId: activeCanvas.selectedCueId } : {}),
    ...(activeCanvas?.selectedActionId ? { selectedActionId: activeCanvas.selectedActionId } : {}),
  } as ConversationRecord["canvas"];
  return [
    validateConversationRecord({
      id: state.parentChatId!,
      kind: "parent",
      ownerType: "project",
      ownerId: state.projectId,
      ownerLabel: context.project.name,
      parentChatId: state.parentChatId!,
      sessionId: null,
      agentTaskId: null,
      recipientId: state.parentChatId!,
      status: pending ? "running" : needsYou ? "needs-you" : "idle",
      label: pending
        ? "Project chat is working"
        : needsYou
          ? "Review the proposed story change"
          : `${context.project.name} chat`,
      updatedAt,
      projectFilePath: context.filePath,
      projectVersion: context.version,
      conversationRevision: state.conversationRevision ?? 0,
      ...(activeCanvas?.editionId ? { editionIds: [activeCanvas.editionId] } : {}),
      canvas,
    }),
    ...state.sessions.filter((session) => session.agentTaskId && !session.archived).map((session) => {
      const taskMessages = messages.filter((message) => message.sessionId === session.id);
      const taskPending = [...taskMessages].reverse().find((message) => message.outcome === "pending");
      const taskNeedsYou = [...taskMessages].reverse().find(
        (message) => message.outcome === "candidate" || message.outcome === "failed",
      );
      return validateConversationRecord({
        id: session.id,
        kind: "agent-task",
        ownerType: "project",
        ownerId: state.projectId,
        ownerLabel: context.project.name,
        parentChatId: state.parentChatId!,
        sessionId: session.id,
        agentTaskId: session.agentTaskId,
        agentRevision: session.agentRevision,
        taskState: session.agentStatus,
        recipientId: state.recipientId === session.id ? session.id : state.parentChatId,
        status: session.agentStatus === "completed"
          ? "completed"
          : session.agentStatus === "interrupted" || session.agentStatus === "cancelled"
            ? "interrupted"
            : session.agentStatus === "running"
              ? "running"
              : session.agentStatus === "idle" || session.agentStatus === "failed"
                ? "needs-you"
                : taskPending ? "running" : taskNeedsYou ? "needs-you" : "idle",
        label: session.label ?? (
          taskNeedsYou ? "Task needs attention" : taskPending ? "Task is running" : "Project task"
        ),
        ...(session.description ? { description: session.description } : {}),
        updatedAt: session.updatedAt ??
          (taskPending ?? taskNeedsYou ?? taskMessages.at(-1))?.createdAt ?? updatedAt,
        projectFilePath: context.filePath,
        projectVersion: context.version,
        conversationRevision: state.conversationRevision ?? 0,
        editionIds: [...session.editionIds],
        canvas,
      });
    }),
  ];
}

export function projectConversationTranscript(
  context: OpenProjectContext,
  state: ChatUiState,
  conversation: ConversationRecord,
): ConversationTranscript {
  const sessionIds = conversation.kind === "agent-task"
    ? new Set([conversation.sessionId!])
    : new Set(state.sessions.filter((session) => !session.agentTaskId).map((session) => session.id));
  const messages = state.messages.filter((message) =>
    message.sessionId ? sessionIds.has(message.sessionId) : conversation.kind === "parent");
  return {
    conversationId: conversation.id,
    ownerType: conversation.ownerType,
    ownerId: conversation.ownerId,
    parentChatId: conversation.parentChatId,
    sessionId: conversation.sessionId,
    agentTaskId: conversation.agentTaskId,
    projectVersion: context.version,
    conversationRevision: state.conversationRevision ?? 0,
    messages: structuredClone(messages),
    canvas: structuredClone(conversation.canvas),
  };
}

function pathIdentity(filePath: string): string {
  const resolved = path.resolve(filePath);
  return process.platform === "win32" ? path.normalize(resolved).toLowerCase() : resolved;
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
