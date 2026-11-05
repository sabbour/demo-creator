import type { DemoProject } from "./model.js";
import type { ProjectSnapshot } from "./ipc.js";

export const autosaveIpcChannels = {
  queue: "project:autosave-queue",
  flush: "project:autosave-flush",
  state: "project:autosave-state",
  changed: "project:autosave-changed",
  undo: "project:edit-undo",
  redo: "project:edit-redo"
} as const;

export interface AutosaveState {
  status: "saving" | "saved" | "error";
  savedAt: number | null;
  error: string | null;
  version: string | null;
  pending: boolean;
  canUndo: boolean;
  canRedo: boolean;
}

export interface AutosaveResult {
  snapshot: ProjectSnapshot | null;
  state: AutosaveState;
  warnings: string[];
}

export interface ProjectAutosaveApi {
  queueProjectAutosave(project: DemoProject, expectedVersion: string): Promise<AutosaveState>;
  flushProjectAutosave(): Promise<AutosaveResult>;
  getProjectAutosaveState(): Promise<AutosaveState>;
  undoProjectEdit(): Promise<AutosaveResult>;
  redoProjectEdit(): Promise<AutosaveResult>;
  onProjectAutosaveState(listener: (state: AutosaveState) => void): () => void;
}
