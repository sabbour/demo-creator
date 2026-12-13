import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { PrototypeWorkspace } from "../src/main/prototype-workspace.js";
import { makeTestDirectory } from "./helpers.js";

function hash(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

test("Project Prototype path creates, builds, reviews, applies, and rejects stale input", async (t) => {
  const directory = (await makeTestDirectory(t, ".test-prototype-")).path;
  await mkdir(path.join(directory, ".demo-creator"));
  const pin = {
    packId: "sample-pack",
    version: "1.2.3",
    contentHash: hash("sample-pack"),
  };
  let version = hash("project-v1");
  const project = {
    schemaVersion: 3 as const,
    id: randomUUID(),
    name: "Prototype project",
    description: "Build a resource list and validated add form.",
    references: [],
    editions: [],
    packDependencies: [pin],
  };
  const files = [
    {
      path: "consumer/manifest.json",
      bytes: new TextEncoder().encode(JSON.stringify({
        schemaVersion: 2,
        packId: pin.packId,
        packVersion: pin.version,
        dependencies: [],
        dependencyComponents: [],
        dependencyTokens: [],
        dependencyIcons: [],
        componentIconUsage: [],
        templateIconUsage: [],
        scopeId: "sample-pack",
        components: [{
          componentId: "resource-list",
          sourcePath: "consumer/resource-list.tsx",
          exportName: "ResourceList",
          usage: "Render the resource list.",
          supportedProfiles: ["desktop-light"],
          api: { props: [], fieldRoles: [], slots: [], events: [], variants: [], states: [] },
          examplePath: "consumer/examples/resource-list.tsx",
        }],
        templates: [],
        identityMap: [],
        tokenFiles: { css: "consumer/tokens.css", json: "consumer/tokens.json" },
        tokens: [],
        patterns: "design/patterns.json",
        api: "consumer/api.json",
        apiDocs: "consumer/API.md",
        guide: "consumer/guide.md",
        readme: "consumer/README.md",
      })),
    },
    {
      path: "design/patterns.json",
      bytes: new TextEncoder().encode(JSON.stringify({
        schemaVersion: 1,
        patterns: [{
          patternId: "resource-list",
          name: "Resource list",
          type: "list-browse",
          componentIds: [],
          tokenIds: ["gap"],
          evidence: [],
          layouts: [{
            profileId: "desktop-light",
            stateId: "default",
            breakpoint: { minWidth: 320, maxWidth: 1280 },
            regions: [{
              regionId: "content", role: "content", parentRegionId: null, order: 0,
              bounds: { x: 0, y: 0, width: 800, height: 600 }, columns: 1,
              alignment: "stretch", density: "comfortable", scroll: "none", sticky: false,
              spacingTokenIds: ["gap"], componentPlacementIds: [],
            }],
            placements: [],
            form: null,
          }],
        }],
      })),
    },
    {
      path: "consumer/tokens.json",
      bytes: new TextEncoder().encode(JSON.stringify({
        tokens: [{ tokenId: "gap", values: { "desktop-light": "16px" } }],
      })),
    },
    {
      path: "consumer/resource-list.tsx",
      bytes: new TextEncoder().encode("export function ResourceList(){ return null; }"),
    },
    {
      path: "consumer/examples/resource-list.tsx",
      bytes: new TextEncoder().encode("import { ResourceList } from '../resource-list'; export default ResourceList;"),
    },
  ];
  const store = {
    getOpenProjectContext: () => ({
      filePath: path.join(directory, "demo.yaml"),
      project: structuredClone(project),
      version,
    }),
    withProjectWriteLock: async (action: () => Promise<unknown>) => action(),
    assertCurrentVersion: async (expected: string) => {
      assert.equal(expected, version);
    },
  };
  let taskId = "";
  const candidate = JSON.stringify({
    files: [{
      path: "src/App.tsx",
      content: [
        'import React, { useState } from "react";',
        "export default function App() {",
        '  const [items, setItems] = useState(["Northwind", "Contoso"]);',
        '  return <main style={{ padding: 24 }}><h1>Resource list</h1><button onClick={() => setItems([...items, "Fabrikam"])}>Add resource</button><ul>{items.map(item => <li key={item}>{item}</li>)}</ul></main>;',
        "}",
      ].join("\n"),
    }],
    basePackId: pin.packId,
    compositions: [{
      packId: pin.packId,
      composition: {
        patternId: "resource-list",
        profileId: "desktop-light",
        regions: [{ regionId: "content", componentIds: [] }],
        gaps: [{ tokenId: "gap", value: 16 }],
        validation: null,
      },
    }],
  });
  const tasks = {
    startProject: async () => {
      taskId = randomUUID();
      return taskId;
    },
    parentSessionId: () => "parent-session",
    refresh: async () => {},
    task: async () => ({
      type: "agent",
      id: taskId,
      status: "completed",
      result: candidate,
      description: "Prototype",
      prompt: "Build",
      startedAt: new Date().toISOString(),
    }),
    cancelProject: async () => "stopped",
  };
  const workspace = new PrototypeWorkspace({
    projectStore: store as never,
    agentTasks: tasks as never,
    ensureParentSession: async () => {},
    library: {
      load: async () => ({
        record: { ...pin, packId: pin.packId } as never,
        manifest: {
          consumerManifestPath: "consumer/manifest.json",
          dependencies: [],
        } as never,
        manifestYaml: "",
        files,
      }),
    },
  });

  const created = await workspace.create({
    name: "Resource scenario",
    scenario: project.description,
  });
  assert.equal(created.prototypes.length, 1);
  assert.deepEqual(created.prototypes[0]!.packPins, [pin]);
  assert.equal(created.prototypes[0]!.versions.length, 0);

  await workspace.start(created.prototypes[0]!.id, "Build the requested resource list.");
  const reviewed = await workspace.refresh(created.prototypes[0]!.id);
  const review = reviewed.prototypes[0]!;
  assert.equal(
    review.candidate?.checks.every((check) => check.status === "passing"),
    true,
    JSON.stringify(review.candidate?.checks),
  );
  assert.match(review.candidate!.previewHtml, /Resource list/u);
  assert.match(review.candidate!.previewHtml, /Content-Security-Policy/u);

  version = hash("project-v2");
  await assert.rejects(
    workspace.apply(review.id, review.candidate!.id, review.candidate!.contentHash),
    /input changed/u,
  );
  version = review.candidate!.projectVersion;
  const applied = await workspace.apply(
    review.id,
    review.candidate!.id,
    review.candidate!.contentHash,
  );
  assert.equal(applied.prototypes[0]!.candidate, undefined);
  assert.equal(applied.prototypes[0]!.revision, 2);
  assert.equal(applied.prototypes[0]!.versions.length, 1);
  assert.equal(applied.prototypes[0]!.versions[0]!.contentHash, review.candidate!.contentHash);
});

test("Prototype creation blocks a missing exact Pack pin", async (t) => {
  const directory = (await makeTestDirectory(t, ".test-prototype-pin-")).path;
  const project = {
    schemaVersion: 3 as const,
    id: randomUUID(),
    name: "Pinned project",
    description: "Build a page.",
    references: [],
    editions: [],
    packDependencies: [{
      packId: "missing-pack",
      version: "9.0.0",
      contentHash: "a".repeat(64),
    }],
  };
  const store = {
    getOpenProjectContext: () => ({
      filePath: path.join(directory, "demo.yaml"),
      project: structuredClone(project),
      version: "b".repeat(64),
    }),
    withProjectWriteLock: async (action: () => Promise<unknown>) => action(),
  };
  const workspace = new PrototypeWorkspace({
    projectStore: store as never,
    agentTasks: {} as never,
    ensureParentSession: async () => {},
    library: { load: async () => null },
  });
  await assert.rejects(
    workspace.create({ name: "Blocked", scenario: project.description }),
    /missing/u,
  );
});
