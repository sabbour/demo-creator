import assert from "node:assert/strict";
import test from "node:test";
import { generatedChatBatchResponseSchema, resourceMetadataSchema } from "../src/main/copilot.js";
import { generatedChatResponseSchema, generatedStorySchema, normalizeGeneratedChatResponse } from "../src/shared/validation.js";
import { a2uiCatalogId } from "../src/shared/a2ui.js";
import { welcomeProjectSetupResponseSchema } from "../src/shared/welcome-chat.js";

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

test("SDK response schemas omit keywords that model providers reject and keep app-side bounds", () => {
  const rejected = ["maxItems", "minimum", "maximum", "oneOf", "$ref", "propertyNames"];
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
  for (const [name, schema] of Object.entries({
    generatedStorySchema, generatedChatResponseSchema, generatedChatBatchResponseSchema,
    resourceMetadataSchema, welcomeProjectSetupResponseSchema
  })) walk(schema.toJSONSchema(), name);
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
