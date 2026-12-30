import { z } from "zod";
import {
  packIdSchema,
  packLocalSchemaV1,
  packPathSchema,
  packPatternsSchemaV1,
  packVersionSchema,
  type PackCandidateOutputV1,
  type PackComponentV1,
  type PackPatternsV1,
} from "./packs.js";
import {
  packDependencyConsumerManifestBaseSchemaV2,
  packDependencyIconIsBundled,
  type PackDependencyConsumerManifestV2,
} from "./pack-dependency.js";
import {
  packComponentFieldRoleSchemaV1,
  packRenderedIdentityMapRecordSchemaV1,
  type PackComponentFieldRoleV1,
} from "./pack-usability.js";

const consumerApiPropertySchema = z.strictObject({
  name: packIdSchema,
  type: z.string().min(1).max(256),
  required: z.boolean(),
  description: z.string().max(4096),
  defaultValue: z.unknown().optional(),
  allowedValues: z.array(z.unknown()).max(128).optional(),
});
const consumerApiSchema = z.strictObject({
  props: z.array(consumerApiPropertySchema).max(128),
  fieldRoles: z.array(packComponentFieldRoleSchemaV1).max(128).optional(),
  slots: z.array(z.strictObject({
    name: packIdSchema,
    type: z.string().min(1).max(256),
    description: z.string().max(4096),
  })).max(128),
  events: z.array(z.strictObject({
    name: packIdSchema,
    payloadType: z.string().min(1).max(256),
    description: z.string().max(4096),
  })).max(128),
  variants: z.array(packIdSchema).max(128),
  states: z.array(packIdSchema).max(128),
});

export const packConsumerComponentSchemaV2 = z.strictObject({
  componentId: packIdSchema,
  sourcePath: packPathSchema,
  exportName: z.string().min(1).max(256),
  usage: z.string().min(1).max(4096),
  supportedProfiles: z.array(packIdSchema).min(1).max(32),
  api: consumerApiSchema,
  examplePath: packPathSchema,
});
export const packConsumerTemplateSchemaV2 = z.strictObject({
  templateId: packIdSchema,
  patternId: packIdSchema,
  sourcePath: packPathSchema,
  exportName: z.string().min(1).max(256),
  usage: z.string().min(1).max(4096),
  supportedProfiles: z.array(packIdSchema).min(1).max(32),
  api: consumerApiSchema,
  slots: z.array(z.strictObject({
    slotName: packIdSchema,
    regionId: packIdSchema,
  })).max(128),
  examplePath: packPathSchema,
});
export const packConsumerTokenSchemaV2 = z.strictObject({
  tokenId: packIdSchema,
  cssProperty: z.string().regex(/^--pack-[a-z0-9-]+$/u),
  jsonRecordId: packIdSchema,
  valueType: z.enum(["length", "color", "number", "string", "time"]),
  unit: z.string().max(32).nullable(),
  values: z.record(packIdSchema, z.string().min(1).max(512)),
  usage: z.string().max(4096),
});

export const packConsumerManifestSchemaV2 = packDependencyConsumerManifestBaseSchemaV2.extend({
  scopeId: z.string().regex(/^[a-z0-9-]+$/u).min(1).max(160).optional(),
  components: z.array(packConsumerComponentSchemaV2).max(64).optional(),
  templates: z.array(packConsumerTemplateSchemaV2).max(64).optional(),
  identityMap: z.array(packRenderedIdentityMapRecordSchemaV1).max(8192).optional(),
  tokenFiles: z.strictObject({
    css: packPathSchema,
    json: packPathSchema,
  }).optional(),
  tokens: z.array(packConsumerTokenSchemaV2).max(256).optional(),
  patterns: packPathSchema.optional(),
  api: packPathSchema.optional(),
  apiDocs: packPathSchema.optional(),
  guide: packPathSchema.optional(),
  readme: packPathSchema.optional(),
}).superRefine((value, context) => {
  const inventory = new Set(value.dependencyIcons.map((icon) =>
    `${icon.packId}\0${icon.iconId}`));
  for (const [index, usage] of [
    ...value.componentIconUsage,
    ...value.templateIconUsage,
  ].entries()) {
    if (inventory.size > 0 && !inventory.has(`${usage.packId}\0${usage.iconId}`)) {
      context.addIssue({
        code: "custom",
        message: "The icon usage record is outside the bundled inventory.",
        path: [index],
      });
    }
  }
  const fields = ["components", "templates", "tokenFiles", "tokens", "patterns", "guide", "readme"] as const;
  const count = fields.filter((field) => value[field] !== undefined).length;
  if (count !== 0 && count !== fields.length) {
    context.addIssue({
      code: "custom",
      message: "A public consumer kit must contain every kit field.",
      path: ["components"],
    });
  }
});
export type PackConsumerManifestV2 = z.infer<typeof packConsumerManifestSchemaV2>;

export interface PackConsumerGeneratedFileV1 {
  path: string;
  role: "source" | "style" | "tokens" | "layout" | "design";
  content: string;
}

function safeId(value: string, suffix = ""): string {
  return `${value}-${suffix}`.normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[^a-zA-Z0-9]+/gu, "-")
    .replace(/^-|-$/gu, "")
    .replace(/--+/gu, "-")
    .toLowerCase()
    .slice(0, 120);
}

function exportId(id: string, prefix = ""): string {
  const words = `${prefix}-${id}`.split(/[^a-zA-Z0-9]+/u).filter(Boolean);
  return words.map((word) => `${word[0]!.toUpperCase()}${word.slice(1)}`).join("");
}

function relativeToConsumer(from: string, target: string): string {
  const fromParts = from.split("/").slice(0, -1);
  const targetParts = target.split("/");
  while (fromParts[0] === targetParts[0] && fromParts.length && targetParts.length) {
    fromParts.shift();
    targetParts.shift();
  }
  return `${fromParts.map(() => "..").join("/") || "."}/${targetParts.join("/")}`;
}

function regionRoles(role: string): Set<string> {
  return new Set(role.toLowerCase().split(/[^a-z0-9]+/u).filter(Boolean));
}

function hasInvalidRegionOrder(regions: Array<{
  role: string;
  parentRegionId: string | null;
  order: number;
}>): boolean {
  const byParent = new Map<string | null, typeof regions>();
  for (const region of [...regions].sort((left, right) => left.order - right.order)) {
    byParent.set(region.parentRegionId, [...(byParent.get(region.parentRegionId) ?? []), region]);
  }
  const classified = (role: string) => {
    const words = regionRoles(role);
    return {
      shell: words.has("shell"),
      breadcrumb: words.has("breadcrumb"),
      heading: words.has("banner") || words.has("header") ||
        words.has("heading") || words.has("title"),
      control: ["nav", "navigation", "toolbar", "filter", "filters"].some((word) => words.has(word)) ||
        (words.has("command") && words.has("bar")),
      content: ["content", "main", "detail", "data"].some((word) => words.has(word)),
    };
  };
  const hasPair = (
    siblings: typeof regions,
    earlier: (role: ReturnType<typeof classified>) => boolean,
    later: (role: ReturnType<typeof classified>) => boolean,
  ) => siblings.some((region, index) =>
    later(classified(region.role)) &&
    siblings.slice(index + 1).some((candidate) => earlier(classified(candidate.role))));
  for (const siblings of byParent.values()) {
    if (hasPair(siblings, (role) => role.shell, (role) =>
      role.breadcrumb || role.heading || role.control || role.content) ||
        hasPair(siblings, (role) => role.breadcrumb, (role) => role.heading) ||
        hasPair(siblings, (role) => role.heading || role.control, (role) => role.content)) {
      return true;
    }
  }
  return false;
}

function jsonType(schema: z.infer<typeof packLocalSchemaV1>): string {
  if (schema.type === "array") return `${jsonType(schema.items)}[]`;
  if (schema.type === "object") {
    return `{ ${Object.entries(schema.properties).map(([key, value]) =>
      `${key}${schema.required.includes(key) ? "" : "?"}: ${jsonType(value)}`).join("; ")} }`;
  }
  if (schema.enum?.length) return schema.enum.map((value) => JSON.stringify(value)).join(" | ");
  return schema.type;
}

function fieldRoleFor(name: string, schema: z.infer<typeof packLocalSchemaV1>):
  PackComponentFieldRoleV1 {
  const state = /(?:^|[_-])(active|checked|disabled|empty|error|invalid|loading|open|selected|status|state)(?:$|[_-])/u;
  const action = /^on[A-Z]|(?:^|[_-])(action|command)(?:$|[_-])/u;
  const slot = /(?:^|[_-])(child|children|contentSlot|footer|header|slot)(?:$|[_-])/u;
  const role = action.test(name) ? "action"
    : slot.test(name) ? "slot"
      : state.test(name) ? "state"
        : "content";
  const valueType = schema.type === "array"
    ? schema.items.type === "object" ? "array-record" : "array-scalar"
    : schema.type === "object" ? "record" : "scalar";
  const itemSchema = schema.type === "array" && schema.items.type === "object"
    ? schema.items
    : null;
  return {
    field: name,
    role,
    valueType,
    required: false,
    ...(itemSchema ? {
      itemFields: Object.entries(itemSchema.properties).map(([field, item]) => ({
        field,
        role: /^(active|checked|disabled|open|selected|status)$/u.test(field) ? "state" as const
          : /^on[A-Z]|Action$|Command$/u.test(field) ? "action" as const
            : "content" as const,
        valueType: item.type === "string" || item.type === "number" || item.type === "integer"
          ? item.type === "integer" ? "number" : item.type
          : "boolean",
        required: itemSchema.required.includes(field),
      })),
    } : {}),
  };
}

function apiFor(component: PackComponentV1, profiles: string[], fixtureProp: boolean) {
  const fixtureSchema = component.fixtureSchema;
  if (fixtureSchema.type !== "object") throw new Error("A public component needs an object fixture schema.");
  const fixtureProps = Object.entries(fixtureSchema.properties).map(([name, schema]) => ({
    name,
    type: jsonType(schema),
    required: fixtureSchema.required.includes(name),
    description: `Content value for ${name}.`,
    ...(component.testFixtures[0]?.values &&
      typeof component.testFixtures[0].values === "object" &&
      !Array.isArray(component.testFixtures[0].values) &&
      (component.testFixtures[0].values as Record<string, unknown>)[name] !== undefined
      ? { defaultValue: (component.testFixtures[0].values as Record<string, unknown>)[name] } : {}),
    ...(schema.type === "string" && schema.enum ? { allowedValues: schema.enum } : {}),
  }));
  const props = fixtureProp ? [{
    name: "fixture",
    type: jsonType(fixtureSchema),
    required: true,
    description: `Synthetic fixture content for ${component.componentId}.`,
  }] : fixtureProps;
  const slots = Object.entries(fixtureSchema.properties)
    .filter(([, schema]) => schema.type === "object" || schema.type === "array")
    .map(([name, schema]) => ({
      name,
      type: jsonType(schema),
      description: `Structured content accepted by ${component.componentId}.${name}.`,
    }));
  return {
    props,
    fieldRoles: Object.entries(fixtureSchema.properties).map(([name, schema]) => ({
      ...fieldRoleFor(name, schema),
      required: fixtureSchema.required.includes(name),
    })),
    slots,
    events: component.controls.map((control) => ({
      name: control.controlId,
      payloadType: jsonType(control.payloadSchema),
      description: `Reports the ${control.controlId} local control intent.`,
    })),
    variants: component.targets,
    states: component.supportedStates.map((state) => state.stateId),
    supportedProfiles: profiles,
  };
}

function syntheticValue(
  schema: z.infer<typeof packLocalSchemaV1>,
  name: string,
  variant: number,
  itemOffset: number | null = null,
): unknown {
  if (schema.type === "object") {
    return Object.fromEntries(Object.entries(schema.properties).map(([field, value]) =>
      [field, syntheticValue(value, field, variant, itemOffset)]));
  }
  if (schema.type === "array") {
    const length = Math.max(schema.minItems, Math.min(schema.maxItems, 2));
    return Array.from({ length }, (_, index) =>
      syntheticValue(schema.items, name, variant, (itemOffset ?? 0) + index));
  }
  if (schema.type === "string") {
    if (schema.enum?.length) return schema.enum[(variant + (itemOffset ?? 0)) % schema.enum.length];
    const suffix = itemOffset === null
      ? `${variant + 1}`
      : `${variant + 1}-${itemOffset + 1}`;
    const value = `Synthetic ${name} ${suffix}`;
    return value.slice(0, schema.maxLength).padEnd(schema.minLength, "x");
  }
  if (schema.type === "integer") {
    if (schema.enum?.length) return schema.enum[(variant + (itemOffset ?? 0)) % schema.enum.length];
    const start = Math.ceil(schema.minimum);
    return Math.min(schema.maximum, start + variant + (itemOffset ?? 0));
  }
  if (schema.type === "number") {
    if (schema.enum?.length) return schema.enum[(variant + (itemOffset ?? 0)) % schema.enum.length];
    return Math.min(schema.maximum, Math.max(schema.minimum, variant + 1 + (itemOffset ?? 0)));
  }
  if (schema.enum?.length) return schema.enum[variant % schema.enum.length];
  return variant % 2 === 1;
}

function usesFixtureProp(component: PackComponentV1, files: PackCandidateOutputV1["files"]): boolean {
  const source = files.find((file) => file.path === component.sourceEntry)?.content ?? "";
  return /\bfixture\s*[?:]/u.test(source) ||
    /(?:\{[^}]*\bfixture\b[^}]*\})\s*(?::[^=,)]+)?(?:[,)])/u.test(source) ||
    /\bprops\.fixture\b/u.test(source);
}

function usesStateProp(component: PackComponentV1, files: PackCandidateOutputV1["files"]): boolean {
  const source = files.find((file) => file.path === component.sourceEntry)?.content ?? "";
  return /\bstate\s*[?:]/u.test(source) ||
    /(?:\{[^}]*\bstate\b[^}]*\})\s*(?::[^=,)]+)?(?:[,)])/u.test(source) ||
    /\bprops\.state\b/u.test(source);
}

/** The surface host renders a fixture component with { fixture, state }, so examples pass both. */
function stateProp(component: PackComponentV1, files: PackCandidateOutputV1["files"]): string {
  return usesStateProp(component, files) ? ` state={${JSON.stringify(component.initialState)}}` : "";
}

function consumerComponentProps(
  component: PackComponentV1,
  fixture: unknown,
  files: PackCandidateOutputV1["files"],
): string {
  return usesFixtureProp(component, files)
    ? `fixture={${JSON.stringify(fixture)}}${stateProp(component, files)}`
    : `{...${JSON.stringify(fixture)}}`;
}

function syntheticFixtures(component: PackComponentV1): [unknown, unknown] {
  const variants = [0, 1].map((variant) =>
    syntheticValue(component.fixtureSchema, component.componentId, variant));
  if (JSON.stringify(variants[0]) === JSON.stringify(variants[1])) {
    variants[1] = syntheticValue(component.fixtureSchema, `${component.componentId}-alternate`, 1);
  }
  return [variants[0], variants[1]];
}

function tokenValueType(value: string): Pick<z.infer<typeof packConsumerTokenSchemaV2>, "valueType" | "unit"> {
  if (/^-?\d+(?:\.\d+)?(?:px|rem|em|%)$/u.test(value)) {
    return { valueType: "length", unit: value.match(/[a-z%]+$/iu)?.[0] ?? null };
  }
  if (/^-?\d+(?:\.\d+)?m?s$/u.test(value)) {
    return { valueType: "time", unit: value.match(/m?s$/iu)?.[0] ?? null };
  }
  if (/^#[0-9a-f]{3,8}$|^(?:rgb|hsl|oklch|var)\(/iu.test(value)) {
    return { valueType: "color", unit: null };
  }
  if (/^-?\d+(?:\.\d+)?$/u.test(value)) return { valueType: "number", unit: null };
  return { valueType: "string", unit: null };
}

function readJson(content: string): unknown {
  return JSON.parse(content);
}

export function buildPackConsumerKit(
  candidate: PackCandidateOutputV1,
  dependency: Partial<Pick<PackDependencyConsumerManifestV2,
    "dependencies" | "dependencyIcons" | "componentIconUsage" | "templateIconUsage">> = {},
): {
  files: PackConsumerGeneratedFileV1[];
  manifest: PackConsumerManifestV2;
} {
  const patternsFile = candidate.files.find((file) => file.path === "design/patterns.json");
  const patterns = patternsFile
    ? packPatternsSchemaV1.parse(readJson(patternsFile.content))
    : { schemaVersion: 1 as const, patterns: [] };
  const profiles = candidate.compatibility.renderProfiles.map((profile) => profile.profileId);
  const scopeId = safeId(`${candidate.identity.packId}-${candidate.identity.version}`, "consumer");
  const valueFile = candidate.files.find((file) => file.path === "design/values.json");
  const categories = valueFile
    ? (readJson(valueFile.content) as { categories?: Record<string, Array<{ role: string; value: string }>> }).categories ?? {}
    : {};
  const tokenRecords = Object.entries(categories).flatMap(([category, values]) =>
    values.map((item, index) => {
      const tokenId = safeId(item.role, `${category}-${index}`);
      return {
        tokenId,
        cssProperty: `--pack-${scopeId}-${tokenId}`,
        jsonRecordId: tokenId,
        ...tokenValueType(item.value),
        values: Object.fromEntries(profiles.map((profile) => [profile, item.value])),
        usage: `Use for ${item.role} from the ${category} design category.`,
      };
    }));
  for (const file of candidate.files.filter((item) =>
    item.role === "tokens" && item.path !== "design/values.json")) {
    const record = readJson(file.content);
    if (!record || typeof record !== "object" || Array.isArray(record) ||
        !("tokenId" in record) || !("value" in record) ||
        typeof record.tokenId !== "string" || typeof record.value !== "string") continue;
    const tokenId = record.tokenId;
    if (tokenRecords.some((item) => item.tokenId === tokenId)) continue;
    tokenRecords.push({
      tokenId,
      cssProperty: `--pack-${scopeId}-${tokenId}`,
      jsonRecordId: tokenId,
      ...tokenValueType(record.value),
      values: Object.fromEntries(profiles.map((profile) => [profile, String(record.value)])),
      usage: `Use for the ${tokenId} design token.`,
    });
  }
  const tokenJson = {
    schemaVersion: 1,
    packId: candidate.identity.packId,
    packVersion: candidate.identity.version,
    tokens: tokenRecords,
  };
  const tokenCss = tokenRecords.map((token) =>
    `  ${token.cssProperty}: ${token.values[profiles[0]!]};`).join("\n");
  const apiMarkdown = [
    "# Public component API",
    "",
    `Pack: \`${candidate.identity.packId}@${candidate.identity.version}\``,
    "",
    `Consumer scope: \`${scopeId}\`. Set \`data-demo-pack="${scopeId}"\` on the root of every mounted example or screen.`,
    "",
  ].join("\n");

  const components = candidate.components.map((component) => {
    const api = apiFor(component, profiles, usesFixtureProp(component, candidate.files));
    return {
      componentId: component.componentId,
      sourcePath: component.sourceEntry,
      exportName: "default",
      usage: `Render ${component.name} with synthetic fixture content and the existing local control state.`,
      supportedProfiles: profiles,
      api: {
        props: api.props,
        fieldRoles: api.fieldRoles,
        slots: api.slots,
        events: api.events,
        variants: api.variants,
        states: api.states,
      },
      examplePath: `consumer/examples/${component.componentId}.tsx`,
    };
  });
  const patternTemplates = patterns.patterns.map((pattern) => {
    const templateId = safeId(pattern.patternId, "template");
    const layout = pattern.layouts[0];
    const componentIds = [...new Set(layout?.placements.map((item) => item.componentId) ?? pattern.componentIds)];
    const slots = layout?.regions.map((region) => ({
      slotName: region.regionId,
      regionId: region.regionId,
    })) ?? [];
    return {
      templateId,
      patternId: pattern.patternId,
      sourcePath: `consumer/templates/${templateId}.tsx`,
      exportName: exportId(templateId, "pack"),
      usage: `Compose the ${pattern.name} regions without using captured page content.`,
      supportedProfiles: pattern.layouts.map((item) => item.profileId),
      api: {
        props: [
          { name: "slots", type: "{ [regionId: string]: React.ReactNode }", required: false, description: "New content for each named region." },
          { name: "variant", type: "0 | 1", required: false, description: "Choose one of two synthetic render datasets." },
        ],
        slots: slots.map((slot) => ({
          name: slot.slotName,
          type: "React.ReactNode",
          description: `New content for the ${slot.regionId} region.`,
        })),
        events: [],
        variants: [],
        states: [...new Set(pattern.layouts.map((item) => item.stateId))],
      },
      slots,
      examplePath: `consumer/examples/${templateId}.tsx`,
      componentIds,
    };
  });
  const identityMap = patternTemplates.flatMap((template) => {
    const pattern = patterns.patterns.find((item) => item.patternId === template.patternId);
    return pattern?.layouts.flatMap((layout) => layout.placements.map((placement) => {
      const region = layout.regions.find((item) => item.regionId === placement.regionId);
      const component = candidate.components.find((item) => item.componentId === placement.componentId);
      if (!region || !component) {
        throw new Error(`Template "${template.templateId}" has an unresolved placement.`);
      }
      return packRenderedIdentityMapRecordSchemaV1.parse({
        identityId: `${template.templateId}-${layout.profileId}-${placement.placementId}`,
        templateId: template.templateId,
        componentId: component.componentId,
        placementId: placement.placementId,
        regionId: region.regionId,
        exportName: exportId(component.componentId, "pack"),
      });
    })) ?? [];
  });

  const files: PackConsumerGeneratedFileV1[] = [
    ...(!patternsFile ? [{
      path: "consumer/patterns.json",
      role: "layout" as const,
      content: JSON.stringify(patterns, null, 2),
    }] : []),
    { path: "consumer/api.json", role: "layout", content: JSON.stringify({ schemaVersion: 1, components, templates: patternTemplates.map(({ componentIds: _componentIds, ...template }) => template) }, null, 2) },
    { path: "consumer/API.md", role: "design", content: [
      apiMarkdown,
      "## Components",
      "",
      ...components.flatMap((component) => [
        `### ${component.componentId}`,
        "",
        `Import: \`${component.sourcePath}\` (export \`${component.exportName}\`).`,
        "",
        component.usage,
        "",
        ...component.api.props.flatMap((prop) => [
          `- \`${prop.name}\`: \`${prop.type}\`${prop.required ? " (required)" : " (optional)"}. ${prop.description}`,
        ]),
        ...component.api.events.flatMap((event) => [
          `- Event \`${event.name}\`: \`${event.payloadType}\`. ${event.description}`,
        ]),
        "",
      ]),
      "## Templates",
      "",
      ...patternTemplates.flatMap((template) => [
        `### ${template.templateId}`,
        "",
        `Import: \`${template.sourcePath}\` (export \`${template.exportName}\`).`,
        "",
        template.usage,
        "",
        ...template.api.props.flatMap((prop) => [
          `- \`${prop.name}\`: \`${prop.type}\`${prop.required ? " (required)" : " (optional)"}. ${prop.description}`,
        ]),
        "",
      ]),
    ].join("\n") },
    { path: "consumer/tokens.json", role: "tokens", content: JSON.stringify(tokenJson, null, 2) },
    { path: "consumer/tokens.css", role: "style", content: `[data-demo-pack="${scopeId}"] {\n${tokenCss}\n}\n` },
    { path: "consumer/guide.md", role: "design", content: [
      "# Pack consumer guide",
      "",
      "This kit is the handoff for the next-stage prototype-building agent. Use the consumer manifest as the entry point. Select a template from the observed patterns, then replace every slot with new synthetic content.",
      "",
      `Scope every mounted Pack root with data-demo-pack="${scopeId}". Keep region nesting and order. Use only components and tokens declared by this exact manifest. Give every field a visible label, a stable accessible name, and a local validation message when it is invalid.`,
      "",
      "Do not copy labels, rows, or form values from captured pages. Do not substitute components from another Pack or another version.",
    ].join("\n") },
    { path: "consumer/README.md", role: "design", content: [
      `# ${candidate.identity.name} consumer kit`,
      "",
      `Pin \`${candidate.identity.packId}@${candidate.identity.version}\` and read \`consumer/manifest.json\`.`,
      "",
      "This kit is consumed by the next-stage prototype-building agent to build new screens and flows. Choose a public component or template. Pass your scenario, copy, and synthetic data. Build and render the result with the Demo Creator Pack runtime while offline.",
      "",
      `Scope the mounted root with \`data-demo-pack="${scopeId}"\`. Imports, CSS variables, IDs, and styles belong to this exact Pack pin; do not let them affect another Pack on the same screen.`,
      "",
      "If the manifest lacks a component or pattern, report that gap by Pack version and ID. Do not source a replacement from outside this pinned Pack.",
    ].join("\n") },
  ];

  for (const component of components) {
    const source = relativeToConsumer(component.examplePath, component.sourcePath);
    const sourceComponent = candidate.components.find((item) => item.componentId === component.componentId)!;
    const fixtures = syntheticFixtures(sourceComponent);
    files.push({
      path: component.examplePath,
      role: "source",
      content: [
        'import React from "react";',
        `import ${JSON.stringify(relativeToConsumer(component.examplePath, "consumer/tokens.css"))};`,
        `import ${exportId(component.componentId)} from ${JSON.stringify(source)};`,
        "",
        `export function ${exportId(component.componentId, "exampleVariants")}() {`,
        `  return [${fixtures.map((fixture) =>
          `<div data-demo-pack=${JSON.stringify(scopeId)}><${exportId(component.componentId)} ${consumerComponentProps(sourceComponent, fixture, candidate.files)} /></div>`).join(", ")}];`,
        "}",
        "",
        `export default function ${exportId(component.componentId, "example")}() {`,
        `  return <>{${exportId(component.componentId, "exampleVariants")}()}</>;`,
        "}",
        `export function PackPreviewConsumerExample() {`,
        `  return <${exportId(component.componentId, "example")} />;`,
        "}",
      ].join("\n"),
    });
  }
  for (const template of patternTemplates) {
    const sourcePath = template.sourcePath;
    const importNames = template.componentIds.map((id) => exportId(id, "pack"));
    const imports = template.componentIds.map((id, index) => {
      const component = candidate.components.find((item) => item.componentId === id)!;
      return `import ${importNames[index]} from ${JSON.stringify(relativeToConsumer(sourcePath, component.sourceEntry))};`;
    });
    const styleImports = template.componentIds.flatMap((id) => {
      const component = candidate.components.find((item) => item.componentId === id)!;
      return component.stylePaths.map((stylePath) =>
        `import ${JSON.stringify(relativeToConsumer(sourcePath, stylePath))};`);
    });
    const pattern = patterns.patterns.find((item) => item.patternId === template.patternId)!;
    const firstLayout = pattern.layouts[0]!;
    const slots = template.slots.map((slot) => `    "${slot.regionId}": React.ReactNode;`).join("\n");
    const renderLayout = (layout: typeof firstLayout): string[] => {
      const semanticIdCounts = new Map<string, number>();
      for (const id of [
        ...layout.regions.map((item) => item.regionId),
        ...(layout.form?.groups.map((item) => item.groupId) ?? []),
        ...(layout.form?.steps.map((item) => item.stepId) ?? []),
      ]) {
        semanticIdCounts.set(id, (semanticIdCounts.get(id) ?? 0) + 1);
      }
      const reservedSemanticIds = new Set([
        ...layout.regions.map((item) => item.regionId),
        ...(layout.form?.groups.map((item) => item.groupId) ?? []),
        ...(layout.form?.steps.map((item) => item.stepId) ?? []),
      ]);
      const usedSemanticIds = new Set(layout.regions.map((item) => item.regionId));
      const semanticIds = new Map<string, string>();
      const semanticId = (kind: "group" | "step", id: string) => {
        const key = `${kind}\0${id}`;
        const existing = semanticIds.get(key);
        if (existing) return existing;
        let candidate = semanticIdCounts.get(id) === 1 && !usedSemanticIds.has(id)
          ? id
          : `${kind}-${id}`;
        let suffix = 2;
        while (usedSemanticIds.has(candidate) ||
          (candidate !== id && reservedSemanticIds.has(candidate))) {
          candidate = `${kind}-${id}-${suffix++}`;
        }
        usedSemanticIds.add(candidate);
        semanticIds.set(key, candidate);
        return candidate;
      };
      const regionsByParent = new Map<string | null, typeof layout.regions>();
      for (const region of [...layout.regions].sort((a, b) => a.order - b.order)) {
        regionsByParent.set(region.parentRegionId,
          [...(regionsByParent.get(region.parentRegionId) ?? []), region]);
      }
      const emittedGroups = new Set<string>();
      const emittedSteps = new Set<string>();
      const firstRootRegion = regionsByParent.get(null)?.[0]?.regionId;
      const renderRegion = (region: (typeof layout.regions)[number], indent: string): string => {
        const regionPlacements = layout.placements
          .filter((item) => item.regionId === region.regionId)
          .sort((a, b) => a.order - b.order);
        const placements = regionPlacements.map((placement) => {
            const componentIndex = template.componentIds.indexOf(placement.componentId);
            const component = candidate.components.find((item) =>
              item.componentId === placement.componentId)!;
            const fixtures = syntheticFixtures(component);
            const fixtureValue = `componentFixtures[${JSON.stringify(placement.placementId)}] ?? ` +
              `componentFixtures[${JSON.stringify(component.componentId)}] ?? ` +
              `(variant === 0 ? ${JSON.stringify(fixtures[0])} : ${JSON.stringify(fixtures[1])})`;
            const componentPropsType = `React.ComponentProps<typeof ${importNames[componentIndex]}>`;
            const fixtureType = usesFixtureProp(component, candidate.files)
              ? `${componentPropsType}["fixture"]`
              : componentPropsType;
            const identity = packRenderedIdentityMapRecordSchemaV1.parse({
              identityId: `${template.templateId}-${layout.profileId}-${placement.placementId}`,
              templateId: template.templateId,
              componentId: component.componentId,
              placementId: placement.placementId,
              regionId: placement.regionId,
              exportName: exportId(component.componentId, "pack"),
            });
            const action = layout.form?.actions.find((item) =>
              item.placementId === placement.placementId);
            const field = layout.form?.fields.find((item) =>
              item.placementId === placement.placementId);
            const groups = layout.form?.groups.filter((item) =>
              item.fieldPlacementIds.includes(placement.placementId)) ?? [];
            return `<div className=${JSON.stringify(`pack-placement-${safeId(placement.placementId)}`)} ` +
              `data-pack-placement=${JSON.stringify(placement.placementId)} ` +
              `data-pack-identity=${JSON.stringify(identity.identityId)} ` +
              `data-pack-component=${JSON.stringify(identity.componentId)} ` +
              `data-pack-export=${JSON.stringify(identity.exportName)} ` +
              `data-pack-region=${JSON.stringify(identity.regionId)} ` +
              (field ? `data-pack-form-field=${JSON.stringify(field.placementId)} ` : "") +
              (groups.length ? `data-pack-form-groups=${JSON.stringify(groups.map((group) => group.groupId).join(","))} ` : "") +
              (action
                ? `data-pack-form-action=${JSON.stringify(action.role)} ` +
                  `data-pack-form-action-placement=${JSON.stringify(action.placement)} `
                : "") +
              `>` +
              `<${importNames[componentIndex]} ${usesFixtureProp(component, candidate.files)
                ? `fixture={(${fixtureValue}) as ${fixtureType}}${stateProp(component, candidate.files)}`
                : `{...((${fixtureValue}) as ${fixtureType})}`} />` +
              `</div>`;
          });
        const formGroups = (layout.form?.groups ?? [])
          .filter((group) => {
            if (emittedGroups.has(group.groupId)) return false;
            const belongs = group.fieldPlacementIds.length
              ? group.fieldPlacementIds.some((id) =>
                regionPlacements.some((placement) => placement.placementId === id))
              : region.regionId === firstRootRegion;
            if (belongs) emittedGroups.add(group.groupId);
            return belongs;
          })
          .sort((a, b) => a.order - b.order)
          .map((group) =>
            `<div id=${JSON.stringify(semanticId("group", group.groupId))} ` +
            `data-pack-form-group=${JSON.stringify(group.groupId)} ` +
            `data-form-group=${JSON.stringify(group.groupId)} ` +
            `data-pack-form-group-name={${JSON.stringify(group.name)}} ` +
            `aria-label={${JSON.stringify(group.name)}} ` +
            `data-pack-form-fields=${JSON.stringify(group.fieldPlacementIds.join(","))} />`);
        const formSteps = (layout.form?.steps ?? [])
          .filter((step) => {
            if (emittedSteps.has(step.stepId)) return false;
            const belongs = step.groupIds.some((id) =>
              layout.form?.groups.some((group) =>
                group.groupId === id &&
                group.fieldPlacementIds.some((placementId) =>
                  regionPlacements.some((placement) => placement.placementId === placementId)))) ||
              step.navigationActionPlacementIds.some((id) =>
                regionPlacements.some((placement) => placement.placementId === id)) ||
              (step.groupIds.some((id) => layout.form?.groups.some((group) =>
                group.groupId === id && group.fieldPlacementIds.length === 0)) &&
                region.regionId === firstRootRegion) ||
              (!step.groupIds.length && !step.navigationActionPlacementIds.length && region.regionId === firstRootRegion);
            if (belongs) emittedSteps.add(step.stepId);
            return belongs;
          })
          .sort((a, b) => a.order - b.order)
          .map((step) =>
            `<div id=${JSON.stringify(semanticId("step", step.stepId))} ` +
            `data-pack-form-step=${JSON.stringify(step.stepId)} ` +
            `data-wizard-step=${JSON.stringify(step.stepId)} ` +
            `role="step" ` +
            `aria-label={${JSON.stringify(step.name)}} ` +
            `data-pack-form-step-name={${JSON.stringify(step.name)}} ` +
            `data-pack-form-step-groups=${JSON.stringify(step.groupIds.join(","))} ` +
            `data-pack-form-step-actions=${JSON.stringify(step.navigationActionPlacementIds.join(","))} ` +
            `data-pack-form-step-current=${JSON.stringify(String(step.current))} ` +
            `${step.current ? 'aria-current="step" ' : ""}/>` );
        const children = regionsByParent.get(region.regionId)?.map((child) =>
          renderRegion(child, `${indent}  `)) ?? [];
        const content = [...formGroups, ...formSteps, ...placements, ...children].join("");
        return `${indent}<section className=${JSON.stringify(`pack-region-${safeId(region.regionId)}`)} ` +
          `id=${JSON.stringify(region.regionId)} data-region=${JSON.stringify(region.regionId)} ` +
          `data-region-role=${JSON.stringify(region.role)}>{slots?.[${JSON.stringify(region.regionId)}] ?? ${content
          ? `(<>${content}</>)`
          : "null"}}</section>`;
      };
      return (regionsByParent.get(null) ?? []).map((region) => renderRegion(region, ""));
    };
    const renderedLayouts = pattern.layouts.map((layout) =>
      `    ${JSON.stringify(`${layout.profileId}::${layout.stateId}`)}: (<div data-layout=${JSON.stringify(`${layout.profileId}::${layout.stateId}`)}>${renderLayout(layout).join("")}</div>),`);
    const componentFixtureTypes = template.componentIds.map((id, index) => {
      const component = candidate.components.find((item) => item.componentId === id)!;
      return `  ${JSON.stringify(id)}: ${usesFixtureProp(component, candidate.files)
        ? `React.ComponentProps<typeof ${importNames[index]}>["fixture"]`
        : `React.ComponentProps<typeof ${importNames[index]}>`};`;
    }).join("\n");
    files.push({
      path: sourcePath,
      role: "source",
      content: [
        'import React from "react";',
        `import ${JSON.stringify(relativeToConsumer(sourcePath, "consumer/tokens.css"))};`,
        `import "./${template.templateId}.css";`,
        ...imports,
        ...styleImports,
        "",
        "export type PackPreviewComponentFixtures = Partial<{",
        componentFixtureTypes,
        "}> & Partial<Record<string, unknown>>;",
        "",
        `export interface ${template.exportName}Props {`,
        "  componentFixtures?: PackPreviewComponentFixtures;",
        `  slots?: Partial<{`,
        slots,
        "  }>;",
        "  variant?: 0 | 1;",
        "  profileId?: string;",
        "  stateId?: string;",
        "}",
        "",
        `export function ${template.exportName}({ slots = {}, variant = 0, componentFixtures = {}, profileId = ${JSON.stringify(firstLayout.profileId)}, stateId = ${JSON.stringify(firstLayout.stateId)} }: ${template.exportName}Props) {`,
        "  const layouts: Record<string, React.ReactNode> = {",
        ...renderedLayouts,
        "  };",
        "  return (",
        `    <main data-demo-pack=${JSON.stringify(scopeId)} data-pattern=${JSON.stringify(pattern.patternId)}>`,
        `      {layouts[\`\${profileId}::\${stateId}\`] ?? layouts[${JSON.stringify(`${firstLayout.profileId}::${firstLayout.stateId}`)}]}`,
        "    </main>",
        "  );",
        "}",
      ].join("\n"),
    });
    files.push({
      path: `consumer/templates/${template.templateId}.css`,
      role: "style",
      content: [
        `[data-demo-pack="${scopeId}"][data-pattern="${pattern.patternId}"] { display: flex; flex-direction: column; }`,
        // Each region and placement keeps the captured box, relative to its parent region.
        ...pattern.layouts.flatMap((layout) => {
          const scope = `[data-demo-pack="${scopeId}"][data-pattern="${pattern.patternId}"] ` +
            `[data-layout=${JSON.stringify(`${layout.profileId}::${layout.stateId}`)}]`;
          const px = (value: number) => `${Math.round(value * 100) / 100}px`;
          const regionById = new Map(layout.regions.map((region) => [region.regionId, region]));
          const box = (bounds: { x: number; y: number; width: number; height: number },
            parent: { x: number; y: number } | undefined) =>
            `position: absolute; box-sizing: border-box; left: ${px(bounds.x - (parent?.x ?? 0))}; ` +
            `top: ${px(bounds.y - (parent?.y ?? 0))}; width: ${px(bounds.width)}; height: ${px(bounds.height)};`;
          const extent = [...layout.regions, ...layout.placements].reduce((size, item) => ({
            width: Math.max(size.width, item.bounds.x + item.bounds.width),
            height: Math.max(size.height, item.bounds.y + item.bounds.height),
          }), { width: 0, height: 0 });
          return [
            `${scope} { position: relative; width: ${px(extent.width)}; height: ${px(extent.height)}; }`,
            ...layout.regions.map((region) => {
              const gaps = region.spacingTokenIds
                .map((tokenId) => tokenRecords.find((token) => token.tokenId === tokenId))
                .filter((token): token is NonNullable<typeof token> => token !== undefined);
              const parent = region.parentRegionId ? regionById.get(region.parentRegionId)?.bounds : undefined;
              return `${scope} .pack-region-${safeId(region.regionId)} { ${box(region.bounds, parent)}${gaps.length
                ? ` display: flex; gap: var(${gaps[0]!.cssProperty});`
                : ""} }`;
            }),
            ...layout.placements.map((placement) =>
              `${scope} .pack-placement-${safeId(placement.placementId)} { ${
                box(placement.bounds, regionById.get(placement.regionId)?.bounds)} }`),
          ];
        }),
      ].join("\n"),
    });
    files.push({
      path: template.examplePath,
      role: "source",
      content: [
        'import React from "react";',
        `import { ${template.exportName}, type PackPreviewComponentFixtures } from ${JSON.stringify(relativeToConsumer(template.examplePath, sourcePath))};`,
        "",
        `export default function ${exportId(template.templateId, "example")}() {`,
        `  return <><${template.exportName} variant={0} /><${template.exportName} variant={1} /></>;`,
        "}",
        `export function PackPreviewConsumerExample({ componentFixtures = {}, profileId, stateId }: { componentFixtures?: PackPreviewComponentFixtures; profileId?: string; stateId?: string }) {`,
        `  return <${template.exportName} variant={0} componentFixtures={componentFixtures} profileId={profileId} stateId={stateId} />;`,
        "}",
      ].join("\n"),
    });
  }

  const iconInventory = dependency.dependencyIcons ?? [];
  const templateIconUsage = (dependency.templateIconUsage ?? []).map((usage) => ({ ...usage }));
  const manifest = packConsumerManifestSchemaV2.parse({
    schemaVersion: 2,
    packId: candidate.identity.packId,
    packVersion: candidate.identity.version,
    scopeId,
    dependencies: dependency.dependencies ?? candidate.dependencies,
    dependencyIcons: iconInventory,
    componentIconUsage: dependency.componentIconUsage ?? candidate.components.flatMap((component) =>
      component.dependencies.icons.map((icon) => ({
        componentId: component.componentId,
        packId: icon.packId,
        iconId: icon.iconId,
      }))),
    templateIconUsage,
    identityMap,
    components,
    templates: patternTemplates.map(({ componentIds: _componentIds, ...template }) => template),
    tokenFiles: { css: "consumer/tokens.css", json: "consumer/tokens.json" },
    tokens: tokenRecords,
    patterns: patternsFile ? "design/patterns.json" : "consumer/patterns.json",
    api: "consumer/api.json",
    apiDocs: "consumer/API.md",
    guide: "consumer/guide.md",
    readme: "consumer/README.md",
  });
  return { files, manifest };
}

export interface PackConsumerCompositionV1 {
  patternId: string;
  profileId: string;
  regions: Array<{ regionId: string; componentIds: string[] }>;
  gaps: Array<{ tokenId: string; value: number }>;
  validation: {
    invalid: boolean;
    recovered: boolean;
    fieldIds?: string[];
    errorMessage?: string;
  } | null;
}

export interface PackConsumerCompositionResultV1 {
  status: "passing" | "differences-found";
  differences: string[];
}

export function checkPackConsumerComposition(
  patternsValue: PackPatternsV1,
  tokensValue: { tokens: Array<{ tokenId: string; values: Record<string, string> }> },
  composition: PackConsumerCompositionV1,
): PackConsumerCompositionResultV1 {
  const patterns = packPatternsSchemaV1.parse(patternsValue);
  const pattern = patterns.patterns.find((item) => item.patternId === composition.patternId);
  const differences: string[] = [];
  if (!pattern) return { status: "differences-found", differences: ["pattern:missing"] };
  const layout = pattern.layouts.find((item) => item.profileId === composition.profileId);
  if (!layout) return { status: "differences-found", differences: ["profile:missing"] };
  const expectedRegions = [...layout.regions].sort((a, b) => a.order - b.order);
  if (JSON.stringify(expectedRegions.map((item) => item.regionId)) !==
      JSON.stringify(composition.regions.map((item) => item.regionId))) {
    differences.push("regions:order");
  }
  for (const region of expectedRegions) {
    const actual = composition.regions.find((item) => item.regionId === region.regionId);
    if (!actual) continue;
    const allowed = new Set(layout.placements
      .filter((item) => item.regionId === region.regionId)
      .map((item) => item.componentId));
    if (actual.componentIds.some((id) => !allowed.has(id))) differences.push(`region:${region.regionId}:placement`);
  }
  for (const gap of composition.gaps) {
    const regionDeclaresGap = expectedRegions.some((region) =>
      region.spacingTokenIds.includes(gap.tokenId));
    if (!regionDeclaresGap) {
      differences.push(`gap:${gap.tokenId}:placement`);
      continue;
    }
    const declared = tokensValue.tokens.find((item) => item.tokenId === gap.tokenId);
    const value = declared?.values[composition.profileId];
    const expected = value ? Number.parseFloat(value) : Number.NaN;
    if (!Number.isFinite(expected) || expected !== gap.value) differences.push(`gap:${gap.tokenId}:value`);
  }
  const expectedGapTokens = new Set(expectedRegions.flatMap((region) => region.spacingTokenIds));
  for (const tokenId of expectedGapTokens) {
    if (!composition.gaps.some((gap) => gap.tokenId === tokenId)) {
      differences.push(`gap:${tokenId}:missing`);
    }
  }
  if (layout.form?.fields.length && !composition.validation) {
    differences.push("form:validation-recovery");
  } else if (composition.validation) {
    if (!composition.validation.invalid || !composition.validation.recovered) {
      differences.push("form:validation-recovery");
    }
    if (layout.form?.fields.length && (!composition.validation.fieldIds?.length ||
        composition.validation.fieldIds.some((fieldId) =>
          !layout.form!.fields.some((field) => field.placementId === fieldId)))) {
      differences.push("form:field");
    }
    if (layout.form && !composition.validation.errorMessage?.trim()) {
      differences.push("form:error-message");
    }
  }
  return { status: differences.length ? "differences-found" : "passing", differences };
}

export function validatePackConsumerManifest(
  value: unknown,
  candidate: PackCandidateOutputV1,
  files: ReadonlyMap<string, Uint8Array | string>,
): PackConsumerManifestV2 {
  const manifest = packConsumerManifestSchemaV2.parse(value);
  if (manifest.packId !== candidate.identity.packId || manifest.packVersion !== candidate.identity.version) {
    throw new Error("The consumer manifest identity changed.");
  }
  if (!manifest.components || !manifest.templates || !manifest.tokenFiles ||
      !manifest.tokens || !manifest.patterns || !manifest.guide || !manifest.readme) return manifest;
  const componentIds = new Set(candidate.components.map((component) => component.componentId));
  if (manifest.components.length !== componentIds.size ||
      manifest.components.some((component) => !componentIds.has(component.componentId) ||
        !files.has(component.sourcePath) || !files.has(component.examplePath))) {
    throw new Error("A public component reference is missing.");
  }
  for (const template of manifest.templates) {
    if (!files.has(template.sourcePath) || !files.has(template.examplePath)) {
      throw new Error(`Consumer template "${template.templateId}" is missing.`);
    }
  }
  const requiredPaths = [
    manifest.tokenFiles.css, manifest.tokenFiles.json, manifest.patterns,
    manifest.guide, manifest.readme, manifest.api ?? "consumer/api.json",
    ...(manifest.apiDocs ? [manifest.apiDocs] : []),
  ];
  if (requiredPaths.some((filePath) => !files.has(filePath))) {
    throw new Error("A consumer kit reference is missing.");
  }
  return manifest;
}

export function packConsumerUsabilityFailures(
  manifestValue: unknown,
  candidate: PackCandidateOutputV1,
  files: ReadonlyMap<string, Uint8Array | string>,
): string[] {
  const manifest = validatePackConsumerManifest(manifestValue, candidate, files);
  const failures: string[] = [];
  const textAt = (filePath: string): string | null => {
    const value = files.get(filePath);
    if (value === undefined) return null;
    return typeof value === "string" ? value : new TextDecoder().decode(value);
  };
  for (const component of manifest.components ?? []) {
    const fields = component.api.fieldRoles ?? [];
    const candidateComponent = candidate.components.find((item) =>
      item.componentId === component.componentId);
    if (!candidateComponent) continue;
    const required = candidateComponent.fixtureSchema.type === "object"
      ? Object.keys(candidateComponent.fixtureSchema.properties)
      : [];
    const declared = new Set(fields.map((field) => field.field));
    const missing = required.filter((field) => !declared.has(field));
    if (missing.length) failures.push(
      `Component "${component.componentId}" does not declare field roles for: ${missing.join(", ")}.`);
    for (const field of fields) {
      if (field.valueType === "array-scalar") {
        const source = candidate.files
          .filter((file) => file.role === "source")
          .map((file) => file.content)
          .join("\n");
        const escaped = field.field.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
        const aliases = [...source.matchAll(
          new RegExp(`(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*${escaped}\\b`, "gu"),
        )].map((match) => match[1]!);
        const names = [escaped, ...aliases.map((alias) =>
          alias.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"))].join("|");
        const positional = new RegExp(
          `\\b(?:${names})\\s*\\[(?:\\d+|[^\\]]*[+\\-*/][^\\]]*)\\]|` +
          `(?:const|let|var)\\s*\\[[^\\]]+\\]\\s*=\\s*(?:${names})\\b|` +
          `\\b(?:${names})\\.at\\(\\s*(?:\\d+|[^)]*[+\\-*/][^)]*)\\s*\\)`,
          "u",
        ).test(source);
        if (positional) failures.push(
          `Component "${component.componentId}" field "${field.field}" uses positional array values. Use named row objects or interchangeable iteration.`);
      }
      if (!field.required && fixtureIsRequired(candidateComponent, field.field)) failures.push(
        `Component "${component.componentId}" field "${field.field}" has incorrect requiredness.`);
    }
  }
  const patternsFile = textAt(manifest.patterns ?? "") ?? "";
  const patterns = patternsFile ? packPatternsSchemaV1.parse(JSON.parse(patternsFile)) : null;
  for (const template of manifest.templates ?? []) {
    const source = textAt(template.sourcePath) ?? "";
    const pattern = patterns?.patterns.find((item) => item.patternId === template.patternId);
    if (!pattern) {
      failures.push(`Template "${template.templateId}" has no resolvable pattern "${template.patternId}".`);
      continue;
    }
    const requiredRegions = new Set(pattern.layouts.flatMap((layout) => layout.regions.map((region) => region.regionId)));
    const missingSlots = [...requiredRegions].filter((regionId) =>
      !template.slots.some((slot) => slot.regionId === regionId));
    if (missingSlots.length) failures.push(
      `Template "${template.templateId}" is missing regions: ${missingSlots.join(", ")}.`);
    for (const layout of pattern.layouts) {
      if (hasInvalidRegionOrder(layout.regions)) {
        failures.push(
          `Template "${template.templateId}" region order is invalid in profile "${layout.profileId}". Shell must precede page regions; breadcrumbs must precede page headings; headings, navigation, toolbars, and filters must precede content.`);
      }
      const regionIds = new Set(layout.regions.map((region) => region.regionId));
      const placementIds = new Set(layout.placements.map((placement) => placement.placementId));
      for (const region of layout.regions) {
        if (region.parentRegionId && !regionIds.has(region.parentRegionId)) failures.push(
          `Template "${template.templateId}" region "${region.regionId}" has missing parent "${region.parentRegionId}".`);
        for (const placementId of region.componentPlacementIds) {
          if (!placementIds.has(placementId)) failures.push(
            `Template "${template.templateId}" region "${region.regionId}" has missing placement "${placementId}".`);
        }
      }
      const placed = new Set(layout.placements.map((placement) => placement.componentId));
      const unknown = [...placed].filter((componentId) =>
        !candidate.components.some((component) => component.componentId === componentId));
      if (unknown.length) failures.push(
        `Template "${template.templateId}" has unresolved components: ${unknown.join(", ")}.`);
      const requiredPlacements = layout.regions.filter((region) =>
        region.componentPlacementIds.length > 0 || layout.placements.some((placement) =>
          placement.regionId === region.regionId));
      if (requiredPlacements.length === 0 ||
          requiredPlacements.some((region) => !layout.placements.some((placement) =>
            placement.regionId === region.regionId || region.componentPlacementIds.includes(placement.placementId)))) {
        failures.push(
          `Template "${template.templateId}" has an empty required region in profile "${layout.profileId}".`);
      }
      if (layout.regions.length > 1 && layout.placements.length === 1) {
        const only = candidate.components.find((item) =>
          item.componentId === layout.placements[0]?.componentId);
        const onlySource = only ? textAt(only.sourceEntry) ?? "" : "";
        const ownsOtherComponents = candidate.components.some((component) =>
          component.componentId !== only?.componentId &&
          new RegExp(`["'][^"']*${component.componentId}|from\\s+["'][^"']*${component.componentId}`, "iu")
            .test(onlySource));
        if (only &&
            /(?:function\s+\w*Page\b|const\s+\w*Page\b|<header\b[\s\S]*<(?:nav|main|section)\b|<nav\b[\s\S]*<(?:main|section)\b)/u.test(onlySource) &&
            !ownsOtherComponents) {
          failures.push(
            `Template "${template.templateId}" uses one-off page component "${only.componentId}" instead of reusable regions.`);
        }
      }
    }
    for (const componentId of pattern.componentIds) {
      if (!source.includes(exportId(componentId, "pack"))) failures.push(
        `Template "${template.templateId}" does not render component "${componentId}".`);
    }
  }
  for (const component of candidate.components) {
    const source = textAt(component.sourceEntry) ?? "";
    const styles = component.stylePaths.map(textAt).join("\n");
    if (component.dependencies.tokens.length) {
      const combined = `${source}\n${styles}`;
      if (!/tokens\.\w+|var\(--pack-[\w-]+\)/u.test(combined)) failures.push(
        `Component "${component.componentId}" declares measured tokens but its source does not use them.`);
    }
    if (candidate.dependencies.length &&
        /<svg\b|<path\b|(?:path|d)\s*[:=]\s*["'`]\s*[Mm][\d.\s,CLQZ-]+/u.test(source)) {
      failures.push(
        `Component "${component.componentId}" embeds raw SVG paths. Declare and use a named icon from a pinned Pack.`);
    }
    for (const icon of component.dependencies.icons) {
      if (!candidate.dependencies.some((dependency) => dependency.packId === icon.packId)) {
        failures.push(
          `Component "${component.componentId}" icon "${icon.packId}/${icon.iconId}" has no pinned dependency.`);
      }
      if (!source.includes(icon.iconId)) failures.push(
        `Component "${component.componentId}" does not use named icon "${icon.iconId}".`);
      if (manifest.dependencyIcons.length > 0 &&
          !packDependencyIconIsBundled(manifest, icon)) failures.push(
        `Component "${component.componentId}" icon "${icon.packId}/${icon.iconId}" is not in the bundled inventory.`);
    }
  }
  const dependencyPins = new Map(candidate.dependencies.map((pin) => [pin.packId, pin]));
  for (const component of manifest.dependencyComponents ?? []) {
    const pin = dependencyPins.get(component.packId);
    if (!pin || pin.kind !== "components" || !files.has(component.sourcePath)) {
      failures.push(
        `Dependency component "${component.packId}/${component.componentId}" is not resolved from an exact Component Pack pin.`,
      );
    }
  }
  for (const token of manifest.dependencyTokens ?? []) {
    const pin = dependencyPins.get(token.packId);
    if (!pin || pin.kind !== "components") {
      failures.push(
        `Dependency token "${token.packId}/${token.tokenId}" is not resolved from an exact Component Pack pin.`,
      );
    }
  }
  return [...new Set(failures)];
}

function fixtureIsRequired(component: PackComponentV1, field: string): boolean {
  return component.fixtureSchema.type === "object" &&
    component.fixtureSchema.required.includes(field);
}
