import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import test from "node:test";
import agentToRenderer from "../src/shared/a2ui/upstream/v1_0/agent_to_renderer.json";
import basicCatalog from "../src/shared/a2ui/upstream/v1_0/basic_catalog.json";
import catalogDefinition from "../src/shared/a2ui/upstream/v1_0/catalog_definition.json";
import commonTypes from "../src/shared/a2ui/upstream/v1_0/common_types.json";
import manifest from "../src/shared/a2ui/upstream/v1_0/manifest.json";
import appCatalog from "../src/shared/a2ui/v1_0/catalog.json";
import { validateA2UIBatch } from "../src/main/a2ui.js";
import { a2uiCatalogId } from "../src/shared/a2ui.js";

const upstreamSchemaBase = "https://a2ui.org/specification/v1_0/";

function officialMessageValidator(catalog: object): (message: unknown) => boolean {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  addFormats(ajv);
  ajv.addSchema({ ...commonTypes, $id: `${upstreamSchemaBase}common_types.json` });
  ajv.addSchema({ ...catalog, $id: `${upstreamSchemaBase}catalog.json` });
  return ajv.compile({
    ...agentToRenderer,
    $id: `${upstreamSchemaBase}agent_to_renderer.json`
  });
}

test("A2UI 1.0 upstream schemas, catalog, and fixtures match the pinned digests", async () => {
  assert.equal(manifest.protocolVersion, "1.0");
  assert.equal(manifest.upstreamStatus, "Release Candidate");
  assert.equal(manifest.revision, "d42d7bc19a54ac704480266a935b5e8738c1be7c");
  assert.equal(manifest.runtimeSchemaFetch, false);

  for (const entry of [...manifest.files, ...manifest.fixtures]) {
    const file = path.resolve(
      process.cwd(),
      entry.path.startsWith("test/")
        ? entry.path
        : path.join("src/shared/a2ui/upstream/v1_0", entry.path)
    );
    const source = await readFile(file);
    const digest = createHash("sha256").update(source).digest("hex");
    assert.equal(digest, entry.sha256, `${entry.path} digest changed`);
  }
});

test("the app-owned A2UI catalog conforms to the pinned 1.0 catalog schema", () => {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  addFormats(ajv);
  ajv.addSchema({
    ...commonTypes,
    $id: `${upstreamSchemaBase}common_types.json`
  });
  const validate = ajv.compile({
    ...catalogDefinition,
    $id: `${upstreamSchemaBase}catalog_definition.json`
  });
  assert.equal(validate(appCatalog), true, JSON.stringify(validate.errors));
});

test("the official A2UI 1.0 contact-form fixture conforms to upstream message schemas", async () => {
  const source = await readFile(
    path.resolve(process.cwd(), "test/fixtures/a2ui/v1_0/contact_form_example.jsonl"),
    "utf8"
  );
  const validate = officialMessageValidator(basicCatalog);
  for (const line of source.trim().split(/\r?\n/)) {
    assert.equal(validate(JSON.parse(line) as unknown), true);
  }
});

test("bounded A2UI 1.0 messages create a safe local surface and reject hostile actions", () => {
  const requestId = "request-1";
  const projectVersion = "a".repeat(64);
  const messages = [
    {
      version: "1.0",
      createSurface: { surfaceId: "model-surface", catalogId: a2uiCatalogId }
    },
    {
      version: "1.0",
      updateComponents: {
        surfaceId: "model-surface",
        components: [
          { id: "root", component: "Column", children: ["title", "open"] },
          { id: "title", component: "Text", text: "Review the story", variant: "body" },
          {
            id: "open",
            component: "Button",
            child: "open-label",
            action: {
              functionCall: {
                "@call": "openCurrentEditor",
                catalogId: a2uiCatalogId,
                args: {}
              }
            }
          },
          { id: "open-label", component: "Text", text: "Open edition editor" }
        ]
      }
    }
  ];

  const result = validateA2UIBatch(messages, requestId, projectVersion);
  assert.equal(result.deleted, false);
  assert.equal(result.surface?.requestId, requestId);
  assert.equal(result.surface?.projectVersion, projectVersion);
  assert.equal(result.surface?.surfaceId, "dc_request1");
  assert.equal(result.surface?.root, "root");
  assert.equal(result.surface?.components.length, 4);

  const hostile = structuredClone(messages) as Array<Record<string, unknown>>;
  const update = hostile[1]?.["updateComponents"] as {
    components: Array<Record<string, unknown>>;
  };
  update.components[2]!.action = {
    event: { name: "sendToExternalService" }
  };
  assert.throws(() => validateA2UIBatch(hostile, requestId, projectVersion));
});

test("A2UI 1.0 lifecycle updates and deletion stay bound to one surface", () => {
  const projectVersion = "b".repeat(64);
  const valid = validateA2UIBatch([
    {
      version: "1.0",
      createSurface: { surfaceId: "surface", catalogId: a2uiCatalogId }
    },
    {
      version: "1.0",
      updateComponents: {
        surfaceId: "surface",
        components: [{ id: "root", component: "Text", text: "First" }]
      }
    },
    {
      version: "1.0",
      updateComponents: {
        surfaceId: "surface",
        components: [{ id: "root", component: "Text", text: "Updated" }]
      }
    }
  ], "request-2", projectVersion);
  assert.equal(valid.surface?.components[0]?.component, "Text");
  assert.equal(
    valid.surface?.components[0]?.component === "Text" ? valid.surface.components[0].text : "",
    "Updated"
  );

  assert.deepEqual(validateA2UIBatch([
    {
      version: "1.0",
      createSurface: { surfaceId: "surface", catalogId: a2uiCatalogId }
    },
    {
      version: "1.0",
      deleteSurface: { surfaceId: "surface" }
    }
  ], "request-3", projectVersion), { deleted: true });

  assert.throws(() => validateA2UIBatch([
    {
      version: "1.0",
      createSurface: { surfaceId: "surface", catalogId: a2uiCatalogId }
    },
    {
      version: "1.0",
      updateComponents: {
        surfaceId: "other-surface",
        components: [{ id: "root", component: "Text", text: "Wrong target" }]
      }
    }
  ], "request-4", projectVersion));
});
