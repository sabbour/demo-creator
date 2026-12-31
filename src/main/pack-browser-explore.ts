import type { Tool } from "@microsoft/copilot-sdk";
import {
  validatePackActionRiskResponse,
  type BrowserAgentControl,
  type BrowserElementObservation,
  type BrowserElementSnapshot,
  type PackBrowserActionRiskVerdict,
} from "./browser-agent-control.js";
import type {
  DecisionAnswer,
  DecisionQuestion,
  DecisionResponse,
  FoundryDecisionClient,
} from "./foundry-decision-client.js";

export const packBrowserExploreLimits = Object.freeze({
  totalMs: 15_000,
  steps: 8,
  decisionMs: 2_000,
  waitMs: 500,
  minimumConfidence: 0.65,
});

export const packBrowserOperations = [
  "CLICK",
  "TYPE_TEXT",
  "SELECT",
  "SCROLL_UP",
  "SCROLL_DOWN",
  "WAIT",
  "DONE",
  "BLOCKED",
] as const;

export type PackBrowserOperation = typeof packBrowserOperations[number];

export type PackBrowserExploreStopReason =
  | "done"
  | "blocked"
  | "low-confidence"
  | "error"
  | "timeout"
  | "step-limit"
  | "cancelled";

export interface PackBrowserExploreResult {
  observations: BrowserElementSnapshot[];
  decisions: DecisionResponse[];
  steps: number;
  acted: boolean;
  stopped: PackBrowserExploreStopReason;
  message: string;
  packCompletion: false;
}

function compactEvidenceDetail(
  id: string,
  snapshot: BrowserElementSnapshot,
): string {
  const detail = {
    evidenceId: id,
    page: {
      revision: snapshot.revision,
      documentKey: snapshot.documentKey,
      pageReady: snapshot.pageReady,
    },
    elements: snapshot.elements.slice(0, 80).map((element) => ({
      id: element.id,
      role: element.role,
      text: element.text.slice(0, 120),
      type: element.targetType,
    })),
  };
  while (JSON.stringify(detail).length > 12_000 && detail.elements.length) {
    detail.elements.pop();
  }
  return JSON.stringify(detail);
}

export interface PackBrowserExploreSummary {
  steps: number;
  acted: boolean;
  stopped: PackBrowserExploreStopReason;
  summary: string;
  packCompletion: false;
  page: {
    revision: number;
    documentKey: string;
    pageReady: boolean;
  } | null;
  evidence: Array<{
    id: string;
    documentKey: string;
    revision: number;
    elementIds: string[];
  }>;
  continuation: {
    available: boolean;
    reason: "step-limit" | null;
  };
}

export interface PackBrowserExploreMetrics {
  driver: "standard" | "decision-1" | "custom";
  modelId: string;
  stopped: PackBrowserExploreStopReason;
  steps: number;
  providerCalls: number;
  inputTokens: number | null;
  outputTokens: number | null;
  resultChars: number;
  fallbackReason: string | null;
  toolCallId: string | null;
}

export interface PackBrowserExploreOptions {
  goal: string;
  control: {
    captureBrowserElementSnapshot: BrowserAgentControl["captureBrowserElementSnapshot"];
    executeBrowserElementAction: (
      snapshot: BrowserElementSnapshot,
      action:
        | { operation: "CLICK"; targetId: string }
        | { operation: "TYPE_TEXT"; targetId: string; text: string }
        | { operation: "SELECT"; targetId: string },
      expectedOwner?: Parameters<BrowserAgentControl["executeBrowserElementAction"]>[2],
      options?: {
        signal?: AbortSignal;
        isExpired?: () => boolean;
        onApprovalWait?: { start(): void; end(): void };
        remainingDeadlineMs?: () => number;
        riskVerdict?: PackBrowserActionRiskVerdict;
      },
    ) => Promise<string>;
  };
  client: Pick<FoundryDecisionClient, "decide"> & { custom?: boolean };
  generateText(goal: string, snapshot: BrowserElementSnapshot, signal: AbortSignal): Promise<string>;
  signal?: AbortSignal;
  mode?: "shadow" | "active";
  now?: () => number;
  sleep?: (milliseconds: number, signal: AbortSignal) => Promise<void>;
  scroll?: (direction: "up" | "down", snapshot: BrowserElementSnapshot, signal: AbortSignal,
    approval?: { start(): void; end(): void }) => Promise<void>;
  quickChecks?: {
    expectedSite?: string;
    pageReady?: boolean;
    rankCandidates?: readonly string[];
  };
}

export interface PackBrowserQuickCheckClient {
  pageReady(state: string, signal?: AbortSignal): Promise<DecisionAnswer>;
  rightSite(state: string, expectedSite: string, signal?: AbortSignal): Promise<DecisionAnswer>;
  actionSucceeded(before: string, after: string, signal?: AbortSignal): Promise<DecisionAnswer>;
  rankCandidates(
    state: string,
    candidates: readonly string[],
    signal?: AbortSignal,
  ): Promise<DecisionAnswer>;
}

function remaining(deadline: number, now: () => number): number {
  return Math.max(0, deadline - now());
}

function choice(answer: DecisionAnswer | undefined): { value: string; confidence: number } | null {
  if (!answer) return null;
  const entries = Object.entries(answer.probabilities)
    .filter((entry): entry is [string, number] =>
      typeof entry[1] === "number" && Number.isFinite(entry[1]));
  entries.sort((a, b) => b[1] - a[1]);
  const selected = answer.choice ?? entries[0]?.[0];
  if (!selected || !entries.length) return null;
  const confidence = answer.probabilities[selected];
  return confidence === undefined
    ? null
    : { value: selected, confidence };
}

interface ExploreActionHistoryEntry {
  step: number;
  operation: PackBrowserOperation;
  targetId?: string;
  targetKey?: string;
  targetText?: string;
  value?: string;
  documentKey: string;
  outcome: string;
}

function snapshotState(
  goal: string,
  snapshot: BrowserElementSnapshot,
  history: readonly ExploreActionHistoryEntry[] = [],
): string {
  return JSON.stringify({
    goal,
    address: snapshot.address,
    title: snapshot.title,
    pageReady: snapshot.pageReady,
    ...(history.length ? { recentActions: history.slice(-5) } : {}),
    elements: snapshot.elements.map((element) => ({
      id: element.id,
      role: element.role,
      text: element.text,
      type: element.targetType,
      ...(element.selectId ? { selectId: element.selectId } : {}),
      ...(element.optionValue !== undefined ? { value: element.optionValue } : {}),
      ...(element.selected ? { selected: true } : {}),
      ...(element.current ? { current: element.current } : {}),
      ...(element.pressed ? { pressed: true } : {}),
      ...(element.checked ? { checked: true } : {}),
      ...(element.expanded !== undefined ? { expanded: element.expanded } : {}),
    })),
  });
}

function targetCriteria(ids: readonly string[], label: string): Record<string, string> {
  return Object.fromEntries(ids.map((id) => [id, `${label} ${id}.`]));
}

function stepQuestions(snapshot: BrowserElementSnapshot): Record<string, DecisionQuestion> {
  const clickTargets = snapshot.elements
    .filter((element) => element.targetType === "click")
    .map((element) => element.id);
  const textTargets = snapshot.elements
    .filter((element) => element.targetType === "text")
    .map((element) => element.id);
  const selectTargets = snapshot.elements
    .filter((element) => element.targetType === "option")
    .map((element) => element.id);
  const questions: Record<string, DecisionQuestion> = {
    operation: {
      type: "choice",
      instructions: "Choose the one next browser operation that best advances the goal. Choose DONE only when no further browser observation is useful. BLOCKED means the goal cannot proceed safely.",
      criteria: Object.fromEntries(packBrowserOperations.map((operation) => [
        operation,
        operation === "DONE"
          ? "Exploration has enough evidence for the main model."
          : operation === "BLOCKED"
            ? "The page, permissions, or evidence block progress."
            : `Perform ${operation}.`,
      ])),
    },
  };
  if (clickTargets.length > 1) questions.clickTarget = {
    type: "choice",
    instructions: "If the operation is CLICK, choose the observed element id to click.",
    criteria: targetCriteria(clickTargets, "Observed click element"),
  };
  if (textTargets.length > 1) questions.typeTarget = {
    type: "choice",
    instructions: "If the operation is TYPE_TEXT, choose the observed text field id.",
    criteria: targetCriteria(textTargets, "Observed text element"),
  };
  if (selectTargets.length > 1) questions.selectTarget = {
    type: "choice",
    instructions: "If the operation is SELECT, choose the observed option id.",
    criteria: targetCriteria(selectTargets, "Observed option"),
  };
  questions.risk = {
    type: "choice",
    instructions:
      "Classify whether the operation and target you choose in this same response on the already-approved site are low-risk read-only navigation or require explicit author approval.",
    criteria: {
      low_risk:
        "The chosen operation and target perform ordinary read-only navigation or inspection on the approved site without submitting forms, modifying or selecting data, downloading files, leaving the site, or risking unintended changes.",
      needs_approval:
        "The chosen operation and target submit or modify form, input, or selection state, run scripts or side-effect controls, download files, leave the site, perform sensitive or destructive operations, or have uncertain consequences.",
    },
  };
  return questions;
}

async function boundedSleep(milliseconds: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) throw new Error("The browser request was stopped.");
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, milliseconds);
    const cancel = () => {
      clearTimeout(timer);
      reject(new Error("The browser request was stopped."));
    };
    signal.addEventListener("abort", cancel, { once: true });
    if (signal.aborted) cancel();
  });
}

function stop(
  observations: BrowserElementSnapshot[],
  decisions: DecisionResponse[],
  steps: number,
  acted: boolean,
  stopped: PackBrowserExploreStopReason,
  message: string,
): PackBrowserExploreResult {
  return {
    observations,
    decisions,
    steps,
    acted,
    stopped,
    message,
    packCompletion: false,
  };
}

function isToggleObservation(element: BrowserElementObservation | undefined): boolean {
  if (!element) return false;
  const role = element.role.toLowerCase();
  return element.pressed !== undefined ||
    element.checked !== undefined ||
    element.expanded !== undefined ||
    role === "switch" ||
    role === "checkbox" ||
    role === "radio" ||
    role === "menuitemcheckbox" ||
    role === "menuitemradio";
}

function isRecoverableBrowserReadError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return /(?:stale|covered|page changed|not attached to this browser|no longer open)/iu.test(error.message);
}

function isRecoverableBrowserActionError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return /(?:stale or covered|not attached to this browser|no longer open)/iu.test(error.message);
}

export async function explorePackBrowser(
  options: PackBrowserExploreOptions,
): Promise<PackBrowserExploreResult> {
  const now = options.now ?? Date.now;
  let deadline = now() + packBrowserExploreLimits.totalMs;
  const controller = new AbortController();
  const signals = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
  let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
  let pausedAt: number | null = null;
  const scheduleDeadlineTimer = () => {
    if (deadlineTimer) clearTimeout(deadlineTimer);
    deadlineTimer = undefined;
    const ms = remaining(deadline, now);
    if (ms <= 0) {
      controller.abort(new Error("Browser exploration reached its 15-second deadline."));
      return;
    }
    deadlineTimer = setTimeout(() => {
      controller.abort(new Error("Browser exploration reached its 15-second deadline."));
    }, ms);
  };
  const onApprovalWait = {
    start: () => {
      if (pausedAt !== null) return;
      pausedAt = now();
      if (deadlineTimer) clearTimeout(deadlineTimer);
      deadlineTimer = undefined;
    },
    end: () => {
      if (pausedAt === null) return;
      deadline += Math.max(0, now() - pausedAt);
      pausedAt = null;
      scheduleDeadlineTimer();
    },
  };
  scheduleDeadlineTimer();
  const observations: BrowserElementSnapshot[] = [];
  const decisions: DecisionResponse[] = [];
  const history: ExploreActionHistoryEntry[] = [];
  let acted = false;
  let recoveredStateErrors = 0;

  try {
    for (let step = 0; step < packBrowserExploreLimits.steps; step++) {
      if (options.signal?.aborted) return stop(observations, decisions, step, acted, "cancelled", "The browser request was stopped.");
      if (remaining(deadline, now) <= 0) return stop(observations, decisions, step, acted, "timeout", "Browser exploration reached its 15-second deadline.");
      let snapshot: BrowserElementSnapshot;
      try {
        snapshot = await options.control.captureBrowserElementSnapshot();
      } catch (error) {
        if (!isRecoverableBrowserReadError(error) || recoveredStateErrors++ > 0) throw error;
        continue;
      }
      observations.push(snapshot);
      if (remaining(deadline, now) <= 0 || signals.aborted) {
        return stop(observations, decisions, step, acted, options.signal?.aborted ? "cancelled" : "timeout", "Browser exploration ended before a Decision request.");
      }
      const decisionBudget = Math.min(packBrowserExploreLimits.decisionMs, remaining(deadline, now));
      const beforeDecision = now();
      const questions = stepQuestions(snapshot);
      const custom = options.client.custom === true;
      if (custom) delete questions.risk;
      const decision = await options.client.decide(
        snapshotState(options.goal, snapshot, history),
        questions,
        { signal: signals, timeoutMs: decisionBudget },
      );
      if (signals.aborted || now() - beforeDecision >= decisionBudget ||
          remaining(deadline, now) <= 0) {
        controller.abort();
        return stop(observations, decisions, step + 1, acted, options.signal?.aborted ? "cancelled" : "timeout", "A late Decision reply was discarded.");
      }
      decisions.push(decision);
      const operation = choice(decision.answers.operation);
      if (!operation || (!custom && operation.confidence < packBrowserExploreLimits.minimumConfidence) ||
          !packBrowserOperations.includes(operation.value as PackBrowserOperation)) {
        return stop(observations, decisions, step + 1, acted, "low-confidence", "Decision confidence was too low; the main model resumes.");
      }
      if (operation.value === "BLOCKED") {
        return stop(observations, decisions, step + 1, acted, "blocked", "The browser goal is blocked; the main model resumes.");
      }
      if (operation.value === "DONE") {
        return stop(observations, decisions, step + 1, acted, "done", "Browser exploration ended with evidence. This does not complete the Pack.");
      }
      if ((options.mode ?? "shadow") === "shadow") {
        continue;
      }
      if (remaining(deadline, now) <= 0 || signals.aborted) {
        return stop(observations, decisions, step + 1, acted, "timeout", "Browser exploration expired before acting.");
      }
      if (operation.value === "WAIT") {
        const waitMs = Math.min(packBrowserExploreLimits.waitMs, remaining(deadline, now));
        if (options.sleep) await options.sleep(waitMs, signals);
        else await boundedSleep(waitMs, signals);
        history.push({
          step: step + 1,
          operation: "WAIT",
          documentKey: snapshot.documentKey,
          outcome: "waited",
        });
        acted = true;
        continue;
      }
      if (operation.value === "SCROLL_UP" || operation.value === "SCROLL_DOWN") {
        if (!options.scroll) {
          return stop(observations, decisions, step + 1, acted, "error", "Scrolling is unavailable; the main model resumes.");
        }
        await options.scroll(operation.value === "SCROLL_UP" ? "up" : "down", snapshot, signals, custom ? onApprovalWait : undefined);
        history.push({
          step: step + 1,
          operation: operation.value,
          documentKey: snapshot.documentKey,
          outcome: "scrolled",
        });
        acted = true;
        continue;
      }
      const targetType = operation.value === "CLICK"
        ? "click"
        : operation.value === "TYPE_TEXT"
          ? "text"
          : "option";
      const targetIds = snapshot.elements.filter((element) =>
        element.targetType === targetType).map((element) => element.id);
      const questionName = operation.value === "CLICK"
        ? "clickTarget"
        : operation.value === "TYPE_TEXT"
          ? "typeTarget"
          : "selectTarget";
      const target = targetIds.length === 1
        ? { value: targetIds[0]!, confidence: 1 }
        : choice(decision.answers[questionName]);
      if (!target || (!custom && target.confidence < packBrowserExploreLimits.minimumConfidence) ||
          target.value === "NONE") {
        return stop(observations, decisions, step + 1, acted, "low-confidence", "The selected target was uncertain; the main model resumes.");
      }
      let text: string | undefined;
      if (operation.value === "TYPE_TEXT") {
        text = await options.generateText(options.goal, snapshot, signals);
        if (signals.aborted || remaining(deadline, now) <= 0) {
          controller.abort();
          return stop(observations, decisions, step + 1, acted, "timeout", "Late text generation was discarded.");
        }
        if (!text.trim() || text.length > 4_000) {
          return stop(observations, decisions, step + 1, acted, "low-confidence", "Generated text was not usable.");
        }
      }
      if (signals.aborted || remaining(deadline, now) <= 0) {
        return stop(observations, decisions, step + 1, acted, "timeout", "Browser exploration expired before acting.");
      }
      const targetElement = snapshot.elements.find((element) => element.id === target.value);
      const lastAction = history.at(-1);
      const repeatedSameState = Boolean(
        lastAction &&
        lastAction.operation === operation.value &&
        lastAction.targetId === target.value &&
        lastAction.value === text &&
        lastAction.documentKey === snapshot.documentKey,
      );
      if (repeatedSameState) {
        return stop(
          observations,
          decisions,
          step + 1,
          acted,
          "blocked",
          "Browser exploration made no progress because the page state did not change after the previous action; the main model resumes.",
        );
      }
      const targetAlreadySelected = Boolean(
        !isToggleObservation(targetElement) &&
        (targetElement?.selected || targetElement?.current),
      );
      const currentTargetKey = targetElement?.elementKey ?? target.value;
      if (operation.value === "CLICK" && targetAlreadySelected && lastAction &&
          lastAction.operation === "CLICK" &&
          lastAction.targetKey === currentTargetKey &&
          lastAction.targetText === (targetElement?.text ?? "")) {
        return stop(
          observations,
          decisions,
          step + 1,
          acted,
          "blocked",
          "Browser exploration stopped because the target is already selected or active; the main model resumes.",
        );
      }
      let actionOutcome: string;
      const riskVerdict: PackBrowserActionRiskVerdict = custom
        ? { verdict: "ask", reason: "The custom Browser model suggested this action.", diagnosticReason: "custom-driver" }
        : validatePackActionRiskResponse(decision);
      try {
        actionOutcome = await options.control.executeBrowserElementAction(
          snapshot,
          operation.value === "TYPE_TEXT"
            ? { operation: "TYPE_TEXT", targetId: target.value, text: text! }
            : operation.value === "SELECT"
              ? { operation: "SELECT", targetId: target.value }
              : { operation: "CLICK", targetId: target.value },
          undefined,
          {
            signal: signals,
            isExpired: () => remaining(deadline, () => (pausedAt !== null ? pausedAt : now())) <= 0,
            onApprovalWait,
            remainingDeadlineMs: () => remaining(deadline, () => (pausedAt !== null ? pausedAt : now())),
            riskVerdict,
          },
        );
      } catch (error) {
        if (options.signal?.aborted) {
          return stop(observations, decisions, step + 1, acted, "cancelled", "The browser request was stopped.");
        }
        if (signals.aborted || remaining(deadline, now) <= 0) {
          return stop(observations, decisions, step + 1, acted, "timeout", "Browser exploration reached its 15-second deadline.");
        }
        if (!isRecoverableBrowserActionError(error) || recoveredStateErrors++ > 0) throw error;
        continue;
      }
      history.push({
        step: step + 1,
        operation: operation.value as PackBrowserOperation,
        targetId: target.value,
        targetKey: currentTargetKey,
        ...(targetElement?.text ? { targetText: targetElement.text } : {}),
        ...(text !== undefined ? { value: text } : {}),
        documentKey: snapshot.documentKey,
        outcome: actionOutcome,
      });
      acted = true;
      if (options.signal?.aborted) {
        return stop(observations, decisions, step + 1, acted, "cancelled", "The browser request was stopped.");
      }
      if (signals.aborted || remaining(deadline, now) <= 0) {
        return stop(observations, decisions, step + 1, acted, "timeout", "Browser exploration reached its 15-second deadline.");
      }
    }
    return stop(observations, decisions, packBrowserExploreLimits.steps, acted, "step-limit", "Browser exploration reached its eight-step limit.");
  } catch (error) {
    if (options.signal?.aborted) {
      return stop(observations, decisions, Math.max(0, decisions.length), acted, "cancelled", "The browser request was stopped.");
    }
    return stop(
      observations,
      decisions,
      Math.max(0, decisions.length),
      acted,
      "error",
      error instanceof Error ? error.message : "Browser exploration failed.",
    );
  } finally {
    clearTimeout(deadlineTimer);
    controller.abort();
  }
}

export function createPackBrowserQuickChecks(
  client: Pick<FoundryDecisionClient, "decide">,
): PackBrowserQuickCheckClient {
  const one = async (
    state: string,
    name: string,
    question: DecisionQuestion,
    signal?: AbortSignal,
  ) => {
    const response = await client.decide(state, { [name]: question }, {
      ...(signal ? { signal } : {}),
      timeoutMs: packBrowserExploreLimits.decisionMs,
    });
    const answer = response.answers[name];
    if (!answer) throw new Error("The Decision check returned no answer.");
    return answer;
  };
  return {
    pageReady: (state, signal) => one(state, "ready", {
      type: "noul",
      instructions: "Decide whether this page is ready for the next browser action.",
    }, signal),
    rightSite: (state, expectedSite, signal) => one(
      `${state}\nExpected site: ${expectedSite}`,
      "rightSite",
      {
        type: "noul",
        instructions: "Decide whether the page is on the expected site.",
      },
      signal,
    ),
    actionSucceeded: (before, after, signal) => one(
      `Before:\n${before}\nAfter:\n${after}`,
      "succeeded",
      {
        type: "noul",
        instructions: "Decide whether the browser action changed the page as intended.",
      },
      signal,
    ),
    rankCandidates: (state, candidates, signal) => {
      if (candidates.length < 2) {
        return Promise.reject(new Error("At least two candidates are required to rank."));
      }
      return one(
        `${state}\nCandidates: ${candidates.map((id) => `[${id}]`).join(", ")}`,
        "rank",
        {
          type: "choice",
          instructions: "Choose the candidate that best supports the goal.",
          criteria: Object.fromEntries(candidates.map((id) => [id, `Candidate ${id}.`])),
        },
        signal,
      );
    },
  };
}

export function extractGoalText(goal: string): string | null {
  const matches = [...goal.matchAll(/(?:"([^"\r\n]{1,400})"|'([^'\r\n]{1,400})')/gu)]
    .map((match) => (match[1] ?? match[2] ?? "").trim())
    .filter(Boolean);
  return matches.length === 1 ? matches[0]! : null;
}

export function buildBrowserExploreTool(
  options: Omit<PackBrowserExploreOptions, "goal" | "signal" | "client"> & {
    client?: PackBrowserExploreOptions["client"];
    resolveClient?: () => Promise<{
      client: PackBrowserExploreOptions["client"];
      signal?: AbortSignal;
      modelId: string;
      mode?: "shadow" | "active";
    } | null>;
    signal?: () => AbortSignal | undefined;
    recordMetrics?: (metrics: PackBrowserExploreMetrics) => void | Promise<void>;
  },
): Tool {
  const evidenceCache = new Map<string, BrowserElementSnapshot>();
  return {
    name: "browser_explore",
    description:
      "Explore the already-authorized Pack Browser to gather evidence for a goal. " +
      "A DONE result ends exploration only; it never completes or approves a Pack.",
    parameters: {
      type: "object",
      properties: {
        goal: { type: "string", description: "The evidence or page state to reach." },
        evidenceId: {
          type: "string",
          description: "A returned evidence ID for one current, authorized targeted read.",
        },
      },
      additionalProperties: false,
    },
    skipPermission: true,
    handler: async (args, invocation) => {
      if (!args || typeof args !== "object" || Array.isArray(args)) {
        return { textResultForLlm: "The browser exploration goal is invalid.", resultType: "failure" };
      }
      const input = args as Record<string, unknown>;
      const goal = typeof input.goal === "string" ? input.goal.trim().slice(0, 4_000) : "";
      const evidenceId = typeof input.evidenceId === "string" ? input.evidenceId.trim() : "";
      if (Boolean(goal) === Boolean(evidenceId)) {
        return {
          textResultForLlm: "Pass exactly one of goal or evidenceId.",
          resultType: "failure",
        };
      }
      if (evidenceId) {
        const cached = evidenceCache.get(evidenceId);
        if (!cached) {
          return { textResultForLlm: "The evidence ID is no longer available.", resultType: "failure" };
        }
        const current = await options.control.captureBrowserElementSnapshot();
        if (current.browserId !== cached.browserId || current.tabId !== cached.tabId ||
            current.documentKey !== cached.documentKey || current.revision !== cached.revision) {
          evidenceCache.delete(evidenceId);
          return {
            textResultForLlm: "The evidence is stale; explore the current page again.",
            resultType: "failure",
          };
        }
        const detail = compactEvidenceDetail(evidenceId, current);
        return { textResultForLlm: detail, resultType: "success" };
      }
      const requestSignal = options.signal?.();
      const resolved = options.resolveClient ? await options.resolveClient() : null;
      const signals = [invocation?.signal, requestSignal, resolved?.signal].filter((item): item is AbortSignal => !!item);
      const signal = signals.length ? AbortSignal.any(signals) : undefined;
      const client = resolved?.client ?? options.client ?? null;
      const driver = client?.custom ? "custom" : client && resolved ? "decision-1" : "standard";
      const modelId = resolved?.modelId ?? "standard";
      if (!client) {
        const snapshot = await options.control.captureBrowserElementSnapshot();
        const result = stop(
          [snapshot],
          [],
          1,
          false,
          "blocked",
          "The selected Browser driver is Standard; continue with the current evidence IDs.",
        );
        const textResultForLlm = summarizePackBrowserExplore(result);
        cacheExploreEvidence(evidenceCache, result.observations);
        await options.recordMetrics?.(exploreMetrics(
          result, textResultForLlm, driver, modelId, invocation?.toolCallId ?? null,
        ));
        return {
          textResultForLlm,
          resultType: "success",
        };
      }
      const {
        signal: _signal,
        client: _client,
        resolveClient: _resolveClient,
        recordMetrics: _recordMetrics,
        ...baseOptions
      } = options;
      const result = await explorePackBrowser({
        ...baseOptions,
        mode: resolved?.mode ?? baseOptions.mode ?? "shadow",
        client,
        goal,
        ...(signal ? { signal } : {}),
      });
      const textResultForLlm = summarizePackBrowserExplore(result);
      cacheExploreEvidence(evidenceCache, result.observations);
      await options.recordMetrics?.(exploreMetrics(
        result, textResultForLlm, driver, modelId, invocation?.toolCallId ?? null,
      ));
      return {
        textResultForLlm,
        resultType: result.stopped === "error" ? "failure" : "success",
      };
    },
  };
}

export function summarizePackBrowserExplore(result: PackBrowserExploreResult): string {
  const latest = result.observations.at(-1) ?? null;
  const references = result.observations
    .filter((observation, index, all) => all.findIndex((item) =>
      item.documentKey === observation.documentKey && item.revision === observation.revision) === index)
    .slice(-5)
    .map((observation) => ({
      id: evidenceId(observation),
      documentKey: observation.documentKey,
      revision: observation.revision,
      elementIds: observation.elements.slice(0, 80).map((element) => element.id),
    }));
  const summary: PackBrowserExploreSummary = {
    steps: result.steps,
    acted: result.acted,
    stopped: result.stopped,
    summary: [
      result.message,
      latest ? `${latest.title} (${latest.address}); ${latest.elements.length} visible targets.` : "",
    ].filter(Boolean).join(" ").slice(0, 2_000),
    packCompletion: false,
    page: latest ? {
      revision: latest.revision,
      documentKey: latest.documentKey,
      pageReady: latest.pageReady,
    } : null,
    evidence: references,
    continuation: {
      available: result.stopped === "step-limit",
      reason: result.stopped === "step-limit" ? "step-limit" : null,
    },
  };
  return JSON.stringify(summary);
}

function evidenceId(snapshot: BrowserElementSnapshot): string {
  return `browser:${snapshot.documentKey.slice(0, 16)}:r${snapshot.revision}`;
}

function cacheExploreEvidence(
  cache: Map<string, BrowserElementSnapshot>,
  observations: BrowserElementSnapshot[],
): void {
  for (const observation of observations.slice(-5)) {
    cache.set(evidenceId(observation), structuredClone(observation));
  }
  while (cache.size > 5) {
    const oldest = cache.keys().next().value;
    if (typeof oldest !== "string") break;
    cache.delete(oldest);
  }
}

function exploreMetrics(
  result: PackBrowserExploreResult,
  output: string,
  driver: PackBrowserExploreMetrics["driver"],
  modelId: string,
  toolCallId: string | null,
): PackBrowserExploreMetrics {
  const providerCalls = result.decisions.length +
    ((result.stopped === "error" || result.stopped === "timeout") &&
      result.steps > result.decisions.length ? 1 : 0);
  const usage = result.decisions.map((decision) => decision.usage);
  const tokenTotal = (names: string[]) => {
    if (!usage.length || usage.some((item) =>
      !names.some((name) => Number.isSafeInteger(item[name]) && item[name]! >= 0))) {
      return null;
    }
    return usage.reduce((total, item) => {
      const matched = names.find((name) =>
        Number.isSafeInteger(item[name]) && item[name]! >= 0);
      return total + item[matched!]!;
    }, 0);
  };
  return {
    driver,
    modelId,
    stopped: result.stopped,
    steps: result.steps,
    providerCalls,
    inputTokens: tokenTotal(["inputTokens", "input_tokens", "prompt_tokens"]),
    outputTokens: tokenTotal(["outputTokens", "output_tokens", "completion_tokens"]),
    resultChars: output.length,
    fallbackReason: result.stopped === "done" ? null : result.message,
    toolCallId,
  };
}
