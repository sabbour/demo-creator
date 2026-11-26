declare global {
  interface Window {
    agentCursorOverlay?: (
      command: "show" | "hide",
      value?: {
        action: "move" | "click" | "type" | "select";
        point: { x: number; y: number };
      },
    ) => void;
  }
}

const cursor = document.querySelector<HTMLElement>("#agent-cursor")!;
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
let idleTimer: ReturnType<typeof setTimeout> | undefined;
let rippleTimer: ReturnType<typeof setTimeout> | undefined;
let sequence = 0;
let positionRule = -1;
const sheet = document.styleSheets[0]!;

window.agentCursorOverlay = (command, value) => {
  if (command === "hide" || !value) {
    cursor.classList.remove("visible", "rippling");
    if (idleTimer) clearTimeout(idleTimer);
    if (rippleTimer) clearTimeout(rippleTimer);
    return;
  }

  const currentSequence = ++sequence;
  const motion = !reducedMotion.matches;
  if (rippleTimer) clearTimeout(rippleTimer);
  if (!cursor.classList.contains("visible")) {
    cursor.classList.add("first-position");
  } else {
    cursor.classList.remove("first-position");
  }
  cursor.classList.toggle("instant", !motion);
  if (positionRule >= 0) sheet.deleteRule(positionRule);
  positionRule = sheet.insertRule(
    `#agent-cursor { left: ${value.point.x}px; top: ${value.point.y}px; }`,
    sheet.cssRules.length,
  );
  cursor.classList.add("visible");
  if (cursor.classList.contains("first-position")) {
    requestAnimationFrame(() => cursor.classList.remove("first-position"));
  }
  cursor.classList.remove("rippling");

  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => cursor.classList.remove("visible"), 2_000);
  if (value.action === "click" && motion) {
    rippleTimer = setTimeout(() => {
      if (sequence !== currentSequence) return;
      cursor.classList.remove("rippling");
      void cursor.offsetWidth;
      cursor.classList.add("rippling");
      rippleTimer = setTimeout(() => cursor.classList.remove("rippling"), 360);
    }, 320);
  }
};

export {};
