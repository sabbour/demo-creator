export interface GuardedDialog {
  showModal(): void;
  close(): void;
  remove(): void;
  addEventListener(type: "close", listener: () => void): void;
}

export class ReferenceBrowserDialogs<T> {
  private readonly active = new Set<object>();
  private readonly overlayOpenings = new Map<object, Promise<void>>();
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

  openOverlay(token: object): Promise<void> {
    const pending = this.overlayOpenings.get(token);
    if (pending) {
      this.active.add(token);
      return pending;
    }
    this.active.add(token);
    const opening = new Promise<void>((resolve, reject) => {
      this.enqueue(async () => {
        await this.options.waitForOpening();
        if (!this.active.has(token)) return;
        if (!this.held) this.held = await this.options.hide();
      }, () => {
        this.active.delete(token);
        this.scheduleRelease();
      }, resolve, reject);
    });
    this.overlayOpenings.set(token, opening);
    const clear = () => {
      if (this.overlayOpenings.get(token) === opening) this.overlayOpenings.delete(token);
    };
    void opening.then(clear, clear);
    return opening;
  }

  closeOverlay(token: object): void {
    if (!this.active.delete(token)) return;
    this.scheduleRelease();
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

  private enqueue(
    action: () => Promise<void>,
    onFailure?: () => void,
    onSuccess?: () => void,
    onReject?: (error: unknown) => void
  ): void {
    this.queue = this.queue.then(action).catch((error: unknown) => {
      onFailure?.();
      this.options.onError(error);
      onReject?.(error);
      return;
    }).then(() => {
      onSuccess?.();
    });
  }
}
