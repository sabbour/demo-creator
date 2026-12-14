import { createHash } from "node:crypto";
import {
  packBuildResultSchemaV1,
  packComponentSchemaV1,
  packHashSchema,
  packLimitsV1,
  packRenderProfileSchemaV1,
  packPathSchema,
  type PackBuildResultV1,
  type PackComponentV1,
} from "../shared/packs.js";
import {
  packPreviewEventSchemaV1,
  packPreviewCommandSchemaV1,
  packSurfaceSnapshotSchemaV1,
  type PackPreviewBindingV1,
} from "../shared/pack-runtime.js";
import {
  encodePackPreviewProcessFrame,
  PackPreviewProcessDecoderV1,
  packPreviewProcessLimitsV1,
  type PackPreviewProcessFrameV1,
  type PackPreviewProcessPipeV1,
} from "../shared/pack-preview-process.js";
import {
  packPreviewLayoutSchemaV1,
  type PackPreviewLayoutV1,
} from "../shared/pack-preview-layout.js";
import type {
  PackPreviewAssetV1,
  PackPreviewResourceV1,
  PackPreviewRendererHostHandle,
  PackPreviewRendererHostOpenV1,
} from "./pack-preview-renderer-host.js";

interface PendingResource {
  readonly header: Extract<PackPreviewProcessFrameV1["header"], { kind: "resource-start" }>;
  readonly bytes: Uint8Array;
  offset: number;
}

export interface PackPreviewRendererPort {
  open(input: PackPreviewRendererHostOpenV1): Promise<PackPreviewRendererHostHandle>;
}

export interface PackPreviewRendererFactory {
  create(binding: PackPreviewBindingV1, onEvent: (event: unknown) => void): PackPreviewRendererPort;
}

export interface PackPreviewSessionCleanupV1 {
  viewConfirmed: boolean;
  pipeConfirmed: boolean;
  retry?: () => Promise<boolean>;
}

export async function runPackPreviewSessionV1(
  pipe: PackPreviewProcessPipeV1,
  rendererFactory: PackPreviewRendererFactory,
  signal: AbortSignal,
  cleanup?: PackPreviewSessionCleanupV1,
): Promise<void> {
  const decoder = new PackPreviewProcessDecoderV1();
  const pending = new Map<string, PendingResource>();
  const complete = new Map<string, PendingResource>();
  let binding: PackPreviewBindingV1 | undefined;
  let component: PackComponentV1 | undefined;
  let handle: PackPreviewRendererHostHandle | undefined;
  let totalBytes = 0;
  let writeQueue = Promise.resolve();
  let writeFailure: Error | undefined;
  let pendingLayout: PackPreviewLayoutV1 | undefined;
  let eventWindowStart = Date.now();
  let eventsInWindow = 0;
  let queuedEvents = 0;
  const sendEvent = (event: unknown) => {
    if (!binding || signal.aborted || writeFailure) return;
    const now = Date.now();
    if (now - eventWindowStart >= 1000) {
      eventWindowStart = now;
      eventsInWindow = 0;
    }
    if (++eventsInWindow > packPreviewProcessLimitsV1.eventsPerSecond ||
        ++queuedEvents > packPreviewProcessLimitsV1.eventsPerSecond) {
      writeFailure ??= new Error("The Pack preview event limit was reached.");
      void pipe.close().catch((error: unknown) => { writeFailure ??= asError(error); });
      return;
    }
    let bytes: Uint8Array;
    try {
      bytes = encodePackPreviewProcessFrame({
        schemaVersion: 1,
        binding,
        kind: "event",
        event: packPreviewEventSchemaV1.parse(event),
      });
    } catch (error) {
      writeFailure ??= asError(error);
      void pipe.close().catch((closeError: unknown) => { writeFailure ??= asError(closeError); });
      return;
    }
    writeQueue = writeQueue.then(async () => {
      if (!writeFailure) await pipe.write(bytes, signal);
    }).catch((error: unknown) => {
      writeFailure ??= asError(error);
    }).finally(() => {
      queuedEvents -= 1;
    });
  };
  const receive = (headerBinding: PackPreviewBindingV1): void => {
    if (!binding) binding = headerBinding;
    else if (!same(binding, headerBinding)) throw new Error("The Pack preview process binding changed.");
  };

  try {
    while (!signal.aborted) {
      const chunk = await pipe.read(signal);
      if (chunk === null) {
        decoder.finish();
        break;
      }
      for (const frame of decoder.push(chunk)) {
        receive(frame.header.binding);
        if (frame.header.kind === "resource-start") {
          if (handle || pending.has(frame.header.resourceId) || complete.has(frame.header.resourceId) ||
              frame.header.byteLength + totalBytes > packPreviewProcessLimitsV1.resourcesBytes) {
            throw new Error("The Pack preview resource inventory is invalid.");
          }
          totalBytes += frame.header.byteLength;
          pending.set(frame.header.resourceId, { header: frame.header, bytes: new Uint8Array(frame.header.byteLength), offset: 0 });
        } else if (frame.header.kind === "resource-chunk") {
          const resource = pending.get(frame.header.resourceId);
          if (!resource || frame.header.offset !== resource.offset ||
              resource.offset + frame.payload.byteLength > resource.bytes.byteLength) {
            throw new Error("The Pack preview resource chunk is out of order.");
          }
          resource.bytes.set(frame.payload, resource.offset);
          resource.offset += frame.payload.byteLength;
        } else if (frame.header.kind === "resource-end") {
          const resource = pending.get(frame.header.resourceId);
          if (!resource || resource.offset !== resource.bytes.byteLength ||
              digest(resource.bytes) !== resource.header.sha256) {
            throw new Error("The Pack preview resource hash or length is invalid.");
          }
          pending.delete(frame.header.resourceId);
          complete.set(frame.header.resourceId, resource);
        } else if (frame.header.kind === "open") {
          if (handle || pending.size !== 0 || !binding) {
            throw new Error("The Pack preview open request is out of order.");
          }
          component = packComponentSchemaV1.parse(frame.header.component);
          const profile = packRenderProfileSchemaV1.parse(frame.header.profile);
          const build = packBuildResultSchemaV1.parse(frame.header.build);
          const snapshot = packSurfaceSnapshotSchemaV1.parse(frame.header.snapshot);
          const resources: PackPreviewResourceV1[] = [];
          const assets: PackPreviewAssetV1[] = [];
          for (const resource of complete.values()) {
            const { header, bytes } = resource;
            if (header.ownerId !== component.componentId) throw new Error("The Pack resource owner is invalid.");
            packHashSchema.parse(header.sha256);
            if (header.resourceKind === "output") {
              resources.push({
                path: packPathSchema.parse(header.path),
                mimeType: header.mimeType,
                sha256: header.sha256,
                bytes,
              });
            } else {
              if (!component.assetIds.includes(header.assetId) ||
                  header.path !== `assets/${header.handle}`) {
                throw new Error("The Pack asset owner or handle is invalid.");
              }
              assets.push({
                assetId: header.assetId,
                handle: header.handle,
                mimeType: header.mimeType,
                sha256: header.sha256,
                bytes,
              });
            }
          }
          if (resources.reduce((sum, item) => sum + item.bytes.byteLength, 0) +
              assets.reduce((sum, item) => sum + item.bytes.byteLength, 0) > packLimitsV1.outputBytes) {
            throw new Error("The Pack preview resource limit was reached.");
          }
          const input: PackPreviewRendererHostOpenV1 = {
            binding,
            component,
            profile,
            build: build as PackBuildResultV1,
            entryPath: packPathSchema.parse(frame.header.entryPath),
            snapshot,
            resources,
            assets,
            ...(frame.header.consumerExample
              ? { consumerExample: frame.header.consumerExample }
              : {}),
          };
          handle = await rendererFactory.create(binding, sendEvent).open(input);
          if (pendingLayout) handle.setLayout(pendingLayout);
        } else if (frame.header.kind === "layout") {
          pendingLayout = packPreviewLayoutSchemaV1.parse(frame.header.layout);
          handle?.setLayout(pendingLayout);
        } else if (frame.header.kind === "command") {
          if (!handle || !component) throw new Error("The Pack preview command arrived before open.");
          const command = packPreviewCommandSchemaV1.parse(frame.header.command);
          handle.send(command);
        } else {
          throw new Error("The Pack preview session received an unsupported frame.");
        }
      }
    }
  } finally {
    for (const resource of [...pending.values(), ...complete.values()]) resource.bytes.fill(0);
    pending.clear();
    complete.clear();
    const close = async () => {
      let failure: unknown;
      try {
        if (handle && (!cleanup || !cleanup.viewConfirmed)) await handle.close();
        if (cleanup) cleanup.viewConfirmed = true;
      } catch (error) {
        failure = error;
      }
      try {
        if (cleanup && !cleanup.pipeConfirmed) await pipe.close();
        else if (!cleanup) await pipe.close();
        if (cleanup) cleanup.pipeConfirmed = true;
      } catch (error) {
        failure ??= error;
      }
      if (failure) throw failure;
      return true;
    };
    if (cleanup) cleanup.retry = close;
    await close();
  }
  await writeQueue;
  if (writeFailure) throw writeFailure;
}

function same(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function digest(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
