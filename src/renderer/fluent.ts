import React, { type ReactElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";
import {
  Badge,
  Button,
  Checkbox,
  Combobox,
  Dialog,
  DialogSurface,
  Dropdown,
  Field,
  FluentProvider,
  Input,
  Label,
  Listbox,
  Option,
  Text,
  Textarea,
  Switch,
  Tooltip,
  Menu,
  MenuTrigger,
  MenuPopover,
  MenuList,
  MenuItem,
  MessageBar,
  MessageBarBody,
  Spinner,
  webDarkTheme,
  webLightTheme
} from "@fluentui/react-components";
import {
  ArrowLeftRegular,
  ArrowDownloadRegular,
  ArrowRedoRegular,
  ArrowRightRegular,
  AddRegular,
  ArrowUpRegular,
  ArrowMaximizeRegular,
  ArrowMinimizeRegular,
  ArrowMoveRegular,
  ArrowSyncRegular,
  ArrowUndoRegular,
  CheckmarkRegular,
  ChevronDownRegular,
  ChevronRightRegular,
  ChevronUpRegular,
  ChatRegular,
  DeleteRegular,
  DismissRegular,
  DocumentRegular,
  EditRegular,
  FolderOpenRegular,
  HomeRegular,
  ImageOffRegular,
  ImageRegular,
  InfoRegular,
  LinkRegular,
  ShareRegular,
  GlobeRegular,
  MicRegular,
  MoreHorizontalRegular,
  PanelLeft20Regular,
  PanelLeftContractRegular,
  PanelLeftExpandRegular,
  PanelRightContractRegular,
  PanelRightExpandRegular,
  SaveRegular,
  SearchRegular,
  ShieldRegular,
  SparkleRegular,
  SettingsRegular,
  ShareScreenStartRegular,
  SquareMultipleRegular,
  SquareRegular,
  StopRegular,
  SubtractRegular,
  VideoRegular,
  WarningRegular
} from "@fluentui/react-icons";
import { renderChatMarkdown } from "./chat-markdown.js";
import {
  Organization24Regular,
  MailInbox24Regular,
  Board24Regular,
  Pulse24Regular,
  Flowchart24Regular,
  Cube24Regular,
  Desktop24Regular,
} from "@fluentui/react-icons";
import { copilotIconPaths } from "./icons.js";
import { ComposerSettings, type ComposerSettingsState } from "./composer-settings.js";
import {
  PackChatActivity,
} from "./pack-chat-activity.js";
import type { PackChatActivityViewState } from "../shared/pack-chat-activity.js";
import { PackChatToolStatusIndicator } from "./pack-chat-tool-status.js";
import type { PackChatToolStatusV1 } from "../shared/pack-chat-tool-status.js";

export const fluentIcons = {
  director: Organization24Regular,
  inbox: MailInbox24Regular,
  board: Board24Regular,
  activity: Pulse24Regular,
  tree: Flowchart24Regular,
  pack: Cube24Regular,
  monitor: Desktop24Regular,
  add: AddRegular,
  download: ArrowDownloadRegular,
  "arrow-left": ArrowLeftRegular,
  "arrow-right": ArrowRightRegular,
  "arrow-redo": ArrowRedoRegular,
  move: ArrowMoveRegular,
  sync: ArrowSyncRegular,
  undo: ArrowUndoRegular,
  maximize: SquareRegular,
  "panel-maximize": ArrowMaximizeRegular,
  "panel-restore": ArrowMinimizeRegular,
  restore: SquareMultipleRegular,
  check: CheckmarkRegular,
  chat: ChatRegular,
  "chevron-down": ChevronDownRegular,
  "chevron-right": ChevronRightRegular,
  "chevron-up": ChevronUpRegular,
  delete: DeleteRegular,
  dismiss: DismissRegular,
  document: DocumentRegular,
  edit: EditRegular,
  folder: FolderOpenRegular,
  home: HomeRegular,
  globe: GlobeRegular,
  image: ImageRegular,
  "image-off": ImageOffRegular,
  info: InfoRegular,
  link: LinkRegular,
  microphone: MicRegular,
  more: MoreHorizontalRegular,
  "panel-left": PanelLeft20Regular,
  "panel-left-contract": PanelLeftContractRegular,
  "panel-left-expand": PanelLeftExpandRegular,
  "panel-right-contract": PanelRightContractRegular,
  "panel-right-expand": PanelRightExpandRegular,
  save: SaveRegular,
  search: SearchRegular,
  share: ShareRegular,
  sparkle: SparkleRegular,
  "share-screen": ShareScreenStartRegular,
  send: ArrowUpRegular,
  shield: ShieldRegular,
  settings: SettingsRegular,
  stop: StopRegular,
  subtract: SubtractRegular,
  warning: WarningRegular,
  video: VideoRegular
} as const;

export type FluentIconName = keyof typeof fluentIcons;

const colorScheme = typeof matchMedia === "function"
  ? matchMedia("(prefers-color-scheme: dark)")
  : null;
let activeTheme = colorScheme?.matches
  ? webDarkTheme
  : webLightTheme;
const mountedRoots = new Set<MountedRoot>();
const themeProviders = new Set<HTMLElement>();
type DocumentMenuAction = {
  label: string;
  ariaLabel?: string;
  disabled?: boolean;
  iconName?: FluentIconName;
  onClick(): void;
};
const documentMenuUpdates = new WeakMap<HTMLElement, (actions: DocumentMenuAction[]) => void>();
const buttonUpdates = new WeakMap<HTMLButtonElement, {
  setTooltip(value: string): void;
  setIcon(name?: FluentIconName): void;
  setState(state: { disabled?: boolean; ariaLabel?: string }): void;
  update(update: {
    tooltip?: string;
    icon?: FluentIconName | undefined;
    disabled?: boolean;
    ariaLabel?: string;
    children?: ReactNode;
  }): void;
}>();
let rootsObserver: MutationObserver | undefined;
let nativeOverlayVisibility:
  | ((token: object, open: boolean) => void | Promise<void>)
  | undefined;

export function setFluentOverlayVisibilityHandler(
  handler: (token: object, open: boolean) => void | Promise<void>
): void {
  nativeOverlayVisibility = handler;
}

function useFluentOverlayVisibility(
  onOpenChange?: (event: unknown, data: { open: boolean }) => void
): {
  open: boolean;
  onOpenChange(event: unknown, data: { open: boolean }): void;
} {
  const token = React.useRef<object>({});
  const sequence = React.useRef(0);
  const mounted = React.useRef(true);
  const [open, setOpen] = React.useState(false);
  React.useEffect(() => {
    return () => {
      mounted.current = false;
      sequence.current++;
      void nativeOverlayVisibility?.(token.current, false);
    };
  }, []);
  return {
    open,
    onOpenChange: (event, data) => {
      const nextSequence = ++sequence.current;
      onOpenChange?.(event, data);
      if (!data.open) {
        setOpen(false);
        void nativeOverlayVisibility?.(token.current, false);
        return;
      }
      void Promise.resolve(nativeOverlayVisibility?.(token.current, true)).then(() => {
        if (mounted.current && sequence.current === nextSequence) setOpen(true);
      }).catch(() => {
        if (mounted.current && sequence.current === nextSequence) setOpen(false);
      });
    }
  };
}

function FluentOverlayMenu(
  props: React.ComponentProps<typeof Menu>
): ReactElement {
  const overlay = useFluentOverlayVisibility();
  const onOpenChange = props.onOpenChange;
  return React.createElement(
    Menu,
    {
      ...props,
      open: overlay.open,
      onOpenChange: (event, data) => {
        onOpenChange?.(event, data);
        overlay.onOpenChange(event, data);
      }
    },
    props.children
  );
}

interface MountedRoot {
  container: HTMLElement;
  root: Root;
  unmount(): void;
  render(): void;
}

export interface FluentDialogElement extends HTMLDivElement {
  readonly open: boolean;
  showModal(): void;
  close(): void;
  remove(): void;
}

function themeVariables<T extends object>(theme: T): string {
  return Object.entries(theme)
    .map(([name, value]) => `--${name}:${String(value)};`)
    .join("");
}

function mountFluentRoot(
  container: HTMLElement,
  renderNode: () => ReactNode
): MountedRoot {
  let active = false;
  let root: Root;
  const mounted = {
    container,
    get root(): Root {
      return root;
    },
    unmount(): void {
      if (!active) return;
      active = false;
      mountedRoots.delete(mounted);
      root.unmount();
    },
    render(): void {
      if (!active) {
        root = createRoot(container);
        active = true;
        mountedRoots.add(mounted);
      }
      flushSync(() => {
        root.render(
          React.createElement(
            FluentProvider,
            { theme: activeTheme, dir: "ltr", targetDocument: document },
            renderNode()
          )
        );
      });
    }
  } satisfies MountedRoot;
  mounted.render();
  const provider = container.querySelector<HTMLElement>(".fui-FluentProvider");
  if (!provider) {
    throw new Error("Fluent UI did not mount a provider.");
  }
  themeProviders.add(provider);
  setProviderTheme(provider, activeTheme);
  return mounted;
}

function createFluentHost(className = ""): HTMLDivElement {
  const host = document.createElement("div");
  host.className = `fluent-react-root${className ? ` ${className}` : ""}`;
  host.style.display = "contents";
  return host;
}

function createFluentNode(
  renderNode: () => ReactNode,
  className = ""
): { host: HTMLDivElement; mounted: MountedRoot } {
  const host = createFluentHost(className);
  return { host, mounted: mountFluentRoot(host, renderNode) };
}

export function parkFluentControlsBeforeReplace(
  owner: HTMLElement,
  parking: HTMLElement,
  controls: readonly HTMLElement[],
): void {
  parking.append(...controls.filter((control) => owner.contains(control)));
}

function installThemeStyles(): void {
  let styles = document.querySelector<HTMLStyleElement>("#fui-theme-tokens");
  if (!styles) {
    styles = document.createElement("style");
    styles.id = "fui-theme-tokens";
    document.head.append(styles);
  }
  styles.textContent = `:root { color-scheme: ${activeTheme === webDarkTheme ? "dark" : "light"}; ${themeVariables(activeTheme)} }`;
}

function setProviderTheme(provider: HTMLElement, theme: typeof activeTheme): void {
  for (const [name, value] of Object.entries(theme)) {
    provider.style.setProperty(`--${name}`, String(value));
  }
  provider.style.colorScheme = theme === webDarkTheme ? "dark" : "light";
}

export function installFluentProvider(root: HTMLElement): void {
  installOverflowTooltips(root.ownerDocument);
  rootsObserver ??= new MutationObserver(() => {
    for (const mounted of mountedRoots) {
      if (!mounted.container.isConnected) {
        mounted.unmount();
      }

    }
    for (const provider of themeProviders) {
      if (!provider.isConnected) {
        themeProviders.delete(provider);
      }
    }
  });
  rootsObserver.observe(document.documentElement, { childList: true, subtree: true });
  const appContent = Array.from(root.childNodes);
  root.replaceChildren();
  let moved = false;
  const surface = React.createElement("div", {
    className: "fluent-app-surface",
    ref: (element: HTMLDivElement | null) => {
      if (element && !moved) {
        element.append(...appContent);
        moved = true;
      }
    }
  });
  const mounted = mountFluentRoot(root, () => surface);
  root.classList.add("fluent-app-root");
  installThemeStyles();
  colorScheme?.addEventListener("change", (event) => {
    activeTheme = event.matches ? webDarkTheme : webLightTheme;
    installThemeStyles();
    for (const provider of themeProviders) {
      setProviderTheme(provider, activeTheme);
    }
  });
  mounted.container.classList.add("fluent-app-root");
}

function installOverflowTooltips(owner: Document): void {
  const labels = ".nav-label, .project-nav-title, .canvas-tab-label, .canvas-header h2, .changes-edition-name, .changes-group-title, .chat-mention-label, .chat-context-chip-label, .composer-trigger-label, .settings-header h2, .settings-project-name, .settings-project-path, .recent-project-path, .fui-MenuItem__content, .fui-MenuItem__secondaryContent";
  const observed = new Set<HTMLElement>();
  const measure = (label: HTMLElement): boolean => {
    const truncated = label.clientWidth > 0 && label.scrollWidth > label.clientWidth;
    label.classList.toggle("is-truncated", truncated);
    if (!truncated && label === target && !label.closest("[data-label-tip]")) hide();
    return truncated;
  };
  const resizeObserver = new ResizeObserver(entries => {
    for (const entry of entries) measure(entry.target as HTMLElement);
  });
  let scheduled = false;
  const refresh = (): void => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      for (const label of observed) {
        if (!label.isConnected) { resizeObserver.unobserve(label); observed.delete(label); }
      }
      for (const label of Array.from(owner.querySelectorAll<HTMLElement>(labels))) {
        if (!observed.has(label)) { observed.add(label); resizeObserver.observe(label); }
        measure(label);
        if (label.clientWidth && !label.closest("button, a, [role=button], [role=tab], [role=menuitem], [role=menuitemradio], [tabindex]")) label.tabIndex = 0;
      }
      if (target && !target.isConnected) hide();
    });
  };
  let target: HTMLElement | undefined;
  let content = "";
  let visible = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooltipId = "overflow-label-tooltip";
  const { host, mounted } = createFluentNode(() => visible && target ? React.createElement(
    Tooltip,
    {
      content: { children: content, id: tooltipId },
      relationship: "description",
      visible,
      positioning: { target: target ?? null },
      withArrow: true
    },
    React.createElement("span", { "aria-hidden": true })
  ) : null);
  owner.body.append(host);
  const hide = (): void => {
    if (!target && !visible) return;
    clearTimeout(timer);
    if (target?.getAttribute("aria-describedby") === tooltipId) target.removeAttribute("aria-describedby");
    target = undefined;
    visible = false;
    queueMicrotask(() => mounted.render());
  };
  const findOverflow = (start: HTMLElement): HTMLElement | undefined => {
    const control = start.closest<HTMLElement>("button, a, [role=button], [role=tab], [role=menuitem], [role=menuitemradio]") ?? start;
    return [control, ...Array.from(control.querySelectorAll<HTMLElement>("*"))].find(element =>
      element.matches(labels) && measure(element)
    );
  };
  const show = (event: Event): void => {
    if (!(event.target instanceof HTMLElement)) return;
    const explanation = event.target.closest<HTMLElement>("[data-label-tip]");
    const overflow = findOverflow(event.target);
    const next = overflow ?? explanation ?? undefined;
    if (next === target) return;
    hide();
    if (!next) return;
    target = next;
    content = [
      overflow ? explanation?.getAttribute("data-label-title") ?? overflow.textContent : "",
      explanation?.getAttribute("data-label-tip")
    ].filter(Boolean).join(" — ");
    timer = setTimeout(() => {
      if (!next.isConnected || (!explanation && !findOverflow(next))) { hide(); return; }
      visible = true;
      next.setAttribute("aria-describedby", tooltipId);
      mounted.render();
    }, 350);
  };
  owner.addEventListener("pointerover", show);
  owner.addEventListener("focusin", show);
  owner.addEventListener("pointerout", event => {
    if (event.relatedTarget instanceof Node && target?.closest("button, a, [role=button]")?.contains(event.relatedTarget)) return;
    hide();
  });
  owner.addEventListener("focusout", hide);
  owner.addEventListener("keydown", event => { if (event.key === "Escape") hide(); });
  owner.addEventListener("scroll", () => {
    const control = target?.closest("button, a, [role=button], [role=tab], [tabindex]") ?? target;
    if (!control?.contains(owner.activeElement)) hide();
  }, true);
  owner.defaultView?.addEventListener("resize", hide);
  new MutationObserver(refresh).observe(owner.body, {
    childList: true, characterData: true, subtree: true, attributes: true,
    attributeFilter: ["hidden", "dir", "style"]
  });
  refresh();
}

export function fluentNode(element: ReactElement): HTMLElement {
  return createFluentNode(() => element).host;
}

export function fluentDocumentMenu(
  label: string,
  actions: DocumentMenuAction[]
): HTMLElement {
  let currentActions = actions;
  let trigger: HTMLButtonElement | null = null;
  let opener: HTMLElement | null = null;
  const { host, mounted } = createFluentNode(() => React.createElement(FluentOverlayMenu, {
    onOpenChange: (event, data) => {
      if (data.open) return;
      requestAnimationFrame(() => opener?.focus());
    },
    children: [
    React.createElement(MenuTrigger, { key: "trigger", disableButtonEnhancement: true },
      React.createElement(Button, {
        appearance: "transparent", size: "small", className: "document-menu-trigger",
        "aria-label": label, icon: React.createElement(MoreHorizontalRegular),
        ref: (element: HTMLButtonElement | null) => { trigger = element; },
      })),
    React.createElement(MenuPopover, { key: "menu" },
      React.createElement(MenuList, { "aria-label": label },
        ...currentActions.map(action => React.createElement(MenuItem, {
          key: action.label, disabled: action.disabled ?? false, onClick: action.onClick,
          ...(action.ariaLabel ? { "aria-label": action.ariaLabel } : {}),
          ...(action.iconName ? { icon: React.createElement(fluentIcons[action.iconName]) } : {})
        }, action.label))))
  ] }));
  (host as unknown as { setMenuOpener(element: HTMLElement): void }).setMenuOpener = (element): void => {
    opener = element;
  };
  (host as unknown as { restoreMenuOpener(): void }).restoreMenuOpener = (): void => {
    requestAnimationFrame(() => opener?.focus());
  };
  host.classList.add("sidebar-document-menu");
  documentMenuUpdates.set(host, (nextActions) => {
    currentActions = nextActions;
    mounted.render();
  });
  return host;
}

export function bindFluentDocumentMenu(host: HTMLElement, menu: HTMLElement): void {
  const trigger = menu.querySelector<HTMLButtonElement>(".document-menu-trigger");
  const open = (event: Event): void => {
    event.preventDefault();
    if (!trigger) return;
    const invoking = host.ownerDocument.activeElement;
    (menu as HTMLElement & { setMenuOpener?(element: HTMLElement): void })
      .setMenuOpener?.(
        invoking instanceof HTMLElement && host.contains(invoking)
          ? invoking
          : event.target instanceof HTMLElement ? event.target : trigger,
      );
    trigger.click();
  };
  trigger?.addEventListener("click", (event) => {
    if (!event.isTrusted) return;
    (menu as HTMLElement & { setMenuOpener?(element: HTMLElement): void })
      .setMenuOpener?.(event.currentTarget as HTMLElement);
  });
  host.addEventListener("contextmenu", open);
  host.addEventListener("keydown", (event) => {
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) open(event);
  });
}

export function updateFluentDocumentMenu(host: HTMLElement, actions: DocumentMenuAction[]): void {
  const update = documentMenuUpdates.get(host);
  if (!update) {
    throw new Error("Fluent UI did not create a document menu.");
  }
  update(actions);
}

export function fluentChatError(
  text: string,
  requestId: string,
  retry: () => void,
  disabled: boolean,
  startNewSession?: { run: () => void; disabled: boolean },
  openLink?: (url: string) => void,
): HTMLElement {
  return fluentNode(React.createElement(MessageBar, { intent: "error", layout: "multiline" },
    React.createElement(MessageBarBody, null,
      React.createElement("div", {
        className: "chat-error-text",
        ref: (element: HTMLDivElement | null) => {
          if (!element) return;
          element.replaceChildren(openLink
            ? renderChatMarkdown(text, openLink)
            : document.createTextNode(text));
        },
      }),
      React.createElement(Button, { appearance: "subtle", size: "small", onClick: retry, disabled }, "Retry"),
      startNewSession
        ? React.createElement(Button, {
            appearance: "subtle", size: "small", onClick: startNewSession.run, disabled: startNewSession.disabled,
          }, "Start new session")
        : null,
      React.createElement("details", null,
        React.createElement("summary", null, "Details"),
        React.createElement("p", null, requestId ? `Request ID: ${requestId}` : "No request ID was returned.")
      )
    )));
}

export function fluentWarningCallout(text: string): HTMLElement {
  return fluentNode(React.createElement(
    MessageBar,
    { intent: "warning", layout: "multiline", className: "settings-warning-callout", role: "alert" },
    React.createElement(MessageBarBody, null, text)
  ));
}

export function fluentResourceError(text: string): HTMLElement {
  return fluentNode(React.createElement(MessageBar, { intent: "error", layout: "multiline", role: "alert" },
    React.createElement(MessageBarBody, null, text)));
}

export function fluentChatProgress(label: string): HTMLElement {
  return fluentNode(React.createElement(Spinner, { size: "tiny", label, labelPosition: "after" }));
}

export function fluentComposerSettings(initial: ComposerSettingsState): {
  host: HTMLElement;
  update(state: ComposerSettingsState): void;
} {
  let state = initial;
  const { host, mounted } = createFluentNode(
    () => React.createElement(ComposerSettings, { state }),
    "composer-settings-host"
  );
  return { host, update: (next) => { state = next; mounted.render(); } };
}

export function fluentPackChatActivity(initial: PackChatActivityViewState): {
  host: HTMLElement;
  update(state: PackChatActivityViewState): void;
  isMounted(): boolean;
} {
  let state = initial;
  const { host, mounted } = createFluentNode(
    () => React.createElement(PackChatActivity, { state }),
    "pack-chat-activity-host"
  );
  return {
    host,
    update: (next) => { state = next; mounted.render(); },
    isMounted: () => mountedRoots.has(mounted),
  };
}

export function fluentPackChatToolStatus(initial: PackChatToolStatusV1["status"]): {
  host: HTMLElement;
  update(status: PackChatToolStatusV1["status"]): void;
} {
  let state = initial;
  const { host, mounted } = createFluentNode(
    () => React.createElement(PackChatToolStatusIndicator, { status: state }),
    "pack-chat-tool-status-host"
  );
  return {
    host,
    update: (next) => { state = next; mounted.render(); },
  };
}

export function fluentText<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  value: string,
  className = ""
): HTMLElementTagNameMap[K] {
  let text = value;
  const { host, mounted } = createFluentNode(
    () => fluentTextElement(tag, text, className),
    className
  );
  const component = host.querySelector<HTMLElement>(".fui-Text");
  if (!component) {
    throw new Error("Fluent UI did not render text.");
  }
  bindHostClassName(host, component);
  Object.defineProperty(host, "textContent", {
    configurable: true,
    get: () => text,
    set: (value: string | null) => {
      text = value ?? "";
      mounted.render();
    }
  });
  return host as HTMLElementTagNameMap[K];
}

export function fluentTextElement<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  value: string,
  className = ""
): ReactElement {
  return React.createElement(Text, { as: tag as "span", className }, value);
}

export function fluentIconContainerElement(
  name: FluentIconName,
  className = ""
): ReactElement {
  return React.createElement(
    "span",
    { className, "aria-hidden": true },
    fluentIconElement(name)
  );
}

export function fluentLabel(value: string, htmlFor?: string): HTMLLabelElement {
  const host = fluentNode(React.createElement(Label, { htmlFor }, value));
  return host as unknown as HTMLLabelElement;
}

export function fluentSwitch(label: string, checked: boolean): HTMLElement {
  return fluentNode(React.createElement(Switch, { "aria-label": label, defaultChecked: checked }));
}

export function fluentBadge(
  value: string,
  color: "brand" | "danger" | "informative" | "severe" | "subtle" | "success" | "warning" = "subtle",
  className = ""
): HTMLDivElement {
  let text = value;
  const wrapText = className.split(/\s+/).includes("chat-context-chip");
  const { host, mounted } = createFluentNode(
    () => React.createElement(
      Badge,
      { appearance: "tint", color, className },
      wrapText
        ? React.createElement("span", { className: "chat-context-chip-label" }, text)
        : text
    ),
    className
  );
  const component = host.querySelector<HTMLElement>(".fui-Badge");
  if (!component) {
    throw new Error("Fluent UI did not render a badge.");
  }
  bindHostClassName(host, component);
  Object.defineProperty(host, "textContent", {
    configurable: true,
    get: () => text,
    set: (value: string | null) => {
      text = value ?? "";
      mounted.render();
    }
  });
  return host;
}

export function fluentIcon(name: FluentIconName, className = ""): HTMLElement {
  return fluentNode(fluentIconElement(name, className));
}

const staticIconTemplates = new Map<string, Element>();

// Use for glyphs that repeat in large lists. fluentIcon mounts one React root and one
// FluentProvider for each call. 1,435 icon tiles froze the renderer for 20 seconds.
export function fluentStaticIcon(name: FluentIconName, className = ""): Element {
  const key = `${name} ${className}`;
  let template = staticIconTemplates.get(key);
  if (!template) {
    const host = fluentIcon(name, className);
    template = host.querySelector("svg") ?? host;
    staticIconTemplates.set(key, template);
  }
  return template.cloneNode(true) as Element;
}

export function fluentIconElement(name: FluentIconName, className = ""): ReactElement {
  const Icon = fluentIcons[name];
  return React.createElement(Icon, { className, "aria-hidden": true });
}

export function fluentCopilotIcon(className = ""): HTMLElement {
  return fluentNode(fluentCopilotIconElement(className));
}

export function fluentCopilotIconElement(className = ""): ReactElement {
  return React.createElement(
    "svg",
    {
      className,
      viewBox: "0 0 24 24",
      fill: "currentColor",
      "data-icon": "copilot",
      "aria-hidden": true,
      focusable: "false"
    },
    ...copilotIconPaths.map((path, index) =>
      React.createElement("path", { d: path, key: index })
    )
  );
}

export function fluentBadgeElement(
  value: string,
  color: "brand" | "danger" | "informative" | "severe" | "subtle" | "success" | "warning",
  className: string,
  children?: ReactNode,
  options: Pick<React.ComponentProps<typeof Badge>, "appearance" | "shape" | "size"> = {}
): ReactElement {
  return React.createElement(
    Badge,
    { appearance: "tint", color, className, "aria-hidden": true, ...options },
    children ?? value
  );
}

export function fluentButton(
  children: ReactNode,
  props: Record<string, unknown> = {},
  iconName?: FluentIconName
): HTMLButtonElement {
  let tooltip = typeof props.title === "string" ? props.title : "";
  let currentIcon = iconName;
  let currentChildren = children;
  const buttonProps = { ...props };
  delete buttonProps.title;
  delete buttonProps.icon;
  const renderButton = (): ReactElement => {
    const icon = currentIcon
      ? React.createElement(fluentIcons[currentIcon], { "aria-hidden": true })
      : undefined;
    const resolvedButtonProps = {
      ...buttonProps,
      ...(icon ? { icon } : {})
    } as React.ComponentProps<typeof Button>;
    const button = React.createElement(
      Button,
      resolvedButtonProps,
      ...(Array.isArray(currentChildren) ? currentChildren : [currentChildren])
    );
    return tooltip
      ? React.createElement(
          Tooltip,
          { content: tooltip, relationship: "description", withArrow: true },
          button
        )
      : button;
  };
  const { host, mounted } = createFluentNode(
    renderButton,
    "fluent-button-host"
  );
  const control = host.querySelector<HTMLButtonElement>("button");
  if (!control) {
    throw new Error("Fluent UI did not render a button.");
  }
  const updates = {
    setTooltip(value: string) {
      updates.update({ tooltip: value });
    },
    setIcon(name?: FluentIconName) {
      updates.update({ icon: name });
    },
    setState(state: { disabled?: boolean; ariaLabel?: string }) {
      updates.update(state);
    },
    update(update: {
      tooltip?: string;
      icon?: FluentIconName | undefined;
      disabled?: boolean;
      ariaLabel?: string;
      children?: ReactNode;
    }) {
      if ("tooltip" in update) {
        tooltip = update.tooltip ?? "";
      }
      if ("icon" in update) {
        currentIcon = update.icon;
      }
      if (update.disabled !== undefined) {
        buttonProps.disabled = update.disabled;
      }
      if (update.ariaLabel !== undefined) {
        buttonProps["aria-label"] = update.ariaLabel;
      }
      if ("children" in update) {
        currentChildren = update.children;
      }
      mounted.render();
    }
  };
  buttonUpdates.set(control, updates);
  buttonUpdates.set(host as unknown as HTMLButtonElement, updates);
  bindButtonHost(host, control, () => tooltip, updates.setTooltip);
  return host as unknown as HTMLButtonElement;
}

export function fluentInput(
  props: Record<string, unknown> = {}
): HTMLSpanElement {
  const { value, ...otherProps } = props;
  const defaultValue = typeof value === "string" ? value : undefined;
  return fluentNode(
    React.createElement(Input, {
      ...otherProps,
      ...(defaultValue !== undefined ? { defaultValue } : {})
    } as React.ComponentProps<typeof Input>)
  ) as HTMLSpanElement;
}

export function fluentTextarea(
  props: Record<string, unknown> = {}
): HTMLSpanElement {
  const { value, ...otherProps } = props;
  const defaultValue = typeof value === "string" ? value : undefined;
  return fluentNode(
    React.createElement(Textarea, {
      ...otherProps,
      ...(defaultValue !== undefined ? { defaultValue } : {})
    } as React.ComponentProps<typeof Textarea>)
  ) as HTMLSpanElement;
}

export function fluentCheckbox(
  label: string,
  checked = false,
  className = ""
): HTMLSpanElement {
  return fluentNode(
    React.createElement(Checkbox, { label, defaultChecked: checked, className })
  ) as HTMLSpanElement;
}

function bindHostClassName(host: HTMLElement, component: HTMLElement): void {
  Object.defineProperties(host, {
    className: {
      configurable: true,
      get: () => component.className,
      set: (value: string) => {
        component.className = value;
        host.setAttribute("class", `fluent-react-root ${value}`);
      }
    },
    classList: {
      configurable: true,
      get: () => component.classList
    }
  });
}

function bindButtonHost(
  host: HTMLElement,
  button: HTMLButtonElement,
  getTooltip: () => string,
  setTooltip: (value: string) => void
): void {
  const nativeSetAttribute = host.setAttribute.bind(host);
  Object.defineProperties(host, {
    id: {
      configurable: true,
      get: () => button.id,
      set: (value: string) => {
        button.id = value;
      }
    },
    className: {
      configurable: true,
      get: () => button.className,
      set: (value: string) => {
        button.className = value;
        nativeSetAttribute("class", `fluent-react-root fluent-button-host`);
      }
    },
    classList: {
      configurable: true,
      get: () => button.classList
    },
    disabled: {
      configurable: true,
      get: () => button.disabled,
      set: (value: boolean) => {
        button.disabled = value;
      }
    },
    type: {
      configurable: true,
      get: () => button.type,
      set: (value: string) => {
        button.type = value as HTMLButtonElement["type"];
      }
    },
    title: {
      configurable: true,
      get: getTooltip,
      set: setTooltip
    },
    textContent: {
      configurable: true,
      get: () => button.textContent,
      set: (value: string | null) => {
        button.textContent = value;
      }
    },
    setAttribute: {
      configurable: true,
      value: (name: string, value: string) => {
        if (name.toLowerCase() === "title") {
          setTooltip(value);
        } else {
          button.setAttribute(name, value);
        }
      }
    },
    getAttribute: {
      configurable: true,
      value: (name: string) => name.toLowerCase() === "title"
        ? getTooltip() || null
        : button.getAttribute(name)
    },
    removeAttribute: {
      configurable: true,
      value: (name: string) => {
        if (name.toLowerCase() === "title") {
          setTooltip("");
        } else {
          button.removeAttribute(name);
        }
      }
    },
    addEventListener: {
      configurable: true,
      value: button.addEventListener.bind(button)
    },
    removeEventListener: {
      configurable: true,
      value: button.removeEventListener.bind(button)
    },
    focus: {
      configurable: true,
      value: button.focus.bind(button)
    },
    click: {
      configurable: true,
      value: button.click.bind(button)
    }
  });
}

export function setFluentTooltip(button: HTMLButtonElement, value: string): void {
  buttonUpdates.get(button)?.setTooltip(value);
  button.removeAttribute("title");
}

export function setFluentButtonIcon(
  button: HTMLButtonElement,
  name?: FluentIconName
): void {
  buttonUpdates.get(button)?.setIcon(name);
}

export function setFluentButtonState(
  button: HTMLButtonElement,
  state: { disabled?: boolean; ariaLabel?: string }
): void {
  buttonUpdates.get(button)?.setState(state);
}

export function updateFluentButton(
  button: HTMLButtonElement,
  update: {
    tooltip?: string;
    icon?: FluentIconName | undefined;
    disabled?: boolean;
    ariaLabel?: string;
    children?: ReactNode;
  }
): void {
  buttonUpdates.get(button)?.update(update);
}

export interface FluentDropdownOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface FluentMentionOption {
  value: string;
  label: string;
  kind: "edition" | "reference" | "browser" | "pack";
  detail: string;
}

export interface FluentMentionListElement extends HTMLDivElement {
  disabled: boolean;
  setOptions(options: FluentMentionOption[], activeValue?: string): void;
}

export interface FluentDropdownElement extends HTMLDivElement {
  value: string;
  disabled: boolean;
  setOptions(options: FluentDropdownOption[], selectedValue?: string): void;
}

interface FluentDropdownController {
  host: FluentDropdownElement;
  options: FluentDropdownOption[];
  value: string;
  disabled: boolean;
  ariaLabel: string;
  onChange(value: string): void;
  render(): void;
  resetSearch(): void;
}

function FluentDropdownView({
  controller,
  searchable
}: {
  controller: FluentDropdownController;
  searchable: boolean;
}): ReactElement {
  const [query, setQuery] = React.useState<string | undefined>();
  const overlay = useFluentOverlayVisibility();
  controller.resetSearch = () => setQuery(undefined);
  const selected = controller.options.find((option) => option.value === controller.value);
  const normalizedQuery = query?.trim().toLocaleLowerCase();
  const visibleOptions = normalizedQuery
    ? controller.options.filter((option) =>
        option.label.toLocaleLowerCase().includes(normalizedQuery) ||
        option.value.toLocaleLowerCase().includes(normalizedQuery)
      )
    : controller.options;
  const options = visibleOptions.map((option) =>
    React.createElement(
      Option,
      {
        key: option.value,
        value: option.value,
        text: option.label,
        ...(option.disabled ? { disabled: true } : {})
      },
      option.label
    )
  );
  const handleOptionSelect: NonNullable<
    React.ComponentProps<typeof Dropdown>["onOptionSelect"]
  > = (_event, data) => {
    if (typeof data.optionValue !== "string") {
      return;
    }
    controller.value = data.optionValue;
    setQuery(undefined);
    controller.render();
    controller.host.dispatchEvent(new Event("change", { bubbles: true }));
    controller.onChange(data.optionValue);
  };
  if (searchable) {
    return React.createElement(
      Combobox,
      {
        appearance: "outline",
        "aria-label": controller.ariaLabel,
        value: query ?? selected?.label ?? "",
        selectedOptions: selected ? [selected.value] : [],
        disabled: controller.disabled,
        freeform: false,
        open: overlay.open,
        onOpenChange: overlay.onOpenChange,
        onChange: (event) => setQuery(event.currentTarget.value),
        onOptionSelect: handleOptionSelect
      },
      ...options
    );
  }
  return React.createElement(
    Dropdown,
    {
      appearance: "outline",
      "aria-label": controller.ariaLabel,
      value: selected?.label ?? "",
      selectedOptions: selected ? [selected.value] : [],
      disabled: controller.disabled,
      open: overlay.open,
      onOpenChange: overlay.onOpenChange,
      onOptionSelect: handleOptionSelect
    },
    ...options
  );
}

interface FluentMentionListController {
  host: FluentMentionListElement;
  options: FluentMentionOption[];
  activeValue: string;
  disabled: boolean;
  onSelect(value: string): void;
  render(): void;
}

function FluentMentionListView({
  controller
}: {
  controller: FluentMentionListController;
}): ReactElement {
  const options = controller.options.map((option) => {
    const Icon = option.kind === "edition" ? DocumentRegular
      : option.kind === "browser" ? GlobeRegular
        : option.kind === "pack" ? SquareMultipleRegular : LinkRegular;
    const type = option.kind === "edition" ? "Edition"
      : option.kind === "browser" ? "Browser"
        : option.kind === "pack"
          ? option.detail.startsWith("Component Pack") ? "Component Pack" : "Icon Pack"
          : "Reference";
    return React.createElement(
      Option,
      {
        key: option.value,
        value: option.value,
        text: `${option.label} ${type} ${option.detail}`,
        disabled: controller.disabled
      },
      React.createElement(
        "span",
        { className: "chat-mention-option" },
        React.createElement(
          "span",
          { className: "chat-mention-option-icon", "aria-hidden": true },
          React.createElement(Icon)
        ),
        React.createElement(
          "span",
          { className: "chat-mention-option-copy" },
          React.createElement("span", { className: "chat-mention-option-name" }, option.label),
          React.createElement(
            "span",
            { className: "chat-mention-option-type" },
            `${type}${option.detail ? ` · ${option.detail}` : ""}`
          )
        )
      )
    );
  });
  return React.createElement(
    Listbox,
    {
      id: "chat-mention-listbox",
      "aria-label": "Available chat context",
      className: "chat-mention-listbox",
      selectedOptions: controller.activeValue ? [controller.activeValue] : [],
      onOptionSelect: (_event, data) => {
        if (!controller.disabled && typeof data.optionValue === "string") {
          controller.onSelect(data.optionValue);
        }
      }
    },
    ...options
  );
}

export function createFluentDropdown(
  options: FluentDropdownOption[],
  selectedValue: string,
  onChange: (value: string) => void,
  ariaLabel: string,
  searchable = false
): FluentDropdownElement {
  let mounted: MountedRoot;
  const host = createFluentHost("fluent-dropdown-host") as FluentDropdownElement;
  const controller: FluentDropdownController = {
    host,
    options,
    value: selectedValue,
    disabled: false,
    ariaLabel,
    onChange,
    render: () => mounted.render(),
    resetSearch: () => undefined
  };
  mounted = mountFluentRoot(host, () =>
    React.createElement(FluentDropdownView, { controller, searchable })
  );
  Object.defineProperties(host, {
    id: {
      configurable: true,
      get: () => host.getAttribute("id") ?? "",
      set: (value: string) => {
        host.setAttribute("id", value);
      }
    },
    value: {
      configurable: true,
      get: () => controller.value,
      set: (value: string) => {
        controller.value = value;
        controller.resetSearch();
        controller.render();
      }
    },
    disabled: {
      configurable: true,
      get: () => controller.disabled,
      set: (value: boolean) => {
        controller.disabled = value;
        controller.render();
      }
    },
    setOptions: {
      configurable: true,
      value: (next: FluentDropdownOption[], selected?: string) => {
        controller.options = next;
        if (selected !== undefined) {
          controller.value = selected;
        } else if (!next.some((option) => option.value === controller.value)) {
          controller.value = next.find((option) => !option.disabled)?.value ?? "";
        }
        controller.resetSearch();
        controller.render();
      }
    }
  });
  host.setAttribute("aria-label", ariaLabel);
  return host;
}

export function createFluentMentionList(
  options: FluentMentionOption[],
  activeValue: string,
  onSelect: (value: string) => void
): FluentMentionListElement {
  let mounted: MountedRoot;
  const host = createFluentHost("fluent-mention-list-host") as FluentMentionListElement;
  const controller: FluentMentionListController = {
    host,
    options,
    activeValue,
    disabled: false,
    onSelect,
    render: () => mounted.render()
  };
  mounted = mountFluentRoot(host, () =>
    React.createElement(FluentMentionListView, { controller })
  );
  Object.defineProperties(host, {
    disabled: {
      configurable: true,
      get: () => controller.disabled,
      set: (value: boolean) => {
        controller.disabled = value;
        controller.render();
      }
    },
    setOptions: {
      configurable: true,
      value: (next: FluentMentionOption[], active?: string) => {
        controller.options = next;
        controller.activeValue = next.some((option) => option.value === active)
          ? active ?? ""
          : next[0]?.value ?? "";
        controller.render();
      }
    }
  });
  return host;
}

export function fluentDialogFromElement(
  original: HTMLDialogElement
): FluentDialogElement {
  const dialogId = original.id;
  const className = original.className;
  const labelledBy = original.getAttribute("aria-labelledby") ?? undefined;
  const describedBy = original.getAttribute("aria-describedby") ?? undefined;
  const initialFocusContainer = original.hasAttribute("data-initial-focus-container");
  const settingsHeader = dialogId === "settings-dialog"
    ? original.querySelector<HTMLElement>(".settings-header")
    : null;
  const settingsTitle = settingsHeader?.querySelector<HTMLElement>("#settings-title")?.textContent?.trim();
  const contentNodes = Array.from(original.childNodes);
  const host = createFluentHost("fluent-dialog-controller");
  original.replaceWith(host);

  let mounted: MountedRoot;
  let surface: FluentDialogElement | undefined;
  let open = false;
  let disposed = false;
  let contentMoved = false;
  let returnFocus: HTMLElement | null = null;
  const setPortalVisibility = (visible: boolean): void => {
    const portal = surface?.parentElement;
    if (portal?.hasAttribute("data-portal-node")) {
      portal.style.visibility = visible ? "visible" : "hidden";
    }
  };
  const close = (): void => {
    if (!open || disposed) {
      return;
    }
    open = false;
    mounted.render();
    setPortalVisibility(false);
    surface?.dispatchEvent(new Event("close"));
    returnFocus?.focus();
    returnFocus = null;
  };
  const bindSurface = (element: HTMLDivElement | null): void => {
    if (!element) {
      return;
    }
    if (surface === element) {
      setPortalVisibility(open);
      return;
    }
    surface = element as FluentDialogElement;
    setPortalVisibility(open);
    Object.defineProperties(surface, {
      open: {
        configurable: true,
        get: () => open
      },
      showModal: {
        configurable: true,
        value: () => {
          if (open || disposed) {
            return;
          }
          returnFocus = document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null;
          surface?.removeAttribute("aria-hidden");
          open = true;
          setPortalVisibility(true);
          mounted.render();
          const initialFocusTarget =
            surface?.querySelector<HTMLElement>("[autofocus]:not([disabled])") ??
            (initialFocusContainer
              ? surface
              : surface?.querySelector<HTMLElement>(
                  'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"]):not([data-tabster-dummy])'
                ));
          initialFocusTarget?.focus();
        }
      },
      close: {
        configurable: true,
        value: close
      },
      remove: {
        configurable: true,
        value: () => {
          if (disposed) {
            return;
          }
          disposed = true;
          mounted.unmount();
          host.remove();
        }
      }
    });
  };
  const attachContent = (element: HTMLDivElement | null): void => {
    if (element && !contentMoved) {
      element.append(...contentNodes);
      contentMoved = true;
    }
  };
  const settingsCloseButton = settingsTitle
    ? React.createElement(Button, {
        id: "close-settings",
        appearance: "subtle",
        className: "settings-close",
        "aria-label": "Close settings",
        title: "Close settings",
        icon: React.createElement(DismissRegular)
      })
    : null;
  mounted = mountFluentRoot(host, () =>
    React.createElement(
      Dialog,
      {
        open,
        modalType: "modal",
        inertTrapFocus: true,
        unmountOnClose: false,
        children: React.createElement(
          DialogSurface,
          {
            id: dialogId,
            className,
            "aria-labelledby": labelledBy,
            "aria-describedby": describedBy,
            ...(initialFocusContainer ? { tabIndex: -1 } : {}),
            ref: bindSurface
          },
          settingsCloseButton,
          React.createElement("div", { className: "fluent-dialog-content", ref: attachContent })
        ),
        onOpenChange: (_event, data) => {
          if (!data.open && data.type === "escapeKeyDown") {
            const cancel = new Event("cancel", { cancelable: true });
            surface?.dispatchEvent(cancel);
            if (!cancel.defaultPrevented) close();
          }
        }
      }
    )
  );
  if (!surface) {
    throw new Error("Fluent UI did not mount the dialog surface.");
  }
  return surface;
}

export function fluentField(
  label: string,
  control: HTMLElement,
  hint?: string
): HTMLElement {
  const controlId = control.id || `field-${crypto.randomUUID()}`;
  control.id = controlId;
  const field = fluentNode(
    React.createElement(
      Field,
      {
        className: "field",
        label,
        ...(hint ? { hint } : {})
      },
      React.createElement("span", { "data-field-control": "" })
    )
  );
  const fieldLabel = field.querySelector<HTMLLabelElement>(".fui-Field__label");
  if (fieldLabel && control.classList.contains("fluent-dropdown-host")) {
    const combo = control.querySelector<HTMLElement>('[role="combobox"]');
    if (combo) {
      fieldLabel.id ||= `fluent-label-${crypto.randomUUID()}`;
      combo.setAttribute("aria-labelledby", fieldLabel.id);
    }
  } else if (fieldLabel) {
    fieldLabel.htmlFor = controlId;
  }
  field.querySelector("[data-field-control]")?.append(control);
  bindHostClassName(field, field.querySelector<HTMLElement>(".fui-Field") ?? field);
  return field;
}
