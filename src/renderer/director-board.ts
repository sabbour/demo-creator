import type {
  DirectorBoardRun,
  DirectorBoardSnapshot,
  DirectorBoardTicket,
} from "../shared/director-board.js";
import type { DirectorWorkState } from "../shared/director.js";

export interface DirectorBoardRendererActions {
  open(ticket: DirectorBoardTicket): void;
  start(ticket: DirectorBoardTicket): void;
  restart(ticket: DirectorBoardTicket): void;
  wait(ticket: DirectorBoardTicket): void;
  cancelWait(ticket: DirectorBoardTicket): void;
  review(ticket: DirectorBoardTicket): void;
  updateKind(ticket: DirectorBoardTicket, kind: "Bug" | "Request"): void;
  moveNext(ticket: DirectorBoardTicket): void;
  retry(): void;
}

export interface DirectorBoardRendererOptions {
  pendingActions?: ReadonlySet<string>;
  projectedWork?: ReadonlyArray<{
    id: string;
    ownerId: string;
    ownerLabel: string;
    title: string;
    detail?: string;
    state: DirectorWorkState;
    open(): void;
  }>;
}

export function requestDirectorBoardStart(
  board: DirectorBoardSnapshot | null,
  ticket: DirectorBoardTicket,
  confirmParallel: (ticket: DirectorBoardTicket) => Promise<boolean>,
  start: (ticket: DirectorBoardTicket, actionId: string) => void,
  createActionId: () => string,
): void {
  const hasActiveRun = board?.runs.some((run) =>
    run.state === "starting" || run.state === "running" || run.state === "stopping") ?? false;
  if (!hasActiveRun) {
    start(ticket, createActionId());
    return;
  }
  void confirmParallel(ticket).then((confirmed) => {
    if (confirmed) start(ticket, createActionId());
  });
}

export function acceptDirectorBoardSnapshot(
  current: DirectorBoardSnapshot | null,
  incoming: DirectorBoardSnapshot,
): DirectorBoardSnapshot {
  if (!current || incoming.revision > current.revision) return incoming;
  if (incoming.revision < current.revision) return current;
  if (incoming.error && !current.error) return incoming;
  if (current.error && !incoming.error) return incoming;
  if (JSON.stringify(incoming.tickets) !== JSON.stringify(current.tickets) ||
      JSON.stringify(incoming.runs) !== JSON.stringify(current.runs) ||
      JSON.stringify(incoming.details) !== JSON.stringify(current.details)) {
    return incoming;
  }
  return current;
}

export function directorBoardActionKey(
  ticket: Pick<DirectorBoardTicket, "id">,
  action: string,
): string {
  return `${ticket.id}:${action}`;
}

export function renderDirectorBoardQueue(
  board: DirectorBoardSnapshot | null,
  actions: DirectorBoardRendererActions,
  options: DirectorBoardRendererOptions = {},
): HTMLElement {
  const root = document.createElement("div");
  root.className = "director-board-queue";
  if (board?.error) {
    const notice = document.createElement("div");
    notice.className = "director-board-error";
    notice.setAttribute("role", "alert");
    notice.append(text("p", board.error));
    const retry = actionButton("Retry", actions.retry);
    retry.setAttribute("aria-label", "Retry loading Task board");
    notice.append(retry);
    root.append(notice);
  }
  const lanes = document.createElement("div");
  lanes.className = "board";
  lanes.setAttribute("aria-label", "Task board");
  lanes.append(
    lane(
      "Needs you",
      "Tasks waiting for your decision",
      waitingTickets(board),
      needsYouProjectedWork(board, options.projectedWork),
      board,
      actions,
      options,
    ),
    lane(
      "In progress",
      "Starting, running, and stopping work",
      inProgressTickets(board),
      inProgressProjectedWork(board, options.projectedWork),
      board,
      actions,
      options,
    ),
    lane(
      "Queue",
      "Tasks start in order. Up next starts first.",
      queuedTickets(board),
      queuedProjectedWork(board, options.projectedWork),
      board,
      actions,
      options,
    ),
    lane(
      "Failed",
      "Work that needs attention before it can continue",
      failedTickets(board),
      failedProjectedWork(board, options.projectedWork),
      board,
      actions,
      options,
    ),
    lane(
      "Done",
      "Completed work",
      completedTickets(board),
      completedProjectedWork(board, options.projectedWork),
      board,
      actions,
      options,
    ),
  );
  root.append(lanes);
  return root;
}

function lane(
  title: string,
  subtitle: string,
  laneTickets: DirectorBoardTicket[],
  projectedWork: NonNullable<DirectorBoardRendererOptions["projectedWork"]>,
  board: DirectorBoardSnapshot | null,
  actions: DirectorBoardRendererActions,
  options: DirectorBoardRendererOptions,
): HTMLElement {
  const section = document.createElement("section");
  section.className = "lane";
  section.append(text("h2", title), text("p", subtitle));
  if (!laneTickets.length && !projectedWork.length) {
    section.append(text("p", "No work in this lane.", "director-plain-empty"));
  }
  for (const item of laneTickets) {
    section.append(ticket(item, board?.runs ?? [], actions, options));
  }
  for (const item of projectedWork) section.append(projectedTicket(item));
  return section;
}

function projectedTicket(
  item: NonNullable<DirectorBoardRendererOptions["projectedWork"]>[number],
): HTMLElement {
  const article = document.createElement("article");
  article.className = "ticket director-board-work-item";
  article.dataset.workId = item.id;
  const top = document.createElement("div");
  top.className = "ticket-top";
  top.append(badge(projectedStateLabel(item.state)));
  const title = document.createElement("h3");
  const open = document.createElement("button");
  open.type = "button";
  open.className = "director-ticket-title";
  open.textContent = item.title;
  open.setAttribute("aria-label", `Open ${item.title} in ${item.ownerLabel}`);
  open.addEventListener("click", item.open);
  title.append(open);
  article.append(
    top,
    title,
    text("p", item.detail || "Active workspace task"),
    text("small", item.ownerLabel),
  );
  const foot = document.createElement("div");
  foot.className = "ticket-foot";
  foot.append(actionButton("Open task →", item.open, {
    className: "director-ticket-open",
  }));
  article.append(foot);
  return article;
}

function ticket(
  ticketValue: DirectorBoardTicket,
  runs: readonly DirectorBoardRun[],
  actions: DirectorBoardRendererActions,
  options: DirectorBoardRendererOptions,
): HTMLElement {
  const article = document.createElement("article");
  article.className = "ticket";
  article.dataset.ticketId = ticketValue.id;
  article.setAttribute("aria-labelledby", `ticket-${safeId(ticketValue.id)}`);
  const top = document.createElement("div");
  top.className = "ticket-top";
  const select = document.createElement("select");
  select.dataset.ticketType = ticketValue.id;
  select.setAttribute("aria-label", `Type for ${ticketValue.title}`);
  for (const kind of ["Bug", "Request"] as const) {
    const option = document.createElement("option");
    option.value = kind;
    option.textContent = kind;
    option.selected = kind === ticketValue.kind;
    select.append(option);
  }
  select.disabled = ticketValue.runState === "completed" ||
    isPending(options, ticketValue, "kind");
  select.addEventListener("change", () => {
    actions.updateKind(ticketValue, select.value as "Bug" | "Request");
  });
  const selectHost = document.createElement("span");
  selectHost.className = "director-ticket-select";
  selectHost.append(select);
  top.append(selectHost, badge(ticketLabel(ticketValue, runs)));

  const title = document.createElement("h3");
  title.id = `ticket-${safeId(ticketValue.id)}`;
  const open = document.createElement("button");
  open.type = "button";
  open.className = "director-ticket-title";
  open.textContent = ticketValue.title;
  open.setAttribute("aria-label", `Open ${ticketValue.title} in ${ticketValue.owner.label}`);
  open.addEventListener("click", () => actions.open(ticketValue));
  title.append(open);
  const activeRun = runs.find((run) => run.ticketId === ticketValue.id &&
    ["starting", "running", "stopping"].includes(run.state));
  article.append(
    top,
    title,
    text("p", `${operationLabel(ticketValue)} · ${ticketValue.detail}`),
    text(
      "small",
      `${ticketValue.owner.label} · Added ${formatDate(ticketValue.createdAt)}`,
    ),
  );
  if (ticketValue.blocker && ticketValue.runState !== "completed") {
    const blocker = text("p", ticketValue.blocker.message, "director-ticket-blocker");
    blocker.setAttribute("role", "note");
    article.append(blocker);
  } else if (activeRun) {
    article.append(text("p", runStatusText(activeRun), "director-ticket-run-note"));
  }
  const foot = document.createElement("div");
  foot.className = "ticket-foot";
  foot.append(actionButton("Open task →", () => actions.open(ticketValue), {
    className: "director-ticket-open",
    actionKey: directorBoardActionKey(ticketValue, "open"),
  }));
  if (canMoveNext(ticketValue)) {
    foot.append(actionButton("Move to next", () => actions.moveNext(ticketValue), {
      pending: isPending(options, ticketValue, "move"),
      actionKey: directorBoardActionKey(ticketValue, "move"),
    }));
  }
  if (canReview(ticketValue)) {
    foot.append(actionButton("Review again", () => actions.review(ticketValue), {
      pending: isPending(options, ticketValue, "review"),
      actionKey: directorBoardActionKey(ticketValue, "review"),
    }));
  }
  if (ticketValue.canStart && ticketValue.runState === "queued") {
    foot.append(actionButton("Start now", () => actions.start(ticketValue), {
      className: "button-primary",
      pending: isPending(options, ticketValue, "start"),
      actionKey: directorBoardActionKey(ticketValue, "start"),
    }));
  } else if (canRestart(ticketValue)) {
    foot.append(actionButton("Restart", () => actions.restart(ticketValue), {
      pending: isPending(options, ticketValue, "restart"),
      actionKey: directorBoardActionKey(ticketValue, "restart"),
    }));
  } else if (canWait(ticketValue)) {
    foot.append(actionButton(
      ticketValue.wait ? "Waiting for availability" : "Start when available",
      () => actions.wait(ticketValue),
      {
        disabled: Boolean(ticketValue.wait),
        pending: isPending(options, ticketValue, "wait"),
        actionKey: directorBoardActionKey(ticketValue, "wait"),
      },
    ));
  }
  if (ticketValue.wait) {
    foot.append(actionButton("Cancel wait", () => actions.cancelWait(ticketValue), {
      pending: isPending(options, ticketValue, "cancel-wait"),
      actionKey: directorBoardActionKey(ticketValue, "cancel-wait"),
    }));
  }
  article.append(foot);
  return article;
}

function inProgressTickets(board: DirectorBoardSnapshot | null): DirectorBoardTicket[] {
  const active = new Set((board?.runs ?? [])
    .filter((run) => run.state === "starting" || run.state === "running" ||
      run.state === "stopping")
    .map((run) => run.ticketId));
  return (board?.tickets ?? [])
    .filter((ticket) => active.has(ticket.id))
    .sort(sortTickets);
}

function queuedTickets(board: DirectorBoardSnapshot | null): DirectorBoardTicket[] {
  const active = new Set(inProgressTickets(board).map((ticket) => ticket.id));
  return (board?.tickets ?? [])
    .filter((ticket) => !active.has(ticket.id) &&
      ticket.runState !== "completed" &&
      ticket.runState !== "failed" &&
      ticket.runState !== "interrupted")
    .sort(sortTickets);
}

function waitingTickets(_board: DirectorBoardSnapshot | null): DirectorBoardTicket[] {
  return [];
}

function completedTickets(board: DirectorBoardSnapshot | null): DirectorBoardTicket[] {
  return (board?.tickets ?? [])
    .filter((ticket) => ticket.runState === "completed")
    .sort(sortTickets);
}

function failedTickets(board: DirectorBoardSnapshot | null): DirectorBoardTicket[] {
  return (board?.tickets ?? [])
    .filter((ticket) => ticket.runState === "failed" || ticket.runState === "interrupted")
    .sort(sortTickets);
}

function projectedWorkNotOnBoard(
  board: DirectorBoardSnapshot | null,
  items: DirectorBoardRendererOptions["projectedWork"],
): NonNullable<DirectorBoardRendererOptions["projectedWork"]> {
  const boardTitles = new Set((board?.tickets ?? []).map((ticket) =>
    `${ticket.owner.id}\0${ticket.title.trim().toLocaleLowerCase()}`));
  return (items ?? []).filter((item) =>
    item.state !== "idle" &&
    item.state !== "offline" &&
    item.state !== "unknown" &&
    !boardTitles.has(`${item.ownerId}\0${item.title.trim().toLocaleLowerCase()}`));
}

function inProgressProjectedWork(
  board: DirectorBoardSnapshot | null,
  items: DirectorBoardRendererOptions["projectedWork"],
): NonNullable<DirectorBoardRendererOptions["projectedWork"]> {
  return projectedWorkNotOnBoard(board, items).filter((item) => item.state === "running");
}

function queuedProjectedWork(
  board: DirectorBoardSnapshot | null,
  items: DirectorBoardRendererOptions["projectedWork"],
): NonNullable<DirectorBoardRendererOptions["projectedWork"]> {
  return projectedWorkNotOnBoard(board, items).filter((item) =>
    item.state !== "running" && item.state !== "completed" && item.state !== "needs-you" &&
    item.state !== "failed" && item.state !== "interrupted");
}

function failedProjectedWork(
  board: DirectorBoardSnapshot | null,
  items: DirectorBoardRendererOptions["projectedWork"],
): NonNullable<DirectorBoardRendererOptions["projectedWork"]> {
  return projectedWorkNotOnBoard(board, items).filter((item) =>
    item.state === "failed" || item.state === "interrupted");
}

function needsYouProjectedWork(
  board: DirectorBoardSnapshot | null,
  items: DirectorBoardRendererOptions["projectedWork"],
): NonNullable<DirectorBoardRendererOptions["projectedWork"]> {
  return projectedWorkNotOnBoard(board, items).filter((item) => item.state === "needs-you");
}

function completedProjectedWork(
  board: DirectorBoardSnapshot | null,
  items: DirectorBoardRendererOptions["projectedWork"],
): NonNullable<DirectorBoardRendererOptions["projectedWork"]> {
  return projectedWorkNotOnBoard(board, items).filter((item) => item.state === "completed");
}

function projectedStateLabel(state: DirectorWorkState): string {
  if (state === "needs-you") return "Needs you";
  if (state === "failed") return "Failed";
  if (state === "running") return "Running";
  if (state === "completed") return "Done";
  if (state === "interrupted") return "Interrupted";
  return "Queued";
}

function sortTickets(left: DirectorBoardTicket, right: DirectorBoardTicket): number {
  const owner = left.owner.id.localeCompare(right.owner.id);
  return owner ||
    (left.priorityOverride ?? left.creationOrder) -
      (right.priorityOverride ?? right.creationOrder) ||
    left.creationOrder - right.creationOrder ||
    left.id.localeCompare(right.id);
}

function ticketLabel(ticket: DirectorBoardTicket, runs: readonly DirectorBoardRun[]): string {
  const latest = runs.filter((run) => run.ticketId === ticket.id)
    .sort((left, right) => right.attempt - left.attempt)[0];
  if (latest?.state === "stopping") return "Stopping";
  if (latest?.state === "running") return "Running";
  if (latest?.state === "starting") return "Starting";
  if (ticket.runState === "completed") return "Done";
  if (ticket.runState === "failed") return "Failed";
  if (ticket.runState === "interrupted") return "Interrupted";
  if (ticket.wait) return "Waiting";
  return ticket.upNext ? "Up next" : "Queued";
}

function badge(label: string): HTMLElement {
  const host = document.createElement("span");
  host.className = `director-ticket-badge director-ticket-status-${badgeState(label)}`;
  host.append(text("span", "", "director-ticket-status-dot"), text("span", label));
  return host;
}

function canMoveNext(ticket: DirectorBoardTicket): boolean {
  return ticket.runState === "queued" && !ticket.upNext && !ticket.wait;
}

function canReview(ticket: DirectorBoardTicket): boolean {
  return ticket.runState === "queued" && ticket.blocker?.code === "input-changed";
}

function canRestart(ticket: DirectorBoardTicket): boolean {
  return ticket.runState === "failed" || ticket.runState === "interrupted";
}

function canWait(ticket: DirectorBoardTicket): boolean {
  return ticket.runState === "queued" && (
    ticket.blocker?.code === "claim-conflict" ||
    ticket.blocker?.code === "dependency" ||
    ticket.blocker?.code === "no-capacity"
  );
}

function runStatusText(run: DirectorBoardRun): string {
  if (run.state === "starting") return "The isolated Project run is starting.";
  if (run.state === "stopping") return "The isolated Project run is stopping.";
  return "The isolated Project run is running.";
}

function operationLabel(ticket: DirectorBoardTicket): string {
  return ticket.operation === "draft-narration" ? "Draft narration" : "Draft captions";
}

function isPending(
  options: DirectorBoardRendererOptions,
  ticket: DirectorBoardTicket,
  action: string,
): boolean {
  return options.pendingActions?.has(directorBoardActionKey(ticket, action)) ?? false;
}

function badgeState(label: string): string {
  if (label === "Running" || label === "Starting" || label === "Stopping") return "running";
  if (label === "Done") return "done";
  if (label === "Failed") return "failed";
  if (label === "Interrupted") return "interrupted";
  return "queued";
}

function actionButton(
  label: string,
  action: () => void,
  options: {
    className?: string;
    pending?: boolean;
    disabled?: boolean;
    actionKey?: string;
  } = {},
): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  if (options.className) button.className = options.className;
  if (options.actionKey) button.dataset.boardAction = options.actionKey;
  button.disabled = Boolean(options.disabled || options.pending);
  if (options.pending) button.setAttribute("aria-busy", "true");
  button.addEventListener("click", action);
  return button;
}

function text(tag: string, value: string, className?: string): HTMLElement {
  const element = document.createElement(tag);
  element.textContent = value;
  if (className) element.className = className;
  return element;
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat("en", {
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
}

function safeId(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]/gu, "-");
}
