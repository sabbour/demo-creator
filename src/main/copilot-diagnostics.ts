import { execFile } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { chmod, lstat, mkdir, open, readdir, unlink, writeFile } from "node:fs/promises";
import { Session } from "node:inspector";
import { monitorEventLoopDelay } from "node:perf_hooks";
import path from "node:path";
import { promisify } from "node:util";
import type { BrowserOriginApprovalFailureReason } from "../shared/browser-agent.js";
import { copilotRuntimeReason, responseFormatProblem } from "../shared/copilot-errors.js";
import { sanitizePackChatActivityText } from "../shared/pack-chat-activity.js";
import { sanitizePageText } from "./reference-page.js";

const execFileAsync = promisify(execFile);
const maximumBytes = 1_048_576;
export const diagnosticLoggingNotices = {
  failed: "Local diagnostic logging failed.",
  pending: "Local diagnostic logging is pending."
} as const;

interface EventLoopDelayHistogram {
  readonly max: number;
  mean: number;
  enable(): void;
  disable(): void;
  percentile(value: number): number;
  reset(): void;
}

export interface CpuProfiler {
  start(): Promise<void>;
  stop(): Promise<unknown>;
  dispose(): void;
}

function createInspectorCpuProfiler(): CpuProfiler {
  const session = new Session();
  const post = (method: string) => new Promise<unknown>((resolve, reject) => {
    session.post(method, (error, result) => error ? reject(error) : resolve(result));
  });
  return {
    start: async () => {
      session.connect();
      await post("Profiler.enable");
      await post("Profiler.start");
    },
    stop: async () => (await post("Profiler.stop") as { profile: unknown }).profile,
    dispose: () => {
      try { session.disconnect(); } catch {}
    },
  };
}

export function startMainThreadDelayMonitor(
  record: (event: string, details: Record<string, string | number | boolean | null>) => void,
  options: {
    intervalMs?: number;
    thresholdMs?: number;
    createHistogram?: (resolution: number) => EventLoopDelayHistogram;
    setInterval?: typeof setInterval;
    clearInterval?: typeof clearInterval;
    profileDirectory?: string;
    createProfiler?: () => CpuProfiler;
    now?: () => number;
    setTimeout?: typeof setTimeout;
    clearTimeout?: typeof clearTimeout;
  } = {},
): () => void {
  let histogram: EventLoopDelayHistogram | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let profileTimer: ReturnType<typeof setTimeout> | undefined;
  let activeProfile: {
    profiler: CpuProfiler;
    ready: Promise<void>;
  } | undefined;
  let lastProfileAt = Number.NEGATIVE_INFINITY;
  let monitorStopped = false;
  const profileDurationMs = 15_000;
  const profileRateLimitMs = 10 * 60_000;
  const maxProfiles = 5;
  const saveProfile = async (profile: unknown, timestamp: number) => {
    const directory = options.profileDirectory;
    if (!directory) return;
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const iso = new Date(timestamp).toISOString().replace(/[:.]/gu, "-");
    const fileName = `main-thread-${iso}.cpuprofile`;
    await writeFile(path.join(directory, fileName), JSON.stringify(profile), { mode: 0o600 });
    const profiles = (await readdir(directory))
      .filter((name) => /^main-thread-.+\.cpuprofile$/u.test(name))
      .sort();
    await Promise.all(profiles.slice(0, Math.max(0, profiles.length - maxProfiles))
      .map((name) => unlink(path.join(directory, name))));
    record("main-thread-profile-saved", { fileName });
  };
  const finishProfile = async () => {
    const active = activeProfile;
    if (!active) return;
    activeProfile = undefined;
    if (profileTimer !== undefined) {
      try { (options.clearTimeout ?? clearTimeout)(profileTimer); } catch {}
      profileTimer = undefined;
    }
    try {
      await active.ready;
      const profile = await active.profiler.stop();
      await saveProfile(profile, lastProfileAt);
    } catch {} finally {
      try { active.profiler.dispose(); } catch {}
    }
  };
  const startProfile = (timestamp: number) => {
    if (!options.profileDirectory || activeProfile ||
        timestamp - lastProfileAt < profileRateLimitMs) return;
    let profiler: CpuProfiler;
    try {
      profiler = (options.createProfiler ?? createInspectorCpuProfiler)();
    } catch {
      return;
    }
    let ready: Promise<void>;
    try {
      ready = Promise.resolve(profiler.start());
    } catch {
      try { profiler.dispose(); } catch {}
      return;
    }
    ready = ready.catch((error: unknown) => {
      try { profiler.dispose(); } catch {}
      if (activeProfile?.profiler === profiler) activeProfile = undefined;
      throw error;
    });
    const active = { profiler, ready };
    activeProfile = active;
    void ready.then(() => {
      if (activeProfile !== active) return;
      lastProfileAt = timestamp;
      if (monitorStopped) {
        void finishProfile();
        return;
      }
      try {
        profileTimer = (options.setTimeout ?? setTimeout)(() => {
          profileTimer = undefined;
          void finishProfile();
        }, profileDurationMs);
        profileTimer.unref?.();
      } catch {
        void finishProfile();
      }
    }, () => undefined);
  };
  const stop = () => {
    monitorStopped = true;
    if (timer !== undefined) {
      try { (options.clearInterval ?? clearInterval)(timer); } catch {}
    }
    timer = undefined;
    try { histogram?.disable(); } catch {}
    void finishProfile();
  };
  try {
    const resolutionMs = 20;
    histogram = (options.createHistogram ?? ((resolution) =>
      monitorEventLoopDelay({ resolution })))(resolutionMs);
    const thresholdMs = options.thresholdMs ?? 200;
    histogram.enable();
    timer = (options.setInterval ?? setInterval)(() => {
      try {
        const maxMs = histogram!.max / 1e6;
        if (maxMs > thresholdMs) {
          record("main-thread-delay", {
            maxMs,
            p99Ms: histogram!.percentile(99) / 1e6,
            meanMs: histogram!.mean / 1e6,
          });
        }
        if (maxMs > 1_000) startProfile((options.now ?? Date.now)());
        histogram!.reset();
      } catch {
        try { histogram?.reset(); } catch {}
      }
    }, options.intervalMs ?? 10_000);
    timer.unref?.();
  } catch {
    stop();
  }
  return stop;
}

export function reportDiagnosticLoggingFailure(dialog: {
  showMessageBox(options: { type: "warning"; title: string; message: string; buttons: string[] }): Promise<unknown>;
  showErrorBox(title: string, content: string): void;
}): void {
  const fallback = () => {
    try { dialog.showErrorBox("Demo Creator", diagnosticLoggingNotices.failed); }
    catch { console.error(diagnosticLoggingNotices.failed); }
  };
  try {
    void dialog.showMessageBox({
      type: "warning", title: "Demo Creator", message: diagnosticLoggingNotices.failed, buttons: ["OK"]
    }).catch(fallback);
  } catch {
    fallback();
  }
}

export class DiagnosticLoggingError extends Error {
  constructor(message: string, readonly loggingStatus: keyof typeof diagnosticLoggingNotices, cause?: unknown) {
    super(`${message} ${diagnosticLoggingNotices[loggingStatus]}`, { cause });
  }
}

const allowedCodes = new Set([
  "ECONNABORTED", "ECONNREFUSED", "ECONNRESET", "EHOSTUNREACH",
  "ENETUNREACH", "ENOTFOUND", "EPIPE", "ETIMEDOUT"
]);
const allowedRpcCodes = new Set([-32700, -32600, -32601, -32602, -32603]);

function ownValue(value: unknown, key: string): unknown {
  if ((typeof value !== "object" || value === null) && typeof value !== "function") return undefined;
  try {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor && "value" in descriptor ? descriptor.value : undefined;
  } catch {
    return undefined;
  }
}

function status(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 100 && value <= 599
    ? value : undefined;
}

function errorMessages(error: unknown, depth = 0, seen = new Set<unknown>()): string[] {
  if (depth > 3) return [];
  if (typeof error === "string") return [error];
  if (((typeof error !== "object" || error === null) && typeof error !== "function") ||
      seen.has(error)) {
    return [];
  }
  seen.add(error);
  const direct = ownValue(error, "message");
  const messages = typeof direct === "string" ? [direct] : [];
  for (const key of ["cause", "error", "data", "response"]) {
    const child = ownValue(error, key);
    if (typeof child === "string") {
      messages.push(child);
    } else if (child !== undefined) {
      messages.push(...errorMessages(child, depth + 1, seen));
    }
  }
  return messages;
}

export function sanitizeCopilotUpstreamMessage(error: unknown): string | undefined {
  const raw = errorMessages(error).join("\n").slice(0, 16_384);
  if (!raw) return undefined;
  let sanitized = raw
    .replace(/^(?:Prompt|Content|Input)\b(?:\s*[:=])?\s+[^\r\n]*$/gimu, "[redacted-content]")
    .replace(/\b(?:private (?:prompt|message|narrative|cookie|url)|prompt secret)\b[^\r\n]*/giu, "[redacted-content]")
    .replace(/\b(?:file|https?):\/\/[^\s"'<>]+/giu, "[redacted-url]")
    .replace(/\b[A-Za-z]:\\[^\s"'<>]+/gu, "[redacted-path]")
    .replace(/\\\\[^\s"'<>]+/gu, "[redacted-path]")
    .replace(/(?<![A-Za-z0-9])\/(?:[A-Za-z0-9_.-]+\/)+[A-Za-z0-9_.-]+/gu, "[redacted-path]");
  try {
    sanitized = sanitizePageText(sanitized);
  } catch {
    sanitized = sanitized.slice(0, 4096);
  }
  return sanitizePackChatActivityText(sanitized, 300);
}

export function extractCopilotUpstreamRequestId(error: unknown): string | undefined {
  const text = errorMessages(error).join("\n");
  const labeled = /\bRequest ID\s*:\s*([A-Za-z0-9][A-Za-z0-9._:-]{0,127})/iu.exec(text)?.[1];
  if (labeled) return labeled.replace(/:$/u, "");
  const correlation = /(?:^|[\s([])([A-F0-9]{4}:[A-F0-9:-]{7,127}[A-F0-9])(?=$|[\s)\]])/iu.exec(text)?.[1];
  return correlation?.toUpperCase();
}

function sanitizeDiagnosticIdentifier(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const cleaned = value.trim();
  if (!cleaned || cleaned.length > 128 || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(cleaned)) {
    return undefined;
  }
  if (/(?:password|secret|token|authorization|cookie|api[-_]?key|bearer|basic)/iu.test(cleaned)) {
    return undefined;
  }
  return cleaned;
}

function errorTypeName(error: unknown): string | undefined {
  if (!(error instanceof Error)) return undefined;
  const name = ownValue(error, "name");
  if (typeof name === "string") return name === "Error" ? undefined : name;
  try {
    const constructorName = error.constructor?.name;
    return typeof constructorName === "string" && constructorName !== "Error" ? constructorName : undefined;
  } catch {
    return undefined;
  }
}

export function copilotDiagnostic(
  error: unknown,
  requestId: string,
  operation: "create-session" | "send",
  metadata: { taskName?: string | undefined; modelId?: string | undefined } = {},
) {
  const code = ownValue(error, "code");
  const response = ownValue(error, "response");
  const httpStatus = status(ownValue(error, "status")) ?? status(ownValue(error, "statusCode")) ??
    status(ownValue(response, "status"));
  const runtime = copilotRuntimeReason(error);
  const formatProblem = responseFormatProblem(error);
  const upstreamMessage = sanitizeCopilotUpstreamMessage(error) ??
    (formatProblem ? sanitizePackChatActivityText(`Response format: ${formatProblem}`, 300) : undefined);
  const upstreamRequestId = extractCopilotUpstreamRequestId(error);
  const taskName = sanitizeDiagnosticIdentifier(metadata.taskName);
  const modelId = sanitizeDiagnosticIdentifier(metadata.modelId);
  const errorName = sanitizeDiagnosticIdentifier(errorTypeName(error));
  return {
    timestamp: new Date().toISOString(),
    event: "copilot-request-failed",
    operation,
    ...(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)
      ? { requestId } : {}),
    ...(httpStatus === undefined ? {} : { httpStatus }),
    ...(typeof code === "string" && allowedCodes.has(code) ? { code } : {}),
    ...(typeof code === "number" && allowedRpcCodes.has(code)
      ? { rpcCode: code }
      : runtime ? { rpcCode: runtime.code } : {}),
    ...(runtime ? { runtimeReason: runtime.category } : {}),
    ...(formatProblem ? { responseFormatInvalid: true } : {}),
    ...(errorName ? { errorName } : {}),
    ...(upstreamMessage ? { upstreamMessage } : {}),
    ...(upstreamRequestId ? { upstreamRequestId } : {}),
    ...(taskName ? { taskName } : {}),
    ...(modelId ? { modelId } : {}),
  };
}

export interface ToolCallDiagnostic {
  toolName: string;
  toolCallId?: string | undefined;
  programToolCallId?: string | undefined;
  durationMs: number;
  success: boolean;
  errorCode?: string | undefined;
  error?: string | undefined;
  resultChars: number;
  argumentFingerprint?: string | undefined;
}

export function toolCallDiagnostic(
  requestId: string,
  call: ToolCallDiagnostic,
  metadata: { taskName?: string | undefined; modelId?: string | undefined } = {},
) {
  const toolName = sanitizeDiagnosticIdentifier(call.toolName);
  const errorCode = sanitizeDiagnosticIdentifier(call.errorCode);
  const toolCallId = sanitizeDiagnosticIdentifier(call.toolCallId);
  const programToolCallId = sanitizeDiagnosticIdentifier(call.programToolCallId);
  const error = typeof call.error === "string"
    ? sanitizePackChatActivityText(call.error, 300)
    : undefined;
  const taskName = sanitizeDiagnosticIdentifier(metadata.taskName);
  const modelId = sanitizeDiagnosticIdentifier(metadata.modelId);
  const count = (value: number) => Number.isSafeInteger(value) && value >= 0 ? value : -1;
  const argumentFingerprint = /^[0-9a-f]{64}$/u.test(call.argumentFingerprint ?? "")
    ? call.argumentFingerprint
    : undefined;
  return {
    timestamp: new Date().toISOString(),
    event: "copilot-tool-call" as const,
    ...(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)
      ? { requestId } : {}),
    ...(taskName ? { taskName } : {}),
    ...(modelId ? { modelId } : {}),
    toolName: toolName ?? "unknown",
    ...(toolCallId ? { toolCallId } : {}),
    ...(programToolCallId ? { programToolCallId } : {}),
    durationMs: count(call.durationMs),
    success: call.success === true,
    ...(errorCode ? { errorCode } : {}),
    ...(error ? { error } : {}),
    resultChars: count(call.resultChars),
    ...(argumentFingerprint ? { argumentFingerprint } : {}),
  };
}

const safeToolArgumentNames = new Set([
  "action", "crop", "effect", "kind", "method", "mode", "operation", "outcome",
  "previewOnly", "readOnly", "reason", "scale", "state", "status", "type",
]);

function canonicalDiagnosticJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalDiagnosticJson).join(",")}]`;
  if (!value || typeof value !== "object") return JSON.stringify(value);
  return `{${Object.entries(value).sort(([left], [right]) => left.localeCompare(right))
    .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalDiagnosticJson(entry)}`).join(",")}}`;
}

function safeToolArgumentValue(value: unknown): unknown {
  if (value === null || typeof value === "boolean" || typeof value === "number") {
    return Number.isFinite(value) || typeof value !== "number" ? value : null;
  }
  if (typeof value === "string") {
    return /^(?:[A-Za-z0-9_.:@+-]{1,128})$/u.test(value) &&
      !/^(?:https?:|file:)/iu.test(value) &&
      !value.includes("\\")
      ? value
      : diagnosticValueShape(value);
  }
  if (Array.isArray(value)) return value.map((entry) => safeToolArgumentValue(entry));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).sort(([left], [right]) =>
      left.localeCompare(right)).flatMap(([key, entry]) => {
        if (safeToolArgumentName(key)) return [[key, safeToolArgumentValue(entry)]];
        return [[key, diagnosticValueShape(entry)]];
      }));
  }
  return diagnosticValueShape(value);
}

function safeToolArgumentName(name: string): boolean {
  return safeToolArgumentNames.has(name) ||
    /(?:^|_)(?:id|revision|version)$/u.test(name) ||
    /(?:Id|Revision|Version)$/u.test(name);
}

function diagnosticValueShape(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return `array:${value.length}`;
  return typeof value;
}

export function createToolArgumentFingerprintKey(): Buffer {
  return randomBytes(32);
}

export function fingerprintToolArguments(key: Buffer, argumentsValue: unknown): string {
  const canonical = argumentsValue && typeof argumentsValue === "object"
    ? Object.fromEntries(Object.entries(argumentsValue)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([name, value]) => [
          name,
          safeToolArgumentName(name) ? safeToolArgumentValue(value) : diagnosticValueShape(value),
        ]))
    : { shape: diagnosticValueShape(argumentsValue) };
  return createHmac("sha256", key).update(canonicalDiagnosticJson(canonical)).digest("hex");
}

const allowedBrowserOriginOutcomes = new Set<string>([
  "approved", "denied", "previously-denied", "ui-unavailable", "request-ended", "owner-changed"
]);

function safeDiagnosticOrigin(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  try {
    const parsed = new URL(value);
    if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
        !parsed.hostname || parsed.username || parsed.password) {
      return undefined;
    }
    return parsed.origin;
  } catch {
    return undefined;
  }
}

export function browserOriginApprovalDiagnostic(
  origin: string,
  outcome: "approved" | BrowserOriginApprovalFailureReason,
) {
  const safeOrigin = safeDiagnosticOrigin(origin);
  return {
    timestamp: new Date().toISOString(),
    event: "browser-origin-approval" as const,
    outcome: allowedBrowserOriginOutcomes.has(outcome) ? outcome : "ui-unavailable",
    ...(safeOrigin ? { origin: safeOrigin } : {}),
  };
}

async function restrictWindowsAccess(target: string, directory: boolean): Promise<void> {
  const powershell = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32",
    "WindowsPowerShell", "v1.0", "powershell.exe");
  const script = [
    "$ErrorActionPreference='Stop'",
    "$sid=[System.Security.Principal.WindowsIdentity]::GetCurrent().User",
    "$security=if($env:DEMO_DIAGNOSTIC_DIRECTORY -eq '1') { New-Object System.Security.AccessControl.DirectorySecurity } else { New-Object System.Security.AccessControl.FileSecurity }",
    "$security.SetAccessRuleProtection($true,$false)",
    "$inheritance=if($env:DEMO_DIAGNOSTIC_DIRECTORY -eq '1') { [System.Security.AccessControl.InheritanceFlags]'ContainerInherit, ObjectInherit' } else { [System.Security.AccessControl.InheritanceFlags]::None }",
    "$rule=[System.Security.AccessControl.FileSystemAccessRule]::new($sid,[System.Security.AccessControl.FileSystemRights]::FullControl,$inheritance,[System.Security.AccessControl.PropagationFlags]::None,[System.Security.AccessControl.AccessControlType]::Allow)",
    "$security.AddAccessRule($rule)",
    "if($env:DEMO_DIAGNOSTIC_DIRECTORY -eq '1') { [System.IO.Directory]::SetAccessControl($env:DEMO_DIAGNOSTIC_PATH,$security) } else { [System.IO.File]::SetAccessControl($env:DEMO_DIAGNOSTIC_PATH,$security) }"
  ].join("; ");
  await execFileAsync(powershell, ["-NoProfile", "-NonInteractive", "-Command", script], {
    windowsHide: true,
    env: { ...process.env, DEMO_DIAGNOSTIC_PATH: target, DEMO_DIAGNOSTIC_DIRECTORY: directory ? "1" : "0" }
  });
}

export class CopilotDiagnostics {
  private readonly directory: string;
  private readonly file: string;
  private readonly platform: NodeJS.Platform;
  private readonly restrictAccess: typeof restrictWindowsAccess;
  private directoryAccessRestricted = false;
  private queue: Promise<void> = Promise.resolve();

  constructor(
    userDataDirectory: string,
    dependencies: {
      platform?: NodeJS.Platform;
      restrictWindowsAccess?: typeof restrictWindowsAccess;
    } = {},
  ) {
    this.directory = path.join(userDataDirectory, "diagnostics");
    this.file = path.join(this.directory, "copilot.jsonl");
    this.platform = dependencies.platform ?? process.platform;
    this.restrictAccess = dependencies.restrictWindowsAccess ?? restrictWindowsAccess;
  }

  record(
    error: unknown,
    requestId: string,
    operation: "create-session" | "send",
    metadata: { taskName?: string | undefined; modelId?: string | undefined } = {},
  ): Promise<void> {
    const line = `${JSON.stringify(copilotDiagnostic(error, requestId, operation, metadata))}\n`;
    const write = this.queue.then(() => this.write(line));
    this.queue = write.catch(() => {});
    return write;
  }

  recordToolCall(
    requestId: string,
    call: ToolCallDiagnostic,
    metadata: { taskName?: string | undefined; modelId?: string | undefined } = {},
  ): Promise<void> {
    const line = `${JSON.stringify(toolCallDiagnostic(requestId, call, metadata))}\n`;
    const write = this.queue.then(() => this.write(line));
    this.queue = write.catch(() => {});
    return write;
  }

  /** Records why a browser session or agent request ended, for support diagnosis. */
  recordLifecycle(event: string, details: Record<string, string | number | boolean | null>): Promise<void> {
    const line = `${JSON.stringify({ timestamp: new Date().toISOString(), event, ...details })}\n`;
    const write = this.queue.then(() => this.write(line));
    this.queue = write.catch(() => {});
    return write;
  }

  async flush(): Promise<void> {
    await this.queue;
  }

  recordBrowserOriginApproval(
    origin: string,
    outcome: "approved" | BrowserOriginApprovalFailureReason,
  ): Promise<void> {
    const line = `${JSON.stringify(browserOriginApprovalDiagnostic(origin, outcome))}\n`;
    const write = this.queue.then(() => this.write(line));
    this.queue = write.catch(() => {});
    return write;
  }

  private async write(line: string): Promise<void> {
    const createdDirectory = await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const directoryInfo = await lstat(this.directory);
    if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink()) throw new Error("Invalid diagnostics directory.");
    if (this.platform === "win32") {
      if (!this.directoryAccessRestricted || createdDirectory !== undefined) {
        await this.restrictAccess(this.directory, true);
        this.directoryAccessRestricted = true;
      }
    } else {
      await chmod(this.directory, 0o700);
    }

    let created = false;
    let handle;
    try {
      handle = await open(this.file,
        constants.O_CREAT | constants.O_EXCL | constants.O_RDWR | (constants.O_NOFOLLOW ?? 0), 0o600);
      created = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const existing = await lstat(this.file);
      if (!existing.isFile() || existing.isSymbolicLink() || existing.nlink !== 1) {
        throw new Error("Invalid diagnostics file.");
      }
      handle = await open(this.file, constants.O_RDWR | (constants.O_NOFOLLOW ?? 0), 0o600);
    }
    try {
      const info = await handle.stat();
      if (!info.isFile() || info.nlink !== 1) throw new Error("Invalid diagnostics file.");
      if (this.platform !== "win32") await handle.chmod(0o600);
      const bytes = Buffer.from(line);
      const position = info.size + bytes.length > maximumBytes ? 0 : info.size;
      const rotated = position === 0 && info.size > 0;
      if (rotated) await handle.truncate(0);
      if (this.platform === "win32" && (created || rotated)) {
        await this.restrictAccess(this.file, false);
      }
      let written = 0;
      while (written < bytes.length) {
        const result = await handle.write(bytes, written, bytes.length - written, position + written);
        if (result.bytesWritten === 0) throw new Error("Could not write diagnostics.");
        written += result.bytesWritten;
      }
      await handle.sync();
    } finally {
      await handle.close();
    }
  }
}
