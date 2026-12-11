import assert from "node:assert/strict";
import { test } from "node:test";
import {
  PackConsumerSmokeTest,
  type PackConsumerSmokeAdapter,
} from "../src/main/pack-consumer-smoke-test.js";
import type { PackDraftPackageV1 } from "../src/main/pack-store.js";
import type { PackConsumerCheckRecipeV1 } from "../src/shared/pack-usability.js";

const sha256 = () => "a".repeat(64);
const recipe: PackConsumerCheckRecipeV1 = {
  schemaVersion: 1,
  kind: "static",
  recipeId: "static",
  seed: "seed",
  templateId: "overview",
  profileId: "desktop",
  requiredComponentIds: ["row"],
  expectedVisibleResults: ["alpha", "beta"],
  inputs: [
    { inputId: "one", values: { title: "alpha" } },
    { inputId: "two", values: { title: "beta" } },
  ],
  steps: [
    { kind: "render", inputId: "one" },
    { kind: "render", inputId: "two" },
  ],
};
const identity = {
  identityId: "overview-desktop-row",
  templateId: "overview",
  componentId: "row",
  placementId: "row",
  regionId: "content",
  exportName: "Row",
};
const draft = {
  manifest: {
    consumerManifestPath: "consumer/manifest.json",
    identity: { packId: "pack", version: "1.0.0" },
    runtimeManifestHash: "a".repeat(64),
    dependencies: [],
    components: [{ sourceEntry: "src/row.tsx", stylePaths: [] }],
  },
  manifestYaml: "manifest",
  files: [{
    path: "consumer/manifest.json",
    bytes: new TextEncoder().encode(JSON.stringify({
      schemaVersion: 2,
      packId: "pack",
      packVersion: "1.0.0",
      dependencies: [],
      dependencyIcons: [],
      componentIconUsage: [],
      templateIconUsage: [],
      dependencyComponents: [],
      dependencyTokens: [],
      components: [{
        componentId: "row", sourcePath: "src/row.tsx", exportName: "Row",
        usage: "Rows", supportedProfiles: ["desktop"],
        api: { props: [], slots: [], events: [], variants: [], states: [] },
        examplePath: "consumer/example.tsx",
      }],
      templates: [{
        templateId: "overview", patternId: "overview", sourcePath: "consumer/overview.tsx",
        exportName: "Overview", usage: "Overview", supportedProfiles: ["desktop"],
        api: { props: [], slots: [], events: [], variants: [], states: [] },
        slots: [], examplePath: "consumer/example.tsx",
      }],
      identityMap: [identity],
      tokenFiles: { css: "consumer/tokens.css", json: "consumer/tokens.json" },
      tokens: [],
      patterns: "design/patterns.json",
      guide: "consumer/guide.md",
      readme: "consumer/README.md",
    })),
  }, {
    path: "src/row.tsx",
    bytes: new TextEncoder().encode("export default function Row(){ return null; }"),
  }, {
    path: "evidence/private.png",
    bytes: Uint8Array.of(137, 80, 78, 71),
  }],
} as unknown as PackDraftPackageV1;

function adapter(overrides: Partial<PackConsumerSmokeAdapter> = {}): PackConsumerSmokeAdapter {
  return {
    async runAgent() {
      return {
        files: [{
          path: "composition.tsx",
          content: 'import Row from "row"; export default () => <Row />;',
        }],
        usage: { modelRequests: 1, toolCalls: 1 },
      };
    },
    async render({ inputIndex }) {
      return {
        identities: [identity],
        visibleText: [inputIndex ? "beta" : "alpha"],
      };
    },
    ...overrides,
  };
}

test("consumer smoke test passes and reuses identical identities for both datasets", async () => {
  const result = await new PackConsumerSmokeTest(adapter()).run(draft, recipe, sha256);
  assert.equal(result.status, "passed");
  assert.deepEqual(result.limitsUsed, { elapsedMs: result.timings.elapsedMs, modelRequests: 1, toolCalls: 1 });
});

for (const [field, value, message] of [
  ["modelRequests", 5, "model request limit"],
  ["toolCalls", 25, "tool call limit"],
] as const) {
  test(`consumer smoke test rejects the ${field} limit`, async () => {
    const result = await new PackConsumerSmokeTest(adapter({
      async runAgent() {
        return {
          files: [{ path: "composition.tsx", content: "export default Row;" }],
          usage: { modelRequests: field === "modelRequests" ? value : 1,
            toolCalls: field === "toolCalls" ? value : 1 },
        };
      },
    })).run(draft, recipe, sha256);
    assert.equal(result.status, "failed");
    assert.match(result.failureReasons.join(" "), new RegExp(message, "iu"));
  });
}

test("consumer smoke test stops hanging work and always cleans resources", async () => {
  const cleanup: string[] = [];
  const runner = new PackConsumerSmokeTest(adapter({
    async runAgent({ signal }) {
      await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
      throw new Error("stopped");
    },
    async cancel() { cleanup.push("cancel"); },
    async closePreview() { cleanup.push("preview"); },
    async cleanup() { cleanup.push("files"); },
  }));
  const pending = runner.run(draft, recipe, sha256);
  runner.stop();
  const result = await pending;
  assert.equal(result.status, "stopped");
  assert.deepEqual(cleanup.sort(), ["cancel", "files", "preview"]);
});

test("consumer smoke test rejects unused imports and hand-built controls", async () => {
  for (const content of [
    'import Missing from "missing"; export default () => <Row />;',
    'import Row from "row"; export default () => <button>Save</button>;',
  ]) {
    const result = await new PackConsumerSmokeTest(adapter({
      async runAgent() {
        return {
          files: [{ path: "composition.tsx", content }],
          usage: { modelRequests: 1, toolCalls: 1 },
        };
      },
    })).run(draft, recipe, sha256);
    assert.equal(result.status, "failed");
  }
});

test("consumer smoke test ignores forged identity files without DOM identities", async () => {
  const result = await new PackConsumerSmokeTest(adapter({
    async runAgent() {
      return {
        files: [
          { path: "composition.tsx", content: 'import Row from "row"; export default () => <Row />;' },
          { path: "identities.json", content: JSON.stringify({ identities: [identity] }) },
        ],
        usage: { modelRequests: 1, toolCalls: 1 },
      };
    },
    async render({ inputIndex }) {
      return {
        identities: [],
        visibleText: [inputIndex ? "beta" : "alpha"],
      };
    },
  })).run(draft, recipe, sha256);
  assert.equal(result.status, "failed");
  assert.match(result.failureReasons.join(" "), /did not render identity/u);
});

test("consumer smoke test sends no raster or font bytes to the model", async () => {
  let modelPaths: string[] = [];
  const result = await new PackConsumerSmokeTest(adapter({
    async runAgent({ readOnlyFiles }) {
      modelPaths = [...readOnlyFiles.keys()];
      return {
        files: [{ path: "composition.tsx", content: 'import Row from "row"; export default () => <Row />;' }],
        usage: { modelRequests: 1, toolCalls: 1 },
      };
    },
  })).run(draft, recipe, sha256);
  assert.equal(result.status, "passed");
  assert.ok(!modelPaths.some((path) => /\.(?:png|woff2?|ttf)$/u.test(path)));
});

