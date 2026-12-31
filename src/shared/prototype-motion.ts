export type PrototypeMotionPhase = "approach" | "settle" | "press" | "release" | "activate" | "type";
export interface PrototypeMotionPoint { x: number; y: number; pressed: boolean }
export interface PrototypeMotionEvent { phase: PrototypeMotionPhase; target: string; point: PrototypeMotionPoint; progress?: number | undefined }

export function prototypeMotionSource(clickControls = false): string {
  return `(()=>{const __name=(target)=>target;return (${prototypeMotion.toString()})(${clickControls});})()`;
}

export function prototypeMotion(clickControls = false) {
  type Point = { x: number; y: number; pressed: boolean };
  type Phase = "approach" | "settle" | "press" | "release" | "activate" | "type";
  type Event = { phase: Phase; target: string; point: Point; progress?: number };
  type Control = { target: string; kind: string; element: () => HTMLElement; input?: unknown; destination?: () => boolean };
  const pointer = () => {
    let element = document.querySelector<HTMLElement>("[data-demo-motion-pointer]");
    if (!element) {
      element = document.createElement("div");
      element.dataset.demoMotionPointer = "";
      element.setAttribute("aria-hidden", "true");
      element.style.cssText = "position:fixed;left:0;top:0;width:22px;height:28px;pointer-events:none;z-index:2147483646;filter:drop-shadow(1px 2px 2px #0007);display:none";
      element.innerHTML = '<svg width="22" height="28" viewBox="0 0 22 28"><path d="M2 2v21l5-6 4 8 4-2-4-8h8z" fill="white" stroke="black" stroke-width="1.5" stroke-linejoin="round"/></svg><span style="position:absolute;left:-8px;top:-7px;width:28px;height:28px;border-radius:50%;border:1px solid currentColor;background:color-mix(in srgb,currentColor 16%,transparent);display:none"></span>';
      document.body.append(element);
    }
    return element;
  };
  let position: Point = { x: 0, y: 0, pressed: false };
  let started = false;
  let controller: AbortController | undefined;
  const report = (event: Event) => {
    document.dispatchEvent(new CustomEvent("demo-motion", { detail: event }));
  };
  const paint = (target: string, phase: Phase, point = position, progress?: number) => {
    position = point;
    const element = pointer();
    element.style.display = "block";
    element.style.transform = `translate(${point.x}px,${point.y}px)`;
    const ring = element.querySelector<HTMLElement>("span")!;
    ring.style.display = point.pressed ? "block" : "none";
    element.dataset.pressed = String(point.pressed);
    report({ phase, target, point: { ...point }, ...(progress !== undefined ? { progress } : {}) });
  };
  const check = (signal: AbortSignal) => {
    if (signal.aborted) throw new DOMException("The interaction was cancelled.", "AbortError");
  };
  const wait = (milliseconds: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
    if (signal.aborted) { reject(signal.reason); return; }
    const timer = window.setTimeout(() => { signal.removeEventListener("abort", abort); resolve(); }, milliseconds);
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    signal.addEventListener("abort", abort, { once: true });
  });
  const frame = (signal: AbortSignal) => new Promise<void>((resolve, reject) => {
    if (signal.aborted) { reject(signal.reason); return; }
    const id = requestAnimationFrame(() => { signal.removeEventListener("abort", abort); resolve(); });
    const abort = () => { cancelAnimationFrame(id); reject(signal.reason); };
    signal.addEventListener("abort", abort, { once: true });
  });
  const rect = (element: HTMLElement) => {
    const box = element.getBoundingClientRect();
    if (!element.isConnected || !box.width || !box.height) throw new Error("The preview target is not visible.");
    return box;
  };
  const point = (element: HTMLElement): Point => {
    let box = rect(element);
    // The center of a multi-line link's bounding box can fall between its lines.
    if (clickControls && element.getClientRects().length > 1) {
      const fragments = Array.from(element.getClientRects()).sort((a, b) => b.width - a.width);
      const fragment = fragments.find((part) => part.width && part.height &&
        element.contains(document.elementFromPoint(part.left + part.width / 2, part.top + part.height / 2)));
      if (fragment) box = fragment;
    }
    return { x: box.left + box.width / 2, y: box.top + box.height / 2, pressed: false };
  };
  const hit = (element: HTMLElement, location: Point) => {
    const top = document.elementFromPoint(location.x, location.y);
    if (!top || top !== element && !element.contains(top)) throw new Error("The preview target is obstructed.");
  };
  const enabled = (element: HTMLElement) => {
    if (element.matches(":disabled, [aria-disabled=true]") || element.closest("[inert]")) throw new Error("The preview target is disabled.");
    const style = getComputedStyle(element);
    if (style.visibility === "hidden" || style.visibility === "collapse" || style.pointerEvents === "none" || style.opacity === "0") {
      throw new Error("The preview target is not visible.");
    }
  };
  const reveal = (element: HTMLElement) => {
    const box = rect(element);
    let parent = element.parentElement;
    let clipped = box.left < 0 || box.top < 0 || box.right > innerWidth || box.bottom > innerHeight;
    while (parent && parent !== document.documentElement) {
      const style = getComputedStyle(parent);
      const bounds = parent.getBoundingClientRect();
      const current = rect(element);
      if (/auto|scroll|hidden|clip|overlay/u.test(style.overflowY)) {
        if (current.top < bounds.top || current.bottom > bounds.bottom) {
          clipped = true;
          if (parent.scrollHeight > parent.clientHeight) parent.scrollTop += current.top + current.height / 2 - (bounds.top + parent.clientHeight / 2);
        }
      }
      if (/auto|scroll|hidden|clip|overlay/u.test(style.overflowX)) {
        if (current.left < bounds.left || current.right > bounds.right) {
          clipped = true;
          if (parent.scrollWidth > parent.clientWidth) parent.scrollLeft += current.left + current.width / 2 - (bounds.left + parent.clientWidth / 2);
        }
      }
      parent = parent.parentElement;
    }
    if (!clipped) return;
    const next = rect(element);
    if (next.left < 0 || next.top < 0 || next.right > innerWidth || next.bottom > innerHeight) {
      element.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    }
  };
  const stable = (resolve: () => HTMLElement, location: Point) => {
    const element = resolve();
    enabled(element);
    const next = point(element);
    if (Math.hypot(next.x - location.x, next.y - location.y) > 2) throw new Error("The preview target moved during the interaction.");
    hit(element, next);
    return element;
  };
  const approach = async (control: Control, signal: AbortSignal) => {
    let element = control.element();
    enabled(element);
    reveal(element);
    element = control.element();
    enabled(element);
    const to = point(element);
    hit(element, to);
    if (!started) { position = { x: innerWidth / 2, y: innerHeight / 2, pressed: false }; started = true; }
    const from = { ...position };
    const distance = Math.hypot(to.x - from.x, to.y - from.y);
    const duration = Math.min(1150, 560 + distance * 0.55);
    const start = performance.now();
    if (distance > 1) {
      while (true) {
        check(signal);
        const amount = Math.min(1, (performance.now() - start) / duration);
        const ease = 1 - (1 - amount) ** 3;
        paint(control.target, "approach", { x: from.x + (to.x - from.x) * ease, y: from.y + (to.y - from.y) * ease, pressed: false });
        if (amount === 1) break;
        await frame(signal);
      }
    } else paint(control.target, "approach", to);
    paint(control.target, "settle", to);
    await wait(160, signal);
    stable(control.element, to);
    return { element: control.element(), to };
  };
  const event = (element: HTMLElement, type: string, location: Point, pointerEvent = false) => {
    const options = { bubbles: true, cancelable: true, composed: true, clientX: location.x, clientY: location.y,
      button: 0, buttons: location.pressed ? 1 : 0 };
    element.dispatchEvent(pointerEvent ? new PointerEvent(type, { ...options, pointerId: 1, pointerType: "mouse", isPrimary: true }) : new MouseEvent(type, options));
  };
  const press = async (control: Control, signal: AbortSignal) => {
    const { element, to } = await approach(control, signal);
    event(element, "pointerover", to, true); event(element, "mouseover", to);
    const pressed = { ...to, pressed: true };
    paint(control.target, "press", pressed);
    event(element, "pointerdown", pressed, true); event(element, "mousedown", pressed);
    await wait(120, signal);
    const current = stable(control.element, to);
    paint(control.target, "release", to);
    event(current, "pointerup", to, true); event(current, "mouseup", to);
    await frame(signal);
    return stable(control.element, to);
  };
  const focus = (element: HTMLElement) => {
    if (typeof element.focus === "function") element.focus({ preventScroll: true });
    if (document.activeElement !== element) {
      element.setAttribute("data-demo-motion-focus", "");
      element.style.outline = "2px solid currentColor";
      element.style.outlineOffset = "2px";
    }
  };
  const write = (element: HTMLElement, value: string, final = false) => {
    const field = element as HTMLInputElement | HTMLTextAreaElement;
    if (!("value" in field) || field.disabled) throw new Error("The preview target is not an editable field.");
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set;
    if (!setter) throw new Error("The preview target does not support native input.");
    setter.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    if (final) field.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
  };
  const pieces = (value: string) => {
    if (typeof Intl.Segmenter === "function") return Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(value), (part) => part.segment);
    return Array.from(value);
  };
  const run = async (control: Control, signal: AbortSignal) => {
    if (control.kind === "click" || control.kind === "hold") {
      const element = await press(control, signal);
      if (control.kind === "click") { paint(control.target, "activate"); element.click(); }
      return;
    }
    if (control.kind === "type") {
      const { element, to } = await approach(control, signal);
      focus(element);
      const field = element as HTMLInputElement | HTMLTextAreaElement;
      const value = String(control.input ?? "");
      const chunks = pieces(value);
      const limit = Math.max(1, Math.min(chunks.length, 48));
      const step = Math.max(1, Math.ceil(chunks.length / limit));
      let index = 0;
      let text = "";
      while (index < chunks.length) {
        check(signal);
        const next = chunks.slice(index, index + step);
        text += next.join("");
        const current = stable(control.element, to) as HTMLInputElement | HTMLTextAreaElement;
        if (current !== element && !("value" in current)) throw new Error("The preview field changed during typing.");
        if (current !== element) focus(current);
        write(current, text, index + step >= chunks.length);
        index += step;
        paint(control.target, "type", position, index >= chunks.length ? chunks.length : index);
        if (index < chunks.length) {
          await wait(32 + (next.at(-1) === " " ? 18 : 0), signal);
          await frame(signal);
        }
      }
      if (!chunks.length) write(field, "", true);
      if (!control.destination?.() && (control.element() as HTMLInputElement).value !== value) throw new Error("The preview field did not accept the reviewed value.");
      return;
    }
    if (control.kind === "select") {
      const field = await press(control, signal) as HTMLSelectElement;
      if (!(field instanceof HTMLSelectElement)) throw new Error("The preview target is not a select field.");
      const value = String(control.input ?? "");
      const option = Array.from(field.options).find((item) => item.value === value);
      if (!option || option.disabled) throw new Error("The selected value is unavailable.");
      const popup = document.createElement("div");
      popup.dataset.demoMotionOptions = "";
      popup.setAttribute("role", "listbox");
      popup.style.cssText = "position:fixed;z-index:2147483645;background:white;color:CanvasText;border:1px solid GrayText;box-shadow:0 4px 12px rgb(0 0 0 / 25%);padding:4px;max-height:240px;overflow:auto;min-width:140px";
      const box = rect(field);
      popup.style.left = `${Math.max(0, Math.min(innerWidth - 160, box.left))}px`;
      popup.style.top = `${Math.max(0, Math.min(innerHeight - 140, box.bottom))}px`;
      for (const item of Array.from(field.options)) {
        const row = document.createElement("div");
        row.setAttribute("role", "option"); row.textContent = item.textContent;
        row.style.cssText = `padding:6px 10px;${item.disabled ? "opacity:.45" : ""}`;
        if (item === option) row.dataset.demoMotionChoice = "";
        popup.append(row);
      }
      document.body.append(popup);
      try {
        const row = popup.querySelector<HTMLElement>("[data-demo-motion-choice]")!;
        const choice = await press({ target: control.target, kind: "click", element: () => row }, signal);
        if (choice !== row) throw new Error("The preview option changed.");
        paint(control.target, "activate");
        const live = control.element() as HTMLSelectElement;
        if (!(live instanceof HTMLSelectElement) || live.disabled) throw new Error("The preview select field is disabled.");
        const current = Array.from(live.options).find((item) => item.value === value);
        if (!current || current.disabled) throw new Error("The selected value is unavailable.");
        write(live, value, true);
        if (live.value !== value) throw new Error("The preview select did not accept the reviewed value.");
      } finally { popup.remove(); }
      return;
    }
    if (control.kind === "hover") {
      const { element, to } = await approach(control, signal);
      event(element, "mouseover", to); event(element, "mouseenter", to);
      return;
    }
    if (control.kind === "scroll") {
      const { element } = await approach(control, signal);
      const amount = Number(control.input ?? 0);
      if (!Number.isFinite(amount)) throw new Error("Scroll input must be a finite number.");
      element.scrollTop = amount;
      element.dispatchEvent(new Event("scroll", { bubbles: true }));
      return;
    }
    throw new Error(`The preview does not support ${control.kind} interactions.`);
  };
  return {
    run: async (control: Control) => {
      controller?.abort();
      controller = new AbortController();
      return run(control, controller.signal);
    },
    cancel: () => { controller?.abort(); },
    reveal: (element: HTMLElement) => { enabled(element); reveal(element); hit(element, point(element)); },
    reset: () => { controller?.abort(); position = { x: 0, y: 0, pressed: false }; started = false; document.querySelector("[data-demo-motion-pointer]")?.remove(); },
  };
}
