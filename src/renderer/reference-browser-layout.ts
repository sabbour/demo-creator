export interface BrowserRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface BrowserFit extends BrowserRect {
  scale: number;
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
  const { scale: _scale, ...fit } = fitBrowserViewport(bounds, viewport);
  return fit;
}

export function fitBrowserViewport(
  bounds: BrowserRect,
  viewport: { width: number; height: number } | null,
): BrowserFit {
  if (!viewport || viewport.width <= 0 || viewport.height <= 0 ||
      bounds.width <= 0 || bounds.height <= 0) {
    return { ...bounds, scale: 1 };
  }
  const scale = Math.min(1, bounds.width / viewport.width, bounds.height / viewport.height);
  const width = viewport.width * scale;
  const height = viewport.height * scale;
  return {
    x: bounds.x + (bounds.width - width) / 2,
    y: bounds.y + (bounds.height - height) / 2,
    width,
    height,
    scale,
  };
}
