import type { IpcMain, IpcMainInvokeEvent } from "electron";
import type { CopilotStatus } from "../shared/ipc.js";
import {
  directorIpcChannels,
  type DirectorBrowserActivity,
  type DirectorOwner,
  type DirectorProjection,
  type DirectorSourceCoverage,
  type DirectorTimelineEntry,
  type DirectorWorkRow,
  type DirectorWorkState,
} from "../shared/director.js";
import type { ConversationRecord } from "../shared/conversation.js";
import type { ChatMetadataStore } from "./chat-metadata-store.js";
import type { OpenProjectContext } from "./project-store.js";
import type { AgentTasksAdapter } from "./agent-tasks.js";
import type { PackTaskOwnerContext } from "./pack-task-store.js";
import type { DirectorDecisionRecord } from "../shared/director-decisions.js";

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
  iconCount?: number;
  built?: boolean;
  statusMessage?: string;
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
  getPackBrowserActivity?(): DirectorBrowserActivity | null;
  listDirectorTimeline?(): Promise<readonly DirectorTimelineEntry[]> | readonly DirectorTimelineEntry[];
  listPendingDecisions?(): Promise<readonly DirectorDecisionRecord[]> |
    readonly DirectorDecisionRecord[];
  copilotStatus(): CopilotStatus;
  onInvalidate(revision: number): void;
  onProjectionReady?(projection: DirectorProjection): void;
  now?: () => number;
  coverageTtlMs?: number;
}

export interface RegisteredDirectorIpc {
  invalidate(): void;
  load(): Promise<DirectorProjection>;
}

export function registerDirectorIpc(options: DirectorIpcOptions): RegisteredDirectorIpc {
  let revision = 0;
  let cacheGeneration = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cached: DirectorProjection | undefined;
  let loading: Promise<DirectorProjection> | undefined;
  const invalidate = () => {
    cached = undefined;
    loading = undefined;
    cacheGeneration += 1;
    revision += 1;
    if (timer) clearTimeout(timer);
    const nextRevision = revision;
    timer = setTimeout(() => {
      timer = undefined;
      options.onInvalidate(nextRevision);
    }, 25);
  };

  const refreshCachedCoverage = (): DirectorProjection => {
    const expiresAt = new Date(
      (options.now?.() ?? Date.now()) + (options.coverageTtlMs ?? 30_000),
    ).toISOString();
    if (cached && cached.coverage.some((item) => item.expiresAt !== expiresAt)) {
      cached = {
        ...cached,
        coverage: cached.coverage.map((item) => ({ ...item, expiresAt })),
      };
    }
    return cached!;
  };
  const load = async (): Promise<DirectorProjection> => {
    if (cached) return refreshCachedCoverage();
    if (loading) return loading;
    const generation = cacheGeneration;
    const operation = buildLoad(generation);
    loading = operation;
    void operation.then(
      () => { if (loading === operation) loading = undefined; },
      () => { if (loading === operation) loading = undefined; },
    );
    return operation;
  };
  const buildLoad = async (generation: number): Promise<DirectorProjection> => {
    const resultRevision = ++revision;
    const timelineValue = options.listDirectorTimeline?.() ?? [];
    const timelinePromise = Promise.resolve(timelineValue).catch(() => []);
    const readyTimeline = Array.isArray(timelineValue) ? timelineValue : null;
    const timeline: readonly DirectorTimelineEntry[] = [];
    const publish = (
      loaded: Awaited<ReturnType<typeof loadProjects>> | Awaited<ReturnType<typeof loadPacks>>,
    ) => {
      if (generation !== cacheGeneration) return;
      options.onProjectionReady?.({
        revision: resultRevision,
        coverage: [coverageWithExpiry(
          loaded.coverage,
          options.now?.() ?? Date.now(),
          options.coverageTtlMs ?? 30_000,
        )],
        owners: loaded.owners,
        work: loaded.work,
      });
    };
    const projectsPromise = loadProjects(options, timeline).then((loaded) => {
      publish(loaded);
      return loaded;
    });
    const packsPromise = loadPacks(options, timeline).then((loaded) => {
      publish(loaded);
      return loaded;
    });
    const [projects, packs, decisions] = await Promise.all([
      projectsPromise,
      packsPromise,
      Promise.resolve(options.listPendingDecisions?.() ?? []).catch(() => []),
    ]);
    addPendingDecisions(projects, packs, decisions);
    if (readyTimeline) addTimelineEntries(projects, packs, readyTimeline);
    void Promise.all([projectsPromise, packsPromise, timelinePromise]).then((
      [timelineProjects, timelinePacks, loadedTimeline],
    ) => {
      if (!loadedTimeline.length) return;
      if (generation !== cacheGeneration) return;
      addTimelineEntries(timelineProjects, timelinePacks, loadedTimeline);
      options.onProjectionReady?.({
        revision: resultRevision,
        coverage: [timelineProjects.coverage, timelinePacks.coverage].map((item) =>
          coverageWithExpiry(item, options.now?.() ?? Date.now(), options.coverageTtlMs ?? 30_000)),
        owners: [...timelineProjects.owners, ...timelinePacks.owners],
        work: [...timelineProjects.work, ...timelinePacks.work],
      });
    });
    const now = options.now?.() ?? Date.now();
    const coverage = [projects.coverage, packs.coverage].map((item) =>
      coverageWithExpiry(item, now, options.coverageTtlMs ?? 30_000));
    const result = {
      revision: resultRevision,
      coverage,
      owners: [...projects.owners, ...packs.owners],
      work: [...projects.work, ...packs.work],
    } satisfies DirectorProjection;
    if (generation === cacheGeneration) cached = result;
    return result;
  };
  options.ipcMain.handle(directorIpcChannels.load, async (event) => {
    options.requireTrustedWindow(event);
    return load();
  });

  return { invalidate, load };
}

function addTimelineEntries(
  projects: { owners: DirectorOwner[]; work: DirectorWorkRow[] },
  packs: { owners: DirectorOwner[]; work: DirectorWorkRow[] },
  timeline: readonly DirectorTimelineEntry[],
): void {
  for (const entry of timeline) {
    const target = entry.ownerKind === "pack" ? packs : projects;
    let owner = target.owners.find((item) => item.id === entry.ownerId);
    if (!owner) {
      owner = {
        id: entry.ownerId,
        kind: entry.ownerKind,
        label: entry.ownerLabel,
        routeKey: entry.routeKey,
        source: entry.ownerKind === "pack" ? "packs" : "projects",
        lifecycle: entry.ownerKind === "pack" ? "draft" : "closed",
        state: timelineWorkState(entry),
        availability: "current",
        lastUpdatedAt: entry.updatedAt,
        ...(entry.ownerKind === "project"
          ? { ownerEpoch: `${entry.ownerId}:timeline`, editions: [] }
          : {}),
      };
      target.owners.push(owner);
    }
    const row = directorTimelineWorkRow(entry);
    const placeholderIndex = target.work.findIndex((item) =>
      item.ownerId === entry.ownerId && item.id.endsWith(":workspace"));
    if (placeholderIndex >= 0) target.work.splice(placeholderIndex, 1);
    if (!target.work.some((item) => item.id === row.id)) target.work.push(row);
    if (owner.state !== "needs-you" &&
        ["running", "needs-review", "failed", "interrupted"].includes(row.state)) {
      owner.state = row.state;
    }
    if (entry.updatedAt > owner.lastUpdatedAt) owner.lastUpdatedAt = entry.updatedAt;
  }
}

function addPendingDecisions(
  projects: { owners: DirectorOwner[]; work: DirectorWorkRow[] },
  packs: { owners: DirectorOwner[]; work: DirectorWorkRow[] },
  decisions: readonly DirectorDecisionRecord[],
): void {
  const pending = decisions.filter((decision) =>
    decision.state === "pending" && decision.actionable && decision.actions.length > 0);
  const allOwners = [...projects.owners, ...packs.owners];
  for (const decision of pending) {
    const normalizedOwnerId = decision.owner.id.replace(/^(?:pack|intake):/iu, "");
    let owner = allOwners.find((item) =>
      item.id === decision.owner.id ||
      item.id.replace(/^(?:pack|intake):/iu, "") === normalizedOwnerId);
    if (!owner) {
      owner = {
        id: decision.owner.id,
        kind: decision.owner.kind,
        label: decision.owner.label,
        routeKey: decision.owner.routeKey,
        source: decision.owner.kind === "pack" ? "packs" : "projects",
        lifecycle: decision.owner.kind === "pack" ? "draft" : "closed",
        state: "needs-you",
        availability: "current",
        lastUpdatedAt: decision.updatedAt,
        ...(decision.owner.kind === "project" ? { ownerEpoch: `${decision.owner.id}:decision` } : {}),
      };
      if (owner.kind === "pack") packs.owners.push(owner);
      else projects.owners.push(owner);
      allOwners.push(owner);
    } else {
      owner.state = "needs-you";
      if (decision.updatedAt > owner.lastUpdatedAt) owner.lastUpdatedAt = decision.updatedAt;
    }
    const row: DirectorWorkRow = {
      id: `decision:${decision.id}`,
      ownerId: owner.id,
      source: decision.owner.kind === "pack" ? "packs" : "projects",
      taskId: decision.owner.taskId ?? null,
      parentLogicalConversationId: `${decision.owner.kind}:${decision.owner.id}`,
      editionIds: [],
      state: "needs-you",
      lastUpdatedAt: decision.updatedAt,
      routeKey: decision.owner.routeKey,
      label: decision.question,
    };
    if (owner.kind === "pack") packs.work.push(row);
    else projects.work.push(row);
  }
}

async function loadProjects(
  options: DirectorIpcOptions,
  timeline: readonly DirectorTimelineEntry[],
): Promise<{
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
    const resolved = await Promise.all(recent.entries.map(async (entry) => {
      const context = open && sameIdentity(open.filePath, entry.projectFilePath)
        ? open
        : await options.resolveProject(entry).catch((error: unknown) => {
          reasons.push(safeReason(error));
          return null;
        });
      return { entry, context };
    }));
    for (const { entry, context } of resolved) {
      if (context && !candidates.has(context.project.id)) candidates.set(context.project.id, entry);
    }
  } catch (error) {
    reasons.push(safeReason(error));
  }

  const owners: DirectorOwner[] = [];
  const work: DirectorWorkRow[] = [];
  const liveActivity = options.getPackBrowserActivity?.() ?? null;
  const contexts = await Promise.all([...candidates].map(async ([projectId, entry]) => {
    try {
      const context = open?.project.id === projectId
        ? open
        : await options.resolveProject(entry);
      return { projectId, context, entry };
    } catch (error) {
      reasons.push(safeReason(error));
      return null;
    }
  }));
  await Promise.all(contexts.map(async (candidate) => {
    if (!candidate) return;
    const { projectId, context } = candidate;
    try {
      await options.agentTasks.refresh(context).catch((error: unknown) => {
        reasons.push(safeReason(error));
      });
      const records = await options.metadata.listConversations(context);
      const isOpen = Boolean(open && open.project.id === projectId);
      const unfinished = records.filter(isVerifiedUnfinishedProjectRecord);
      const ownerTimeline = timeline.filter((entry) =>
        entry.ownerKind === "project" && entry.ownerId === projectId);
      if (!isOpen && unfinished.length === 0 && ownerTimeline.length === 0) return;
      const visible = isOpen ? records : unfinished;
      const state = explicitOffline(options.copilotStatus())
        ? "offline"
        : aggregateProjectState(visible, ownerTimeline.map(timelineWorkState));
      owners.push({
        id: projectId,
        kind: "project",
        label: context.project.name,
        routeKey: `project:${projectId}`,
        source: "projects",
        lifecycle: isOpen ? "open" : "closed",
        state,
        availability: copilotAvailability(options.copilotStatus(), state),
        lastUpdatedAt: latestDirectorTimestamp(visible, ownerTimeline),
        ownerEpoch: `${projectId}:${context.version}`,
        editions: context.project.editions.map((edition) => ({
          id: edition.id,
          name: edition.name,
        })),
      });
      const projectRows = [
        ...visible.map((record) => projectWorkRow(projectId, record)),
        ...ownerTimeline.map(directorTimelineWorkRow),
      ];
      if (liveActivity?.ownerId === projectId) {
        const target = projectRows.find((row) => row.state === "running") ?? projectRows[0];
        if (target) {
          target.browserActivity = liveActivity;
          if (target.state === "idle") target.state = "running";
        }
      }
      work.push(...projectRows);
    } catch (error) {
      reasons.push(safeReason(error));
    }
  }));
  const availability = explicitOffline(options.copilotStatus()) ? "offline" : "current";
  return {
    coverage: sourceCoverage("projects", reasons, availability),
    owners,
    work,
  };
}

async function loadPacks(
  options: DirectorIpcOptions,
  timeline: readonly DirectorTimelineEntry[],
): Promise<{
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
      } else {
        const item = inventory.get(owner.packId)!;
        if (!directorPackLabelUsable(item.label, owner.packId) &&
            directorPackLabelUsable(owner.packLabel, owner.packId)) {
          item.label = owner.packLabel;
        }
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
      recordsByOwner.set(packId, await options.agentTasks.listPackConversations(owner));
    } catch (error) {
      reasons.push(safeReason(error));
    }
  }));

  const availability = explicitOffline(options.copilotStatus()) ? "offline" : "current";
  const liveActivity = options.getPackBrowserActivity?.() ?? null;
  const owners = [...inventory.values()].map((item): DirectorOwner => {
    const records = recordsByOwner.get(item.ownerId) ?? [];
    const ownerTimeline = timeline.filter((entry) =>
      entry.ownerKind === "pack" && entry.ownerId === item.ownerId);
    return {
      id: item.ownerId,
      kind: "pack",
      label: item.label,
      routeKey: `pack:${item.ownerId}`,
      source: "packs",
      lifecycle: item.lifecycle,
      state: explicitOffline(options.copilotStatus())
        ? "offline"
        : aggregateState(records, item.state, ownerTimeline.map(timelineWorkState)),
      availability,
      lastUpdatedAt: latestDirectorTimestamp(records, ownerTimeline, item.updatedAt),
      ownerEpoch: `${item.ownerId}:${item.revision}`,
      draftRevision: item.revision,
      ...(item.version ? { packVersion: item.version } : {}),
      ...(item.iconCount !== undefined ? { packIconCount: item.iconCount } : {}),
      ...(item.built !== undefined ? { packBuilt: item.built } : {}),
    };
  });
  const work = owners.flatMap((owner) => {
    const item = inventory.get(owner.id)!;
    const records = recordsByOwner.get(owner.id) ?? [];
    const ownerTimeline = timeline.filter((entry) =>
      entry.ownerKind === "pack" && entry.ownerId === owner.id);
    const rows: DirectorWorkRow[] = [
      ...records.map((record) => packWorkRow(item, record)),
      ...ownerTimeline.map((entry) => ({
        ...directorTimelineWorkRow(entry),
        packBinding: packBinding(item),
      })),
    ];
    const progressRow = rows.find((row) => row.state === "running") ?? rows[0];
    if (progressRow && item.statusMessage) progressRow.progressMessage = item.statusMessage;
    const resolvedRows: DirectorWorkRow[] = rows.length ? rows : [{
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
        label: item.label,
        ...(item.statusMessage ? {
          description: item.statusMessage,
          progressMessage: item.statusMessage,
        } : { description: "Pack agent task" }),
      } satisfies DirectorWorkRow];
    if (liveActivity && liveActivity.ownerId === owner.id) {
      const targetRow = resolvedRows.find((row) => row.state === "running") ?? resolvedRows[0];
      if (targetRow) {
        targetRow.browserActivity = liveActivity;
        if (targetRow.state === "idle") targetRow.state = "running";
      }
    }
    return resolvedRows;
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
    ...(record.description ? { progressMessage: record.description } : {}),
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
    ...(record.description ? { progressMessage: record.description } : {}),
    ...(item.statusMessage ? { progressMessage: item.statusMessage } : {}),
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
  if (record.taskState === "idle" && record.status === "needs-you") return "idle";
  if (record.ownerType === "pack" && record.status === "needs-you") return "needs-you";
  if (record.taskState === "failed") return "failed";
  if (record.taskState === "cancelled") return "interrupted";
  return record.taskState === "idle" ? "idle" : record.status;
}

function directorTimelineWorkRow(entry: DirectorTimelineEntry): DirectorWorkRow {
  return {
    id: `director:${entry.requestId}`,
    ownerId: entry.ownerId,
    source: entry.ownerKind === "project" ? "projects" : "packs",
    taskId: entry.requestId,
    parentLogicalConversationId: `${entry.ownerKind}:${entry.ownerId}`,
    editionIds: [],
    state: timelineWorkState(entry),
    lastUpdatedAt: entry.updatedAt,
    routeKey: entry.routeKey,
    label: entry.ownerLabel,
  };
}

function timelineWorkState(entry: DirectorTimelineEntry): DirectorWorkState {
  switch (entry.status as DirectorTimelineEntry["status"] | "rejected" | "cancelled" | "awaiting-author") {
    case "checking":
    case "queued":
    case "running":
      return "running";
    case "awaiting-author":
    case "needs-you":
    case "needs-review":
      return "needs-you";
    case "completed":
      return "completed";
    case "failed":
      return "failed";
    case "rejected":
    case "cancelled":
    case "interrupted":
      return "interrupted";
    default:
      return "idle";
  }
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
  additional: readonly DirectorWorkState[] = [],
): DirectorWorkState {
  const states = [...records.map(directorRecordState), ...additional, fallback];
  for (const state of ["needs-you", "running", "failed", "interrupted", "completed", "idle"] as const) {
    if (states.includes(state)) return state;
  }
  return fallback;
}

function aggregateProjectState(
  records: readonly ConversationRecord[],
  additional: readonly DirectorWorkState[] = [],
): DirectorWorkState {
  const states = [...records.map(directorRecordState), ...additional];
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

function directorPackLabelUsable(label: string, ownerId: string): boolean {
  const normalized = label.trim();
  const normalizedId = ownerId.replace(/^(?:pack|intake):/iu, "");
  return Boolean(normalized) &&
    normalized !== normalizedId &&
    normalized.replace(/^Pack\s+/iu, "") !== normalizedId &&
    !/^(?:Pack\s+)?(?:icon-)?workspace-[0-9a-z-]+$/iu.test(normalized);
}

function latestDirectorTimestamp(
  records: readonly ConversationRecord[],
  timeline: readonly DirectorTimelineEntry[],
  fallback = "1970-01-01T00:00:00.000Z",
): string {
  return timeline.reduce((latest, entry) =>
    entry.updatedAt > latest ? entry.updatedAt : latest, latestTimestamp(records, fallback));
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
