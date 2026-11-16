import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import path from "node:path";
import { voiceLimits } from "../shared/voice.js";
import {
  VoiceProcessCleanupError,
  type SupervisedVoiceProcess,
  type VoiceProcessSpec,
  type VoiceProcessSupervisor
} from "./voice-process-adapter.js";

const resourceLimitExitCode = 0xe001;
const cleanupUnconfirmedExitCode = 0xe002;

export interface VoiceSupervisorAppPaths {
  appPath: string;
  resourcesPath: string;
  isPackaged: boolean;
}

export interface FoundryVoiceProcessPaths {
  executablePath: string;
  workerPath: string;
  dataDirectory: string;
  modelCacheDirectory: string;
}

export const foundryVoiceMemoryBytes = 4 * 1024 * 1024 * 1024;

export function getFoundryVoiceWorkerPath(paths: VoiceSupervisorAppPaths): string {
  return paths.isPackaged
    ? path.join(paths.resourcesPath, "app.asar.unpacked", "dist", "main", "voice-foundry-worker.mjs")
    : path.join(paths.appPath, "dist", "main", "voice-foundry-worker.mjs");
}

export function getVoiceSupervisorPath(paths: VoiceSupervisorAppPaths): string {
  return paths.isPackaged
    ? path.join(paths.resourcesPath, "app.asar.unpacked", "dist", "native", "voice-process-supervisor.exe")
    : path.join(paths.appPath, "dist", "native", "voice-process-supervisor.exe");
}

export function getVoiceSupervisorManifestPath(paths: VoiceSupervisorAppPaths): string {
  return path.join(paths.appPath, "dist", "native", "voice-process-supervisor.manifest.json");
}

export interface VoiceSupervisorManifest {
  schemaVersion: 1;
  fileName: "voice-process-supervisor.exe";
  byteLength: number;
  sha256: string;
}

export function voiceSupervisorManifestMatchesBytes(bytes: Uint8Array, value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const manifest = value as Partial<VoiceSupervisorManifest>;
  if (
    manifest.schemaVersion !== 1 ||
    manifest.fileName !== "voice-process-supervisor.exe" ||
    !Number.isSafeInteger(manifest.byteLength) ||
    manifest.byteLength !== bytes.byteLength ||
    typeof manifest.sha256 !== "string" ||
    !/^[a-f0-9]{64}$/.test(manifest.sha256)
  ) {
    return false;
  }
  const allowedKeys = ["byteLength", "fileName", "schemaVersion", "sha256"];
  return Object.keys(value).every((key) => allowedKeys.includes(key)) &&
    allowedKeys.every((key) => Object.hasOwn(value, key)) &&
    createHash("sha256").update(bytes).digest("hex") === manifest.sha256;
}

export function verifyVoiceSupervisorFiles(helperPath: string, manifestPath: string): boolean {
  try {
    const helperInfo = lstatSync(helperPath);
    if (!helperInfo.isFile() || helperInfo.isSymbolicLink() || helperInfo.size > 16 * 1024 * 1024) return false;
    const manifestInfo = lstatSync(manifestPath);
    if (!manifestInfo.isFile() || manifestInfo.isSymbolicLink() || manifestInfo.size > 4096) return false;
    const bytes = readFileSync(helperPath);
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as unknown;
    return voiceSupervisorManifestMatchesBytes(bytes, manifest);
  } catch {
    return false;
  }
}

export function isVoiceProcessSpecEligible(spec: VoiceProcessSpec, foundry?: FoundryVoiceProcessPaths): boolean {
  if (foundry && spec.args.length === 3) {
    const samePath = (a: string, b: string) =>
      path.win32.normalize(a).toLowerCase() === path.win32.normalize(b).toLowerCase();
    return spec.shell === false &&
      spec.createSuspended === true &&
      spec.killOnJobClose === true &&
      spec.committedMemoryBytes === foundryVoiceMemoryBytes &&
      path.win32.isAbsolute(spec.executablePath) &&
      path.win32.isAbsolute(foundry.workerPath) &&
      path.win32.isAbsolute(foundry.dataDirectory) &&
      path.win32.isAbsolute(foundry.modelCacheDirectory) &&
      samePath(spec.executablePath, foundry.executablePath) &&
      samePath(spec.args[0]!, foundry.workerPath) &&
      samePath(spec.args[1]!, foundry.dataDirectory) &&
      samePath(spec.args[2]!, foundry.modelCacheDirectory) &&
      samePath(spec.cwd, path.win32.dirname(foundry.workerPath)) &&
      path.win32.basename(foundry.workerPath).toLowerCase() === "voice-foundry-worker.mjs" &&
      spec.env.ELECTRON_RUN_AS_NODE === "1" &&
      isControlledEnvironment(spec.env);
  }
  const modelPath = spec.args[1];
  if (
    spec.shell !== false ||
    spec.createSuspended !== true ||
    spec.killOnJobClose !== true ||
    spec.inferenceThreads !== voiceLimits.inferenceThreads ||
    spec.committedMemoryBytes !== voiceLimits.committedMemoryBytes ||
    path.win32.basename(spec.executablePath).toLowerCase() !== "whisper-cli.exe" ||
    !path.win32.isAbsolute(spec.executablePath) ||
    !path.win32.isAbsolute(spec.cwd) ||
    !modelPath ||
    !path.win32.isAbsolute(modelPath) ||
    path.win32.basename(modelPath).toLowerCase() !== "ggml-base.bin" ||
    path.win32.dirname(spec.executablePath).toLowerCase() !== spec.cwd.toLowerCase() ||
    !isControlledEnvironment(spec.env)
  ) {
    return false;
  }
  const expected = [
    "--model", modelPath,
    "--file", "-",
    "--threads", String(voiceLimits.inferenceThreads),
    "--processors", "1",
    "--no-gpu",
    "--language", "auto",
    "--duration", "120000",
    "--no-timestamps",
    "--no-prints"
  ];
  return spec.args.length === expected.length &&
    spec.args.every((argument, index) => argument === expected[index]);
}

function isControlledEnvironment(environment: Readonly<Record<string, string>>): boolean {
  return Object.entries(environment).every(([key, value]) =>
    typeof value === "string" &&
    key.length > 0 &&
    !/^(?:path|ggml_backend_path)$/i.test(key) &&
    !key.includes("=")
  );
}

export class WindowsVoiceProcessSupervisor implements VoiceProcessSupervisor {
  readonly verified: boolean;

  constructor(
    private readonly helperPath: string,
    private readonly manifestPath: string,
    private readonly foundryPaths?: FoundryVoiceProcessPaths
  ) {
    this.verified = process.platform === "win32" &&
      process.arch === "x64" &&
      path.win32.isAbsolute(helperPath) &&
      path.win32.basename(helperPath).toLowerCase() === "voice-process-supervisor.exe" &&
      path.win32.isAbsolute(manifestPath) &&
      verifyVoiceSupervisorFiles(helperPath, manifestPath);
  }

  async launch(spec: VoiceProcessSpec, signal: AbortSignal): Promise<SupervisedVoiceProcess> {
    if (
      !this.verified ||
      !verifyVoiceSupervisorFiles(this.helperPath, this.manifestPath) ||
      !isVoiceProcessSpecEligible(spec, this.foundryPaths) ||
      signal.aborted
    ) {
      throw new Error("The Windows voice process supervisor is not ready.");
    }

    let controlServer: Server | undefined;
    let controlSocket: Socket | undefined;
    let resolveControl!: (socket: Socket) => void;
    let rejectControl!: (error: Error) => void;
    const controlConnected = new Promise<Socket>((resolve, reject) => {
      resolveControl = resolve;
      rejectControl = reject;
    });
    const controlPipePath = `\\\\.\\pipe\\demo-creator-voice-${randomUUID()}`;
    controlServer = createServer((socket) => {
      if (controlSocket) {
        socket.destroy();
        return;
      }
      controlSocket = socket;
      socket.on("error", ignorePipeError);
      resolveControl(socket);
    });
    await new Promise<void>((resolve, reject) => {
      controlServer!.once("error", reject);
      controlServer!.listen(controlPipePath, resolve);
    });

    const args = [spec.executablePath, ...spec.args, controlPipePath];
    const child = spawn(this.helperPath, args, {
      cwd: spec.cwd,
      env: { ...spec.env },
      shell: false,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"]
    });
    // A pipe error after the helper exits must not become an uncaught exception.
    child.on("error", ignorePipeError);
    child.stdin.on("error", ignorePipeError);
    child.stdout.on("error", ignorePipeError);
    child.stderr.on("error", ignorePipeError);
    const closed = new Promise<{ code: number | null }>((resolve) => {
      child.once("close", (code) => resolve({ code }));
    });
    const started = new Promise<void>((resolve, reject) => {
      child.once("spawn", resolve);
      child.once("error", reject);
    });
    let terminationRequested = false;
    const terminate = () => {
      if (terminationRequested || child.exitCode !== null || child.signalCode !== null) return;
      terminationRequested = true;
      if (controlSocket && controlSocket.writable) {
        controlSocket.end("T");
      } else {
        child.kill();
      }
    };
    const onAbort = () => terminate();
    signal.addEventListener("abort", onAbort, { once: true });

    try {
      await started;
      const timer = setTimeout(() => rejectControl(new Error("The voice supervisor control channel did not open.")), 5_000);
      try {
        await Promise.race([
          controlConnected,
          closed.then(() => { throw new Error("The voice supervisor exited before opening its control channel."); })
        ]);
      } finally {
        clearTimeout(timer);
      }
      if (signal.aborted) terminate();
    } catch (error) {
      signal.removeEventListener("abort", onAbort);
      try {
        await terminateAndWaitForLaunchFailure(terminate, closed);
      } finally {
        controlSocket?.destroy();
        controlServer?.close();
      }
      throw error;
    }
    void closed.then(() => {
      signal.removeEventListener("abort", onAbort);
      controlSocket?.destroy();
      controlServer?.close();
    });

    return {
      stdin: child.stdin,
      stdout: child.stdout,
      stderr: child.stderr,
      processTreeExitCode: closed.then(({ code }) =>
        code === resourceLimitExitCode ? 1 : code),
      resourceViolation: closed.then(({ code }) => code === resourceLimitExitCode),
      terminate,
      waitForExit: (timeoutMs) => waitForChild(closed, timeoutMs)
    };
  }
}

function ignorePipeError(): void {}

function waitForChild(
  closed: Promise<{ code: number | null }>,
  timeoutMs: number
): Promise<boolean> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return Promise.resolve(false);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), timeoutMs);
    void closed.then(({ code }) => {
      clearTimeout(timer);
      resolve(code !== null && code !== cleanupUnconfirmedExitCode);
    });
  });
}

export function terminateAndWaitForLaunchFailure(
  terminate: () => void,
  closed: Promise<{ code: number | null }>
): Promise<void> {
  terminate();
  return waitForChild(closed, voiceLimits.cleanupDeadlineMs).then((confirmed) => {
    if (!confirmed) throw new VoiceProcessCleanupError();
  });
}

export function voiceResourceLimitExitCode(): number {
  return resourceLimitExitCode;
}
