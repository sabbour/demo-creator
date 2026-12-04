import { randomUUID } from "node:crypto";
import type { BrowserWindow } from "electron";
import {
  packExchangeGitHubImportExecuteRequestSchema,
  packExchangeGitHubImportPrepareRequestSchema,
  packExchangeGitHubPublishExecuteRequestSchema,
  packExchangeGitHubPublishPrepareRequestSchema,
  packExchangeProgressEventSchema,
  packExchangeZipExportRequestSchema,
  packExchangeZipImportRequestSchema,
  type PackExchangeAccountsResult,
  type PackExchangeGitHubImportPrepareResult,
  type PackExchangeGitHubPublishExecuteResult,
  type PackExchangeGitHubPublishPrepareResult,
  type PackExchangeProgressEvent,
  type PackExchangeZipExportResult,
} from "../shared/pack-exchange.js";
import type { PackImportResult } from "../shared/pack-workspace-ipc.js";
import { inspectPackImportZip } from "./pack-import.js";
import { exportPackToZip } from "./pack-exchange-zip.js";
import { PackExchangeGitHubService } from "./pack-exchange-github.js";
import type { PackLibraryStore } from "./pack-library-store.js";

export interface PackExchangeServiceOptions {
  library: Pick<PackLibraryStore, "loadForExchange" | "importPortable">;
  github: PackExchangeGitHubService;
  pickPackImport?: (window: BrowserWindow) => Promise<string | null>;
  pickPackExport?: (window: BrowserWindow, defaultFileName: string) => Promise<string | null>;
  onProgress?: (event: PackExchangeProgressEvent) => void;
  onImported?: () => void;
}

export function classifyPackImportError(error: unknown, signal?: AbortSignal): PackImportResult {
  if (signal?.aborted) {
    return { kind: "cancelled" };
  }
  const reason = error instanceof Error ? error.message : "The Pack could not be imported.";
  if (/cancelled/iu.test(reason)) {
    return { kind: "cancelled" };
  }
  if (/different Pack version/iu.test(reason)) {
    return { kind: "conflict", reason };
  }
  if (/dependency|expected hash|icon Pack.*missing|not.*installed/iu.test(reason)) {
    return { kind: "dependency", reason };
  }
  if (/zip|archive|path|file|record|manifest|hash|changed|validation|inventory|schema|unsupported|limit|executable|symlink|reparse/iu.test(reason)) {
    return { kind: "invalid", reason };
  }
  return { kind: "retryable", reason };
}

export class PackExchangeService {
  private readonly activeOperations = new Map<string, AbortController>();

  constructor(private readonly options: PackExchangeServiceOptions) {}

  async exportZip(
    window: BrowserWindow,
    rawRequest: unknown,
  ): Promise<PackExchangeZipExportResult> {
    const request = packExchangeZipExportRequestSchema.parse(rawRequest);
    if (!this.options.pickPackExport) {
      throw new Error("Pack ZIP export is unavailable.");
    }
    const defaultFileName = `${request.packId}-${request.version}.zip`;
    const selected = await this.options.pickPackExport(window, defaultFileName);
    if (!selected) return { kind: "cancelled" };

    const operationId = request.operationId ?? randomUUID();
    const controller = this.trackOperation(operationId);
    try {
      const result = await exportPackToZip({
        library: this.options.library,
        packId: request.packId,
        version: request.version,
        outputPath: selected,
        signal: controller.signal,
        onProgress: (progress) => this.emitProgress({
          operationId,
          kind: "export-zip",
          packId: request.packId,
          version: request.version,
          ...progress,
        }),
      });
      return { kind: "exported", ...result };
    } catch (error) {
      if (controller.signal.aborted) {
        return { kind: "cancelled" };
      }
      return {
        kind: "failed",
        reason: error instanceof Error ? error.message : "The Pack ZIP could not be exported.",
      };
    } finally {
      this.activeOperations.delete(operationId);
    }
  }

  async importZip(
    window: BrowserWindow,
    rawRequest: unknown = {},
  ): Promise<PackImportResult> {
    const request = packExchangeZipImportRequestSchema.parse(rawRequest ?? {});
    if (!this.options.pickPackImport) {
      throw new Error("Pack import is unavailable.");
    }
    const selected = await this.options.pickPackImport(window);
    if (!selected) return { kind: "cancelled" };
    return this.importZipFromPath(selected, request.operationId);
  }

  async importZipFromPath(
    filePath: string,
    requestedOperationId?: string,
  ): Promise<PackImportResult> {
    const operationId = requestedOperationId ?? randomUUID();
    const controller = this.trackOperation(operationId);
    try {
      const inspected = await inspectPackImportZip(filePath, {
        signal: controller.signal,
        onProgress: (progress) => this.emitProgress({
          operationId,
          kind: "import-zip",
          ...progress,
        }),
      });
      this.emitProgress({
        operationId,
        kind: "import-zip",
        packId: inspected.portableRecord.packId,
        version: inspected.portableRecord.version,
        step: "installing",
        label: "Installing Pack",
        filesCompleted: inspected.draft.files.length,
        filesTotal: inspected.draft.files.length,
        bytesCompleted: 0,
        bytesTotal: null,
      });
      const result = await this.options.library.importPortable(
        inspected.portableRecord,
        inspected.draft,
        controller.signal,
      );
      this.options.onImported?.();
      return {
        kind: result.kind,
        record: result.record,
        binding: {
          ownerId: result.record.packId,
          packId: result.record.packId,
          version: result.record.version,
          contentHash: result.record.contentHash,
        },
        warnings: [],
      };
    } catch (error) {
      return classifyPackImportError(error, controller.signal);
    } finally {
      this.activeOperations.delete(operationId);
    }
  }

  async listGitHubAccounts(): Promise<PackExchangeAccountsResult> {
    return this.options.github.listAccounts();
  }

  async prepareGitHubPublish(
    rawRequest: unknown,
  ): Promise<PackExchangeGitHubPublishPrepareResult> {
    const request = packExchangeGitHubPublishPrepareRequestSchema.parse(rawRequest);
    const operationId = request.operationId ?? randomUUID();
    const controller = this.trackOperation(operationId);
    try {
      return await this.options.github.preparePublish(
        request,
        controller.signal,
        (progress) => this.emitProgress({
          operationId,
          kind: "publish-github",
          packId: request.packId,
          version: request.version,
          ...progress,
        }),
      );
    } catch (error) {
      if (controller.signal.aborted) {
        return { kind: "cancelled" };
      }
      throw error;
    } finally {
      this.activeOperations.delete(operationId);
    }
  }

  async executeGitHubPublish(
    rawRequest: unknown,
  ): Promise<PackExchangeGitHubPublishExecuteResult> {
    const request = packExchangeGitHubPublishExecuteRequestSchema.parse(rawRequest);
    const operationId = request.operationId ?? randomUUID();
    const controller = this.trackOperation(operationId);
    try {
      return await this.options.github.executePublish(
        request,
        controller.signal,
        (progress) => this.emitProgress({
          operationId,
          kind: "publish-github",
          ...progress,
        }),
      );
    } finally {
      this.activeOperations.delete(operationId);
    }
  }

  async prepareGitHubImport(
    rawRequest: unknown,
  ): Promise<PackExchangeGitHubImportPrepareResult> {
    const request = packExchangeGitHubImportPrepareRequestSchema.parse(rawRequest);
    return this.options.github.prepareImport(request);
  }

  async executeGitHubImport(
    rawRequest: unknown,
  ): Promise<PackImportResult> {
    const request = packExchangeGitHubImportExecuteRequestSchema.parse(rawRequest);
    const operationId = request.operationId ?? randomUUID();
    const controller = this.trackOperation(operationId);
    try {
      const result = await this.options.github.executeImport(
        request,
        controller.signal,
        (progress) => this.emitProgress({
          operationId,
          kind: "import-github",
          ...progress,
        }),
      );
      if (result.kind === "imported" || result.kind === "already-installed") {
        this.options.onImported?.();
      }
      return result;
    } finally {
      this.activeOperations.delete(operationId);
    }
  }

  cancel(operationId: unknown): boolean {
    if (typeof operationId !== "string" || !operationId.trim()) {
      throw new Error("The Pack exchange operation ID is invalid.");
    }
    const controller = this.activeOperations.get(operationId);
    if (!controller) return false;
    controller.abort("cancelled");
    return true;
  }

  private trackOperation(operationId: string): AbortController {
    if (this.activeOperations.has(operationId)) {
      throw new Error("That Pack exchange operation is already running.");
    }
    const controller = new AbortController();
    this.activeOperations.set(operationId, controller);
    return controller;
  }

  private emitProgress(event: PackExchangeProgressEvent): void {
    this.options.onProgress?.(packExchangeProgressEventSchema.parse(event));
  }
}
