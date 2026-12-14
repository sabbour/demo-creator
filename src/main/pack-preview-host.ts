import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import {
  packComponentSchemaV1,
  packBuildResultSchemaV1,
  packHashSchema,
  packIdSchema,
  packLimitsV1,
  packLimitsDependencyV1,
  packPathSchema,
  packRenderProfileSchemaV1,
  type PackComponentV1,
  type PackBuildResultV1,
  type PackJsonValue,
} from "../shared/packs.js";
import {
  packPreviewBindingSchemaV1,
  packSurfaceSnapshotSchemaV1,
  type PackPreviewBindingV1,
  type PackPreviewCommandV1,
  type PackPreviewEventV1,
  type PackSurfaceSnapshotV1,
} from "../shared/pack-runtime.js";
import {
  encodePackPreviewProcessFrame,
  PackPreviewProcessDecoderV1,
  packPreviewProcessLimitsV1,
  processCommandFrame,
  packPreviewConsumerExampleSchemaV1,
  type PackPreviewProcessFrameV1,
  type PackPreviewProcessLeaseV1,
} from "../shared/pack-preview-process.js";
import {
  packPreviewLayoutSchemaV1,
  type PackPreviewLayoutV1,
} from "../shared/pack-preview-layout.js";
import {
  MxcPackPreviewIsolation,
  PackPreviewIsolationUnavailableError,
  type PackPreviewIsolationPortV1,
} from "./mxc-pack-preview-isolation.js";
import { validatePackPreviewCommand, validatePackPreviewEvent } from "../shared/pack-validation.js";

export interface PackPreviewResourceV1 {
  path: string;
  mimeType: string;
  sha256: string;
  bytes: Uint8Array;
}

export interface PackPreviewAssetV1 {
  assetId: string;
  handle: string;
  mimeType: string;
  sha256: string;
  bytes: Uint8Array;
}

export interface PackPreviewHostOptions {
  isolation?: PackPreviewIsolationPortV1;
  isCurrent(binding: PackPreviewBindingV1): boolean;
  isLeaseCurrent?(lease: PackPreviewProcessLeaseV1): boolean;
  onLease?(lease: PackPreviewProcessLeaseV1): void;
  onEvent(event: PackPreviewEventV1): void;
  onClosed(
    reason: "stale" | "timeout" | "crash" | "policy" | "closed",
    binding: PackPreviewBindingV1,
  ): void;
  now?(): number;
  setInterval?(callback: () => void, milliseconds: number): ReturnType<typeof setInterval>;
  clearInterval?(timer: ReturnType<typeof setInterval>): void;
}

export interface PackPreviewHostOpenV1 {
  binding: PackPreviewBindingV1;
  component: PackComponentV1;
  profile: z.infer<typeof packRenderProfileSchemaV1>;
  build: PackBuildResultV1;
  entryPath: string;
  snapshot: PackSurfaceSnapshotV1;
  resources: readonly PackPreviewResourceV1[];
  assets: readonly PackPreviewAssetV1[];
  consumerExample?: {
    index: number;
    componentFixtures: Record<string, PackJsonValue>;
    profileId?: string | undefined;
    stateId?: string | undefined;
  };
}

export interface PackPreviewHostHandle {
  readonly binding: PackPreviewBindingV1;
  send(command: PackPreviewCommandV1): void;
  close(): Promise<void>;
}

interface ActivePreview {
  binding: PackPreviewBindingV1;
  component: PackComponentV1;
  lease: PackPreviewProcessLeaseV1;
  controller: AbortController;
  decoder: PackPreviewProcessDecoderV1;
  timer: ReturnType<typeof setInterval> | null;
  deadline: number;
  ready: boolean;
  heartbeatSequence: number;
  eventWindowStart: number;
  eventsInWindow: number;
  closed: boolean;
  writeQueue: Promise<void>;
  closing: Promise<void> | null;
  terminationConfirmed: boolean;
  layout: PackPreviewLayoutV1 | undefined;
  inputSent: boolean;
}

export class PackPreviewIsolationError extends Error {
  override name = "PackPreviewIsolationError";

  constructor(
    message: string,
    readonly code?: string,
    readonly candidateMayHaveRun = false,
  ) {
    super(message);
  }
}

export class PackPreviewHost {
  private active: ActivePreview | undefined;
  private opening = false;
  private openGeneration = 0;
  private openingBinding: PackPreviewBindingV1 | undefined;
  private openingController: AbortController | undefined;
  private openingCleanup: Promise<boolean> | undefined;
  private finishOpening: ((confirmed: boolean) => void) | undefined;
  private cleanupBlocked = false;
  private blockedLease: PackPreviewProcessLeaseV1 | undefined;
  private layout: PackPreviewLayoutV1 | undefined;
  private readonly isolation: PackPreviewIsolationPortV1;

  constructor(private readonly options: PackPreviewHostOptions) {
    this.isolation = options.isolation ?? new MxcPackPreviewIsolation();
  }

  async setLayout(layoutValue: PackPreviewLayoutV1): Promise<void> {
    const layout = packPreviewLayoutSchemaV1.parse(layoutValue);
    this.layout = layout;
    const active = this.active;
    if (!active || active.closed || !active.inputSent) return;
    active.layout = layout;
    try {
      await this.write(active, {
        schemaVersion: 1,
        binding: active.binding,
        kind: "layout",
        layout,
      });
    } catch (error) {
      await this.closeActive(active, "policy");
      throw error;
    }
  }

  async open(inputValue: PackPreviewHostOpenV1): Promise<PackPreviewHostHandle> {
    if (this.active || this.opening) {
      throw new PackPreviewIsolationError("Close the current Pack preview before opening another.");
    }
    const input = this.copyAndValidateInput(inputValue);
    const binding = input.binding;
    this.opening = true;
    const generation = ++this.openGeneration;
    const controller = new AbortController();
    this.openingController = controller;
    this.openingBinding = binding;
    this.openingCleanup = new Promise<boolean>((resolve) => { this.finishOpening = resolve; });
    const startedAt = this.now();
    const openingTimer = (this.options.setInterval ?? setInterval)(() => {
      if (generation !== this.openGeneration || !this.options.isCurrent(binding) ||
          this.now() >= startedAt + packLimitsV1.previewDeadlineMs) {
        controller.abort();
      }
    }, 250);
    let cleanupUnconfirmed = false;
    try {
      if (this.cleanupBlocked && (!this.blockedLease || !await this.terminateUnclaimed(this.blockedLease))) {
        throw new PackPreviewIsolationError("The previous Pack preview may still be running.", "cleanup-unconfirmed");
      }
      if (controller.signal.aborted || generation !== this.openGeneration ||
          this.now() >= startedAt + packLimitsV1.previewDeadlineMs || !this.options.isCurrent(binding)) {
        throw new PackPreviewIsolationError("The Pack preview identity is stale.", "stale-binding");
      }
      let lease: PackPreviewProcessLeaseV1;
      try {
        lease = await this.isolation.launch({ binding, generation, signal: controller.signal });
      } catch (error) {
        if (error instanceof PackPreviewIsolationUnavailableError) {
          throw new PackPreviewIsolationError(error.message, error.code);
        }
        throw new PackPreviewIsolationError("The Pack preview isolation adapter did not start.", "inspection-unknown");
      }
      if (!this.isLeaseCurrent(lease, binding, generation, controller, startedAt)) {
        if (!await this.terminateUnclaimed(lease)) {
          throw new PackPreviewIsolationError("The Pack preview may still be running.", "cleanup-unconfirmed");
        }
        throw new PackPreviewIsolationError("The Pack preview identity changed before resource transfer.", "stale-binding");
      }
      const active: ActivePreview = {
        binding,
        component: input.component,
        lease,
        controller,
        decoder: new PackPreviewProcessDecoderV1(),
        timer: null,
        deadline: startedAt + packLimitsV1.previewDeadlineMs,
        ready: false,
        heartbeatSequence: 0,
        eventWindowStart: this.now(),
        eventsInWindow: 0,
        closed: false,
        writeQueue: Promise.resolve(),
        closing: null,
        terminationConfirmed: false,
        layout: this.layout,
        inputSent: false,
      };
      this.active = active;
      let candidateMayHaveRun = false;
      try {
        this.options.onLease?.(lease);
        await this.transferInput(active, input, generation, startedAt);
        this.assertActiveCurrent(active);
        const openHeader: PackPreviewProcessFrameV1["header"] = {
          schemaVersion: 1,
          binding,
          kind: "open",
          component: input.component,
          profile: input.profile,
          build: input.build,
          entryPath: input.entryPath,
          snapshot: input.snapshot,
          ...(input.consumerExample ? { consumerExample: input.consumerExample } : {}),
        };
        const openFrame = encodePackPreviewProcessFrame(openHeader);
        await this.writeEncoded(active, openFrame, () => { candidateMayHaveRun = true; });
        active.inputSent = true;
        if (active.layout) {
          await this.write(active, {
            schemaVersion: 1,
            binding,
            kind: "layout",
            layout: active.layout,
          });
        }
        active.timer = (this.options.setInterval ?? setInterval)(
          () => this.checkWatchdog(active),
          250,
        );
        void this.receive(active).catch(() => undefined);
      } catch (error) {
        const mayHaveRun = candidateMayHaveRun ||
          (error instanceof PackPreviewIsolationError && error.candidateMayHaveRun);
        let failure = error;
        try { await this.closeActive(active, "policy"); }
        catch (cleanupError) { failure = cleanupError; }
        if (failure instanceof PackPreviewIsolationError) {
          throw new PackPreviewIsolationError(failure.message, failure.code, mayHaveRun || failure.candidateMayHaveRun);
        }
        throw new PackPreviewIsolationError(
          failure instanceof Error ? failure.message : "The isolated Pack helper stopped while receiving preview data.",
          "process-failure",
          mayHaveRun,
        );
      }
      return {
        binding: { ...binding },
        send: (command) => this.send(active, command),
        close: () => this.closeActive(active, "closed"),
      };
    } catch (error) {
      cleanupUnconfirmed = error instanceof PackPreviewIsolationError && error.code === "cleanup-unconfirmed";
      throw error;
    } finally {
      (this.options.clearInterval ?? clearInterval)(openingTimer);
      if (this.openingController === controller) {
        this.opening = false;
        this.openingBinding = undefined;
        this.openingController = undefined;
        this.openingCleanup = undefined;
        this.finishOpening?.(!cleanupUnconfirmed && !this.cleanupBlocked);
        this.finishOpening = undefined;
      }
    }
  }

  async close(reason: "stale" | "timeout" | "crash" | "policy" | "closed" = "closed"): Promise<void> {
    this.openGeneration += 1;
    this.openingController?.abort();
    const cleanup = this.openingCleanup ?? Promise.resolve(true);
    const activeCleanup = this.active ? this.closeActive(this.active, reason) : Promise.resolve();
    const [, confirmed] = await Promise.all([activeCleanup, cleanup]);
    if (!confirmed || this.cleanupBlocked) {
      throw new PackPreviewIsolationError("The Pack preview may still be running.", "cleanup-unconfirmed");
    }
  }

  closeBinding(
    bindingValue: PackPreviewBindingV1,
    reason: "stale" | "timeout" | "crash" | "policy" | "closed" = "closed",
  ): Promise<void> {
    const binding = packPreviewBindingSchemaV1.parse(bindingValue);
    if (this.active && same(this.active.binding, binding)) {
      return this.closeActive(this.active, reason);
    }
    if (this.openingBinding && same(this.openingBinding, binding)) {
      this.openGeneration += 1;
      this.openingController?.abort();
      return (this.openingCleanup ?? Promise.resolve(true)).then((confirmed) => {
        if (!confirmed || this.cleanupBlocked) {
          throw new PackPreviewIsolationError("The Pack preview may still be running.", "cleanup-unconfirmed");
        }
      });
    }
    if (this.cleanupBlocked && this.blockedLease && same(this.blockedLease.binding, binding)) {
      return Promise.reject(new PackPreviewIsolationError("The Pack preview may still be running.", "cleanup-unconfirmed"));
    }
    return Promise.resolve();
  }

  private copyAndValidateInput(inputValue: PackPreviewHostOpenV1): PackPreviewHostOpenV1 {
    const binding = packPreviewBindingSchemaV1.parse(inputValue.binding);
    const component = packComponentSchemaV1.parse(inputValue.component);
    const profile = packRenderProfileSchemaV1.parse(inputValue.profile);
    const build = packBuildResultSchemaV1.parse(inputValue.build);
    const snapshot = packSurfaceSnapshotSchemaV1.parse(inputValue.snapshot);
    const entryPath = packPathSchema.parse(inputValue.entryPath);
    if (!Array.isArray(inputValue.resources) || !Array.isArray(inputValue.assets) ||
        inputValue.resources.length > packLimitsV1.files - 2 ||
        inputValue.assets.length > packLimitsDependencyV1.icons + 128) {
      throw new PackPreviewIsolationError("The Pack preview resource inventory is invalid.");
    }
    let inputBytes = 0;
    for (const resource of [...inputValue.resources, ...inputValue.assets]) {
      if (!(resource.bytes instanceof Uint8Array) ||
          resource.bytes.byteLength > packPreviewProcessLimitsV1.resourcesBytes ||
          inputBytes + resource.bytes.byteLength > packPreviewProcessLimitsV1.resourcesBytes) {
        throw new PackPreviewIsolationError("The Pack preview resource limit was reached.");
      }
      inputBytes += resource.bytes.byteLength;
    }
    const resources = inputValue.resources.map((resource) => ({
      ...resource,
      bytes: new Uint8Array(resource.bytes),
    }));
    const assets = inputValue.assets.map((asset) => ({
      ...asset,
      bytes: new Uint8Array(asset.bytes),
    }));
    validatePackPreviewCommand({ schemaVersion: 1, binding, kind: "render", snapshot }, binding, component);
    this.validateResources(resources);
    this.validateAssets(assets, component);
    this.validateBuild({ ...inputValue, binding, component, profile, build, entryPath, snapshot, resources, assets }, binding, component, build);
    const totalBytes = resources.reduce((sum, item) => sum + item.bytes.byteLength, 0) +
      assets.reduce((sum, item) => sum + item.bytes.byteLength, 0);
    if (totalBytes > packPreviewProcessLimitsV1.resourcesBytes) {
      throw new PackPreviewIsolationError("The Pack preview resource limit was reached.");
    }
    return {
      binding, component, profile, build, entryPath, snapshot, resources, assets,
      ...(inputValue.consumerExample ? {
        consumerExample: packPreviewConsumerExampleSchemaV1.parse(inputValue.consumerExample),
      } : {}),
    };
  }

  private validateBuild(
    input: PackPreviewHostOpenV1,
    binding: PackPreviewBindingV1,
    component: PackComponentV1,
    build: PackBuildResultV1,
  ): void {
    if (build.status !== "succeeded" ||
        build.buildHash !== binding.buildHash ||
        build.binding.candidateId !== binding.candidateId ||
        build.binding.candidateRevision !== binding.candidateRevision ||
        build.binding.candidateHash !== binding.candidateHash) {
      throw new PackPreviewIsolationError("The Pack preview build does not match the current candidate.");
    }
    if (digest(new TextEncoder().encode(JSON.stringify([
      build.binding,
      build.outputs.map((output) => [output.path, output.byteCount, output.sha256]),
    ]))) !== build.buildHash) {
      throw new PackPreviewIsolationError("The Pack preview build hash is invalid.");
    }
    if (!/^build\/(?:[A-Za-z][A-Za-z0-9._-]*|pattern-[A-Za-z][A-Za-z0-9._-]*)\.js$/u.test(input.entryPath) ||
        !build.outputs.some((output) =>
          output.path === input.entryPath && output.role === "built-js" && output.mime === "text/javascript")) {
      throw new PackPreviewIsolationError("The Pack preview component entry is missing.");
    }
    const selectedOutputs = build.outputs.filter((output) =>
      output.path === input.entryPath ||
      output.path === input.entryPath.replace(/\.js$/u, ".css") ||
      output.path.startsWith("build/chunk-"));
    if (selectedOutputs.some((output) =>
      !input.resources.some((resource) =>
        resource.path === output.path &&
        resource.sha256 === output.sha256 &&
        resource.bytes.byteLength === output.byteCount &&
        resource.mimeType === output.mime)) ||
        input.resources.some((resource) => !selectedOutputs.some((output) => output.path === resource.path))) {
      throw new PackPreviewIsolationError("The Pack preview resources do not match the selected build output.");
    }
  }

  private validateResources(resources: readonly PackPreviewResourceV1[]): void {
    if (!Array.isArray(resources) || resources.length === 0 || resources.length > packLimitsV1.files - 2) {
      throw new PackPreviewIsolationError("The Pack preview resource count is invalid.");
    }
    const paths = new Set<string>();
    let totalBytes = 0;
    for (const resource of resources) {
      const path = packPathSchema.parse(resource.path);
      packHashSchema.parse(resource.sha256);
      if (paths.has(path) || path === "index.html" || path === "preview-bootstrap.js") {
        throw new PackPreviewIsolationError("The Pack preview resource path is invalid.");
      }
      paths.add(path);
      if (!(resource.bytes instanceof Uint8Array) ||
          resource.bytes.byteLength > packPreviewProcessLimitsV1.resourcesBytes ||
          totalBytes + resource.bytes.byteLength > packPreviewProcessLimitsV1.resourcesBytes ||
          digest(resource.bytes) !== resource.sha256 ||
          !previewMimeTypes.has(resource.mimeType)) {
        throw new PackPreviewIsolationError("A Pack preview resource is invalid.");
      }
      totalBytes += resource.bytes.byteLength;
    }
  }

  private validateAssets(assets: readonly PackPreviewAssetV1[], component: PackComponentV1): void {
    if (!Array.isArray(assets) || assets.length > packLimitsDependencyV1.icons + 128) {
      throw new PackPreviewIsolationError("The Pack preview asset count is invalid.");
    }
    const ids = new Set<string>();
    const handles = new Set<string>();
    let totalBytes = 0;
    for (const asset of assets) {
      const assetId = packIdSchema.parse(asset.assetId);
      const handle = packIdSchema.parse(asset.handle);
      packHashSchema.parse(asset.sha256);
      if (!component.assetIds.includes(assetId) || ids.has(assetId) || handles.has(handle) ||
          !(asset.bytes instanceof Uint8Array) ||
          asset.bytes.byteLength > packPreviewProcessLimitsV1.resourcesBytes ||
          digest(asset.bytes) !== asset.sha256 ||
          !previewMimeTypes.has(asset.mimeType)) {
        throw new PackPreviewIsolationError("A Pack preview asset is invalid.");
      }
      ids.add(assetId);
      handles.add(handle);
      totalBytes += asset.bytes.byteLength;
      if (totalBytes > packPreviewProcessLimitsV1.resourcesBytes) {
        throw new PackPreviewIsolationError("The Pack preview asset limit was reached.");
      }
    }
    if (ids.size !== component.assetIds.length) {
      throw new PackPreviewIsolationError("A declared Pack preview asset is missing.");
    }
  }

  private async transferInput(
    active: ActivePreview,
    input: PackPreviewHostOpenV1,
    generation: number,
    startedAt: number,
  ): Promise<void> {
    for (const resource of input.resources) {
      await this.transferResource(active, input.component.componentId, "output", resource.path, resource.mimeType, resource.sha256, resource.bytes);
      this.assertLaunchCurrent(active, generation, startedAt);
    }
    for (const asset of input.assets) {
      await this.transferResource(
        active,
        input.component.componentId,
        "asset",
        `assets/${asset.handle}`,
        asset.mimeType,
        asset.sha256,
        asset.bytes,
        asset.assetId,
        asset.handle,
      );
      this.assertLaunchCurrent(active, generation, startedAt);
    }
  }

  private async transferResource(
    active: ActivePreview,
    ownerId: string,
    resourceKind: "output" | "asset",
    path: string,
    mimeType: string,
    sha256: string,
    bytes: Uint8Array,
    assetId?: string,
    handle?: string,
  ): Promise<void> {
    const resourceId = `resource-${randomUUID()}`;
    const startFrame = resourceKind === "asset"
      ? {
        schemaVersion: 1 as const,
        binding: active.binding,
        kind: "resource-start" as const,
        resourceId,
        resourceKind,
        ownerId,
        path,
        mimeType,
        sha256,
        byteLength: bytes.byteLength,
        assetId: packIdSchema.parse(assetId),
        handle: packIdSchema.parse(handle),
      }
      : {
        schemaVersion: 1 as const,
        binding: active.binding,
        kind: "resource-start" as const,
        resourceId,
        resourceKind,
        ownerId,
        path,
        mimeType,
        sha256,
        byteLength: bytes.byteLength,
      };
    await this.write(active, startFrame);
    for (let offset = 0; offset < bytes.byteLength; offset += packPreviewProcessLimitsV1.resourceChunkBytes) {
      const payload = bytes.slice(offset, Math.min(
        offset + packPreviewProcessLimitsV1.resourceChunkBytes,
        bytes.byteLength,
      ));
      await this.write(active, {
        schemaVersion: 1,
        binding: active.binding,
        kind: "resource-chunk",
        resourceId,
        offset,
        byteLength: payload.byteLength,
        sha256: digest(payload),
      }, payload);
    }
    await this.write(active, {
      schemaVersion: 1,
      binding: active.binding,
      kind: "resource-end",
      resourceId,
    });
  }

  private async write(
    active: ActivePreview,
    header: PackPreviewProcessFrameV1["header"],
    payload?: Uint8Array,
  ): Promise<void> {
    await this.writeEncoded(active, encodePackPreviewProcessFrame(header, payload));
  }

  private async writeEncoded(
    active: ActivePreview,
    bytes: Uint8Array,
    beforeWrite?: () => void,
  ): Promise<void> {
    this.assertActiveCurrent(active);
    const write = active.writeQueue.then(() => {
      this.assertActiveCurrent(active);
      beforeWrite?.();
      return active.lease.pipe.write(bytes, active.controller.signal);
    });
    active.writeQueue = write;
    await write;
  }

  private async receive(active: ActivePreview): Promise<void> {
    try {
      while (this.isCurrent(active)) {
        const chunk = await active.lease.pipe.read(active.controller.signal);
        if (chunk === null) {
          active.decoder.finish();
          await this.closeActive(active, "crash");
          return;
        }
        for (const frame of active.decoder.push(chunk)) {
          if (!this.isCurrent(active)) return;
          this.receiveEvent(active, frame);
        }
      }
    } catch (error) {
      if (!active.closed) await this.closeActive(active, error instanceof PackPreviewIsolationUnavailableError ? "policy" : "crash");
    }
  }

  private receiveEvent(active: ActivePreview, frame: PackPreviewProcessFrameV1): void {
    if (frame.header.kind !== "event" || frame.payload.byteLength !== 0 ||
        !same(frame.header.binding, active.binding)) {
      this.discardCleanup(active, "policy");
      return;
    }
    const now = this.now();
    if (now - active.eventWindowStart >= 1000) {
      active.eventWindowStart = now;
      active.eventsInWindow = 0;
    }
    if (++active.eventsInWindow > packPreviewProcessLimitsV1.eventsPerSecond) {
      this.discardCleanup(active, "policy");
      return;
    }
    let event: PackPreviewEventV1;
    try {
      event = validatePackPreviewEvent(frame.header.event, active.binding, active.component);
    } catch {
      this.discardCleanup(active, "policy");
      return;
    }
    if (event.kind === "ready") {
      if (active.ready) {
        this.discardCleanup(active, "policy");
        return;
      }
      active.ready = true;
    } else if (event.kind === "heartbeat") {
      if (!active.ready || event.sequence !== active.heartbeatSequence + 1) {
        this.discardCleanup(active, "policy");
        return;
      }
      active.heartbeatSequence = event.sequence;
    } else if (!active.ready) {
      this.discardCleanup(active, "policy");
      return;
    }
    if (!this.isCurrent(active)) return;
    try {
      this.options.onEvent(event);
    } catch {
      this.discardCleanup(active, "policy");
      return;
    }
    if (event.kind === "closed") {
      this.discardCleanup(active, event.reason?.code === "preview-crash" ? "crash" : "closed");
    }
  }

  private send(active: ActivePreview, value: unknown): void {
    this.assertActiveCurrent(active);
    const command = validatePackPreviewCommand(value, active.binding, active.component);
    if (active.closed) throw new PackPreviewIsolationError("The Pack preview is closed.");
    if (command.kind === "close") {
      this.discardCleanup(active, "closed");
      return;
    }
    void this.write(active, processCommandFrame(active.binding, command))
      .catch(() => this.closeActive(active, "policy").catch(() => undefined));
  }

  private checkWatchdog(active: ActivePreview): void {
    if (active.closed) return;
    if (!this.options.isCurrent(active.binding) ||
        (this.options.isLeaseCurrent && !this.options.isLeaseCurrent(active.lease))) {
      this.discardCleanup(active, "stale");
    } else if (this.now() >= active.deadline) {
      this.discardCleanup(active, "timeout");
    }
  }

  private isCurrent(active: ActivePreview): boolean {
    return this.active === active && !active.closed && !active.controller.signal.aborted &&
      this.options.isCurrent(active.binding) &&
      (!this.options.isLeaseCurrent || this.options.isLeaseCurrent(active.lease));
  }

  private assertActiveCurrent(active: ActivePreview): void {
    if (this.now() >= active.deadline) {
      this.discardCleanup(active, "timeout");
      throw new PackPreviewIsolationError("The Pack preview deadline expired.", "timeout");
    }
    if (!this.isCurrent(active)) {
      if (!active.closed) this.discardCleanup(active, "stale");
      throw new PackPreviewIsolationError("The Pack preview identity is stale.", "stale-binding");
    }
  }

  private assertLaunchCurrent(active: ActivePreview, generation: number, startedAt: number): void {
    if (this.openGeneration !== generation || this.now() >= startedAt + packLimitsV1.previewDeadlineMs) {
      throw new PackPreviewIsolationError("The Pack preview launch deadline or generation expired.", "stale-binding");
    }
    this.assertActiveCurrent(active);
  }

  private isLeaseCurrent(
    lease: PackPreviewProcessLeaseV1,
    binding: PackPreviewBindingV1,
    generation: number,
    controller: AbortController,
    startedAt: number,
  ): boolean {
    return !controller.signal.aborted &&
      generation === this.openGeneration &&
      this.now() < startedAt + packLimitsV1.previewDeadlineMs &&
      same(lease.binding, binding) &&
      lease.generation === generation &&
      typeof lease.identity === "string" && lease.identity.length > 0 &&
      typeof lease.pipe?.read === "function" &&
      typeof lease.pipe?.write === "function" &&
      typeof lease.terminateAndWait === "function" &&
      this.options.isCurrent(binding) &&
      (!this.options.isLeaseCurrent || this.options.isLeaseCurrent(lease));
  }

  private async terminateUnclaimed(lease: PackPreviewProcessLeaseV1): Promise<boolean> {
    let confirmed = false;
    try { confirmed = await lease.terminateAndWait(); } catch { /* Keep replacement blocked below. */ }
    this.cleanupBlocked = !confirmed;
    this.blockedLease = confirmed ? undefined : lease;
    return confirmed;
  }

  private closeActive(
    active: ActivePreview,
    reason: "stale" | "timeout" | "crash" | "policy" | "closed",
  ): Promise<void> {
    if (active.closing) return active.closing;
    if (active.terminationConfirmed) return Promise.resolve();
    active.closed = true;
    active.controller.abort();
    if (active.timer !== null) (this.options.clearInterval ?? clearInterval)(active.timer);
    active.timer = null;
    active.closing = (async () => {
      let confirmed = false;
      try { confirmed = await active.lease.terminateAndWait(); } catch { /* Keep the process lease reserved. */ }
      if (!confirmed) {
        this.cleanupBlocked = true;
        this.blockedLease = active.lease;
        throw new PackPreviewIsolationError("The Pack preview may still be running.", "cleanup-unconfirmed");
      }
      active.terminationConfirmed = true;
      this.cleanupBlocked = false;
      if (this.blockedLease === active.lease) this.blockedLease = undefined;
      if (this.active === active) this.active = undefined;
      try { this.options.onClosed(reason, active.binding); } catch { /* Cleanup must complete if the owner callback fails. */ }
    })().finally(() => {
      active.closing = null;
    });
    return active.closing;
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  private discardCleanup(
    active: ActivePreview,
    reason: "stale" | "timeout" | "crash" | "policy" | "closed",
  ): void {
    void this.closeActive(active, reason).catch(() => undefined);
  }
}

export { PackPreviewIsolationUnavailableError };

function same(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function digest(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

const previewMimeTypes = new Set([
  "text/javascript",
  "text/css",
  "application/json",
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/svg+xml",
  "font/woff2",
]);
