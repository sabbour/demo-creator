export interface ShowableWindow {
  show(): void;
  isMinimized(): boolean;
  restore(): void;
  focus(): void;
}

/**
 * Shows a new window in its normal state. Windows applies a minimized launch state, for example
 * from the process start information, to the first show of a window.
 */
export function showInNormalState(window: ShowableWindow): void {
  window.show();
  if (window.isMinimized()) window.restore();
  window.focus();
}
