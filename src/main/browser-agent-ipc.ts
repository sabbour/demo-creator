import { randomUUID } from "node:crypto";
import type { BrowserWindow, IpcMain, IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import {
  browserAgentChannels,
  type BrowserComponentActionApprovalPayload,
  type BrowserComponentActionApprovalResult,
  type BrowserOriginApprovalRequest,
  type BrowserOriginApprovalResolution,
  type BrowserOriginApprovalResult,
} from "../shared/browser-agent.js";
import type {
  DirectorDecisionAction,
  DirectorDecisionRecord,
  DirectorDecisionState,
} from "../shared/director-decisions.js";
import { BrowserAgentControl } from "./browser-agent-control.js";
import {
  normalizePackScopeKey,
  type BrowserOwnerToken,
} from "./browser-owner-adapters.js";

type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;

export interface BrowserAgentIpcOptions {
  ipcMain: Pick<IpcMain, "handle" | "removeHandler">;
  requireTrustedWindow(event: IpcMainInvokeEvent): BrowserWindow;
  getControl(window: BrowserWindow): BrowserAgentControl;
  cancelChatWork(window: BrowserWindow): Promise<void>;
  /** Returns the browser from manual control to app control before a new share. */
  prepareShare?(window: BrowserWindow, browserId: string): Promise<void>;
  pendingOriginApprovals?(
    window: BrowserWindow,
    packScopeKey?: string,
  ): BrowserOriginApprovalRequest[];
  resolveOriginApproval?(
    window: BrowserWindow,
    requestId: string,
    resolution: BrowserOriginApprovalResolution,
  ): void;
}

function normalizeResolution(
  resolution: BrowserOriginApprovalResolution,
): { approved: true } | { approved: false; reason: "denied" | "ui-unavailable" } {
  if (typeof resolution === "boolean") {
    return resolution ? { approved: true } : { approved: false, reason: "denied" };
  }
  if ("choice" in resolution) {
    return { approved: false, reason: "denied" };
  }
  return resolution.approved
    ? { approved: true }
    : { approved: false, reason: resolution.reason };
}

interface TrackedBrowserApproval {
  requestId: string;
  window: BrowserWindow;
  kind: "origin" | "component-action";
  origin: string;
  ownerId: string;
  ownerKind: "project" | "pack";
  ownerLabel: string;
  routeKey: string;
  isPackScoped: boolean;
  packScopeKey?: string;
  requestOwnerKind?: "pack" | "resource" | "reference";
  embeddingOrigin?: string;
  frameOrigins?: string[];
  componentAction?: BrowserComponentActionApprovalPayload;
  state: DirectorDecisionState;
  revision: number;
  createdAt: string;
  updatedAt: string;
  redactedOutcome?: string;
  selectedActionId?: string;
}

function sanitizeBrowserOrigin(origin: string): string {
  try {
    return new URL(origin).origin;
  } catch {
    return origin.split(/[?#]/u)[0] || origin;
  }
}

function browserApprovalActions(tracked: TrackedBrowserApproval): DirectorDecisionAction[] {
  if (tracked.state !== "pending") return [];
  if (tracked.kind === "component-action") {
    const canApproveInInbox = tracked.componentAction?.value === undefined;
    return [
      ...(canApproveInInbox
        ? [{ id: "approve-once", label: "Approve once", tone: "positive" as const, requiresConfirmation: true }]
        : []),
      { id: "open-myself", label: "Open it myself", tone: "neutral" },
      { id: "skip", label: "Skip", tone: "negative" },
    ];
  }
  return [
    {
      id: tracked.isPackScoped ? "allow-pack" : "allow-once",
      label: tracked.isPackScoped ? "Allow for this Pack" : "Allow once for this session",
      tone: "positive",
    },
    {
      id: "deny",
      label: tracked.isPackScoped ? "Do not allow" : "Deny",
      tone: "negative",
    },
  ];
}

function toBrowserDecisionRecord(tracked: TrackedBrowserApproval): DirectorDecisionRecord {
  const originHost = (() => {
    try {
      return new URL(tracked.origin).host;
    } catch {
      return tracked.origin;
    }
  })();
  const question = tracked.kind === "component-action" && tracked.componentAction
    ? `Allow ${tracked.componentAction.inputKind} on ${tracked.componentAction.controlLabel}?`
    : tracked.embeddingOrigin && tracked.frameOrigins?.length
      ? "Allow the Pack agent to read and click inside embedded frames?"
      : `Allow access to ${originHost}?`;
  const reason = tracked.kind === "component-action" && tracked.componentAction
    ? `Site: ${tracked.componentAction.site} · Control: ${tracked.componentAction.controlLabel} · Action: ${
        tracked.componentAction.inputKind === tracked.componentAction.action
          ? tracked.componentAction.inputKind
          : `${tracked.componentAction.inputKind} (${tracked.componentAction.action})`
      }. ${tracked.componentAction.reason}`
    : tracked.embeddingOrigin && tracked.frameOrigins?.length
      ? `${tracked.embeddingOrigin} embeds content from ${tracked.frameOrigins.join(", ")}. ` +
        "Allow the Pack agent to read and click inside these frames?"
      : tracked.isPackScoped
        ? `Allow Demo Creator to open ${tracked.origin}, load its assets, and download files for this Pack.`
        : `The agent wants to open ${tracked.origin} in the browser for this session.`;
  return {
    id: `browser-approval:${tracked.requestId}`,
    sourceKind: "browser-approval",
    sourceId: tracked.requestId,
    owner: {
      id: tracked.ownerId,
      kind: tracked.ownerKind,
      label: tracked.ownerLabel,
      routeKey: tracked.routeKey,
    },
    question,
    reason,
    actions: browserApprovalActions(tracked),
    state: tracked.state,
    revision: tracked.revision,
    createdAt: tracked.createdAt,
    updatedAt: tracked.updatedAt,
    actionable: tracked.state === "pending",
    originScopeKey: tracked.origin,
    ...(tracked.redactedOutcome ? { redactedOutcome: tracked.redactedOutcome } : {}),
    ...(tracked.selectedActionId ? { selectedActionId: tracked.selectedActionId } : {}),
  };
}

export class BrowserOriginApprovalManager {
  private readonly pending = new Map<string, {
    window: BrowserWindow;
    kind: "origin" | "component-action";
    resolveRaw: (resolution: BrowserOriginApprovalResolution) => void;
    cancel: (reason: "ui-unavailable" | "request-ended" | "timeout") => void;
  }>();
  private readonly records = new Map<string, TrackedBrowserApproval>();
  private onChangedListener: ((record?: DirectorDecisionRecord) => void) | undefined;

  setOnChanged(listener: (record?: DirectorDecisionRecord) => void): void {
    this.onChangedListener = listener;
  }

  private trackRequest(
    requestId: string,
    window: BrowserWindow,
    kind: "origin" | "component-action",
    origin: string,
    ownerKind?: "pack" | "resource" | "reference",
    packScopeKey?: string,
    owner?: BrowserOwnerToken,
    componentAction?: BrowserComponentActionApprovalPayload,
    frameApproval?: { embeddingOrigin: string; frameOrigins: string[] },
  ): TrackedBrowserApproval {
    const isPackScoped = ownerKind === "pack" && Boolean(packScopeKey);
    const normalizedPackOwner = packScopeKey
      ? packScopeKey.replace(/^(pack|intake):/u, "")
      : "";
    const timestamp = new Date().toISOString();
    const tracked: TrackedBrowserApproval = {
      requestId,
      window,
      kind,
      origin: sanitizeBrowserOrigin(origin),
      ownerId: isPackScoped && packScopeKey
        ? packScopeKey
        : owner?.kind === "project" ? owner.id : "browser:session",
      ownerKind: isPackScoped ? "pack" : "project",
      ownerLabel: isPackScoped && normalizedPackOwner
        ? `Pack ${normalizedPackOwner}`
        : owner?.kind === "project" ? `Project ${owner.id}` : "Browser session",
      routeKey: isPackScoped && normalizedPackOwner
        ? `pack:${normalizedPackOwner}`
        : owner?.kind === "project" ? `project:${owner.id}` : "project:current",
      isPackScoped,
      ...(ownerKind ? { requestOwnerKind: ownerKind } : {}),
      ...(packScopeKey ? { packScopeKey } : {}),
      ...(componentAction ? { componentAction: { ...componentAction } } : {}),
      ...(frameApproval ? {
        embeddingOrigin: sanitizeBrowserOrigin(frameApproval.embeddingOrigin),
        frameOrigins: frameApproval.frameOrigins.map(sanitizeBrowserOrigin),
      } : {}),
      state: "pending",
      revision: 1,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    this.records.set(requestId, tracked);
    if (this.records.size > 100) {
      for (const [key, item] of this.records) {
        if (item.state !== "pending") {
          this.records.delete(key);
          if (this.records.size <= 100) break;
        }
      }
    }
    this.onChangedListener?.(toBrowserDecisionRecord(tracked));
    return tracked;
  }

  private settleTracked(
    requestId: string,
    state: DirectorDecisionState,
    redactedOutcome: string,
    selectedActionId?: string,
  ): DirectorDecisionRecord | null {
    const tracked = this.records.get(requestId);
    if (!tracked || tracked.state !== "pending") return null;
    tracked.state = state;
    tracked.revision += 1;
    tracked.updatedAt = new Date().toISOString();
    tracked.redactedOutcome = redactedOutcome;
    if (selectedActionId) tracked.selectedActionId = selectedActionId;
    if (tracked.componentAction) delete tracked.componentAction.value;
    const record = toBrowserDecisionRecord(tracked);
    this.onChangedListener?.(record);
    return record;
  }

  listDecisions(window?: BrowserWindow): DirectorDecisionRecord[] {
    const out: DirectorDecisionRecord[] = [];
    for (const tracked of this.records.values()) {
      if (window && tracked.window !== window) continue;
      out.push(toBrowserDecisionRecord(tracked));
    }
    return out;
  }

  listPendingRequests(
    window: BrowserWindow,
    packScopeKey?: string,
  ): BrowserOriginApprovalRequest[] {
    const out: BrowserOriginApprovalRequest[] = [];
    for (const [requestId, entry] of this.pending.entries()) {
      if (entry.window !== window) continue;
      const tracked = this.records.get(requestId);
      if (!tracked || tracked.state !== "pending") continue;
      if (packScopeKey !== undefined && tracked.packScopeKey !== packScopeKey) continue;
      out.push({
        requestId: tracked.requestId,
        origin: tracked.origin,
        ...(tracked.requestOwnerKind ? { ownerKind: tracked.requestOwnerKind } : {}),
        ...(tracked.packScopeKey ? { packScopeKey: tracked.packScopeKey } : {}),
        ...(tracked.kind === "component-action" && tracked.componentAction
          ? { kind: "component-action", componentAction: tracked.componentAction }
          : {}),
        ...(tracked.embeddingOrigin ? { embeddingOrigin: tracked.embeddingOrigin } : {}),
        ...(tracked.frameOrigins ? { frameOrigins: [...tracked.frameOrigins] } : {}),
      });
    }
    return out;
  }

  cancelPendingForWindow(
    window: BrowserWindow,
    packScopeKey?: string,
  ): number {
    let cancelled = 0;
    for (const [requestId, entry] of [...this.pending.entries()]) {
      if (entry.window !== window) continue;
      const tracked = this.records.get(requestId);
      if (!tracked || tracked.state !== "pending") continue;
      if (packScopeKey !== undefined && tracked.packScopeKey !== packScopeKey) continue;
      entry.cancel("request-ended");
      cancelled += 1;
    }
    return cancelled;
  }

  resolveFromDecision(
    window: BrowserWindow,
    requestId: string,
    expectedOwnerId: string,
    expectedRevision: number,
    actionId: string,
  ): DirectorDecisionRecord {
    const tracked = this.records.get(requestId);
    if (!tracked) {
      throw new Error("The browser approval request was not found.");
    }
    if (tracked.ownerId !== expectedOwnerId) {
      throw new Error("The browser approval belongs to another workspace.");
    }
    if (tracked.revision !== expectedRevision) {
      throw new Error("The browser approval changed. Refresh and try again.");
    }
    const entry = this.pending.get(requestId);
    if (!entry || tracked.state !== "pending") {
      throw new Error(`The browser approval is already ${tracked.state}.`);
    }
    if (entry.window !== window || window.isDestroyed() || window.webContents.isDestroyed()) {
      throw new Error("The browser approval window is no longer available.");
    }

    let resolution: BrowserOriginApprovalResolution;
    if (tracked.kind === "component-action") {
      if (actionId === "approve-once" && tracked.componentAction?.value !== undefined) {
        throw new Error("This browser input must be approved from the browser prompt where its value is shown.");
      }
      if (actionId !== "approve-once" && actionId !== "open-myself" && actionId !== "skip") {
        throw new Error("The selected action is not valid for this browser approval.");
      }
      resolution = { choice: actionId };
    } else {
      const allowId = tracked.isPackScoped ? "allow-pack" : "allow-once";
      if (actionId === allowId) {
        resolution = true;
      } else if (actionId === "deny") {
        resolution = { approved: false, reason: "denied" };
      } else {
        throw new Error("The selected action is not valid for this browser approval.");
      }
    }

    this.resolve(window, requestId, resolution);
    if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
      window.webContents.send(browserAgentChannels.originApprovalCancelled, requestId);
    }
    return toBrowserDecisionRecord(tracked);
  }

  requestApproval(
    window: BrowserWindow,
    origin: string,
    signal?: AbortSignal,
    ownerKind?: "pack" | "resource" | "reference",
    packScopeKey?: string,
    owner?: BrowserOwnerToken,
    frameApproval?: { embeddingOrigin: string; frameOrigins: string[] },
  ): Promise<BrowserOriginApprovalResult> {
    if (signal?.aborted) {
      return Promise.resolve({ approved: false, reason: "request-ended" });
    }
    if (window.isDestroyed() || window.webContents.isDestroyed()) {
      return Promise.resolve({ approved: false, reason: "ui-unavailable" });
    }
    const requestId = randomUUID();
    this.trackRequest(
      requestId, window, "origin", origin, ownerKind, packScopeKey, owner, undefined, frameApproval,
    );
    return new Promise<BrowserOriginApprovalResult>((resolve) => {
      let settled = false;
      const finish = (result: BrowserOriginApprovalResult, notifyRenderer = true) => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener("abort", onAbort);
        window.removeListener("closed", onClosed);
        this.pending.delete(requestId);
        if (!result.approved) {
          if (result.reason === "request-ended" || result.reason === "ui-unavailable") {
            this.settleTracked(requestId, "cancelled", "Cancelled");
          } else {
            this.settleTracked(requestId, "answered", "Denied", "deny");
          }
        }
        if (notifyRenderer && !result.approved && !window.isDestroyed() &&
            !window.webContents.isDestroyed()) {
          window.webContents.send(browserAgentChannels.originApprovalCancelled, requestId);
        }
        resolve(result);
      };
      const onAbort = () => finish({ approved: false, reason: "request-ended" });
      const onClosed = () => finish({ approved: false, reason: "ui-unavailable" });
      this.pending.set(requestId, {
        window,
        kind: "origin",
        resolveRaw: (resolution) => {
          if ("choice" in (typeof resolution === "object" && resolution ? resolution : {})) {
            finish({ approved: false, reason: "denied" }, false);
            return;
          }
          finish(normalizeResolution(resolution), false);
        },
        cancel: (reason) => finish({ approved: false, reason: reason === "timeout" ? "ui-unavailable" : reason }),
      });
      signal?.addEventListener("abort", onAbort, { once: true });
      window.once("closed", onClosed);
      try {
        window.webContents.send(browserAgentChannels.originApprovalRequested, {
          requestId,
          origin,
          ...(ownerKind ? { ownerKind } : {}),
          ...(packScopeKey ? { packScopeKey } : {}),
        });
      } catch {
        finish({ approved: false, reason: "ui-unavailable" });
      }
    });
  }

  requestComponentActionApproval(
    window: BrowserWindow,
    origin: string,
    componentAction: BrowserComponentActionApprovalPayload,
    signal?: AbortSignal,
    ownerKind?: "pack" | "resource" | "reference",
    packScopeKey?: string,
    timeoutMs = 0,
    owner?: BrowserOwnerToken,
  ): Promise<BrowserComponentActionApprovalResult> {
    if (signal?.aborted) {
      return Promise.resolve({ decision: "cancelled", reason: "request-ended" });
    }
    if (window.isDestroyed() || window.webContents.isDestroyed()) {
      return Promise.resolve({ decision: "cancelled", reason: "ui-unavailable" });
    }
    const requestId = randomUUID();
    this.trackRequest(
      requestId,
      window,
      "component-action",
      origin,
      ownerKind,
      packScopeKey,
      owner,
      componentAction,
    );
    return new Promise<BrowserComponentActionApprovalResult>((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (result: BrowserComponentActionApprovalResult, notifyRenderer = true) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        window.removeListener("closed", onClosed);
        this.pending.delete(requestId);
        if (result.decision === "cancelled") {
          this.settleTracked(
            requestId,
            result.reason === "timeout" ? "timed-out" : "cancelled",
            result.reason === "timeout" ? "Timed out" : "Cancelled",
          );
        }
        if (notifyRenderer && result.decision === "cancelled" && !window.isDestroyed() &&
            !window.webContents.isDestroyed()) {
          window.webContents.send(browserAgentChannels.originApprovalCancelled, requestId);
        }
        resolve(result);
      };
      const onAbort = () => finish({ decision: "cancelled", reason: "request-ended" });
      const onClosed = () => finish({ decision: "cancelled", reason: "ui-unavailable" });
      if (timeoutMs > 0 && Number.isFinite(timeoutMs)) {
        timer = setTimeout(() => finish({ decision: "cancelled", reason: "timeout" }), timeoutMs);
      }
      this.pending.set(requestId, {
        window,
        kind: "component-action",
        resolveRaw: (resolution) => {
          if (typeof resolution === "object" && resolution !== null && "choice" in resolution) {
            finish({ decision: resolution.choice }, false);
            return;
          }
          const normalized = normalizeResolution(resolution);
          if (normalized.approved) {
            finish({ decision: "cancelled", reason: "ui-unavailable" }, false);
            return;
          }
          finish(
            normalized.reason === "ui-unavailable"
              ? { decision: "cancelled", reason: "ui-unavailable" }
              : { decision: "skip" },
            false,
          );
        },
        cancel: (reason) => finish({ decision: "cancelled", reason }),
      });
      signal?.addEventListener("abort", onAbort, { once: true });
      window.once("closed", onClosed);
      try {
        window.webContents.send(browserAgentChannels.originApprovalRequested, {
          requestId,
          origin,
          kind: "component-action",
          componentAction,
          ...(ownerKind ? { ownerKind } : {}),
          ...(packScopeKey ? { packScopeKey } : {}),
        });
      } catch {
        finish({ decision: "cancelled", reason: "ui-unavailable" });
      }
    });
  }

  resolve(
    window: BrowserWindow,
    requestId: string,
    resolution: BrowserOriginApprovalResolution,
  ): void {
    const entry = this.pending.get(requestId);
    if (!entry || entry.window !== window) return;
    const tracked = this.records.get(requestId);
    if (tracked && tracked.state === "pending") {
      if (typeof resolution === "object" && resolution !== null && "choice" in resolution) {
        const outcome = resolution.choice === "approve-once"
          ? "Approved once"
          : resolution.choice === "open-myself"
            ? "Opening manually"
            : "Skipped";
        this.settleTracked(requestId, "answered", outcome, resolution.choice);
      } else {
        const normalized = normalizeResolution(resolution);
        if (normalized.approved) {
          this.settleTracked(
            requestId,
            "answered",
            tracked.isPackScoped ? "Approved for this Pack" : "Approved for this session",
            tracked.isPackScoped ? "allow-pack" : "allow-once",
          );
        } else if (normalized.reason === "ui-unavailable") {
          this.settleTracked(requestId, "cancelled", "Cancelled");
        } else {
          this.settleTracked(requestId, "answered", "Denied", "deny");
        }
      }
    }
    entry.resolveRaw(resolution);
  }
}

const browserIdSchema = z.string().uuid();
const browserOriginApprovalResolutionSchema = z.union([
  z.boolean(),
  z.discriminatedUnion("approved", [
    z.object({ approved: z.literal(true) }).strict(),
    z.object({
      approved: z.literal(false),
      reason: z.enum(["denied", "ui-unavailable"]),
    }).strict(),
  ]),
  z.object({
    choice: z.enum(["approve-once", "open-myself", "skip"]),
  }).strict(),
]);

export function registerBrowserAgentIpc(options: BrowserAgentIpcOptions): () => void {
  const handle = (channel: string, count: number, operation: (window: BrowserWindow, args: unknown[]) => unknown) => {
    const handler: Handler = async (event, ...args) => {
      const window = options.requireTrustedWindow(event);
      if (args.length !== count) throw new Error("The browser agent request has invalid arguments.");
      return operation(window, args);
    };
    options.ipcMain.handle(channel, handler);
  };

  handle(browserAgentChannels.share, 2, async (window, args) => {
    const browserId = browserIdSchema.parse(args[0]);
    const enabled = z.boolean().parse(args[1]);
    const control = options.getControl(window);
    const current = control.state();
    if (!enabled) {
      control.assertShareStopCurrent(browserId);
      if (current.sharing && current.browserId === browserId) {
        const [result] = await Promise.all([
          control.share(browserId, false),
          options.cancelChatWork(window),
        ]);
        return result;
      }
      return control.share(browserId, false);
    }
    if (current.sharing && current.browserId !== browserId) {
      await Promise.all([
        control.stop("The author shared another browser page."),
        options.cancelChatWork(window)
      ]);
    }
    if (!(current.sharing && current.browserId === browserId)) {
      await options.prepareShare?.(window, browserId);
    }
    return control.share(browserId, true);
  });
  handle(browserAgentChannels.state, 0, (window) => options.getControl(window).state());
  handle(browserAgentChannels.selectTab, 1, async (window, args) => {
    const tabId = z.string().min(1).max(128).parse(args[0]);
    return options.getControl(window).selectTab(tabId);
  });
  handle(browserAgentChannels.selectViewport, 1, async (window, args) => {
    const presetId = z.string().min(1).max(64).parse(args[0]);
    return options.getControl(window).selectViewport(presetId);
  });
  handle(browserAgentChannels.pendingOriginApprovals, 1, (window, args) => {
    const packScopeKey = z.string().min(1).max(160).optional().parse(args[0]);
    return options.pendingOriginApprovals?.(window, packScopeKey) ?? [];
  });
  handle(browserAgentChannels.resolveOriginApproval, 2, (window, args) => {
    const requestId = browserIdSchema.parse(args[0]);
    const resolution = browserOriginApprovalResolutionSchema.parse(args[1]);
    options.resolveOriginApproval?.(window, requestId, resolution);
  });
  handle(browserAgentChannels.allowPackSite, 2, async (window, args) => {
    const origin = z.string().min(1).max(2048).parse(args[0]);
    const packScopeKey = normalizePackScopeKey(z.string().min(1).max(160).parse(args[1]));
    const control = options.getControl(window);
    const currentScopeKey = control.currentPackScopeKey();
    if (!currentScopeKey || currentScopeKey !== packScopeKey) {
      throw new Error("The Pack browser owner changed or does not match this site approval.");
    }
    await control.approvePackOrigin(origin, currentScopeKey);
  });

  return () => {
    for (const channel of Object.values(browserAgentChannels)) {
      if (channel !== browserAgentChannels.stateChanged &&
          channel !== browserAgentChannels.originApprovalRequested) {
        options.ipcMain.removeHandler(channel);
      }
    }
  };
}
