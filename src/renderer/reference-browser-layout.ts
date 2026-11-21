export interface BrowserRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function visibleBrowserBounds(viewport: BrowserRect | null, clip: BrowserRect | null): BrowserRect {
  if (!viewport || !clip) return { x: 0, y: 0, width: 0, height: 0 };
  const x = Math.max(viewport.x, clip.x, 0);
  const y = Math.max(viewport.y, clip.y, 0);
  const right = Math.min(viewport.x + viewport.width, clip.x + clip.width);
  const bottom = Math.min(viewport.y + viewport.height, clip.y + clip.height);
  return { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) };
}

export function fitBrowserBounds(
  bounds: BrowserRect,
  viewport: { width: number; height: number } | null,
): BrowserRect {
  if (!viewport || bounds.width <= 0 || bounds.height <= 0) return bounds;
  const ratio = viewport.width / viewport.height;
  const widthByHeight = bounds.height * ratio;
  if (widthByHeight <= bounds.width) {
    return {
      x: bounds.x + (bounds.width - widthByHeight) / 2,
      y: bounds.y,
      width: widthByHeight,
      height: bounds.height,
    };
  }
  const heightByWidth = bounds.width / ratio;
  return {
    x: bounds.x,
    y: bounds.y + (bounds.height - heightByWidth) / 2,
    width: bounds.width,
    height: heightByWidth,
  };
}
