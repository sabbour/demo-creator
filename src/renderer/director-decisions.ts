import {
  directorDecisionStateLabel,
  isDirectorDecisionPending,
  type DirectorDecisionAction,
  type DirectorDecisionListResult,
  type DirectorDecisionRecord,
} from "../shared/director-decisions.js";
import { directorOwnerDisplayLabel } from "./director-shell.js";

export interface DirectorDecisionRendererActions {
  resolve(decision: DirectorDecisionRecord, action: DirectorDecisionAction): void | Promise<void>;
  openOwner(decision: DirectorDecisionRecord): void;
  openInbox(): void;
  refresh(): void;
  clearAnswered?(): void | Promise<void>;
  clearAnsweredPending?: boolean;
  clearAnsweredStatus?: string;
  ownerLabel?(decision: DirectorDecisionRecord): string;
  confirm?(
    decision: DirectorDecisionRecord,
    action: DirectorDecisionAction,
    onConfirm: () => void,
  ): void;
}

export function directorDecisionOwnerLabel(
  decision: DirectorDecisionRecord,
  displayName?: string,
): string {
  return directorOwnerDisplayLabel(decision.owner, displayName);
}

function sourceLabel(sourceKind: DirectorDecisionRecord["sourceKind"]): string {
  switch (sourceKind) {
    case "pack-choice":
      return "Pack choice";
    case "browser-approval":
      return "Browser access";
    case "project-question":
      return "Project question";
    case "worker-approval":
      return "Worker action";
  }
}

function formatTimestamp(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "Recently";
  return new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function textEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  content: string,
  className?: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  el.textContent = content;
  return el;
}

const pendingDecisionSubmissions = new Map<string, object>();

export function renderDirectorDecisionCard(
  decision: DirectorDecisionRecord,
  actions: DirectorDecisionRendererActions,
  origin = false,
): HTMLElement {
  const card = document.createElement("article");
  const pending = isDirectorDecisionPending(decision);
  const isApprovalStep =
    decision.sourceKind === "browser-approval" ||
    decision.sourceKind === "worker-approval";
  const completed =
    isApprovalStep &&
    !pending &&
    decision.state !== "resolving" &&
    decision.state !== "failed" &&
    !decision.errorMessage;
  card.className = completed ? "decision decision-completed" : "decision";
  card.dataset.decisionId = decision.id;
  card.dataset.decisionState = decision.state;
  card.setAttribute("aria-labelledby", `decision-title-${decision.id}`);

  const ownerLabel = directorDecisionOwnerLabel(decision, actions.ownerLabel?.(decision));
  const foot = document.createElement("div");
  foot.className = "decision-foot";
  foot.append(
    textEl("small", `Owner: ${ownerLabel} · ${formatTimestamp(decision.updatedAt)}`),
  );
  const linkBtn = document.createElement("button");
  linkBtn.type = "button";
  linkBtn.className = "button decision-chat-link";
  linkBtn.textContent = origin ? "Decision inbox" : "Open original chat →";
  linkBtn.addEventListener("click", () => {
    if (origin) actions.openInbox();
    else actions.openOwner(decision);
  });
  foot.append(linkBtn);

  if (completed) {
    const details = document.createElement("details");
    details.className = "decision-details";

    const summary = document.createElement("summary");
    summary.className = "decision-summary";

    const summaryMain = document.createElement("span");
    summaryMain.className = "decision-summary-main";
    summaryMain.append(textEl("span", sourceLabel(decision.sourceKind), "decision-summary-kind"));
    const title = textEl("span", decision.question, "decision-summary-title");
    title.id = `decision-title-${decision.id}`;
    summaryMain.append(title);

    const summaryMeta = document.createElement("span");
    summaryMeta.className = "decision-summary-meta";
    const outcomeText = decision.redactedOutcome ?? directorDecisionStateLabel(decision.state);
    summaryMeta.append(
      textEl("span", outcomeText, `decision-badge decision-state-${decision.state}`),
    );
    const chevron = textEl("span", "▸", "decision-summary-chevron");
    chevron.setAttribute("aria-hidden", "true");
    summaryMeta.append(chevron);

    summary.append(summaryMain, summaryMeta);

    const body = document.createElement("div");
    body.className = "decision-body";
    if (decision.reason) {
      body.append(textEl("p", decision.reason));
    }
    if (decision.errorMessage) {
      const err = textEl("p", decision.errorMessage, "decision-error-note");
      err.setAttribute("role", "alert");
      body.append(err);
    }
    body.append(foot);
    details.append(summary, body);
    card.append(details);
    return card;
  }

  const head = document.createElement("div");
  head.className = "decision-head";
  head.append(
    textEl("strong", sourceLabel(decision.sourceKind)),
    textEl(
      "span",
      directorDecisionStateLabel(decision.state),
      `decision-badge decision-state-${decision.state}`,
    ),
  );

  const body = document.createElement("div");
  body.className = "decision-body";
  const title = textEl("h2", decision.question);
  title.id = `decision-title-${decision.id}`;
  body.append(title);
  if (decision.reason) {
    body.append(textEl("p", decision.reason));
  }
  let errorNote: HTMLElement | null = null;
  if (decision.errorMessage) {
    errorNote = textEl("p", decision.errorMessage, "decision-error-note");
    errorNote.setAttribute("role", "alert");
    body.append(errorNote);
  }

  if (pending) {
    const list = document.createElement("div");
    list.className = "choice-list";
    const actionButtons: HTMLButtonElement[] = [];
    const submissionKey = `${decision.id}:${decision.revision}`;
    const persistsAcrossRenders = decision.sourceKind === "browser-approval";
    const activeSubmission = persistsAcrossRenders
      ? pendingDecisionSubmissions.get(submissionKey)
      : undefined;
    let submitted = activeSubmission ?? null;
    const submitAction = async (action: DirectorDecisionAction) => {
      if (submitted || (persistsAcrossRenders &&
          pendingDecisionSubmissions.has(submissionKey))) return;
      const submission = {};
      submitted = submission;
      if (persistsAcrossRenders) {
        pendingDecisionSubmissions.set(submissionKey, submission);
      }
      for (const actionBtn of actionButtons) actionBtn.disabled = true;
      try {
        const resolution = actions.resolve(decision, action);
        if (!resolution || typeof resolution.then !== "function") {
          pendingDecisionSubmissions.delete(submissionKey);
          return;
        }
        await resolution;
      } catch (error) {
        const message =
          error instanceof Error && error.message.trim()
            ? error.message.trim()
            : "The decision could not be recorded.";
        if (!errorNote) {
          errorNote = textEl("p", message, "decision-error-note");
          errorNote.setAttribute("role", "alert");
          body.append(errorNote);
        } else {
          errorNote.textContent = message;
        }
        if (!persistsAcrossRenders ||
            pendingDecisionSubmissions.get(submissionKey) === submission) {
          pendingDecisionSubmissions.delete(submissionKey);
          submitted = null;
          for (const actionBtn of actionButtons) actionBtn.disabled = false;
          actions.refresh();
        }
        return;
      }
      if (pendingDecisionSubmissions.get(submissionKey) === submission) {
        pendingDecisionSubmissions.delete(submissionKey);
      }
    };
    for (const action of decision.actions) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `button choice${action.tone === "positive" ? " button-primary" : " button-quiet"}`;
      btn.dataset.decisionAction = action.id;
      btn.disabled = submitted !== null;

      btn.append(textEl("strong", action.label));
      if (action.description) {
        btn.append(textEl("small", action.description));
      }
      btn.addEventListener("click", () => {
        if (submitted) return;
        if (action.requiresConfirmation && actions.confirm) {
          actions.confirm(decision, action, () => {
            void submitAction(action);
          });
          return;
        }
        void submitAction(action);
      });
      actionButtons.push(btn);
      list.append(btn);
    }
    body.append(list);
  } else {
    const outcomeWrap = document.createElement("div");
    outcomeWrap.className = "actions";
    const outcomeText = decision.redactedOutcome ?? directorDecisionStateLabel(decision.state);
    const outcomeBadge = textEl("span", outcomeText, `decision-badge decision-state-${decision.state}`);
    outcomeWrap.append(outcomeBadge);
    body.append(outcomeWrap);
  }

  body.append(foot);
  card.append(head, body);
  return card;
}

export function renderDirectorDecisionInbox(
  result: DirectorDecisionListResult | null,
  actions: DirectorDecisionRendererActions,
): HTMLElement {
  const root = document.createElement("div");
  root.className = "director-decisions-inbox";

  if (result?.historyError) {
    const alert = document.createElement("div");
    alert.className = "director-board-error";
    alert.setAttribute("role", "alert");
    alert.append(textEl("p", result.historyError));
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "button button-quiet";
    retry.textContent = "Refresh";
    retry.addEventListener("click", () => actions.refresh());
    alert.append(retry);
    root.append(alert);
  }

  const all = result?.decisions ?? [];
  const pending = all.filter((item) =>
    item.state === "pending" || item.state === "resolving");
  const settled = all.filter((item) =>
    item.state === "answered" ||
    item.state === "stale" ||
    item.state === "timed-out" ||
    item.state === "cancelled" ||
    item.state === "failed");

  const pendingSection = document.createElement("section");
  pendingSection.className = "director-section";
  pendingSection.append(textEl("h2", "Needs you"));
  if (pending.length === 0) {
    pendingSection.append(
      textEl("p", "You are caught up. New questions and permissions appear here.", "director-plain-empty"),
    );
  } else {
    for (const item of pending) {
      pendingSection.append(renderDirectorDecisionCard(item, actions, false));
    }
  }
  root.append(pendingSection);

  if (settled.length > 0 || actions.clearAnsweredStatus) {
    const settledSection = document.createElement("section");
    settledSection.className = "director-section";
    const header = document.createElement("header");
    header.className = "director-section-header";
    header.append(textEl("h2", "Answered"));
    if (settled.length > 0 && actions.clearAnswered) {
      const clear = document.createElement("button");
      clear.type = "button";
      clear.className = "button button-quiet";
      clear.textContent = "Clear answered";
      clear.disabled = Boolean(actions.clearAnsweredPending);
      clear.addEventListener("click", () => { void actions.clearAnswered?.(); });
      header.append(clear);
    }
    settledSection.append(header);
    if (actions.clearAnsweredStatus) {
      const status = textEl("p", actions.clearAnsweredStatus, "director-plain-empty");
      status.setAttribute("role", "status");
      settledSection.append(status);
    }
    for (const item of settled) {
      settledSection.append(renderDirectorDecisionCard(item, actions, false));
    }
    root.append(settledSection);
  }

  return root;
}
