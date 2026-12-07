import type { AppAlertSettings } from "../shared/app-settings.js";
import type { AgentAlertNavigation, AgentAlertPopupRequest } from "../shared/agent-alerts.js";

export type AgentAlertKind = "decision" | "completion";

export interface AgentAlertEvent {
  kind: AgentAlertKind;
  id: string;
  title: string;
  body: string;
  navigation: AgentAlertNavigation;
}

export interface AgentAlertHost {
  play(kind: AgentAlertKind): void | Promise<void>;
  popup(request: AgentAlertPopupRequest): void | Promise<void>;
  reportError(message: string): void;
}

export class AgentAlertCoordinator {
  private settings: AppAlertSettings | null = null;
  private seen = new Set<string>();
  private pending: AgentAlertEvent[] = [];

  async updateSettings(settings: AppAlertSettings): Promise<void> {
    this.settings = structuredClone(settings);
    const pending = this.pending.splice(0);
    for (const event of pending) await this.emit(event);
  }

  seed(ids: Iterable<string>): void {
    for (const id of ids) this.seen.add(id);
  }

  async emit(event: AgentAlertEvent): Promise<void> {
    const key = `${event.kind}:${event.id}`;
    if (this.seen.has(key)) return;
    if (!this.settings) {
      this.pending.push(event);
      return;
    }
    this.seen.add(key);
    const enabled = event.kind === "decision"
      ? { chime: this.settings.decisionChime, popup: this.settings.decisionPopup }
      : { chime: this.settings.completionChime, popup: this.settings.completionPopup };
    if (enabled.chime) {
      try {
        await this.host.play(event.kind);
      } catch {
        this.host.reportError(`${event.kind === "decision" ? "Decision" : "Completion"} sound is unavailable on this device.`);
      }
    }
    if (enabled.popup) {
      try {
        await this.host.popup({
          id: key,
          title: event.title,
          body: event.body,
          navigation: event.navigation,
        });
      } catch {
        this.host.reportError(`${event.kind === "decision" ? "Decision" : "Completion"} notifications are unavailable.`);
      }
    }
  }

  constructor(private readonly host: AgentAlertHost) {}
}

export function playAgentAlertSound(kind: AgentAlertKind): void {
  const AudioContextClass = globalThis.AudioContext ??
    (globalThis as typeof globalThis & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioContextClass) throw new Error("Audio is unavailable.");
  const context = new AudioContextClass();
  const notes = kind === "decision" ? [659.25, 880] : [440, 554.37, 659.25];
  notes.forEach((frequency, index) => {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const start = context.currentTime + index * 0.12;
    oscillator.type = kind === "decision" ? "sine" : "triangle";
    oscillator.frequency.setValueAtTime(frequency, start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.12, start + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.1);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start(start);
    oscillator.stop(start + 0.11);
  });
  window.setTimeout(() => void context.close().catch(() => undefined), 800);
}
