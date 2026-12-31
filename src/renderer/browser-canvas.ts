import type {
  BrowserAgentState,
  BrowserViewportPreset,
} from "../shared/browser-agent.js";
import type { ReferenceBrowserStateV3 } from "../shared/reference-browser.js";

export interface BrowserCanvasButtonOptions {
  className?: string;
  ariaLabel?: string;
  title?: string;
  iconName?: string;
  disabled?: boolean;
}

export interface BrowserCanvasDependencies {
  button(
    label: string,
    action: () => void | Promise<void>,
    options?: BrowserCanvasButtonOptions,
  ): HTMLButtonElement;
  iconButton(
    label: string,
    iconName: string,
    action: () => void | Promise<void>,
    disabled?: boolean,
    id?: string,
    options?: { title?: string; text?: string; className?: string },
  ): HTMLButtonElement;
  textElement(tag: string, text: string, className?: string): HTMLElement;
  fluentIcon(name: string, className?: string): HTMLElement;
  emptyState(icon: string, title: string, description: string): HTMLElement;
  errorText(value: string): string;
}

export interface BrowserCanvasProps {
  state: ReferenceBrowserStateV3 | null;
  agentState: BrowserAgentState;
  addressValue: string;
  opening: boolean;
  operationPending: boolean;
  takeoverPending?: boolean;
  notice: string;
  packShareEligible: boolean;
  activeTurn: boolean;
  viewportPresets: readonly BrowserViewportPreset[];
  systemOneDriver?: {
    selected: boolean;
    ready: boolean;
  };
  dependencies: BrowserCanvasDependencies;
  sourceUrl: string | null;
  observeViewport(viewport: HTMLElement): void;
  onAddressChange(value: string): void;
  onSubmitAddress(value: string): void | Promise<void>;
  onNavigateHistory(direction: "back" | "forward" | "reload"): void | Promise<void>;
  onSelectTab(tabId: string): void | Promise<void>;
  onShare(browserId: string): void | Promise<void>;
  onStopSharing(browserId: string): void | Promise<void>;
  onTakeOver?(browserId: string): void | Promise<void>;
  onHandoff(takingControl: boolean): void | Promise<void>;
  onClosePopup(browserId: string, generation: string): void | Promise<void>;
  onCloseBrowser(): void | Promise<void>;
  onShowAccessInformation(): void | Promise<void>;
  onSelectViewport(presetId: string): void | Promise<void>;
  onViewportMenuOpenChange?(
    token: object,
    open: boolean,
  ): boolean | Promise<boolean>;
  appendOverflowActions?(menu: HTMLElement, toolbar: HTMLElement): void;
}

export function BrowserCanvas(props: BrowserCanvasProps): HTMLElement {
  const { state, dependencies } = props;
  const panel = document.createElement("section");
  panel.id = "shared-browser-panel";
  panel.className = "reference-browser-panel";
  panel.setAttribute("aria-label", "Shared browser");
  const direction = typeof document.createComment === "function"
    ? document.createComment(
      "THESIS: One quiet bar tells who drives; the toolbar only navigates. " +
      "OWN-WORLD: DESIGN.md Fluent 2 light; brand tint only while the agent drives. " +
      "STORY: The author sees the whole page, knows control, and switches in one click. " +
      "FIRST VIEWPORT: One-row toolbar, scaled page, bottom status bar. " +
      "FORM: Comp C status bar, no inset, plus the original Share button."
    )
    : null;
  if (direction) panel.append(direction);
  const status = dependencies.textElement("p", "", "reference-browser-status");
  status.id = "m1d-reference-browser-status";
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  const toolbar = document.createElement("div");
  toolbar.className = "reference-browser-toolbar";
  toolbar.setAttribute("role", "group");
  toolbar.setAttribute("aria-label", "Browser controls");
  const history = document.createElement("div");
  history.className = "reference-browser-history";
  history.setAttribute("role", "group");
  history.setAttribute("aria-label", "Page history");
  const navigationDisabled = state?.kind !== "ready" ||
    state.navigationStatus === "loading" || props.operationPending;
  history.append(
    dependencies.iconButton(
      "Back",
      "arrow-left",
      () => props.onNavigateHistory("back"),
      navigationDisabled || !state?.canGoBack,
      "m1d-browser-back",
      { title: "Back to the previous page." },
    ),
    dependencies.iconButton(
      "Forward",
      "arrow-right",
      () => props.onNavigateHistory("forward"),
      navigationDisabled || !state?.canGoForward,
      "m1d-browser-forward",
      { title: "Forward to the next page." },
    ),
    dependencies.iconButton(
      "Reload",
      "sync",
      () => props.onNavigateHistory("reload"),
      state?.kind !== "ready" || state.navigationStatus !== "loaded" || props.operationPending,
      "m1d-browser-reload",
      { title: "Reload this page." },
    ),
  );
  toolbar.append(history, createBrowserAddressBar(props));
  const actionStatusRow = document.createElement("div");
  actionStatusRow.className = "browser-agent-context-row";
  panel.append(toolbar, actionStatusRow);
  if ((props.agentState.tabs?.length ?? 0) > 1) {
    actionStatusRow.append(createBrowserTabs(props));
  }
  actionStatusRow.hidden = actionStatusRow.childElementCount === 0;

  const viewport = document.createElement("div");
  viewport.id = "m1d-reference-browser-viewport";
  viewport.className = "reference-browser-viewport";
  viewport.setAttribute("role", "region");
  viewport.setAttribute("aria-label", "Website viewport");
  const pageFrame = document.createElement("div");
  pageFrame.className = "reference-browser-page-frame";
  pageFrame.setAttribute("aria-hidden", "true");
  pageFrame.hidden = true;
  const overlaySnapshot = document.createElement("img");
  overlaySnapshot.className = "reference-browser-overlay-snapshot";
  overlaySnapshot.alt = "";
  overlaySnapshot.hidden = true;
  pageFrame.append(overlaySnapshot);
  viewport.append(pageFrame);
  if (state?.kind !== "ready" || !state.address || state.address === "about:blank") {
    viewport.append(createBrowserEmptyState(props));
  }
  panel.append(viewport);
  props.observeViewport(viewport);
  appendBrowserCanvasControls(panel, toolbar, props);

  status.textContent = props.opening
    ? "Opening the app browser…"
    : state?.kind === "ready"
      ? props.notice || (state.navigationStatus === "loaded"
        ? "Page content stays local until you add a snapshot to Chat."
        : "Enter a URL above and press Enter to open it.")
      : /^(Browser closed\.|The reference browser stopped\.)$/u.test(props.notice)
        ? ""
        : dependencies.errorText(props.notice);
  const statusRow = document.createElement("div");
  statusRow.className = "reference-browser-status-row";
  statusRow.hidden = !status.textContent;
  statusRow.append(status);
  viewport.prepend(statusRow);
  return panel;
}

export function createBrowserEmptyState(props: BrowserCanvasProps): HTMLElement {
  const { sourceUrl, dependencies } = props;
  const sourceHost = sourceUrl ? safeHost(sourceUrl) : "";
  const empty = sourceUrl
    ? emptyBrowserState(
      dependencies,
      "The browser is closed",
      `Reopen ${sourceHost} to keep working on this Pack, or enter another address.`,
    )
    : emptyBrowserState(
      dependencies,
      "Open a website",
      "Enter a URL above to inspect a source page in this workspace.",
    );
  if (sourceUrl) {
    empty.append(dependencies.button(`Reopen ${sourceHost}`, () => {
      props.onAddressChange(sourceUrl);
      void props.onSubmitAddress(sourceUrl);
    }, { className: "button button-primary" }));
  }
  return empty;
}

export function appendBrowserCanvasControls(
  panel: HTMLElement,
  toolbar: HTMLElement,
  props: BrowserCanvasProps,
): void {
  const { browserState: state, agentState } = {
    browserState: props.state,
    agentState: props.agentState,
  };
  const sharedHere = props.packShareEligible && agentState.sharing &&
    agentState.browserId === state?.browserId;
  const controls = document.createElement("div");
  controls.className = "reference-browser-controls";
  controls.setAttribute("role", "group");
  controls.setAttribute("aria-label", "Browser access");
  const share = props.dependencies.iconButton(
    sharedHere ? "Shared" : "Share",
    "share-screen",
    () => {
      if (!state || !props.packShareEligible) return;
      if (sharedHere) void props.onStopSharing(state.browserId);
      else if (state.kind === "ready") void props.onShare(state.browserId);
    },
    props.operationPending || props.takeoverPending === true ||
      !props.packShareEligible || !state ||
      (!sharedHere && (state.kind !== "ready" || state.navigationStatus === "loading")),
    "m1d-browser-share",
    {
      text: sharedHere ? "Shared" : "Share",
      className: `reference-browser-share-button${sharedHere ? " is-shared" : ""}`,
    },
  );
  share.setAttribute("aria-pressed", String(sharedHere));
  controls.append(share);

  const overflow = document.createElement("div");
  overflow.className = "reference-browser-overflow";
  const menu = document.createElement("div");
  menu.id = "m1d-browser-overflow-menu";
  menu.className = "reference-browser-overflow-menu";
  menu.setAttribute("role", "group");
  menu.setAttribute("aria-label", "More browser actions");
  menu.hidden = true;
  const more = props.dependencies.iconButton("More browser actions", "more", () => {
    menu.hidden = !menu.hidden;
    more.setAttribute("aria-expanded", String(!menu.hidden));
    if (!menu.hidden) menu.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, false, "m1d-browser-more");
  more.setAttribute("aria-haspopup", "true");
  more.setAttribute("aria-expanded", "false");
  more.setAttribute("aria-controls", menu.id);
  menu.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    menu.hidden = true;
    more.setAttribute("aria-expanded", "false");
    more.focus();
  });
  const addMenuAction = (
    label: string,
    action: () => void | Promise<void>,
    disabled: boolean,
    id: string,
  ): void => {
    const item = props.dependencies.button(label, () => {
      menu.hidden = true;
      more.setAttribute("aria-expanded", "false");
      void action();
    }, { className: "button button-quiet reference-browser-overflow-item", disabled });
    item.id = id;
    menu.append(item);
  };
  if (state && sharedHere) {
    addMenuAction(
      "Take control",
      () => (props.onTakeOver ?? props.onStopSharing)(state.browserId),
      props.takeoverPending === true,
      "m1d-browser-take-control",
    );
  } else if (state && (state.controlState === "app" || state.controlState === "manual")) {
    const takingControl = state.controlState === "app";
    addMenuAction(
      takingControl ? "Take control" : "Return control",
      () => takingControl
        ? (props.onTakeOver
            ? props.onTakeOver(state.browserId)
            : props.onHandoff(true))
        : props.onHandoff(false),
      state.kind !== "ready" || !state.visible || state.overlayHidden ||
        (takingControl ? props.takeoverPending === true : props.operationPending),
      takingControl ? "m1d-browser-take-control" : "m1d-browser-return-control",
    );
  }
  addMenuAction(
    "Browser access information",
    props.onShowAccessInformation,
    false,
    "m1d-browser-safety",
  );
  if (state?.popupStatus && state.popupStatus !== "none") {
    addMenuAction(
      "Close sign-in window",
      () => props.onClosePopup(state.browserId, state.popupGeneration ?? ""),
      props.operationPending || !state.popupGeneration,
      "m1d-browser-close-popup",
    );
  }
  addMenuAction("Close browser", props.onCloseBrowser, props.operationPending, "m1d-browser-close");
  props.appendOverflowActions?.(menu, toolbar);
  overflow.append(more, menu);
  controls.append(overflow);
  toolbar.append(controls);

  const notice = props.dependencies.textElement(
    "p",
    (agentState.error ? props.dependencies.errorText(agentState.error) : "") ||
      (sharedHere
        ? "The agent can read and act on this page without asking while sharing is on."
        : "Sharing is off. The agent cannot read or control this page."),
    `reference-browser-agent-status${agentState.error ? "" : " visually-hidden"}`,
  );
  notice.setAttribute("role", "status");
  notice.setAttribute("aria-live", "polite");
  panel.append(notice);

  const agentDriving = browserAgentIsDriving(props);
  const statusBar = document.createElement("div");
  statusBar.className = `reference-browser-status-bar${agentDriving ? " is-agent-driving" : ""}`;
  statusBar.hidden = state?.kind !== "ready";
  const driver = document.createElement("div");
  driver.className = "reference-browser-driver";
  driver.append(props.dependencies.fluentIcon(
    agentDriving ? "sparkle" : "globe",
    "reference-browser-driver-icon",
  ));
  const action = agentDriving && agentState.action
    ? browserAgentActionStatus(agentState.action.label)
    : null;
  const statusText = browserDriverStatusText(state, agentDriving, action?.label ?? null);
  const activity = props.dependencies.textElement(
    "span",
    statusText,
    "reference-browser-driver-label reference-browser-driver-label-full",
  );
  activity.setAttribute("aria-live", "polite");
  activity.title = statusText;
  driver.append(activity);
  if (action && action.completed !== null && action.total !== null) {
    const progress = document.createElement("span");
    progress.className = "reference-browser-progress";
    progress.setAttribute("role", "progressbar");
    progress.setAttribute("aria-valuemin", "0");
    progress.setAttribute("aria-valuemax", String(action.total));
    progress.setAttribute("aria-valuenow", String(action.completed));
    const fill = document.createElement("span");
    fill.style.width = `${Math.min(100, action.completed / action.total * 100)}%`;
    progress.append(fill);
    driver.append(progress);
  }
  statusBar.append(driver);
  const systemOneState = systemOneDriverIndicatorState(
    props.systemOneDriver?.selected === true,
    props.systemOneDriver?.ready === true,
  );
  const systemOneIndicator = props.dependencies.textElement(
    "span",
    systemOneState.text,
    systemOneState.className,
  );
  systemOneIndicator.id = "m1d-browser-systemone";
  systemOneIndicator.setAttribute("role", "status");
  systemOneIndicator.setAttribute("aria-live", "polite");
  systemOneIndicator.setAttribute("aria-label", systemOneState.accessibleLabel);
  systemOneIndicator.title = systemOneState.accessibleLabel;
  statusBar.append(systemOneIndicator);
  if (agentDriving) {
    const takeover = props.dependencies.button("Take over", () => {
      if (state) void (props.onTakeOver ?? props.onStopSharing)(state.browserId);
    }, {
      className: "button button-quiet reference-browser-driver-action",
      disabled: props.takeoverPending || !state,
    });
    takeover.id = "m1d-browser-takeover";
    statusBar.append(takeover);
  }
  const divider = document.createElement("span");
  divider.className = "reference-browser-status-divider";
  divider.setAttribute("aria-hidden", "true");
  statusBar.append(divider);
  statusBar.append(createViewportMenu(props));
  panel.append(statusBar);
}

export function resolveSystemOneBrowserDriver(
  browserDefault: string | undefined,
  legacyDriver: "standard" | "decision-1",
  ready: boolean,
): { selected: boolean; ready: boolean } {
  const selectedDriver = browserDefault === "standard" || browserDefault === "decision-1"
    ? browserDefault
    : legacyDriver;
  return {
    selected: selectedDriver === "decision-1",
    ready,
  };
}

export function systemOneDriverIndicatorState(
  selected: boolean,
  ready: boolean,
): {
  enabled: boolean;
  text: string;
  className: string;
  accessibleLabel: string;
} {
  const enabled = selected && ready;
  return {
    enabled,
    text: `SystemOne · ${enabled ? "Enabled" : "Disabled"}`,
    className: `reference-browser-systemone${enabled ? " is-enabled" : " is-disabled"}`,
    accessibleLabel: enabled
      ? "SystemOne browser driver: enabled. Decision-1 is selected and ready."
      : selected
        ? "SystemOne browser driver: disabled. Decision-1 is selected but its connection is not ready."
        : "SystemOne browser driver: disabled. Decision-1 is not selected.",
  };
}

export function browserUserHasControl(
  state: ReferenceBrowserStateV3 | null,
  agentDriving: boolean,
): boolean {
  return !agentDriving &&
    state?.kind === "ready" &&
    state.active === true &&
    state.visible &&
    !state.overlayHidden &&
    state.controlState === "manual" &&
    state.manualInputEnabled === true;
}

export function browserDriverStatusText(
  state: ReferenceBrowserStateV3 | null,
  agentDriving: boolean,
  actionLabel?: string | null,
): string {
  if (agentDriving) {
    return actionLabel
      ? `Agent is ${actionLabel.charAt(0).toLowerCase()}${actionLabel.slice(1)}`
      : "Agent is using this tab";
  }
  if (browserUserHasControl(state, false)) return "You are browsing";
  if (state?.controlState === "taking-over") return "Taking control…";
  if (state?.controlState === "returning") return "Returning control…";
  if (state?.controlState === "app") return "App controls this tab";
  if (state?.kind === "ready" &&
      (!state.visible || state.overlayHidden || state.active !== true)) {
    return "Browser view is hidden";
  }
  if (state?.kind === "ready" && state.controlState === "manual" &&
      state.manualInputEnabled !== true) {
    return "Browser input is disabled";
  }
  return "Browser is stopped";
}

export function browserAgentIsDriving(props: Pick<
  BrowserCanvasProps,
  "state" | "agentState" | "packShareEligible" | "activeTurn"
>): boolean {
  return props.packShareEligible &&
    Boolean(props.activeTurn) &&
    props.state?.kind === "ready" &&
    props.agentState.sharing &&
    props.agentState.browserId === props.state.browserId &&
    props.agentState.error === null;
}

export function browserAgentActionStatus(label: string): {
  label: string;
  completed: number | null;
  total: number | null;
} {
  const text = label.replace(/^Agent is\s+/u, "");
  const match = /^(.*?)(?:\s+)([\d,]+)\s+of\s+([\d,]+)$/u.exec(text);
  if (!match) return { label: text, completed: null, total: null };
  const completed = Number(match[2]!.replaceAll(",", ""));
  const total = Number(match[3]!.replaceAll(",", ""));
  if (!Number.isFinite(completed) || !Number.isFinite(total) || total <= 0) {
    return { label: text, completed: null, total: null };
  }
  return { label: match[1]!, completed, total };
}

export function createBrowserAddressBar(props: BrowserCanvasProps): HTMLFormElement {
  const form = document.createElement("form");
  form.className = "reference-browser-address";
  form.setAttribute("role", "group");
  form.setAttribute("aria-label", "Address and navigation");
  const address = document.createElement("input");
  address.type = "text";
  address.value = props.addressValue || props.state?.address || "";
  address.placeholder = "Enter a URL";
  address.id = "m1d-reference-browser-address";
  address.setAttribute("aria-label", "Website address");
  address.disabled = props.operationPending;
  address.addEventListener("input", () => props.onAddressChange(address.value));
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void props.onSubmitAddress(address.value);
  });
  address.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    address.value = props.state?.address ?? "";
    props.onAddressChange(address.value);
    address.setSelectionRange(address.value.length, address.value.length);
  });
  form.append(props.dependencies.fluentIcon(
    "globe",
    "reference-browser-address-icon",
  ), address);
  return form;
}

function createBrowserTabs(props: BrowserCanvasProps): HTMLElement {
  const tabs = document.createElement("div");
  tabs.className = "browser-agent-tabs";
  tabs.setAttribute("role", "tablist");
  tabs.setAttribute("aria-label", "Workspace browser tabs");
  const openTabs = props.agentState.tabs ?? [];
  const labels = browserTabLabels(openTabs);
  for (let index = 0; index < openTabs.length; index++) {
    const tab = openTabs[index]!;
    const item = document.createElement("button");
    item.type = "button";
    item.className = `browser-agent-tab${tab.active ? " active" : ""}`;
    item.setAttribute("role", "tab");
    item.setAttribute("aria-selected", String(tab.active));
    item.tabIndex = tab.active ? 0 : -1;
    item.textContent = labels[index]!;
    item.title = tab.address;
    item.addEventListener("click", () => { void props.onSelectTab(tab.tabId); });
    item.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      const siblings = Array.from(tabs.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
      const index = siblings.indexOf(item);
      const next = siblings[(index + (event.key === "ArrowRight" ? 1 : -1) + siblings.length) %
        siblings.length];
      next?.focus();
      next?.click();
    });
    tabs.append(item);
  }
  return tabs;
}

function createViewportMenu(props: BrowserCanvasProps): HTMLDetailsElement {
  const viewportMenu = document.createElement("details");
  viewportMenu.id = "m1d-browser-viewport";
  viewportMenu.className = "reference-browser-viewport-menu";
  const overlayToken = {};
  let menuGeneration = 0;
  let desiredOpen = false;
  let opening: Promise<void> | null = null;
  const changeOverlay = (open: boolean): boolean | Promise<boolean> =>
    props.onViewportMenuOpenChange?.(overlayToken, open) ?? true;
  const close = async (): Promise<void> => {
    desiredOpen = false;
    menuGeneration++;
    opening = null;
    viewportMenu.open = false;
    await changeOverlay(false);
  };
  const open = async (): Promise<void> => {
    if (desiredOpen) {
      await close();
      return;
    }
    desiredOpen = true;
    const generation = ++menuGeneration;
    opening = Promise.resolve(changeOverlay(true)).then((accepted) => {
      if (generation !== menuGeneration || !desiredOpen) return;
      if (!accepted || !viewportMenu.isConnected) {
        desiredOpen = false;
        viewportMenu.open = false;
        void changeOverlay(false);
        return;
      }
      viewportMenu.open = true;
    }).finally(() => {
      if (generation === menuGeneration) opening = null;
    });
    await opening;
  };
  const closeOnOutsideClick = (event: Event): void => {
    if (!viewportMenu.isConnected) {
      document.removeEventListener("click", closeOnOutsideClick);
      void close();
      return;
    }
    if (!(event.target instanceof Node) || viewportMenu.contains(event.target)) return;
    if (desiredOpen || opening) {
      void close();
    }
  };
  const viewportTrigger = document.createElement("summary");
  viewportTrigger.className = "reference-browser-viewport-select";
  viewportTrigger.setAttribute("aria-label", "Page viewport");
  viewportTrigger.append(
    props.dependencies.textElement("span", "", "reference-browser-viewport-name"),
    props.dependencies.textElement("span", "", "reference-browser-viewport-size"),
    props.dependencies.textElement("span", "", "reference-browser-viewport-scale"),
    props.dependencies.fluentIcon("chevron-down", "reference-browser-viewport-chevron"),
  );
  viewportTrigger.addEventListener("click", (event) => {
    if (props.state?.kind !== "ready") return;
    event.preventDefault();
    void open();
  });
  const viewportOptions = document.createElement("div");
  viewportOptions.className = "reference-browser-viewport-options";
  viewportOptions.setAttribute("role", "menu");
  viewportOptions.setAttribute("aria-label", "Viewport presets");
  for (const preset of props.viewportPresets) {
    const option = props.dependencies.button(preset.label, async () => {
      await close();
      await props.onSelectViewport(preset.id);
    }, {
      className: "button button-quiet reference-browser-viewport-option",
      disabled: props.state?.kind !== "ready",
    });
    option.setAttribute("role", "menuitemradio");
    option.setAttribute("aria-checked", String(preset.id === props.agentState.viewport?.id));
    viewportOptions.append(option);
  }
  viewportMenu.append(viewportTrigger, viewportOptions);
  if (props.state?.kind !== "ready") {
    viewportTrigger.setAttribute("aria-disabled", "true");
    viewportMenu.addEventListener("click", (event) => event.preventDefault());
  }
  viewportMenu.addEventListener("toggle", () => {
    if (viewportMenu.open) {
      document.addEventListener("click", closeOnOutsideClick);
    } else {
      document.removeEventListener("click", closeOnOutsideClick);
    }
    if (!viewportMenu.open && desiredOpen) void close();
  });
  viewportMenu.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || (!viewportMenu.open && !desiredOpen && !opening)) return;
    event.preventDefault();
    void close();
    viewportTrigger.focus();
  });
  return viewportMenu;
}

function emptyBrowserState(
  dependencies: BrowserCanvasDependencies,
  title: string,
  description: string,
): HTMLElement {
  return dependencies.emptyState("globe", title, description);
}

function safeHost(address: string): string {
  try {
    return new URL(address).hostname || address;
  } catch {
    return address;
  }
}

export function browserTabLabels(
  tabs: readonly { address: string }[],
): string[] {
  const hosts = tabs.map((tab) => safeHost(tab.address));
  const hostCounts = new Map<string, number>();
  for (const host of hosts) hostCounts.set(host, (hostCounts.get(host) ?? 0) + 1);
  const base = tabs.map((tab, index) => {
    const host = hosts[index]!;
    if ((hostCounts.get(host) ?? 0) < 2) return host;
    try {
      const url = new URL(tab.address);
      return `${host} · ${url.pathname || "/"}${url.search}${url.hash}`;
    } catch {
      return tab.address;
    }
  });
  const totals = new Map<string, number>();
  const seen = new Map<string, number>();
  for (const label of base) totals.set(label, (totals.get(label) ?? 0) + 1);
  return base.map((label) => {
    const total = totals.get(label) ?? 0;
    if (total < 2) return label;
    const occurrence = (seen.get(label) ?? 0) + 1;
    seen.set(label, occurrence);
    return `${label} · ${occurrence}`;
  });
}
