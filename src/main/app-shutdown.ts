export type AppShutdownResult = "quit" | "cancelled" | "forced";

export interface BoundedAppShutdownOptions {
  cleanup: () => Promise<boolean>;
  quit(): void;
  cancel?(): void;
  forceExit(): void;
  timeoutMs?: number;
  onCleanupError?(error: unknown): void;
}

export interface AppShutdownOptions extends BoundedAppShutdownOptions {
  save(): Promise<boolean>;
  onSaveError?(error: unknown): void;
}

export async function runAppShutdown(options: AppShutdownOptions): Promise<AppShutdownResult> {
  let canClose: boolean;
  try {
    canClose = await options.save();
  } catch (error) {
    options.onSaveError?.(error);
    options.cancel?.();
    return "cancelled";
  }
  if (!canClose) {
    options.cancel?.();
    return "cancelled";
  }
  return runBoundedAppShutdown(options);
}

export async function runBoundedAppShutdown(
  options: BoundedAppShutdownOptions,
): Promise<AppShutdownResult> {
  const timeoutMs = options.timeoutMs ?? 5_000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cleanup = Promise.resolve()
    .then(options.cleanup)
    .catch((error: unknown): never => {
      options.onCleanupError?.(error);
      throw error;
    });
  const timedOut = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), timeoutMs);
  });
  let outcome: { kind: "cleanup"; confirmed: boolean } | { kind: "timeout" } | { kind: "failed" };
  try {
    outcome = await Promise.race([
      cleanup.then((confirmed) => ({ kind: "cleanup", confirmed } as const)),
      timedOut.then(() => ({ kind: "timeout" } as const)),
    ]);
  } catch {
    outcome = { kind: "failed" };
  }
  if (timer) clearTimeout(timer);
  if (outcome.kind === "cleanup" && outcome.confirmed) {
    options.quit();
    return "quit";
  }
  if (outcome.kind === "cleanup") {
    options.cancel?.();
    return "cancelled";
  }
  options.forceExit();
  return "forced";
}
