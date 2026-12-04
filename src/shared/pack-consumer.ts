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
  type PackDependencyConsumerManifestV2,
} from "./pack-dependency.js";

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
    if (!inventory.has(`${usage.packId}\0${usage.iconId}`)) {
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

function jsonType(schema: z.infer<typeof packLocalSchemaV1>): string {
  if (schema.type === "array") return `${jsonType(schema.items)}[]`;
  if (schema.type === "object") {
    return `{ ${Object.entries(schema.properties).map(([key, value]) =>
      `${key}${schema.required.includes(key) ? "" : "?"}: ${jsonType(value)}`).join("; ")} }`;
  }
  if (schema.enum?.length) return schema.enum.map((value) => JSON.stringify(value)).join(" | ");
  return schema.type;
}

function apiFor(component: PackComponentV1, profiles: string[]) {
  const fixtureSchema = component.fixtureSchema;
  if (fixtureSchema.type !== "object") throw new Error("A public component needs an object fixture schema.");
  const props = Object.entries(fixtureSchema.properties).map(([name, schema]) => ({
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
  const slots = Object.entries(fixtureSchema.properties)
    .filter(([, schema]) => schema.type === "object" || schema.type === "array")
    .map(([name, schema]) => ({
      name,
      type: jsonType(schema),
      description: `Structured content accepted by ${component.componentId}.${name}.`,
    }));
  return {
    props,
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
    const api = apiFor(component, profiles);
    return {
      componentId: component.componentId,
      sourcePath: component.sourceEntry,
      exportName: "default",
      usage: `Render ${component.name} with synthetic fixture content and the existing local control state.`,
      supportedProfiles: profiles,
      api: {
        props: api.props,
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
        props: [{ name: "slots", type: "{ [regionId: string]: React.ReactNode }", required: false, description: "New content for each named region." }],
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
    const fixture = sourceComponent.testFixtures[0]?.values ?? {};
    files.push({
      path: component.examplePath,
      role: "source",
      content: [
        'import React from "react";',
        `import ${JSON.stringify(relativeToConsumer(component.examplePath, "consumer/tokens.css"))};`,
        `import ${exportId(component.componentId)} from ${JSON.stringify(source)};`,
        "",
        `export default function ${exportId(component.componentId, "example")}() {`,
        `  return <div data-demo-pack=${JSON.stringify(scopeId)}><${exportId(component.componentId)} {...${JSON.stringify(fixture)}} /></div>;`,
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
    const pattern = patterns.patterns.find((item) => item.patternId === template.patternId)!;
    const layout = pattern.layouts[0]!;
    const slots = template.slots.map((slot) => `    "${slot.regionId}": React.ReactNode;`).join("\n");
    const renderedRegions = [...layout.regions].sort((a, b) => a.order - b.order).map((region) => {
      const placement = layout.placements
        .filter((item) => item.regionId === region.regionId)
        .sort((a, b) => a.order - b.order)[0];
      const componentIndex = placement ? template.componentIds.indexOf(placement.componentId) : -1;
      const componentProps = placement
        ? candidate.components.find((item) => item.componentId === placement.componentId)?.testFixtures[0]?.values ?? {}
        : {};
      const content = componentIndex >= 0
        ? `<${importNames[componentIndex]} {...${JSON.stringify(componentProps)}} />`
        : "null";
      return `      <section className=${JSON.stringify(`pack-region-${safeId(region.regionId)}`)} data-region=${JSON.stringify(region.regionId)} key=${JSON.stringify(region.regionId)}>{slots?.[${JSON.stringify(region.regionId)}] ?? ${content}}</section>`;
    });
    files.push({
      path: sourcePath,
      role: "source",
      content: [
        'import React from "react";',
        `import ${JSON.stringify(relativeToConsumer(sourcePath, "consumer/tokens.css"))};`,
        `import "./${template.templateId}.css";`,
        ...imports,
        "",
        `export interface ${template.exportName}Props {`,
        `  slots?: Partial<{`,
        slots,
        "  }>;",
        "}",
        "",
        `export function ${template.exportName}({ slots = {} }: ${template.exportName}Props) {`,
        "  return (",
        `    <main data-demo-pack=${JSON.stringify(scopeId)} data-pattern=${JSON.stringify(pattern.patternId)}>`,
        ...renderedRegions,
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
        ...layout.regions.map((region) => {
          const gaps = region.spacingTokenIds
            .map((tokenId) => tokenRecords.find((token) => token.tokenId === tokenId))
            .filter((token): token is NonNullable<typeof token> => token !== undefined);
          return `[data-demo-pack="${scopeId}"] .pack-region-${safeId(region.regionId)} { ${gaps.length
            ? `gap: var(${gaps[0]!.cssProperty});`
            : ""} }`;
        }),
      ].join("\n"),
    });
    files.push({
      path: template.examplePath,
      role: "source",
      content: [
        'import React from "react";',
        `import { ${template.exportName} } from ${JSON.stringify(relativeToConsumer(template.examplePath, sourcePath))};`,
        "",
        `export default function ${exportId(template.templateId, "example")}() {`,
        `  return <${template.exportName} slots={{ ${template.slots.map((slot) => `${JSON.stringify(slot.regionId)}: <div>New scenario content</div>`).join(", ")} }} />;`,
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
    if (layout.form && (!composition.validation.fieldIds?.length ||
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
