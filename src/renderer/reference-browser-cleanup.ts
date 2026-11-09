import type { ReferenceBrowserCloseResult } from "../shared/reference-browser.js";

export class ReferenceBrowserCleanup {
  private readonly pending = new Set<string>();
  private readonly running = new Set<string>();
  private readonly confirmed = new Set<string>();

  remember(browserId: string): void {
    if (!this.confirmed.has(browserId)) this.pending.add(browserId);
  }

  complete(browserId: string, result: ReferenceBrowserCloseResult): void {
    if (result.kind === "closed") {
      this.pending.delete(browserId);
      this.confirmed.add(browserId);
    } else if (!this.confirmed.has(browserId)) {
      this.pending.add(browserId);
    }
  }

  get first(): string | undefined {
    return this.pending.values().next().value;
  }

  get size(): number {
    return this.pending.size;
  }

  has(browserId: string): boolean {
    return this.pending.has(browserId);
  }

  activate(browserId: string): void {
    this.pending.delete(browserId);
  }

  async retry(
    browserId: string,
    close: (browserId: string) => Promise<ReferenceBrowserCloseResult>
  ): Promise<void> {
    if (!this.pending.has(browserId) || this.running.has(browserId)) return;
    this.running.add(browserId);
    try {
      this.complete(browserId, await close(browserId));
    } finally {
      this.running.delete(browserId);
    }
  }
}
