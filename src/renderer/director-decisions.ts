import {
  directorDecisionStateLabel,
  isDirectorDecisionPending,
  type DirectorDecisionAction,
  type DirectorDecisionListResult,
  type DirectorDecisionRecord,
} from "../shared/director-decisions.js";

export interface DirectorDecisionRendererActions {
  resolve(decision: DirectorDecisionRecord, action: DirectorDecisionAction): void;
  openOwner(decision: DirectorDecisionRecord): void;
  openInbox(): void;
  refresh(): void;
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
  const isRawId = (value: string): boolean =>
    value === decision.owner.id ||
    value.includes(decision.owner.id) ||
    /^(?:Pack\s+)?(?:icon-)?workspace-[0-9a-f-]+$/iu.test(value) ||
    /^Pack\s+icon-workspace-/iu.test(value);
  const candidate = displayName?.trim();
  if (candidate && !isRawId(candidate)) return candidate;
  const stored = decision.owner.label.trim();
  if (stored && !isRawId(stored)) return stored;
  return decision.owner.kind === "pack" ? "Pack" : "Project";
}

function sourceLabel(sourceKind: DirectorDecisionRecord["sourceKind"]): string {
  switch (sourceKind) {
    case "pack-choice":
      return "Pack choice";
    case "browser-approval":
      return "Browser access";
    case "project-question":
      return "Project question";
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

export function renderDirectorDecisionCard(
  decision: DirectorDecisionRecord,
  actions: DirectorDecisionRendererActions,
  origin = false,
): HTMLElement {
  const card = document.createElement("article");
  card.className = "decision";
  card.dataset.decisionId = decision.id;
  card.dataset.decisionState = decision.state;
  card.setAttribute("aria-labelledby", `decision-title-${decision.id}`);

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
  if (decision.errorMessage) {
    const err = textEl("p", decision.errorMessage, "decision-error-note");
    err.setAttribute("role", "alert");
    body.append(err);
  }

  if (isDirectorDecisionPending(decision)) {
    const list = document.createElement("div");
    list.className = "choice-list";
    for (const action of decision.actions) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `button choice${action.tone === "positive" ? " button-primary" : ""}`;
      btn.dataset.decisionAction = action.id;

      btn.append(textEl("strong", action.label));
      if (action.description) {
        btn.append(textEl("small", action.description));
      }
      btn.addEventListener("click", () => {
        if (action.requiresConfirmation && actions.confirm) {
          actions.confirm(decision, action, () => actions.resolve(decision, action));
          return;
        }
        actions.resolve(decision, action);
      });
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

  const foot = document.createElement("div");
  foot.className = "decision-foot";
  const ownerLabel = directorDecisionOwnerLabel(decision, actions.ownerLabel?.(decision));
  foot.append(
    textEl("small", `Owner: ${ownerLabel} · ${formatTimestamp(decision.updatedAt)}`),
  );
  const linkBtn = document.createElement("button");
  linkBtn.type = "button";
  linkBtn.className = "button button-quiet";
  linkBtn.textContent = origin ? "Decision inbox" : "Open original chat →";
  linkBtn.addEventListener("click", () => {
    if (origin) actions.openInbox();
    else actions.openOwner(decision);
  });
  foot.append(linkBtn);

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
  const pending = all.filter((item) => isDirectorDecisionPending(item));
  const settled = all.filter((item) => !isDirectorDecisionPending(item));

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

  if (settled.length > 0) {
    const settledSection = document.createElement("section");
    settledSection.className = "director-section";
    settledSection.append(textEl("h2", "Answered"));
    for (const item of settled) {
      settledSection.append(renderDirectorDecisionCard(item, actions, false));
    }
    root.append(settledSection);
  }

  return root;
}
