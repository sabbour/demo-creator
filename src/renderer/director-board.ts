import type {
  DirectorBoardSnapshot,
  DirectorBoardTicket,
} from "../shared/director-board.js";

export interface DirectorBoardRendererActions {
  open(ticket: DirectorBoardTicket): void;
  updateKind(ticket: DirectorBoardTicket, kind: "Bug" | "Request"): void;
  moveNext(ticket: DirectorBoardTicket): void;
  retry(): void;
}

export function renderDirectorBoardQueue(
  board: DirectorBoardSnapshot | null,
  actions: DirectorBoardRendererActions,
): HTMLElement {
  const root = document.createElement("div");
  root.className = "director-board-queue";
  if (board?.error) {
    const notice = document.createElement("div");
    notice.className = "director-board-error";
    notice.setAttribute("role", "alert");
    notice.append(text("p", board.error));
    const retry = actionButton("Retry", actions.retry);
    notice.append(retry);
    root.append(notice);
  }
  const lanes = document.createElement("div");
  lanes.className = "board";
  const running = tickets(board, "running");
  const queued = queuedTickets(board);
  lanes.append(
    lane(
      "In progress",
      running[0] ? `${running[0].owner.label} · Current work` : "Current work",
      running,
      actions,
    ),
    lane(
      "Queue",
      queued.some((item) => item.priorityOverride !== undefined)
        ? "Manual order"
        : "Oldest eligible item first",
      queued,
      actions,
    ),
    lane("Done", "Finished work", tickets(board, "completed"), actions),
  );
  root.append(lanes);
  return root;
}

function lane(
  title: string,
  subtitle: string,
  laneTickets: DirectorBoardTicket[],
  actions: DirectorBoardRendererActions,
): HTMLElement {
  const section = document.createElement("section");
  section.className = "lane";
  section.append(text("h2", title), text("p", subtitle));
  if (!laneTickets.length) section.append(text("p", "No work in this lane.", "director-plain-empty"));
  for (const item of laneTickets) section.append(ticket(item, actions, laneTickets));
  return section;
}

function ticket(
  ticketValue: DirectorBoardTicket,
  actions: DirectorBoardRendererActions,
  laneTickets: DirectorBoardTicket[],
): HTMLElement {
  const article = document.createElement("article");
  article.className = "ticket";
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
  select.disabled = ticketValue.runState === "completed";
  select.addEventListener("change", () => {
    actions.updateKind(ticketValue, select.value as "Bug" | "Request");
  });
  const selectHost = document.createElement("span");
  selectHost.className = "director-ticket-select";
  selectHost.append(select);
  top.append(selectHost, badge(ticketLabel(ticketValue, laneTickets)));

  const title = document.createElement("h3");
  title.id = `ticket-${safeId(ticketValue.id)}`;
  const open = document.createElement("button");
  open.type = "button";
  open.className = "director-ticket-title";
  open.textContent = ticketValue.title;
  open.addEventListener("click", () => actions.open(ticketValue));
  title.append(open);
  article.append(
    top,
    title,
    text("p", ticketValue.detail),
    text(
      "small",
      `${ticketValue.owner.label} · Added ${formatDate(ticketValue.createdAt)}`,
    ),
  );
  const foot = document.createElement("div");
  foot.className = "ticket-foot";
  const openLink = actionButton("Open task →", () => actions.open(ticketValue));
  openLink.classList.add("director-ticket-open");
  foot.append(openLink);
  if (ticketValue.runState === "queued" &&
      queuedFirst(laneTickets)?.id !== ticketValue.id) {
    foot.append(actionButton("Move to next", () => actions.moveNext(ticketValue)));
  }
  article.append(foot);
  return article;
}

function queuedTickets(board: DirectorBoardSnapshot | null): DirectorBoardTicket[] {
  return (board?.tickets ?? [])
    .filter((item) => item.runState === "queued" || item.runState === "starting" ||
      item.runState === "failed" || item.runState === "interrupted")
    .sort((left, right) =>
      (left.priorityOverride ?? left.creationOrder) -
        (right.priorityOverride ?? right.creationOrder) ||
      left.id.localeCompare(right.id));
}

function tickets(
  board: DirectorBoardSnapshot | null,
  state: DirectorBoardTicket["runState"],
): DirectorBoardTicket[] {
  return (board?.tickets ?? []).filter((item) => item.runState === state)
    .sort((left, right) => left.creationOrder - right.creationOrder ||
      left.id.localeCompare(right.id));
}

function ticketLabel(
  item: DirectorBoardTicket,
  laneTickets: DirectorBoardTicket[],
): string {
  if (item.runState === "running") return "Running";
  if (item.runState === "completed") return "Done";
  if (item.runState === "interrupted") return "Interrupted";
  if (item.runState === "failed") return "Failed";
  if (item.runState === "starting") return "Starting";
  return queuedFirst(laneTickets)?.id === item.id
    ? "Up next" : "Queued";
}

function badge(label: string): HTMLElement {
  const host = document.createElement("span");
  host.className = `director-ticket-badge director-ticket-status-${badgeState(label)}`;
  host.append(text("span", "", "director-ticket-status-dot"), text("span", label));
  return host;
}

function queuedFirst(
  laneTickets: DirectorBoardTicket[],
): DirectorBoardTicket | undefined {
  return laneTickets.filter((item) => item.runState === "queued")
    .sort((left, right) =>
      (left.priorityOverride ?? left.creationOrder) -
        (right.priorityOverride ?? right.creationOrder) ||
      left.id.localeCompare(right.id))[0];
}

function badgeState(label: string): string {
  if (label === "Running") return "running";
  if (label === "Done") return "done";
  return "queued";
}

function actionButton(label: string, action: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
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
