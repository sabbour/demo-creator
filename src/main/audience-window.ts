interface Window {
  isFullScreen(): boolean;
  isMaximized(): boolean;
  setFullScreen(value: boolean): void;
  maximize(): void;
  unmaximize(): void;
}

export class AudienceWindow {
  private prior: { fullScreen: boolean; maximized: boolean } | undefined;

  constructor(private readonly window: Window) {}

  get active(): boolean { return this.prior !== undefined; }

  enter(): void {
    if (this.active) return;
    this.prior = { fullScreen: this.window.isFullScreen(), maximized: this.window.isMaximized() };
    if (!this.prior.fullScreen) this.window.setFullScreen(true);
  }

  leave(): void {
    const prior = this.prior;
    if (!prior) return;
    this.prior = undefined;
    if (this.window.isFullScreen() !== prior.fullScreen) this.window.setFullScreen(prior.fullScreen);
    if (!prior.fullScreen && this.window.isMaximized() !== prior.maximized) {
      if (prior.maximized) this.window.maximize();
      else this.window.unmaximize();
    }
  }

  nativeChanged(): boolean {
    if (!this.active || this.window.isFullScreen()) return false;
    this.prior = undefined;
    return true;
  }

  toggleAuthor(): void {
    this.window.setFullScreen(!this.window.isFullScreen());
  }
}
