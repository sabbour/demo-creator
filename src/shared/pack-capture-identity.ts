import { z } from "zod";
const packHashSchema = z.string().regex(/^[a-f0-9]{64}$/);
const packIdSchema = z.string().min(1).max(128).regex(/^[A-Za-z][A-Za-z0-9._-]*$/);
const packTextSchema = z.string().min(1).max(4096).refine((s) => s.trim().length > 0);
const captureReasonSchema = z.enum([
  "observation-unavailable", "page-already-loaded", "route-changed", "owner-or-tab-changed",
  "document-body-missing", "resource-body-missing", "resource-pending",
]);

export const packCaptureIdentitySchema = z.strictObject({
  sessionId: packIdSchema, digest: packHashSchema,
});
export type PackCaptureIdentity = z.infer<typeof packCaptureIdentitySchema>;
export const packCaptureResourceSchema = z.strictObject({ url: packTextSchema, hash: packHashSchema });
const captureTupleSchema = z.strictObject({
  groupId: packIdSchema, documentUrl: packTextSchema, documentHash: packHashSchema.nullable(),
  resources: z.array(packCaptureResourceSchema).max(4096), missingResources: z.boolean().optional(),
  obsolete: z.boolean().optional(), reason: captureReasonSchema.optional(),
});
export type PackCaptureTuple = z.infer<typeof captureTupleSchema>;
export type PackCaptureResponseReason = z.infer<typeof captureReasonSchema>;
export type PackCaptureResponseRead = {
  tuple: PackCaptureTuple | null;
  reason: PackCaptureResponseReason | null;
};
export type PackCaptureResponseBindingResult = PackCaptureTuple | PackCaptureResponseRead;

export const packCaptureGroupLimit = 128;
export const packCaptureSessionSchema = z.strictObject({
  sessionId: packIdSchema, origin: packTextSchema, tuples: z.array(captureTupleSchema).max(packCaptureGroupLimit),
  frozen: z.boolean(), digest: packHashSchema.nullable(),
  changed: z.boolean().optional(),
});
export type PackCaptureSession = z.infer<typeof packCaptureSessionSchema>;
export const packCaptureIdentityMessage = "Capture evidence changed. Validate candidate again.";

const captureReasonMessages: Record<PackCaptureResponseReason, string> = {
  "observation-unavailable":
    "Capture response observation is unavailable. Keep sharing on; capture again after a new page load.",
  "page-already-loaded":
    "The page was already loaded before capture response observation. Demo Creator could not safely repeat that navigation; the capture is kept without build evidence.",
  "route-changed":
    "The page route changed during capture. Capture again after the page is stable.",
  "owner-or-tab-changed":
    "The browser owner or tab changed during capture. Capture the current tab again.",
  "document-body-missing":
    "Build evidence is missing. The committed document response body was not captured. Capture again after a new page load.",
  "resource-body-missing":
    "A script or stylesheet response body is missing. Capture again after a new approved page load.",
  "resource-pending":
    "A script or stylesheet is still loading. Capture again after it finishes.",
};

export function captureIdentityReasonMessage(reason: PackCaptureResponseReason): string {
  return captureReasonMessages[reason];
}

export function captureIdentityTupleReason(tuple: PackCaptureTuple): PackCaptureResponseReason | null {
  return tuple.reason ?? (!tuple.documentHash ? "document-body-missing"
    : tuple.missingResources ? "resource-body-missing" : null);
}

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
  const resources = new Map<string, string>();
  for (const tuple of tuples) {
    if (tuple.reason) return captureIdentityReasonMessage(tuple.reason);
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
  const tuples = activeCaptureTuples(session).map(({ reason: _reason, ...tuple }) => tuple).sort((a, b) =>
    ordinal(JSON.stringify(a), JSON.stringify(b)));
  return sha256(new TextEncoder().encode(JSON.stringify([session.origin, tuples])));
}

export function activeCaptureTuples(session: Pick<PackCaptureSession, "tuples">): PackCaptureTuple[] {
  return session.tuples.filter((tuple) => !tuple.obsolete);
}

export function captureIdentitySelection(
  session: PackCaptureSession, groupIds: readonly string[],
): PackCaptureSession | null {
  const selected = new Set(groupIds);
  const tuples = activeCaptureTuples(session).filter((tuple) => selected.has(tuple.groupId));
  if (!selected.size || tuples.length !== selected.size ||
      new Set(tuples.map((tuple) => tuple.groupId)).size !== selected.size) return null;
  return { ...session, tuples };
}

export function captureIdentityGroupsMatch(
  session: PackCaptureSession, groupIds: readonly string[], sha256: (bytes: Uint8Array) => string,
): boolean {
  const selection = captureIdentitySelection(session, groupIds);
  return session.frozen && session.digest !== null && selection !== null &&
    captureIdentityDigest(selection, sha256) === session.digest;
}

