import type { IpcMain, IpcMainInvokeEvent } from "electron";
import type { CopilotStatus } from "../shared/ipc.js";
import {
  directorIpcChannels,
  type DirectorOwner,
  type DirectorProjection,
  type DirectorSourceCoverage,
  type DirectorWorkRow,
  type DirectorWorkState,
} from "../shared/director.js";
import type { ConversationRecord } from "../shared/conversation.js";
import type { ChatMetadataStore } from "./chat-metadata-store.js";
import type { OpenProjectContext } from "./project-store.js";
import type { AgentTasksAdapter } from "./agent-tasks.js";
import type { PackTaskOwnerContext } from "./pack-task-store.js";

export interface DirectorPackInventory {
  ownerId: string;
  label: string;
  lifecycle: "draft" | "intake" | "accepted";
  packKind?: "icons" | "components";
  revision: number;
  state: Exclude<DirectorWorkState, "offline">;
  updatedAt: string;
  diagnostic?: string;
  candidateId?: string;
  candidateRevision?: number;
  version?: string;
}

interface RecentEntry {
  name: string;
  projectFilePath: string;
}

export interface DirectorIpcOptions {
  ipcMain: Pick<IpcMain, "handle">;
  requireTrustedWindow(event: IpcMainInvokeEvent): unknown;
  listRecentProjects(): Promise<{ entries: RecentEntry[]; error: string | null }>;
  getOpenProject(): OpenProjectContext | null;
  resolveProject(entry: RecentEntry): Promise<OpenProjectContext>;
  metadata: ChatMetadataStore;
  agentTasks: AgentTasksAdapter;
  listPackInventory(): Promise<DirectorPackInventory[]>;
  listPackOwners(): Promise<PackTaskOwnerContext[]>;
  copilotStatus(): CopilotStatus;
  onInvalidate(revision: number): void;
  now?: () => number;
  coverageTtlMs?: number;
}

export interface RegisteredDirectorIpc {
  invalidate(): void;
  load(): Promise<DirectorProjection>;
}

export function registerDirectorIpc(options: DirectorIpcOptions): RegisteredDirectorIpc {
  let revision = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const invalidate = () => {
    revision += 1;
    if (timer) clearTimeout(timer);
    const nextRevision = revision;
    timer = setTimeout(() => {
      timer = undefined;
      options.onInvalidate(nextRevision);
    }, 25);
  };

  const load = async (): Promise<DirectorProjection> => {
    const resultRevision = ++revision;
    const [projects, packs] = await Promise.all([
      loadProjects(options),
      loadPacks(options),
    ]);
    const now = options.now?.() ?? Date.now();
    const coverage = [projects.coverage, packs.coverage].map((item) =>
      coverageWithExpiry(item, now, options.coverageTtlMs ?? 30_000));
    return {
      revision: resultRevision,
      coverage,
      owners: [...projects.owners, ...packs.owners],
      work: [...projects.work, ...packs.work],
    } satisfies DirectorProjection;
  };
  options.ipcMain.handle(directorIpcChannels.load, async (event) => {
    options.requireTrustedWindow(event);
    return load();
  });

  return { invalidate, load };
}

async function loadProjects(options: DirectorIpcOptions): Promise<{
  coverage: Omit<DirectorSourceCoverage, "expiresAt">;
  owners: DirectorOwner[];
  work: DirectorWorkRow[];
}> {
  const candidates = new Map<string, RecentEntry>();
  const open = options.getOpenProject();
  const reasons: string[] = [];
  if (open) candidates.set(open.project.id, {
    name: open.project.name,
    projectFilePath: open.filePath,
  });
  try {
    const recent = await options.listRecentProjects();
    if (recent.error) reasons.push(recent.error);
    for (const entry of recent.entries) {
      const context = open && sameIdentity(open.filePath, entry.projectFilePath)
        ? open
        : await options.resolveProject(entry).catch((error: unknown) => {
          reasons.push(safeReason(error));
          return null;
        });
      if (context && !candidates.has(context.project.id)) {
        candidates.set(context.project.id, entry);
      }
    }
  } catch (error) {
    reasons.push(safeReason(error));
  }

  const owners: DirectorOwner[] = [];
  const work: DirectorWorkRow[] = [];
  for (const [projectId, entry] of candidates) {
    try {
      const context = open?.project.id === projectId
        ? open
        : await options.resolveProject(entry);
      await options.agentTasks.refresh(context).catch((error: unknown) => {
        reasons.push(safeReason(error));
      });
      const records = await options.metadata.listConversations(context);
      const isOpen = Boolean(open && open.project.id === projectId);
      const unfinished = records.filter(isVerifiedUnfinishedProjectRecord);
      if (!isOpen && unfinished.length === 0) continue;
      const visible = isOpen ? records : unfinished;
      const state = explicitOffline(options.copilotStatus())
        ? "offline"
        : aggregateProjectState(visible);
      owners.push({
        id: projectId,
        kind: "project",
        label: context.project.name,
        routeKey: `project:${projectId}`,
        source: "projects",
        lifecycle: isOpen ? "open" : "closed",
        state,
        availability: copilotAvailability(options.copilotStatus(), state),
        lastUpdatedAt: latestTimestamp(visible),
        ownerEpoch: `${projectId}:${context.version}`,
        editions: context.project.editions.map((edition) => ({
          id: edition.id,
          name: edition.name,
        })),
      });
      work.push(...visible.map((record) => projectWorkRow(projectId, record)));
    } catch (error) {
      reasons.push(safeReason(error));
    }
  }
  const availability = explicitOffline(options.copilotStatus()) ? "offline" : "current";
  return {
    coverage: sourceCoverage("projects", reasons, availability),
    owners,
    work,
  };
}

async function loadPacks(options: DirectorIpcOptions): Promise<{
  coverage: Omit<DirectorSourceCoverage, "expiresAt">;
  owners: DirectorOwner[];
  work: DirectorWorkRow[];
}> {
  const reasons: string[] = [];
  const inventory = new Map<string, DirectorPackInventory>();
  try {
    for (const item of await options.listPackInventory()) {
      inventory.set(item.ownerId, item);
      if (item.diagnostic) reasons.push("Pack workspace inventory is incomplete.");
    }
  } catch (error) {
    reasons.push(safeReason(error));
  }

  let packOwners: PackTaskOwnerContext[] = [];
  try {
    packOwners = await options.listPackOwners();
    for (const owner of packOwners) {
      if (!inventory.has(owner.packId)) {
        inventory.set(owner.packId, {
          ownerId: owner.packId,
          label: owner.packLabel,
          lifecycle: "draft",
          revision: 0,
          state: "idle",
          updatedAt: new Date(options.now?.() ?? Date.now()).toISOString(),
        });
      }
    }
  } catch (error) {
    reasons.push(safeReason(error));
  }

  const recordsByOwner = new Map<string, ConversationRecord[]>();
  await Promise.all([...inventory.keys()].map(async (packId) => {
    const owner = packOwners.find((item) => item.packId === packId) ?? {
      packId,
      packLabel: inventory.get(packId)!.label,
    };
    if (inventory.get(packId)?.lifecycle === "accepted") return;
    try {
      await options.agentTasks.refreshPack(owner);
      recordsByOwner.set(packId, await options.agentTasks.listPackConversations(owner));
    } catch (error) {
      reasons.push(safeReason(error));
    }
  }));

  const availability = explicitOffline(options.copilotStatus()) ? "offline" : "current";
  const owners = [...inventory.values()].map((item): DirectorOwner => ({
    id: item.ownerId,
    kind: "pack",
    label: item.label,
    routeKey: `pack:${item.ownerId}`,
    source: "packs",
    lifecycle: item.lifecycle,
    state: explicitOffline(options.copilotStatus())
      ? "offline"
      : aggregateState(recordsByOwner.get(item.ownerId) ?? [], item.state),
    availability,
    lastUpdatedAt: latestTimestamp(recordsByOwner.get(item.ownerId) ?? [], item.updatedAt),
    ownerEpoch: `${item.ownerId}:${item.revision}`,
    draftRevision: item.revision,
    ...(item.version ? { packVersion: item.version } : {}),
  }));
  const work = owners.flatMap((owner) => {
    const item = inventory.get(owner.id)!;
    const records = recordsByOwner.get(owner.id) ?? [];
    return records.length
      ? records.map((record) => packWorkRow(item, record))
      : [{
        id: `pack:${owner.id}:workspace`,
        ownerId: owner.id,
        source: "packs",
        taskId: null,
        parentLogicalConversationId: `pack:${owner.id}`,
        editionIds: [],
        packBinding: packBinding(item),
        state: owner.state,
        lastUpdatedAt: owner.lastUpdatedAt,
        routeKey: `pack:${owner.id}:workspace`,
      } satisfies DirectorWorkRow];
  });
  const healthyOwners = owners.filter((owner) => owner.id !== "pack-source:incomplete");
  const healthyWork = work.filter((row) => row.ownerId !== "pack-source:incomplete");
  return {
    coverage: sourceCoverage("packs", reasons, availability),
    owners: healthyOwners,
    work: healthyWork,
  };
}

function projectWorkRow(projectId: string, record: ConversationRecord): DirectorWorkRow {
  return {
    id: `project:${projectId}:${record.id}`,
    ownerId: projectId,
    source: "projects",
    taskId: record.agentTaskId,
    parentLogicalConversationId: record.parentChatId,
    editionIds: [...(record.editionIds ?? (record.canvas.editionId ? [record.canvas.editionId] : []))],
    state: directorRecordState(record),
    lastUpdatedAt: record.updatedAt,
    routeKey: `project:${projectId}:conversation:${record.id}`,
    label: record.label,
    ...(record.description ? { description: record.description } : {}),
  };
}

function packWorkRow(item: DirectorPackInventory, record: ConversationRecord): DirectorWorkRow {
  return {
    id: `pack:${item.ownerId}:${record.id}`,
    ownerId: item.ownerId,
    source: "packs",
    taskId: record.agentTaskId,
    parentLogicalConversationId: record.parentChatId,
    editionIds: [],
    packBinding: packBinding(item),
    state: directorRecordState(record),
    lastUpdatedAt: record.updatedAt,
    routeKey: `pack:${item.ownerId}:conversation:${record.id}`,
    label: record.label,
    ...(record.description ? { description: record.description } : {}),
  };
}

function packBinding(item: DirectorPackInventory): NonNullable<DirectorWorkRow["packBinding"]> {
  return {
    workspaceId: item.ownerId,
    revision: item.revision,
    ...(item.candidateId ? { candidateId: item.candidateId } : {}),
    ...(item.candidateRevision !== undefined ? { candidateRevision: item.candidateRevision } : {}),
    ...(item.version ? { version: item.version } : {}),
  };
}

function directorRecordState(record: ConversationRecord): DirectorWorkState {
  return record.taskState === "idle" ? "idle" : record.status;
}

function isVerifiedUnfinishedProjectRecord(record: ConversationRecord): boolean {
  return record.kind === "agent-task"
    ? record.taskState !== "completed" && record.taskState !== "cancelled" &&
      record.taskState !== "failed"
    : record.status === "running" || record.status === "needs-you";
}

function aggregateState(
  records: readonly ConversationRecord[],
  fallback: DirectorWorkState = "idle",
): DirectorWorkState {
  const states = records.map(directorRecordState);
  for (const state of ["needs-you", "running", "interrupted", "completed", "idle"] as const) {
    if (states.includes(state)) return state;
  }
  return fallback;
}

function aggregateProjectState(records: readonly ConversationRecord[]): DirectorWorkState {
  const states = records.map(directorRecordState);
  if (states.includes("needs-you")) return "needs-you";
  if (states.includes("running")) return "running";
  if (states.includes("interrupted")) return "interrupted";
  if (records.some((record) => record.kind === "parent" && record.status === "idle")) return "idle";
  return "idle";
}

function latestTimestamp(records: readonly ConversationRecord[], fallback = "1970-01-01T00:00:00.000Z"): string {
  return records.reduce((latest, record) =>
    record.updatedAt > latest ? record.updatedAt : latest, fallback);
}

function coverageWithExpiry(
  coverage: Omit<DirectorSourceCoverage, "expiresAt">,
  now: number,
  ttl: number,
): DirectorSourceCoverage {
  return {
    ...coverage,
    expiresAt: new Date(now + ttl).toISOString(),
  };
}

function sourceCoverage(
  source: "projects" | "packs",
  reasons: string[],
  availability: "current" | "offline",
): Omit<DirectorSourceCoverage, "expiresAt"> {
  return {
    source,
    complete: reasons.length === 0,
    availability,
    observedAt: new Date().toISOString(),
    ...(reasons.length ? { reason: [...new Set(reasons)].join(" ") } : {}),
  };
}

function explicitOffline(status: CopilotStatus): boolean {
  return ["signed-out", "unsupported-auth", "runtime-unavailable"].includes(status.state);
}

function copilotAvailability(
  status: CopilotStatus,
  state: DirectorWorkState,
): "current" | "offline" {
  return explicitOffline(status) ? "offline" : state === "offline" ? "offline" : "current";
}

function safeReason(_error: unknown): string {
  return "Source evidence could not be loaded.";
}

function sameIdentity(left: string, right: string): boolean {
  return left.toLocaleLowerCase() === right.toLocaleLowerCase();
}
