import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import * as sdk from "microsoft-cognitiveservices-speech-sdk";
import { z } from "zod";
import { sameSpeechIdentity, type SavedSpeechConfiguration, type SpeechSelection } from "../shared/narration.js";
import { SpeechProviderError } from "./speech-service.js";
import type {
  SpeechProvider, SpeechProviderAudio, SpeechProviderIdentity, SpeechProviderWord,
} from "./speech-service.js";

const speechAudience = "https://cognitiveservices.azure.com";
const commands = {
  account: ["account", "show"],
  speech: ["account", "get-access-token", "--resource", speechAudience],
  management: ["account", "get-access-token", "--resource", "https://management.azure.com/"],
};
const execute = promisify(execFile);
const guid = z.guid().toLowerCase();
const accountSchema = z.object({
  id: guid, tenantId: guid, environmentName: z.literal("AzureCloud"), state: z.literal("Enabled"),
  user: z.object({ name: z.string().min(1).max(256), type: z.literal("user") }),
});
const tokenSchema = z.object({
  subscription: guid, tenant: guid, tokenType: z.literal("Bearer"),
  accessToken: z.string().min(1).max(32_768),
});
const claimsSchema = z.object({
  tid: guid, oid: guid, exp: z.number(), aud: z.enum([speechAudience, `${speechAudience}/`]),
  upn: z.string().optional(), preferred_username: z.string().optional(), unique_name: z.string().optional(),
});
const resourceSchema = z.object({
  id: z.string(), location: z.string(), kind: z.enum(["SpeechServices", "AIServices", "CognitiveServices"]),
  type: z.string().toLowerCase().pipe(z.literal("microsoft.cognitiveservices/accounts")),
  properties: z.object({ provisioningState: z.literal("Succeeded") }),
});
const resourcePath = /^\/subscriptions\/([^/]+)\/resourceGroups\/([a-z0-9_().-]{1,90})\/providers\/Microsoft\.CognitiveServices\/accounts\/[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$/i;
const maxAudioBytes = 24 * 1024 * 1024;
const messages = {
  signin: "Sign in with az login and select the Azure subscription. Then select Check account and test the voice again.",
  identity: "The Azure account no longer matches. Select Check account and test the voice again.",
  resource: "Check the Azure Speech or Foundry resource ID, subscription and region. Then test the voice again.",
  access: "Check access to the Azure resource and the Speech synthesis role. Then test the voice again.",
  voice: "Choose an available voice short name for this region and test it again.",
  synthesis: "Azure Speech could not create the narration. Check synthesis access and test the voice again.",
  timing: "Azure Speech returned incomplete or excessive audio or word times. Try a shorter cue.",
  timeout: "Azure Speech timed out. Check the connection and try again.",
  cancelled: "Narration was cancelled.",
  busy: "Narration is already in progress. Wait for it to finish before trying again.",
  stopping: "Azure Speech is still stopping. Wait and try again. If it does not stop, restart Demo Creator.",
};

function failure(code: keyof typeof messages): SpeechProviderError {
  return new SpeechProviderError(messages[code], code);
}

async function runCli(command: keyof typeof commands, signal: AbortSignal): Promise<unknown> {
  signal.throwIfAborted();
  // Azure CLI ships as az.cmd on Windows. All command arguments are constants.
  const args = [...commands[command], "--only-show-errors", "--output", "json"];
  const windows = process.platform === "win32";
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(10_000)]);
  const pending = execute(windows ? "cmd.exe" : "az",
    windows ? ["/d", "/s", "/c", "az", ...args] : args,
    { windowsHide: true, maxBuffer: 64 * 1024 });
  const child = pending.child;
  const stop = () => {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
    if (!windows) {
      child.kill();
      return;
    }
    // Stopping cmd.exe alone leaves the CLI child running.
    const taskkill = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "taskkill.exe");
    execFile(taskkill, ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, timeout: 2_000 }, error => {
      if (error && child.exitCode === null) child.kill();
    });
  };
  deadline.addEventListener("abort", stop, { once: true });
  try {
    const { stdout } = await pending;
    deadline.throwIfAborted();
    return JSON.parse(stdout);
  } finally {
    deadline.removeEventListener("abort", stop);
  }
}

function speechConfig(token: string, region: string): sdk.SpeechConfig {
  sdk.Recognizer.enableTelemetry(false);
  sdk.Diagnostics.SetLoggingLevel(sdk.LogLevel.None);
  sdk.Diagnostics.StopConsoleOutput();
  return sdk.SpeechConfig.fromAuthorizationToken(token, region);
}

type Synthesizer = Pick<sdk.SpeechSynthesizer, "wordBoundary" | "synthesizing" | "speakTextAsync" | "close">;
interface Dependencies {
  cli?: typeof runCli;
  fetch?: typeof fetch;
  config?: typeof speechConfig;
  synthesizer?: (config: sdk.SpeechConfig) => Synthesizer;
  timeoutMs?: number;
  closeTimeoutMs?: number;
}

export class AzureSpeechProvider implements SpeechProvider {
  private active = false;
  private stopping = false;

  constructor(private readonly deps: Dependencies = {}) {}

  get unavailableReason(): string | null {
    return this.stopping ? messages.stopping : null;
  }

  async getIdentity(signal: AbortSignal): Promise<SpeechProviderIdentity> {
    const { identity } = await this.bounded(signal, child => this.credential(child));
    return identity;
  }

  test(selection: SpeechSelection, text: string, signal: AbortSignal, identity: SpeechProviderIdentity) {
    return this.request(selection, text, signal, identity);
  }

  async synthesize(configuration: SavedSpeechConfiguration, text: string, signal: AbortSignal) {
    const { wav, words } = await this.request(configuration, text, signal, configuration);
    return { wav, words };
  }

  async assertIdentity(identity: SpeechProviderIdentity, signal: AbortSignal): Promise<void> {
    await this.bounded(signal, child => this.credential(child, identity));
  }

  private async bounded<T>(external: AbortSignal, operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (external.aborted) throw failure("cancelled");
    const controller = new AbortController();
    const signal = AbortSignal.any([external, controller.signal]);
    const timer = setTimeout(() => controller.abort(), this.deps.timeoutMs ?? 30_000);
    const cancelled = new Promise<never>((_, reject) => {
      signal.addEventListener("abort", () => reject(failure(external.aborted ? "cancelled" : "timeout")), { once: true });
    });
    try {
      return await Promise.race([operation(signal), cancelled]);
    } catch (error) {
      if (signal.aborted) throw failure(external.aborted ? "cancelled" : "timeout");
      throw error instanceof SpeechProviderError ? error : failure("synthesis");
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }

  private async credential(signal: AbortSignal, expected?: SpeechProviderIdentity) {
    const cli = this.deps.cli ?? runCli;
    signal.throwIfAborted();
    const [account, token] = await Promise.all([cli("account", signal), cli("speech", signal)])
      .then(([a, t]) => [accountSchema.parse(a), tokenSchema.parse(t)] as const)
      .catch(() => { throw failure("signin"); });
    // Compare the CLI credential with the active user. Azure authenticates the token.
    const parts = token.accessToken.split(".");
    let claims;
    try {
      if (parts.length !== 3 || !parts.every(part => /^[\w-]+$/.test(part))) throw failure("identity");
      claims = claimsSchema.parse(JSON.parse(Buffer.from(parts[1]!, "base64url").toString("utf8")));
    } catch {
      throw failure("identity");
    }
    const identity = {
      account: account.user.name, tenantId: account.tenantId,
      principalId: claims.oid, subscriptionId: account.id,
    };
    if (token.subscription !== account.id || token.tenant !== account.tenantId || claims.tid !== account.tenantId ||
        claims.exp <= Date.now() / 1000 ||
        ![claims.preferred_username, claims.upn, claims.unique_name].some(name => name?.toLowerCase() === identity.account.toLowerCase()) ||
        (expected && !sameSpeechIdentity(expected, identity))) {
      throw failure("identity");
    }
    return { identity, token: token.accessToken };
  }

  private async read(url: string, token: string, signal: AbortSignal, limit: number): Promise<unknown> {
    signal.throwIfAborted();
    const response = await (this.deps.fetch ?? fetch)(url, {
      signal, redirect: "error", headers: { Authorization: `Bearer ${token}` },
    }).catch(() => { throw failure("access"); });
    if (!response.ok || !response.body) {
      void response.body?.cancel().catch(() => {});
      throw failure(response.status === 404 ? "resource" : "access");
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > limit) throw failure("access");
        chunks.push(value);
      }
      return JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      void reader.cancel().catch(() => {});
      throw failure("access");
    }
  }

  private request(selection: SpeechSelection, text: string, external: AbortSignal, expected: SpeechProviderIdentity) {
    return this.bounded(external, async signal => {
      if (!expected) throw failure("identity");
      if (this.stopping) throw failure("stopping");
      if (this.active) throw failure("busy");
      this.active = true;
      // The caller can cancel its wait before the SDK finishes shutting down.
      try {
        return await this.run(selection, text, signal, { ...expected });
      } finally {
        this.active = false;
      }
    });
  }

  private async run({ resourceId, region, voice }: SpeechSelection, text: string, signal: AbortSignal,
    expected: SpeechProviderIdentity) {
    const path = resourcePath.exec(resourceId);
    if (!path || !guid.safeParse(path[1]).success || path[2]!.endsWith(".") ||
        !/^(?!china|usgov)[a-z][a-z0-9]{1,62}$/.test(region)) throw failure("resource");
    if (!/^[a-zA-Z0-9:_-]{1,128}$/.test(voice)) throw failure("voice");
    if (!text.trim() || text.length > 16_000) throw failure("synthesis");
    const { identity, token } = await this.credential(signal, expected);
    if (identity.subscriptionId !== path[1]!.toLowerCase()) throw failure("resource");
    const management = await (this.deps.cli ?? runCli)("management", signal)
      .then(value => tokenSchema.parse(value)).catch(() => { throw failure("access"); });
    if (management.subscription !== identity.subscriptionId || management.tenant !== identity.tenantId) {
      throw failure("identity");
    }
    const resource = resourceSchema.safeParse(await this.read(
      `https://management.azure.com${resourceId}?api-version=2024-10-01`, management.accessToken, signal, 256 * 1024));
    if (!resource.success || resource.data.id.toLowerCase() !== resourceId.toLowerCase() ||
        resource.data.location.toLowerCase() !== region) throw failure("resource");
    const voices = await this.read(`https://${region}.tts.speech.microsoft.com/cognitiveservices/voices/list`,
      `aad#${resourceId}#${token}`, signal, 4 * 1024 * 1024);
    if (!Array.isArray(voices) || !voices.some(item => item?.ShortName === voice)) throw failure("voice");
    const current = await this.credential(signal, identity);
    const audio = await this.speak(`aad#${resourceId}#${current.token}`, region, voice, text, signal);
    await this.credential(signal, identity);
    return { ...audio, identity };
  }

  private close(synth: Synthesizer): Promise<void> {
    this.stopping = true;
    return new Promise((resolve, reject) => {
      const failed = () => {
        clearTimeout(timer);
        reject(failure("stopping"));
      };
      const timer = setTimeout(failed, this.deps.closeTimeoutMs ?? 3_000);
      let acknowledged = false;
      try {
        synth.close(() => {
          if (acknowledged) return;
          acknowledged = true;
          clearTimeout(timer);
          // A late acknowledgement releases the guard even after the deadline.
          this.stopping = false;
          resolve();
        }, failed);
      } catch {
        failed();
      }
    });
  }

  private async speak(token: string, region: string, voice: string, text: string,
    signal: AbortSignal): Promise<SpeechProviderAudio> {
    signal.throwIfAborted();
    const config = (this.deps.config ?? speechConfig)(token, region);
    let synth: Synthesizer | undefined;
    let finished = false;
    let cancel: () => void = () => {};
    try {
      config.speechSynthesisVoiceName = voice;
      config.speechSynthesisOutputFormat = sdk.SpeechSynthesisOutputFormat.Riff24Khz16BitMonoPcm;
      const speaker = this.deps.synthesizer ? this.deps.synthesizer(config) : new sdk.SpeechSynthesizer(config, null);
      synth = speaker;
      const words: SpeechProviderWord[] = [];
      let bytes = 0;
      return await new Promise<SpeechProviderAudio>((resolve, reject) => {
        const fail = (code: keyof typeof messages) => {
          if (finished) return;
          finished = true;
          reject(failure(code));
        };
        cancel = () => fail("cancelled");
        signal.addEventListener("abort", cancel, { once: true });
        speaker.synthesizing = (_, event) => {
          if (finished) return;
          bytes += event.result.audioData.byteLength;
          if (bytes > maxAudioBytes) fail("timing");
        };
        speaker.wordBoundary = (_, event) => {
          if (finished || event.boundaryType !== sdk.SpeechSynthesisBoundaryType.Word) return;
          if (words.length >= 10_000 || !event.text?.trim() || event.text.length > 256) return fail("timing");
          words.push({ text: event.text, offset100ns: event.audioOffset, duration100ns: event.duration });
        };
        speaker.speakTextAsync(text, result => {
          if (finished) return;
          if (result?.reason !== sdk.ResultReason.SynthesizingAudioCompleted) return fail("synthesis");
          if (!result.audioData?.byteLength || result.audioData.byteLength > maxAudioBytes || !words.length) return fail("timing");
          finished = true;
          resolve({ wav: Buffer.from(result.audioData), words });
        }, () => fail("synthesis"));
      });
    } finally {
      finished = true;
      signal.removeEventListener("abort", cancel);
      try {
        if (synth) await this.close(synth);
      } finally {
        config.close();
      }
    }
  }
}
