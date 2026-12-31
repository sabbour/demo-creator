export function deterministicCaptureTargetFailure(error: unknown): boolean {
  return error instanceof Error && /numbered browser element|observed browser (?:element|frame)|element is not visible|match(?:es|ed) a hidden element|must match exactly one visible|selector matches \d+ elements|selector matches in frames|page changed while the component was captured|selected browser region changed/u.test(error.message);
}

export class CaptureTargetFailures {
  private readonly failures = new Map<string, { state: string; message: string }>();

  async run<T>(key: string, state: () => string | Promise<string>, operation: () => Promise<T>): Promise<T> {
    const observed = state();
    const current = observed instanceof Promise ? await observed : observed;
    const previous = this.failures.get(key);
    if (previous?.state === current) throw new Error(previous.message);
    try {
      const result = await operation();
      this.failures.delete(key);
      return result;
    } catch (error) {
      if (deterministicCaptureTargetFailure(error)) {
        if (this.failures.size >= 64) this.failures.delete(this.failures.keys().next().value!);
        this.failures.set(key, { state: current, message: (error as Error).message });
      } else {
        this.failures.delete(key);
      }
      throw error;
    }
  }
}
