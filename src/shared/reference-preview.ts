import { z } from "zod";

export const resourcePreviewChannels = {
  preview: "resource:preview", refreshLink: "resource:refresh-link",
  annotationsGet: "resource:annotations-get", annotationsStage: "resource:annotations-stage",
  annotationsReview: "resource:annotations-review", authenticatedRead: "resource:authenticated-read"
} as const;

export interface AuthenticatedReferenceReadResult {
  referenceId: string;
  status: "unsupported";
  message: string;
}

export const linkKinds = [
  "image", "video", "youtube", "vimeo", "loom", "microsoft-stream", "figma",
  "github-repo", "github-issue", "github-pr", "github-blob", "github-gist",
  "documentation", "pdf", "office", "page"
] as const;

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const publicUrl = z.string().max(4096).refine((value) => {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password;
  } catch { return false; }
}, "Use an HTTP or HTTPS URL without sign-in details.");
const imageUri = z.string().regex(/^references\/[a-f0-9-]+\.(?:png|jpg|webp)$/);

export const retainedThumbnailSchema = z.object({
  uri: imageUri,
  mimeType: z.enum(["image/png", "image/jpeg", "image/webp"]),
  byteLength: z.number().int().positive().max(8 * 1024 * 1024),
  sha256: digest
}).strict();

export const referenceLinkMetadataSchema = z.object({
  schemaVersion: z.literal(1),
  sourceUrl: publicUrl,
  resolvedUrl: publicUrl.optional(),
  kind: z.enum(linkKinds),
  status: z.enum(["ready", "metadata-only", "sign-in-needed", "failed", "not-fetched"]),
  treatment: z.enum(["retained-image", "metadata-and-thumbnail", "text-only", "sign-in-later", "link-only"]),
  title: z.string().max(512).optional(),
  description: z.string().max(4000).optional(),
  siteName: z.string().max(128).optional(),
  durationSeconds: z.number().nonnegative().max(1_209_600).optional(),
  timestampSeconds: z.number().nonnegative().max(1_209_600).optional(),
  nodeId: z.string().max(128).optional(),
  thumbnail: retainedThumbnailSchema.optional(),
  notice: z.string().max(1000).optional()
}).strict();

export const imageAnnotationBindingSchema = z.object({
  schemaVersion: z.literal(1),
  revisionId: z.string().uuid(),
  sourceSha256: digest,
  sourceByteLength: z.number().int().positive(),
  sourceProjectVersion: digest,
  recordUri: z.string().regex(/^references\/[a-f0-9-]+\.annotations\.json$/),
  recordSha256: digest,
  recordByteLength: z.number().int().positive().max(256 * 1024),
  renderedUri: z.string().regex(/^references\/[a-f0-9-]+\.annotated\.png$/),
  renderedSha256: digest,
  renderedByteLength: z.number().int().positive().max(8 * 1024 * 1024),
  reviewedRenderedSha256: digest.optional()
}).strict().refine((value) => value.reviewedRenderedSha256 === undefined ||
  value.reviewedRenderedSha256 === value.renderedSha256, "Review must match the outgoing image.");

export type ReferenceLinkMetadata = z.infer<typeof referenceLinkMetadataSchema>;
export type RetainedThumbnail = z.infer<typeof retainedThumbnailSchema>;
export type ImageAnnotationBinding = z.infer<typeof imageAnnotationBindingSchema>;

export interface ResourcePreview {
  referenceId: string;
  projectVersion: string;
  mode: "image" | "video-poster" | "link-thumbnail" | "document-text" | "icon";
  mimeType?: string;
  dataUrl?: string;
  text?: string;
  sourceSha256?: string;
  notice?: string;
  link?: ReferenceLinkMetadata;
}
