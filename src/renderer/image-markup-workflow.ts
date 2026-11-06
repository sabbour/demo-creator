import { imageAnnotationBindingSchema, type ImageAnnotationBinding } from "../shared/reference-preview.js";
import type {
  ImageAnnotationMark,
  ImageAnnotationSnapshot,
  StagedImageAnnotations
} from "../shared/image-annotations.js";

export interface ImageMarkupWorkflowState {
  revision: number;
  pending: boolean;
  saving: boolean;
  staged: StagedImageAnnotations | null;
  stagedRevision: number | null;
  previewLoaded: boolean;
  error: string;
}

type Stage = (marks: ImageAnnotationMark[], revision: number) => Promise<StagedImageAnnotations>;
type Save = (staged: StagedImageAnnotations | null, revision: number) => Promise<void>;
type PreviewLoader = (dataUrl: string) => Promise<{ width: number; height: number }>;

export class ImageMarkupWorkflow {
  state: ImageMarkupWorkflowState = {
    revision: 0,
    pending: false,
    saving: false,
    staged: null,
    stagedRevision: null,
    previewLoaded: false,
    error: ""
  };

  private readonly queueTail: { current: Promise<void> } = { current: Promise.resolve() };
  private queued = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;

  constructor(
    private readonly snapshot: ImageAnnotationSnapshot,
    private readonly stage: Stage,
    private readonly save: Save,
    private readonly close: () => void,
    private readonly publish: (state: ImageMarkupWorkflowState) => void,
    private readonly loadPreview: PreviewLoader = loadImageMarkupPreview
  ) {}

  edit(marks: ImageAnnotationMark[], deferStage = false): number {
    this.clearTimer();
    const revision = this.state.revision + 1;
    this.state = {
      ...this.state,
      revision,
      staged: null,
      stagedRevision: null,
      previewLoaded: false,
      error: "",
      pending: this.queued > 0
    };
    this.publishState();

    if (marks.length) {
      if (deferStage) {
        this.timer = setTimeout(() => {
          this.timer = null;
          this.enqueueStage(marks, revision);
        }, 250);
        this.state = { ...this.state, pending: true };
        this.publishState();
      } else {
        this.enqueueStage(marks, revision);
      }
    }
    return revision;
  }

  retry(marks: ImageAnnotationMark[]): void {
    if (this.closed || this.state.pending || this.state.saving) return;
    const revision = this.state.revision;
    const staged = this.state.staged;
    if (staged && this.state.stagedRevision === revision) {
      this.enqueuePreviewLoad(staged, revision);
    } else if (marks.length) {
      this.enqueueStage(marks, revision);
    }
  }

  canSave(marks: ImageAnnotationMark[], dirty: boolean): boolean {
    if (this.closed || !dirty || this.state.pending || this.state.saving) return false;
    return marks.length === 0 || Boolean(
      this.state.staged &&
      this.state.stagedRevision === this.state.revision &&
      this.state.previewLoaded
    );
  }

  async saveDraft(marks: ImageAnnotationMark[], dirty: boolean): Promise<boolean> {
    if (!this.canSave(marks, dirty)) return false;
    const revision = this.state.revision;
    const staged = marks.length ? this.state.staged : null;
    this.state = { ...this.state, saving: true, error: "" };
    this.publishState();
    try {
      await this.save(staged, revision);
      if (this.closed || revision !== this.state.revision) return false;
      this.closed = true;
      this.clearTimer();
      this.close();
      return true;
    } catch (error) {
      if (!this.closed && revision === this.state.revision) {
        this.state = {
          ...this.state,
          error: error instanceof Error ? error.message : String(error)
        };
        this.publishState();
      }
      return false;
    } finally {
      if (!this.closed) {
        this.state = { ...this.state, saving: false };
        this.publishState();
      }
    }
  }

  destroy(): void {
    this.closed = true;
    this.clearTimer();
  }

  private enqueueStage(marks: ImageAnnotationMark[], revision: number): void {
    if (this.closed || revision !== this.state.revision) return;
    this.queued++;
    this.state = { ...this.state, pending: true, error: "" };
    this.publishState();
    const task = this.queueTail.current.then(async () => {
      try {
        if (this.closed || revision !== this.state.revision) return;
        const staged = await this.stage(marks, revision);
        if (this.closed || revision !== this.state.revision) return;
        validateImageMarkupStage(this.snapshot, staged);
        this.state = {
          ...this.state,
          staged,
          stagedRevision: revision,
          previewLoaded: false
        };
        this.publishState();
        await this.loadPreviewFor(staged, revision);
      } catch (error) {
        if (!this.closed && revision === this.state.revision) {
          this.state = {
            ...this.state,
            error: error instanceof Error ? error.message : String(error)
          };
          this.publishState();
        }
      } finally {
        this.queued--;
        if (!this.closed) {
          this.state = { ...this.state, pending: this.queued > 0 || this.timer !== null };
          this.publishState();
        }
      }
    });
    this.queueTail.current = task.catch(() => {});
  }

  private enqueuePreviewLoad(staged: StagedImageAnnotations, revision: number): void {
    this.queued++;
    this.state = { ...this.state, pending: true, error: "" };
    this.publishState();
    const task = this.queueTail.current.then(async () => {
      try {
        if (this.closed || revision !== this.state.revision || this.state.staged !== staged) return;
        await this.loadPreviewFor(staged, revision);
      } catch (error) {
        if (!this.closed && revision === this.state.revision) {
          this.state = {
            ...this.state,
            error: error instanceof Error ? error.message : String(error)
          };
          this.publishState();
        }
      } finally {
        this.queued--;
        if (!this.closed) {
          this.state = { ...this.state, pending: this.queued > 0 || this.timer !== null };
          this.publishState();
        }
      }
    });
    this.queueTail.current = task.catch(() => {});
  }

  private async loadPreviewFor(staged: StagedImageAnnotations, revision: number): Promise<void> {
    const preview = staged.preview;
    const dimensions = await this.loadPreview(preview.dataUrl!);
    await validateRenderedImageHash(staged);
    if (this.closed || revision !== this.state.revision || this.state.staged !== staged) return;
    if (dimensions.width !== this.snapshot.width || dimensions.height !== this.snapshot.height) {
      throw new Error("The rendered image size does not match the current source. Nothing was saved.");
    }
    this.state = { ...this.state, previewLoaded: true, error: "" };
    this.publishState();
  }

  private publishState(): void {
    if (!this.closed) this.publish({ ...this.state });
  }

  private clearTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }
}

export function validateImageMarkupStage(
  snapshot: ImageAnnotationSnapshot,
  staged: StagedImageAnnotations
): void {
  const { binding, bytes } = validateStagedImageMarkup(staged);
  if (
    staged.referenceId !== snapshot.referenceId ||
    staged.projectVersion !== snapshot.projectVersion ||
    binding.sourceSha256 !== snapshot.sourceSha256 ||
    binding.sourceByteLength !== snapshot.sourceByteLength ||
    binding.sourceProjectVersion !== snapshot.projectVersion
  ) {
    throw new Error("The rendered image is not current. Nothing was saved.");
  }
  if (!bytes.byteLength) {
    throw new Error("The rendered image data is invalid. Nothing was saved.");
  }
}

function validateStagedImageMarkup(staged: StagedImageAnnotations): {
  binding: ImageAnnotationBinding;
  bytes: Uint8Array;
} {
  const binding = imageAnnotationBindingSchema.parse(staged.binding);
  if (
    binding.reviewedRenderedSha256 !== undefined ||
    binding.sourceProjectVersion !== staged.projectVersion ||
    staged.preview.referenceId !== staged.referenceId ||
    staged.preview.projectVersion !== staged.projectVersion ||
    staged.preview.sourceSha256 !== binding.sourceSha256 ||
    staged.preview.mode !== "image" ||
    staged.preview.mimeType !== "image/png" ||
    !staged.preview.dataUrl?.startsWith("data:image/png;base64,")
  ) {
    throw new Error("The rendered image is not current. Nothing was saved.");
  }
  const encoded = staged.preview.dataUrl.slice("data:image/png;base64,".length);
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
  } catch {
    throw new Error("The rendered image data is invalid. Nothing was saved.");
  }
  if (bytes.byteLength !== binding.renderedByteLength) {
    throw new Error("The rendered image size changed. Nothing was saved.");
  }
  return { binding, bytes };
}

async function validateRenderedImageHash(staged: StagedImageAnnotations): Promise<void> {
  const { binding, bytes } = validateStagedImageMarkup(staged);
  const ownedBuffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(ownedBuffer).set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", ownedBuffer);
  const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  if (hash !== binding.renderedSha256) {
    throw new Error("The displayed image does not match the reviewed rendering. Nothing was saved.");
  }
}

export async function reviewAndPersistImageMarkup(
  staged: StagedImageAnnotations,
  revision: number,
  isCurrent: (revision: number) => boolean,
  review: () => Promise<ImageAnnotationBinding>,
  persist: (binding: ImageAnnotationBinding) => Promise<void>
): Promise<void> {
  validateStagedImageMarkup(staged);
  await validateRenderedImageHash(staged);
  if (!isCurrent(revision)) throw new Error("This image edit is no longer current. Reopen the image.");
  const binding = imageAnnotationBindingSchema.parse(await review());
  if (!isCurrent(revision)) throw new Error("This image edit is no longer current. Reopen the image.");
  if (
    binding.revisionId !== staged.binding.revisionId ||
    binding.sourceSha256 !== staged.binding.sourceSha256 ||
    binding.sourceByteLength !== staged.binding.sourceByteLength ||
    binding.sourceProjectVersion !== staged.binding.sourceProjectVersion ||
    binding.renderedSha256 !== staged.binding.renderedSha256 ||
    binding.reviewedRenderedSha256 !== staged.binding.renderedSha256
  ) {
    throw new Error("The reviewed image does not match the displayed rendering.");
  }
  await persist(binding);
  if (!isCurrent(revision)) throw new Error("This image edit is no longer current. Reopen the image.");
}

function loadImageMarkupPreview(dataUrl: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = () => reject(new Error("The rendered image could not be displayed. Nothing was saved."));
    image.src = dataUrl;
  });
}
