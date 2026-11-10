export interface GuardedDialog {
  showModal(): void;
  close(): void;
  remove(): void;
  addEventListener(type: "close", listener: () => void): void;
}

export class ReferenceBrowserDialogs<T> {
  private readonly active = new Set<GuardedDialog>();
  private held: T | null = null;
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly options: {
    waitForOpening(): Promise<void>;
    hide(): Promise<T | null>;
    release(held: T): Promise<void>;
    onError(error: unknown): void;
  }) {}

  get busy(): boolean {
    return this.active.size > 0 || this.held !== null;
  }

  guard(dialog: GuardedDialog, onShowFailure?: () => void): void {
    const show = dialog.showModal.bind(dialog);
    const close = dialog.close.bind(dialog);
    const remove = dialog.remove.bind(dialog);
    const cancel = () => {
      this.active.delete(dialog);
      this.scheduleRelease();
    };
    dialog.addEventListener("close", cancel);
    const guardedShow = () => {
      if (this.active.has(dialog)) return;
      this.active.add(dialog);
      this.enqueue(async () => {
        await this.options.waitForOpening();
        if (!this.active.has(dialog)) return;
        if (!this.held) this.held = await this.options.hide();
        if (this.active.has(dialog)) show();
        else await this.releaseIfIdle();
      }, () => {
        this.active.delete(dialog);
        this.scheduleRelease();
        onShowFailure?.();
      });
    };
    Object.defineProperties(dialog, {
      showModal: { configurable: true, value: guardedShow },
      close: { configurable: true, value: () => { cancel(); close(); } },
      remove: { configurable: true, value: () => { cancel(); remove(); } }
    });
  }

  private scheduleRelease(): void {
    this.enqueue(() => this.releaseIfIdle());
  }

  private async releaseIfIdle(): Promise<void> {
    if (this.active.size || !this.held) return;
    const held = this.held;
    await this.options.release(held);
    if (this.held === held) this.held = null;
  }

  private enqueue(action: () => Promise<void>, onFailure?: () => void): void {
    this.queue = this.queue.then(action).catch((error: unknown) => {
      onFailure?.();
      this.options.onError(error);
    });
  }
}
