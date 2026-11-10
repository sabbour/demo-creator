import { stringify } from "yaml";
import { z } from "zod";
import { parsePlainYaml } from "./validation.js";
import {
  packCandidateOutputSchemaV1, packManifestSchemaV1, packLibraryRecordSchemaV1,
  packLocalSchemaV1, packBuildResultSchemaV1, packLimitsV1, packValidationChecksV1,
  type PackCandidateOutputV1, type PackManifestV1, type PackLibraryRecordV1,
  type PackLocalSchemaV1, type PackJsonValue, type PackComponentV1, type PackFileV1,
  type PackBuildResultV1, type PackEvidenceReceiptV1,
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
function assertBoundedJson(value: unknown, local = false): void {
  const ancestors = new Set<object>();
  let nodes = 0;
  function visit(item: unknown, depth: number): void {
    requireThat(++nodes <= (local ? packLimitsV1.jsonNodes : 32_768) &&
      depth <= packLimitsV1.jsonDepth + (local ? 0 : 12), "$", "JSON limit reached.");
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
function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  assertBoundedJson(value);
  const result = schema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new PackContractError(issue?.path.join(".") || "$", issue?.message ?? "Invalid Pack record.");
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
function validatePaths(files: readonly { path: string }[]): void {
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
  "test-fixture": [".json"], "built-js": [".js"], "built-css": [".css"], "source-map": [".map"],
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
    tsx: "text/typescript", ts: "text/typescript", css: "text/css", json: "application/json",
    map: "application/json", js: "text/javascript", png: "image/png", jpg: "image/jpeg",
    jpeg: "image/jpeg", webp: "image/webp", svg: "image/svg+xml", woff2: "font/woff2", txt: "text/plain",
  };
  for (const file of files) requireThat(file.mime === mimeByExtension[file.path.split(".").at(-1)!], "files.mime", `MIME mismatch for "${file.path}".`);
}
function validateReceiptMetadata(receipt: PackEvidenceReceiptV1): void {
  if (receipt.locator.kind === "public-url") {
    let url: URL;
    try { url = new URL(receipt.locator.value); } catch { throw new PackContractError("references.locator", "Invalid public URL."); }
    requireThat(url.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash,
      "references.locator", "Use a sanitized HTTPS locator without credentials, query, or fragment.");
  }
  unique(receipt.supplyPurposes, "references.supplyPurposes");
  if (receipt.assetId !== null) requireThat(receipt.supplyPurposes.includes("pack-asset"),
    "references.assetId", "Asset IDs require a declared Pack asset purpose.");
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
  validateFileRoles(candidate.files);
  let bytes = 0;
  for (const file of candidate.files) {
    bytes += utf8(file.content).byteLength;
    if (["tokens", "theme", "layout", "test-fixture"].includes(file.role)) {
      let json: unknown;
      try { json = JSON.parse(file.content); } catch { throw new PackContractError(file.path, "Invalid JSON file."); }
      assertBoundedJson(json, true);
    }
  }
  requireThat(bytes <= packLimitsV1.sourceBytes, "files.content", "Source byte limit reached.");
  validateComponents(candidate.components, candidate.files, new Set(candidate.selectedEvidenceIds), new Set(candidate.selectedAssetIds));
  for (const finding of candidate.findings) {
    if (finding.componentId !== null) requireThat(candidate.components.some((c) => c.componentId === finding.componentId), "findings.componentId", "Unknown component.");
    if (finding.path !== null) requireThat(candidate.files.some((f) => f.path === finding.path), "findings.path", "Unknown file.");
  }
  for (const component of candidate.components) {
    if (component.evidenceIds.length === 0) requireThat(candidate.findings.some((f) =>
      f.code === "required-evidence" && f.severity !== "info" && (f.componentId === null || f.componentId === component.componentId)),
    "components.evidenceIds", `Missing evidence finding for "${component.componentId}".`);
  }
  return candidate;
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

export function validatePackManifest(value: unknown): PackManifestV1 {
  const manifest = parse(packManifestSchemaV1, value);
  validateFileRoles(manifest.files);
  validateMime(manifest.files);
  unique(manifest.compatibility.renderProfiles.map((p) => p.profileId), "compatibility.renderProfiles");
  const refs = unique(manifest.references.map((r) => r.evidenceId), "references.evidenceId");
  const assets = unique(manifest.assets.map((a) => a.assetId), "assets.assetId");
  const inventory = new Map(manifest.files.map((f) => [f.path, f]));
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
    if (receipt.rights.status === "reviewed") requireThat(inventory.get(receipt.rights.licensePath)?.role === "license", "references.rights.licensePath", "License file is missing.");
  }
  for (const asset of manifest.assets) {
    const receipt = manifest.references.find((r) => r.evidenceId === asset.evidenceId);
    requireThat(receipt && receipt.assetId === asset.assetId && receipt.supplyPurposes.includes("pack-asset"), "assets.evidenceId", "An asset receipt is required.");
    requireThat(["font", "icon-original", "icon-transformed", "capture"].includes(inventory.get(asset.filePath)?.role ?? ""),
      "assets.filePath", "A declared packaged asset file is required.");
  }
  if (manifest.rights.status === "reviewed") requireThat(inventory.get(manifest.rights.licensePath)?.role === "license", "rights.licensePath", "License file is missing.");
  unique(manifest.validation.map((r) => r.validationId), "validation.validationId");
  requireThat(packValidationChecksV1.every((check) => manifest.validation.some((record) => record.check === check)),
    "validation.check", "Each required check needs an explicit result, including blocked or not-run results.");
  for (const record of manifest.validation) {
    links(record.evidencePaths, new Set(inventory.keys()), "validation.evidencePaths");
    if (record.status !== "passing") requireThat(record.reason !== null, "validation.reason", "An incomplete or failed check needs a reason.");
    else {
      requireThat(record.reason === null, "validation.reason", "A passing check cannot have a blocking reason.");
      if (["fidelity", "isolation", "rights", "evidence", "controls"].includes(record.check)) {
        requireThat(record.evidencePaths.length > 0, "validation.evidencePaths", "Measured evidence is required.");
      }
      if (record.check === "fidelity") requireThat(record.fidelityThreshold !== null && record.scope === "product-capture", "validation.fidelityThreshold", "A fidelity threshold and product evidence are required.");
      if (record.check === "isolation") requireThat(record.scope === "native", "validation.scope", "Offline schemas do not prove isolation.");
      if (record.check === "rights") requireThat(manifest.rights.status === "reviewed" &&
        manifest.references.every((r) => r.rights.status === "reviewed"), "validation.rights", "Unresolved rights cannot pass.");
      if (record.check === "evidence") requireThat(manifest.productBuild.status === "captured" && manifest.references.length > 0 &&
        manifest.components.every((c) => c.evidenceIds.length > 0) && manifest.references.every((r) => r.review === "reviewed"), "validation.evidence", "Required reviewed evidence is missing.");
      if (record.check === "build") requireThat(build.status === "succeeded", "validation.build", "An unbuilt draft cannot pass build validation.");
    }
    requireThat(record.inputHashes.runtime === manifest.runtimeManifestHash, "validation.inputHashes.runtime", "Stale runtime validation.");
    requireThat(record.inputHashes.source === build.binding.sourceHash, "validation.inputHashes.source", "Stale source validation.");
  }
  if (manifest.status === "executable-candidate") {
    requireThat(build.status === "succeeded", "status", "Executable candidates require a successful build.");
    requireThat(manifest.productBuild.status === "captured" && manifest.rights.status === "reviewed" &&
      manifest.components.every((c) => c.evidenceIds.length > 0) &&
      manifest.references.every((r) => r.review === "reviewed" && r.rights.status === "reviewed"), "status", "Incomplete evidence or rights require a draft.");
  }
  return manifest;
}

export function parsePackManifestYaml(source: string): PackManifestV1 {
  requireThat(utf8(source).byteLength <= packLimitsV1.sourceBytes, "manifest", "Manifest byte limit reached.");
  return validatePackManifest(parsePlainYaml(source));
}
export function stringifyPackManifestYaml(manifest: PackManifestV1): string {
  return stringify(validatePackManifest(manifest), { indent: 2, lineWidth: 0 });
}

// Main supplies SHA-256; shared validation never imports host APIs or reads files.
export type PackSha256V1 = (bytes: Uint8Array) => string;
export function computePackCandidateHash(candidate: PackCandidateOutputV1, sha256: PackSha256V1): string {
  return sha256(utf8(JSON.stringify(parse(packCandidateOutputSchemaV1, candidate))));
}
export function computePackContentHash(manifestBytes: Uint8Array, files: readonly PackFileV1[], sha256: PackSha256V1): string {
  const tuples = [...files].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
    .map((f) => [f.path, f.byteCount, f.sha256]);
  return sha256(utf8(JSON.stringify([1, sha256(manifestBytes), tuples])));
}
export interface PackSuppliedFileV1 { path: string; kind: "file" | "link" | "reparse"; bytes: Uint8Array }
export interface PackIntegrityResultV1 { manifest: PackManifestV1; manifestHash: string; contentHash: string }
export function validatePackPackageBytes(
  manifestBytes: Uint8Array, suppliedFiles: readonly PackSuppliedFileV1[], sha256: PackSha256V1,
): PackIntegrityResultV1 {
  requireThat(manifestBytes.byteLength <= packLimitsV1.sourceBytes, "manifest", "Manifest byte limit reached.");
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(manifestBytes); }
  catch { throw new PackContractError("manifest", "Invalid UTF-8."); }
  const manifest = parsePackManifestYaml(text);
  requireThat(suppliedFiles.length <= packLimitsV1.files, "files", "File count limit reached.");
  validatePaths(suppliedFiles);
  requireThat(suppliedFiles.length === manifest.files.length, "files", "Undeclared or missing files.");
  const inventory = new Map(manifest.files.map((f) => [f.path, f]));
  for (const file of suppliedFiles) {
    requireThat(file.kind === "file", file.path, "Links and reparse targets are not allowed.");
    const expected = inventory.get(file.path);
    requireThat(expected && expected.byteCount === file.bytes.byteLength && expected.sha256 === sha256(file.bytes),
      file.path, "File size or SHA-256 mismatch.");
    if (["source", "style", "tokens", "theme", "layout", "test-fixture"].includes(expected.role)) {
      let content: string;
      try { content = new TextDecoder("utf-8", { fatal: true }).decode(file.bytes); }
      catch { throw new PackContractError(file.path, "Invalid UTF-8."); }
      requireThat(file.bytes.byteLength <= packLimitsV1.textBytes, file.path, "Text byte limit reached.");
      if (["tokens", "theme", "layout", "test-fixture"].includes(expected.role)) {
        try { assertBoundedJson(JSON.parse(content), true); } catch { throw new PackContractError(file.path, "Invalid bounded JSON."); }
      }
    }
  }
  const source = manifest.files.filter((f) => f.role === "source" || f.role === "style");
  requireThat(source.length <= packLimitsV1.sourceFiles && source.reduce((n, f) => n + f.byteCount, 0) <= packLimitsV1.sourceBytes,
    "files", "Source limit reached.");
  return { manifest, manifestHash: sha256(manifestBytes), contentHash: computePackContentHash(manifestBytes, manifest.files, sha256) };
}

// Bindings do not establish provenance: main must independently inspect imported claims.
export function validatePackLibraryRecord(
  value: unknown, inspected: PackIntegrityResultV1, sha256: PackSha256V1,
): PackLibraryRecordV1 {
  const record = parse(packLibraryRecordSchemaV1, value);
  const manifest = validatePackManifest(inspected.manifest);
  requireThat(manifest.status === "executable-candidate" && manifest.build.status === "succeeded", "library.status", "A draft cannot enter the accepted library.");
  requireThat(record.packId === manifest.identity.packId && record.version === manifest.identity.version &&
    record.contentHash === inspected.contentHash && record.acceptance.contentHash === inspected.contentHash,
  "library.contentHash", "Acceptance must bind the exact inspected Pack.");
  requireThat(packValidationChecksV1.every((check) => manifest.validation.some((r) => r.check === check && r.status === "passing")) &&
    manifest.validation.every((r) => r.status === "passing"), "library.validation", "All required checks must pass.");
  unique(record.inspectedValidationHashes.map((r) => r.validationId), "library.inspectedValidationHashes");
  requireThat(record.inspectedValidationHashes.length === manifest.validation.length, "library.inspectedValidationHashes", "Validation inventory mismatch.");
  for (const validation of manifest.validation) {
    // This hash covers the canonical parsed validation record, not its own evidence file.
    requireThat(record.inspectedValidationHashes.some((r) => r.validationId === validation.validationId &&
      r.sha256 === sha256(utf8(JSON.stringify(validation)))), "library.inspectedValidationHashes", "Stale validation hash.");
  }
  return record;
}

export function validatePackWorkspaceSnapshot(value: unknown, sha256: PackSha256V1): PackWorkspaceSnapshotV1 {
  const workspace = parse(packWorkspaceSnapshotSchemaV1, value);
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
      binding.requestId === workspace.request?.requestId && binding.candidateId === workspace.candidate?.candidateId &&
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
  receipts.forEach(validateReceiptMetadata);
  unique(review.evidence.map((e) => e.evidenceId), "send.evidence");
  for (const evidence of review.evidence) requireThat(receipts.some((r) => r.evidenceId === evidence.evidenceId &&
    r.sha256 === evidence.sha256 && r.review === "reviewed" && r.rights.status === "reviewed" &&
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
