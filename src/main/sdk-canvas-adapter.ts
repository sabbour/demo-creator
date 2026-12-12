import { CanvasError, createCanvas } from "@microsoft/copilot-sdk";
import type {
  Canvas,
  CanvasJsonSchema,
  CanvasOptions,
  CanvasProviderIdentity,
  CopilotSession,
  SessionEvent
} from "@microsoft/copilot-sdk";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { Story } from "../shared/model.js";
import type {
  SdkCanvasNavigation,
  SdkCanvasStatus,
  SdkSessionEventFact
} from "../shared/sdk-canvas.js";

export const editionEditorCanvasId = "edition-editor";
export const sdkCanvasProvider: CanvasProviderIdentity = {
  id: "app:builtin:demo-creator",
  name: "Demo Creator"
};

const editorInputSchema: CanvasJsonSchema = {
  type: "object",
  properties: {
    projectId: { type: "string" },
    projectVersion: { type: "string" },
    editionId: { type: "string" },
    storyRevision: { type: "string" }
  },
  required: ["projectId", "projectVersion", "editionId", "storyRevision"],
  additionalProperties: false
};

const selectionInputSchema: CanvasJsonSchema = {
  type: "object",
  properties: {
    projectId: { type: "string" },
    projectVersion: { type: "string" },
    editionId: { type: "string" },
    storyRevision: { type: "string" },
    selectedCueId: { type: "string" },
    selectedActionId: { type: "string" }
  },
  required: ["projectId", "projectVersion", "editionId", "storyRevision", "selectedCueId"],
  additionalProperties: false
};

const editorInput = z.object({
  projectId: z.string().min(1),
  projectVersion: z.string().regex(/^[a-f0-9]{64}$/),
  editionId: z.string().min(1),
  storyRevision: z.string().regex(/^[a-f0-9]{64}$/)
}).strict();

const selectionInput = editorInput.extend({
  selectedCueId: z.string().min(1),
  selectedActionId: z.string().min(1).optional()
}).strict();

const selectResult = z.object({ status: z.literal("selected") }).strict();

export type CanvasSessionTransport = Pick<CopilotSession, "sessionId"> & {
  rpc: Pick<CopilotSession["rpc"], "canvas">;
};

export interface EditionCanvasOwnerContext {
  requestId: string;
  projectId: string;
  projectVersion: string;
  editionId: string;
  sourceStory: Story;
  isCurrent(): boolean;
}

interface CanvasInstanceBinding {
  editorInstanceId: string;
  projectId: string;
  projectVersion: string;
  editionId: string;
  storyRevision: string;
  state: "opening" | "open" | "closing";
}

interface CanvasOwner {
  context: EditionCanvasOwnerContext;
  epoch: number;
  storyRevision: string;
  session?: CanvasSessionTransport;
  active: boolean;
  instances: Map<string, CanvasInstanceBinding>;
  pendingNavigations: Set<AbortController>;
  pendingEvents: SdkSessionEventFact[];
}

export interface EditionCanvasRegistration {
  canvas: Canvas;
  providerHandlers: {
    open(request: Parameters<CanvasOptions["open"]>[0]): Promise<Awaited<ReturnType<CanvasOptions["open"]>>>;
    select(request: Parameters<NonNullable<CanvasOptions["actions"]>[number]["handler"]>[0]): Promise<unknown>;
    close(request: Parameters<NonNullable<CanvasOptions["onClose"]>>[0]): ReturnType<NonNullable<CanvasOptions["onClose"]>>;
  };
  onEvent(event: SessionEvent): void;
  attach(session: CanvasSessionTransport): void;
  invalidate(): void;
}

export interface SdkCanvasAdapterCallbacks {
  navigate(navigation: SdkCanvasNavigation, signal: AbortSignal): Promise<void>;
  status(status: SdkCanvasStatus): void;
  event(fact: SdkSessionEventFact): void;
}

export class SdkCanvasAdapter {
  private owner: CanvasOwner | undefined;
  private epoch = 0;

  constructor(private readonly callbacks: SdkCanvasAdapterCallbacks) {}

  prepare(
    context: EditionCanvasOwnerContext,
    restored?: {
      openCanvases: Awaited<ReturnType<CanvasSessionTransport["rpc"]["canvas"]["listOpen"]>>["openCanvases"];
      canvasBindings?: Record<string, string>;
    },
  ): EditionCanvasRegistration {
    this.invalidateCurrent();
    const owner: CanvasOwner = {
      context,
      epoch: ++this.epoch,
      storyRevision: digest(context.sourceStory),
      active: true,
      instances: new Map(),
      pendingNavigations: new Set(),
      pendingEvents: []
    };
    this.owner = owner;
    for (const snapshot of restored?.openCanvases ?? []) {
      if (snapshot.extensionId !== sdkCanvasProvider.id || snapshot.canvasId !== editionEditorCanvasId) {
        throw new Error("The saved Canvas does not match the Project editor.");
      }
      this.assertBinding(owner, editorInput.parse(snapshot.input));
      const editorId = restored?.canvasBindings?.[snapshot.instanceId];
      if (!editorId) throw new Error("The saved Canvas has no editor panel binding.");
      this.bindInstance(owner, snapshot.instanceId, editorId).state = "open";
    }
    const open = async (request: Parameters<CanvasOptions["open"]>[0]) => this.handleOpen(owner, request);
    const select = (request: Parameters<NonNullable<CanvasOptions["actions"]>[number]["handler"]>[0]) =>
      this.handleSelect(owner, request);
    const close = (request: Parameters<NonNullable<CanvasOptions["onClose"]>>[0]) =>
      this.handleClose(owner, request);

    const canvas = createCanvas({
      id: editionEditorCanvasId,
      displayName: "Edition editor",
      description: "Open and select items in the current edition editor.",
      inputSchema: editorInputSchema,
      actions: [{
        name: "select",
        description: "Select a cue or action in the current edition editor.",
        inputSchema: selectionInputSchema,
        handler: select
      }],
      open,
      onClose: close
    });

    return {
      canvas,
      providerHandlers: { open, select, close },
      onEvent: (event) => this.handleEvent(owner, event),
      attach: (session) => {
        if (!this.isCurrent(owner)) {
          throw new CanvasError("canvas_stale_owner", "This SDK canvas owner is no longer active.");
        }
        this.assertBindingCurrent(owner);
        owner.session = session;
        for (const fact of owner.pendingEvents.splice(0)) {
          this.emitEvent(owner, session.sessionId, fact.event);
        }
      },
      invalidate: () => this.invalidateOwner(owner)
    };
  }

  async list() {
    const owner = this.requireReadyOwner();
    try {
      const result = await owner.session!.rpc.canvas.list();
      this.requireCurrent(owner);
      const declarations = result.canvases.filter((canvas) =>
        canvas.extensionId === sdkCanvasProvider.id && canvas.canvasId === editionEditorCanvasId
      );
      if (declarations.length !== 1) {
        throw new Error("The SDK did not return the registered edition editor canvas.");
      }
      return result;
    } catch (error) {
      this.reportUnavailable(owner);
      throw error;
    }
  }

  async listOpen() {
    const owner = this.requireReadyOwner();
    try {
      const result = await owner.session!.rpc.canvas.listOpen();
      this.requireCurrent(owner);
      for (const canvas of result.openCanvases) {
        if (canvas.extensionId !== sdkCanvasProvider.id || canvas.canvasId !== editionEditorCanvasId) {
          continue;
        }
        if (!owner.instances.has(canvas.instanceId)) {
          throw new Error("The SDK reported an edition editor instance that Demo Creator did not bind.");
        }
      }
      return result;
    } catch (error) {
      this.reportUnavailable(owner);
      throw error;
    }
  }

  instanceBindings(): Record<string, string> {
    const owner = this.requireReadyOwner();
    return Object.fromEntries([...owner.instances].map(([id, binding]) => [id, binding.editorInstanceId]));
  }

  async open(requestId: string, projectVersion: string, editorInstanceId: string) {
    const owner = this.requireReadyOwner();
    this.assertRequest(owner, requestId, projectVersion);
    const localInstanceId = z.string().min(1).max(128).parse(editorInstanceId);
    const existing = this.sdkInstanceId(owner, localInstanceId);
    const sdkInstanceId = existing ?? randomUUID();
    const wasBound = existing !== undefined;
    const binding = this.bindInstance(owner, sdkInstanceId, localInstanceId);
    try {
      const result = await owner.session!.rpc.canvas.open({
        extensionId: sdkCanvasProvider.id,
        canvasId: editionEditorCanvasId,
        instanceId: sdkInstanceId,
        input: this.openInput(owner)
      });
      this.requireCurrent(owner);
      if (owner.instances.get(sdkInstanceId) !== binding) {
        throw new CanvasError("canvas_stale_instance", "This editor panel closed before the SDK canvas opened.");
      }
      this.assertSdkIdentity(result, sdkInstanceId);
      if (binding.state === "closing") {
        await owner.session!.rpc.canvas.close({ instanceId: sdkInstanceId });
        this.requireCurrent(owner);
        this.removeInstance(owner, sdkInstanceId);
        throw new CanvasError("canvas_open_cancelled", "This editor panel closed before the SDK canvas opened.");
      }
      binding.state = "open";
      this.emitStatus(owner, localInstanceId, "available");
      return result;
    } catch (error) {
      if (owner.instances.get(sdkInstanceId) === binding) {
        if (!wasBound) owner.instances.delete(sdkInstanceId);
        else if (binding.state === "closing") binding.state = "open";
      }
      this.reportUnavailable(owner);
      throw error;
    }
  }

  async close(editorInstanceId: string): Promise<void> {
    const owner = this.requireReadyOwner();
    const sdkInstanceId = this.requireEditorInstance(owner, editorInstanceId);
    const binding = owner.instances.get(sdkInstanceId)!;
    if (binding.state === "opening") {
      binding.state = "closing";
      return;
    }
    if (binding.state === "closing") return;
    try {
      const open = await this.listOpen();
      const matching = open.openCanvases.filter((canvas) =>
        canvas.instanceId === sdkInstanceId &&
        canvas.extensionId === sdkCanvasProvider.id &&
        canvas.canvasId === editionEditorCanvasId
      );
      if (matching.length === 0) {
        this.removeInstance(owner, sdkInstanceId);
        return;
      }
      if (matching.length !== 1) {
        throw new Error("The SDK returned duplicate edition editor instances.");
      }
      binding.state = "closing";
      await owner.session!.rpc.canvas.close({ instanceId: sdkInstanceId });
      this.requireCurrent(owner);
      this.removeInstance(owner, sdkInstanceId);
    } catch (error) {
      if (owner.instances.get(sdkInstanceId) === binding) binding.state = "open";
      this.reportUnavailable(owner);
      throw error;
    }
  }

  async select(
    editorInstanceId: string,
    projectVersion: string,
    editionId: string,
    selectedCueId: string,
    selectedActionId?: string
  ): Promise<unknown> {
    const owner = this.requireReadyOwner();
    const sdkInstanceId = this.requireEditorInstance(owner, editorInstanceId);
    const binding = owner.instances.get(sdkInstanceId)!;
    if (binding.state !== "open") {
      throw new CanvasError("canvas_instance_unavailable", "This editor panel is not ready for SDK actions.");
    }

    this.assertBinding(owner, {
      projectId: owner.context.projectId,
      projectVersion,
      editionId,
      storyRevision: owner.storyRevision
    });
    const input = selectionInput.parse({
      ...this.openInput(owner),
      selectedCueId,
      ...(selectedActionId ? { selectedActionId } : {})
    });
    this.assertSelection(owner, input.selectedCueId, input.selectedActionId);
    try {
      const open = await this.listOpen();
      if (!open.openCanvases.some((canvas) =>
        canvas.instanceId === sdkInstanceId &&
        canvas.extensionId === sdkCanvasProvider.id &&
        canvas.canvasId === editionEditorCanvasId
      )) {
        throw new Error("The bound edition editor is not open in the SDK.");
      }
      const result = await owner.session!.rpc.canvas.action.invoke({
        instanceId: sdkInstanceId,
        actionName: "select",
        input: {
          projectId: input.projectId,
          projectVersion: input.projectVersion,
          editionId: input.editionId,
          storyRevision: input.storyRevision,
          selectedCueId: input.selectedCueId,
          ...(input.selectedActionId ? { selectedActionId: input.selectedActionId } : {})
        }
      });
      this.requireCurrent(owner);
      if (owner.instances.get(sdkInstanceId) !== binding || binding.state !== "open") {
        throw new CanvasError("canvas_stale_instance", "This editor panel changed before the SDK action completed.");
      }
      return selectResult.parse(result);
    } catch (error) {
      this.reportUnavailable(owner);
      throw error;
    }
  }

  async agentState(): Promise<{
    canvasType: "edition-editor";
    revision: string;
    state: unknown;
  }> {
    const owner = this.requireReadyOwner();
    const open = await this.listOpen();
    return {
      canvasType: "edition-editor",
      revision: owner.storyRevision,
      state: {
        projectId: owner.context.projectId,
        projectVersion: owner.context.projectVersion,
        editionId: owner.context.editionId,
        story: owner.context.sourceStory,
        openInstances: open.openCanvases.filter((canvas) =>
          canvas.extensionId === sdkCanvasProvider.id &&
          canvas.canvasId === editionEditorCanvasId,
        ).map((canvas) => canvas.instanceId),
      },
    };
  }

  invalidate(): void {
    this.invalidateCurrent();
  }

  private async handleOpen(
    owner: CanvasOwner,
    request: Parameters<CanvasOptions["open"]>[0]
  ) {
    this.requireCallback(owner, request);
    const binding = this.requireInstance(owner, request.instanceId);
    const input = request.input === undefined
      ? this.openInput(owner)
      : editorInput.parse(request.input);
    this.assertBinding(owner, input);
    await this.navigate(owner, {
      type: "open",
      ...this.navigationBinding(owner, binding.editorInstanceId)
    });
    return { title: "Edition editor" };
  }

  private async handleSelect(
    owner: CanvasOwner,
    request: Parameters<NonNullable<CanvasOptions["actions"]>[number]["handler"]>[0]
  ): Promise<unknown> {
    this.requireCallback(owner, request);
    if (request.actionName !== "select") {
      throw new CanvasError("canvas_action_mismatch", "The SDK action does not match the registered selection action.");
    }
    const binding = this.requireInstance(owner, request.instanceId);
    if (binding.state !== "open") {
      throw new CanvasError("canvas_instance_unavailable", "This editor panel is not ready for SDK actions.");
    }
    const input = selectionInput.parse(request.input);
    this.assertBinding(owner, input);
    this.assertSelection(owner, input.selectedCueId, input.selectedActionId);
    await this.navigate(owner, {
      type: "open",
      ...this.navigationBinding(owner, binding.editorInstanceId),
      selectedCueId: input.selectedCueId,
      ...(input.selectedActionId ? { selectedActionId: input.selectedActionId } : {})
    });
    return { status: "selected" };
  }

  private async handleClose(
    owner: CanvasOwner,
    request: Parameters<NonNullable<CanvasOptions["onClose"]>>[0]
  ): Promise<void> {
    this.requireCallback(owner, request);
    this.requireInstance(owner, request.instanceId);
    this.removeInstance(owner, request.instanceId);
  }

  private handleEvent(owner: CanvasOwner, event: SessionEvent): void {
    if (!this.isCurrent(owner)) return;
    if (event.type === "session.canvas.opened" &&
        this.isOwnCanvasEvent(owner, event.data.extensionId, event.data.canvasId)) {
      this.emitStatusForSdkInstance(owner, event.data.instanceId, "available");
    } else if (event.type === "session.canvas.unavailable" &&
        this.isOwnCanvasEvent(owner, event.data.extensionId, event.data.canvasId)) {
      this.emitStatusForSdkInstance(owner, event.data.instanceId, "unavailable");
    } else if ((event.type === "session.canvas.closed" || event.type === "session.canvas.removed") &&
        this.isOwnCanvasEvent(owner, event.data.extensionId, event.data.canvasId)) {
      this.removeInstance(owner, event.data.instanceId);
    }
    if (owner.session) {
      this.emitEvent(owner, owner.session.sessionId, eventFact(event));
    } else {
      owner.pendingEvents.push({ requestId: owner.context.requestId, sessionId: "", ownerEpoch: owner.epoch,
        event: eventFact(event) });
      if (owner.pendingEvents.length > 128) owner.pendingEvents.shift();
    }
  }

  private emitEvent(owner: CanvasOwner, sessionId: string, event: SdkSessionEventFact["event"]): void {
    try {
      this.callbacks.event({
        requestId: owner.context.requestId,
        sessionId,
        ownerEpoch: owner.epoch,
        event: eventFact(event)
      });
    } catch (error) {
      console.error("SDK session event delivery failed:", { requestId: owner.context.requestId, error });
    }
  }

  private isOwnCanvasEvent(owner: CanvasOwner, extensionId: string, canvasId: string): boolean {
    return extensionId === sdkCanvasProvider.id && canvasId === editionEditorCanvasId && this.isCurrent(owner);
  }

  private requireCallback(
    owner: CanvasOwner,
    request: {
      sessionId: string;
      extensionId: string;
      canvasId: string;
      instanceId: string;
    }
  ): CanvasSessionTransport {
    const session = this.requireCurrent(owner);
    if (
      request.sessionId !== session.sessionId ||
      request.extensionId !== sdkCanvasProvider.id ||
      request.canvasId !== editionEditorCanvasId
    ) {
      throw new CanvasError("canvas_identity_mismatch", "The SDK canvas identity does not match this owner.");
    }
    return session;
  }

  private requireReadyOwner(): CanvasOwner {
    const owner = this.owner;
    if (!owner || !owner.active || !owner.session) {
      throw new CanvasError("canvas_unavailable", "The SDK edition editor is not available.");
    }
    this.assertBindingCurrent(owner);
    return owner;
  }

  private requireCurrent(owner: CanvasOwner): CanvasSessionTransport {
    if (!this.isCurrent(owner) || !owner.session) {
      throw new CanvasError("canvas_stale_owner", "This SDK canvas owner is no longer active.");
    }
    this.assertBindingCurrent(owner);
    return owner.session;
  }

  private isCurrent(owner: CanvasOwner): boolean {
    return this.owner === owner && owner.active && this.epoch === owner.epoch;
  }

  private assertBindingCurrent(owner: CanvasOwner): void {
    let current = false;
    try {
      current = owner.context.isCurrent();
    } catch {
      current = false;
    }
    if (!current) {
      this.invalidateOwner(owner);
      throw new CanvasError("canvas_stale_binding", "The project or edition changed. Open the editor locally.");
    }
  }

  private assertRequest(owner: CanvasOwner, requestId: string, projectVersion: string): void {
    if (requestId !== owner.context.requestId || projectVersion !== owner.context.projectVersion) {
      throw new CanvasError("canvas_stale_request", "This SDK canvas request is no longer current.");
    }
  }

  private assertBinding(owner: CanvasOwner, input: z.infer<typeof editorInput>): void {
    if (
      input.projectId !== owner.context.projectId ||
      input.projectVersion !== owner.context.projectVersion ||
      input.editionId !== owner.context.editionId ||
      input.storyRevision !== owner.storyRevision
    ) {
      throw new CanvasError("canvas_scope_mismatch", "The SDK canvas input does not match this request.");
    }
    this.assertBindingCurrent(owner);
  }

  private openInput(owner: CanvasOwner) {
    return {
      projectId: owner.context.projectId,
      projectVersion: owner.context.projectVersion,
      editionId: owner.context.editionId,
      storyRevision: owner.storyRevision
    };
  }

  private navigationBinding(owner: CanvasOwner, editorInstanceId: string) {
    return {
      navigationId: randomUUID(),
      requestId: owner.context.requestId,
      projectId: owner.context.projectId,
      projectVersion: owner.context.projectVersion,
      editionId: owner.context.editionId,
      ownerEpoch: owner.epoch,
      instanceId: editorInstanceId
    };
  }

  private bindInstance(owner: CanvasOwner, sdkInstanceId: string, editorInstanceId: string): CanvasInstanceBinding {
    const sdkId = z.string().min(1).max(128).parse(sdkInstanceId);
    const editorId = z.string().min(1).max(128).parse(editorInstanceId);
    const existing = owner.instances.get(sdkId);
    if (existing) {
      if (existing.editorInstanceId !== editorId) {
        throw new CanvasError("canvas_instance_conflict", "This SDK canvas instance is bound to a different editor panel.");
      }
      if (existing.state === "closing") {
        throw new CanvasError("canvas_instance_conflict", "This SDK canvas instance is closing.");
      }
      this.assertBinding(owner, {
        projectId: existing.projectId,
        projectVersion: existing.projectVersion,
        editionId: existing.editionId,
        storyRevision: existing.storyRevision
      });
      return existing;
    }
    if ([...owner.instances.values()].some((item) => item.editionId === owner.context.editionId)) {
      throw new CanvasError("canvas_instance_conflict", "This edition already has a bound SDK canvas instance.");
    }
    if ([...owner.instances.values()].some((item) => item.editorInstanceId === editorId)) {
      throw new CanvasError("canvas_instance_conflict", "This editor panel already has a bound SDK canvas instance.");
    }
    const binding = { ...this.openInput(owner), editorInstanceId: editorId, state: "opening" as const };
    owner.instances.set(sdkId, binding);
    return binding;
  }

  private sdkInstanceId(owner: CanvasOwner, editorInstanceId: string): string | undefined {
    for (const [sdkInstanceId, binding] of owner.instances) {
      if (binding.editorInstanceId === editorInstanceId) return sdkInstanceId;
    }
    return undefined;
  }

  private requireEditorInstance(owner: CanvasOwner, editorInstanceId: string): string {
    const sdkInstanceId = this.sdkInstanceId(owner, editorInstanceId);
    if (!sdkInstanceId) {
      throw new CanvasError("canvas_unknown_instance", "This editor panel is not bound to the current SDK owner.");
    }
    this.requireInstance(owner, sdkInstanceId);
    return sdkInstanceId;
  }

  private requireInstance(owner: CanvasOwner, sdkInstanceId: string): CanvasInstanceBinding {
    const binding = owner.instances.get(sdkInstanceId);
    if (!binding) {
      throw new CanvasError("canvas_unknown_instance", "This SDK canvas instance is not bound to the current owner.");
    }
    this.assertBinding(owner, {
      projectId: binding.projectId,
      projectVersion: binding.projectVersion,
      editionId: binding.editionId,
      storyRevision: binding.storyRevision
    });
    return binding;
  }

  private assertSelection(owner: CanvasOwner, cueId: string, actionId?: string): void {
    const cue = owner.context.sourceStory.cues.find((item) => item.id === cueId);
    if (!cue || (actionId && !cue.actions.some((item) => item.id === actionId))) {
      throw new CanvasError("canvas_selection_stale", "The selected cue or action is no longer in this edition.");
    }
  }

  private assertSdkIdentity(
    result: Awaited<ReturnType<CanvasSessionTransport["rpc"]["canvas"]["open"]>>,
    instanceId: string
  ): void {
    if (
      result.extensionId !== sdkCanvasProvider.id ||
      result.canvasId !== editionEditorCanvasId ||
      result.instanceId !== instanceId
    ) {
      throw new CanvasError("canvas_identity_mismatch", "The SDK returned a different canvas identity.");
    }
  }

  private removeInstance(owner: CanvasOwner, sdkInstanceId: string): void {
    const binding = owner.instances.get(sdkInstanceId);
    if (!binding || !owner.instances.delete(sdkInstanceId)) return;
    this.emitStatus(owner, binding.editorInstanceId, "closed");
    void this.navigate(owner, {
      type: "close",
      ...this.navigationBinding(owner, binding.editorInstanceId)
    }).catch((error: unknown) =>
      console.error("SDK canvas close delivery failed:", { requestId: owner.context.requestId, error })
    );
  }

  private emitStatusForSdkInstance(
    owner: CanvasOwner,
    sdkInstanceId: string,
    status: SdkCanvasStatus["status"]
  ): void {
    const binding = owner.instances.get(sdkInstanceId);
    if (binding) this.emitStatus(owner, binding.editorInstanceId, status);
  }

  private emitStatus(owner: CanvasOwner, editorInstanceId: string, status: SdkCanvasStatus["status"]): void {
    if (!owner.session) return;
    try {
      this.callbacks.status({
        requestId: owner.context.requestId,
        sessionId: owner.session.sessionId,
        ownerEpoch: owner.epoch,
        extensionId: sdkCanvasProvider.id,
        canvasId: editionEditorCanvasId,
        instanceId: editorInstanceId,
        status
      });
    } catch (error) {
      console.error("SDK canvas status delivery failed:", { requestId: owner.context.requestId, error });
    }
  }

  private reportUnavailable(owner: CanvasOwner): void {
    for (const binding of owner.instances.values()) {
      this.emitStatus(owner, binding.editorInstanceId, "unavailable");
    }
  }

  private invalidateOwner(owner: CanvasOwner): void {
    if (!this.isCurrent(owner)) return;
    owner.active = false;
    this.owner = undefined;
    this.epoch += 1;
    for (const navigation of owner.pendingNavigations) navigation.abort();
    owner.pendingNavigations.clear();
    this.reportUnavailable(owner);
  }

  private async navigate(owner: CanvasOwner, navigation: SdkCanvasNavigation): Promise<void> {
    const controller = new AbortController();
    owner.pendingNavigations.add(controller);
    try {
      this.requireCurrent(owner);
      await this.callbacks.navigate(navigation, controller.signal);
      this.requireCurrent(owner);
    } finally {
      owner.pendingNavigations.delete(controller);
    }
  }

  private invalidateCurrent(): void {
    if (this.owner) this.invalidateOwner(this.owner);
  }
}

function digest(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function eventFact(event: SdkSessionEventFact["event"]): SdkSessionEventFact["event"] {
  return {
    id: event.id,
    type: event.type,
    timestamp: event.timestamp,
    parentId: event.parentId,
    ...(event.agentId ? { agentId: event.agentId } : {}),
    ...(event.ephemeral === undefined ? {} : { ephemeral: event.ephemeral })
  };
}
