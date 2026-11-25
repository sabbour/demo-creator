export interface BrowserRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface BrowserFit extends BrowserRect {
  scale: number;
}

export const browserViewportGutter = 20;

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
  devicePixelRatio?: number,
): BrowserFit {
  if (!viewport || viewport.width <= 0 || viewport.height <= 0 ||
      bounds.width <= 0 || bounds.height <= 0) {
    return { ...bounds, scale: 1 };
  }
  const availableWidth = Math.max(0, bounds.width - browserViewportGutter * 2);
  const availableHeight = Math.max(0, bounds.height - browserViewportGutter * 2);
  let scale = Math.min(1, availableWidth / viewport.width, availableHeight / viewport.height);
  if (scale <= 0) {
    return {
      x: bounds.x + bounds.width / 2,
      y: bounds.y + bounds.height / 2,
      width: 0,
      height: 0,
      scale: 0,
    };
  }
  const step = Number.isInteger(viewport.width) && Number.isInteger(viewport.height)
    ? greatestCommonDivisor(viewport.width, viewport.height)
    : 0;
  if (devicePixelRatio && Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 && step) {
    // WebView2 rounds the view size up to whole DIPs and then to whole device pixels.
    // Pick a scale where both sides are whole in both units, so the page lays out at
    // exactly the preset size.
    const whole = (value: number) => Math.abs(value - Math.round(value)) < 1e-6;
    const largest = Math.max(1, Math.floor(scale * step + 1e-9));
    let units = largest;
    for (let candidate = largest; candidate >= Math.max(1, largest - step); candidate--) {
      if (whole(viewport.width * candidate / step * devicePixelRatio) &&
          whole(viewport.height * candidate / step * devicePixelRatio)) {
        units = candidate;
        break;
      }
    }
    scale = units / step;
  }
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

function greatestCommonDivisor(a: number, b: number): number {
  while (b) [a, b] = [b, a % b];
  return a;
}
