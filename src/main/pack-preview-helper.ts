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

export interface PackPreviewHelperRendererPort {
  open(input: PackPreviewRendererHostOpenV1): Promise<PackPreviewRendererHostHandle>;
}

export interface PackPreviewHelperRendererFactory {
  create(binding: PackPreviewBindingV1, onEvent: (event: unknown) => void): PackPreviewHelperRendererPort;
}

export async function runPackPreviewHelper(
  pipe: PackPreviewProcessPipeV1,
  rendererFactory: PackPreviewHelperRendererFactory,
  signal: AbortSignal,
): Promise<void> {
  const decoder = new PackPreviewProcessDecoderV1();
  const pending = new Map<string, PendingResource>();
  const complete = new Map<string, PendingResource>();
  let binding: PackPreviewBindingV1 | undefined;
  let component: PackComponentV1 | undefined;
  let handle: PackPreviewRendererHostHandle | undefined;
  let totalBytes = 0;
  let writeQueue = Promise.resolve();
  let eventWindowStart = Date.now();
  let eventsInWindow = 0;
  let queuedEvents = 0;
  const sendEvent = (event: unknown) => {
    if (!binding || signal.aborted) return;
    const now = Date.now();
    if (now - eventWindowStart >= 1000) {
      eventWindowStart = now;
      eventsInWindow = 0;
    }
    if (++eventsInWindow > packPreviewProcessLimitsV1.eventsPerSecond ||
        ++queuedEvents > packPreviewProcessLimitsV1.eventsPerSecond) {
      void pipe.close();
      return;
    }
    const bytes = encodePackPreviewProcessFrame({
      schemaVersion: 1,
      binding,
      kind: "event",
      event: packPreviewEventSchemaV1.parse(event),
    });
    writeQueue = writeQueue.then(() => pipe.write(bytes, signal)).finally(() => {
      queuedEvents -= 1;
    });
    void writeQueue.catch(() => undefined);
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
        return;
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
          };
          handle = await rendererFactory.create(binding, sendEvent).open(input);
        } else if (frame.header.kind === "command") {
          if (!handle || !component) throw new Error("The Pack preview command arrived before open.");
          const command = packPreviewCommandSchemaV1.parse(frame.header.command);
          handle.send(command);
        } else {
          throw new Error("The Pack preview helper received an unsupported frame.");
        }
      }
    }
  } finally {
    for (const resource of [...pending.values(), ...complete.values()]) resource.bytes.fill(0);
    pending.clear();
    complete.clear();
    if (handle) await handle.close();
    try { await pipe.close(); } catch { /* The owning process controller terminates the helper tree. */ }
  }
}

async function startElectronPackPreviewHelper(): Promise<void> {
  const [{ app, BrowserWindow, ipcMain, protocol, session }, { readFile }, { join }] = await Promise.all([
    import("electron"),
    import("node:fs/promises"),
    import("node:path"),
  ]);
  const { PackPreviewRendererHost, registerPackPreviewScheme } = await import("./pack-preview-renderer-host.js");
  registerPackPreviewScheme(protocol);
  await app.whenReady();
  const appPath = app.getAppPath();
  const distPath = app.isPackaged ? join(`${appPath}.unpacked`, "dist") : join(appPath, "dist");
  const controller = new AbortController();
  const pipe = createStdioPipe();
  const run = runPackPreviewHelper(pipe, {
    create(binding, onEvent) {
      currentBinding = binding;
      return {
        open: async (input) => {
          const renderer = new PackPreviewRendererHost({
            preloadPath: join(distPath, "preload", "pack-preview.cjs"),
            loadPreviewBootstrap: async () => new Uint8Array(await readFile(
              join(distPath, "renderer", "pack-preview-bootstrap.js"),
            )),
            createSession: (partition) => session.fromPartition(partition, { cache: false }),
            createWindow: (options) => {
              const window = new BrowserWindow({
                ...options,
                webPreferences: {
                  ...options.webPreferences,
                  session: options.webPreferences.session as unknown as import("electron").Session,
                },
              });
              if (process.env.MXC_PACKAGED_RENDERER_SANDBOX_PROBE === "1") {
                const reportSandbox = (event: import("electron").IpcMainEvent, sandboxed: unknown) => {
                  if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) return;
                  ipcMain.removeListener("pack-preview:native-sandbox-probe", reportSandbox);
                  process.stderr.write(`PACK_PREVIEW_NATIVE_SANDBOX:${JSON.stringify({ sandboxed })}\n`);
                };
                ipcMain.on("pack-preview:native-sandbox-probe", reportSandbox);
              }
              return window;
            },
            isCurrent: (candidate) => currentBinding !== undefined && same(currentBinding, candidate),
            onEvent,
            onClosed: (_reason, closedBinding) => {
              if (currentBinding && same(currentBinding, closedBinding)) currentBinding = undefined;
            },
          });
          return renderer.open(input);
        },
      };
    },
  }, controller.signal);
  void run.catch((error: unknown) => {
    console.error("Pack preview helper failed:", error);
    controller.abort();
    app.quit();
  });
}

let currentBinding: PackPreviewBindingV1 | undefined;

function createStdioPipe(): PackPreviewProcessPipeV1 {
  const iterator = process.stdin[Symbol.asyncIterator]();
  return {
    async read(signal) {
      if (signal.aborted) throw new Error("The Pack preview helper stopped.");
      return new Promise<Uint8Array | null>((resolve, reject) => {
        const abort = () => reject(new Error("The Pack preview helper stopped."));
        signal.addEventListener("abort", abort, { once: true });
        void iterator.next().then((result) => {
          signal.removeEventListener("abort", abort);
          resolve(result.done ? null : new Uint8Array(result.value));
        }, (error: unknown) => {
          signal.removeEventListener("abort", abort);
          reject(error);
        });
      });
    },
    write(bytes, signal) {
      if (signal.aborted) return Promise.reject(new Error("The Pack preview helper stopped."));
      return new Promise<void>((resolve, reject) => {
        process.stdout.write(Buffer.from(bytes), (error) => error ? reject(error) : resolve());
      });
    },
    async close() {
      process.stdin.pause();
      if (!process.stdout.destroyed) process.stdout.end();
    },
  };
}

if (process.versions.electron) {
  void startElectronPackPreviewHelper().catch((error: unknown) => {
    console.error("Pack preview helper startup failed:", error);
    process.exitCode = 1;
  });
}

function same(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function digest(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}
