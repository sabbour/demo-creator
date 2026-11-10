import { mkdtemp, rm } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { reportSandboxStatus } from "./sandbox-status.js";
import type { Readable, Writable } from "node:stream";
import type {
  ContainerRequest,
  MxcProcess,
  ProbeOutput,
  SpawnOptions,
  WaitResult
} from "@microsoft/mxc-sdk/v1";

type SdkNetworkPolicy = NonNullable<ContainerRequest["network"]>;
type SdkNetworkEgress = NonNullable<SdkNetworkPolicy["egress"]>;
type SdkNetworkIngress = NonNullable<SdkNetworkPolicy["ingress"]>;
type SdkUiPolicy = NonNullable<ContainerRequest["ui"]>;

const identitylessProxyProbeWarningPrefix = "failed to query identity-less loopback proxy support:";
const permissiveLearningModeWarningPrefix = "*** SECURITY WARNING *** permissiveLearningMode";

export interface MxcNetworkPolicyV1 extends Omit<SdkNetworkPolicy, "egress" | "ingress"> {
  egress: Omit<SdkNetworkEgress, "default"> & {
    default: NonNullable<SdkNetworkEgress["default"]>;
  };
  ingress: Omit<SdkNetworkIngress, "default" | "hostLoopback"> & {
    default: NonNullable<SdkNetworkIngress["default"]>;
    hostLoopback: NonNullable<SdkNetworkIngress["hostLoopback"]>;
  };
}

export interface MxcUiPolicyV1 extends Omit<SdkUiPolicy, "clipboard" | "allowInputInjection"> {
  disable: boolean;
  clipboard: NonNullable<SdkUiPolicy["clipboard"]>;
  allowInputInjection: boolean;
}

export interface MxcProcessPolicyV1 {
  network: MxcNetworkPolicyV1;
  ui: MxcUiPolicyV1;
  filesystem: {
    readonlyPaths: readonly string[];
    readwritePaths: readonly string[];
    deniedPaths: readonly string[];
  };
  environment: Readonly<Record<string, string>>;
  timeoutMs: number;
}

export interface MxcProcessRuntimePathsV1 {
  appRuntimePaths: readonly string[];
  executablePath: string;
  tempDirectory: string;
  systemRoot: string;
}

export interface MxcProcessPolicyContextV1 {
  runtimePaths: MxcProcessRuntimePathsV1;
  scratchDirectory: string;
}

export type MxcProcessPolicyFactoryV1 = (
  context: MxcProcessPolicyContextV1
) => MxcProcessPolicyV1;

export type MxcProcessFailureCodeV1 =
  | "unsupported-platform"
  | "unsupported-runtime"
  | "invalid-policy"
  | "probe-failed"
  | "unsupported-capability"
  | "sdk-unavailable"
  | "launch-failed"
  | "cleanup-unconfirmed"
  | "process-active"
  | "cancelled";

export class MxcProcessIsolationError extends Error {
  override name = "MxcProcessIsolationError";

  constructor(readonly code: MxcProcessFailureCodeV1, message: string) {
    super(message);
  }
}

export type MxcProcessHandleV1 = Pick<
  MxcProcess,
  "id" | "standardInput" | "standardOutput" | "standardError" | "warnings" | "kill" | "wait" | "dispose"
>;

export interface MxcSdkV1Port {
  getPlatformSupport(): { isSupported: boolean };
  probe(request: ContainerRequest): ProbeOutput;
  spawn(request: ContainerRequest, options: SpawnOptions): Promise<MxcProcessHandleV1>;
}

export interface MxcProcessLeaseV1 {
  readonly processId: number;
  readonly request: ContainerRequest;
  readonly probe: ProbeOutput;
  readonly standardInput: Writable | null;
  readonly standardOutput: Readable | null;
  readonly standardError: Readable | null;
  wait(): Promise<WaitResult>;
  terminateAndWait(): Promise<boolean>;
}

interface MxcProcessRecordV1 {
  readonly process: MxcProcessHandleV1;
  readonly scratchDirectory: string;
  terminated: boolean;
}

export interface MxcProcessIsolationOptionsV1 {
  getRuntimePaths(): MxcProcessRuntimePathsV1;
  createPolicy: MxcProcessPolicyFactoryV1;
  platform?: NodeJS.Platform;
  nodeVersion?: string;
  loadSdk?: () => Promise<MxcSdkV1Port>;
  makeScratchDirectory?: (parent: string) => Promise<string>;
  removeScratchDirectory?: (path: string) => Promise<void>;
}

export function createMxcProcessRequestV1(
  command: string,
  paths: MxcProcessRuntimePathsV1,
  scratchDirectory: string,
  policy: MxcProcessPolicyV1
): ContainerRequest {
  if (!command.trim()) invalidPolicy("The MXC command is empty.");
  if (!paths.appRuntimePaths.length ||
      paths.appRuntimePaths.some((path) => !path.trim()) ||
      !paths.executablePath.trim() ||
      !paths.tempDirectory.trim() ||
      !paths.systemRoot.trim()) {
    invalidPolicy("The MXC runtime paths are incomplete.");
  }
  if ([...paths.appRuntimePaths, paths.executablePath, paths.tempDirectory, paths.systemRoot, scratchDirectory]
    .some((path) => !isAbsolute(path))) {
    invalidPolicy("The MXC runtime and scratch paths must be absolute.");
  }

  const runtimePaths = paths.appRuntimePaths.map((path) => resolve(path));
  const executablePath = resolve(paths.executablePath);
  const tempDirectory = resolve(paths.tempDirectory);
  const scratchPath = resolve(scratchDirectory);
  if (dirname(scratchPath) !== tempDirectory ||
      [...runtimePaths, executablePath].some((path) => samePath(path, scratchPath))) {
    invalidPolicy("The MXC scratch directory must be a separate child of its configured temporary directory.");
  }

  if (!isNetworkAction(policy.network?.egress?.default) ||
      !isNetworkAction(policy.network.ingress?.default) ||
      !isNetworkAction(policy.network.ingress.hostLoopback)) {
    invalidPolicy("The MXC policy must set network egress, ingress, and host-loopback actions.");
  }
  if (!policy.ui || typeof policy.ui.disable !== "boolean" ||
      !["none", "read", "write", "all"].includes(policy.ui.clipboard) ||
      typeof policy.ui.allowInputInjection !== "boolean") {
    invalidPolicy("The MXC policy must set UI, clipboard, and input-injection permissions.");
  }
  if (!Number.isSafeInteger(policy.timeoutMs) || policy.timeoutMs <= 0) {
    invalidPolicy("The MXC timeout must be a positive safe integer.");
  }

  const fileSystem = policy.filesystem;
  if (!fileSystem ||
      !isPathList(fileSystem.readonlyPaths) ||
      !isPathList(fileSystem.readwritePaths) ||
      !isPathList(fileSystem.deniedPaths)) {
    invalidPolicy("The MXC policy must set explicit filesystem path lists.");
  }
  if ([...fileSystem.readonlyPaths, ...fileSystem.readwritePaths, ...fileSystem.deniedPaths]
    .some((path) => !isAbsolute(path))) {
    invalidPolicy("The MXC policy filesystem paths must be absolute.");
  }
  const readonlyPaths = uniquePaths([
    ...runtimePaths,
    executablePath,
    ...fileSystem.readonlyPaths
  ]);
  const readwritePaths = uniquePaths([
    scratchPath,
    ...fileSystem.readwritePaths
  ]);
  if (readonlyPaths.some((path) => readwritePaths.some((writePath) => pathsOverlap(path, writePath))) ||
      fileSystem.readwritePaths.some((path) => pathsOverlap(path, tempDirectory))) {
    invalidPolicy("The MXC policy cannot overlap read-only and writable paths or grant writes above its scratch directory.");
  }

  const environment = policy.environment;
  if (!environment || typeof environment !== "object" ||
      Object.entries(environment).some(([key, value]) => !key.trim() || typeof value !== "string")) {
    invalidPolicy("The MXC policy must provide an explicit child environment.");
  }
  const systemRoot = Object.entries(environment).find(([key]) => key.toLowerCase() === "systemroot")?.[1];
  if (!systemRoot || !samePath(systemRoot, paths.systemRoot)) {
    invalidPolicy("The MXC child environment must use the configured Windows system root.");
  }

  return {
    command,
    containment: {
      type: "processcontainer",
      config: { learningMode: false, capabilities: [] }
    },
    filesystem: {
      readonlyPaths,
      readwritePaths,
      deniedPaths: uniquePaths(fileSystem.deniedPaths),
      clearPolicyOnExit: true
    },
    network: structuredClone(policy.network),
    ui: { ...policy.ui },
    timeoutMs: policy.timeoutMs,
    workingDirectory: scratchPath,
    environment: { ...environment },
    inheritDefaultEnvironment: false
  };
}

export function supportsMxcWindowsStdio(version: string): boolean {
  const [major, minor] = version.replace(/^v/, "").split(".").map(Number);
  return minor !== undefined && ((major === 24 && minor >= 21) || (major === 26 && minor >= 8));
}

export function quoteWindowsArgument(value: string): string {
  let quoted = '"';
  let backslashes = 0;
  for (const character of value) {
    if (character === "\\") {
      backslashes += 1;
    } else if (character === '"') {
      quoted += "\\".repeat(backslashes * 2 + 1) + '"';
      backslashes = 0;
    } else {
      quoted += "\\".repeat(backslashes) + character;
      backslashes = 0;
    }
  }
  return quoted + "\\".repeat(backslashes * 2) + '"';
}

export class MxcProcessIsolation implements MxcProcessIsolationPortV1 {
  private active: MxcProcessRecordV1 | undefined;
  private orphan: MxcProcessRecordV1 | undefined;
  private orphanScratch: string | undefined;
  private launching = false;
  private readonly platform: NodeJS.Platform;
  private readonly nodeVersion: string;
  private readonly loadSdk: () => Promise<MxcSdkV1Port>;
  private readonly makeScratchDirectory: (parent: string) => Promise<string>;
  private readonly removeScratchDirectory: (path: string) => Promise<void>;

  constructor(private readonly options: MxcProcessIsolationOptionsV1) {
    this.platform = options.platform ?? process.platform;
    this.nodeVersion = options.nodeVersion ?? process.versions.node;
    this.loadSdk = options.loadSdk ?? (async () => import("@microsoft/mxc-sdk/v1"));
    this.makeScratchDirectory = options.makeScratchDirectory ??
      ((parent) => mkdtemp(join(parent, "mxc-process-")));
    this.removeScratchDirectory = options.removeScratchDirectory ??
      ((path) => rm(path, { recursive: true, force: true }));
  }

  async launch(command: string, signal: AbortSignal): Promise<MxcProcessLeaseV1> {
    if (this.platform !== "win32") {
      throw new MxcProcessIsolationError("unsupported-platform", "MXC processcontainer launch requires Windows.");
    }
    if (!supportsMxcWindowsStdio(this.nodeVersion)) {
      throw new MxcProcessIsolationError(
        "unsupported-runtime",
        "MXC requires Node.js 24.21 or later in the 24.x line, or 26.8 or later in the 26.x line for Windows stdio."
      );
    }
    if (signal.aborted) {
      throw new MxcProcessIsolationError("cancelled", "The MXC process launch was cancelled.");
    }
    if (this.launching || this.active) {
      throw new MxcProcessIsolationError("process-active", "This MXC runner already owns a process.");
    }

    this.launching = true;
    reportSandboxStatus(this, "launching");
    let scratchDirectory: string | undefined;
    let record: MxcProcessRecordV1 | undefined;
    try {
      if (this.orphan && !await this.terminateRecord(this.orphan)) {
        throw new MxcProcessIsolationError(
          "cleanup-unconfirmed",
          "A previous MXC process or scratch directory has not confirmed cleanup."
        );
      }
      if (this.orphanScratch) {
        try {
          await this.removeScratchDirectory(this.orphanScratch);
          this.orphanScratch = undefined;
        } catch {
          throw new MxcProcessIsolationError(
            "cleanup-unconfirmed",
            "A previous MXC scratch directory could not be removed."
          );
        }
      }
      const paths = this.options.getRuntimePaths();
      const tempDirectory = resolve(paths.tempDirectory);
      const createdScratch = await this.makeScratchDirectory(tempDirectory);
      if (dirname(resolve(createdScratch)) !== tempDirectory) {
        throw new MxcProcessIsolationError(
          "invalid-policy",
          "MXC created scratch space outside its configured temporary directory."
        );
      }
      scratchDirectory = createdScratch;
      const policy = this.options.createPolicy({ runtimePaths: paths, scratchDirectory });
      const request = createMxcProcessRequestV1(command, paths, scratchDirectory, policy);
      const sdk = await this.loadSdk();
      if (signal.aborted) throw new MxcProcessIsolationError("cancelled", "The MXC process launch was cancelled.");
      if (!sdk.getPlatformSupport().isSupported) {
        throw new MxcProcessIsolationError("unsupported-platform", "The MXC SDK does not support this host.");
      }
      const probe = sdk.probe(request);
      this.requireProbe(probe, request);
      if (signal.aborted) throw new MxcProcessIsolationError("cancelled", "The MXC process launch was cancelled.");
      const process = await sdk.spawn(request, { telemetry: { enabled: false } });
      record = { process, scratchDirectory, terminated: false };
      this.active = record;
      if (process.warnings.some((warning) => warning.startsWith(permissiveLearningModeWarningPrefix))) {
        if (!await this.terminateRecord(record)) {
          throw new MxcProcessIsolationError(
            "cleanup-unconfirmed",
            "The MXC process with weakened containment did not confirm termination."
          );
        }
        throw new MxcProcessIsolationError(
          "unsupported-capability",
          "The MXC process reported that deny-by-default is not enforced."
        );
      }
      if (!Number.isSafeInteger(process.id) || process.id < 1) {
        if (!await this.terminateRecord(record)) {
          throw new MxcProcessIsolationError(
            "cleanup-unconfirmed",
            "The MXC process with an invalid identity did not confirm termination."
          );
        }
        throw new MxcProcessIsolationError("launch-failed", "The MXC process did not provide a valid process ID.");
      }
      if (signal.aborted) {
        if (!await this.terminateRecord(record)) {
          throw new MxcProcessIsolationError(
            "cleanup-unconfirmed",
            "The cancelled MXC process did not confirm termination."
          );
        }
        throw new MxcProcessIsolationError("cancelled", "The MXC process launch was cancelled.");
      }

      const lease = this.createLease(record, request, probe, signal);
      if (signal.aborted) {
        if (!await lease.terminateAndWait()) {
          throw new MxcProcessIsolationError(
            "cleanup-unconfirmed",
            "The cancelled MXC process did not confirm termination."
          );
        }
        throw new MxcProcessIsolationError("cancelled", "The MXC process launch was cancelled.");
      }
      reportSandboxStatus(this, "active");
      return lease;
    } catch (error) {
      if (record && !record.terminated && !await this.terminateRecord(record)) {
        this.orphan = record;
        throw new MxcProcessIsolationError(
          "cleanup-unconfirmed",
          "The rejected MXC process did not confirm termination."
        );
      }
      if (!record && scratchDirectory) {
        try {
          await this.removeScratchDirectory(scratchDirectory);
        } catch {
          this.orphanScratch = scratchDirectory;
          throw new MxcProcessIsolationError(
            "cleanup-unconfirmed",
            "The unused MXC scratch directory could not be removed."
          );
        }
      }
      if (error instanceof MxcProcessIsolationError) throw error;
      throw new MxcProcessIsolationError("sdk-unavailable", "The MXC SDK could not prepare the process.");
    } finally {
      this.launching = false;
      if (this.orphan || this.orphanScratch) reportSandboxStatus(this, "cleanup-unconfirmed");
      else if (!this.active) reportSandboxStatus(this, "idle");
    }
  }

  private createLease(
    record: MxcProcessRecordV1,
    request: ContainerRequest,
    probe: ProbeOutput,
    signal: AbortSignal
  ): MxcProcessLeaseV1 {
    let waiting: Promise<WaitResult> | undefined;
    let abortListener: (() => void) | undefined;
    const wait = (): Promise<WaitResult> => {
      if (!waiting) {
        waiting = (async () => {
          try {
            const result = await record.process.wait();
            reportSandboxStatus(this, "cleaning");
            record.process.dispose();
            record.terminated = true;
            await this.removeScratchDirectory(record.scratchDirectory);
            this.release(record);
            return result;
          } catch {
            this.orphan = record;
            if (this.active === record) this.active = undefined;
            reportSandboxStatus(this, "cleanup-unconfirmed");
            throw new MxcProcessIsolationError(
              "cleanup-unconfirmed",
              "The MXC process or its scratch directory did not confirm cleanup."
            );
          } finally {
            if (abortListener) signal.removeEventListener("abort", abortListener);
          }
        })();
      }
      return waiting;
    };
    const terminateAndWait = async (): Promise<boolean> => {
      if (record.terminated && this.active !== record && this.orphan !== record) return true;
      reportSandboxStatus(this, "cleaning");
      if (!record.terminated) {
        try { record.process.kill(); } catch { /* Wait below to confirm process-tree termination. */ }
      }
      try {
        await wait();
        return record.terminated && this.orphan !== record;
      } catch {
        reportSandboxStatus(this, "cleanup-unconfirmed");
        return false;
      }
    };
    abortListener = () => { void terminateAndWait(); };
    signal.addEventListener("abort", abortListener, { once: true });

    return Object.freeze({
      processId: record.process.id,
      request,
      probe,
      get standardInput() { return record.process.standardInput; },
      get standardOutput() { return record.process.standardOutput; },
      get standardError() { return record.process.standardError; },
      wait,
      terminateAndWait
    });
  }

  private requireProbe(probe: ProbeOutput, request: ContainerRequest): void {
    if (probe.error || !probe.tier) {
      throw new MxcProcessIsolationError("probe-failed", "The MXC policy probe failed.");
    }
    if (probe.tier === "appcontainer-dacl" || probe.needsDaclAugmentation) {
      throw new MxcProcessIsolationError(
        "unsupported-capability",
        "The MXC request requires DACL augmentation instead of a supported processcontainer tier."
      );
    }
    if (requiresIdentitylessLoopbackProxy(request) &&
        (!probe.probes.baseContainerSupportsIdentitylessLoopbackProxy ||
         probe.warnings.some((warning) => warning.startsWith(identitylessProxyProbeWarningPrefix)))) {
      throw new MxcProcessIsolationError(
        "unsupported-capability",
        "The MXC request requires identity-less loopback proxy support, which the probe did not establish."
      );
    }
  }

  private async terminateRecord(record: MxcProcessRecordV1): Promise<boolean> {
    reportSandboxStatus(this, "cleaning");
    if (!record.terminated) {
      try { record.process.kill(); } catch { /* Check the exact process below. */ }
      try {
        await record.process.wait();
        record.terminated = true;
        record.process.dispose();
      } catch {
        this.orphan = record;
        if (this.active === record) this.active = undefined;
        reportSandboxStatus(this, "cleanup-unconfirmed");
        return false;
      }
    }
    try {
      await this.removeScratchDirectory(record.scratchDirectory);
      this.release(record);
      return true;
    } catch {
      this.orphan = record;
      if (this.active === record) this.active = undefined;
      reportSandboxStatus(this, "cleanup-unconfirmed");
      return false;
    }
  }

  private release(record: MxcProcessRecordV1): void {
    if (this.active === record) this.active = undefined;
    if (this.orphan === record) this.orphan = undefined;
    reportSandboxStatus(this, this.launching ? "launching" : "idle");
  }
}

export interface MxcProcessIsolationPortV1 {
  launch(command: string, signal: AbortSignal): Promise<MxcProcessLeaseV1>;
}

function requiresIdentitylessLoopbackProxy(request: ContainerRequest): boolean {
  const network = request.network;
  const processContainer = request.containment?.type === "processcontainer"
    ? request.containment.config
    : undefined;
  return network?.egress?.default === "deny" &&
    network.ingress?.default === "allow" &&
    network.ingress.hostLoopback === "allow" &&
    network.runtimeConfig?.networkProxy !== undefined &&
    processContainer?.network?.allowedProxyPeer === undefined;
}

function invalidPolicy(message: string): never {
  throw new MxcProcessIsolationError("invalid-policy", message);
}

function isPathList(value: readonly string[]): boolean {
  return Array.isArray(value) && value.every((path) => typeof path === "string" && path.trim().length > 0);
}

function uniquePaths(paths: readonly string[]): string[] {
  const values = new Map<string, string>();
  for (const path of paths) {
    const resolved = resolve(path);
    values.set(resolved.toLowerCase(), resolved);
  }
  return [...values.values()];
}

function samePath(left: string, right: string): boolean {
  return resolve(left).toLowerCase() === resolve(right).toLowerCase();
}

function pathsOverlap(left: string, right: string): boolean {
  return containsPath(left, right) || containsPath(right, left);
}

function containsPath(parent: string, candidate: string): boolean {
  const relativePath = relative(resolve(parent).toLowerCase(), resolve(candidate).toLowerCase());
  return relativePath === "" ||
    (!isAbsolute(relativePath) && relativePath !== ".." && !relativePath.startsWith(`..${sep}`));
}

function isNetworkAction(value: unknown): value is "allow" | "deny" {
  return value === "allow" || value === "deny";
}
