import { createHash, randomUUID } from "node:crypto";
import { lstat, realpath } from "node:fs/promises";
import path from "node:path";
import type { DemoProject, DemoReference } from "../shared/model.js";
import type { ResourceBatch, ResourceBlob, ResourceEnrichment, ResourcePayload } from "../shared/resources.js";
import type { ResourceRequestDetails } from "../shared/resources.js";
import { docxMimeType } from "../shared/resources.js";
import { isProjectReferencePath } from "../shared/validation.js";
import { intakeResources, type ResourceIntakeInput } from "./resource-intake.js";
import { decodeResourceText, readDocument, readMedia } from "./safe-media.js";
import { CopilotService, resourceMetadataInstructions, resourceMetadataSchema } from "./copilot.js";
import type { ProjectStore } from "./project-store.js";
import type { ProjectSettingsStore } from "./project-settings-store.js";
import { LinkMetadataService } from "./link-metadata.js";
import { readAnnotatedImage } from "./image-annotations.js";

export async function prepareResourceContent(
  projectFilePath: string,
  references: DemoReference[],
  purpose: "metadata" | "story",
  checkCancelled: () => void = () => {}
): Promise<{ resources: ResourcePayload[]; attachments: ResourceBlob[] }> {
  const resources: ResourcePayload[] = [];
  const attachments: ResourceBlob[] = [];
  for (const reference of references) {
    const isLink = reference.kind === "webPage" || reference.kind === "figma";
    const modelUrl = isLink ? sanitizeResourceUrl(reference.uri) : undefined;
    const parsedModelUrl = modelUrl ? new URL(modelUrl) : undefined;
    const base = { referenceId: reference.id, displayName: reference.title ||
      (parsedModelUrl ? parsedModelUrl.pathname.split("/").filter(Boolean).at(-1) || parsedModelUrl.hostname
        : reference.uri.split("/").at(-1)!) };
    if (reference.kind === "webPage" || reference.kind === "figma") {
      const url = modelUrl!;
      if (reference.preview?.status === "ready") {
        resources.push({ ...base, availability: "text", url,
          text: JSON.stringify({ scope: "Public link metadata only, not full page content",
            url, kind: reference.preview.kind,
            title: reference.title ?? reference.preview.title ?? "",
            description: reference.notes ?? reference.preview.description ?? "" }) });
      } else resources.push({ ...base, availability: "url-only", url });
      continue;
    }
    if (!isProjectReferencePath(reference.uri)) throw new Error("The resource path is not safe.");
    if (reference.kind === "screenshot" && reference.annotations) {
      const annotated = await readAnnotatedImage(projectFilePath, reference, true);
      if (annotated.record.marks.length > 0) {
        resources.push({ ...base, availability: "image", mimeType: "image/png", byteLength: annotated.bytes.length,
          sha256: annotated.sha256, conversion: "Reviewed image annotations flattened to PNG" });
        attachments.push({ type: "blob", data: annotated.bytes.toString("base64"), mimeType: "image/png", displayName: base.displayName });
        continue;
      }
    }
    const projectDirectory = await realpath(path.dirname(projectFilePath));
    const directory = path.join(projectDirectory, "references");
    const directoryInfo = await lstat(directory);
    if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink() ||
        path.dirname(await realpath(directory)) !== projectDirectory) {
      throw new Error("The references folder must remain inside this project.");
    }
    const filePath = path.join(projectDirectory, ...reference.uri.split("/"));
    const content = reference.kind === "document"
      ? await readDocument(filePath)
      : await readMedia(filePath, reference.kind);
    const sha256 = hash(content.bytes);
    const metadata = { ...base, mimeType: content.mimeType, byteLength: content.bytes.length, sha256 };
    if (reference.kind === "document" &&
        (reference.sha256 !== sha256 || reference.byteLength !== content.bytes.length)) {
      throw new Error("The retained document bytes changed. Import the document again.");
    }
    if (reference.kind === "walkthroughVideo") {
      if (purpose === "story") throw new Error("Video evidence analysis is local-only. Review and cloud sending are not enabled. No video content was sent.");
      resources.push({ ...metadata, availability: "metadata-only" });
    } else if (content.mimeType === docxMimeType && purpose === "story") {
      resources.push({ ...metadata, availability: "document" });
      attachments.push({ type: "blob", data: content.bytes.toString("base64"),
        mimeType: content.mimeType, displayName: base.displayName });
    } else if (content.mimeType === docxMimeType) {
      resources.push({ ...metadata, availability: "metadata-only" });
    } else if (reference.kind === "document") {
      resources.push({ ...metadata, availability: "text", text: decodeResourceText(content.bytes) });
    } else {
      resources.push({ ...metadata, availability: "image",
        ...(reference.uri.toLowerCase().endsWith(".svg") ? { conversion: "SVG rasterized to PNG" as const } : {}) });
      attachments.push({ type: "blob", data: content.bytes.toString("base64"),
        mimeType: content.mimeType, displayName: base.displayName });
    }
  }
  return { resources, attachments };
}

export function sanitizeResourceUrl(value: string): string {
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("Resource URLs must use HTTP or HTTPS.");
  const segments = url.pathname.split("/");
  const safeSegments: string[] = [];
  let removeNext = false;
  for (const segment of segments) {
    let decoded: string;
    try { decoded = decodeURIComponent(segment); } catch { decoded = segment; }
    const sensitiveName = /(?:^|[^a-z0-9])(?:access[-_]?token|refresh[-_]?token|token|secret|api[-_]?key|client[-_]?key|signature|sig|auth|session|credential|password)(?:$|[^a-z0-9])/iu.test(decoded);
    if (sensitiveName) {
      removeNext = true;
      continue;
    }
    if (removeNext) {
      removeNext = false;
      continue;
    }
    if (/^(?:[a-f0-9]{32,}|[A-Za-z0-9_-]{40,}|[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]*)$/iu.test(decoded)) {
      continue;
    }
    safeSegments.push(segment);
  }
  url.search = "";
  url.hash = "";
  return `${url.origin}${safeSegments.join("/") || "/"}`;
}

interface PendingBatch {
  filePath: string;
  version: string;
  project: DemoProject;
  references: DemoReference[];
  content: Awaited<ReturnType<typeof prepareResourceContent>>;
  revisionBound: boolean;
  automaticAttempted: boolean;
}

export class ResourceService {
  private batches = new Map<string, PendingBatch>();
  private generation = 0;
  private busy = false;
  private previewAbort: AbortController | undefined;

  constructor(
    private readonly store: ProjectStore,
    private readonly settings: ProjectSettingsStore,
    private readonly copilot: CopilotService,
    private readonly linkMetadata?: LinkMetadataService
  ) {}

  get isBusy(): boolean { return this.busy; }

  clear(): void { this.generation++; this.previewAbort?.abort(); this.batches.clear(); }

  async cancel(): Promise<void> {
    this.generation++;
    this.previewAbort?.abort();
    if (this.busy) await this.copilot.abortCurrentRequest();
  }

  async acquire(expectedVersion: string, inputs: ResourceIntakeInput[]): Promise<ResourceBatch> {
    if (this.busy) throw new Error("Wait for the current resource operation to finish.");
    const sourceFilePath = this.store.getOpenProjectContext().filePath;
    const generation = this.generation;
    this.busy = true;
    try {
      return await this.store.withProjectWriteLock(async () => {
        const context = this.store.getOpenProjectContext();
        if (context.filePath !== sourceFilePath || context.version !== expectedVersion) {
          throw new Error("The project changed before intake. Add the resources again.");
        }
        await this.store.assertCurrentVersion(expectedVersion);
        const result = await intakeResources(path.dirname(context.filePath), inputs);
        const references: DemoReference[] = result.successes.map((item) => ({
          id: randomUUID(), kind: item.kind === "link" ? "webPage" : item.kind, uri: item.uri,
          ...(item.type === "file" ? { title: item.displayName } : {}),
          ...(item.kind === "document" ? {
            byteLength: item.byteLength, sha256: item.sha256, formatStatus: item.formatStatus
          } : {})
        }));
        const notice = this.linkMetadata && references.some((reference) => reference.kind === "webPage")
          ? "Public links are checked for preview metadata without sign-in. No video or model upload is part of this check." : undefined;
        if (this.linkMetadata) {
          this.previewAbort = new AbortController();
          try {
            for (const reference of references) {
              if (reference.kind !== "webPage") continue;
              const preview = await this.linkMetadata.resolve(reference.uri, path.dirname(context.filePath),
                { signal: this.previewAbort.signal });
              applyLinkPreview(reference, preview);
            }
          } finally { this.previewAbort = undefined; }
        }
        if (generation !== this.generation) throw new Error("Resource intake was cancelled. Retained files were kept for recovery.");
        const content = await prepareResourceContent(context.filePath, references, "metadata",
          () => { if (generation !== this.generation) throw new Error("Resource intake was cancelled."); });
        await this.store.assertCurrentVersion(expectedVersion);
        const batchId = randomUUID();
        this.batches.clear();
        this.batches.set(batchId, { filePath: context.filePath, version: context.version,
          project: structuredClone(context.project), references: structuredClone(references), content,
          revisionBound: false, automaticAttempted: false });
        return { batchId, references, failures: result.failures, ...(notice ? { notice } : {}) };
      });
    } finally { this.busy = false; }
  }

  async refreshLink(referenceId: string, expectedVersion: string, allowHttp: boolean): Promise<DemoReference> {
    if (this.busy || !this.linkMetadata) throw new Error("Wait for the current resource operation to finish.");
    this.busy = true;
    const generation = this.generation;
    this.previewAbort = new AbortController();
    try {
      return await this.store.withProjectWriteLock(async () => {
        const context = this.store.getOpenProjectContext();
        if (context.version !== expectedVersion) throw new Error("The project changed. Refresh the resource.");
        await this.store.assertCurrentVersion(expectedVersion);
        const reference = context.project.references.find((item) => item.id === referenceId);
        if (!reference) throw new Error("The reference no longer exists.");
        const url = ["webPage", "figma"].includes(reference.kind) ? reference.uri : reference.preview?.sourceUrl;
        if (!url) throw new Error("This reference has no source link to refresh.");
        const updated = structuredClone(reference);
        applyLinkPreview(updated, await this.linkMetadata!.resolve(url, path.dirname(context.filePath),
          { allowHttp, signal: this.previewAbort!.signal }));
        if (generation !== this.generation) throw new Error("The link refresh was cancelled.");
        await this.store.assertCurrentVersion(expectedVersion);
        return updated;
      });
    } finally { this.busy = false; this.previewAbort = undefined; }
  }

  async enrich(batchId: string, modelId: string, expectedVersion: string, retry = false,
    confirmedManual = false): Promise<ResourceEnrichment> {
    if (this.busy) throw new Error("Wait for the current resource operation to finish.");
    const batch = this.batches.get(batchId);
    if (!batch || (!retry && batch.automaticAttempted)) throw new Error("This resource batch is no longer available for automatic sending.");
    batch.automaticAttempted = true;
    this.busy = true;
    const generation = this.generation;
    let details: ResourceRequestDetails | null = null;
    try {
      await this.bindCommittedRevision(batch, expectedVersion);
      await this.assertCurrent(batch);
      const policy = await this.settings.load(batch.filePath);
      const automatic = policy.autoEnrichResources && !policy.suspendAutomaticEnrichment;
      if (!automatic && !confirmedManual) {
        return { details: null, fields: [], notice: "Imported. Automatic enrichment is OFF or suspended; no model request was sent." };
      }
      if (!this.copilot.isModelAvailable(modelId)) {
        return { details: null, fields: [], notice: "Imports retained. No suitable selected model is ready; enrichment did not run. Use Retry after you select an available model." };
      }
      const checkCancelled = () => {
        if (generation !== this.generation) throw new Error("Resource processing was cancelled.");
      };
      const prepared = await prepareResourceContent(batch.filePath, batch.references, "metadata", checkCancelled);
      if (JSON.stringify(prepared) !== JSON.stringify(batch.content)) {
        throw new Error("Resource bytes changed after intake. Import the changed files again.");
      }
      this.copilot.assertImageAttachments(modelId, prepared.attachments);
      const prompt = JSON.stringify({ resources: prepared.resources });
      details = { purpose: "resource-metadata" as const, modelId, prompt,
        instructions: resourceMetadataInstructions,
        responseSchema: resourceMetadataSchema.toJSONSchema() as Record<string, unknown>, ...prepared };
      const before = await this.settings.load(batch.filePath);
      if (generation !== this.generation || (!confirmedManual &&
          (!before.autoEnrichResources || before.suspendAutomaticEnrichment))) {
        throw new Error("Resource enrichment was stopped before Send.");
      }
      await this.assertCurrent(batch);
      if (JSON.stringify(await prepareResourceContent(batch.filePath, batch.references, "metadata")) !== JSON.stringify(prepared)) {
        throw new Error("Resource bytes changed before Send. Import the changed files again.");
      }
      const fields = await this.copilot.generateResourceMetadata(prompt, modelId, prepared.attachments, async () => {
        await this.assertCurrent(batch);
        const content = await prepareResourceContent(batch.filePath, batch.references, "metadata");
        const effective = await this.settings.load(batch.filePath);
        if (generation !== this.generation || (!confirmedManual &&
            (!effective.autoEnrichResources || effective.suspendAutomaticEnrichment)) ||
            JSON.stringify(content) !== JSON.stringify(prepared)) {
          throw new Error("Resource enrichment was stopped before Send.");
        }
      });
      await this.assertCurrent(batch);
      const after = await this.settings.load(batch.filePath);
      const current = await prepareResourceContent(batch.filePath, batch.references, "metadata");
      if (generation !== this.generation || JSON.stringify(current) !== JSON.stringify(prepared) ||
          (!confirmedManual && (!after.autoEnrichResources || after.suspendAutomaticEnrichment))) {
        throw new Error("Resource enrichment was abandoned. No generated fields were applied.");
      }
      return { details, fields, notice: prepared.resources.some((item) => item.availability === "metadata-only")
        ? "Titles and descriptions generated. DOCX and video use file metadata only; their contents were not read."
        : "Titles and descriptions generated from the disclosed inputs." };
    } catch (error) {
      return { details, fields: [], notice: `Imports retained. Enrichment did not complete: ${error instanceof Error ? error.message : String(error)} Use Retry to send again.` };
    } finally { this.busy = false; }
  }

  private async bindCommittedRevision(batch: PendingBatch, expectedVersion: string): Promise<void> {
    await this.store.withProjectWriteLock(async () => {
      const context = this.store.getOpenProjectContext();
      if (context.filePath !== batch.filePath || context.version !== expectedVersion) {
        throw new Error("The project changed. This resource request is no longer current.");
      }
      if (batch.revisionBound) {
        if (batch.version !== expectedVersion) {
          throw new Error("The project changed. This resource request is no longer current.");
        }
      } else if (expectedVersion === batch.version) {
        if (JSON.stringify(context.project) !== JSON.stringify(batch.project)) {
          throw new Error("The project changed during resource intake. Import the resources again.");
        }
      } else {
        const committed = structuredClone(batch.project);
        committed.references.push(...structuredClone(batch.references));
        if (JSON.stringify(context.project) !== JSON.stringify(committed)) {
          throw new Error("The project changed during resource intake. Import the resources again.");
        }
      }
      await this.store.assertCurrentVersion(expectedVersion);
      if (!batch.revisionBound && expectedVersion !== batch.version) {
        batch.version = expectedVersion;
        batch.revisionBound = true;
      }
    });
  }

  private async assertCurrent(batch: PendingBatch): Promise<void> {
    const context = this.store.getOpenProjectContext();
    if (context.filePath !== batch.filePath || context.version !== batch.version) {
      throw new Error("The project changed. This resource request is no longer current.");
    }
    await this.store.assertCurrentVersion(batch.version);
  }
}

function hash(bytes: Buffer): string { return createHash("sha256").update(bytes).digest("hex"); }

function applyLinkPreview(reference: DemoReference, preview: import("../shared/reference-preview.js").ReferenceLinkMetadata): void {
  reference.preview = preview;
  if (!reference.title && preview.title) reference.title = preview.title;
  if (!reference.notes && preview.description) reference.notes = preview.description;
  if (preview.kind === "figma") reference.kind = "figma";
  if (preview.treatment === "retained-image" && preview.thumbnail) {
    reference.kind = "screenshot";
    reference.uri = preview.thumbnail.uri;
  }
}
