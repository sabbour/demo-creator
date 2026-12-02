import { randomUUID } from "node:crypto";
import type {
  DirectorDecisionAction,
  DirectorDecisionRecord,
  DirectorDecisionState,
} from "../shared/director-decisions.js";

export interface ProjectQuestionOption {
  id: string;
  label: string;
  description?: string;
  tone?: "positive" | "negative" | "neutral";
  requiresConfirmation?: boolean;
}

export interface AskProjectQuestionInput {
  questionId?: string;
  projectId: string;
  projectLabel: string;
  editionId?: string;
  taskId?: string | null;
  routeKey?: string;
  question: string;
  reason: string;
  options: ProjectQuestionOption[];
  timeoutMs?: number;
}

export type ProjectQuestionResolution =
  | {
      answered: true;
      optionId: string;
      label: string;
    }
  | {
      answered: false;
      state: "stale" | "timed-out" | "cancelled" | "failed";
      reason: string;
    };

export interface ProjectQuestionRecord {
  questionId: string;
  projectId: string;
  projectLabel: string;
  editionId?: string;
  taskId?: string | null;
  routeKey: string;
  question: string;
  reason: string;
  options: ProjectQuestionOption[];
  state: DirectorDecisionState;
  revision: number;
  createdAt: string;
  updatedAt: string;
  selectedOptionId?: string;
  redactedOutcome?: string;
  errorMessage?: string;
}

interface InternalQuestionEntry {
  record: ProjectQuestionRecord;
  settling: boolean;
  settle: (resolution: ProjectQuestionResolution) => void;
  cleanup: () => void;
}

export class ProjectQuestionProducer {
  private readonly questions = new Map<string, InternalQuestionEntry>();
  private readonly now: () => number;
  private readonly onChanged: (() => void) | undefined;

  constructor(options: { now?: () => number; onChanged?: () => void } = {}) {
    this.now = options.now ?? (() => Date.now());
    this.onChanged = options.onChanged;
  }

  askQuestion(
    input: AskProjectQuestionInput,
    signal?: AbortSignal,
  ): { questionId: string; result: Promise<ProjectQuestionResolution> } {
    if (!input.projectId.trim()) {
      throw new Error("Project ID is required for a Project question.");
    }
    if (!input.question.trim()) {
      throw new Error("Question text is required.");
    }
    if (input.options.length < 2 || input.options.length > 6) {
      throw new Error("A Project question must offer between 2 and 6 options.");
    }
    const questionId = input.questionId?.trim() || randomUUID();
    if (this.questions.has(questionId)) {
      throw new Error("A Project question with this ID already exists.");
    }
    const timestamp = new Date(this.now()).toISOString();
    const record: ProjectQuestionRecord = {
      questionId,
      projectId: input.projectId,
      projectLabel: input.projectLabel.trim() || input.projectId,
      ...(input.editionId ? { editionId: input.editionId } : {}),
      ...(input.taskId !== undefined ? { taskId: input.taskId } : {}),
      routeKey: input.routeKey ?? (input.taskId
        ? `project:${input.projectId}:task:${input.taskId}`
        : `project:${input.projectId}`),
      question: input.question.trim(),
      reason: input.reason.trim(),
      options: input.options.map((opt) => ({ ...opt })),
      state: "pending",
      revision: 1,
      createdAt: timestamp,
      updatedAt: timestamp,
    };

    if (signal?.aborted) {
      record.state = "cancelled";
      record.redactedOutcome = "Cancelled";
      this.questions.set(questionId, {
        record,
        settling: false,
        settle: () => undefined,
        cleanup: () => undefined,
      });
      this.onChanged?.();
      return {
        questionId,
        result: Promise.resolve({
          answered: false,
          state: "cancelled",
          reason: "The request ended before the question was answered.",
        }),
      };
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    let settled = false;
    const result = new Promise<ProjectQuestionResolution>((resolve) => {
      const cleanup = () => {
        if (timer) {
          clearTimeout(timer);
          timer = undefined;
        }
        signal?.removeEventListener("abort", onAbort);
      };
      const settle = (resolution: ProjectQuestionResolution) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(resolution);
      };
      const onAbort = () => {
        this.transitionNonPending(questionId, "cancelled", "Cancelled");
      };
      if (input.timeoutMs && input.timeoutMs > 0 && Number.isFinite(input.timeoutMs)) {
        timer = setTimeout(() => {
          this.transitionNonPending(questionId, "timed-out", "Timed out");
        }, input.timeoutMs);
      }
      signal?.addEventListener("abort", onAbort, { once: true });
      this.questions.set(questionId, {
        record,
        settling: false,
        settle,
        cleanup,
      });
      this.onChanged?.();
    });

    return { questionId, result };
  }

  answerQuestion(request: {
    questionId: string;
    projectId: string;
    expectedRevision: number;
    optionId: string;
  }): ProjectQuestionRecord {
    const entry = this.questions.get(request.questionId);
    if (!entry) {
      throw new Error("The Project question was not found.");
    }
    if (entry.record.projectId !== request.projectId) {
      throw new Error("The Project question belongs to another Project.");
    }
    if (entry.settling || entry.record.state !== "pending") {
      throw new Error(`The Project question is already ${entry.record.state}.`);
    }
    if (entry.record.revision !== request.expectedRevision) {
      throw new Error("The Project question changed. Refresh and try again.");
    }
    const option = entry.record.options.find((item) => item.id === request.optionId);
    if (!option) {
      throw new Error("The selected answer option is not valid for this question.");
    }

    entry.settling = true;
    const updatedAt = new Date(this.now()).toISOString();
    entry.record = {
      ...entry.record,
      state: "answered",
      revision: entry.record.revision + 1,
      updatedAt,
      selectedOptionId: option.id,
      redactedOutcome: `Answered: ${option.label}`,
    };
    entry.settling = false;
    entry.settle({
      answered: true,
      optionId: option.id,
      label: option.label,
    });
    this.onChanged?.();
    return structuredClone(entry.record);
  }

  cancelQuestion(questionId: string, reason = "Cancelled"): ProjectQuestionRecord | null {
    return this.transitionNonPending(questionId, "cancelled", reason);
  }

  markStale(questionId: string, reason = "Stale"): ProjectQuestionRecord | null {
    return this.transitionNonPending(questionId, "stale", reason);
  }

  closeProject(projectId: string): void {
    for (const [questionId, entry] of this.questions.entries()) {
      if (entry.record.projectId === projectId && entry.record.state === "pending") {
        this.transitionNonPending(questionId, "cancelled", "Project closed");
      }
    }
  }

  listDecisions(): DirectorDecisionRecord[] {
    return [...this.questions.values()].map(({ record }) => toDecisionRecord(record));
  }

  getDecision(questionId: string): DirectorDecisionRecord | null {
    const entry = this.questions.get(questionId);
    return entry ? toDecisionRecord(entry.record) : null;
  }

  private transitionNonPending(
    questionId: string,
    state: "stale" | "timed-out" | "cancelled" | "failed",
    redactedOutcome: string,
  ): ProjectQuestionRecord | null {
    const entry = this.questions.get(questionId);
    if (!entry || entry.settling || entry.record.state !== "pending") return null;
    entry.settling = true;
    entry.record = {
      ...entry.record,
      state,
      revision: entry.record.revision + 1,
      updatedAt: new Date(this.now()).toISOString(),
      redactedOutcome,
    };
    entry.settling = false;
    entry.settle({
      answered: false,
      state,
      reason: redactedOutcome,
    });
    this.onChanged?.();
    return structuredClone(entry.record);
  }
}

function toDecisionRecord(record: ProjectQuestionRecord): DirectorDecisionRecord {
  const pending = record.state === "pending";
  const actions: DirectorDecisionAction[] = pending
    ? record.options.map((opt) => ({
        id: opt.id,
        label: opt.label,
        ...(opt.description ? { description: opt.description } : {}),
        ...(opt.tone ? { tone: opt.tone } : {}),
        ...(opt.requiresConfirmation ? { requiresConfirmation: opt.requiresConfirmation } : {}),
      }))
    : [];
  return {
    id: `project-question:${record.questionId}`,
    sourceKind: "project-question",
    sourceId: record.questionId,
    owner: {
      id: record.projectId,
      kind: "project",
      label: record.projectLabel,
      routeKey: record.routeKey,
      ...(record.taskId !== undefined ? { taskId: record.taskId } : {}),
    },
    question: record.question,
    reason: record.reason,
    actions,
    state: record.state,
    revision: record.revision,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    actionable: pending,
    ...(record.redactedOutcome ? { redactedOutcome: record.redactedOutcome } : {}),
    ...(record.selectedOptionId ? { selectedActionId: record.selectedOptionId } : {}),
    ...(record.errorMessage ? { errorMessage: record.errorMessage } : {}),
  };
}

export type ProjectStoreQuestionChange =
  | { kind: "opened" | "saved"; context: { project: { id: string } } }
  | { kind: "closed" };

export interface ProjectStoreQuestionLifecycleSource {
  hasOpenProject(): boolean;
  getOpenProjectContext(): { project: { id: string } };
  onDidChange(listener: (change: ProjectStoreQuestionChange) => void): () => void;
}

export function bindProjectQuestionsToProjectStore(
  projectStore: ProjectStoreQuestionLifecycleSource,
  projectQuestions: ProjectQuestionProducer,
): () => void {
  let activeProjectId = projectStore.hasOpenProject()
    ? projectStore.getOpenProjectContext().project.id
    : null;
  return projectStore.onDidChange((change) => {
    if (change.kind === "closed") {
      if (activeProjectId) {
        projectQuestions.closeProject(activeProjectId);
        activeProjectId = null;
      }
      return;
    }
    const nextProjectId = change.context.project.id;
    if (activeProjectId && activeProjectId !== nextProjectId) {
      projectQuestions.closeProject(activeProjectId);
    }
    activeProjectId = nextProjectId;
  });
}
