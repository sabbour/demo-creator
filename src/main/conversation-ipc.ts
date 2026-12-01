import path from "node:path";
import type { IpcMain, IpcMainInvokeEvent } from "electron";
import type { ChatMetadataStore } from "./chat-metadata-store.js";
import type { OpenProjectContext } from "./project-store.js";
import type { AgentTasksAdapter } from "./agent-tasks.js";
import {
  conversationRouteRequestSchema,
  conversationTranscriptRequestSchema,
  type ConversationRecord,
  type ProjectConversationOwner,
} from "../shared/conversation.js";

type RecentEntry = { name: string; projectFilePath: string };

export interface ConversationIpcOptions {
  ipcMain: Pick<IpcMain, "handle">;
  requireTrustedWindow: (event: IpcMainInvokeEvent) => unknown;
  listRecentProjects: () => Promise<{ entries: RecentEntry[]; error: string | null }>;
  resolveProject: (
    owner: ProjectConversationOwner,
    openForRoute: boolean,
  ) => Promise<OpenProjectContext>;
  metadata: ChatMetadataStore;
  listPackConversations: (window: unknown) => Promise<ConversationRecord[]>;
  agentTasks: AgentTasksAdapter;
}

export function registerConversationIpc(options: ConversationIpcOptions): void {
  options.ipcMain.handle("conversation:list", async (event) => {
    const window = options.requireTrustedWindow(event);
    const listed = await options.listRecentProjects();
    if (listed.error) throw new Error(listed.error);
    const results = await Promise.all(listed.entries.map(async (entry) => {
      try {
        const context = await options.resolveProject({
          ownerType: "project",
          ownerId: "",
          projectFilePath: entry.projectFilePath,
        }, false);
        const records = await options.metadata.listConversations(context);
        if (records.some((record) => record.ownerType === "project")) {
          await options.agentTasks.refresh(context);
        }
        return await options.metadata.listConversations(context);
      } catch (error) {
        throw new Error(
          `Project "${entry.name}" conversations could not be loaded: ${errorMessage(error)}`,
        );
      }
    }));
    const packRecords = await options.listPackConversations(window);
    return [...results.flat(), ...packRecords].sort((left, right) =>
      right.updatedAt.localeCompare(left.updatedAt));
  });

  options.ipcMain.handle("conversation:transcript", async (event, value: unknown) => {
    options.requireTrustedWindow(event);
    const request = conversationTranscriptRequestSchema.parse(value);
    const context = await options.resolveProject(request.owner, false);
    await options.agentTasks.refresh(context);
    return (await options.agentTasks.transcript(context, request)) ??
      options.metadata.transcript(context, request);
  });

  options.ipcMain.handle("conversation:route", async (event, value: unknown) => {
    options.requireTrustedWindow(event);
    const request = conversationRouteRequestSchema.parse(value);
    const context = await options.resolveProject(request.owner, true);
    await options.agentTasks.refresh(context);
    const route = await options.metadata.setConversationRoute(context, request);
    if (request.message) {
      route.delivery = await options.agentTasks.send(context, route, request.message);
    }
    return route;
  });
}

export function sameProjectPath(left: string, right: string): boolean {
  const normalize = (value: string) => {
    const resolved = path.normalize(path.resolve(value));
    return process.platform === "win32" ? resolved.toLowerCase() : resolved;
  };
  return normalize(left) === normalize(right);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
