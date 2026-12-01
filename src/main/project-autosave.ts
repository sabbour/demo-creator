import type { AutosaveResult, AutosaveState } from "../shared/autosave.js";
import type { DemoProject } from "../shared/model.js";
import { validateProject } from "../shared/validation.js";
import {
  ExternalProjectEditError, type OpenProjectContext, type ProjectSnapshot,
  type ProjectStore, type ProjectStoreChange
} from "./project-store.js";

export interface AutosaveClock {
  now(): number;
  setTimeout(callback: () => void, milliseconds: number): unknown;
  clearTimeout(timer: unknown): void;
}

const clock: AutosaveClock = {
  now: Date.now,
  setTimeout: (callback, milliseconds) => setTimeout(callback, milliseconds),
  clearTimeout: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>)
};

type Store = Pick<ProjectStore, "save" | "getOpenProjectContext" | "hasOpenProject" |
  "assertCurrentVersion" | "onDidChange" | "retainHistoryFiles">;

export class ProjectAutosave {
  private state: AutosaveState = {
    status: "saved", savedAt: null, error: null, version: null,
    pending: false, canUndo: false, canRedo: false
  };
  private readonly listeners = new Set<(state: AutosaveState) => void>();
  private readonly unsubscribe: () => void;
  private pending: DemoProject | undefined;
  private timer: unknown;
  private running: Promise<AutosaveResult> | undefined;
  private ownSave = false;
  private navigating: number | undefined;
  private filePath: string | undefined;
  private acceptedVersions = new Set<string>();
  private history: DemoProject[] = [];
  private cursor = -1;
  private warnings: string[] = [];
  private blocked = false;
  private invalidDraft: Error | undefined;
  private readonly debounceMs: number;
  private readonly historyLimit: number;

  constructor(
    private readonly store: Store,
    private readonly options: {
      clock?: AutosaveClock;
      debounceMs?: number;
      historyLimit?: number;
      beforeSave?: () => Promise<void>;
      onSaved?: () => Promise<string[] | void> | string[] | void;
    } = {}
  ) {
    this.debounceMs = options.debounceMs ?? 800;
    this.historyLimit = Math.max(2, options.historyLimit ?? 50);
    this.unsubscribe = store.onDidChange((change) => this.projectChanged(change));
    store.retainHistoryFiles(() => this.history);
    if (store.hasOpenProject()) this.reset(store.getOpenProjectContext());
  }

  getState(): AutosaveState { return structuredClone(this.state); }

  onState(listener: (state: AutosaveState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  queue(value: unknown, expectedVersion: string): AutosaveState {
    if (this.navigating !== undefined) throw new Error("Wait for Undo or Redo to finish.");
    const current = this.store.getOpenProjectContext();
    if (this.filePath !== current.filePath ||
        (!this.acceptedVersions.has(expectedVersion) && expectedVersion !== current.version)) {
      const error = new ExternalProjectEditError();
      this.rejectDraft(error);
      throw error;
    }
    let project: DemoProject;
    try {
      project = validateProject(value);
      if (project.id !== current.project.id) throw new Error("The project ID cannot change during automatic saving.");
    } catch (error) {
      this.rejectDraft(error instanceof Error ? error : new Error(String(error)));
      throw error;
    }
    this.invalidDraft = undefined;
    if (expectedVersion === current.version) this.acceptedVersions = new Set([current.version]);
    this.pending = structuredClone(project);
    this.blocked = false;
    this.acceptedVersions.add(current.version);
    this.setState({ status: "saving", error: null, pending: true });
    this.cancelTimer();
    this.timer = this.time.setTimeout(() => {
      this.timer = undefined;
      void this.flush().catch(() => undefined);
    }, this.debounceMs);
    return this.getState();
  }

  async flush(): Promise<AutosaveResult> {
    this.cancelTimer();
    if (this.running) return this.running;
    if (this.invalidDraft) throw this.invalidDraft;
    if (!this.pending) return this.result();
    const operation = this.drain();
    this.running = operation;
    try { return await operation; }
    finally { this.running = undefined; }
  }

  async undo(): Promise<AutosaveResult> { return this.navigate(-1); }
  async redo(): Promise<AutosaveResult> { return this.navigate(1); }

  discardPending(): void {
    this.cancelTimer();
    this.pending = undefined;
    this.blocked = false;
    this.invalidDraft = undefined;
    this.setState({ pending: false, status: "saved", error: null });
  }

  async discardAfterCurrentSave(): Promise<void> {
    this.cancelTimer();
    this.pending = undefined;
    await this.running?.catch(() => undefined);
    this.discardPending();
  }

  dispose(): void {
    this.cancelTimer();
    this.unsubscribe();
    this.listeners.clear();
    this.store.retainHistoryFiles(() => []);
  }

  private get time(): AutosaveClock { return this.options.clock ?? clock; }

  private async drain(): Promise<AutosaveResult> {
    while (this.pending) {
      if (this.blocked) throw new ExternalProjectEditError();
      const project = this.pending;
      this.pending = undefined;
      const context = this.store.getOpenProjectContext();
      this.setState({ status: "saving", error: null, pending: true });
      try {
        await this.saveWithRetry(project, context.version, context.filePath);
      } catch (error) {
        // Never replace a newer editor snapshot with an older failed write.
        this.pending ??= project;
        this.blocked = error instanceof ExternalProjectEditError;
        this.setState({ status: "error", error: errorMessage(error), pending: true });
        throw error;
      }
    }
    if (this.invalidDraft) throw this.invalidDraft;
    this.setState({ status: "saved", error: null, pending: false });
    return this.result();
  }

  private async saveWithRetry(project: DemoProject, version: string, filePath: string): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      try {
        await this.options.beforeSave?.();
        if (this.store.getOpenProjectContext().filePath !== filePath) throw new ExternalProjectEditError();
        // Identical drafts do not create an extra revision or invalidate chat.
        if (sameProject(project, this.store.getOpenProjectContext().project)) {
          await this.store.assertCurrentVersion(version);
          return;
        }
        this.ownSave = true;
        const saved = await this.store.save(project, version);
        this.warnings.push(...saved.warnings);
        try {
          const warnings = await this.options.onSaved?.();
          if (warnings) this.warnings.push(...warnings);
        } catch {
          this.warnings.push("The project was saved, but its recent-project information could not be updated.");
        }
        return;
      } catch (error) {
        this.ownSave = false;
        if (attempt >= 3 || !isTransient(error)) throw error;
        await new Promise<void>((resolve) => this.time.setTimeout(resolve, [250, 750, 1500][attempt]!));
      } finally {
        this.ownSave = false;
      }
    }
  }

  private async navigate(direction: -1 | 1): Promise<AutosaveResult> {
    await this.flush();
    if (this.navigating !== undefined) throw new Error("Wait for Undo or Redo to finish.");
    const target = this.cursor + direction;
    const project = this.history[target];
    if (!project) throw new Error(direction < 0 ? "Undo is not available." : "Redo is not available.");
    this.navigating = target;
    this.setState({ status: "saving", error: null, pending: true });
    try {
      const context = this.store.getOpenProjectContext();
      await this.saveWithRetry(project, context.version, context.filePath);
      this.setState({ status: "saved", pending: false, error: null });
      return this.result();
    } catch (error) {
      this.setState({ status: "error", pending: false, error: errorMessage(error) });
      throw error;
    } finally { this.navigating = undefined; }
  }

  private projectChanged(change: ProjectStoreChange): void {
    if (change.kind === "closed") {
      this.discardPending();
      this.history = [];
      this.cursor = -1;
      this.filePath = undefined;
      this.acceptedVersions.clear();
      this.setState({ version: null, savedAt: null });
      return;
    }
    const context = change.context;
    if (change.kind === "opened" || context.filePath !== this.filePath ||
        (change.kind === "saved" && change.packDependenciesChanged)) {
      this.reset(context);
      return;
    }
    if (this.navigating !== undefined) {
      this.cursor = this.navigating;
    } else {
      const existing = this.history.map((project) => sameProject(project, context.project)).lastIndexOf(true);
      if (existing >= 0) this.cursor = existing;
      else {
        this.history.splice(this.cursor + 1);
        this.history.push(structuredClone(context.project));
        if (this.history.length > this.historyLimit) this.history.shift();
        this.cursor = this.history.length - 1;
      }
    }
    if (!this.ownSave) {
      this.acceptedVersions.clear();
      if (this.pending) this.blocked = true;
    }
    this.acceptedVersions.add(context.version);
    // Keep stale versions only within the autosave lineage, never across a
    // guarded proposal, reload, or project switch.
    while (this.acceptedVersions.size > this.historyLimit) {
      this.acceptedVersions.delete(this.acceptedVersions.values().next().value!);
    }
    this.setState({
      version: context.version, savedAt: this.time.now(),
      ...(this.invalidDraft ? { status: "error", error: this.invalidDraft.message, pending: true } :
        this.blocked ? { status: "error", error: new ExternalProjectEditError().message, pending: true } :
        { status: this.pending ? "saving" : "saved", error: null, pending: Boolean(this.pending) })
    });
  }

  private reset(context: OpenProjectContext): void {
    this.cancelTimer();
    this.pending = undefined;
    this.blocked = false;
    this.invalidDraft = undefined;
    this.filePath = context.filePath;
    this.history = [structuredClone(context.project)];
    this.cursor = 0;
    this.acceptedVersions = new Set([context.version]);
    this.setState({ status: "saved", savedAt: this.time.now(), error: null, version: context.version, pending: false });
  }

  private result(): AutosaveResult {
    const snapshot: ProjectSnapshot | null = this.store.hasOpenProject()
      ? (() => { const { project, version } = this.store.getOpenProjectContext(); return { project, version }; })()
      : null;
    const warnings = this.warnings;
    this.warnings = [];
    return { snapshot, state: this.getState(), warnings };
  }

  private setState(patch: Partial<AutosaveState>): void {
    this.state = {
      ...this.state, ...patch,
      canUndo: this.cursor > 0 || Boolean(this.pending && this.history[this.cursor] &&
        !sameProject(this.pending, this.history[this.cursor]!)),
      canRedo: this.cursor >= 0 && this.cursor < this.history.length - 1
    };
    for (const listener of this.listeners) {
      try { listener(this.getState()); } catch { /* state observers are read-only */ }
    }
  }

  private cancelTimer(): void {
    if (this.timer !== undefined) this.time.clearTimeout(this.timer);
    this.timer = undefined;
  }

  private rejectDraft(error: Error): void {
    this.invalidDraft = error;
    this.pending = undefined;
    this.cancelTimer();
    this.setState({ status: "error", error: error.message, pending: true });
  }
}

function sameProject(left: DemoProject, right: DemoProject): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function isTransient(error: unknown): boolean {
  if (error instanceof ExternalProjectEditError || !error || typeof error !== "object" || !("code" in error)) return false;
  return ["EBUSY", "EPERM", "EACCES", "EIO", "EMFILE", "ENFILE", "ETIMEDOUT"].includes(String(error.code));
}

function errorMessage(error: unknown): string { return error instanceof Error ? error.message : String(error); }
