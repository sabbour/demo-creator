import { AsyncLocalStorage } from "node:async_hooks";

const maxWaitingCaptures = 2;
const packCaptureTimeoutErrorName = "PackCaptureTimeoutError";

export function isPackCaptureTimeoutError(error: unknown): boolean {
  return error instanceof Error && error.name === packCaptureTimeoutErrorName;
}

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
  ready?: ((signal: AbortSignal) => Promise<void>) | undefined;
  run: (signal: AbortSignal, trackDrain: (operation: Promise<unknown>) => void) => Promise<T>;
  cleanup?: ((signal: AbortSignal) => Promise<void>) | undefined;
  outcome: Promise<CaptureOutcome<T>>;
  resolveOutcome: (outcome: CaptureOutcome<T>) => void;
  completion: Promise<void>;
  resolveCompletion: () => void;
  rejectCompletion: (error: unknown) => void;
  drains: Set<Promise<unknown>>;
};

type CaptureState = {
  active: CaptureJob<unknown> | null;
  waiters: Array<CaptureJob<unknown>>;
  blocked: Error | null;
};

export class PackCaptureCoordinator {
  private readonly states = new Map<string, CaptureState>();

  async run<T>(
    scopeKey: string,
    options: {
      signal?: AbortSignal | undefined;
      timeoutMs: number;
      timeoutMessage?: string | undefined;
      ready?: ((signal: AbortSignal) => Promise<void>) | undefined;
      run: (
        signal: AbortSignal,
        trackDrain: (operation: Promise<unknown>) => void,
      ) => Promise<T>;
      cleanup?: ((signal: AbortSignal) => Promise<void>) | undefined;
    },
  ): Promise<T> {
    if (options.signal?.aborted) {
      throw new Error("The Pack capture stopped before it started.");
    }
    const state = this.state(scopeKey);
    if (state.blocked) throw new Error(state.blocked.message);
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
      job.removeExternalAbort?.();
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
    await this.fence(scopeKey);
  }

  fence(scopeKey: string): Promise<void> {
    const matching = [...this.states.entries()]
      .filter(([key]) => key === scopeKey || key.startsWith(`${scopeKey}:`));
    for (const [, state] of matching) {
      this.cancelWaiters(state, new Error("The Pack capture stopped while waiting."));
      state.active?.controller.abort(new Error("The Pack capture stopped."));
    }
    return Promise.all(
      matching.map(([, state]) => state.active?.completion).filter(Boolean),
    ).then(() => undefined);
  }

  isBusy(scopeKey: string): boolean {
    const state = this.states.get(scopeKey);
    return Boolean(state?.active || state?.blocked);
  }

  private async readOutcome<T>(outcome: Promise<CaptureOutcome<T>>): Promise<T> {
    const result = await outcome;
    if (!result.ok) throw result.error;
    return result.value;
  }

  private state(scopeKey: string): CaptureState {
    let state = this.states.get(scopeKey);
    if (!state) {
      state = { active: null, waiters: [], blocked: null };
      this.states.set(scopeKey, state);
    }
    return state;
  }

  private createJob<T>(options: {
    signal?: AbortSignal | undefined;
    timeoutMs: number;
    timeoutMessage?: string | undefined;
    ready?: ((signal: AbortSignal) => Promise<void>) | undefined;
    run: (
      signal: AbortSignal,
      trackDrain: (operation: Promise<unknown>) => void,
    ) => Promise<T>;
    cleanup?: ((signal: AbortSignal) => Promise<void>) | undefined;
  }): CaptureJob<T> {
    let resolveOutcome!: (outcome: CaptureOutcome<T>) => void;
    let resolveCompletion!: () => void;
    let rejectCompletion!: (error: unknown) => void;
    const job: CaptureJob<T> = {
      controller: new AbortController(),
      externalSignal: options.signal,
      timeoutMs: options.timeoutMs,
      timeoutMessage: options.timeoutMessage,
      ready: options.ready,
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
    void job.completion.catch(() => undefined);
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
    let timer: ReturnType<typeof setTimeout> | undefined;
    const startTimer = () => {
      timer = setTimeout(() => {
        const error = new Error(job.timeoutMessage ??
          `The Pack capture exceeded its ${job.timeoutMs / 1000}-second limit.`);
        error.name = packCaptureTimeoutErrorName;
        job.controller.abort(error);
      }, job.timeoutMs);
    };
    const trackDrain = (operation: Promise<unknown>) => {
      job.drains.add(operation.then(() => undefined, () => undefined));
    };
    void (async () => {
      let outcome: CaptureOutcome<T>;
      let operation: Promise<T> | undefined;
      try {
        await job.ready?.(job.controller.signal);
        startTimer();
        operation = captureContext.run(
          { signal: job.controller.signal, trackDrain },
          () => job.run(job.controller.signal, trackDrain),
        );
        trackDrain(operation);
        let removeStopAbort = () => {};
        const stopped = new Promise<never>((_resolve, reject) => {
          if (job.controller.signal.aborted) {
            reject(this.captureError(job.controller.signal.reason, job.controller.signal));
            return;
          }
          const abort = () => {
            reject(this.captureError(job.controller.signal.reason, job.controller.signal));
          };
          job.controller.signal.addEventListener("abort", abort, { once: true });
          removeStopAbort = () => job.controller.signal.removeEventListener("abort", abort);
        });
        try {
          const value = await Promise.race([operation, stopped]);
          outcome = { ok: true, value };
        } finally {
          removeStopAbort();
        }
      } catch (error) {
        outcome = { ok: false, error: this.captureError(error, job.controller.signal) };
      } finally {
        if (timer) clearTimeout(timer);
        job.removeExternalAbort?.();
      }
      if (job.controller.signal.aborted) job.resolveOutcome(outcome);
      await operation?.catch(() => undefined);
      await this.drainJob(job);
      let cleanupError: unknown;
      try {
        await job.cleanup?.(job.controller.signal);
      } catch {
        cleanupError = new Error("The Pack capture cleanup failed.");
      }
      if (cleanupError) {
        job.rejectCompletion(cleanupError);
      } else {
        job.resolveCompletion();
      }
      if (cleanupError) {
        state.active = null;
        state.blocked = cleanupError as Error;
        this.cancelWaiters(state, cleanupError);
        job.resolveOutcome({ ok: false, error: cleanupError });
        return;
      }
      const next = state.waiters.shift();
      if (next) {
        state.active = next;
        this.start(scopeKey, state, next);
        if (!job.controller.signal.aborted) job.resolveOutcome(outcome);
        return;
      }
      state.active = null;
      if (this.states.get(scopeKey) === state) this.states.delete(scopeKey);
      if (!job.controller.signal.aborted) job.resolveOutcome(outcome);
    })();
  }

  private async drainJob<T>(job: CaptureJob<T>): Promise<void> {
    while (job.drains.size > 0) {
      const drains = [...job.drains];
      await Promise.all(drains);
      for (const drain of drains) job.drains.delete(drain);
    }
  }

  private cancelWaiters(state: CaptureState, error: unknown): void {
    for (const waiter of state.waiters.splice(0)) {
      waiter.removeExternalAbort?.();
      waiter.controller.abort(error);
      waiter.resolveOutcome({ ok: false, error });
      waiter.resolveCompletion();
    }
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
