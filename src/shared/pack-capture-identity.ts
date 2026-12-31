import { z } from "zod";
const packHashSchema = z.string().regex(/^[a-f0-9]{64}$/);
const packIdSchema = z.string().min(1).max(128).regex(/^[A-Za-z][A-Za-z0-9._-]*$/);
const packTextSchema = z.string().min(1).max(4096).refine((s) => s.trim().length > 0);

export const packCaptureIdentitySchema = z.strictObject({
  sessionId: packIdSchema, digest: packHashSchema,
});
export type PackCaptureIdentity = z.infer<typeof packCaptureIdentitySchema>;
export const packCaptureResourceSchema = z.strictObject({ url: packTextSchema, hash: packHashSchema });
const captureTupleSchema = z.strictObject({
  groupId: packIdSchema, documentUrl: packTextSchema, documentHash: packHashSchema.nullable(),
  resources: z.array(packCaptureResourceSchema).max(4096), missingResources: z.boolean().optional(),
  obsolete: z.boolean().optional(),
});
export type PackCaptureTuple = z.infer<typeof captureTupleSchema>;
export type PackCaptureResponseReason =
  | "observation-unavailable"
  | "page-already-loaded"
  | "route-changed"
  | "owner-or-tab-changed"
  | "document-body-missing"
  | "resource-body-missing";
export type PackCaptureResponseRead = {
  tuple: PackCaptureTuple | null;
  reason: PackCaptureResponseReason | null;
};
export type PackCaptureResponseBindingResult = PackCaptureTuple | PackCaptureResponseRead;
export const packCaptureSessionSchema = z.strictObject({
  sessionId: packIdSchema, origin: packTextSchema, tuples: z.array(captureTupleSchema).max(128),
  frozen: z.boolean(), digest: packHashSchema.nullable(),
  changed: z.boolean().optional(),
});
export type PackCaptureSession = z.infer<typeof packCaptureSessionSchema>;
export const packCaptureIdentityMessage = "Capture evidence changed. Validate candidate again.";

export function sanitizedCaptureUrl(value: string): string | null {
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol)) return null;
    return `${url.origin}${url.pathname}`;
  } catch { return null; }
}

export function captureIdentityTuple(groupId: string, observation: {
  documentUrl: string; documentHash: string | null; resources: Array<{ url: string; hash: string }>;
}): PackCaptureTuple | null {
  const documentUrl = sanitizedCaptureUrl(observation.documentUrl);
  if (!documentUrl) return null;
  const resources = new Map<string, { url: string; hash: string }>();
  for (const resource of observation.resources) {
    const url = sanitizedCaptureUrl(resource.url);
    if (url) resources.set(JSON.stringify([url, resource.hash]), { url, hash: resource.hash });
  }
  return { groupId, documentUrl, documentHash: observation.documentHash,
    resources: [...resources.values()].sort((a, b) => ordinal(a.url, b.url) || ordinal(a.hash, b.hash)) };
}

function ordinal(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

export function captureIdentityGap(session: Pick<PackCaptureSession, "origin" | "tuples">): string | null {
  const tuples = activeCaptureTuples(session);
  if (!tuples.length) return "Build not recorded.";
  const documents = new Map<string, string | null>();
  const resourceLists = new Map<string, string>();
  const resources = new Map<string, string>();
  for (const tuple of tuples) {
    if (!tuple.documentHash) return "Build not recorded: a navigation response body is missing.";
    if (tuple.missingResources) return "Build not recorded: a resource response body is missing.";
    if (sanitizedCaptureUrl(tuple.documentUrl) !== tuple.documentUrl ||
        new URL(tuple.documentUrl).origin !== session.origin) {
      return "Build not recorded: capture origins do not agree.";
    }
    if (documents.has(tuple.documentUrl) && documents.get(tuple.documentUrl) !== tuple.documentHash) {
      return "Capture evidence conflicts: navigation response hashes differ.";
    }
    documents.set(tuple.documentUrl, tuple.documentHash);
    const list = [...new Set(tuple.resources.map((item) => item.url))].join("\n");
    if (resourceLists.has(tuple.documentUrl) && resourceLists.get(tuple.documentUrl) !== list) {
      return "Capture evidence conflicts: navigation resource lists differ.";
    }
    resourceLists.set(tuple.documentUrl, list);
    for (const resource of tuple.resources) {
      if (sanitizedCaptureUrl(resource.url) !== resource.url) return "Build not recorded: resource URL is not sanitized.";
      if (resources.has(resource.url) && resources.get(resource.url) !== resource.hash) {
        return "Capture evidence conflicts: resource response hashes differ.";
      }
      resources.set(resource.url, resource.hash);
    }
  }
  return null;
}

export function captureIdentityDigest(session: PackCaptureSession, sha256: (bytes: Uint8Array) => string): string | null {
  if (captureIdentityGap(session)) return null;
  const tuples = activeCaptureTuples(session).sort((a, b) =>
    ordinal(JSON.stringify(a), JSON.stringify(b)));
  return sha256(new TextEncoder().encode(JSON.stringify([session.origin, tuples])));
}

export function activeCaptureTuples(session: Pick<PackCaptureSession, "tuples">): PackCaptureTuple[] {
  return session.tuples.filter((tuple) => !tuple.obsolete);
}

export function captureIdentityGroupsMatch(
  session: PackCaptureSession, groupIds: readonly string[], sha256: (bytes: Uint8Array) => string,
): boolean {
  const tuples = activeCaptureTuples(session);
  return session.frozen && session.digest !== null && captureIdentityDigest(session, sha256) === session.digest &&
    new Set(tuples.map((tuple) => tuple.groupId)).size === tuples.length &&
    groupIds.every((id) => tuples.filter((tuple) => tuple.groupId === id).length === 1);
}

