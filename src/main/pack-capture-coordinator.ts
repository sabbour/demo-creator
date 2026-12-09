import { AsyncLocalStorage } from "node:async_hooks";

const maxWaitingCaptures = 2;

type CaptureContext = {
  signal: AbortSignal;
  trackDrain: (operation: Promise<unknown>) => void;
};

const captureContext = new AsyncLocalStorage<CaptureContext>();

export function trackCaptureDrain(operation: Promise<unknown>): void {
  captureContext.getStore()?.trackDrain(operation);
}

export function currentCaptureSignal(): AbortSignal | undefined {
  return captureContext.getStore()?.signal;
}

export function throwIfCaptureStopped(): void {
  if (currentCaptureSignal()?.aborted) throw new Error("The Pack capture stopped.");
}

type CaptureOutcome<T> =
  | { ok: true; value: T }
  | { ok: false; error: unknown };

type CaptureJob<T> = {
  controller: AbortController;
  externalSignal?: AbortSignal | undefined;
  removeExternalAbort?: (() => void) | undefined;
  timeoutMs: number;
  timeoutMessage?: string | undefined;
  run: (signal: AbortSignal, trackDrain: (operation: Promise<unknown>) => void) => Promise<T>;
  cleanup?: (() => Promise<void>) | undefined;
  outcome: Promise<CaptureOutcome<T>>;
  resolveOutcome: (outcome: CaptureOutcome<T>) => void;
  completion: Promise<void>;
  resolveCompletion: (error?: unknown) => void;
  rejectCompletion: (error: unknown) => void;
  drains: Set<Promise<unknown>>;
};

type CaptureState = {
  active: CaptureJob<unknown> | null;
  waiters: Array<CaptureJob<unknown>>;
  generation: number;
};

export class PackCaptureCoordinator {
  private readonly states = new Map<string, CaptureState>();

  async run<T>(
    scopeKey: string,
    options: {
      signal?: AbortSignal | undefined;
      timeoutMs: number;
      timeoutMessage?: string | undefined;
      run: (
        signal: AbortSignal,
        trackDrain: (operation: Promise<unknown>) => void,
      ) => Promise<T>;
      cleanup?: (() => Promise<void>) | undefined;
    },
  ): Promise<T> {
    const state = this.state(scopeKey);
    if (!state.active) {
      const job = this.createJob(options);
      state.active = job as CaptureJob<unknown>;
      this.start(scopeKey, state, job);
      return this.readOutcome(job.outcome);
    }
    if (state.waiters.length >= maxWaitingCaptures) {
      throw new Error("This Pack has one active capture and two waiting captures. Try again after one finishes.");
    }
    const job = this.createJob(options);
    state.waiters.push(job as CaptureJob<unknown>);
    this.bindExternalAbort(job, () => {
      const index = state.waiters.indexOf(job as CaptureJob<unknown>);
      if (index < 0) return;
      state.waiters.splice(index, 1);
      job.resolveOutcome({
        ok: false,
        error: new Error("The Pack capture stopped while waiting."),
      });
      job.resolveCompletion();
    });
    if (job.controller.signal.aborted) return this.readOutcome(job.outcome);
    return this.readOutcome(job.outcome);
  }

  async stop(scopeKey: string): Promise<void> {
    const state = this.states.get(scopeKey);
    if (!state) return;
    for (const waiter of state.waiters.splice(0)) {
      waiter.removeExternalAbort?.();
      waiter.controller.abort();
      waiter.resolveOutcome({
        ok: false,
        error: new Error("The Pack capture stopped while waiting."),
      });
      waiter.resolveCompletion();
    }
    state.active?.controller.abort(new Error("The Pack capture stopped."));
    await state.active?.completion;
  }

  isBusy(scopeKey: string): boolean {
    const state = this.states.get(scopeKey);
    return Boolean(state?.active);
  }

  private async readOutcome<T>(outcome: Promise<CaptureOutcome<T>>): Promise<T> {
    const result = await outcome;
    if (!result.ok) throw result.error;
    return result.value;
  }

  private state(scopeKey: string): CaptureState {
    let state = this.states.get(scopeKey);
    if (!state) {
      state = { active: null, waiters: [], generation: 0 };
      this.states.set(scopeKey, state);
    }
    return state;
  }

  private createJob<T>(options: {
    signal?: AbortSignal | undefined;
    timeoutMs: number;
    timeoutMessage?: string | undefined;
    run: (
      signal: AbortSignal,
      trackDrain: (operation: Promise<unknown>) => void,
    ) => Promise<T>;
    cleanup?: (() => Promise<void>) | undefined;
  }): CaptureJob<T> {
    let resolveOutcome!: (outcome: CaptureOutcome<T>) => void;
    let resolveCompletion!: () => void;
    let rejectCompletion!: (error: unknown) => void;
    const job: CaptureJob<T> = {
      controller: new AbortController(),
      externalSignal: options.signal,
      timeoutMs: options.timeoutMs,
      timeoutMessage: options.timeoutMessage,
      run: options.run,
      cleanup: options.cleanup,
      outcome: new Promise((resolve) => { resolveOutcome = resolve; }),
      resolveOutcome,
      completion: new Promise((resolve, reject) => {
        resolveCompletion = resolve;
        rejectCompletion = reject;
      }),
      resolveCompletion,
      rejectCompletion,
      drains: new Set(),
    };
    return job;
  }

  private bindExternalAbort<T>(job: CaptureJob<T>, whileWaiting?: () => void): void {
    if (!job.externalSignal) return;
    const abort = () => {
      job.controller.abort(new Error("The Pack capture stopped."));
      whileWaiting?.();
    };
    job.externalSignal.addEventListener("abort", abort, { once: true });
    job.removeExternalAbort = () =>
      job.externalSignal?.removeEventListener("abort", abort);
    if (job.externalSignal.aborted) abort();
  }

  private start<T>(scopeKey: string, state: CaptureState, job: CaptureJob<T>): void {
    job.removeExternalAbort?.();
    this.bindExternalAbort(job);
    const generation = state.generation;
    const timer = setTimeout(() => job.controller.abort(
      new Error(job.timeoutMessage ??
        `The Pack capture exceeded its ${job.timeoutMs / 1000}-second limit.`),
    ), job.timeoutMs);
    const trackDrain = (operation: Promise<unknown>) => {
      job.drains.add(operation);
    };
    void (async () => {
      let outcome: CaptureOutcome<T>;
      let operation: Promise<T> | undefined;
      try {
        operation = captureContext.run(
          { signal: job.controller.signal, trackDrain },
          () => job.run(job.controller.signal, trackDrain),
        );
        trackDrain(operation);
        const stopped = new Promise<never>((_resolve, reject) => {
          if (job.controller.signal.aborted) {
            reject(this.captureError(job.controller.signal.reason, job.controller.signal));
            return;
          }
          job.controller.signal.addEventListener("abort", () => {
            reject(this.captureError(job.controller.signal.reason, job.controller.signal));
          }, { once: true });
        });
        const value = await Promise.race([operation, stopped]);
        outcome = { ok: true, value };
      } catch (error) {
        outcome = { ok: false, error: this.captureError(error, job.controller.signal) };
      } finally {
        clearTimeout(timer);
        job.removeExternalAbort?.();
      }
      job.resolveOutcome(outcome);
      const drainResults = await Promise.allSettled([...job.drains]);
      let cleanupError: unknown;
      try {
        await job.cleanup?.();
      } catch {
        cleanupError = new Error("The Pack capture cleanup failed.");
      }
      const drainFailure = drainResults.find((result) => result.status === "rejected")?.reason;
      if (cleanupError || drainFailure) {
        job.rejectCompletion(cleanupError ?? drainFailure);
      } else {
        job.resolveCompletion();
      }
      if (state.active !== job as CaptureJob<unknown> || state.generation !== generation) return;
      if (cleanupError || drainFailure) {
        state.active = null;
        state.waiters.splice(0).forEach((waiter) => {
          waiter.controller.abort(cleanupError ?? drainFailure);
          waiter.resolveOutcome({
            ok: false,
            error: cleanupError ?? drainFailure,
          });
          waiter.resolveCompletion();
        });
        return;
      }
      const next = state.waiters.shift();
      if (next) {
        state.active = next;
        this.start(scopeKey, state, next);
        return;
      }
      state.active = null;
      if (this.states.get(scopeKey) === state) this.states.delete(scopeKey);
    })();
  }

  private captureError(error: unknown, signal: AbortSignal): unknown {
    if (error instanceof Error && error.message) return error;
    if (signal.aborted) return signal.reason instanceof Error
      ? signal.reason
      : new Error("The Pack capture stopped.");
    return new Error("The Pack capture failed.");
  }
}

export const packCaptureCoordinator = new PackCaptureCoordinator();
