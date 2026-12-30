import { fitBrowserViewport } from "./reference-browser-layout.js";

interface Audience {
  getBoundingClientRect(): { width: number; height: number };
}

interface Frames {
  style: Pick<CSSStyleDeclaration, "cssText" | "left" | "top" | "width" | "height" | "transform" | "visibility">;
}

export function layoutDemoRehearsalAudience(
  audience: Audience,
  frames: Frames,
  fullScreen: boolean,
  viewport: { width: number; height: number },
  activeViewport?: { width: number; height: number },
): void {
  if (fullScreen && !activeViewport) {
    frames.style.cssText = "";
    return;
  }
  const rect = audience.getBoundingClientRect();
  const logical = activeViewport ?? viewport;
  const fit = fullScreen && activeViewport
    ? (() => {
      const scale = Math.min(rect.width / logical.width, rect.height / logical.height);
      return { x: (rect.width - logical.width * scale) / 2, y: (rect.height - logical.height * scale) / 2, scale };
    })()
    : fitBrowserViewport({ x: 0, y: 0, width: rect.width, height: rect.height }, logical);
  frames.style.left = `${fit.x}px`;
  frames.style.top = `${fit.y}px`;
  frames.style.width = `${logical.width}px`;
  frames.style.height = `${logical.height}px`;
  frames.style.transform = `scale(${fit.scale})`;
  frames.style.visibility = fit.scale > 0 ? "visible" : "hidden";
}
