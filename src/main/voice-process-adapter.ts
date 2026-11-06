import path from "node:path";
import { finished } from "node:stream/promises";
import type { Readable, Writable } from "node:stream";
import { voiceLimits } from "../shared/voice.js";

export interface VerifiedVoiceRuntime {
  manifestVerified: true;
  productionEligible: true;
  modelBytes: number;
  executablePath: string;
  modelPath: string;
  workingDirectory: string;
  controlledEnvironment: Readonly<Record<string, string>>;
}

export interface VoiceProcessSpec {
  executablePath: string;
  args: readonly string[];
  cwd: string;
  env: Readonly<Record<string, string>>;
  shell: false;
  createSuspended: true;
  killOnJobClose: true;
  inferenceThreads: 2;
  committedMemoryBytes: number;
  deadlineMs: number;
}

export interface SupervisedVoiceProcess {
  stdin: Writable;
  stdout: Readable;
  stderr: Readable;
  processTreeExitCode: Promise<number | null>;
  resourceViolation: Promise<boolean>;
  terminate(): void;
  // Both methods must confirm process-tree exit, not only a kill request or root-process exit.
  waitForExit(timeoutMs: number): Promise<boolean>;
}

export interface VoiceProcessSupervisor {
  verified: true;
  launch(spec: VoiceProcessSpec, signal: AbortSignal): Promise<SupervisedVoiceProcess>;
}

export type VoiceProcessOutcome =
  | { kind: "transcript"; text: string; cleanupConfirmed: true }
  | { kind: "no-speech"; cleanupConfirmed: true }
  | { kind: "cancelled"; cleanupConfirmed: true }
  | {
      kind: "error";
      code: "not-ready" | "engine-failed" | "invalid-output" | "output-limit" | "resource-limit" | "cleanup-failed";
      cleanupConfirmed: boolean;
    };

export interface VoiceProcessExecution {
  result: Promise<VoiceProcessOutcome>;
  cancelAndWait(): Promise<boolean>;
}

class VoiceOutputError extends Error {
  constructor(readonly code: "invalid-output" | "output-limit") {
    super(code);
  }
}

function isAbsoluteWindowsPath(value: string): boolean {
  return path.win32.isAbsolute(value);
}

function isSafeEnvironment(environment: Readonly<Record<string, string>>): boolean {
  return Object.entries(environment).every(([key, value]) =>
    typeof value === "string" &&
    key.length > 0 &&
    !/^(?:path|ggml_backend_path)$/i.test(key) &&
    !/[=]/.test(key)
  );
}

export function buildWhisperArguments(modelPath: string): readonly string[] {
  if (!isAbsoluteWindowsPath(modelPath)) {
    throw new Error("The verified model path must be absolute.");
  }
  return [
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
}

export function buildVoiceProcessSpec(runtime: VerifiedVoiceRuntime): VoiceProcessSpec {
  if (
    runtime.manifestVerified !== true ||
    runtime.productionEligible !== true ||
    !Number.isSafeInteger(runtime.modelBytes) ||
    runtime.modelBytes <= 0 ||
    runtime.modelBytes > voiceLimits.maxModelBytes ||
    path.win32.basename(runtime.executablePath).toLowerCase() !== "whisper-cli.exe" ||
    !isAbsoluteWindowsPath(runtime.executablePath) ||
    !isAbsoluteWindowsPath(runtime.modelPath) ||
    !isAbsoluteWindowsPath(runtime.workingDirectory) ||
    !isSafeEnvironment(runtime.controlledEnvironment)
  ) {
    throw new Error("The verified local voice runtime is not ready.");
  }
  return {
    executablePath: runtime.executablePath,
    args: buildWhisperArguments(runtime.modelPath),
    cwd: runtime.workingDirectory,
    env: Object.freeze({ ...runtime.controlledEnvironment }),
    shell: false,
    createSuspended: true,
    killOnJobClose: true,
    inferenceThreads: voiceLimits.inferenceThreads,
    committedMemoryBytes: voiceLimits.committedMemoryBytes,
    deadlineMs: voiceLimits.processDeadlineMs
  };
}

export class WhisperProcessAdapter {
  private readonly spec: VoiceProcessSpec | null;

  constructor(
    runtime: VerifiedVoiceRuntime | null,
    private readonly supervisor: VoiceProcessSupervisor | null
  ) {
    this.spec = runtime && supervisor?.verified === true
      ? safeBuildSpec(runtime)
      : null;
  }

  get ready(): boolean {
    return this.spec !== null && this.supervisor?.verified === true;
  }

  run(wav: Uint8Array): VoiceProcessExecution {
    if (!this.ready || !this.spec || !this.supervisor) {
      return {
        result: Promise.resolve({ kind: "error", code: "not-ready", cleanupConfirmed: true }),
        cancelAndWait: async () => true
      };
    }

    const abortController = new AbortController();
    let child: SupervisedVoiceProcess | null = null;
    let launchSettled = false;
    const launchPromise = this.supervisor.launch(this.spec, abortController.signal).then((process) => {
      child = process;
      launchSettled = true;
      if (abortController.signal.aborted) process.terminate();
      return process;
    });
    const result = this.execute(wav, launchPromise, abortController.signal);

    return {
      result,
      cancelAndWait: async () => {
        abortController.abort();
        const deadline = Date.now() + voiceLimits.cleanupDeadlineMs;
        if (!launchSettled) {
          const process = await settleBefore(launchPromise, deadline);
          if (!process) return false;
          child = process;
        }
        if (!child) return false;
        child.terminate();
        const exited = await settleBefore(child.waitForExit(remaining(deadline)), deadline);
        if (exited !== true) return false;
        return (await settleBefore(result.then(() => true), deadline)) === true;
      }
    };
  }

  private async execute(
    wav: Uint8Array,
    launchPromise: Promise<SupervisedVoiceProcess>,
    signal: AbortSignal
  ): Promise<VoiceProcessOutcome> {
    let child: SupervisedVoiceProcess | null = null;
    try {
      child = await launchPromise;
      if (signal.aborted) {
        child.terminate();
        const exited = await child.waitForExit(voiceLimits.cleanupDeadlineMs);
        return exited
          ? { kind: "cancelled", cleanupConfirmed: true }
          : { kind: "error", code: "cleanup-failed", cleanupConfirmed: false };
      }

      const outputBudget = new OutputBudget();
      const stdinTask = writeWav(child.stdin, wav);
      const stdoutTask = collectStdout(child.stdout, outputBudget);
      const stderrTask = collectStderr(child.stderr, outputBudget);
      const exitTask = child.processTreeExitCode;
      const violationTask = child.resourceViolation;

      const watched = [
        stopOnFailure(stdinTask, child),
        stopOnFailure(stdoutTask, child),
        stopOnFailure(stderrTask, child),
        stopOnFailure(exitTask, child),
        stopOnFailure(violationTask, child)
      ] as const;
      const settled = await Promise.allSettled(watched);
      const failure = settled.find((entry) => entry.status === "rejected");
      if (failure?.status === "rejected") {
        const cleanupConfirmed = await terminateAndConfirm(child);
        const code = errorCode(failure.reason);
        return cleanupConfirmed
          ? { kind: "error", code, cleanupConfirmed: true }
          : { kind: "error", code: "cleanup-failed", cleanupConfirmed: false };
      }

      const [, stdoutResult, , exitResult, violationResult] = settled as [
        PromiseFulfilledResult<void>,
        PromiseFulfilledResult<string>,
        PromiseFulfilledResult<void>,
        PromiseFulfilledResult<number | null>,
        PromiseFulfilledResult<boolean>
      ];
      if (violationResult.value) {
        return { kind: "error", code: "resource-limit", cleanupConfirmed: true };
      }
      if (exitResult.value !== 0) {
        return { kind: "error", code: "engine-failed", cleanupConfirmed: true };
      }
      const text = stdoutResult.value;
      return text
        ? { kind: "transcript", text, cleanupConfirmed: true }
        : { kind: "no-speech", cleanupConfirmed: true };
    } catch (error) {
      if (!child) {
        return signal.aborted
          ? { kind: "error", code: "cleanup-failed", cleanupConfirmed: false }
          : { kind: "error", code: "engine-failed", cleanupConfirmed: true };
      }
      const cleanupConfirmed = await terminateAndConfirm(child);
      return cleanupConfirmed
        ? { kind: "error", code: errorCode(error), cleanupConfirmed: true }
        : { kind: "error", code: "cleanup-failed", cleanupConfirmed: false };
    }
  }
}

function safeBuildSpec(runtime: VerifiedVoiceRuntime): VoiceProcessSpec | null {
  try {
    return buildVoiceProcessSpec(runtime);
  } catch {
    return null;
  }
}

class OutputBudget {
  private bytes = 0;

  add(byteLength: number): void {
    this.bytes += byteLength;
    if (this.bytes > voiceLimits.maxCombinedOutputBytes) {
      throw new VoiceOutputError("output-limit");
    }
  }
}

async function collectStdout(stream: Readable, budget: OutputBudget): Promise<string> {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const parts: string[] = [];
  let codeUnits = 0;

  try {
    for await (const chunk of stream) {
      const bytes = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
      budget.add(bytes.byteLength);
      const text = decoder.decode(bytes, { stream: true });
      validateText(text);
      codeUnits += text.length;
      if (codeUnits > voiceLimits.maxTranscriptCodeUnits) {
        throw new VoiceOutputError("output-limit");
      }
      parts.push(text);
    }
    const tail = decoder.decode();
    validateText(tail);
    codeUnits += tail.length;
    if (codeUnits > voiceLimits.maxTranscriptCodeUnits) {
      throw new VoiceOutputError("output-limit");
    }
    parts.push(tail);
  } catch (error) {
    if (error instanceof VoiceOutputError) throw error;
    throw new VoiceOutputError("invalid-output");
  }

  return parts.join("").replace(/\r\n?/g, "\n").trim();
}

async function collectStderr(stream: Readable, budget: OutputBudget): Promise<void> {
  for await (const chunk of stream) {
    const bytes = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
    budget.add(bytes.byteLength);
  }
}

function validateText(text: string): void {
  for (const character of text) {
    const code = character.codePointAt(0)!;
    if ((code < 0x20 && character !== "\t" && character !== "\r" && character !== "\n") ||
        (code >= 0x7f && code <= 0x9f)) {
      throw new VoiceOutputError("invalid-output");
    }
  }
}

async function writeWav(stream: Writable, wav: Uint8Array): Promise<void> {
  if (stream.destroyed || stream.writableEnded) {
    throw new Error("The voice process input is closed.");
  }
  if (!stream.write(wav)) {
    await waitForDrain(stream);
  }
  const finishedWriting = finished(stream);
  stream.end();
  await finishedWriting;
}

function waitForDrain(stream: Writable): Promise<void> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      stream.removeListener("drain", onDrain);
      stream.removeListener("error", onError);
      stream.removeListener("close", onClose);
    };
    const onDrain = () => {
      cleanup();
      resolve();
    };
    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };
    const onClose = () => {
      cleanup();
      reject(new Error("The voice process input closed before draining."));
    };
    stream.once("drain", onDrain);
    stream.once("error", onError);
    stream.once("close", onClose);
  });
}

function stopOnFailure<T>(promise: Promise<T>, child: SupervisedVoiceProcess): Promise<T> {
  return promise.catch((error: unknown) => {
    child.terminate();
    throw error;
  });
}

async function terminateAndConfirm(child: SupervisedVoiceProcess): Promise<boolean> {
  child.terminate();
  try {
    return await child.waitForExit(voiceLimits.cleanupDeadlineMs);
  } catch {
    return false;
  }
}

function errorCode(error: unknown): "engine-failed" | "invalid-output" | "output-limit" {
  if (error instanceof VoiceOutputError) return error.code;
  return "engine-failed";
}

function remaining(deadline: number): number {
  return Math.max(0, deadline - Date.now());
}

async function settleBefore<T>(promise: Promise<T>, deadline: number): Promise<T | undefined> {
  const timeLeft = remaining(deadline);
  if (timeLeft <= 0) return undefined;
  return new Promise<T | undefined>((resolve) => {
    const timer = setTimeout(() => resolve(undefined), timeLeft);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(undefined);
      }
    );
  });
}
