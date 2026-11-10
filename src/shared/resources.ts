import type { DemoReference } from "./model.js";

export const docxMimeType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export function supportsNativeDocx(modelId: string): boolean {
  // Verified original-byte SDK blob transport: native-attachment-probes-c9502570-2a1f-4be8-9242-7b668a873928.
  return modelId === "gpt-6.1-sol";
}

export interface ResourceBlob {
  type: "blob";
  data: string;
  mimeType: string;
  displayName?: string;
}

export interface ResourcePayload {
  referenceId: string;
  displayName: string;
  availability: "text" | "url-only" | "image" | "document" | "metadata-only";
  text?: string;
  url?: string;
  mimeType?: string;
  byteLength?: number;
  sha256?: string;
  conversion?: "SVG rasterized to PNG" | "Reviewed image annotations flattened to PNG";
}

export interface ResourceBatch {
  batchId: string;
  references: DemoReference[];
  failures: Array<{ inputIndex: number; displayName?: string; message: string }>;
  notice?: string;
}

export interface ResourceRequestDetails {
  modelId: string;
  purpose: "resource-metadata";
  prompt: string;
  instructions: string;
  responseSchema: Record<string, unknown>;
  resources: ResourcePayload[];
  attachments: ResourceBlob[];
}

export interface ResourceEnrichment {
  details: ResourceRequestDetails | null;
  fields: Array<{ referenceId: string; title: string; notes: string }>;
  notice: string;
}

export interface ResourceTransfer {
  paths?: string[];
  text?: string;
  uriList?: boolean;
  browserId?: string;
}

export function applyResourceMetadata(
  references: DemoReference[],
  automatic: DemoReference[],
  fields: ResourceEnrichment["fields"]
): number {
  let applied = 0;
  for (const result of fields) {
    const current = references.find((item) => item.id === result.referenceId);
    const original = automatic.find((item) => item.id === result.referenceId);
    if (!current || !original || current.uri !== original.uri || current.kind !== original.kind ||
        current.sha256 !== original.sha256 || current.byteLength !== original.byteLength) continue;
    for (const field of ["title", "notes"] as const) {
      if (current[field] === original[field]) {
        current[field] = result[field];
        original[field] = result[field];
        applied++;
      }
    }
  }
  return applied;
}
