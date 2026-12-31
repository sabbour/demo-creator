import { z } from "zod";
import { prototypeMotionSource, type PrototypeMotionEvent } from "./prototype-motion.js";

const identifier = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u);
export const prototypeInteractionKindSchemaV1 = z.enum([
  "click", "type", "select", "scroll", "altTab", "zoom", "hover", "hold",
]);
export type PrototypeInteractionKindV1 = z.infer<typeof prototypeInteractionKindSchemaV1>;

const stringInput = z.strictObject({
  type: z.literal("string"), required: z.boolean().optional(),
  enum: z.array(z.string().max(4096)).min(1).max(64).optional(),
});
const numberInput = z.strictObject({
  type: z.literal("number"), required: z.boolean().optional(),
  enum: z.array(z.number().finite()).min(1).max(64).optional(),
});
const booleanInput = z.strictObject({
  type: z.literal("boolean"), required: z.boolean().optional(),
  enum: z.array(z.boolean()).min(1).max(2).optional(),
});
export const prototypeInteractionInputSchemaV1 = z.discriminatedUnion("type", [
  stringInput, numberInput, booleanInput,
]);

const unique = (values: string[]): boolean => new Set(values).size === values.length;
export const prototypeInteractionManifestSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1),
  initialScreenId: identifier,
  screens: z.array(z.strictObject({
    screenId: identifier,
    controls: z.array(z.strictObject({
      target: identifier,
      kind: prototypeInteractionKindSchemaV1,
    })).max(256),
  })).min(1).max(128),
  interactions: z.array(z.strictObject({
    interactionId: identifier,
    screenId: identifier,
    target: identifier,
    kind: prototypeInteractionKindSchemaV1,
    input: prototypeInteractionInputSchemaV1.optional(),
    destinationScreenId: identifier.optional(),
  })).max(1024),
}).superRefine((manifest, context) => {
  const screens = new Map(manifest.screens.map((screen) => [screen.screenId, screen]));
  if (screens.size !== manifest.screens.length) context.addIssue({ code: "custom", message: "Screen IDs must be unique." });
  if (!screens.has(manifest.initialScreenId)) context.addIssue({ code: "custom", message: "The initial screen is missing." });
  for (const screen of manifest.screens) {
    if (!unique(screen.controls.map((control) => `${control.target}:${control.kind}`))) {
      context.addIssue({ code: "custom", message: `Screen "${screen.screenId}" repeats a control.` });
    }
  }
  if (!unique(manifest.interactions.map((interaction) => `${interaction.screenId}:${interaction.interactionId}`))) {
    context.addIssue({ code: "custom", message: "Interaction IDs must be unique within a screen." });
  }
  for (const interaction of manifest.interactions) {
    const screen = screens.get(interaction.screenId);
    if (!screen || !screen.controls.some((control) =>
      control.target === interaction.target && control.kind === interaction.kind)) {
      context.addIssue({ code: "custom", message: `Interaction "${interaction.interactionId}" has no matching screen control.` });
    }
    if (interaction.destinationScreenId && !screens.has(interaction.destinationScreenId)) {
      context.addIssue({ code: "custom", message: `Interaction "${interaction.interactionId}" names an unknown destination.` });
    }
  }
});
export type PrototypeInteractionManifestV1 = z.infer<typeof prototypeInteractionManifestSchemaV1>;

export const prototypeStageScheme = "prototype-stage";
export const prototypeStageChannel = "demo-creator:prototype-stage";
export function prototypeStageUrl(candidateId: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u.test(candidateId)) throw new Error("Invalid Prototype stage ID.");
  return `${prototypeStageScheme}://preview/${candidateId}`;
}

export type PrototypeStageInputV1 = null | boolean | number | string | PrototypeStageInputV1[] |
  { [key: string]: PrototypeStageInputV1 };
export function boundedPrototypeStageInput(value: unknown): value is PrototypeStageInputV1 {
  let bytes = 0;
  const ancestors = new Set<object>();
  const visit = (item: unknown, depth: number): boolean => {
    if (depth > 16) return false;
    if (item === null) { bytes += 4; return bytes <= 16_384; }
    if (typeof item === "string") { bytes += new TextEncoder().encode(item).byteLength + 2; return bytes <= 16_384; }
    if (typeof item === "boolean") { bytes += item ? 4 : 5; return bytes <= 16_384; }
    if (typeof item === "number") { bytes += Number.isFinite(item) ? String(item).length : 16_385; return bytes <= 16_384; }
    if (typeof item !== "object" || ancestors.has(item)) return false;
    if (!Array.isArray(item) && Object.getPrototypeOf(item) !== Object.prototype && Object.getPrototypeOf(item) !== null) return false;
    ancestors.add(item);
    const entries = Array.isArray(item) ? item : Object.entries(item);
    if (entries.length > 256) return false;
    for (const entry of entries) {
      if (Array.isArray(item)) { if (!visit(entry, depth + 1)) return false; }
      else {
        const [key, value] = entry as [string, unknown];
        bytes += new TextEncoder().encode(key).byteLength + 4;
        if (bytes > 16_384 || !visit(value, depth + 1)) return false;
      }
    }
    ancestors.delete(item);
    return true;
  };
  return visit(value, 0);
}

export const prototypeStageDispatchSchemaV1 = z.strictObject({
  interactionId: identifier,
  input: z.custom<PrototypeStageInputV1>(boundedPrototypeStageInput, "Interaction input exceeds the 16 KiB JSON limit.").optional(),
  preserve: z.boolean().optional(),
  motion: z.boolean().optional(),
});
export type PrototypeStageDispatchV1 = z.infer<typeof prototypeStageDispatchSchemaV1>;

const observed = z.strictObject({
  interactionId: identifier,
  screenId: identifier,
  target: identifier,
  kind: prototypeInteractionKindSchemaV1,
});
export const prototypeStageSnapshotSchemaV1 = z.strictObject({
  activeScreenId: identifier,
  settled: z.boolean(),
  visualState: z.string().max(64).optional(),
  observedInteraction: observed.optional(),
  controls: z.array(z.strictObject({
    target: identifier, kind: prototypeInteractionKindSchemaV1, available: z.boolean(), invalidClick: z.literal(true).optional(),
  })).max(256).optional(),
  values: z.record(identifier, z.union([z.string().max(16_384), z.number(), z.boolean()])).optional(),
});
export type PrototypeStageSnapshotV1 = z.infer<typeof prototypeStageSnapshotSchemaV1>;

export function prototypeStageControlAvailable(snapshot: PrototypeStageSnapshotV1, control: {
  target: string; kind: PrototypeInteractionKindV1;
}): boolean {
  const matches = snapshot.controls?.filter((item) => item.target === control.target && item.kind === control.kind);
  return matches?.length === 1 && matches[0]!.available && !matches[0]!.invalidClick;
}

export function invalidPrototypeClick(snapshot: PrototypeStageSnapshotV1, control: {
  target: string; kind: PrototypeInteractionKindV1;
}): boolean {
  return control.kind === "click" && Boolean(snapshot.controls?.some((item) =>
    item.target === control.target && item.kind === "click" && item.invalidClick));
}

export function prototypeStageInteractionMatches(snapshot: PrototypeStageSnapshotV1, interaction: {
  interactionId: string; screenId: string; target: string; kind: PrototypeInteractionKindV1;
}): boolean {
  const observed = snapshot.observedInteraction;
  return Boolean(observed && observed.interactionId === interaction.interactionId && observed.screenId === interaction.screenId &&
    observed.target === interaction.target && observed.kind === interaction.kind);
}

export const prototypeStageMessageSchemaV1 = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("hello"), channel: z.literal(prototypeStageChannel), instanceId: identifier }),
  z.strictObject({ type: z.literal("ready"), instanceId: identifier, snapshot: prototypeStageSnapshotSchemaV1 }),
  z.strictObject({ type: z.literal("getSnapshot"), instanceId: identifier, requestId: identifier }),
  z.strictObject({ type: z.literal("dispatch"), instanceId: identifier, requestId: identifier, action: prototypeStageDispatchSchemaV1 }),
  z.strictObject({ type: z.literal("snapshot"), instanceId: identifier, requestId: identifier.optional(), snapshot: prototypeStageSnapshotSchemaV1 }),
  z.strictObject({ type: z.literal("result"), instanceId: identifier, requestId: identifier, snapshot: prototypeStageSnapshotSchemaV1 }),
  z.strictObject({ type: z.literal("motion"), instanceId: identifier, requestId: identifier, event: z.strictObject({
    phase: z.enum(["approach", "settle", "press", "release", "activate", "type"]), target: identifier,
    point: z.strictObject({ x: z.number().finite(), y: z.number().finite(), pressed: z.boolean() }),
    progress: z.number().int().nonnegative().optional(),
  }) }),
  z.strictObject({ type: z.literal("cancel"), instanceId: identifier, requestId: identifier }),
  z.strictObject({ type: z.literal("clock"), instanceId: identifier, frame: z.number().int().nonnegative() }),
  z.strictObject({ type: z.literal("key"), instanceId: identifier, key: z.string().max(32), repeat: z.boolean(),
    ctrlKey: z.boolean(), metaKey: z.boolean(), altKey: z.boolean(), shiftKey: z.boolean() }),
  z.strictObject({ type: z.literal("error"), instanceId: identifier, requestId: identifier.optional(), error: z.string().max(4000) }),
  z.strictObject({ type: z.literal("close"), instanceId: identifier }),
]);
export type PrototypeStageMessageV1 = z.infer<typeof prototypeStageMessageSchemaV1>;

export interface PrototypeStageHost {
  readonly instanceId: string;
  readonly ready: Promise<PrototypeStageSnapshotV1>;
  getSnapshot(): Promise<PrototypeStageSnapshotV1>;
  dispatch(action: PrototypeStageDispatchV1): Promise<PrototypeStageSnapshotV1>;
  cancel?(): void;
  close(): void;
}

export function prototypeStageBridgeSource(manifest: PrototypeInteractionManifestV1 | {
  readonly schemaVersion: 1; readonly initialScreenId: string;
  readonly screens: readonly { readonly screenId: string; readonly controls: readonly {
    readonly target: string; readonly kind: PrototypeInteractionKindV1;
  }[] }[];
  readonly interactions: readonly { readonly interactionId: string; readonly screenId: string;
    readonly target: string; readonly kind: PrototypeInteractionKindV1; readonly destinationScreenId?: string;
    readonly input?: { readonly type: "string"; readonly required?: boolean; readonly enum?: readonly string[] } |
      { readonly type: "number"; readonly required?: boolean; readonly enum?: readonly number[] } |
      { readonly type: "boolean"; readonly required?: boolean; readonly enum?: readonly boolean[] };
  }[];
}, clickControls = true): string {
  return `(()=>{const __name=(target)=>target;globalThis.__demoMotion=${prototypeMotionSource(clickControls)};(${prototypeStageBridge.toString()})(${JSON.stringify(manifest).replaceAll("<", "\\u003c")},${clickControls});})();`;
}

export function upgradePrototypeStageBridge(html: string, manifest: Parameters<typeof prototypeStageBridgeSource>[0]): string {
  return html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (script, attributes: string, source: string) => {
    if (source.includes("demo-creator:prototype-stage") && source.includes("data-prototype-screen") && source.includes("postMessage")) {
      // Older saved previews dispatched to the marked element, including panels.
      return `<script${attributes}>${prototypeStageBridgeSource(manifest, attributes.includes("data-prototype-click-controls"))}</script>`;
    }
    return script;
  });
}

function prototypeStageBridge(manifest: Parameters<typeof prototypeStageBridgeSource>[0], clickControls: boolean): void {
  type Action = { interactionId: string; input?: unknown; preserve?: boolean; motion?: boolean };
  type Snapshot = { activeScreenId: string; settled: boolean; observedInteraction?: {
    interactionId: string; screenId: string; target: string; kind: PrototypeInteractionKindV1;
  }; visualState?: string; controls?: PrototypeStageSnapshotV1["controls"];
    values?: Record<string, string | number | boolean> };
  let port: MessagePort | undefined;
  let instanceId = "";
  let closed = false;
  let mounted = false;
  let dispatching = false;
  let observed: Snapshot["observedInteraction"];
  let timer: number | undefined;
  let requestId: string | undefined;
  let cancelled = false;
  let motionFocused = false;
  let clock: { now: number; timers: Map<number, { at: number; fn: () => void; repeat?: number }>; next: number; raf: Map<number, () => void> } | undefined;
  const installClock = (frame: number) => {
    if (!clock) {
      clock = { now: 0, timers: new Map(), next: 1, raf: new Map() };
      const state = clock;
      window.setTimeout = ((callback: TimerHandler, delay = 0, ...args: unknown[]) => {
        const id = state.next++;
        state.timers.set(id, { at: state.now + Math.max(0, Number(delay) || 0),
          fn: () => typeof callback === "function" ? callback(...args) : undefined });
        return id;
      }) as typeof window.setTimeout;
      window.clearTimeout = ((id: number) => { state.timers.delete(id); }) as typeof window.clearTimeout;
      window.setInterval = ((callback: TimerHandler, delay = 0, ...args: unknown[]) => {
        const id = state.next++; const repeat = Math.max(1, Number(delay) || 1);
        state.timers.set(id, { at: state.now + repeat, repeat,
          fn: () => typeof callback === "function" ? callback(...args) : undefined });
        return id;
      }) as typeof window.setInterval;
      window.clearInterval = window.clearTimeout;
      window.requestAnimationFrame = (callback) => { const id = state.next++; state.raf.set(id, () => callback(state.now)); return id; };
      window.cancelAnimationFrame = (id) => { state.raf.delete(id); };
      Object.defineProperty(performance, "now", { configurable: true, value: () => state.now });
      Date.now = () => state.now;
    }
    const state = clock;
    state.now = frame * 1000 / 30;
    for (let index = 0; index < 10000; index++) {
      const due = Array.from(state.timers.entries()).filter(([, timer]) => timer.at <= state.now).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      const [id, timer] = due;
      if (timer.repeat) timer.at += timer.repeat; else state.timers.delete(id);
      timer.fn();
    }
    const callbacks = Array.from(state.raf.values()); state.raf.clear();
    for (const callback of callbacks) callback();
    send({ type: "snapshot", snapshot: snapshot() });
  };
  const motion = (globalThis as typeof globalThis & { __demoMotion?: ReturnType<typeof import("./prototype-motion.js").prototypeMotion> }).__demoMotion;
  const scrollMarks = new Map<string, number>();
  const channel = "demo-creator:prototype-stage";
  const validId = (value: unknown): value is string =>
    typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u.test(value);
  const send = (message: object) => { if (port && !closed) port.postMessage({ ...message, instanceId }); };
  const fail = (requestId: string | undefined, error: unknown) =>
    send({ type: "error", ...(requestId ? { requestId } : {}), error: error instanceof Error ? error.message : String(error) });
  const marked = (name: string): HTMLElement[] =>
    Array.from(document.querySelectorAll<HTMLElement>(name === "screen" ? "[data-prototype-screen],[data-screen-id]" : `[data-prototype-${name}]`))
      .filter((element) => !element.closest("[data-prototype-transaction]"));
  const attr = (element: HTMLElement, name: string): string | null =>
    element.getAttribute(`data-prototype-${name}`) ??
      (name === "screen" ? element.getAttribute("data-screen-id") : null);
  const visible = (element: Element): boolean => Boolean(element.getClientRects().length);
  const current = (): string => {
    const elements = marked("screen").filter(visible);
    const matches = elements.filter((element) => manifest.screens.some((screen) => screen.screenId === attr(element, "screen")));
    const found = matches.at(-1);
    if (found) {
      const id = attr(found, "screen")!;
      if (matches.filter((element) => attr(element, "screen") === id).length !== 1) {
        throw new Error(`The preview has duplicate active screen "${id}".`);
      }
      return id;
    }
    if (elements.length) throw new Error("The preview has an unknown active screen.");
    throw new Error("The preview has no marked active screen.");
  };
  const visualState = (screenId: string): string => {
    const root = marked("screen").filter(visible).find((element) => attr(element, "screen") === screenId);
    if (!root) return "";
    const entries: string[] = [JSON.stringify([...scrollMarks])];
    const visit = (element: Element) => {
      if (!visible(element)) return;
      if (element.closest("[data-demo-motion-pointer],[data-demo-motion-options]")) return;
      const style = getComputedStyle(element);
      if (style.visibility === "hidden" || style.display === "none") return;
      const field = element as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
      const ownText = Array.from(element.childNodes).filter((item) => item.nodeType === Node.TEXT_NODE)
        .map((item) => item.textContent?.trim()).filter(Boolean).join(" ");
      const rect = element.getBoundingClientRect();
      let x = rect.x + scrollX; let y = rect.y + scrollY;
      let parent = element.parentElement;
      while (parent) { x += parent.scrollLeft; y += parent.scrollTop; parent = parent.parentElement; }
      entries.push(JSON.stringify([ownText,
        "value" in field ? field.value : "", field instanceof HTMLInputElement ? field.checked : false,
        element.getAttribute("aria-expanded"), element.getAttribute("aria-selected"), element.getAttribute("aria-hidden"),
        style.opacity, style.transform, style.color, style.backgroundColor, style.fill, style.stroke,
        element.getAttribute("d"), element.getAttribute("points"), element.getAttribute("width"), element.getAttribute("height"),
        x, y, rect.width, rect.height]));
      for (const child of Array.from(element.children)) visit(child);
    };
    visit(root);
    let hash = 2166136261;
    const text = entries.join("|");
    for (let index = 0; index < text.length; index++) hash = Math.imul(hash ^ text.charCodeAt(index), 16777619);
    return `${(hash >>> 0).toString(16)}:${text.length}`;
  };
  const snapshot = (): Snapshot => {
    const activeScreenId = current();
    const controls = manifest.screens.find((screen) => screen.screenId === activeScreenId)?.controls ?? [];
    const values: NonNullable<Snapshot["values"]> = {};
    if (observed?.screenId === activeScreenId && (observed.kind === "type" || observed.kind === "select")) {
      try {
        const element = target(activeScreenId, observed.target, observed.kind);
        if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) {
          values[observed.target] = element.value;
        }
      } catch { /* The target can disappear after a rerender. */ }
    }
    return {
      activeScreenId, settled: true, visualState: visualState(activeScreenId),
      ...(observed ? { observedInteraction: observed } : {}),
      ...(Object.keys(values).length ? { values } : {}),
      controls: controls.map((control) => {
        try {
          const element = target(activeScreenId, control.target, control.kind);
          const available = !element.matches(":disabled,[aria-disabled=true]") && !element.closest("[inert]") &&
            (control.kind !== "type" || writable(element)) &&
            (control.kind !== "select" || element instanceof HTMLSelectElement);
          return { ...control, available };
        } catch (error) {
          if (error instanceof InvalidClick) return { ...control, available: false, invalidClick: true as const };
          return { ...control, available: false };
        }
      }),
    };
  };
  const stableState = (): string => {
    const root = document.getElementById("root");
    const fields = Array.from(root?.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
      "input, select, textarea",
    ) ?? []).map((field) => field.value);
    return `${current()}|${root?.innerHTML ?? ""}|${JSON.stringify(fields)}`;
  };
  const wait = async (destination?: string, deadline = Date.now() + 10_000): Promise<void> => {
    let previous = "";
    let stable = 0;
    while (Date.now() < deadline) {
      await new Promise<void>((resolve) => setTimeout(resolve, 40));
      if (closed || cancelled) throw new Error("The interaction was cancelled.");
      if (destination && current() !== destination) { stable = 0; continue; }
      const next = stableState();
      stable = next === previous ? stable + 1 : 0;
      previous = next;
      if (stable >= 1) return;
    }
    throw new Error(destination ? `Interaction did not reach screen "${destination}".` : "The preview did not settle.");
  };
  class InvalidClick extends Error {}
  const linksAndButtons = "a[href],button,[role=button],[role=link]";
  const clickable = `${linksAndButtons},input,select,textarea,summary,[role=tab],[role=menuitem],[role=checkbox],[role=radio],[role=switch],[role=option]`;
  const normalize = (text: string) => text.trim().replace(/\s+/gu, " ");
  const shown = (element: HTMLElement) => element.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
    element.getBoundingClientRect().width > 0 && element.getBoundingClientRect().height > 0;
  const visibleText = (element: HTMLElement): string => {
    // innerText includes transparent suffixes that cannot distinguish two visible labels.
    if (!element.children.length) return element.innerText;
    return Array.from(element.childNodes, (node) => {
      if (node.nodeType === Node.TEXT_NODE) return node.textContent;
      if (node instanceof HTMLBRElement) return " ";
      if (!(node instanceof HTMLElement)) return "";
      const style = getComputedStyle(node);
      if (style.opacity === "0" || style.visibility !== "visible" || style.display === "none") return "";
      return visibleText(node);
    }).join("");
  };
  const clickTarget = (marker: HTMLElement, id: string): HTMLElement => {
    const label = attr(marker, "click-label");
    let control: HTMLElement | undefined = marker;
    if (label !== null) {
      const text = normalize(label);
      const matches = Array.from(marker.querySelectorAll(linksAndButtons))
        .filter((item): item is HTMLElement => item instanceof HTMLElement && shown(item) && normalize(visibleText(item)) === text);
      control = text && matches.length === 1 ? matches[0] : undefined;
    }
    if (!control || !control.matches(clickable) || control.querySelector(clickable) ||
        !shown(control) || getComputedStyle(control).pointerEvents === "none") {
      throw new InvalidClick(`Click target "${id}" must identify one visible control. Mark the control itself or name one Pack link or button with data-prototype-click-label.`);
    }
    return control;
  };
  const target = (screenId: string, id: string, kind: PrototypeInteractionKindV1): HTMLElement => {
    const screens = marked("screen").filter(visible).filter((element) => attr(element, "screen") === screenId);
    const scope = screens.at(-1) ?? document.getElementById("root");
    if (!scope) throw new Error("The preview root is missing.");
    const elements = marked("target").filter((item) => attr(item, "target") === id &&
      (item === scope || scope.contains(item)) && (visible(item) ||
        (clickControls && kind === "click" && attr(item, "click-label") !== null && getComputedStyle(item).display === "contents")) &&
      (!attr(item, "interaction") || manifest.interactions.some((interaction) =>
        interaction.screenId === screenId && interaction.target === id &&
        interaction.kind === kind && interaction.interactionId === attr(item, "interaction"))));
    if (elements.length !== 1) {
      const message = `The preview target "${id}" is ${elements.length ? "ambiguous" : "not available"}.`;
      throw clickControls && kind === "click" ? new InvalidClick(message) : new Error(message);
    }
    return clickControls && kind === "click" ? clickTarget(elements[0]!, id) : elements[0]!;
  };
  const validate = (action: Action) => {
    const screenId = current();
    const interaction = manifest.interactions.find((item) =>
      item.screenId === screenId && item.interactionId === action.interactionId);
    if (!interaction) throw new Error(`Interaction "${action.interactionId}" is not available on screen "${screenId}".`);
    const input = action.input;
    if (interaction.input) {
      if (input === undefined && interaction.input.required) throw new Error("This interaction requires input.");
      if (input !== undefined) {
        const type = interaction.input.type;
        if (type === "string" ? typeof input !== "string" : type === "number" ?
          typeof input !== "number" || !Number.isFinite(input) : typeof input !== "boolean") {
          throw new Error(`Interaction input must be ${type}.`);
        }
        if (interaction.input.enum && !(interaction.input.enum as unknown[]).includes(input)) {
          throw new Error("Interaction input is not one of the declared values.");
        }
      }
    } else if (input !== undefined) throw new Error("This interaction does not accept input.");
    return interaction;
  };
  const writable = (element: HTMLElement): boolean =>
    (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) &&
    !element.disabled && !element.readOnly &&
    (!(element instanceof HTMLInputElement) || ["text", "search", "email", "url", "tel", "password", "number"].includes(element.type));
  const write = (element: HTMLElement, value: string) => {
    const field = element as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
    if (!writable(element) && !(element instanceof HTMLSelectElement && !element.disabled)) {
      throw new Error("The preview target is not an editable field.");
    }
    const prototype = Object.getPrototypeOf(field);
    const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
    if (!setter) throw new Error("The preview target does not support native input.");
    setter.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    field.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
  };
  const perform = (element: HTMLElement, kind: PrototypeInteractionKindV1, input?: unknown) => {
    if (kind === "click") {
      if (element.matches(":disabled")) throw new Error("The preview target is disabled.");
      element.click();
      return;
    }
    if (kind === "type") { write(element, String(input ?? "")); return; }
    if (kind === "select") {
      if (!(element instanceof HTMLSelectElement)) throw new Error("The preview target is not a select field.");
      if (element.disabled) throw new Error("The preview select field is disabled.");
      const value = String(input ?? "");
      if (!Array.from(element.options).some((option) => option.value === value)) throw new Error("The selected value is unavailable.");
      write(element, value);
      return;
    }
    if (kind === "hover") {
      element.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      element.dispatchEvent(new MouseEvent("mouseenter"));
      return;
    }
    if (kind === "hold") {
      element.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 1, pointerType: "mouse" }));
      element.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      setTimeout(() => {
        element.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 1, pointerType: "mouse" }));
        element.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      }, 150);
      return;
    }
    if (kind === "scroll") {
      const amount = input === undefined ? 0 : Number(input);
      if (!Number.isFinite(amount)) throw new Error("Scroll input must be a finite number.");
      element.scrollTop = amount;
      element.dispatchEvent(new Event("scroll", { bubbles: true }));
      return;
    }
    if (kind === "zoom" || kind === "altTab") throw new Error(`The preview does not support ${kind} interactions.`);
  };
  const note = (interaction: ReturnType<typeof validate>) => {
    observed = { interactionId: interaction.interactionId, screenId: interaction.screenId, target: interaction.target, kind: interaction.kind };
  };
  const capture = (preserve: boolean) => {
    const root = document.getElementById("root");
    if (!root) return { show: () => undefined, restore: () => undefined, remove: () => undefined };
    const html = root.innerHTML;
    const children = Array.from(root.childNodes);
    const frozen = root.cloneNode(true) as HTMLElement;
    const fields = Array.from(root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("input,textarea,select"))
      .map((field) => ({ value: field.value, checked: field instanceof HTMLInputElement ? field.checked : false }));
    const scroll = Array.from(root.querySelectorAll("*")).map((element) => ({ element, top: element.scrollTop, left: element.scrollLeft }));
    const rootScroll = { top: root.scrollTop, left: root.scrollLeft };
    const pageScroll = { x: scrollX, y: scrollY };
    let overlay: HTMLElement | undefined;
    const copyFields = (source: Element, target: Element) => {
      const from = Array.from(source.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("input,textarea,select"));
      const to = Array.from(target.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("input,textarea,select"));
      for (const [index, field] of from.entries()) {
        const element = to[index];
        if (element) { element.value = field.value; if (element instanceof HTMLInputElement && field instanceof HTMLInputElement) element.checked = field.checked; }
      }
      const oldScroll = Array.from(source.querySelectorAll("*"));
      const newScroll = Array.from(target.querySelectorAll("*"));
      for (const [index, element] of oldScroll.entries()) {
        const item = newScroll[index];
        if (item) { item.scrollTop = element.scrollTop; item.scrollLeft = element.scrollLeft; }
      }
    };
    copyFields(root, frozen);
    return {
      show: () => {
        if (!preserve) return;
        if (overlay) return;
        overlay = frozen.cloneNode(true) as HTMLElement;
        overlay.removeAttribute("id");
        overlay.setAttribute("data-prototype-transaction", "");
        overlay.setAttribute("aria-hidden", "true");
        overlay.style.position = "fixed"; overlay.style.inset = "0"; overlay.style.zIndex = "2147483647";
        overlay.style.pointerEvents = "none"; overlay.style.overflow = "hidden";
        overlay.style.background = getComputedStyle(document.body).backgroundColor;
        root.after(overlay);
        copyFields(frozen, overlay);
        const mounted = Array.from(overlay.querySelectorAll("*"));
        for (const [index, item] of scroll.entries()) {
          const element = mounted[index];
          if (element) { element.scrollTop = item.top; element.scrollLeft = item.left; }
        }
        overlay.scrollTop = rootScroll.top; overlay.scrollLeft = rootScroll.left;
      },
      restore: () => {
        if (root.innerHTML !== html) root.replaceChildren(...children);
        const next = Array.from(root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("input,textarea,select"));
        for (const [index, field] of fields.entries()) {
          const element = next[index];
          if (element) {
            element.value = field.value;
            if (element instanceof HTMLInputElement) element.checked = field.checked;
          }
        }
        for (const item of scroll) { if (item.element.isConnected) { item.element.scrollTop = item.top; item.element.scrollLeft = item.left; } }
        root.scrollTop = rootScroll.top; root.scrollLeft = rootScroll.left;
        scrollTo(pageScroll.x, pageScroll.y);
      },
      remove: () => { overlay?.remove(); overlay = undefined; },
    };
  };
  const observe = (event: Event) => {
    if (dispatching) return;
    const element = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-prototype-target]") : null;
    if (!element) return;
    const id = attr(element, "target");
    const explicit = attr(element, "interaction");
    const kind = event.type === "click" ? "click" : event.type === "input" || event.type === "change" ?
      (element instanceof HTMLSelectElement ? "select" : "type") : "hover";
    let screenId: string;
    try { screenId = current(); } catch { return; }
    const interaction = manifest.interactions.find((item) => item.screenId === screenId &&
      item.target === id && item.kind === kind && (!explicit || item.interactionId === explicit));
    if (interaction) {
      if (clickControls && kind === "click") {
        try {
          if (!(event.target instanceof Element) || !target(screenId, interaction.target, kind).contains(event.target)) return;
        } catch { return; }
      }
      note(interaction);
      void wait().then(() => { if (!closed) send({ type: "snapshot", snapshot: snapshot() }); }).catch(() => undefined);
    }
  };
  const dispatch = async (action: Action) => {
    const interaction = validate(action);
    const element = target(interaction.screenId, interaction.target, interaction.kind);
    const transaction = capture(Boolean(action.preserve));
    const deadline = Date.now() + 10_000;
    const oldScroll = element.scrollTop;
    const observer = new MutationObserver(() => {
      if (!action.preserve) return;
      try { if (current() !== interaction.screenId) transaction.show(); } catch { /* The screen is between renders. */ }
    });
    observer.observe(document.getElementById("root") ?? document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["hidden", "style", "class"] });
    dispatching = true;
    cancelled = false;
    if (action.motion) motionFocused = true;
    try {
      if (!action.motion) transaction.show();
      motion?.reveal(element);
      if (action.motion && motion) {
        if (interaction.kind === "zoom" || interaction.kind === "altTab") throw new Error(`The preview does not support ${interaction.kind} interactions.`);
        if (interaction.kind === "select") {
          if (!(element instanceof HTMLSelectElement)) throw new Error("The preview target is not a select field.");
          const option = Array.from(element.options).find((item) => item.value === String(action.input ?? ""));
          if (!option || option.disabled) throw new Error("The selected value is unavailable.");
        }
        await motion.run({ target: interaction.target, kind: interaction.kind, input: action.input,
          destination: () => Boolean(interaction.destinationScreenId && current() === interaction.destinationScreenId),
          element: () => {
            const screen = current();
            if (screen !== interaction.screenId) {
              if (screen === interaction.destinationScreenId && interaction.kind === "type" &&
                  (element as HTMLInputElement).value === String(action.input ?? "")) return element;
              throw new Error(`The action unexpectedly changed screen to "${screen}".`);
            }
            return target(interaction.screenId, interaction.target, interaction.kind);
          } });
      } else perform(element, interaction.kind, action.input);
      if (cancelled || closed) throw new Error("The interaction was cancelled.");
      if (interaction.kind === "hold") await new Promise((resolve) => setTimeout(resolve, 160));
      if (interaction.kind === "scroll" && oldScroll !== element.scrollTop) scrollMarks.set(interaction.target, element.scrollTop);
      await wait(interaction.destinationScreenId, deadline);
      const result = snapshot();
      if (interaction.destinationScreenId && result.activeScreenId !== interaction.destinationScreenId) {
        throw new Error(`Interaction did not reach screen "${interaction.destinationScreenId}".`);
      }
      if (!interaction.destinationScreenId && result.activeScreenId !== interaction.screenId) {
        throw new Error(`The action unexpectedly changed screen to "${result.activeScreenId}".`);
      }
      note(interaction);
      transaction.remove();
      return snapshot();
    } catch (error) {
      transaction.show();
      transaction.restore();
      if (action.motion) { motion?.cancel(); return Promise.reject(error); }
      throw error;
    } finally {
      if (!action.motion || !transaction) transaction.remove();
      else if (!cancelled && !closed && !document.querySelector("[data-prototype-transaction]")) transaction.remove();
      observer.disconnect();
      dispatching = false;
    }
  };
  const start = () => {
    if (closed || mounted) return;
    try {
      const value = snapshot();
      if (value.activeScreenId !== manifest.initialScreenId) {
        fail(undefined, new Error(`The preview did not mount initial screen "${manifest.initialScreenId}".`));
        return;
      }
      mounted = true;
      send({ type: "ready", snapshot: value });
    } catch {
      if (timer !== undefined) clearTimeout(timer);
      timer = window.setTimeout(start, 50);
    }
  };
  window.addEventListener("message", (event) => {
    if (closed || event.source !== parent ||
        event.origin !== "null" && event.origin !== "file://" && event.origin !== location.origin) return;
    const data = event.data;
    if (!data || data.channel !== channel || data.type !== "hello" || typeof data.instanceId !== "string" ||
        !validId(data.instanceId) ||
        event.ports.length !== 1) return;
    if (port && instanceId !== data.instanceId) return;
    if (port) port.close();
    port = event.ports[0];
    instanceId = data.instanceId;
    port!.onmessage = (message) => {
      if (closed || !message.data || message.data.instanceId !== instanceId) return;
      const data = message.data;
      if (data.type === "close") { closed = true; motion?.cancel(); port?.close(); return; }
      if (data.type === "clock" && Number.isSafeInteger(data.frame) && data.frame >= 0) {
        try { installClock(data.frame); } catch (error) { fail(undefined, error); }
        return;
      }
      if (data.type === "cancel" && data.requestId === requestId) { cancelled = true; motion?.cancel(); return; }
      if (data.type === "getSnapshot" && validId(data.requestId) &&
          Object.keys(data).every((key) => ["type", "instanceId", "requestId"].includes(key))) {
        void wait().then(() => send({ type: "snapshot", requestId: data.requestId, snapshot: snapshot() }))
          .catch((error) => fail(data.requestId, error));
      } else if (data.type === "dispatch" && validId(data.requestId) &&
          Object.keys(data).every((key) => ["type", "instanceId", "requestId", "action"].includes(key)) &&
          data.action && typeof data.action === "object" && !Array.isArray(data.action) &&
          Object.keys(data.action).every((key) => ["interactionId", "input", "preserve", "motion"].includes(key)) &&
          validId(data.action.interactionId) &&
          (!("preserve" in data.action) || typeof data.action.preserve === "boolean") &&
          (!("motion" in data.action) || typeof data.action.motion === "boolean") &&
          (!("input" in data.action) || data.action.input === undefined || boundedInput(data.action.input))) {
        requestId = data.requestId;
        void dispatch(data.action).then((snapshot) => send({ type: "result", requestId: data.requestId, snapshot }))
          .catch((error) => fail(data.requestId, error)).finally(() => { if (requestId === data.requestId) requestId = undefined; });
      } else if (data.type === "dispatch" && validId(data.requestId)) {
        fail(data.requestId, new Error("Invalid interaction request."));
      }
    };
    port!.start();
    if (mounted) send({ type: "ready", snapshot: snapshot() });
    else start();
  });
  function boundedInput(value: unknown): boolean {
    let bytes = 0;
    const seen = new Set<object>();
    const visit = (item: unknown, depth: number): boolean => {
      if (depth > 16) return false;
      if (item === null) { bytes += 4; return bytes <= 16_384; }
      if (typeof item === "string") { bytes += new TextEncoder().encode(item).byteLength + 2; return bytes <= 16_384; }
      if (typeof item === "boolean") { bytes += item ? 4 : 5; return bytes <= 16_384; }
      if (typeof item === "number") { bytes += Number.isFinite(item) ? String(item).length : 16_385; return bytes <= 16_384; }
      if (typeof item !== "object" || seen.has(item)) return false;
      if (!Array.isArray(item) && Object.getPrototypeOf(item) !== Object.prototype && Object.getPrototypeOf(item) !== null) return false;
      seen.add(item);
      const entries = Array.isArray(item) ? item : Object.entries(item);
      if (entries.length > 256) return false;
      for (const entry of entries) {
        if (Array.isArray(item)) { if (!visit(entry, depth + 1)) return false; }
        else {
          const [key, value] = entry as [string, unknown];
          bytes += new TextEncoder().encode(key).byteLength + 4;
          if (bytes > 16_384 || !visit(value, depth + 1)) return false;
        }
      }
      seen.delete(item);
      return true;
    };
    return visit(value, 0);
  }
  document.addEventListener("click", observe, true);
  document.addEventListener("input", observe, true);
  document.addEventListener("change", observe, true);
  document.addEventListener("mouseover", observe, true);
  document.addEventListener("keydown", (event) => {
    if (!motionFocused && event.key === "F11") {
      event.preventDefault();
      event.stopPropagation();
      send({ type: "key", key: event.key, repeat: event.repeat, ctrlKey: event.ctrlKey, metaKey: event.metaKey,
        altKey: event.altKey, shiftKey: event.shiftKey });
      return;
    }
    if (!motionFocused) return;
    if (["ArrowRight", "ArrowLeft", "r", "R", "F11", "z", "Z", "c", "C", "Escape"].includes(event.key)) {
      event.preventDefault();
      event.stopPropagation();
      send({ type: "key", key: event.key, repeat: event.repeat, ctrlKey: event.ctrlKey, metaKey: event.metaKey,
        altKey: event.altKey, shiftKey: event.shiftKey });
    } else if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) {
      event.preventDefault(); event.stopPropagation();
    }
  }, true);
  document.addEventListener("demo-motion", (event) => {
    if (requestId && (event as CustomEvent<PrototypeMotionEvent>).detail) {
      send({ type: "motion", requestId, event: (event as CustomEvent<PrototypeMotionEvent>).detail });
    }
  });
  window.addEventListener("pagehide", () => { if (port) send({ type: "close" }); closed = true; port?.close(); });
}
