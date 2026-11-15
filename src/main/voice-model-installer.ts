import type { BrowserWindow } from "electron";
import type { VoiceModelInstallResult } from "../shared/voice.js";
import { importVoiceModel } from "./voice-model-import.js";

type SourceKind = "zip" | "folder";

export class VoiceModelInstaller {
  private active: { owner: string; abort: AbortController; finished: Promise<void> } | null = null;

  constructor(
    private readonly cache: string,
    private readonly voiceBusy: () => boolean,
    private readonly selectSource: (window: BrowserWindow, source: SourceKind) => Promise<string | null>,
    private readonly prepareModelInstall?: () => Promise<boolean>,
    private readonly finishModelInstall?: () => void
  ) {}

  get busy(): boolean {
    return this.active !== null;
  }

  async install(window: BrowserWindow, owner: string, value: unknown): Promise<VoiceModelInstallResult> {
    if (value !== "zip" && value !== "folder") return { kind: "error", message: "Choose a ZIP file or folder." };
    if (this.active || this.voiceBusy()) return { kind: "error", message: "Stop dictation before installing a model." };
    let finish!: () => void;
    const finished = new Promise<void>((resolve) => { finish = resolve; });
    const job = { owner, abort: new AbortController(), finished };
    let prepared = false;
    this.active = job;
    try {
      const source = await this.selectSource(window, value);
      if (!source || job.abort.signal.aborted) return { kind: "cancelled" };
      if (this.prepareModelInstall) {
        prepared = await this.prepareModelInstall();
        if (!prepared) {
          return { kind: "error", message: "Local speech cleanup could not be confirmed." };
        }
      }
      return { kind: "installed", version: await importVoiceModel(source, this.cache, job.abort.signal) };
    } catch (error) {
      if (job.abort.signal.aborted && error instanceof Error &&
          (error.name === "AbortError" || error.message === "Model installation cancelled.")) {
        return { kind: "cancelled" };
      }
      const message = error instanceof Error ? error.message : "The model could not be installed.";
      return { kind: "error", message: message.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").slice(0, 1000) };
    } finally {
      if (prepared) this.finishModelInstall?.();
      if (this.active === job) this.active = null;
      finish();
    }
  }

  async cancel(owner: string): Promise<void> {
    const job = this.active;
    if (!job || job.owner !== owner) return;
    job.abort.abort();
    await job.finished;
  }
}
