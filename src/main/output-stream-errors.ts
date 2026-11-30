import type { EventEmitter } from "node:events";

export function registerOutputStreamErrorHandlers(
  streams: readonly EventEmitter[] = [process.stdout, process.stderr]
): void {
  for (const stream of streams) {
    stream.on("error", (error: NodeJS.ErrnoException) => {
      if (error?.code === "EPIPE") return;
      throw error;
    });
  }
}
