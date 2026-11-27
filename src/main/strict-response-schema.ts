import type { z } from "zod";

type JsonSchema = Record<string, unknown>;

export interface StrictResponseSchema {
  readonly _output: unknown;
  toJSONSchema(): JsonSchema;
  parse(value: unknown): unknown;
}

// Model providers reject these keywords in strict structured output. The app schema still enforces them after decode.
const removedKeywords = new Set([
  "$defs", "definitions", "maxItems", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf",
  "propertyNames", "pattern", "format", "minLength", "maxLength",
]);
const jsonTextDescription = "JSON text. Demo Creator parses this text as JSON and validates the result.";
// Providers compile response schemas and strict tool parameters into one grammar and reject large grammars.
// Keep the response schema budget below 3500 because strict tool parameter schemas share the same limit.
const grammarBudget = 3500;
// Response plus tool grammar for one request: the largest live pass (pack-intake, 5207).
// pack-icons-chat failed live at 6472 with "The compiled grammar is too large".
export const requestGrammarBudget = 5207;

function isRecord(value: unknown): value is JsonSchema {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function grammarSize(node: unknown): number {
  return JSON.stringify(node, (key, value: unknown) =>
    key === "description" && typeof value === "string" ? undefined : value).length;
}

export function toolGrammarSize(tools: readonly { parameters?: unknown }[]): number {
  return tools.reduce((total, tool) => total + grammarSize(tool.parameters ?? {}), 0);
}

/** The response grammar budget left after the request's tool parameter schemas. */
export function responseGrammarBudget(tools: readonly { parameters?: unknown }[]): number {
  return Math.max(0, Math.min(grammarBudget, requestGrammarBudget - toolGrammarSize(tools)));
}

interface CollapseSite {
  readonly holder: Record<string, unknown> | unknown[];
  readonly key: string | number;
  readonly node: JsonSchema;
  readonly saving: number;
}

function allowsNull(node: JsonSchema): boolean {
  if (node.type === "null" || (Array.isArray(node.type) && node.type.includes("null"))) return true;
  return Array.isArray(node.anyOf) && node.anyOf.some((branch) => isRecord(branch) && allowsNull(branch));
}

class StrictSchemaConverter {
  readonly jsonText = new WeakSet<JsonSchema>();
  readonly collapsed = new WeakMap<JsonSchema, JsonSchema>();
  readonly nullMeansOmitted = new WeakMap<JsonSchema, Set<string>>();

  constructor(private readonly root: JsonSchema) {}

  /** Moves the smallest sufficient subtrees into JSON text until the wire schema fits the grammar budget. */
  fit(wire: JsonSchema, budget: number): JsonSchema {
    for (let size = grammarSize(wire); size > budget; size = grammarSize(wire)) {
      const sites = this.collapseSites(wire);
      if (!sites.length) break;
      const sufficient = sites.filter((site) => site.saving >= size - budget);
      const site = sufficient.length
        ? sufficient.reduce((best, item) => item.saving < best.saving ? item : best)
        : sites.reduce((best, item) => item.saving > best.saving ? item : best);
      const text = {
        type: "string",
        description: `JSON text for a value that matches this JSON Schema: ${JSON.stringify(site.node)} ${jsonTextDescription}`,
      };
      this.jsonText.add(text);
      this.collapsed.set(text, site.node);
      (site.holder as Record<string | number, unknown>)[site.key] = text;
    }
    return wire;
  }

  private collapseSites(node: JsonSchema, sites: CollapseSite[] = []): CollapseSite[] {
    const visit = (holder: Record<string, unknown> | unknown[], key: string | number, child: unknown, siblings?: unknown[]) => {
      if (!isRecord(child) || this.jsonText.has(child)) return;
      const structured = child.type === "object" || child.type === "array" || Array.isArray(child.anyOf);
      const ambiguous = siblings?.some((sibling) => sibling !== child && isRecord(sibling) &&
        (this.jsonText.has(sibling) || sibling.type === "string"));
      if (structured && !ambiguous) {
        sites.push({ holder, key, node: child, saving: grammarSize(child) - grammarSize({ type: "string" }) });
      }
      this.collapseSites(child, sites);
    };
    if (isRecord(node.properties)) {
      const properties = node.properties;
      for (const [key, child] of Object.entries(properties)) visit(properties, key, child);
    }
    if (isRecord(node.items)) visit(node, "items", node.items);
    if (Array.isArray(node.anyOf)) node.anyOf.forEach((child, index) => visit(node.anyOf as unknown[], index, child, node.anyOf as unknown[]));
    return sites;
  }

  convert(node: unknown): JsonSchema {
    if (!isRecord(node)) return this.asJsonText(undefined);
    if (typeof node.$ref === "string") return this.asJsonText(node, this.definition(node.$ref));
    if (Array.isArray(node.allOf) || Array.isArray(node.prefixItems)) return this.asJsonText(node);
    const branches = Array.isArray(node.oneOf) ? node.oneOf : Array.isArray(node.anyOf) ? node.anyOf : undefined;
    if (branches) {
      return { ...this.copyKeywords(node, ["oneOf", "anyOf"]), anyOf: branches.map((branch) => this.convert(branch)) };
    }
    if (node.type === "object") return this.convertObject(node);
    if (node.type === "array") {
      if (!isRecord(node.items)) return this.asJsonText(node);
      const array = { ...this.copyKeywords(node, ["items", "minItems"]), items: this.convert(node.items) };
      return typeof node.minItems === "number" && node.minItems <= 1 ? { ...array, minItems: node.minItems } : array;
    }
    if (node.type === undefined && node.const === undefined && !Array.isArray(node.enum)) return this.asJsonText(node);
    return this.copyKeywords(node, []);
  }

  private convertObject(node: JsonSchema): JsonSchema {
    const open = node.additionalProperties !== undefined && node.additionalProperties !== false;
    if (open || node.propertyNames !== undefined || (node.properties === undefined && node.additionalProperties !== false)) {
      return this.asJsonText(node);
    }
    const source = isRecord(node.properties) ? node.properties : {};
    const required = new Set(Array.isArray(node.required) ? node.required : []);
    const properties: JsonSchema = {};
    const omitted = new Set<string>();
    for (const [key, property] of Object.entries(source)) {
      const converted = this.convert(property);
      if (required.has(key) || allowsNull(converted)) {
        properties[key] = converted;
      } else {
        properties[key] = { anyOf: [converted, { type: "null" }] };
        omitted.add(key);
      }
    }
    const object = {
      ...this.copyKeywords(node, ["properties", "required", "additionalProperties"]),
      properties,
      required: Object.keys(properties),
      additionalProperties: false,
    };
    if (omitted.size) this.nullMeansOmitted.set(object, omitted);
    return object;
  }

  private copyKeywords(node: JsonSchema, skipped: string[]): JsonSchema {
    return Object.fromEntries(Object.entries(node).filter(([key]) => !removedKeywords.has(key) && !skipped.includes(key)));
  }

  private definition(reference: string): JsonSchema | undefined {
    const match = /^#\/(\$defs|definitions)\/([^/]+)$/u.exec(reference);
    const definitions = match ? this.root[match[1]!] : undefined;
    const definition = isRecord(definitions) ? definitions[match![2]!] : undefined;
    return isRecord(definition) ? definition : undefined;
  }

  private asJsonText(node: JsonSchema | undefined, definition?: JsonSchema): JsonSchema {
    const described = [node?.description, definition?.description].find((value) => typeof value === "string");
    const text = { type: "string", description: described ? `${described} ${jsonTextDescription}` : jsonTextDescription };
    this.jsonText.add(text);
    return text;
  }

  decode(node: JsonSchema, value: unknown): unknown {
    if (this.jsonText.has(node)) {
      let parsed = value;
      if (typeof value === "string") {
        try { parsed = JSON.parse(value) as unknown; } catch { return value; }
      }
      const subtree = this.collapsed.get(node);
      return subtree ? this.decode(subtree, parsed) : parsed;
    }
    if (Array.isArray(node.anyOf)) {
      let branch = node.anyOf.find((candidate) => isRecord(candidate) && this.matches(candidate, value));
      if (!branch) {
        const collapsed = node.anyOf.find((candidate) => isRecord(candidate) && this.jsonText.has(candidate));
        if (isRecord(collapsed) && typeof value === "string") branch = collapsed;
      }
      return isRecord(branch) ? this.decode(branch, value) : value;
    }
    if (node.type === "array" && Array.isArray(value) && isRecord(node.items)) {
      const items = node.items;
      return value.map((item) => this.decode(items, item));
    }
    if (node.type === "object" && isRecord(value) && isRecord(node.properties)) {
      const properties = node.properties;
      const omitted = this.nullMeansOmitted.get(node);
      const decoded: JsonSchema = {};
      for (const [key, item] of Object.entries(value)) {
        const property = Object.hasOwn(properties, key) ? properties[key] : undefined;
        if (item === null && omitted?.has(key)) continue;
        let encoded = item;
        if (typeof item === "string" && isRecord(property) &&
            (property.type === "object" || property.type === "array" ||
             (Array.isArray(property.anyOf) && property.anyOf.some((branch) =>
               isRecord(branch) && (branch.type === "object" || branch.type === "array"))))) {
          try { encoded = JSON.parse(item) as unknown; } catch {
            encoded = item;
          }
        }
        decoded[key] = isRecord(property) ? this.decode(property, encoded) : encoded;
      }
      return decoded;
    }
    if (node.type === "string" && value !== null && typeof value === "object") {
      // Some models return a JSON text field, such as an A2UI message, as the JSON value itself.
      return JSON.stringify(value);
    }
    return value;
  }

  private matches(node: JsonSchema, value: unknown): boolean {
    if (this.jsonText.has(node)) return value !== null;
    if (Array.isArray(node.anyOf)) return node.anyOf.some((branch) => isRecord(branch) && this.matches(branch, value));
    if ("const" in node) return Object.is(node.const, value);
    if (Array.isArray(node.enum)) return node.enum.includes(value);
    const types = Array.isArray(node.type) ? node.type : [node.type];
    return types.some((type) => {
      switch (type) {
        case "null": return value === null;
        case "string": return typeof value === "string";
        case "boolean": return typeof value === "boolean";
        case "number": return typeof value === "number";
        case "integer": return Number.isInteger(value);
        case "array": return Array.isArray(value);
        case "object": {
          if (!isRecord(value) || !isRecord(node.properties)) return false;
          const properties = node.properties;
          return Object.keys(value).every((key) => Object.hasOwn(properties, key)) &&
            Object.entries(properties).every(([key, property]) =>
              !isRecord(property) || !("const" in property) || Object.is(property.const, value[key]));
        }
        default: return false;
      }
    });
  }
}

const cache = new WeakMap<z.ZodType, Map<number, StrictResponseSchema>>();

/**
 * Converts an app response schema to the strict JSON Schema subset that model providers accept.
 * The wire schema omits app-side bounds, sends optional fields as nullable, and carries recursive
 * or open values as JSON text. `parse` reverses those changes, then runs the original schema.
 * Pass `budget` from `responseGrammarBudget` so the response and the request's tools fit together.
 */
export function strictResponseSchema(schema: z.ZodType, budget = grammarBudget): StrictResponseSchema {
  const byBudget = cache.get(schema) ?? new Map<number, StrictResponseSchema>();
  cache.set(schema, byBudget);
  const cached = byBudget.get(budget);
  if (cached) return cached;
  const source = schema.toJSONSchema() as JsonSchema;
  const converter = new StrictSchemaConverter(source);
  const wire = converter.fit(converter.convert(source), budget);
  const strict: StrictResponseSchema = {
    _output: undefined,
    toJSONSchema: () => structuredClone(wire),
    parse: (value) => schema.parse(converter.decode(wire, value)),
  };
  byBudget.set(budget, strict);
  return strict;
}
