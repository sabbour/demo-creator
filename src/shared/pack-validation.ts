import { stringify } from "yaml";
import { z } from "zod";
import { parsePlainYaml } from "./validation.js";
import { packDependencyConsumerManifestSchemaV2 } from "./pack-dependency.js";
import { packConsumerManifestSchemaV2 } from "./pack-consumer.js";
import {
  packCandidateOutputSchemaV1, packCandidateOutputSchemaV2IconCollection,
  packCandidateOutputSchemaV3ComponentPack, packManifestSchemaV1,
  packManifestSchemaV3ComponentPack,
  packManifestSchemaV2IconCollection, packLibraryRecordSchemaV1, packLocalSchemaV1,
  packBuildResultSchemaV1, packLimitsV1, packLimitsIconCollectionV2, packValidationChecksV1,
  packLimitsDependencyV1,
  packPatternsSchemaV1,
  packIconCollectionValidationChecksV2, type PackCandidateOutputV1,
  type PackCandidateOutputV2IconCollection, type PackCandidateOutputV3ComponentPack,
  type PackManifestV1, type PackManifestV2IconCollection, type PackManifestV3ComponentPack,
  type PackManifest, type PackLibraryRecordV1, type PackIconCollectionEvidenceReceiptV2,
  type PackLocalSchemaV1, type PackJsonValue, type PackComponentV1, type PackFileV1,
  type PackBuildResultV1, type PackEvidenceReceiptV1,
  packValidationArtifactSchemaV1, type PackValidationInputHashesV1,
  packVersionSchema, isAcceptedPackEvidenceReview,
  publicReceiptOrigin,
  packInventoryContainsCapturePixels,
} from "./packs.js";
import {
  packWorkspaceSnapshotSchemaV1, packCreatorWorkflowOutputSchemaV1, packSendReviewSchemaV1,
  packCreatorToolRequestSchemaV1, packCreatorCommandSchemaV1, type PackWorkspaceSnapshotV1,
  type PackWorkspaceBindingV1,
} from "./pack-creator.js";
import {
  packPreviewCommandSchemaV1, packPreviewEventSchemaV1, packSurfaceSnapshotSchemaV1,
  packLocalControlRequestSchemaV1, type PackPreviewBindingV1, type PackSurfaceSnapshotV1,
  type PackLocalSnapshotV1, type PackLocalControlRequestV1,
} from "./pack-runtime.js";

export class PackContractError extends Error {
  override name = "PackContractError";
  constructor(public readonly field: string, message: string) {
    super(`${field}: ${message}`);
  }
}
function requireThat(condition: unknown, field: string, message: string): asserts condition {
  if (!condition) throw new PackContractError(field, message);
}
function utf8(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}
function equalJson(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (left === null || right === null || typeof left !== "object" || typeof right !== "object") return false;
  if (Array.isArray(left) !== Array.isArray(right)) return false;
  const a = Object.entries(left), b = Object.entries(right);
  return a.length === b.length && a.every(([key, value]) =>
    Object.hasOwn(right, key) && equalJson(value, (right as Record<string, unknown>)[key]));
}

// Bound untrusted JSON before recursive Zod parsing, including cyclic in-process inputs.
function assertBoundedJson(
  value: unknown,
  local = false,
  maxNodes = local ? packLimitsV1.jsonNodes : 32_768,
  maxDepth = packLimitsV1.jsonDepth + (local ? 0 : 12),
): void {
  const ancestors = new Set<object>();
  let nodes = 0;
  function visit(item: unknown, depth: number): void {
    requireThat(++nodes <= maxNodes && depth <= maxDepth, "$", "JSON limit reached.");
    if (item === null || typeof item === "boolean") return;
    if (typeof item === "number") {
      requireThat(Number.isFinite(item), "$", "A finite JSON number is required.");
      return;
    }
    if (typeof item === "string") {
      requireThat(utf8(item).byteLength <= packLimitsV1.textBytes, "$", "Text byte limit reached.");
      requireThat(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(item), "$", "Text must contain valid Unicode.");
      return;
    }
    requireThat(typeof item === "object", "$", "Plain JSON data is required.");
    requireThat(!ancestors.has(item), "$", "Cyclic JSON is not supported.");
    const prototype = Object.getPrototypeOf(item);
    requireThat(Array.isArray(item) || prototype === Object.prototype || prototype === null, "$", "Plain JSON data is required.");
    ancestors.add(item);
    for (const [key, child] of Object.entries(item)) {
      requireThat(!["__proto__", "constructor", "prototype"].includes(key), key, "Reserved JSON key.");
      visit(child, depth + 1);
    }
    ancestors.delete(item);
  }
  visit(value, 0);
}
function parse<T>(
  schema: z.ZodType<T>,
  value: unknown,
  maxNodes = 32_768,
  maxDepth = packLimitsV1.jsonDepth + 12,
): T {
  assertBoundedJson(value, false, maxNodes, maxDepth);
  const result = schema.safeParse(value);
  if (!result.success) {
    const [issue, ...others] = result.error.issues;
    // Name every problem, up to a bound, so an author or agent can fix the record in one pass.
    const more = others.slice(0, 9).map((item) => `${item.path.join(".") || "$"}: ${item.message}`);
    const remaining = others.length - more.length;
    throw new PackContractError(issue?.path.join(".") || "$", (issue?.message ?? "Invalid Pack record.") +
      (more.length ? ` Also: ${more.join("; ")}${remaining > 0 ? `; ${remaining} more` : ""}.` : ""));
  }
  return result.data;
}
function unique(values: readonly string[], field: string): Set<string> {
  const result = new Set(values);
  requireThat(result.size === values.length, field, "Duplicate ID or path.");
  return result;
}
function links(values: readonly string[], known: ReadonlySet<string>, field: string): void {
  unique(values, field);
  for (const value of values) requireThat(known.has(value), field, `Unknown link "${value}".`);
}
export function validatePaths(files: readonly { path: string }[]): void {
  unique(files.map((f) => f.path), "files.path");
  const names = new Map<string, string>();
  const fileNames = new Set(files.map((f) => f.path.toLowerCase()));
  for (const file of files) {
    requireThat(file.path !== "manifest.yaml" && file.path.toLowerCase() !== "manifest.yaml", "files.path", "The manifest is not an inventory file.");
    requireThat(file.path === file.path.normalize("NFC"), "files.path", "A canonical NFC path is required.");
    const segments = file.path.split("/");
    for (let count = 1; count <= segments.length; count++) {
      const prefix = segments.slice(0, count).join("/");
      const folded = prefix.toLowerCase();
      requireThat(!names.has(folded) || names.get(folded) === prefix, "files.path", `Windows path collision at "${prefix}".`);
      if (count < segments.length) requireThat(!fileNames.has(folded), "files.path", `File/directory collision at "${prefix}".`);
      names.set(folded, prefix);
    }
  }
}
const extensions: Record<PackFileV1["role"], readonly string[]> = {
  source: [".tsx", ".ts"], style: [".css"], tokens: [".json"], theme: [".json"], layout: [".json"],
  "test-fixture": [".json"], design: [".md", ".json"], "built-js": [".js"], "built-css": [".css"], "source-map": [".map"],
  font: [".woff2"], "icon-original": [".svg", ".png", ".webp"],
  "icon-transformed": [".svg", ".png", ".webp"], capture: [".png", ".jpg", ".jpeg", ".webp", ".json", ".txt"],
  "test-evidence": [".png", ".json", ".txt"], license: [".txt"],
};
function validateFileRoles(files: readonly { path: string; role: PackFileV1["role"] }[]): void {
  validatePaths(files);
  for (const file of files) {
    requireThat(extensions[file.role].some((suffix) => file.path.endsWith(suffix)), "files.role", `Unsupported extension for "${file.path}".`);
    requireThat(!/(^|\/)(package(?:-lock)?\.json|tsconfig\.json|(?:esbuild|webpack|vite)\.config\.)/i.test(file.path),
      "files.path", "Candidate configuration is not supported.");
  }
}
function validateMime(files: readonly PackFileV1[]): void {
  const mimeByExtension: Record<string, string> = {
    tsx: "text/typescript", ts: "text/typescript", css: "text/css", json: "application/json", md: "text/plain",
    map: "application/json", js: "text/javascript", png: "image/png", jpg: "image/jpeg",
    jpeg: "image/jpeg", webp: "image/webp", svg: "image/svg+xml", woff2: "font/woff2", txt: "text/plain",
  };
  for (const file of files) requireThat(file.mime === mimeByExtension[file.path.split(".").at(-1)!], "files.mime", `MIME mismatch for "${file.path}".`);
}
function validateReceiptMetadata(
  receipt: Pick<PackEvidenceReceiptV1, "assetId" | "locator" | "supplyPurposes">,
  draftLocalReview = false,
): void {
  if (receipt.locator.kind === "public-url") {
    let url: URL;
    try { url = new URL(receipt.locator.value); } catch { throw new PackContractError("references.locator", "Invalid public URL."); }
    const isLocalHttpOrigin = url.protocol === "http:" &&
      (url.hostname === "localhost" || url.hostname === "127.0.0.1");
    requireThat((url.protocol === "https:" || isLocalHttpOrigin) &&
      !url.username && !url.password && !url.search && !url.hash,
      "references.locator", "Use a sanitized HTTPS or loopback HTTP locator without credentials, query, or fragment.");
  }
  unique(receipt.supplyPurposes, "references.supplyPurposes");
  if (receipt.assetId !== null) requireThat(hasAssetPurpose(receipt, draftLocalReview),
    "references.assetId", "Asset IDs require a declared Pack asset purpose.");
}

// A draft is a local preview, so local-review covers it. Acceptance requires pack-asset.
function hasAssetPurpose(receipt: Pick<PackEvidenceReceiptV1, "supplyPurposes">, draftLocalReview: boolean): boolean {
  return receipt.supplyPurposes.includes("pack-asset") ||
    (draftLocalReview && receipt.supplyPurposes.includes("local-review"));
}

export function validatePackLocalSchema(value: unknown): PackLocalSchemaV1 {
  const schema = parse(packLocalSchemaV1, value);
  let nodes = 0;
  function visit(item: PackLocalSchemaV1, depth: number): void {
    requireThat(++nodes <= packLimitsV1.jsonNodes && depth <= packLimitsV1.jsonDepth, "localSchema", "Schema limit reached.");
    if (item.type === "object") {
      const keys = Object.keys(item.properties);
      requireThat(keys.length <= 128, "localSchema.properties", "Property limit reached.");
      links(item.required, new Set(keys), "localSchema.required");
      for (const child of Object.values(item.properties)) visit(child, depth + 1);
    } else if (item.type === "array") {
      requireThat(item.minItems <= item.maxItems, "localSchema.maxItems", "Invalid array bounds.");
      visit(item.items, depth + 1);
    } else if (item.type === "string") {
      requireThat(item.minLength <= item.maxLength, "localSchema.maxLength", "Invalid string bounds.");
      if (item.enum) {
        unique(item.enum, "localSchema.enum");
        requireThat(item.enum.every((s) => s.length >= item.minLength && s.length <= item.maxLength), "localSchema.enum", "Enum exceeds string bounds.");
      }
    } else if (item.type !== "boolean") {
      requireThat(item.minimum <= item.maximum, "localSchema.maximum", "Invalid number bounds.");
      if (item.type === "integer") requireThat(Number.isInteger(item.minimum) && Number.isInteger(item.maximum), "localSchema", "Integer bounds are required.");
      if (item.enum) {
        unique(item.enum.map(String), "localSchema.enum");
        requireThat(item.enum.every((n) => n >= item.minimum && n <= item.maximum && (item.type !== "integer" || Number.isInteger(n))), "localSchema.enum", "Enum exceeds number bounds.");
      }
    } else if (item.enum) unique(item.enum.map(String), "localSchema.enum");
  }
  visit(schema, 0);
  return schema;
}

function validateValue(schema: PackLocalSchemaV1, value: unknown, field: string): asserts value is PackJsonValue {
  if (schema.type === "object") {
    requireThat(value !== null && typeof value === "object" && !Array.isArray(value), field, "An object is required.");
    const record = value as Record<string, unknown>;
    for (const key of schema.required) requireThat(Object.hasOwn(record, key), `${field}.${key}`, "Required field is missing.");
    for (const [key, child] of Object.entries(record)) {
      const property = schema.properties[key];
      requireThat(property, `${field}.${key}`, "Unknown field.");
      validateValue(property, child, `${field}.${key}`);
    }
  } else if (schema.type === "array") {
    requireThat(Array.isArray(value) && value.length >= schema.minItems && value.length <= schema.maxItems, field, "Invalid array bounds or type.");
    value.forEach((child, i) => validateValue(schema.items, child, `${field}.${i}`));
  } else if (schema.type === "string") {
    requireThat(typeof value === "string" && value.length >= schema.minLength && value.length <= schema.maxLength, field, "Invalid string bounds or type.");
    if (schema.enum) requireThat(schema.enum.includes(value), field, "Unknown enum value.");
  } else if (schema.type === "boolean") {
    requireThat(typeof value === "boolean" && (!schema.enum || schema.enum.includes(value)), field, "Invalid boolean.");
  } else {
    requireThat(typeof value === "number" && Number.isFinite(value) && value >= schema.minimum && value <= schema.maximum &&
      (schema.type !== "integer" || Number.isInteger(value)), field, "Invalid number bounds or type.");
    if (schema.enum) requireThat(schema.enum.includes(value), field, "Unknown enum value.");
  }
}
export function validatePackLocalValue(schemaValue: unknown, value: unknown): PackJsonValue {
  const schema = validatePackLocalSchema(schemaValue);
  assertBoundedJson(value, true);
  validateValue(schema, value, "value");
  return value;
}
function objectSchema(schema: PackLocalSchemaV1, field: string): Extract<PackLocalSchemaV1, { type: "object" }> {
  validatePackLocalSchema(schema);
  requireThat(schema.type === "object", field, "A typed object schema is required.");
  return schema;
}

// Assignments use top-level declared fields, never selectors or executable expressions.
function assignable(source: PackLocalSchemaV1, target: PackLocalSchemaV1): boolean {
  if (source.type !== target.type && !(source.type === "integer" && target.type === "number")) return false;
  if (source.type === "object" && target.type === "object") {
    return target.required.every((key) => source.required.includes(key)) &&
      Object.entries(source.properties).every(([key, child]) => !!target.properties[key] && assignable(child, target.properties[key]));
  }
  if (source.type === "array" && target.type === "array") {
    return source.minItems >= target.minItems && source.maxItems <= target.maxItems && assignable(source.items, target.items);
  }
  if (source.type === "string" && target.type === "string") {
    return source.minLength >= target.minLength && source.maxLength <= target.maxLength &&
      (!target.enum || !!source.enum && source.enum.every((value) => target.enum!.includes(value)));
  }
  if (source.type === "boolean" && target.type === "boolean") {
    return !target.enum || !!source.enum && source.enum.every((value) => target.enum!.includes(value));
  }
  if ((source.type === "number" || source.type === "integer") && (target.type === "number" || target.type === "integer")) {
    return source.minimum >= target.minimum && source.maximum <= target.maximum &&
      (!target.enum || !!source.enum && source.enum.every((value) => target.enum!.includes(value)));
  }
  return false;
}
function validateComponents(
  components: readonly PackComponentV1[], files: readonly { path: string; role: PackFileV1["role"] }[],
  evidenceIds: ReadonlySet<string>, assetIds: ReadonlySet<string>,
): void {
  const componentIds = unique(components.map((c) => c.componentId), "components.componentId");
  const inventory = new Map(files.map((f) => [f.path, f]));
  function role(path: string, expected: PackFileV1["role"]): void {
    requireThat(inventory.get(path)?.role === expected, "components.files", `Missing ${expected} file "${path}".`);
  }
  for (const component of components) {
    const prefix = `components.${component.componentId}`;
    role(component.sourceEntry, "source");
    requireThat(component.sourceEntry.endsWith(".tsx"), `${prefix}.sourceEntry`, "A TSX surface entry is required.");
    unique(component.stylePaths, `${prefix}.stylePaths`);
    component.stylePaths.forEach((path) => role(path, "style"));
    for (const dependency of ["tokens", "themes", "layouts"] as const) {
      unique(component.dependencies[dependency], `${prefix}.dependencies.${dependency}`);
      const expected = { tokens: "tokens", themes: "theme", layouts: "layout" } as const;
      component.dependencies[dependency].forEach((path) => role(path, expected[dependency]));
    }
    links(component.dependencies.shells, componentIds, `${prefix}.dependencies.shells`);
    requireThat(!component.dependencies.shells.includes(component.componentId), `${prefix}.dependencies.shells`, "A shell cannot depend on itself.");
    links(component.evidenceIds, evidenceIds, `${prefix}.evidenceIds`);
    links(component.assetIds, assetIds, `${prefix}.assetIds`);
    unique(component.dependencies.icons.map((icon) => `${icon.packId}\0${icon.iconId}`),
      `${prefix}.dependencies.icons`);
    const targets = unique(component.targets, `${prefix}.targets`);
    const fixture = objectSchema(component.fixtureSchema, `${prefix}.fixtureSchema`);
    const state = objectSchema(component.stateSchema, `${prefix}.stateSchema`);
    validateValue(state, component.initialState, `${prefix}.initialState`);
    unique(component.testFixtures.map((f) => f.fixtureId), `${prefix}.testFixtures`);
    component.testFixtures.forEach((f) => validateValue(fixture, f.values, `${prefix}.testFixtures.${f.fixtureId}`));
    unique(component.supportedStates.map((s) => s.stateId), `${prefix}.supportedStates`);
    component.supportedStates.forEach((s) => validateValue(state, s.values, `${prefix}.supportedStates.${s.stateId}`));
    unique(component.controls.map((c) => c.controlId), `${prefix}.controls`);
    for (const control of component.controls) {
      requireThat(targets.has(control.targetId), `${prefix}.controls.targetId`, `Unknown target "${control.targetId}".`);
      const payload = objectSchema(control.payloadSchema, `${prefix}.controls.payloadSchema`);
      const fields = new Set(Object.keys(state.properties));
      unique(control.preconditions.map((p) => p.field), `${prefix}.controls.preconditions`);
      for (const precondition of control.preconditions) {
        requireThat(fields.has(precondition.field), `${prefix}.controls.preconditions`, "Unknown state field.");
        validateValue(state.properties[precondition.field]!, precondition.equals, `${prefix}.controls.preconditions`);
      }
      unique(control.assignments.map((a) => a.field), `${prefix}.controls.assignments`);
      for (const assignment of control.assignments) {
        const target = state.properties[assignment.field];
        requireThat(target && state.required.includes(assignment.field), `${prefix}.controls.assignments`, "A declared required state field is needed.");
        if (assignment.from.kind === "literal") validateValue(target, assignment.from.value, `${prefix}.controls.assignments`);
        else {
          const source = payload.properties[assignment.from.field];
          requireThat(source && payload.required.includes(assignment.from.field) && assignable(source, target),
            `${prefix}.controls.assignments`, "Payload field is missing, optional, or incompatible with local state.");
        }
      }
      links(control.visibleResult.stateFields, new Set(control.assignments.map((a) => a.field)), `${prefix}.controls.visibleResult`);
      unique(control.semanticTags, `${prefix}.controls.semanticTags`);
    }
  }
  const visiting = new Set<string>(), visited = new Set<string>();
  function visit(id: string): void {
    requireThat(!visiting.has(id), "components.dependencies.shells", "Cyclic shell dependency.");
    if (visited.has(id)) return;
    visiting.add(id);
    components.find((c) => c.componentId === id)!.dependencies.shells.forEach(visit);
    visiting.delete(id);
    visited.add(id);
  }
  componentIds.forEach(visit);
}

export interface PackCandidateSelectionV1 {
  evidenceIds: readonly string[];
  assetIds: readonly string[];
}
export function validatePackCandidateOutput(value: unknown, selection: PackCandidateSelectionV1): PackCandidateOutputV1 {
  const candidate = parse(packCandidateOutputSchemaV1, value);
  links(candidate.selectedEvidenceIds, unique(selection.evidenceIds, "selection.evidenceIds"), "selectedEvidenceIds");
  links(candidate.selectedAssetIds, unique(selection.assetIds, "selection.assetIds"), "selectedAssetIds");
  unique(candidate.compatibility.renderProfiles.map((p) => p.profileId), "compatibility.renderProfiles");
  unique(candidate.dependencies.map((pin) => pin.packId), "dependencies.packId");
  const dependencyIds = new Set(candidate.dependencies.map((pin) => pin.packId));
  for (const component of candidate.components) {
    for (const icon of component.dependencies.icons) {
      requireThat(dependencyIds.has(icon.packId), "components.dependencies.icons",
        `The icon Pack "${icon.packId}" is not pinned by this candidate.`);
    }
  }
  validateFileRoles(candidate.files);
  let bytes = 0;
  for (const file of candidate.files) {
    bytes += utf8(file.content).byteLength;
    if (["tokens", "theme", "layout", "test-fixture"].includes(file.role) || file.path.endsWith(".json")) {
      let json: unknown;
      try { json = JSON.parse(file.content); } catch { throw new PackContractError(file.path, "Invalid JSON file."); }
      assertBoundedJson(json, true);
      if (file.path === "design/patterns.json") validatePatternsRecord(json, candidate);
    }
  }
  requireThat(bytes <= packLimitsV1.sourceBytes, "files.content", "Source byte limit reached.");
  validateComponents(candidate.components, candidate.files, new Set(candidate.selectedEvidenceIds), new Set(candidate.selectedAssetIds));
  const patternsFile = candidate.files.find((file) => file.path === "design/patterns.json");
  const designSummary = candidate.files.find((file) => file.path === "DESIGN.md");
  if (patternsFile) {
    requireThat(designSummary?.content.match(/^## Page and form patterns$/mu),
      "files.DESIGN.md", "DESIGN.md must include a Page and form patterns section.");
  }
  for (const finding of candidate.findings) {
    if (finding.componentId !== null) requireThat(candidate.components.some((c) => c.componentId === finding.componentId), "findings.componentId", "Unknown component.");
    if (finding.path !== null) requireThat(candidate.files.some((f) => f.path === finding.path), "findings.path", "Unknown file.");
  }
  for (const component of candidate.components) {
    if (selection.evidenceIds.length > 0 && component.evidenceIds.length === 0) requireThat(candidate.findings.some((f) =>
      f.code === "required-evidence" && f.severity !== "info" && (f.componentId === null || f.componentId === component.componentId)),
    "components.evidenceIds", `Missing evidence finding for "${component.componentId}".`);
  }
  return candidate;
}

export function validatePatternsRecord(value: unknown, candidate?: PackCandidateOutputV1) {
  const patterns = parse(packPatternsSchemaV1, value);
  unique(patterns.patterns.map((pattern) => pattern.patternId), "patterns.patternId");
  if (!candidate) return patterns;
  const componentIds = new Set(candidate.components.map((component) => component.componentId));
  const evidenceIds = new Set(candidate.selectedEvidenceIds);
  const profileIds = new Set(candidate.compatibility.renderProfiles.map((profile) => profile.profileId));
  const tokenIds = new Set(candidate.components.flatMap((component) =>
    component.dependencies.tokens.map((path) => path.replace(/^.*[/\\]/u, "").replace(/\.[^.]+$/u, ""))));
  for (const pattern of patterns.patterns) {
    unique(pattern.componentIds, `pattern.${pattern.patternId}.componentIds`);
    unique(pattern.tokenIds, `pattern.${pattern.patternId}.tokenIds`);
    for (const componentId of pattern.componentIds) {
      requireThat(componentIds.has(componentId), `pattern.${pattern.patternId}.componentIds`,
        `Unknown component "${componentId}".`);
    }
    for (const tokenId of pattern.tokenIds) {
      requireThat(tokenIds.has(tokenId) || componentIds.has(tokenId),
        `pattern.${pattern.patternId}.tokenIds`, `Unknown token "${tokenId}".`);
    }
    for (const example of pattern.evidence) {
      requireThat(evidenceIds.has(example.evidenceId) &&
        profileIds.has(example.profileId), `pattern.${pattern.patternId}.evidence`,
      "Pattern evidence and profile must belong to this candidate.");
    }
    for (const layout of pattern.layouts) {
      requireThat(profileIds.has(layout.profileId), `pattern.${pattern.patternId}.layouts`,
        `Unknown profile "${layout.profileId}".`);
      unique(layout.regions.map((region) => region.regionId),
        `pattern.${pattern.patternId}.regions`);
      unique(layout.placements.map((placement) => placement.placementId),
        `pattern.${pattern.patternId}.placements`);
      const placements = new Map(layout.placements.map((placement) => [placement.placementId, placement]));
      const regions = new Map(layout.regions.map((region) => [region.regionId, region]));
      for (const placement of layout.placements) {
        requireThat(regions.has(placement.regionId) && componentIds.has(placement.componentId),
          `pattern.${pattern.patternId}.placements`, "Pattern placement references must resolve.");
      }
      for (const region of layout.regions) {
        requireThat(region.order >= 0 && region.parentRegionId === null ||
          regions.has(region.parentRegionId!), `pattern.${pattern.patternId}.regions`,
        "A pattern region parent must resolve.");
        requireThat(region.order === layout.regions
          .findIndex((item) => item.regionId === region.regionId),
        `pattern.${pattern.patternId}.regions`, "Region order must match array order.");
        for (const placementId of region.componentPlacementIds) {
          requireThat(placements.get(placementId)?.regionId === region.regionId,
            `pattern.${pattern.patternId}.regions`, "Region placement references must resolve.");
        }
      }
      if (layout.form) {
        for (const field of layout.form.fields) {
          requireThat(placements.has(field.placementId), `pattern.${pattern.patternId}.form`,
            "Form field placement must resolve.");
        }
        for (const action of layout.form.actions) {
          requireThat(placements.has(action.placementId), `pattern.${pattern.patternId}.form`,
            "Form action placement must resolve.");
        }
      }
    }
  }
  return patterns;
}

export interface PackCandidateSelectionV2IconCollection {
  assetEvidence: readonly { assetId: string; evidenceId: string }[];
}

function packJsonNodeLimitV1(value: unknown): number {
  const hasDependencies = value !== null && typeof value === "object" && !Array.isArray(value) &&
    Object.hasOwn(value, "dependencies") &&
    Array.isArray((value as { dependencies?: unknown }).dependencies) &&
    (value as { dependencies: unknown[] }).dependencies.length > 0;
  return hasDependencies ? packLimitsIconCollectionV2.jsonNodes : 32_768;
}

function packFormatBranch(
  value: unknown,
  field: "candidate" | "manifest",
): "component-v1" | "icon-collection-v2" | "component-v3" {
  requireThat(value !== null && typeof value === "object" && !Array.isArray(value), field, "A Pack record is required.");
  const record = value as Record<string, unknown>;
  if (record.schemaVersion === 1) {
    assertBoundedJson(value, false, field === "manifest" ? packJsonNodeLimitV1(value) : 32_768);
    requireThat(!Object.hasOwn(record, "kind"), "kind", "Format version 1 does not define a kind.");
    return "component-v1";
  }
  if (record.schemaVersion === 2) {
    requireThat(record.kind === "icon-collection", "kind", "Unsupported Pack kind.");
    assertBoundedJson(
      value,
      false,
      packLimitsIconCollectionV2.jsonNodes,
      packLimitsIconCollectionV2.jsonDepth,
    );
    return "icon-collection-v2";
  }
  if (record.schemaVersion === 3) {
    requireThat(record.kind === "component-pack", "kind", "Unsupported Pack kind.");
    assertBoundedJson(value);
    return "component-v3";
  }
  assertBoundedJson(value);
  throw new PackContractError("schemaVersion", "Unsupported Pack format version.");
}

export function validatePackCandidateOutputV2IconCollection(
  value: unknown, selection: PackCandidateSelectionV2IconCollection,
): PackCandidateOutputV2IconCollection {
  const candidate = parse(
    packCandidateOutputSchemaV2IconCollection,
    value,
    packLimitsIconCollectionV2.jsonNodes,
    packLimitsIconCollectionV2.jsonDepth,
  );
  const assetIds = unique(selection.assetEvidence.map((item) => item.assetId), "selection.assetEvidence.assetId");
  const evidenceIds = unique(selection.assetEvidence.map((item) => item.evidenceId), "selection.assetEvidence.evidenceId");
  links(candidate.selectedAssetIds, assetIds, "selectedAssetIds");
  const evidenceByAsset = new Map(selection.assetEvidence.map((item) => [item.assetId, item.evidenceId]));
  const selectedEvidenceIds = candidate.selectedAssetIds.map((assetId) => evidenceByAsset.get(assetId)!);
  unique(candidate.selectedAssetIds, "selectedAssetIds");
  unique(candidate.selectedEvidenceIds, "selectedEvidenceIds");
  requireThat(candidate.selectedEvidenceIds.length === selectedEvidenceIds.length &&
    selectedEvidenceIds.every((evidenceId) => candidate.selectedEvidenceIds.includes(evidenceId)),
  "selectedEvidenceIds", "Each selected asset must link to its selected evidence.");
  links(candidate.selectedEvidenceIds, evidenceIds, "selectedEvidenceIds");
  return candidate;
}

export function validatePackCandidateOutputForFormat(
  value: unknown,
  selection: PackCandidateSelectionV1 | PackCandidateSelectionV2IconCollection,
): PackCandidateOutputV1 | PackCandidateOutputV2IconCollection | PackCandidateOutputV3ComponentPack {
  const branch = packFormatBranch(value, "candidate");
  if (branch === "component-v1") {
    requireThat(!Object.hasOwn(selection, "assetEvidence"), "selection", "Use the version 1 selection contract.");
    return validatePackCandidateOutput(value, selection as PackCandidateSelectionV1);
  }
  if (branch === "component-v3") {
    requireThat(!Object.hasOwn(selection, "assetEvidence"), "selection", "Use the component selection contract.");
    const candidate = parse(packCandidateOutputSchemaV3ComponentPack, value);
    const { schemaVersion: _schemaVersion, kind: _kind, ...legacyCandidate } = candidate;
    const validated = validatePackCandidateOutput(
      { ...legacyCandidate, schemaVersion: 1 },
      selection as PackCandidateSelectionV1,
    );
    return { ...validated, schemaVersion: 3, kind: "component-pack" };
  }
  requireThat(Object.hasOwn(selection, "assetEvidence"), "selection", "Icon collections require asset-to-evidence links.");
  return validatePackCandidateOutputV2IconCollection(value, selection as PackCandidateSelectionV2IconCollection);
}

export function validatePackBuildResult(value: unknown): PackBuildResultV1 {
  const build = parse(packBuildResultSchemaV1, value);
  if (build.status === "succeeded") {
    validateFileRoles(build.outputs);
    validateMime(build.outputs);
    requireThat(build.outputs.every((f) => ["built-js", "built-css", "source-map"].includes(f.role)), "build.outputs", "Only emitted build files are allowed.");
    requireThat(build.outputs.some((f) => f.role === "built-js"), "build.outputs", "A built JS entry is required.");
    requireThat(build.outputs.reduce((sum, f) => sum + f.byteCount, 0) <= packLimitsV1.outputBytes, "build.outputs", "Output byte limit reached.");
    requireThat(!build.diagnostics.some((d) => d.severity === "error"), "build.diagnostics", "A successful build cannot contain errors.");
  }
  return build;
}

export function validatePackManifest(value: unknown, sha256?: PackSha256V1): PackManifestV1 {
  const manifest = parse(
    packManifestSchemaV1,
    value,
    packJsonNodeLimitV1(value),
    packLimitsV1.jsonDepth + 12,
  );
  validateFileRoles(manifest.files);
  validateMime(manifest.files);
  unique(manifest.compatibility.renderProfiles.map((p) => p.profileId), "compatibility.renderProfiles");
  const refs = unique(manifest.references.map((r) => r.evidenceId), "references.evidenceId");
  const assets = unique(manifest.assets.map((a) => a.assetId), "assets.assetId");
  const dependencies = unique(manifest.dependencies.map((pin) => pin.packId), "dependencies.packId");
  const bundledIcons = manifest.bundledDependencyIcons;
  const inventory = new Map(manifest.files.map((f) => [f.path, f]));
  const bundledIconKeys = unique(bundledIcons.map((icon) => `${icon.packId}\0${icon.iconId}`), "bundledDependencyIcons");
  unique(bundledIcons.map((icon) => icon.assetId), "bundledDependencyIcons.assetId");
  requireThat(!bundledIcons.length || manifest.consumerManifestPath !== undefined,
    "consumerManifestPath", "Bundled dependency icons need a consumer manifest.");
  for (const icon of bundledIcons) {
    requireThat(dependencies.has(icon.packId), "bundledDependencyIcons.packId",
      `Unknown dependency Pack "${icon.packId}".`);
  }
  if (manifest.consumerManifestPath) {
    requireThat(inventory.has(manifest.consumerManifestPath), "consumerManifestPath",
      "The dependency consumer manifest is missing from the package.");
  }
  for (const component of manifest.components) {
    for (const icon of component.dependencies.icons) {
      requireThat(!bundledIcons.length || bundledIconKeys.has(`${icon.packId}\0${icon.iconId}`),
      "components.dependencies.icons", "The dependency icon is not bundled.");
    }
  }
  if (manifest.status === "executable-candidate" && manifest.dependencies.length) {
    requireThat(manifest.consumerManifestPath !== undefined,
      "bundledDependencyIcons", "Resolve every Pack dependency before completing the Pack.");
  }
  validateComponents(manifest.components, manifest.files, refs, assets);
  const build = validatePackBuildResult(manifest.build);
  requireThat(manifest.files.filter((f) => ["built-js", "built-css", "source-map"].includes(f.role)).length === build.outputs.length,
    "build.outputs", "Unbound built files are not allowed.");
  requireThat(build.binding.runtimeManifestHash === manifest.runtimeManifestHash, "runtimeManifestHash", "Build runtime hash mismatch.");
  for (const output of build.outputs) {
    const file = inventory.get(output.path);
    requireThat(file && file.role === output.role && file.mime === output.mime &&
      file.byteCount === output.byteCount && file.sha256 === output.sha256, "build.outputs", `Build inventory mismatch for "${output.path}".`);
  }
  const outputs = new Map(build.outputs.map((f) => [f.path, f]));
  for (const component of manifest.components) {
    requireThat(component.sourceHash === inventory.get(component.sourceEntry)?.sha256,
      "components.sourceHash", `Source hash mismatch for "${component.sourceEntry}".`);
    if (build.status === "succeeded") {
      requireThat(component.builtEntry !== null && outputs.get(component.builtEntry)?.role === "built-js" &&
        component.buildHash === build.buildHash, "components.builtEntry", "A current hashed built entry is required.");
    } else requireThat(component.builtEntry === null && component.buildHash === null, "components.builtEntry", "An unbuilt draft cannot claim a built entry.");
  }
  for (const receipt of manifest.references) {
    validateReceiptMetadata(receipt);
    const file = inventory.get(receipt.filePath);
    requireThat(file && file.sha256 === receipt.sha256 && file.byteCount === receipt.byteCount, "references.filePath", "Receipt file integrity mismatch.");
  }
  const receiptByEvidenceId = new Map(manifest.references.map((receipt) => [receipt.evidenceId, receipt]));
  const assetById = new Map(manifest.assets.map((asset) => [asset.assetId, asset]));
  for (const asset of manifest.assets) {
    const receipt = receiptByEvidenceId.get(asset.evidenceId);
    requireThat(receipt && receipt.assetId === asset.assetId && receipt.supplyPurposes.includes("pack-asset"), "assets.evidenceId", "An asset receipt is required.");
    requireThat(["font", "icon-original", "icon-transformed", "capture"].includes(inventory.get(asset.filePath)?.role ?? ""),
      "assets.filePath", "A declared packaged asset file is required.");
  }
  for (const icon of bundledIcons) {
    const file = inventory.get(icon.filePath);
    const original = inventory.get(icon.originalFilePath);
    requireThat(file && ["icon-original", "icon-transformed"].includes(file.role) &&
      original?.role === "icon-original", "bundledDependencyIcons.filePath",
    "A bundled dependency icon needs packaged and original files.");
    const asset = assetById.get(icon.assetId);
    requireThat(asset !== undefined && asset.filePath === icon.filePath, "bundledDependencyIcons.assetId",
    "A bundled dependency icon needs one matching packaged asset.");
    const receipt = receiptByEvidenceId.get(icon.sourceEvidenceId);
    requireThat(receipt !== undefined && receipt.filePath === icon.originalFilePath &&
      receipt.assetId === icon.assetId &&
      (!sha256 || icon.sourceReceiptHash === sha256(
        new TextEncoder().encode(JSON.stringify(receipt)))),
    "bundledDependencyIcons.sourceEvidenceId", "A bundled dependency icon needs its source receipt.");
  }
  unique(manifest.validation.map((r) => r.validationId), "validation.validationId");
  unique(manifest.validation.map((r) => r.check), "validation.check");
  requireThat(packValidationChecksV1.every((check) => manifest.validation.some((record) => record.check === check)),
    "validation.check", "Each required check needs an explicit result, including blocked or not-run results.");
  const expectedHashes = sha256 ? computePackValidationInputHashesV1(manifest, sha256) : null;
  for (const record of manifest.validation) {
    links(record.evidencePaths, new Set(inventory.keys()), "validation.evidencePaths");
    if (record.status !== "passing") requireThat(record.reason !== null, "validation.reason", "An incomplete or failed check needs a reason.");
    else {
      requireThat(record.reason === null, "validation.reason", "A passing check cannot have a blocking reason.");
      if (["fidelity", "isolation", "evidence", "controls"].includes(record.check)) {
        requireThat(record.evidencePaths.length > 0, "validation.evidencePaths", "Measured evidence is required.");
      }
      if (record.check === "fidelity") {
        requireThat(record.fidelityThreshold !== null && record.scope === "product-capture",
          "validation.fidelityThreshold", "A fidelity threshold and product evidence are required.");
        requireThat(record.fidelityPolicy === undefined ||
          (record.fidelityPolicy.policyVersion === "1.0.0" &&
          record.fidelityPolicy.maxDifferingPixelRatio === record.fidelityThreshold &&
          record.fidelityPolicy.maxPositionOrSizeDeltaCssPixels === 4),
          "validation.fidelityPolicy", "The saved fidelity policy is missing or inconsistent.");
      }
      if (record.check === "isolation") requireThat(record.scope === "native", "validation.scope", "Offline schemas do not prove isolation.");
      if (record.check === "evidence") requireThat(manifest.productBuild.status === "captured" && manifest.references.length > 0 &&
        manifest.components.every((c) => c.evidenceIds.length > 0) && manifest.references.every(isAcceptedPackEvidenceReview), "validation.evidence", "Required reviewed evidence is missing.");
      if (record.check === "build") requireThat(build.status === "succeeded", "validation.build", "An unbuilt draft cannot pass build validation.");
    }
    requireThat(record.inputHashes.runtime === manifest.runtimeManifestHash, "validation.inputHashes.runtime", "Stale runtime validation.");
    requireThat(record.inputHashes.source === build.binding.sourceHash, "validation.inputHashes.source", "Stale source validation.");
    if (record.status === "passing" && expectedHashes && record.check !== "rights" &&
        (manifest.status === "executable-candidate" ||
        record.inputHashes.candidate !== undefined || record.inputHashes.rights !== undefined ||
        record.inputHashes.build !== undefined)) {
      const staleFields = Object.keys(expectedHashes)
        .filter((key) => record.inputHashes[key as keyof PackValidationInputHashesV1] !==
          expectedHashes[key as keyof PackValidationInputHashesV1]);
      requireThat(staleFields.length === 0, "validation.inputHashes",
        `Pack validation results are stale: ${staleFields.join(", ")}.`);
    }
  }
  if (manifest.status === "executable-candidate") {
    requireThat(build.status === "succeeded", "status", "Executable candidates require a successful build.");
    requireThat(manifest.productBuild.status === "captured" &&
      manifest.components.every((c) => c.evidenceIds.length > 0) &&
      manifest.references.every(isAcceptedPackEvidenceReview) &&
      manifest.validation.filter((record) => record.check !== "rights").every((record) => record.status === "passing") &&
      manifest.validation.filter((record) => record.check !== "rights").every((record) => record.inputHashes.candidate &&
        record.inputHashes.build), "status", "Every current evidence, rights, build, fidelity, and isolation check must pass.");
  }
  const packageBytes = manifest.files.reduce((sum, file) => sum + file.byteCount, 0);
  requireThat(packageBytes <= packLimitsDependencyV1.packageBytes, "files", "Pack package byte limit reached.");
  return manifest;
}

export function validatePackManifestV2IconCollection(
  value: unknown, sha256?: PackSha256V1,
): PackManifestV2IconCollection {
  const manifest = parse(
    packManifestSchemaV2IconCollection,
    value,
    packLimitsIconCollectionV2.jsonNodes,
    packLimitsIconCollectionV2.jsonDepth,
  );
  validateFileRoles(manifest.files);
  validateMime(manifest.files);
  const aggregateBytes = manifest.files.reduce((sum, file) => sum + file.byteCount, 0);
  requireThat(aggregateBytes <= packLimitsIconCollectionV2.aggregateBytes, "files", "Icon collection aggregate byte limit reached.");
  unique(manifest.assets.map((asset) => asset.assetId), "assets.assetId");
  unique(manifest.assets.map((asset) => asset.evidenceId), "assets.evidenceId");
  unique(manifest.references.map((receipt) => receipt.evidenceId), "references.evidenceId");
  requireThat(manifest.references.length === manifest.assets.length, "references", "Each icon asset needs exactly one evidence receipt.");

  const inventory = new Map(manifest.files.map((file) => [file.path, file]));
  const linkedOriginals = new Set<string>();
  const linkedPackagedFiles = new Set<string>();
  const draftLocalReview = manifest.status === "draft";
  for (const receipt of manifest.references) {
    validateReceiptMetadata(receipt, draftLocalReview);
    requireThat(receipt.assetId !== null && receipt.representation === "icon" &&
      (receipt.schemaVersion === 2 || receipt.renderProfile === null),
      "references", "An icon receipt with no screen profile is required.");
    requireThat(receipt.review !== "rejected" && receipt.review !== "auto-masked" &&
      receipt.provenance?.kind !== "synthetic-browser-fixture",
      "references.review", "Synthetic or rejected evidence cannot supply an original icon.");
    if (receipt.schemaVersion === 2) {
      requireThat(["source-file", "shared-browser"].includes(receipt.provenance.kind),
        "references.provenance", "Icon evidence needs source revision provenance.");
    }
    const original = inventory.get(receipt.filePath);
    requireThat(original?.role === "icon-original" && original.sha256 === receipt.sha256 &&
      original.byteCount === receipt.byteCount, "references.filePath", "Original icon bytes must match their evidence receipt.");
    linkedOriginals.add(receipt.filePath);
  }

  const receiptByEvidenceId = new Map(manifest.references.map((item) => [item.evidenceId, item]));
  for (const asset of manifest.assets) {
    const receipt = receiptByEvidenceId.get(asset.evidenceId);
    requireThat(receipt?.assetId === asset.assetId && hasAssetPurpose(receipt, draftLocalReview),
      "assets.evidenceId", "The selected icon must link to its Pack-asset receipt.");
    const original = inventory.get(receipt.filePath)!;
    const packaged = inventory.get(asset.filePath);
    requireThat(packaged && (packaged.role === "icon-original" || packaged.role === "icon-transformed"),
      "assets.filePath", "A packaged icon file is required.");
    if (original.mime === "image/svg+xml") {
      requireThat(packaged.role === "icon-transformed" && asset.filePath !== receipt.filePath,
        "assets.filePath", "An SVG original must link to its transformed packaged icon.");
    } else {
      requireThat(packaged.role === "icon-original" && asset.filePath === receipt.filePath,
        "assets.filePath", "A raster icon must use its original packaged file.");
    }
    linkedPackagedFiles.add(asset.filePath);
  }
  for (const file of manifest.files) {
    if (file.role === "icon-original") requireThat(linkedOriginals.has(file.path), "files.path", "Unlinked original icon file.");
    if (file.role === "icon-transformed") requireThat(linkedPackagedFiles.has(file.path), "files.path", "Unlinked transformed icon file.");
  }
  unique(manifest.validation.map((record) => record.validationId), "validation.validationId");
  unique(manifest.validation.map((record) => record.check), "validation.check");
  requireThat(packIconCollectionValidationChecksV2.every((check) =>
    manifest.validation.some((record) => record.check === check)),
  "validation.check", "Each required icon-collection check needs an explicit result.");
  for (const record of manifest.validation) {
    links(record.evidencePaths, new Set(inventory.keys()), "validation.evidencePaths");
    requireThat(record.input.transformVersion === manifest.transformVersion &&
      record.input.assetVerifierCompatibility === manifest.assetVerifierCompatibility,
    "validation.input", "Validation used a different transform or asset verifier.");
    if (sha256 && record.check !== "rights") {
      requireThat(equalJson(record.input, computePackIconCollectionValidationBindingV2(manifest, sha256)),
        "validation.input", "Validation input hashes are stale.");
    }
    if (record.status === "passing") {
      requireThat(record.reason === null, "validation.reason", "A passing check cannot have a blocking reason.");
      const evidencePathSet = new Set(record.evidencePaths);
      if (record.check === "asset-safety" || record.check === "icon-identity") {
        requireThat(record.evidencePaths.some((path) => inventory.get(path)?.role === "test-evidence"),
          "validation.evidencePaths", "Asset safety and identity checks need test evidence.");
      }
      if (record.check === "source-evidence") {
        requireThat(manifest.references.every((receipt) =>
          hasSourceRevisionBinding(receipt) && evidencePathSet.has(receipt.filePath)),
        "validation.source-evidence", "Current source bytes and revision evidence are required.");
      }
    } else {
      requireThat(record.reason !== null, "validation.reason", "An incomplete or failed check needs a reason.");
    }
  }
  if (manifest.status === "validated-candidate") {
    requireThat(sha256 !== undefined, "validation.input", "A hash verifier is required for validated candidates.");
    requireThat(manifest.validation.filter((record) => record.check !== "rights")
      .every((record) => record.status === "passing"),
      "validation", "A validated candidate requires every applicable check to pass.");
    requireThat(manifest.references.every((receipt) => hasSourceRevisionBinding(receipt)),
    "status", "A validated candidate requires current source evidence.");
  }
  return manifest;
}

export function validatePackManifestV3ComponentPack(
  value: unknown,
  sha256?: PackSha256V1,
): PackManifestV3ComponentPack {
  const manifest = parse(
    packManifestSchemaV3ComponentPack,
    value,
    packJsonNodeLimitV1(value),
    packLimitsV1.jsonDepth + 12,
  );
  validateFileRoles(manifest.files);
  validateMime(manifest.files);
  requireThat(!packInventoryContainsCapturePixels(manifest.files), "files",
    "Format 3 package inventories cannot contain capture pixels.");
  unique(manifest.compatibility.renderProfiles.map((profile) => profile.profileId),
    "compatibility.renderProfiles");
  const refs = unique(manifest.references.map((receipt) => receipt.evidenceId), "references.evidenceId");
  const assets = unique(manifest.assets.map((asset) => asset.assetId), "assets.assetId");
  const dependencies = unique(manifest.dependencies.map((pin) => pin.packId), "dependencies.packId");
  const inventory = new Map(manifest.files.map((file) => [file.path, file]));
  const bundledIcons = manifest.bundledDependencyIcons;
  const bundledIconKeys = unique(
    bundledIcons.map((icon) => `${icon.packId}\0${icon.iconId}`),
    "bundledDependencyIcons",
  );
  requireThat(!bundledIcons.length || manifest.consumerManifestPath !== undefined,
    "consumerManifestPath", "Bundled dependency icons need a consumer manifest.");
  for (const icon of bundledIcons) {
    requireThat(dependencies.has(icon.packId), "bundledDependencyIcons.packId",
      `Unknown dependency Pack "${icon.packId}".`);
  }
  if (manifest.consumerManifestPath) {
    requireThat(inventory.has(manifest.consumerManifestPath), "consumerManifestPath",
      "The dependency consumer manifest is missing from the package.");
  }
  for (const component of manifest.components) {
    for (const icon of component.dependencies.icons) {
      requireThat(!bundledIcons.length || bundledIconKeys.has(`${icon.packId}\0${icon.iconId}`),
        "components.dependencies.icons", "The dependency icon is not bundled.");
    }
  }
  if (manifest.status === "executable-candidate" && manifest.dependencies.length) {
    requireThat(manifest.consumerManifestPath !== undefined,
      "bundledDependencyIcons", "Resolve every Pack dependency before completing the Pack.");
  }
  validateComponents(manifest.components, manifest.files, refs, assets);
  const build = validatePackBuildResult(manifest.build);
  requireThat(build.binding.runtimeManifestHash === manifest.runtimeManifestHash,
    "runtimeManifestHash", "Build runtime hash mismatch.");
  const outputs = new Map(build.outputs.map((file) => [file.path, file]));
  for (const output of build.outputs) {
    const file = inventory.get(output.path);
    requireThat(file && file.role === output.role && file.mime === output.mime &&
      file.byteCount === output.byteCount && file.sha256 === output.sha256,
    "build.outputs", `Build inventory mismatch for "${output.path}".`);
  }
  for (const component of manifest.components) {
    requireThat(component.sourceHash === inventory.get(component.sourceEntry)?.sha256,
      "components.sourceHash", `Source hash mismatch for "${component.sourceEntry}".`);
    if (build.status === "succeeded") {
      requireThat(component.builtEntry !== null && outputs.get(component.builtEntry)?.role === "built-js" &&
        component.buildHash === build.buildHash,
      "components.builtEntry", "A current hashed built entry is required.");
    } else {
      requireThat(component.builtEntry === null && component.buildHash === null,
        "components.builtEntry", "An unbuilt draft cannot claim a built entry.");
    }
  }
  for (const receipt of manifest.references) {
    validateReceiptMetadata(receipt);
    if ("filePath" in receipt) {
      requireThat(receipt.representation !== "screenshot",
        "references.filePath", "Format 3 screenshot evidence must use pathless metadata.");
      const file = inventory.get(receipt.filePath);
      requireThat(file && file.sha256 === receipt.sha256 && file.byteCount === receipt.byteCount,
        "references.filePath", "Receipt file integrity mismatch.");
    }
  }
  const receiptByEvidenceId = new Map(manifest.references.map((receipt) => [receipt.evidenceId, receipt]));
  for (const asset of manifest.assets) {
    const receipt = receiptByEvidenceId.get(asset.evidenceId);
    const bundledIcon = bundledIcons.find((icon) =>
      icon.assetId === asset.assetId &&
      icon.filePath === asset.filePath &&
      icon.sourceEvidenceId === asset.evidenceId);
    requireThat(receipt && "filePath" in receipt && receipt.assetId === asset.assetId &&
      receipt.supplyPurposes.includes("pack-asset") &&
      (receipt.filePath === asset.filePath ||
        (bundledIcon !== undefined && receipt.filePath === bundledIcon.originalFilePath)),
    "assets.evidenceId", "An asset receipt is required.");
    requireThat(["font", "icon-original", "icon-transformed"].includes(inventory.get(asset.filePath)?.role ?? ""),
      "assets.filePath", "A declared reusable asset file is required.");
  }
  for (const icon of bundledIcons) {
    const receipt = receiptByEvidenceId.get(icon.sourceEvidenceId);
    requireThat(receipt && "filePath" in receipt &&
      receipt.filePath === icon.originalFilePath && receipt.assetId === icon.assetId &&
      (!sha256 || icon.sourceReceiptHash === sha256(utf8(JSON.stringify(receipt)))),
    "bundledDependencyIcons.sourceEvidenceId", "A bundled dependency icon needs its source receipt.");
    requireThat(inventory.has(icon.filePath) && inventory.has(icon.originalFilePath),
      "bundledDependencyIcons.filePath", "Bundled dependency icon files are required.");
  }
  unique(manifest.validation.map((record) => record.validationId), "validation.validationId");
  unique(manifest.validation.map((record) => record.check), "validation.check");
  requireThat(packValidationChecksV1.every((check) =>
    manifest.validation.some((record) => record.check === check)),
  "validation.check", "Each required check needs an explicit result.");
  for (const record of manifest.validation) {
    links(record.evidencePaths, new Set(inventory.keys()), "validation.evidencePaths");
    requireThat(record.status === "passing" ? record.reason === null : record.reason !== null,
      "validation.reason", "A passing check cannot have a reason; an incomplete check needs one.");
    requireThat(record.inputHashes.runtime === manifest.runtimeManifestHash,
      "validation.inputHashes.runtime", "Stale runtime validation.");
    requireThat(record.inputHashes.source === build.binding.sourceHash,
      "validation.inputHashes.source", "Stale source validation.");
  }
  if (manifest.status === "executable-candidate") {
    requireThat(build.status === "succeeded", "status", "Executable candidates require a successful build.");
    requireThat(manifest.validation.filter((record) => record.check !== "rights")
      .every((record) => record.status === "passing"),
    "status", "Every current Pack check must pass.");
  }
  requireThat(manifest.files.reduce((sum, file) => sum + file.byteCount, 0) <=
    packLimitsDependencyV1.packageBytes, "files", "Pack package byte limit reached.");
  return manifest;
}

function hasSourceRevisionBinding(receipt: PackIconCollectionEvidenceReceiptV2): boolean {
  return receipt.schemaVersion === 1
    ? Number.isSafeInteger(receipt.sourceRevision) && receipt.sourceRevision >= 0
    : receipt.provenance.sourceRevisionHash.length > 0;
}

export function validatePackManifestForFormat(value: unknown, sha256?: PackSha256V1): PackManifest {
  const branch = packFormatBranch(value, "manifest");
  if (branch === "component-v1") return validatePackManifest(value, sha256);
  if (branch === "component-v3") return validatePackManifestV3ComponentPack(value, sha256);
  return validatePackManifestV2IconCollection(value, sha256);
}

export interface PackValidationApplicability {
  check: string;
  applicability: "required" | "not-applicable";
  reason: string | null;
}

const iconCollectionNotApplicableChecksV2 = [
  ["component-build", "Icon collections contain no component source."],
  ["controls", "Icon collections contain no components or controls."],
  ["runtime", "Icon collections have no React or control runtime."],
  ["style", "Icon collections have no screen styles to validate."],
  ["image-diff", "Icon collections have no screen captures for image comparison."],
  ["generated-code-isolation", "Icon collections contain no generated code to isolate."],
] as const;

export function getPackValidationApplicability(value: unknown): PackValidationApplicability[] {
  const branch = packFormatBranch(value, "manifest");
  if (branch === "component-v1") {
    parse(
      packManifestSchemaV1,
      value,
      packJsonNodeLimitV1(value),
      packLimitsV1.jsonDepth + 12,
    );
    return packValidationChecksV1.map((check) => ({ check, applicability: "required", reason: null }));
  }
  if (branch === "component-v3") {
    parse(packManifestSchemaV3ComponentPack, value, packJsonNodeLimitV1(value), packLimitsV1.jsonDepth + 12);
    return packValidationChecksV1.map((check) => ({ check, applicability: "required", reason: null }));
  }
  parse(
    packManifestSchemaV2IconCollection,
    value,
    packLimitsIconCollectionV2.jsonNodes,
    packLimitsIconCollectionV2.jsonDepth,
  );
  return [
    ...packIconCollectionValidationChecksV2.map((check) => ({ check, applicability: "required" as const, reason: null })),
    ...iconCollectionNotApplicableChecksV2.map(([check, reason]) => ({ check, applicability: "not-applicable" as const, reason })),
  ];
}

export function parsePackManifestYamlForFormat(source: string, sha256?: PackSha256V1): PackManifest {
  const bytes = utf8(source).byteLength;
  requireThat(bytes <= packLimitsIconCollectionV2.manifestBytes, "manifest", "Manifest byte limit reached.");
  const value = parsePlainYaml(source);
  if (typeof value !== "object" || value === null ||
      (value as { kind?: unknown }).kind !== "icon-collection") {
    requireThat(bytes <= packLimitsDependencyV1.manifestBytes, "manifest", "Manifest byte limit reached.");
  }
  return validatePackManifestForFormat(value, sha256);
}

export function stringifyPackManifestYamlForFormat(manifest: PackManifest, sha256?: PackSha256V1): string {
  return stringify(validatePackManifestForFormat(manifest, sha256), { indent: 2, lineWidth: 0, aliasDuplicateObjects: false });
}

export function parsePackManifestYaml(source: string, sha256?: PackSha256V1): PackManifestV1 {
  requireThat(utf8(source).byteLength <= packLimitsDependencyV1.manifestBytes, "manifest", "Manifest byte limit reached.");
  return validatePackManifest(parsePlainYaml(source), sha256);
}
export function stringifyPackManifestYaml(manifest: PackManifestV1 | PackManifestV3ComponentPack, sha256?: PackSha256V1): string {
  const plain = JSON.parse(JSON.stringify(manifest));
  return stringify(validatePackManifestForFormat(plain, sha256), { indent: 2, lineWidth: 0 });
}

// Main supplies SHA-256; shared validation never imports host APIs or reads files.
export type PackSha256V1 = (bytes: Uint8Array) => string;

export function computePackValidationInputHashesV1(
  manifest: Pick<PackManifestV1 | PackManifestV3ComponentPack,
    "components" | "files" | "references" | "compatibility" | "runtimeManifestHash" | "build"> &
    Partial<Pick<PackManifestV1, "dependencies">>,
  sha256: PackSha256V1,
): PackValidationInputHashesV1 {
  const inventory = new Map(manifest.files.map((file) => [file.path, file]));
  const digest = (value: unknown) => sha256(utf8(JSON.stringify(value)));
  return {
    candidate: manifest.build.binding.candidateHash,
    source: digest(manifest.components.map((component) => [
      component.componentId, inventory.get(component.sourceEntry)?.sha256,
    ])),
    controls: digest(manifest.components.map((component) => [component.componentId, component.controls])),
    references: digest(manifest.references),
    profile: digest(manifest.compatibility),
    runtime: manifest.runtimeManifestHash,
    rights: digest([]),
    build: manifest.build.status === "succeeded"
      ? manifest.build.buildHash
      : digest({
        schemaVersion: manifest.build.schemaVersion,
        binding: manifest.build.binding,
        runtime: manifest.build.runtime,
        options: manifest.build.options,
        diagnostics: manifest.build.diagnostics,
        status: manifest.build.status,
        outputs: manifest.build.outputs,
        reason: manifest.build.reason,
      }),
  };
}

export function packEvidenceGapsV1(
  manifest: Pick<PackManifestV1 | PackManifestV3ComponentPack,
    "productBuild" | "components" | "references" | "compatibility">,
): string[] {
  const gaps: string[] = [];
  if (manifest.references.length === 0) {
    return manifest.components.map((component) =>
      `Link reviewed product evidence to component "${component.componentId}".`);
  }
  const build = manifest.productBuild.status === "captured" ? manifest.productBuild.value : null;
  const fingerprint = manifest.productBuild.status === "captured" && manifest.productBuild.kind === "fingerprint";
  const productReceipts = manifest.references.filter((receipt) =>
    ["screenshot", "dom", "styles"].includes(receipt.representation) && receipt.renderProfile !== null);
  const publicOrigins = productReceipts
    .map((receipt) => publicReceiptOrigin(receipt))
    .filter((origin): origin is string => origin !== null);
  const originMismatch = publicOrigins.length > 0 &&
    (publicOrigins[0] === "" || publicOrigins.some((origin) => origin !== publicOrigins[0]));
  if (!build || build === "Product build not recorded." || !productReceipts.length ||
      (fingerprint ? productReceipts.some((receipt) =>
        receipt.captureIdentity?.digest !== build ||
        receipt.captureIdentity.sessionId !== (manifest.productBuild.status === "captured" ? manifest.productBuild.sessionId : undefined) ||
        (receipt.productBuild.trim() && receipt.productBuild !== "Product build not recorded.")) :
        productReceipts.some((receipt) => receipt.captureIdentity !== undefined || receipt.productBuild.trim() !== build)) ||
      originMismatch) {
    gaps.push("Capture product evidence with one recorded product build.");
  }
  if (manifest.references.some((receipt) => !isAcceptedPackEvidenceReview(receipt))) {
    gaps.push("Review every selected product evidence receipt.");
  }
  for (const component of manifest.components.filter((component) => component.evidenceIds.length === 0)) {
    gaps.push(`Link reviewed product evidence to component "${component.componentId}".`);
  }
  for (const profile of manifest.compatibility.renderProfiles) {
    const matching = manifest.references.filter((receipt) => isAcceptedPackEvidenceReview(receipt) &&
      receipt.provenance?.kind === "public-web" &&
      (fingerprint ? receipt.captureIdentity?.digest === build : receipt.productBuild.trim() === build) &&
      receipt.renderProfile !== null && equalJson(receipt.renderProfile, profile));
    const groups = new Map<string, typeof matching>();
    for (const receipt of matching) {
      if (!receipt.groupId) continue;
      const list = groups.get(receipt.groupId) ?? [];
      list.push(receipt);
      groups.set(receipt.groupId, list);
    }
    const completeGroup = [...groups.entries()].some(([key, items]) => {
      const screenshot = items.find((receipt) => receipt.representation === "screenshot");
      const dom = items.find((receipt) => receipt.representation === "dom");
      const styles = items.find((receipt) => receipt.representation === "styles");
      if (!screenshot || !dom || !styles) return false;
      return key === screenshot.evidenceId &&
        items.length === 3 &&
        dom.sourceId === screenshot.sourceId && styles.sourceId === screenshot.sourceId &&
        dom.captureRevision === screenshot.captureRevision && styles.captureRevision === screenshot.captureRevision &&
        dom.capturedAt === screenshot.capturedAt && styles.capturedAt === screenshot.capturedAt &&
        dom.locator.kind === screenshot.locator.kind && dom.locator.value === screenshot.locator.value &&
        styles.locator.kind === screenshot.locator.kind && styles.locator.value === screenshot.locator.value;
    });
    if (!completeGroup) {
      for (const representation of ["screenshot", "dom", "styles"] as const) {
        if (!matching.some((receipt) => receipt.representation === representation)) {
          gaps.push(`Capture reviewed ${representation} evidence for profile "${profile.profileId}".`);
        }
      }
      if (matching.some((receipt) => receipt.representation === "screenshot") &&
          matching.some((receipt) => receipt.representation === "dom") &&
          matching.some((receipt) => receipt.representation === "styles")) {
        gaps.push(`Capture a complete reviewed group for profile "${profile.profileId}".`);
      }
    }
  }
  return gaps;
}

function validatePackValidationArtifacts(
  manifest: PackManifestV1 | PackManifestV3ComponentPack,
  suppliedFiles: readonly PackSuppliedFileV1[],
  sha256: PackSha256V1,
): void {
  const requireReports = manifest.status === "executable-candidate";
  const files = new Map(suppliedFiles.map((file) => [file.path, file.bytes]));
  const inventory = new Map(manifest.files.map((file) => [file.path, file]));
  for (const record of manifest.validation) {
    const reportPath = `checks/${record.check}.json`;
    const reportBytes = files.get(reportPath);
    const reportFile = inventory.get(reportPath);
    if (!reportBytes || !reportFile) {
      const needsReport = requireReports ||
        (record.status === "passing" && !["schema", "build"].includes(record.check));
      requireThat(!needsReport, `validation.${record.check}`, "A current check report is required.");
      continue;
    }
    requireThat(reportBytes && reportFile?.role === "test-evidence" &&
      reportFile.mime === "application/json" && reportFile.byteCount === reportBytes.byteLength &&
      reportFile.sha256 === sha256(reportBytes), `validation.${record.check}`, "A current check report is required.");
    let value: unknown;
    try { value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(reportBytes)); }
    catch { throw new PackContractError(`validation.${record.check}`, "The check report is not valid UTF-8 JSON."); }
    const artifact = parse(packValidationArtifactSchemaV1, value);
    requireThat(artifact.validationId === record.validationId && artifact.check === record.check &&
      artifact.testId === record.testId && artifact.testVersion === record.testVersion &&
      artifact.status === record.status && equalJson(artifact.inputHashes, record.inputHashes) &&
      artifact.scope === record.scope && artifact.fidelityThreshold === record.fidelityThreshold &&
      equalJson(artifact.fidelityPolicy, record.fidelityPolicy) &&
      artifact.reason === record.reason, `validation.${record.check}`, "The check report does not match its validation record.");
    requireThat(equalJson(record.evidencePaths, [
      ...artifact.evidence.map((item) => item.path),
      reportPath,
    ]), `validation.${record.check}`, "The check evidence inventory does not match its report.");
    for (const evidence of artifact.evidence) {
      const bytes = files.get(evidence.path);
      const file = inventory.get(evidence.path);
      requireThat(bytes && file?.role === evidence.role && file.mime === evidence.mime &&
        file.byteCount === evidence.byteCount && file.sha256 === evidence.sha256 &&
        bytes.byteLength === evidence.byteCount && sha256(bytes) === evidence.sha256,
      `validation.${record.check}`, "A check evidence file is missing or changed.");
    }
    if (manifest.schemaVersion === 1 &&
        record.check === "fidelity" && record.status === "passing") {
      requireThat(artifact.evidence.filter((item) => item.mime === "image/png").length >= 2 &&
        artifact.details !== null && typeof artifact.details === "object" && !Array.isArray(artifact.details) &&
        "profileIds" in artifact.details &&
        equalJson(artifact.details.profileIds, manifest.compatibility.renderProfiles.map((profile) => profile.profileId)),
      "validation.fidelity", "Fidelity evidence must include image comparisons for every supported profile.");
    }
    if (record.check === "controls" && record.status === "passing") {
      const expected = runPackControlChecksV1(manifest.components);
      requireThat(expected.status === "passing" && artifact.details !== null &&
        typeof artifact.details === "object" && !Array.isArray(artifact.details) &&
        "controls" in artifact.details && equalJson(artifact.details.controls, expected.results),
      "validation.controls", "The controls report must match the current declared control checks.");
    }
    if (record.check === "evidence" && record.status === "passing") {
      const expectedProfiles = manifest.compatibility.renderProfiles.map((profile) => profile.profileId);
      const capturedProfiles = manifest.references
        .filter((receipt) => receipt.representation === "screenshot" && receipt.renderProfile !== null &&
          isAcceptedPackEvidenceReview(receipt) && receipt.provenance?.kind === "public-web")
        .map((receipt) => receipt.renderProfile!.profileId);
      requireThat(packEvidenceGapsV1(manifest).length === 0 &&
        expectedProfiles.every((profileId) => capturedProfiles.includes(profileId)) &&
        artifact.details !== null && typeof artifact.details === "object" && !Array.isArray(artifact.details) &&
        "profileIds" in artifact.details && equalJson(artifact.details.profileIds, expectedProfiles) &&
        "capturedProfileIds" in artifact.details &&
        equalJson(artifact.details.capturedProfileIds, [...new Set(capturedProfiles)]),
      "validation.evidence", "Evidence must include a current product build and reviewed product screenshots for every profile.");
    }
    if (record.check === "isolation") {
      if (record.status === "passing") {
        requireThat(artifact.scope === "native" &&
          (artifact.effectiveMode === "sandboxed" || artifact.effectiveMode === "split-sandboxed") &&
          artifact.evidence.some((item) => item.role === "test-evidence"),
        "validation.isolation", "An isolated native acceptance run is required.");
      }
    } else {
      requireThat(artifact.effectiveMode === null, `validation.${record.check}`, "Only an isolation report can record a preview mode.");
    }
  }
  for (const file of manifest.files.filter((item) => item.role === "test-evidence")) {
    requireThat(manifest.validation.some((record) => record.evidencePaths.includes(file.path)),
      "validation.evidencePaths", "A test evidence file is not linked to a check.");
  }
}

export function computePackIconCollectionValidationBindingV2(
  manifest: PackManifestV2IconCollection, sha256: PackSha256V1,
): PackManifestV2IconCollection["validation"][number]["input"] {
  const files = [...manifest.files].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
    .map((file) => [file.path, file.role, file.mime, file.byteCount, file.sha256]);
  const assets = [...manifest.assets].sort((a, b) => a.assetId < b.assetId ? -1 : a.assetId > b.assetId ? 1 : 0)
    .map((asset) => [
      asset.assetId,
      asset.filePath,
      asset.evidenceId,
      asset.name ?? null,
      asset.category ?? null,
      asset.keywords ?? [],
      asset.sourceName ?? null,
      asset.sourceUrl ?? null,
    ]);
  const references = [...manifest.references].sort((a, b) => a.evidenceId < b.evidenceId ? -1 : a.evidenceId > b.evidenceId ? 1 : 0);
  const originals = references.map((receipt) => [
    receipt.assetId, receipt.evidenceId, receipt.filePath, receipt.byteCount, receipt.sha256,
    receipt.sourceId,
    receipt.schemaVersion === 1
      ? [receipt.sourceRevision]
      : receipt.provenance.sourceRevisionHash,
    receipt.locator,
  ]);
  const evidenceRights = [
    references.map((receipt) => [receipt.evidenceId, receipt.review, receipt.supplyPurposes]),
  ];
  return {
    assetInventory: sha256(utf8(JSON.stringify([files, assets]))),
    originals: sha256(utf8(JSON.stringify(originals))),
    evidenceRights: sha256(utf8(JSON.stringify(evidenceRights))),
    transformVersion: manifest.transformVersion,
    assetVerifierCompatibility: manifest.assetVerifierCompatibility,
  };
}
export function computePackCandidateHash(candidate: PackCandidateOutputV1, sha256: PackSha256V1): string {
  return sha256(utf8(JSON.stringify(parse(packCandidateOutputSchemaV1, candidate))));
}
export function computePackContentHash(
  manifestBytes: Uint8Array, files: readonly Pick<PackFileV1, "path" | "byteCount" | "sha256">[], sha256: PackSha256V1,
): string {
  const tuples = [...files].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
    .map((f) => [f.path, f.byteCount, f.sha256]);
  let version = 1;
  const manifest = parsePlainYaml(new TextDecoder("utf-8", { fatal: true }).decode(manifestBytes));
  if (typeof manifest === "object" && manifest !== null &&
      (manifest as { schemaVersion?: unknown }).schemaVersion === 3) version = 3;
  return sha256(utf8(JSON.stringify([version, sha256(manifestBytes), tuples])));
}
export function computePackContentHashV2IconCollection(
  manifestBytes: Uint8Array, files: readonly PackFileV1[], sha256: PackSha256V1,
): string {
  const tuples = [...files].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
    .map((f) => [f.path, f.byteCount, f.sha256]);
  return sha256(utf8(JSON.stringify([2, sha256(manifestBytes), tuples])));
}
export function computePackContentHashV3ComponentPack(
  manifestBytes: Uint8Array, files: readonly PackFileV1[], sha256: PackSha256V1,
): string {
  const tuples = [...files].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
    .map((file) => [file.path, file.byteCount, file.sha256]);
  return sha256(utf8(JSON.stringify([3, sha256(manifestBytes), tuples])));
}

interface PackSemverParts {
  major: bigint;
  minor: bigint;
  patch: bigint;
  prerelease: string[] | null;
}

function packSemverParts(value: string): PackSemverParts {
  requireThat(packVersionSchema.safeParse(value).success, "identity.version", "A semantic version is required.");
  const withoutBuild = value.split("+", 1)[0]!;
  const prereleaseIndex = withoutBuild.indexOf("-");
  const core = prereleaseIndex < 0 ? withoutBuild : withoutBuild.slice(0, prereleaseIndex);
  const [major, minor, patch] = core.split(".");
  return {
    major: BigInt(major!),
    minor: BigInt(minor!),
    patch: BigInt(patch!),
    prerelease: prereleaseIndex < 0 ? null : withoutBuild.slice(prereleaseIndex + 1).split("."),
  };
}

function comparePrerelease(left: string[] | null, right: string[] | null): number {
  if (left === null) return right === null ? 0 : 1;
  if (right === null) return -1;
  for (let index = 0; index < Math.min(left.length, right.length); index++) {
    const a = left[index]!;
    const b = right[index]!;
    const aNumeric = /^\d+$/u.test(a);
    const bNumeric = /^\d+$/u.test(b);
    if (aNumeric && bNumeric) {
      const order = BigInt(a) < BigInt(b) ? -1 : BigInt(a) > BigInt(b) ? 1 : 0;
      if (order !== 0) return order;
    } else if (aNumeric !== bNumeric) {
      return aNumeric ? -1 : 1;
    } else if (a !== b) {
      return a < b ? -1 : 1;
    }
  }
  return left.length - right.length;
}

export function comparePackVersionPrecedence(left: string, right: string): number {
  const a = packSemverParts(left);
  const b = packSemverParts(right);
  if (a.major !== b.major) return a.major < b.major ? -1 : 1;
  if (a.minor !== b.minor) return a.minor < b.minor ? -1 : 1;
  if (a.patch !== b.patch) return a.patch < b.patch ? -1 : 1;
  return comparePrerelease(a.prerelease, b.prerelease);
}

function packControlTransition(control: PackComponentV1["controls"][number]) {
  return {
    targetId: control.targetId,
    operation: control.operation,
    preconditions: control.preconditions,
    assignments: control.assignments,
    visibleResult: { stateFields: control.visibleResult.stateFields },
    semanticTags: control.semanticTags,
  };
}

export function validatePackVersionChange(
  previousValue: unknown,
  nextValue: unknown,
  sha256?: PackSha256V1,
): void {
  const previous = validatePackManifestForFormat(previousValue, sha256);
  const next = validatePackManifestForFormat(nextValue, sha256);
  requireThat(previous.schemaVersion !== 2 && next.schemaVersion !== 2,
    "schemaVersion", "Component Packs are required.");
  requireThat(previous.identity.packId === next.identity.packId,
    "identity.packId", "A Pack version change must keep the same Pack ID.");
  const priorVersion = packSemverParts(previous.identity.version);
  const nextVersion = packSemverParts(next.identity.version);
  requireThat(comparePackVersionPrecedence(next.identity.version, previous.identity.version) > 0,
    "identity.version", "A new accepted Pack version must have higher semantic precedence.");

  let breaking = !equalJson(previous.compatibility.runtime, next.compatibility.runtime);
  let additive = false;
  const priorProfiles = new Map(previous.compatibility.renderProfiles.map((profile) => [profile.profileId, profile]));
  const nextProfiles = new Map(next.compatibility.renderProfiles.map((profile) => [profile.profileId, profile]));
  for (const profile of previous.compatibility.renderProfiles) {
    if (!equalJson(profile, nextProfiles.get(profile.profileId))) breaking = true;
  }
  if (next.compatibility.renderProfiles.some((profile) => !priorProfiles.has(profile.profileId))) additive = true;

  const priorComponents = new Map(previous.components.map((component) => [component.componentId, component]));
  const nextComponents = new Map(next.components.map((component) => [component.componentId, component]));
  for (const component of previous.components) {
    const updated = nextComponents.get(component.componentId);
    if (!updated) {
      breaking = true;
      continue;
    }
    for (const [before, after] of [
      [component.fixtureSchema, updated.fixtureSchema],
      [component.stateSchema, updated.stateSchema],
    ] as const) {
      if (!assignable(before, after)) breaking = true;
      else if (!assignable(after, before)) additive = true;
    }
    const oldTargets = new Set(component.targets);
    const newTargets = new Set(updated.targets);
    if (component.targets.some((target) => !newTargets.has(target))) breaking = true;
    if (updated.targets.some((target) => !oldTargets.has(target))) additive = true;

    const oldStates = new Map(component.supportedStates.map((state) => [state.stateId, state]));
    const newStates = new Map(updated.supportedStates.map((state) => [state.stateId, state]));
    for (const state of component.supportedStates) {
      if (!equalJson(state, newStates.get(state.stateId))) breaking = true;
    }
    if (updated.supportedStates.some((state) => !oldStates.has(state.stateId))) additive = true;

    const oldControls = new Map(component.controls.map((control) => [control.controlId, control]));
    const newControls = new Map(updated.controls.map((control) => [control.controlId, control]));
    for (const control of component.controls) {
      const nextControl = newControls.get(control.controlId);
      if (!nextControl || !equalJson(packControlTransition(control), packControlTransition(nextControl))) {
        breaking = true;
        continue;
      }
      if (!assignable(control.payloadSchema, nextControl.payloadSchema)) breaking = true;
      else if (!assignable(nextControl.payloadSchema, control.payloadSchema)) additive = true;
    }
    if (updated.controls.some((control) => !oldControls.has(control.controlId))) additive = true;
  }
  if (next.components.some((component) => !priorComponents.has(component.componentId))) additive = true;

  const majorBump = nextVersion.major > priorVersion.major;
  const minorBump = nextVersion.major === priorVersion.major && nextVersion.minor > priorVersion.minor;
  const patchBump = nextVersion.major === priorVersion.major &&
    nextVersion.minor === priorVersion.minor && nextVersion.patch > priorVersion.patch;
  const prereleaseBump = nextVersion.major === priorVersion.major &&
    nextVersion.minor === priorVersion.minor && nextVersion.patch === priorVersion.patch;
  requireThat(!breaking || majorBump, "identity.version", "Breaking Pack contract changes require a major version bump.");
  requireThat(breaking || !additive || majorBump || minorBump,
    "identity.version", "Additive Pack contract changes require a minor version bump.");
  requireThat(breaking || additive || majorBump || minorBump || patchBump || prereleaseBump,
    "identity.version", "Compatible Pack changes require a patch version bump.");
}

export interface PackSuppliedFileV1 { path: string; kind: "file" | "link" | "reparse"; bytes: Uint8Array }
export interface PackIntegrityResultV1 {
  manifest: PackManifestV1;
  manifestHash: string;
  contentHash: string;
}
export interface PackIntegrityResultV3 {
  manifest: PackManifestV3ComponentPack;
  manifestHash: string;
  contentHash: string;
}
export function validatePackPackageBytes(
  manifestBytes: Uint8Array, suppliedFiles: readonly PackSuppliedFileV1[], sha256: PackSha256V1,
): PackIntegrityResultV1 {
  const result = validatePackPackageBytesForFormat(manifestBytes, suppliedFiles, sha256);
  return result as PackIntegrityResultV1;
}
export function validatePackPackageBytesForFormat(
  manifestBytes: Uint8Array, suppliedFiles: readonly PackSuppliedFileV1[], sha256: PackSha256V1,
): PackIntegrityResultV1 | PackIntegrityResultV3 {
  requireThat(manifestBytes.byteLength <= packLimitsDependencyV1.manifestBytes, "manifest", "Manifest byte limit reached.");
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(manifestBytes); }
  catch { throw new PackContractError("manifest", "Invalid UTF-8."); }
  const manifest = parsePackManifestYamlForFormat(text, sha256);
  requireThat(manifest.schemaVersion !== 2, "schemaVersion", "Use the icon collection package reader.");
  requireThat(suppliedFiles.length <= packLimitsV1.files, "files", "File count limit reached.");
  validatePaths(suppliedFiles);
  requireThat(suppliedFiles.length === manifest.files.length, "files", "Undeclared or missing files.");
  requireThat(suppliedFiles.reduce((sum, file) => sum + file.bytes.byteLength, 0) <=
    packLimitsDependencyV1.packageBytes, "files", "Pack package byte limit reached.");
  const inventory = new Map(manifest.files.map((f) => [f.path, f]));
  for (const file of suppliedFiles) {
    requireThat(file.kind === "file", file.path, "Links and reparse targets are not allowed.");
    const expected = inventory.get(file.path);
    requireThat(expected && expected.byteCount === file.bytes.byteLength && expected.sha256 === sha256(file.bytes),
      file.path, "File size or SHA-256 mismatch.");
    if (["source", "style", "tokens", "theme", "layout", "test-fixture", "design"].includes(expected.role)) {
      let content: string;
      try { content = new TextDecoder("utf-8", { fatal: true }).decode(file.bytes); }
      catch { throw new PackContractError(file.path, "Invalid UTF-8."); }
      const isJsonRole = ["tokens", "theme", "layout", "test-fixture"].includes(expected.role);
      const isConsumerManifest = isJsonRole && Boolean(manifest.consumerManifestPath) &&
        file.path === manifest.consumerManifestPath;
      const byteLimit = isConsumerManifest
        ? packLimitsIconCollectionV2.manifestBytes
        : packLimitsV1.textBytes;
      requireThat(
        file.bytes.byteLength <= byteLimit,
        file.path,
        isConsumerManifest ? "Manifest byte limit reached." : "Text byte limit reached.",
      );
      if (isJsonRole) {
        try {
          if (isConsumerManifest) {
            assertBoundedJson(
              JSON.parse(content),
              true,
              packLimitsIconCollectionV2.jsonNodes,
              packLimitsIconCollectionV2.jsonDepth,
            );
          } else {
            assertBoundedJson(JSON.parse(content), true);
          }
        } catch { throw new PackContractError(file.path, "Invalid bounded JSON."); }
      }
    }
  }
  if (manifest.consumerManifestPath) {
    const consumerFile = suppliedFiles.find((file) => file.path === manifest.consumerManifestPath);
    if (!consumerFile) throw new PackContractError("consumerManifestPath", "The consumer manifest is missing.");
    let consumer: unknown;
    try {
      consumer = packConsumerManifestSchemaV2.parse(
        JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(consumerFile.bytes)));
    } catch {
      throw new PackContractError("consumerManifestPath", "The consumer manifest is invalid.");
    }
    const parsed = consumer as z.infer<typeof packDependencyConsumerManifestSchemaV2>;
    requireThat(equalJson(parsed.dependencies, manifest.dependencies) &&
      parsed.packId === manifest.identity.packId && parsed.packVersion === manifest.identity.version,
    "consumerManifestPath", "The consumer dependency pins do not match the package manifest.");
    const expectedIcons = new Set(manifest.bundledDependencyIcons.map((icon) =>
      `${icon.packId}\0${icon.iconId}\0${icon.assetId}\0${icon.filePath}`));
    requireThat(parsed.dependencyIcons.length === expectedIcons.size &&
      parsed.dependencyIcons.every((icon) => expectedIcons.has(
        `${icon.packId}\0${icon.iconId}\0${icon.assetId}\0${icon.filePath}`)),
    "consumerManifestPath", "The consumer dependency inventory does not match the package.");
    const consumerIconKeys = new Set(parsed.dependencyIcons.map((icon) =>
      `${icon.packId}\0${icon.iconId}`));
    const expectedComponentUsage = manifest.components.flatMap((component) =>
      component.dependencies.icons.map((icon) =>
        `${component.componentId}\0${icon.packId}\0${icon.iconId}`));
    requireThat(parsed.componentIconUsage.length === expectedComponentUsage.length &&
      parsed.componentIconUsage.every((item) =>
        expectedComponentUsage.includes(
          `${item.componentId}\0${item.packId}\0${item.iconId}`)),
      "consumerManifestPath",
      "The consumer component icon usage does not match the package components.");
    const usedIconKeys = new Set([
      ...parsed.componentIconUsage,
      ...parsed.templateIconUsage,
    ].map((item) => `${item.packId}\0${item.iconId}`));
    requireThat(
      parsed.dependencyIcons.length === 0 ||
      parsed.dependencyIcons.length === usedIconKeys.size &&
        parsed.dependencyIcons.every((item) =>
          usedIconKeys.has(`${item.packId}\0${item.iconId}`)),
      "consumerManifestPath",
      "The consumer dependency inventory must contain only used icons.",
    );
    const usage = [
      ...parsed.componentIconUsage.map((item) => ({ ...item, id: item.componentId, field: "component" })),
      ...parsed.templateIconUsage.map((item) => ({ ...item, id: item.templateId, field: "template" })),
    ];
    for (const item of usage) {
      requireThat(consumerIconKeys.size === 0 || consumerIconKeys.has(`${item.packId}\0${item.iconId}`),
      "consumerManifestPath", `${item.field} "${item.id}" references an icon outside the dependency inventory.`);
    }
    const publicConsumer = parsed as z.infer<typeof packConsumerManifestSchemaV2>;
    if (publicConsumer.components !== undefined) {
      const filePaths = new Set(manifest.files.map((file) => file.path));
      const componentIds = new Set(manifest.components.map((component) => component.componentId));
      requireThat(
        publicConsumer.components.length === componentIds.size &&
          publicConsumer.components.every((component) =>
            componentIds.has(component.componentId) &&
            filePaths.has(component.sourcePath) &&
            filePaths.has(component.examplePath)),
        "consumerManifestPath",
        "The consumer public component inventory does not match the package.",
      );
      requireThat(publicConsumer.scopeId !== undefined &&
        publicConsumer.api !== undefined && publicConsumer.apiDocs !== undefined &&
        publicConsumer.templates !== undefined && publicConsumer.tokenFiles !== undefined &&
        publicConsumer.tokens !== undefined && publicConsumer.patterns !== undefined &&
        publicConsumer.guide !== undefined && publicConsumer.readme !== undefined,
      "consumerManifestPath", "The public consumer kit is incomplete.");
      requireThat(
        publicConsumer.templates.every((template) =>
          filePaths.has(template.sourcePath) && filePaths.has(template.examplePath)) &&
        [publicConsumer.api, publicConsumer.apiDocs, publicConsumer.tokenFiles.css,
          publicConsumer.tokenFiles.json, publicConsumer.patterns,
          publicConsumer.guide, publicConsumer.readme].every((pathValue) =>
          filePaths.has(pathValue)),
        "consumerManifestPath",
        "A public consumer kit reference is missing from the package.",
      );
      const templateIds = new Set(publicConsumer.templates.map((template) => template.templateId));
      requireThat(
        publicConsumer.templateIconUsage.every((usage) => templateIds.has(usage.templateId)),
        "consumerManifestPath",
        "A template icon usage record references an unknown template.",
      );
    }
  }
  const source = manifest.files.filter((f) =>
    (f.role === "source" || f.role === "style") &&
    !f.path.startsWith("consumer/"));
  requireThat(source.length <= packLimitsV1.sourceFiles && source.reduce((n, f) => n + f.byteCount, 0) <= packLimitsV1.sourceBytes,
    "files", "Source limit reached.");
  validatePackValidationArtifacts(manifest, suppliedFiles, sha256);
  if (manifest.schemaVersion === 3) {
    return {
      manifest,
      manifestHash: sha256(manifestBytes),
      contentHash: computePackContentHashV3ComponentPack(manifestBytes, manifest.files, sha256),
    };
  }
  return {
    manifest,
    manifestHash: sha256(manifestBytes),
    contentHash: computePackContentHash(manifestBytes, manifest.files, sha256),
  };
}

// Bindings do not establish provenance: main must independently inspect imported claims.
export function validatePackLibraryRecord(
  value: unknown, inspected: PackIntegrityResultV1 | PackIntegrityResultV3, sha256: PackSha256V1,
): PackLibraryRecordV1 {
  const record = parse(packLibraryRecordSchemaV1, value);
  const manifest = validatePackManifestForFormat(inspected.manifest, sha256);
  requireThat(manifest.schemaVersion !== 2, "library.status", "A Component Pack is required.");
  requireThat(manifest.status === "executable-candidate" && manifest.build.status === "succeeded", "library.status", "A draft cannot enter the accepted library.");
  requireThat(record.packId === manifest.identity.packId && record.version === manifest.identity.version &&
    record.contentHash === inspected.contentHash && record.acceptance.contentHash === inspected.contentHash,
  "library.contentHash", "Acceptance must bind the exact inspected Pack.");
  requireThat(packValidationChecksV1.every((check) => manifest.validation.some((r) => r.check === check && r.status === "passing")) &&
    manifest.validation.filter((r) => r.check !== "rights").every((r) => r.status === "passing"),
  "library.validation", "All required checks must pass.");
  unique(record.inspectedValidationHashes.map((r) => r.validationId), "library.inspectedValidationHashes");
  const applicableValidation = manifest.validation.filter((item) => item.check !== "rights");
  requireThat(record.inspectedValidationHashes.length === applicableValidation.length,
    "library.inspectedValidationHashes", "Validation inventory mismatch.");
  for (const validation of applicableValidation) {
    // This hash covers the canonical parsed validation record, not its own evidence file.
    requireThat(record.inspectedValidationHashes.some((r) => r.validationId === validation.validationId &&
      r.sha256 === sha256(utf8(JSON.stringify(validation)))), "library.inspectedValidationHashes", "Stale validation hash.");
  }
  return record;
}

export function validatePackWorkspaceSnapshot(value: unknown, sha256: PackSha256V1): PackWorkspaceSnapshotV1 {
  const workspace = parse(packWorkspaceSnapshotSchemaV1, value, 131_072);
  const surfaces = unique(workspace.brief.surfaces.map((s) => s.surfaceId), "brief.surfaces");
  unique(workspace.brief.tasks.map((t) => t.taskId), "brief.tasks");
  workspace.brief.tasks.forEach((task) => requireThat(surfaces.has(task.surfaceId), "brief.tasks.surfaceId", "Unknown surface."));
  const sources = unique(workspace.brief.sourceIds, "brief.sourceIds");
  const receipts = unique(workspace.selectedEvidence.map((r) => r.evidenceId), "selectedEvidence");
  workspace.selectedEvidence.forEach((r) => {
    validateReceiptMetadata(r);
    requireThat(sources.has(r.sourceId), "selectedEvidence.sourceId", "Evidence is outside the selected sources.");
  });
  if (workspace.candidate) {
    validatePackCandidateOutput(workspace.candidate.output, {
      evidenceIds: [...receipts], assetIds: workspace.selectedEvidence.filter((r) => r.assetId !== null &&
        r.supplyPurposes.includes("pack-asset")).map((r) => r.assetId!),
    });
    requireThat(workspace.candidate.contentHash === computePackCandidateHash(workspace.candidate.output, sha256),
      "candidate.contentHash", "Candidate hash does not match its editable source record.");
  }
  if (workspace.plan) {
    requireThat(workspace.request?.requestId === workspace.plan.requestId, "plan.requestId", "Stale request.");
    unique(workspace.plan.steps.map((s) => s.stepId), "plan.steps");
    for (const step of workspace.plan.steps) {
      requireThat(surfaces.has(step.surfaceId), "plan.surfaceId", "Unknown surface.");
      links(step.evidenceIds, receipts, "plan.evidenceIds");
    }
  }
  unique(workspace.progress.map((p) => String(p.sequence)), "progress.sequence");
  for (const progress of workspace.progress) {
    requireThat(workspace.request?.requestId === progress.requestId, "progress.requestId", "Stale progress request.");
    if (progress.stepId !== null) requireThat(workspace.plan?.steps.some((s) => s.stepId === progress.stepId), "progress.stepId", "Unknown plan step.");
  }
  if (workspace.build) {
    validatePackBuildResult(workspace.build);
    const binding = workspace.build.binding, candidate = workspace.candidate;
    requireThat(candidate && candidate.candidateId === binding.candidateId && candidate.revision === binding.candidateRevision &&
      candidate.contentHash === binding.candidateHash, "build.binding", "Stale build.");
  }
  if (workspace.preview.status !== "not-run" && workspace.preview.binding) {
    const binding = workspace.preview.binding;
    requireThat(binding.workspaceId === workspace.workspaceId && binding.workspaceRevision === workspace.revision &&
      binding.requestId === (workspace.request?.requestId ?? workspace.candidate?.candidateId) &&
      binding.candidateId === workspace.candidate?.candidateId &&
      binding.candidateRevision === workspace.candidate?.revision && binding.candidateHash === workspace.candidate?.contentHash &&
      workspace.build?.status === "succeeded" && binding.buildHash === workspace.build.buildHash, "preview.binding", "Stale preview.");
  }
  if (workspace.browser) requireThat(workspace.browser.workspaceId === workspace.workspaceId &&
    workspace.browser.workspaceRevision === workspace.revision && workspace.browser.requestId === workspace.request?.requestId,
  "browser", "Stale browser acknowledgement.");
  return workspace;
}
export function validatePackCreatorWorkflowOutput(value: unknown, selection: PackCandidateSelectionV1) {
  const output = parse(packCreatorWorkflowOutputSchemaV1, value);
  if (output.kind === "candidate") validatePackCandidateOutput(output.candidate, selection);
  if (output.kind === "plan") {
    unique(output.plan.steps.map((step) => step.stepId), "plan.steps.stepId");
    const selectedEvidence = new Set(selection.evidenceIds);
    output.plan.steps.forEach((step) => links(step.evidenceIds, selectedEvidence, "plan.steps.evidenceIds"));
  }
  return output;
}
export function validatePackSendReview(value: unknown, receipts: readonly PackEvidenceReceiptV1[]) {
  const review = parse(packSendReviewSchemaV1, value);
  receipts.forEach((receipt) => validateReceiptMetadata(receipt));
  unique(review.evidence.map((e) => e.evidenceId), "send.evidence");
  for (const evidence of review.evidence) requireThat(receipts.some((r) => r.evidenceId === evidence.evidenceId &&
    r.sha256 === evidence.sha256 && r.review === "reviewed" &&
    r.supplyPurposes.includes("model-context") && r.provenance?.kind !== "synthetic-browser-fixture"),
  "send.evidence", "Current reviewed model-context evidence is required.");
  return review;
}
export function validatePackCreatorToolRequest(value: unknown) {
  return parse(packCreatorToolRequestSchemaV1, value);
}
export function validatePackCreatorCommand(
  value: unknown, expected: PackWorkspaceBindingV1, selection: PackCandidateSelectionV1,
) {
  const command = parse(packCreatorCommandSchemaV1, value);
  requireThat(equalJson(command.binding, expected), "command.binding", "Stale workspace command.");
  if (command.kind === "replace-source") validatePackCandidateOutput(command.candidate, selection);
  if (command.kind === "review-send") requireThat(equalJson(command.review.binding, expected),
    "review.binding", "Stale Send review.");
  if (["replace-source", "build", "open-preview", "save-draft", "accept-library"].includes(command.kind)) {
    requireThat(expected.candidateId !== null && expected.expectedCandidateRevision !== null && expected.candidateHash !== null,
      "command.binding", "A current candidate binding is required.");
  }
  return command;
}

function currentPreview(binding: PackPreviewBindingV1, expected: PackPreviewBindingV1): void {
  requireThat(Object.entries(expected).every(([key, value]) => binding[key as keyof PackPreviewBindingV1] === value),
    "preview.binding", "Stale preview identity.");
}
export function validatePackSurfaceSnapshot(value: unknown, component: PackComponentV1): PackSurfaceSnapshotV1 {
  const snapshot = parse(packSurfaceSnapshotSchemaV1, value);
  requireThat(snapshot.componentId === component.componentId, "componentId", "Unknown component.");
  validatePackLocalValue(component.fixtureSchema, snapshot.fixture);
  validatePackLocalValue(component.stateSchema, snapshot.state);
  links(snapshot.assets.map((a) => a.assetId), new Set(component.assetIds), "assets.assetId");
  unique(snapshot.assets.map((a) => a.handle), "assets.handle");
  return snapshot;
}
export function validatePackLocalControlRequest(value: unknown, component: PackComponentV1): PackLocalControlRequestV1 {
  const request = parse(packLocalControlRequestSchemaV1, value);
  const control = component.controls.find((c) => c.controlId === request.controlId);
  requireThat(request.componentId === component.componentId && control &&
    control.targetId === request.targetId && control.operation === request.operation, "controlId", "Unknown control, target, or operation.");
  validatePackLocalValue(control.payloadSchema, request.payload);
  return request;
}
export function validatePackPreviewCommand(value: unknown, expected: PackPreviewBindingV1, component: PackComponentV1) {
  const command = parse(packPreviewCommandSchemaV1, value);
  currentPreview(command.binding, expected);
  if (command.kind === "render" || command.kind === "reset") {
    validatePackSurfaceSnapshot(command.snapshot, component);
    if (command.kind === "reset") requireThat(equalJson(command.snapshot.state, component.initialState),
      "reset.state", "Reset must restore declared initial state.");
  }
  if (command.kind === "control") validatePackLocalControlRequest(command.request, component);
  return command;
}
export function validatePackPreviewEvent(value: unknown, expected: PackPreviewBindingV1, component: PackComponentV1) {
  const event = parse(packPreviewEventSchemaV1, value);
  currentPreview(event.binding, expected);
  if (event.kind === "state") validatePackSurfaceSnapshot(event.snapshot, component);
  if (event.kind === "control-request") validatePackLocalControlRequest(event.request, component);
  if (event.kind === "ready") requireThat(event.componentId === component.componentId, "componentId", "Unknown component.");
  return event;
}

export function applyPackLocalControl(
  component: PackComponentV1, snapshot: PackLocalSnapshotV1, value: unknown,
): PackLocalSnapshotV1 {
  validatePackLocalValue(component.fixtureSchema, snapshot.fixture);
  validatePackLocalValue(component.stateSchema, snapshot.state);
  const request = validatePackLocalControlRequest(value, component);
  const control = component.controls.find((c) => c.controlId === request.controlId)!;
  const state = snapshot.state as Record<string, PackJsonValue>;
  const payload = request.payload as Record<string, PackJsonValue>;
  for (const condition of control.preconditions) requireThat(equalJson(state[condition.field], condition.equals),
    "control.preconditions", `State precondition failed for "${condition.field}".`);
  const next = structuredClone(state);
  for (const assignment of control.assignments) next[assignment.field] = structuredClone(
    assignment.from.kind === "literal" ? assignment.from.value : payload[assignment.from.field]!,
  );
  validatePackLocalValue(component.stateSchema, next);
  return { fixture: structuredClone(snapshot.fixture), state: next };
}

function sampleLocalValue(schema: PackLocalSchemaV1): PackJsonValue {
  if (schema.type === "object") {
    return Object.fromEntries(schema.required.map((key) => [key, sampleLocalValue(schema.properties[key]!)]));
  }
  if (schema.type === "array") return Array.from({ length: schema.minItems }, () => sampleLocalValue(schema.items));
  if (schema.type === "string") return schema.enum?.[0] ?? "x".repeat(schema.minLength);
  if (schema.type === "boolean") return schema.enum?.[0] ?? false;
  return schema.enum?.[0] ?? (schema.type === "integer" ? Math.ceil(schema.minimum) : schema.minimum);
}

export function runPackControlChecksV1(components: readonly PackComponentV1[]): {
  status: "passing" | "failing";
  reason: string | null;
  results: Array<Record<string, unknown>>;
} {
  const results: Array<Record<string, unknown>> = [];
  for (const component of components) {
    const fixture = component.testFixtures[0]?.values ?? sampleLocalValue(component.fixtureSchema);
    for (const control of component.controls) {
      const state = [component.initialState, ...component.supportedStates.map((item) => item.values)]
        .find((value) => control.preconditions.every((condition) =>
          equalJson((value as Record<string, PackJsonValue>)[condition.field], condition.equals)));
      if (!state) {
        return {
          status: "failing",
          reason: `Add a supported state that meets the preconditions for control "${control.controlId}".`,
          results,
        };
      }
      try {
        const outcome = applyPackLocalControl(component, { fixture, state }, {
          schemaVersion: 1,
          componentId: component.componentId,
          controlId: control.controlId,
          targetId: control.targetId,
          operation: control.operation,
          payload: sampleLocalValue(control.payloadSchema),
        });
        results.push({
          componentId: component.componentId,
          controlId: control.controlId,
          state: outcome.state,
          visibleFields: control.visibleResult.stateFields,
        });
      } catch (error) {
        return {
          status: "failing",
          reason: error instanceof Error
            ? `Control "${control.controlId}" failed its declared contract: ${error.message}`
            : `Control "${control.controlId}" failed its declared contract.`,
          results,
        };
      }
    }
  }
  return { status: "passing", reason: null, results };
}
