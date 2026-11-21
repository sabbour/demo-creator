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
import { validateA2UIBatch, validateA2UIMessageStrings, validateWelcomeA2UIBatch } from "../src/main/a2ui.js";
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

test("A2UI message strings keep the valid card and fall back only when no card is valid", () => {
  const projectVersion = "c".repeat(64);
  const card = [
    JSON.stringify({ version: "1.0", createSurface: { surfaceId: "open-details", catalogId: a2uiCatalogId } }),
    JSON.stringify({
      version: "1.0",
      updateComponents: {
        surfaceId: "open-details",
        components: [{ id: "root", component: "Text", text: "Which layout?" }]
      }
    })
  ];
  const broken = "```json\n{\"createSurface\":";
  const hostile = JSON.stringify({
    version: "1.0",
    createSurface: {
      surfaceId: "hostile",
      catalogId: a2uiCatalogId,
      components: [{ id: "root", component: "Link", url: "https://example.com/" }]
    }
  });

  const salvaged = validateA2UIMessageStrings([broken, hostile, ...card], "request-5", projectVersion);
  assert.equal(salvaged?.surface?.surfaceId, "dc_request5");
  assert.deepEqual(salvaged?.surface?.components, [{ id: "root", component: "Text", text: "Which layout?" }]);

  assert.equal(validateA2UIMessageStrings([broken, hostile], "request-6", projectVersion), null);
  assert.equal(validateA2UIMessageStrings([], "request-7", projectVersion), null);
});

test("Welcome A2UI accepts one bounded project form and preserves the Story profile", () => {
  const formMessage = {
    version: "1.0",
    createSurface: {
      surfaceId: "setup",
      catalogId: a2uiCatalogId,
      sendDataModel: false,
      components: [
        { id: "root", component: "Column", children: ["name", "description", "submit"] },
        {
          id: "name",
          component: "TextField",
          label: "Project name",
          value: { "@path": "/project/name" },
          variant: "shortText"
        },
        {
          id: "description",
          component: "TextField",
          label: "Project description",
          value: { "@path": "/project/description" },
          variant: "longText"
        },
        {
          id: "submit",
          component: "Button",
          child: "submit-label",
          action: {
            functionCall: {
              "@call": "submitProjectSetup",
              catalogId: a2uiCatalogId,
              args: {}
            }
          }
        },
        { id: "submit-label", component: "Text", text: "Create project" }
      ],
      dataModel: { project: { name: "Feature demo", description: "" } }
    }
  };
  const result = validateWelcomeA2UIBatch(
    [JSON.stringify(formMessage)],
    "welcome-request",
    "welcome-context"
  );
  assert.equal(result.surface?.requestId, "welcome-request");
  assert.equal(result.surface?.contextId, "welcome-context");
  assert.deepEqual(result.surface?.dataModel.project, {
    name: "Feature demo",
    description: ""
  });
  assert.equal(result.form?.components.filter((component) => component.component === "TextField").length, 2);

  assert.throws(() => validateA2UIBatch([formMessage], "story-request", "version"));
  const withExtra = structuredClone(formMessage);
  (withExtra.createSurface.components[1] as unknown as Record<string, unknown>).placeholder =
    "Not in the Welcome profile";
  assert.throws(() => validateWelcomeA2UIBatch(
    [JSON.stringify(withExtra)],
    "welcome-request",
    "welcome-context"
  ));
  const incomplete = structuredClone(formMessage);
  incomplete.createSurface.components = incomplete.createSurface.components.filter(
    (component) => component.id !== "description"
  );
  assert.throws(() => validateWelcomeA2UIBatch(
    [JSON.stringify(incomplete)],
    "welcome-request",
    "welcome-context"
  ));
});

test("Welcome A2UI applies only the two project data bindings and rejects deleted surfaces", () => {
  const create = {
    version: "1.0",
    createSurface: { surfaceId: "setup", catalogId: a2uiCatalogId, sendDataModel: false }
  };
  const updates = {
    version: "1.0",
    updateComponents: {
      surfaceId: "setup",
      components: [
        { id: "root", component: "Column", children: ["name", "description", "submit"] },
        {
          id: "name",
          component: "TextField",
          label: "Project name",
          value: { "@path": "/project/name" },
          variant: "shortText"
        },
        {
          id: "description",
          component: "TextField",
          label: "Project description",
          value: { "@path": "/project/description" },
          variant: "longText"
        },
        {
          id: "submit",
          component: "Button",
          child: "submit-label",
          action: { functionCall: { "@call": "submitProjectSetup", args: {} } }
        },
        { id: "submit-label", component: "Text", text: "Create project" }
      ]
    }
  };
  const messages = [
    JSON.stringify(create),
    JSON.stringify({ version: "1.0", updateDataModel: {
      surfaceId: "setup",
      path: "/project/name",
      value: "Author's name"
    } }),
    JSON.stringify({ version: "1.0", updateDataModel: {
      surfaceId: "setup",
      path: "/project/description",
      value: "Author's description"
    } }),
    JSON.stringify(updates)
  ];
  const result = validateWelcomeA2UIBatch(messages, "request", "context");
  assert.deepEqual(result.surface?.dataModel.project, {
    name: "Author's name",
    description: "Author's description"
  });
  assert.throws(() => validateWelcomeA2UIBatch([
    ...messages,
    JSON.stringify({ version: "1.0", deleteSurface: { surfaceId: "setup" } })
  ], "request", "context"));
  assert.throws(() => validateWelcomeA2UIBatch([
    JSON.stringify(create),
    JSON.stringify({ version: "1.0", updateDataModel: {
      surfaceId: "setup",
      path: "/project/other",
      value: "not allowed"
    } })
  ], "request", "context"));
});
