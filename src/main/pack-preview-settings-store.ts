import {
  packPreviewSettingsStatusSchemaV1,
  type PackPreviewSettingsStatusV1,
} from "../shared/pack-preview-settings.js";
import { supportsMxcWindowsStdio } from "./mxc-pack-preview-isolation.js";

export class PackPreviewSettingsStore {
  private mode: PackPreviewSettingsStatusV1["mode"] = "isolated";
  private revision = 0;
  private tail: Promise<void> = Promise.resolve();
  private onChange: (() => Promise<void>) | undefined;
  private capability: PackPreviewSettingsStatusV1["capability"];
  private capabilityCheck: Promise<void> | undefined;
  constructor(
    private readonly platform: NodeJS.Platform = process.platform,
    private readonly nodeVersion: string = process.versions.node,
    private readonly checkCapability?: () => Promise<{
      state: "supported" | "unsupported" | "failed";
      reason: string;
    }>,
  ) {
    this.capability = platform !== "win32"
      ? { state: "unsupported", reason: "MXC processcontainer preview is supported only on Windows." }
      : !supportsMxcWindowsStdio(nodeVersion)
        ? { state: "unsupported", reason: "The app's embedded Node.js runtime does not meet the MXC Windows stdio requirement." }
        : { state: "checking", reason: "MXC runtime capability has not been checked by a native probe." };
  }

  setOnChange(callback: () => Promise<void>): void {
    this.onChange = callback;
  }

  async getStatus(): Promise<PackPreviewSettingsStatusV1> {
    await this.ensureCapability();
    return this.status();
  }

  isLeaseCurrent(mode: "sandboxed" | "non-sandboxed", revision: number): boolean {
    const status = this.status();
    return status.effectiveMode === mode && status.revision === revision;
  }

  async setEnabled(expectedRevision: number, enabled: boolean): Promise<PackPreviewSettingsStatusV1> {
    return this.exclusive(async () => {
      const current = this.status();
      if (current.revision !== expectedRevision) throw new Error("Pack preview settings changed. Refresh and try again.");
      const nextMode = enabled ? "isolated" : "non-isolated";
      if (this.mode === nextMode) return current;
      this.mode = nextMode;
      this.revision += 1;
      await this.ensureCapability();
      await this.onChange?.();
      return this.status();
    });
  }

  async withLaunchAdmission<T>(
    launch: (status: PackPreviewSettingsStatusV1) => Promise<T>,
  ): Promise<T> {
    return this.exclusive(async () => {
      await this.ensureCapability();
      return launch(this.status());
    });
  }

  private async ensureCapability(): Promise<void> {
    if (this.capability.state !== "checking" || !this.checkCapability) return;
    this.capabilityCheck ??= this.checkCapability().then((result) => {
      this.capability = result;
    }).catch(() => {
      this.capability = { state: "failed", reason: "The MXC capability check failed." };
    });
    await this.capabilityCheck;
  }

  private status(): PackPreviewSettingsStatusV1 {
    const effectiveMode = this.mode === "non-isolated"
      ? "non-sandboxed"
      : this.capability.state === "supported"
        ? "sandboxed"
        : null;
    return packPreviewSettingsStatusSchemaV1.parse({
      schemaVersion: 1,
      mode: this.mode,
      revision: this.revision,
      capability: this.capability,
      effectiveMode,
    });
  }

  private async exclusive<T>(operation: () => Promise<T>): Promise<T> {
    const previous = this.tail;
    let release!: () => void;
    this.tail = new Promise<void>((resolve) => { release = resolve; });
    await previous;
    try { return await operation(); } finally { release(); }
  }
}
