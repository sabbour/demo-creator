import path from "node:path";
import type { IpcMain, IpcMainInvokeEvent } from "electron";
import type { ChatMetadataStore } from "./chat-metadata-store.js";
import type { OpenProjectContext } from "./project-store.js";
import type { AgentTasksAdapter } from "./agent-tasks.js";
import type { PackTaskOwnerContext } from "./pack-task-store.js";
import {
  conversationRouteRequestSchema,
  conversationListRequestSchema,
  conversationTranscriptRequestSchema,
  type ConversationListResult,
  type ConversationRecord,
  type PackConversationRouteRequest,
  type PackConversationTranscriptRequest,
  type ProjectConversationOwner,
  type ProjectConversationRouteRequest,
  type ProjectConversationTranscriptRequest,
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
  listPackTaskConversations?: () => Promise<ConversationRecord[]>;
  resolvePack?: (packId: string) => Promise<PackTaskOwnerContext>;
  agentTasks: AgentTasksAdapter;
}

export function registerConversationIpc(options: ConversationIpcOptions): void {
  options.ipcMain.handle("conversation:list", async (event, value?: unknown) => {
    const window = options.requireTrustedWindow(event);
    const request = value === undefined ? null : conversationListRequestSchema.parse(value);
    if (request?.ownerType === "pack") {
      if (!options.resolvePack) {
        return {
          records: [],
          errors: [{
            ownerType: "pack",
            ownerId: request.ownerId,
            ownerLabel: "Pack",
            projectFilePath: null,
            message: "Pack conversation routing is unavailable.",
            retry: request,
          }],
        } satisfies ConversationListResult;
      }
      try {
        const packOwner = await options.resolvePack(request.ownerId);
        if (packOwner.packId !== request.ownerId) {
          throw new Error("The conversation owner does not match the resolved Pack.");
        }
        await options.agentTasks.refreshPack(packOwner);
        const records = await options.agentTasks.listPackConversations(packOwner);
        records.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
        return { records, errors: [] } satisfies ConversationListResult;
      } catch (error) {
        return {
          records: [],
          errors: [{
            ownerType: "pack",
            ownerId: request.ownerId,
            ownerLabel: "Pack",
            projectFilePath: null,
            message: ownerErrorMessage("Pack conversations could not be loaded", error),
            retry: request,
          }],
        } satisfies ConversationListResult;
      }
    }
    if (request?.ownerType === "library") {
      try {
        const [packRecords, taskRecords] = await Promise.all([
          options.listPackConversations(window),
          options.listPackTaskConversations ? options.listPackTaskConversations() : Promise.resolve([]),
        ]);
        const records = [...packRecords, ...taskRecords]
          .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
        return {
          records,
          errors: [],
        } satisfies ConversationListResult;
      } catch (error) {
        return {
          records: [],
          errors: [{
            ownerType: "library",
            ownerId: "library",
            ownerLabel: "Library",
            projectFilePath: null,
            message: ownerErrorMessage("Library conversations could not be loaded", error),
            retry: request,
          }],
        } satisfies ConversationListResult;
      }
    }
    const selectedEntries = request?.ownerType === "project"
      ? [{ name: request.ownerLabel, projectFilePath: request.projectFilePath }]
      : null;
    const listed = selectedEntries ? { entries: selectedEntries, error: null } :
      await options.listRecentProjects();
    const result = {
      records: [] as ConversationRecord[],
      errors: [] as ConversationListResult["errors"],
    };
    if (listed.error) {
      result.errors.push({
        ownerType: "recent",
        ownerId: null,
        ownerLabel: "Recent Projects",
        projectFilePath: null,
        message: listed.error,
        retry: { ownerType: "recent" },
      });
    }
    await Promise.all(listed.entries.map(async (entry) => {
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
        result.records.push(...await options.metadata.listConversations(context));
      } catch (error) {
        result.errors.push({
          ownerType: "project",
          ownerId: null,
          ownerLabel: entry.name,
          projectFilePath: entry.projectFilePath,
          message: ownerErrorMessage(
            `Project "${entry.name}" conversations could not be loaded`,
            error,
          ),
          retry: {
            ownerType: "project",
            ownerLabel: entry.name,
            projectFilePath: entry.projectFilePath,
          },
        });
      }
    }));
    if (!request || request.ownerType === "recent") {
      try {
        const [packRecords, taskRecords] = await Promise.all([
          options.listPackConversations(window),
          options.listPackTaskConversations ? options.listPackTaskConversations() : Promise.resolve([]),
        ]);
        result.records.push(...packRecords, ...taskRecords);
      } catch (error) {
        result.errors.push({
          ownerType: "library",
          ownerId: "library",
          ownerLabel: "Library",
          projectFilePath: null,
          message: ownerErrorMessage("Library conversations could not be loaded", error),
          retry: { ownerType: "library" },
        });
      }
    }
    result.records.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
    return result;
  });

  options.ipcMain.handle("conversation:transcript", async (event, value: unknown) => {
    options.requireTrustedWindow(event);
    const request = conversationTranscriptRequestSchema.parse(value);
    if (request.owner.ownerType === "pack") {
      const packRequest = request as PackConversationTranscriptRequest;
      if (!options.resolvePack) {
        throw new Error("Pack conversation routing is unavailable.");
      }
      const packOwner = await options.resolvePack(packRequest.owner.ownerId);
      if (packOwner.packId !== packRequest.owner.ownerId) {
        throw new Error("The conversation owner does not match the resolved Pack.");
      }
      await options.agentTasks.refreshPack(packOwner);
      const transcript = await options.agentTasks.packTranscript(packOwner, packRequest);
      if (!transcript) {
        throw new Error("The conversation is no longer available.");
      }
      return transcript;
    }
    const projectRequest = request as ProjectConversationTranscriptRequest;
    const context = await options.resolveProject(projectRequest.owner, false);
    await options.agentTasks.refresh(context);
    return (await options.agentTasks.transcript(context, projectRequest)) ??
      options.metadata.transcript(context, projectRequest);
  });

  options.ipcMain.handle("conversation:route", async (event, value: unknown) => {
    options.requireTrustedWindow(event);
    const request = conversationRouteRequestSchema.parse(value);
    if (request.owner.ownerType === "pack") {
      const packRequest = request as PackConversationRouteRequest;
      if (!options.resolvePack) {
        throw new Error("Pack conversation routing is unavailable.");
      }
      const packOwner = await options.resolvePack(packRequest.owner.ownerId);
      if (packOwner.packId !== packRequest.owner.ownerId) {
        throw new Error("The conversation owner does not match the resolved Pack.");
      }
      await options.agentTasks.refreshPack(packOwner);
      const route = await options.agentTasks.setPackConversationRoute(packOwner, packRequest);
      if (packRequest.message) {
        route.delivery = await options.agentTasks.sendPack(packOwner, route, packRequest.message);
      }
      return route;
    }
    const projectRequest = request as ProjectConversationRouteRequest;
    const context = await options.resolveProject(projectRequest.owner, true);
    await options.agentTasks.refresh(context);
    const route = await options.metadata.setConversationRoute(context, projectRequest);
    if (projectRequest.message) {
      route.delivery = await options.agentTasks.send(context, route, projectRequest.message);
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

function ownerErrorMessage(prefix: string, error: unknown): string {
  const message = errorMessage(error)
    .replace(/\b[A-Za-z]:\\[^\r\n:]+/g, "[project path]")
    .replace(/\s+/g, " ")
    .trim();
  const detail = message.length > 180 ? `${message.slice(0, 177)}…` : message;
  return detail ? `${prefix}: ${detail}` : `${prefix}.`;
}
