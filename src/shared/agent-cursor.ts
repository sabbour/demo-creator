export const agentCursorIdleMs = 2_000;
export const agentCursorGlideMs = 320;
export const agentCursorRippleMs = 360;

export type AgentCursorAction = "move" | "click" | "type" | "select";

export interface AgentCursorPoint {
  x: number;
  y: number;
}

export interface AgentCursorViewBounds extends AgentCursorPoint {
  width: number;
  height: number;
  zoom: number;
}

export interface AgentCursorEvent {
  browserId: string;
  action: AgentCursorAction;
  point: AgentCursorPoint;
  sequence: number;
}

export interface AgentCursorVisibility {
  agentDriving: boolean;
  userHasControl: boolean;
  turnEnded: boolean;
  lastActionAt: number;
  now: number;
}

export function agentCursorWindowPoint(
  pagePoint: AgentCursorPoint,
  view: AgentCursorViewBounds,
): AgentCursorPoint {
  return {
    x: view.x + pagePoint.x * view.zoom,
    y: view.y + pagePoint.y * view.zoom,
  };
}

export function agentCursorOverlayPoint(
  pagePoint: AgentCursorPoint,
  view: AgentCursorViewBounds,
): AgentCursorPoint {
  const windowPoint = agentCursorWindowPoint(pagePoint, view);
  return {
    x: windowPoint.x - view.x,
    y: windowPoint.y - view.y,
  };
}

export function isAgentCursorVisible(state: AgentCursorVisibility): boolean {
  return state.agentDriving &&
    !state.userHasControl &&
    !state.turnEnded &&
    state.now - state.lastActionAt <= agentCursorIdleMs;
}

export function agentCursorMotion(reducedMotion: boolean): {
  glideMs: number;
  rippleMs: number;
} {
  return reducedMotion
    ? { glideMs: 0, rippleMs: 0 }
    : { glideMs: agentCursorGlideMs, rippleMs: agentCursorRippleMs };
}

export type AgentCursorCapture =
  | "page-screenshot"
  | "pack-evidence"
  | "demo-capture"
  | "video-capture";

export function isAgentCursorIncludedInCapture(_capture: AgentCursorCapture): boolean {
  return false;
}
