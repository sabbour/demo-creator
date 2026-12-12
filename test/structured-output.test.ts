import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import path from "node:path";
import test from "node:test";
import type { Tool } from "@microsoft/copilot-sdk";
import { generatedChatBatchResponseSchema, resourceMetadataSchema } from "../src/main/copilot.js";
import { generatedChatResponseSchema, generatedStorySchema, normalizeGeneratedChatResponse } from "../src/shared/validation.js";
import { a2uiCatalogId } from "../src/shared/a2ui.js";
import { welcomeProjectSetupResponseSchema } from "../src/shared/welcome-chat.js";
import { z } from "zod";
import {
  grammarSize,
  requestGrammarBudget,
  responseGrammarBudget,
  strictResponseSchema,
  toolGrammarSize,
} from "../src/main/strict-response-schema.js";
import { assembleAgentTaskRuntime } from "../src/main/agent-runtime.js";
import { BrowserAgentControl } from "../src/main/browser-agent-control.js";
import { PackCreatorBrowserOwnerRegistry } from "../src/main/pack-creator-owner.js";
import { PackCreatorWorkspaceService } from "../src/main/pack-creator-workspace.js";
import type { ReferenceBrowserWindow } from "../src/main/reference-browser.js";
import { packCandidateOutputSchemaV1 } from "../src/shared/packs.js";
import { packChatResponseSchemaV1, packIconChatResponseSchemaV2 } from "../src/shared/pack-chat.js";
import { packIntakeResponseSchemaV1 } from "../src/shared/pack-intake.js";

type JsonSchema = Record<string, unknown>;

function assertStrictSchema(schema: JsonSchema, location = "response"): void {
  assert.ok(typeof schema.type === "string" || Array.isArray(schema.type) || Array.isArray(schema.anyOf),
    `${location} must have type or anyOf`);
  if (Array.isArray(schema.anyOf)) {
    schema.anyOf.forEach((branch, index) => assertStrictSchema(branch as JsonSchema, `${location}.anyOf[${index}]`));
  }
  if (schema.type === "object") {
    assert.equal(schema.additionalProperties, false, `${location} must reject extra properties`);
    const properties = schema.properties as Record<string, JsonSchema>;
    assert.ok(properties && typeof properties === "object", `${location} needs properties`);
    assert.deepEqual([...(schema.required as string[] ?? [])].sort(), Object.keys(properties).sort(),
      `${location} must require every property`);
    for (const [name, property] of Object.entries(properties)) assertStrictSchema(property, `${location}.${name}`);
  }
  if (schema.type === "array") {
    assert.ok(schema.items && typeof schema.items === "object", `${location} needs typed items`);
    assertStrictSchema(schema.items as JsonSchema, `${location}.items`);
  }
}

test("every SDK response schema has typed nodes and closed objects with all properties required", () => {
  for (const schema of [generatedStorySchema, generatedChatResponseSchema, generatedChatBatchResponseSchema, resourceMetadataSchema]) {
    assertStrictSchema(schema.toJSONSchema() as JsonSchema);
  }
  assertStrictSchema(welcomeProjectSetupResponseSchema.toJSONSchema() as JsonSchema);
  const welcomeProperties = welcomeProjectSetupResponseSchema.toJSONSchema().properties as Record<string, JsonSchema>;
  assert.deepEqual(Object.keys(welcomeProperties).sort(), ["a2uiMessages", "message"]);
  assert.equal((welcomeProperties.a2uiMessages!.items as JsonSchema).type, "string");
  const emitted = generatedChatResponseSchema.toJSONSchema() as JsonSchema;
  const properties = emitted.properties as Record<string, JsonSchema>;
  assert.deepEqual(Object.keys(properties).sort(), ["a2uiMessages", "message", "story"]);
  const batchProperties = generatedChatBatchResponseSchema.toJSONSchema().properties as Record<string, JsonSchema>;
  assert.deepEqual(Object.keys(batchProperties).sort(), ["editions", "message"]);
  const validBatch = { message: "A **Markdown** reply.", editions: [{ editionId: "edition-1", story: {
    cues: [{ id: "cue", narration: "A plan.", actions: [], componentRef: null }]
  } }] };
  assert.equal(generatedChatBatchResponseSchema.safeParse(validBatch).success, true);
  assert.equal(generatedChatBatchResponseSchema.safeParse({ ...validBatch, extra: true }).success, false);
  assert.equal(generatedChatBatchResponseSchema.safeParse({ editions: validBatch.editions }).success, false);
  assert.equal(generatedChatBatchResponseSchema.safeParse({
    ...validBatch, message: "x".repeat(16_001)
  }).success, false);
  assert.equal(generatedChatBatchResponseSchema.safeParse({ message: "A reply.", editions: [] }).success, false);
  assert.equal((properties.a2uiMessages!.items as JsonSchema).type, "string");
  properties.a2uiMessages!.items = {};
  assert.throws(() => assertStrictSchema(emitted), /response.a2uiMessages.items must have type or anyOf/);

  const openObject = generatedStorySchema.toJSONSchema() as JsonSchema;
  openObject.additionalProperties = true;
  assert.throws(() => assertStrictSchema(openObject), /must reject extra properties/);
  const optionalObject = generatedStorySchema.toJSONSchema() as JsonSchema;
  optionalObject.required = [];
  assert.throws(() => assertStrictSchema(optionalObject), /must require every property/);
});

function rejectedKeywordFindings(schema: unknown, name: string): string[] {
  const rejected = [
    "maxItems", "minimum", "maximum", "oneOf", "$ref", "propertyNames",
  ];
  const findings: string[] = [];
  const walk = (node: unknown, location: string): void => {
    if (!node || typeof node !== "object") return;
    for (const [key, value] of Object.entries(node)) {
      const inProperties = location.endsWith(".properties");
      if (!inProperties && rejected.includes(key)) findings.push(`${location}.${key}`);
      if (!inProperties && key === "minItems" && typeof value === "number" && value > 1) findings.push(`${location}.minItems`);
      if (!inProperties && key === "additionalProperties" && value !== false) findings.push(`${location}.additionalProperties`);
      walk(value, `${location}.${key}`);
    }
  };
  walk(schema, name);
  return findings;
}

test("SDK response schemas omit keywords that model providers reject and keep app-side bounds", () => {
  const findings = Object.entries({
    generatedStorySchema, generatedChatResponseSchema, generatedChatBatchResponseSchema,
    resourceMetadataSchema, welcomeProjectSetupResponseSchema
  }).flatMap(([name, schema]) => rejectedKeywordFindings(schema.toJSONSchema(), name));
  assert.deepEqual(findings, []);

  const wire = { message: "A reply.", story: { cues: [] }, a2uiMessages: Array.from({ length: 32 }, () => "{}") };
  assert.equal(generatedChatResponseSchema.safeParse(wire).success, true);
  assert.equal(generatedChatResponseSchema.safeParse({ ...wire, a2uiMessages: [...wire.a2uiMessages, "{}"] }).success, false);
});

test("JSON-string A2UI transport is decoded and strictly checked without losing a valid story", () => {
  const story = { cues: [{ id: "cue", narration: "A plan.", actions: [], componentRef: null }] };
  const message = {
    version: "1.0",
    createSurface: { surfaceId: "surface", catalogId: a2uiCatalogId }
  };
  const wire = { message: "A **Markdown** reply.", story, a2uiMessages: [JSON.stringify(message)] };
  assert.equal(generatedChatResponseSchema.safeParse(wire).success, true);
  assert.deepEqual(normalizeGeneratedChatResponse(wire).a2uiMessages, [message]);
  assert.equal(generatedChatResponseSchema.safeParse({ ...wire, a2uiMessages: [message] }).success, false);
  for (const invalid of ["{broken", JSON.stringify({ ...message, extra: true }), JSON.stringify({
    version: "1.0", updateComponents: { surfaceId: "surface", components: [{
      id: "root", component: "Text", text: "Unsafe link", url: "https://example.test"
    }] }
  })]) {
    const normalized = normalizeGeneratedChatResponse({ ...wire, a2uiMessages: [invalid] });
    assert.deepEqual(normalized.story.cues[0], { id: "cue", narration: "A plan.", actions: [] });
    assert.equal(normalized.a2uiMessages, undefined);
  }
});

test("strict Pack wire schemas meet provider rules and decode back to app values", () => {
  for (const [name, schema] of Object.entries({
    packCandidateOutputSchemaV1, packChatResponseSchemaV1, packIconChatResponseSchemaV2, packIntakeResponseSchemaV1
  })) {
    const wire = strictResponseSchema(schema).toJSONSchema();
    assertStrictSchema(wire, name);
    assert.deepEqual(rejectedKeywordFindings(wire, name), []);
    assert.deepEqual(grammarConstraintFindings(wire, name), []);
    assert.ok(grammarSize(wire) <= 3500, `${name} grammar is ${grammarSize(wire)} characters`);
  }

  const large = z.object(Object.fromEntries(Array.from({ length: 150 }, (_, index) =>
    [`descriptive_property_name_${index}`, index % 2 ? z.string().optional() : z.string()])));
  const app = z.object({
    title: z.string(),
    note: z.string().optional(),
    kind: z.discriminatedUnion("type", [
      z.object({ type: z.literal("a"), count: z.number().max(3) }),
      z.object({ type: z.literal("b"), labels: z.record(z.string(), z.string()) }),
    ]),
    large,
  });

  function grammarConstraintFindings(schema: unknown, name: string): string[] {
    const rejected = ["pattern", "format", "minLength", "maxLength"];
    const findings: string[] = [];
    const walk = (node: unknown, location: string): void => {
      if (!node || typeof node !== "object") return;
      for (const [key, value] of Object.entries(node)) {
        if (!location.endsWith(".properties") && rejected.includes(key)) findings.push(`${location}.${key}`);
        walk(value, `${location}.${key}`);
      }
    };
    walk(schema, name);
    return findings;
  }
  const strict = strictResponseSchema(app);
  const wire = strict.toJSONSchema();
  assertStrictSchema(wire);
  assert.ok(grammarSize(wire) <= 3500);
  const properties = wire.properties as Record<string, JsonSchema>;
  assert.equal(properties.large!.type, "string");
  assert.match(String(properties.large!.description), /descriptive_property_name_149/u);
  assert.equal((properties.title as JsonSchema).type, "string");

  const largeValue = Object.fromEntries(Array.from({ length: 150 }, (_, index) =>
    [`descriptive_property_name_${index}`, index % 2 ? null : `value ${index}`]));
  const decoded = strict.parse({
    title: "Title",
    note: null,
    kind: { type: "b", labels: JSON.stringify({ east: "East" }) },
    large: JSON.stringify(largeValue),
  }) as z.infer<typeof app>;
  assert.equal("note" in decoded, false);
  assert.deepEqual(decoded.kind, { type: "b", labels: { east: "East" } });
  assert.equal(Object.keys(decoded.large).length, 75);
  assert.equal(decoded.large.descriptive_property_name_148, "value 148");
  assert.throws(() => strict.parse({
    title: "Title", note: null, kind: { type: "a", count: 4 }, large: JSON.stringify(largeValue),
  }));
});

function packRequestTools(): { intake: Tool[]; workspace: Tool[] } {
  const window = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    webContents: Object.assign(new EventEmitter(), { isDestroyed: () => false }),
  }) as unknown as ReferenceBrowserWindow;
  const owners = new PackCreatorBrowserOwnerRegistry();
  owners.bindIntake(window, "intake-grammar", 0);
  const owner = { kind: "pack" as const, id: "intake-grammar", generation: 1 };
  const browser = new BrowserAgentControl({
    getTarget: () => null,
    getOwnerToken: () => owner,
    onStateChanged: () => {},
  });
  const iconSnapshot = {
    schemaVersion: 2,
    kind: "icon-collection",
    workspaceId: "icon-grammar",
    revision: 0,
  };
  const workspace = new PackCreatorWorkspaceService({
    store: {} as never,
    model: {} as never,
    isCopilotReady: () => true,
    createEvidenceStore: () => ({}) as never,
    browserOwners: owners,
    workspaceOwnerDirectory: "Q:\\Git\\demo-creator",
    workspaceAgent: {
      operateWorkspace: async () => { throw new Error("Not used."); },
      operateIconWorkspace: async () => { throw new Error("Not used."); },
      runIconWorkspace: async () => { throw new Error("Not used."); },
    } as never,
    getIconCollections: () => ({
      currentSnapshot: (candidate: unknown) => candidate === window ? iconSnapshot : null,
    }) as never,
    onSnapshot: () => {},
  });
  // Same provider order as setBrowserToolsProvider in src/main/app.ts.
  const provided = () => [
    ...browser.packTools(owner),
    ...workspace.canvasTools(window),
    ...workspace.acquisitionTools(window),
    ...workspace.componentEvidenceTools(window),
    ...workspace.workspaceTools(window),
    ...workspace.iconWorkspaceTools(window),
  ];
  const intake = provided();
  owners.clear(window);
  owners.bindWorkspace(window, "icon-grammar", 0);
  return { intake, workspace: provided() };
}

// 5207 is the largest request measured to pass live (pack-intake); pack-icons-chat failed at 6472.
test("each Pack task request fits the 5207-character strict grammar budget with its tools", () => {
  const provided = packRequestTools();
  const agentRuntimeDirectory = path.join(process.cwd(), "resources", "agent-runtime");
  const sizes: Record<string, number> = {};
  for (const [taskName, schema, browserTools] of [
    ["pack-intake", packIntakeResponseSchemaV1, provided.intake],
    ["pack-candidate", packCandidateOutputSchemaV1, provided.intake],
    ["pack-components-chat", packChatResponseSchemaV1, provided.workspace],
    ["pack-icons-chat", packIconChatResponseSchemaV2, provided.workspace],
  ] as const) {
    const { tools } = assembleAgentTaskRuntime(taskName, { agentRuntimeDirectory, browserTools });
    const wire = strictResponseSchema(schema, responseGrammarBudget(tools)).toJSONSchema();
    assertStrictSchema(wire, taskName);
    sizes[taskName] = grammarSize(wire) + toolGrammarSize(tools);
    assert.ok(sizes[taskName] <= requestGrammarBudget,
      `${taskName} sends ${sizes[taskName]} grammar characters with ${tools.length} tools`);
  }
  const iconTools = assembleAgentTaskRuntime("pack-icons-chat", {
    agentRuntimeDirectory,
    browserTools: provided.workspace,
  }).tools;
  assert.ok(iconTools.some((tool) => tool.name === "pack_download_icons"));
  assert.ok(grammarSize(strictResponseSchema(packIconChatResponseSchemaV2).toJSONSchema()) +
    toolGrammarSize(iconTools) > requestGrammarBudget,
  "the fixed response budget alone must exceed the request budget for pack-icons-chat");
});

test("a tool-sized response budget keeps icon chat changes decodable", () => {
  const strict = strictResponseSchema(packIconChatResponseSchemaV2, 2000);
  const wire = strict.toJSONSchema();
  assert.ok(grammarSize(wire) <= 2000);
  const change = {
    kind: "acquire-browser-inventory",
    sourceLabel: "iconcloud.design",
    pageUrl: "https://iconcloud.design/browse/azure-icons",
    inventoryHash: "a".repeat(64),
    expectedCount: 12,
    sourceTotal: null,
    unresolved: null,
    autoBuildAfterAcquire: null,
  };
  const decoded = strict.parse({
    message: "Acquire the discovered icons.",
    changeSet: { summary: "Acquire the discovered icons.", change: JSON.stringify(change) },
    choice: null,
    a2uiMessages: null,
  }) as { changeSet: { change: Record<string, unknown> } };
  assert.deepEqual(decoded.changeSet.change, {
    kind: "acquire-browser-inventory",
    sourceLabel: "iconcloud.design",
    pageUrl: "https://iconcloud.design/browse/azure-icons",
    inventoryHash: "a".repeat(64),
    expectedCount: 12,
    sourceTotal: null,
    unresolved: null,
  });
  assert.throws(() => strict.parse({
    message: "Acquire the discovered icons.",
    changeSet: {
      summary: "Acquire the discovered icons.",
      change: JSON.stringify({ ...change, inventoryHash: "abc" }),
    },
    choice: null,
    a2uiMessages: null,
  }));
});

test("strict intake decode preserves full validation and round-trips icon acquisition and choice", () => {
  const strict = strictResponseSchema(packIntakeResponseSchemaV1);
  const valid = {
    message: "Review the discovered icon inventory.",
    kind: "icons",
    scope: {
      kind: "icons",
      productName: "Azure icons",
      surfaces: ["Reference browser"],
      references: ["https://iconcloud.design/browse/azure-icons"],
      version: "1.0.0",
      intendedContents: "All Azure icons",
    },
    changeSet: {
      summary: "Acquire the discovered icon inventory.",
      change: {
        kind: "acquire-browser-inventory",
        sourceLabel: "IconCloud Azure icons",
        pageUrl: "https://iconcloud.design/browse/azure-icons",
        inventoryHash: "a".repeat(64),
        expectedCount: 1466,
        sourceTotal: 1466,
        unresolved: [],
      },
    },
    choice: {
      question: "Use this inventory?",
      options: [
        { optionId: "option-approve", label: "Use inventory", effect: "approve-change", detail: null, disclosure: null },
        { optionId: "option-retry", label: "Retry discovery", effect: "retry-discovery", detail: null, disclosure: null },
      ],
    },
    a2uiMessages: [],
  };
  assert.deepEqual(strict.parse(valid), valid);
  assert.throws(() => strict.parse({
    ...valid,
    changeSet: {
      ...valid.changeSet,
      change: { ...valid.changeSet.change, pageUrl: "not a url" },
    },
  }));
  assert.throws(() => strict.parse({
    ...valid,
    changeSet: {
      ...valid.changeSet,
      change: { ...valid.changeSet.change, inventoryHash: "abc" },
    },
  }));
  assert.throws(() => strict.parse({
    ...valid,
    choice: {
      ...valid.choice,
      options: [{ ...valid.choice.options[0], optionId: "1bad" }, valid.choice.options[1]],
    },
  }));
});

test("a JSON text field that the model returns as a JSON value decodes back to text", () => {
  const schema = z.object({ message: z.string(), a2uiMessages: z.array(z.string()) }).strict();
  const message = { version: "v0.9", createSurface: { surfaceId: "choice" } };
  for (const budget of [3500, 20]) {
    const strict = strictResponseSchema(schema, budget);
    const decoded = strict.parse(budget === 20
      ? { message: "Sign in.", a2uiMessages: JSON.stringify([message]) }
      : { message: "Sign in.", a2uiMessages: [message] }) as { a2uiMessages: string[] };
    assert.deepEqual(decoded.a2uiMessages.map((item) => JSON.parse(item) as unknown), [message], `budget ${budget}`);
  }
});
