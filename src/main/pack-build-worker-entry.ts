import { createRequire } from "node:module";
import { resolve } from "node:path";
import { PackBuildService } from "./pack-build-service.js";
import { runPackBuildWorker } from "./pack-build-worker.js";
import { packBuildWorkerEsbuildPath } from "./pack-build-worker-runtime.js";
import type { PackPreviewProcessPipeV1 } from "../shared/pack-preview-process.js";

const appPackagePath = process.env.DEMO_CREATOR_APP_PACKAGE_PATH;
const appRuntimeDirectory = process.env.DEMO_CREATOR_APP_RUNTIME_DIRECTORY;
if (process.env.ELECTRON_RUN_AS_NODE !== "1" || !appPackagePath || !appRuntimeDirectory) {
  process.stderr.write("Pack build worker runtime configuration is invalid.\n");
  process.exitCode = 1;
} else {
  process.env.ESBUILD_BINARY_PATH = packBuildWorkerEsbuildPath(appRuntimeDirectory, process.platform, process.arch);
  const requireFromApp = createRequire(appPackagePath);
  let compiler: typeof import("esbuild") | undefined;
  const builder = new PackBuildService({
    resolveDirectory: resolve(appRuntimeDirectory),
    loadEsbuild: async () => compiler ??= requireFromApp("esbuild") as typeof import("esbuild"),
  });
  const controller = new AbortController();
  void runPackBuildWorker(createStdioPipe(), builder, controller.signal).catch(() => {
    process.exitCode = 1;
  }).finally(() => {
    compiler?.stop();
  });
}

function createStdioPipe(): PackPreviewProcessPipeV1 {
  const iterator = process.stdin[Symbol.asyncIterator]();
  return {
    async read(signal) {
      if (signal.aborted) throw new Error("The Pack build worker stopped.");
      return new Promise<Uint8Array | null>((resolve, reject) => {
        const abort = () => reject(new Error("The Pack build worker stopped."));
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
      if (signal.aborted) return Promise.reject(new Error("The Pack build worker stopped."));
      return new Promise<void>((resolve, reject) => {
        process.stdout.write(Buffer.from(bytes), (error) => error ? reject(error) : resolve());
      });
    },
    async close() {
      process.stdin.destroy();
      if (!process.stdout.destroyed) process.stdout.end();
    },
  };
}
