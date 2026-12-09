import {
  directorCreationNeedsDetailsSchema,
  directorPackProposalSchema,
  directorProjectProposalSchema,
  type DirectorCreationKind,
  type DirectorCreationNeedsDetails,
  type DirectorCreationProposal,
  type DirectorCreationSetupData,
} from "../shared/director-creation.js";
import type { WelcomeProjectSetupResponse } from "../shared/welcome-chat.js";
import type { PackIntakeResponseV1 } from "../shared/pack-intake.js";
import { validateWelcomeA2UIBatch } from "./a2ui.js";

export function projectSetupFromResponse(
  value: WelcomeProjectSetupResponse,
  requestId: string,
  attemptId: string,
  currentValues: Record<string, unknown>,
): DirectorCreationSetupData {
  let name = typeof currentValues.name === "string" ? currentValues.name : "";
  let description = typeof currentValues.description === "string" ? currentValues.description : "";
  try {
    const surface = validateWelcomeA2UIBatch(value.a2uiMessages, requestId, attemptId);
    name = surface.name.trim() || name;
    description = surface.description.trim() || description;
  } catch {
    // Invalid A2UI is proposal data; the user must supply or correct the fields.
  }
  return projectSetupData({ kind: "project", name, description }, value.message);
}

export function packSetupFromResponse(
  value: PackIntakeResponseV1,
  currentValues: Record<string, unknown>,
): DirectorCreationSetupData {
  const packKind = value.kind ?? value.scope.kind;
  const productName = value.scope.productName ??
    (typeof currentValues.productName === "string" ? currentValues.productName : "");
  let surfaces = value.scope.surfaces ??
    (Array.isArray(currentValues.intendedSurfaces) ? currentValues.intendedSurfaces : []);
  const references = validHttpUrls(
    value.scope.references ??
    (Array.isArray(currentValues.referenceUrls) ? currentValues.referenceUrls : []),
  );
  if (packKind === "components" && !surfaces.some(hasNonEmptySurface) && references.length > 0) {
    surfaces = [...new Set(references.map((reference) =>
      new URL(reference).hostname.replace(/^www\./u, "")).filter(Boolean))];
  }
  const version = value.scope.version ??
    (typeof currentValues.version === "string" && currentValues.version.trim()
      ? currentValues.version
      : "1.0.0");
  const intendedContents = value.scope.intendedContents ??
    (typeof currentValues.intendedContents === "string" ? currentValues.intendedContents : "");
  const approvedRequest = typeof currentValues.request === "string" && currentValues.request.trim()
    ? currentValues.request
    : value.message;
  if (!packKind) {
    return missingPackData(
      {
        productName,
        surfaces: surfaces as string[],
        references,
        version,
        intendedContents,
        approvedRequest,
      },
      ["Pack type"],
      value.message,
    );
  }
  const candidate = {
    kind: "pack" as const,
    packKind,
    productName,
    surfaces,
    references,
    version,
    intendedContents,
    approvedRequest,
  };
  const parsed = directorPackProposalSchema.safeParse(candidate);
  if (parsed.success) {
    const missing = missingPackFields(parsed.data);
    return missing.length
      ? missingPackData(parsed.data, missing, value.message)
      : { complete: true, proposal: parsed.data };
  }
  return missingPackData(
    {
      packKind,
      productName,
      surfaces: surfaces as string[],
      references,
      version,
      intendedContents,
      approvedRequest,
    },
    requiredPackFields(packKind, candidate),
    value.message,
  );
}

export function directorSetupData(
  proposal: DirectorCreationProposal,
  kind: DirectorCreationKind,
  message: string,
): DirectorCreationSetupData {
  return proposal.kind === "project"
    ? projectSetupData(proposal, message)
    : kind === "pack" ? packSetupData(proposal, message)
      : projectSetupData(null, message);
}

export function validateDirectorProposal(proposal: DirectorCreationProposal): void {
  if (proposal.kind === "project") {
    directorProjectProposalSchema.parse(proposal);
    return;
  }
  directorPackProposalSchema.parse(proposal);
  const missing = missingPackFields(proposal);
  if (proposal.packKind === "components" && !proposal.surfaces.some(hasNonEmptySurface)) {
    throw new Error("Enter at least one intended surface.");
  }
  if (missing.length) throw new Error(`The Pack proposal is missing ${missing.join(", ")}.`);
}

export interface DirectorPackReuseCandidate {
  name: string;
  references: readonly string[];
  lastUsedAt?: string | undefined;
}

export function findReusableDirectorPack<T extends DirectorPackReuseCandidate>(
  proposal: Extract<DirectorCreationProposal, { kind: "pack" }>,
  candidates: readonly T[],
): T | undefined {
  const name = normalizePackName(proposal.productName);
  const sources = new Set(proposal.references.map(normalizePackSource));
  return candidates
    .filter((candidate) =>
      normalizePackName(candidate.name) === name &&
      candidate.references.some((reference) => sources.has(normalizePackSource(reference))))
    .sort((left, right) => reuseRecency(right) - reuseRecency(left))[0];
}

export function directorPackNamesMatch(left: string, right: string): boolean {
  return normalizePackName(left) === normalizePackName(right);
}

function projectSetupData(
  value: unknown,
  message: string,
): DirectorCreationSetupData {
  const parsed = directorProjectProposalSchema.safeParse(value);
  if (parsed.success) return { complete: true, proposal: parsed.data };
  const record = value && typeof value === "object" ? value as Record<string, unknown> : {};
  return {
    complete: false,
    details: directorCreationNeedsDetailsSchema.parse({
      kind: "project",
      name: typeof record.name === "string" ? record.name : "",
      description: typeof record.description === "string" ? record.description : "",
      missing: [
        ...(typeof record.name !== "string" || !record.name.trim() ? ["Project name"] : []),
        ...(typeof record.description !== "string" || !record.description.trim() ? ["Project description"] : []),
      ],
      message,
    }),
  };
}

function packSetupData(
  proposal: Extract<DirectorCreationProposal, { kind: "pack" }>,
  message: string,
): DirectorCreationSetupData {
  const missing = missingPackFields(proposal);
  return missing.length
    ? missingPackData(proposal, missing, message)
    : { complete: true, proposal: directorPackProposalSchema.parse(proposal) };
}

function missingPackFields(
  proposal: Extract<DirectorCreationProposal, { kind: "pack" }>,
): string[] {
  if (proposal.packKind === "icons") {
    return [
      ...(!proposal.productName.trim() ? ["collection name"] : []),
    ];
  }
  return [
    ...(!proposal.productName.trim() ? ["product name"] : []),
    ...(!proposal.surfaces.some(hasNonEmptySurface) ? ["intended surfaces"] : []),
  ];
}

function requiredPackFields(
  kind: "icons" | "components",
  proposal: Record<string, unknown>,
): string[] {
  if (kind === "icons") {
    return [
      ...(!(typeof proposal.productName === "string" && proposal.productName.trim()) ? ["collection name"] : []),
    ];
  }
  return [
    ...(!(typeof proposal.productName === "string" && proposal.productName.trim()) ? ["product name"] : []),
    ...(!Array.isArray(proposal.surfaces) || !proposal.surfaces.some(hasNonEmptySurface)
      ? ["intended surfaces"]
      : []),
  ];
}

function missingPackData(
  value: Record<string, unknown>,
  missing: string[],
  message: string,
): DirectorCreationSetupData {
  return {
    complete: false,
    details: directorCreationNeedsDetailsSchema.parse({
      kind: "pack",
      ...(value.packKind ? { packKind: value.packKind } : {}),
      productName: typeof value.productName === "string" ? value.productName : "",
      surfaces: Array.isArray(value.surfaces) ? value.surfaces : [],
      references: validHttpUrls(value.references),
      version: typeof value.version === "string" ? value.version : "",
      intendedContents: typeof value.intendedContents === "string" ? value.intendedContents : "",
      approvedRequest: typeof value.approvedRequest === "string" ? value.approvedRequest : "",
      missing,
      message,
    }),
  };
}

function validHttpUrls(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  return values.filter((value): value is string => {
    if (typeof value !== "string") return false;
    try {
      const url = new URL(value);
      return url.protocol === "http:" || url.protocol === "https:";
    } catch {
      return false;
    }
  });
}

function hasNonEmptySurface(value: unknown): boolean {
  return typeof value === "string" && Boolean(value.trim());
}

function normalizePackName(value: string): string {
  return value
    .normalize("NFKC")
    .trim()
    .toLocaleLowerCase("en-US")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/^microsoft\s+/u, "")
    .replace(/\s+(?:icons?|icon collection|pack)$/u, "")
    .trim();
}

function normalizePackSource(value: string): string {
  try {
    const url = new URL(value);
    return `${url.hostname.toLowerCase().replace(/^www\./u, "")}${url.port ? `:${url.port}` : ""}`;
  } catch {
    return value.trim().toLocaleLowerCase("en-US")
      .replace(/^https?:\/\/(?:www\.)?/u, "")
      .replace(/[/?#].*$/u, "")
      .replace(/\/+$/u, "");
  }
}

function reuseRecency(candidate: DirectorPackReuseCandidate): number {
  if (!candidate.lastUsedAt) return 0;
  const timestamp = Date.parse(candidate.lastUsedAt);
  return Number.isFinite(timestamp) ? timestamp : 0;
}
