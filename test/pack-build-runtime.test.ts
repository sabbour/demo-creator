import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { createPackageWithOptions } from "@electron/asar";
import * as esbuild from "esbuild";
import { chromium } from "playwright-core";
import { PackBuildService } from "../src/main/pack-build-service.js";
import { verifyPackBuildWorkerArtifacts } from "../src/main/pack-build-worker-artifacts.js";
import { MxcPackBuildWorkerService } from "../src/main/pack-build-worker.js";
import { PackCreatorService } from "../src/main/pack-creator-service.js";
import {
  computePackCandidateHash, computePackValidationInputHashesV1, stringifyPackManifestYaml,
  validatePackManifestForFormat,
} from "../src/shared/pack-validation.js";
import {
  MxcPackPreviewIsolation, MxcSdkPackPreviewBackend,
  type MxcRequestedPolicyV1,
} from "../src/main/mxc-pack-preview-isolation.js";
import type { PackDraftPackageV1, PackStore } from "../src/main/pack-store.js";
import { buildPackConsumerKit } from "../src/shared/pack-consumer.js";
import type { PackWorkspaceSnapshotV1 } from "../src/shared/pack-creator.js";
import { makeBinding, makeCandidate, makeEvidenceMap, makeReview, makeWorkspace } from "./pack-creator-fixtures.js";
import { makeTestDirectory } from "./helpers.js";

const require = createRequire(path.join(process.cwd(), "package.json"));
const { buildPackRuntime, verifyPackRuntimeDependencyGraph } = require("./scripts/pack-build-runtime.mjs") as {
  buildPackRuntime(root: string, output: string): Promise<string[]>;
  verifyPackRuntimeDependencyGraph(root: string, roots?: string[]): Promise<void>;
};

async function makeDraft(
  source: string,
  relative = false,
  configureCandidate?: (candidate: ReturnType<typeof makeCandidate>) => void,
) {
  const initial = makeWorkspace();
  const candidate = makeCandidate(initial, source);
  configureCandidate?.(candidate);
  if (relative) candidate.files.push({ path: "src/label.ts", role: "source", content: 'export const label = "runtime-evidence";' });
  const evidence = makeEvidenceMap(initial.selectedEvidence);
  let draft: PackDraftPackageV1 | undefined;
  const creator = new PackCreatorService(initial, {
    model: { isModelAvailable: () => true, async generatePackCandidate() { return candidate; } },
    evidenceReader: { async read(receipt) { return evidence.get(receipt.evidenceId)!; } },
    store: { async saveDraft(_snapshot: PackWorkspaceSnapshotV1, value: PackDraftPackageV1) { draft = value; } } as unknown as PackStore,
  });
  creator.start({ binding: makeBinding(initial), review: makeReview(initial) });
  for (let attempt = 0; attempt < 100 && creator.currentSnapshot().request?.status !== "completed"; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  const snapshot = creator.currentSnapshot();
  assert.equal(snapshot.request?.status, "completed", JSON.stringify(snapshot.findings));
  await creator.saveDraft(makeBinding(snapshot));
  assert.ok(draft);
  return { snapshot, draft };
}

function addComponentSources(
  snapshot: PackWorkspaceSnapshotV1,
  draft: PackDraftPackageV1,
  sources: readonly string[],
) {
  const existing = snapshot.candidate!;
  const baseComponent = existing.output.components[0]!;
  const sourceRecords = draft.manifest.files.filter((file) => file.role === "source");
  const newFiles = sources.map((content, index) => {
    const componentId = `fluent-${index + 1}`;
    const sourceEntry = `src/${componentId}.tsx`;
    const bytes = new TextEncoder().encode(content);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const template = sourceRecords[0]!;
    return {
      component: {
        ...structuredClone(baseComponent), componentId, name: componentId, sourceEntry,
        targets: [`${componentId}-root`], controls: [],
      },
      source: { path: sourceEntry, role: "source" as const, content },
      file: { path: sourceEntry, bytes },
      record: { ...template, path: sourceEntry, byteCount: bytes.byteLength, sha256 },
    };
  });
  const output = {
    ...existing.output,
    components: [...existing.output.components, ...newFiles.map((item) => item.component)],
    files: [...existing.output.files, ...newFiles.map((item) => item.source)],
  };
  const candidateHash = computePackCandidateHash(output, (bytes) =>
    createHash("sha256").update(bytes).digest("hex"));
  const candidate = { ...existing, contentHash: candidateHash, output };
  const nextSnapshot = { ...snapshot, candidate };
  const manifest = structuredClone(draft.manifest);
  manifest.components = [
    ...manifest.components,
    ...newFiles.map(({ component, record }) => ({
      ...component, builtEntry: null, sourceHash: record.sha256, buildHash: null,
    })),
  ];
  manifest.files.push(...newFiles.map((item) => item.record));
  manifest.build.binding = { ...manifest.build.binding, candidateHash };
  const sourceHashes = manifest.components.map((component) => [
    component.componentId, component.sourceHash,
  ]);
  manifest.build.binding.sourceHash = createHash("sha256")
    .update(JSON.stringify(sourceHashes)).digest("hex");
  const consumer = buildPackConsumerKit(output);
  const consumerFileSources = [
    ...consumer.files.map((file) => ({
      path: file.path,
      bytes: new TextEncoder().encode(file.content),
      role: file.role,
    })),
    {
      path: "consumer/manifest.json",
      bytes: new TextEncoder().encode(JSON.stringify(consumer.manifest, null, 2)),
      role: "layout" as const,
    },
  ];
  manifest.files = manifest.files.filter((file) => !file.path.startsWith("consumer/"));
  manifest.files.push(...consumerFileSources.map((file) => ({
    path: file.path,
    role: file.role,
    mime: file.path.endsWith(".json") ? "application/json" as const
      : file.role === "style" ? "text/css" as const
        : file.path.endsWith(".md") ? "text/plain" as const
          : "text/typescript" as const,
    byteCount: file.bytes.byteLength,
    sha256: createHash("sha256").update(file.bytes).digest("hex"),
  })));
  const inputHashes = computePackValidationInputHashesV1(manifest, (bytes) =>
    createHash("sha256").update(bytes).digest("hex"));
  manifest.validation = manifest.validation.map((record) => ({ ...record, inputHashes: structuredClone(inputHashes) }));
  const validatedManifest = validatePackManifestForFormat(manifest, (bytes) =>
    createHash("sha256").update(bytes).digest("hex"));
  if (validatedManifest.schemaVersion === 2) throw new Error("Expected Component Pack.");
  const nextDraft = {
    ...draft,
    manifest: validatedManifest,
    manifestYaml: stringifyPackManifestYaml(validatedManifest),
    files: [
      ...draft.files.filter((file) => !file.path.startsWith("consumer/")),
      ...newFiles.map((item) => item.file),
      ...consumerFileSources.map((file) => ({ path: file.path, bytes: file.bytes })),
    ],
  };
  return { snapshot: nextSnapshot, draft: nextDraft };
}

test("runtime dependency verification rejects a tampered transitive package", async () => {
  const { path: base } = await makeTestDirectory(undefined, '.pack-runtime-lock-test-');
  const lock = JSON.parse(await readFile(path.join(process.cwd(), "package-lock.json"), "utf8")) as {
    packages: Record<string, { version?: string; dependencies?: object; peerDependencies?: object }>;
  };
  try {
    const packages = Object.fromEntries(["node_modules/react-dom", "node_modules/react", "node_modules/scheduler"]
      .map((key) => [key, lock.packages[key]]));
    await writeFile(path.join(base, "package-lock.json"), JSON.stringify({ lockfileVersion: 3, packages }));
    for (const name of ["react-dom", "react", "scheduler"]) {
      const directory = path.join(base, "node_modules", name);
      await mkdir(directory, { recursive: true });
      await cp(path.join(process.cwd(), "node_modules", name, "package.json"), path.join(directory, "package.json"));
    }
    await verifyPackRuntimeDependencyGraph(base, ["react-dom"]);
    const schedulerPath = path.join(base, "node_modules", "scheduler", "package.json");
    const scheduler = JSON.parse(await readFile(schedulerPath, "utf8"));
    await writeFile(schedulerPath, JSON.stringify({ ...scheduler, version: "0.0.0" }));
    await assert.rejects(verifyPackRuntimeDependencyGraph(base, ["react-dom"]), /does not match the lockfile: scheduler/);
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

async function packageRuntime(base: string) {
  const archive = path.join(base, "resources", "app.asar");
  const root = `${archive}.unpacked`;
  const staging = path.join(base, "staging");
  const main = path.join(root, "dist", "main");
  await mkdir(path.join(staging, "node_modules"), { recursive: true });
  await mkdir(path.dirname(archive), { recursive: true });
  await writeFile(path.join(staging, "package.json"), '{"name":"synthetic-pack-runtime","version":"1.0.0"}');
  await cp(path.join(process.cwd(), "node_modules", "esbuild"), path.join(staging, "node_modules", "esbuild"), { recursive: true });
  await createPackageWithOptions(staging, archive, { unpackDir: "node_modules" });
  await mkdir(main, { recursive: true });
  await mkdir(path.join(root, "node_modules", "@esbuild"), { recursive: true });
  await cp(path.join(process.cwd(), "node_modules", "@esbuild", "win32-x64"),
    path.join(root, "node_modules", "@esbuild", "win32-x64"), { recursive: true });
  await mkdir(path.join(root, "node_modules", "@resvg"), { recursive: true });
  for (const name of ["resvg-js", "resvg-js-win32-x64-msvc"]) {
    await cp(path.join(process.cwd(), "node_modules", "@resvg", name),
      path.join(root, "node_modules", "@resvg", name), { recursive: true });
  }
  await cp(path.join(process.cwd(), "src", "main", "pack-build-worker-package.json"), path.join(main, "package.json"));
  const worker = await esbuild.build({
    entryPoints: ["src/main/pack-build-worker-entry.ts"], bundle: true, platform: "node", format: "cjs",
    target: "node20.19", external: ["esbuild", "@resvg/resvg-js"], write: false,
  });
  await writeFile(path.join(main, "pack-build-worker.js"), worker.outputFiles[0]!.contents);
  const runtimePaths = await buildPackRuntime(process.cwd(), path.join(root, "dist"));
  const resvgPaths = [
    "node_modules/@resvg/resvg-js/index.js",
    "node_modules/@resvg/resvg-js/js-binding.js",
    "node_modules/@resvg/resvg-js-win32-x64-msvc/resvgjs.win32-x64-msvc.node",
  ];
  const artifactPaths = ["dist/main/pack-build-worker.js", "dist/main/package.json",
    "node_modules/@esbuild/win32-x64/esbuild.exe", ...resvgPaths, ...runtimePaths];
  const artifacts = await Promise.all(artifactPaths.map(async (name) => {
    const bytes = await readFile(path.join(root, ...name.split("/")));
    return { path: name, byteLength: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
  }));
  await writeFile(path.join(main, "pack-build-worker.manifest.json"),
    JSON.stringify({ schemaVersion: 1, compilerVersion: "0.28.2", artifacts }));
  await verifyPackBuildWorkerArtifacts(root);
  return { root, archive, main, runtimePaths };
}

const source = `import React from "react";
import { label } from "./label";
import type { PackSurfacePropsV1 } from "@demo-creator/pack-runtime";
import type * as PackPrimitiveTypes from "@demo-creator/pack-primitives";
export default function Overview(_props: PackSurfacePropsV1) { return React.createElement("main", null, label); }`;

async function inspectOutput(outcome: Awaited<ReturnType<PackBuildService["build"]>>) {
  assert.equal(outcome.result.status, "succeeded", JSON.stringify(outcome.result));
  assert.deepEqual(outcome.result.diagnostics, []);
  const built = outcome.draftPackage.files.find((file) => file.path === "build/overview.js");
  assert.ok(built);
  for (const output of outcome.result.outputs) {
    const bytes = outcome.draftPackage.files.find((file) => file.path === output.path)?.bytes;
    assert.ok(bytes, output.path);
    assert.ok(!Buffer.from(bytes).toString("utf8").includes(process.cwd()), output.path);
  }
  const sourceMap = outcome.draftPackage.files.find((file) => file.path === "build/overview.js.map")!;
  const parsedMap = JSON.parse(Buffer.from(sourceMap.bytes).toString("utf8"));
  const sourceIndex = parsedMap.sources.indexOf("pack-source:src/Overview.tsx");
  assert.ok(sourceIndex >= 0);
  assert.ok(parsedMap.sourcesContent[sourceIndex].includes("function Overview"));
  const code = Buffer.from(built.bytes).toString("utf8");
  assert.ok(code.includes("runtime-evidence"));
  assert.ok(!code.includes(process.cwd()));
  return code;
}

test("verified app runtime builds declared sources and blocks tampering and imports", { timeout: 120_000 }, async () => {
  if (process.platform !== "win32") return;
  const { path: base } = await makeTestDirectory(undefined, '.pack-runtime-test-');
  try {
    const runtime = await packageRuntime(base);
    const service = new PackBuildService({ resolveDirectory: runtime.root, loadEsbuild: async () => esbuild });
    const { snapshot, draft } = await makeDraft(source, true);
    const first = await service.build(snapshot, draft, new AbortController().signal);
    const firstCode = await inspectOutput(first);
    const second = await service.build(snapshot, draft, new AbortController().signal);
    assert.equal(await inspectOutput(second), firstCode);
    if (first.result.status !== "succeeded" || second.result.status !== "succeeded") assert.fail("Both builds must succeed.");
    assert.equal(first.result.buildHash, second.result.buildHash);
    assert.deepEqual(first.result.outputs, second.result.outputs);

    const fluent = await makeDraft('import { Button } from "@fluentui/react-components"; export default () => <Button>Fluent evidence</Button>;');
    const fluentBuild = await service.build(fluent.snapshot, fluent.draft, new AbortController().signal);
    assert.equal(fluentBuild.result.status, "succeeded", JSON.stringify(fluentBuild.result));
    const fluentCode = Buffer.from(fluentBuild.draftPackage.files.find((file) => file.path === "build/overview.js")!.bytes).toString();
    assert.ok(fluentCode.includes("Fluent evidence"));

    for (const specifier of ["node:fs", "../../../outside", "C:\\\\outside"]) {
      const bad = await makeDraft(`import * as value from ${JSON.stringify(specifier)}; export default () => <main>{String(value)}</main>;`);
      const result = await service.build(bad.snapshot, bad.draft, new AbortController().signal);
      assert.equal(result.result.status, "failed", specifier);
      assert.equal(result.result.outputs.length, 0, specifier);
      assert.match(JSON.stringify(result.result.diagnostics), /not allowed|not a declared source file|not available/, specifier);
    }
    await writeFile(path.join(runtime.main, "pack-runtime", "react.js"), "tampered");
    const tampered = await service.build(snapshot, draft, new AbortController().signal);
    assert.equal(tampered.result.status, "failed");
    assert.equal(tampered.result.outputs.length, 0);
    assert.match(JSON.stringify(tampered.result.diagnostics), /integrity validation/);
  } finally {
    esbuild.stop();
    await rm(base, { recursive: true, force: true });
  }
});

test("Pack internal runtime imports are type-only", { timeout: 120_000 }, async () => {
  if (process.platform !== "win32") return;
  const { path: base } = await makeTestDirectory(undefined, '.pack-runtime-import-test-');
  try {
    const runtime = await packageRuntime(base);
    const service = new PackBuildService({ resolveDirectory: runtime.root, loadEsbuild: async () => esbuild });
    const typed = await makeDraft(`import type { PackSurfacePropsV1 } from "@demo-creator/pack-runtime";
import type * as PackPrimitiveTypes from "@demo-creator/pack-primitives";
export default function Overview(_props: PackSurfacePropsV1) { return null; }`);
    const accepted = await service.build(typed.snapshot, typed.draft, new AbortController().signal);
    assert.equal(accepted.result.status, "succeeded", JSON.stringify(accepted.result.diagnostics));

    const values = await makeDraft(`import * as runtime from "@demo-creator/pack-runtime";
import * as primitives from "@demo-creator/pack-primitives";
export default function Overview() { return [runtime, primitives]; }`);
    const rejected = await service.build(values.snapshot, values.draft, new AbortController().signal);
    assert.equal(rejected.result.status, "failed");
    const messages = rejected.result.diagnostics.map((item) => item.message).join("\n");
    for (const specifier of ["@demo-creator/pack-runtime", "@demo-creator/pack-primitives"]) {
      assert.ok(messages.includes(`Pack runtime import "${specifier}" is type-only; use import type.`), messages);
    }
  } finally {
    esbuild.stop();
    await rm(base, { recursive: true, force: true });
  }
});

test("1, 8, 16, and 64 Fluent components share runtime chunks under the Pack output limit", { timeout: 120_000 }, async () => {
  if (process.platform !== "win32") return;
  const { path: base } = await makeTestDirectory(undefined, '.pack-runtime-size-test-');
  try {
    const runtime = await packageRuntime(base);
    const service = new PackBuildService({ resolveDirectory: runtime.root, loadEsbuild: async () => esbuild });
    const componentNames = [
      "Accordion", "AccordionHeader", "AccordionItem", "AccordionPanel", "Avatar", "AvatarGroup",
      "AvatarGroupItem", "Badge", "Breadcrumb", "BreadcrumbButton", "BreadcrumbDivider", "BreadcrumbItem",
      "Button", "Checkbox", "Combobox", "CompoundButton", "DataGrid", "DataGridBody", "DataGridCell",
      "DataGridHeader", "DataGridHeaderCell", "DataGridRow", "Divider", "Drawer", "DrawerBody",
      "DrawerFooter", "DrawerHeader", "DrawerHeaderTitle", "Dropdown", "Field", "InfoLabel", "Input",
      "Label", "Link", "Menu", "MenuButton", "MenuDivider", "MenuGroup", "MenuItem", "MenuItemCheckbox",
      "MenuItemRadio", "MenuItemSwitch", "MenuList", "MenuPopover", "MenuTrigger", "MessageBar",
      "MessageBarActions", "MessageBarBody", "MessageBarTitle", "Nav", "NavCategory", "NavCategoryItem",
      "NavDivider", "NavDrawer", "NavItem", "NavSectionHeader", "OverlayDrawer", "Popover",
      "PopoverSurface", "PopoverTrigger", "ProgressBar", "Radio", "RadioGroup", "SearchBox", "Select",
      "Skeleton", "SkeletonItem", "Slider", "SpinButton", "Spinner", "SplitButton", "Switch", "Tab",
      "TabList", "Table", "TableBody", "TableCell", "TableHeader", "TableHeaderCell", "TableRow", "Tag",
      "Text", "Textarea", "Toolbar", "Tooltip", "Tree", "TreeItem",
    ];
    const sources = componentNames.map((name) =>
      `import React from "react"; import { ${name} } from "@fluentui/react-components"; ` +
      `export default () => React.createElement(${name});`);
    const basePack = await makeDraft(sources[0]!, false, (candidate) => {
      candidate.components[0]!.stylePaths = [];
      candidate.files = candidate.files.filter((file) => file.role !== "style");
    });
    const measurements: Array<{ components: number; outputBytes: number; sharedChunkCount: number }> = [];
    for (const count of [1, 8, 16, 64]) {
      const pack = count === 1
        ? basePack
        : addComponentSources(basePack.snapshot, basePack.draft, sources.slice(1, count));
      const outcome = await service.build(pack.snapshot, pack.draft, new AbortController().signal);
      assert.equal(outcome.result.status, "succeeded", JSON.stringify(outcome.result));
      assert.equal(outcome.result.options.splitting, true);
      const outputBytes = outcome.result.outputs.reduce((total, output) => total + output.byteCount, 0);
      assert.ok(outputBytes <= 32 * 1024 * 1024, `${count} Fluent components used ${outputBytes} output bytes.`);
      assert.equal(new Set(outcome.result.outputs.map((output) => output.path)).size, outcome.result.outputs.length);
      const entries = outcome.result.outputs.filter((output) =>
        /^build\/(?:overview|fluent-\d+)\.js$/.test(output.path));
      assert.equal(entries.length, count);
      const sharedChunks = outcome.result.outputs.filter((output) =>
        output.role === "built-js" && output.path.startsWith("build/chunk-"));
      if (count > 1) assert.ok(sharedChunks.length > 0, `${count} components must share runtime chunks.`);
      measurements.push({ components: count, outputBytes, sharedChunkCount: sharedChunks.length });

      if (count === 64) {
        const files = new Map(outcome.draftPackage.files.map((file) => [file.path, file.bytes]));
        const chunkPaths = new Set(sharedChunks.map((chunk) => chunk.path));
        let chunksUsedByAll: Set<string> | undefined;
        for (const entry of entries) {
          const entryCode = Buffer.from(files.get(entry.path)!).toString("utf8");
          const references = new Set([...entryCode.matchAll(/(["'])\.\/(chunk-[A-Z0-9]+\.js)\1/g)]
            .map((match) => `build/${match[2]}`));
          assert.ok(references.size > 0, `${entry.path} must import shared code.`);
          for (const reference of references) assert.ok(chunkPaths.has(reference), `${entry.path}: ${reference}`);
          chunksUsedByAll ??= references;
          if (chunksUsedByAll !== references) {
            for (const chunk of chunksUsedByAll) if (!references.has(chunk)) chunksUsedByAll.delete(chunk);
          }
        }
        assert.ok(chunksUsedByAll?.size, "All 64 components must reuse at least one shared runtime chunk.");
        const sourceMaps = outcome.draftPackage.files.filter((file) => file.path.endsWith(".map"));
        assert.ok(sourceMaps.length >= count);
        for (const map of sourceMaps) {
          const parsed = JSON.parse(Buffer.from(map.bytes).toString("utf8"));
          assert.equal(parsed.sourcesContent.length, parsed.sources.length, map.path);
          parsed.sources.forEach((source: string, index: number) => {
            if (source.startsWith("pack-runtime:")) assert.equal(parsed.sourcesContent[index], null, map.path);
          });
        }
        assert.equal(sourceMaps.filter((map) =>
          JSON.parse(Buffer.from(map.bytes).toString("utf8")).sources.includes("pack-runtime:react.js")).length, 1,
        "All entries must share one bundled React runtime.");
      }
    }
    console.log(JSON.stringify({ kind: "pack-runtime-size-series", measurements }));
  } finally {
    esbuild.stop();
    await rm(base, { recursive: true, force: true });
  }
});

test("the test package builds React and Fluent inside the MXC filesystem boundary", {
  skip: process.platform !== "win32" || process.env.MXC_NATIVE_TEST_APPROVED !== "1",
  timeout: 120_000,
}, async () => {
  const { path: base } = await makeTestDirectory(undefined, '.pack-runtime-mxc-');
  let safeToRemove = true;
  let worker: MxcPackBuildWorkerService | undefined;
  let stderr = "";
  try {
    const runtime = await packageRuntime(base);
    const scratch = path.join(base, "scratch");
    await mkdir(scratch);
    const electron = path.join(process.cwd(), "node_modules", "electron", "dist", "electron.exe");
    let policy: MxcRequestedPolicyV1 | undefined;
    let exited = false;
    let removed = false;
    const backend = new MxcSdkPackPreviewBackend({
      getRuntimePaths: () => ({
        appRuntimePaths: [runtime.root, runtime.archive, path.dirname(electron)],
        buildWorkerScriptPath: path.join(runtime.main, "pack-build-worker.js"),
        appPackagePath: path.join(runtime.archive, "package.json"),
        appRuntimeDirectory: runtime.root, executablePath: electron, tempDirectory: scratch,
        systemRoot: process.env.SystemRoot ?? "C:\\Windows",
      }),
      runtimeAcceptance: "accepted",
      removeScratchDirectory: async (directory) => { await rm(directory, { recursive: true, force: true }); removed = true; },
      loadSdk: async () => {
        const sdk = await import("@microsoft/mxc-sdk/v1");
        return {
          getPlatformSupport: () => sdk.getPlatformSupport(),
          probe: (request) => sdk.probe(request),
          async spawn(request, options) {
            const child = await sdk.spawn(request, options);
            child.standardError?.on("data", (chunk: Buffer) => { stderr += chunk.toString(); });
            return child;
          },
        };
      },
    });
    const observed = {
      ensureReady: () => backend.ensureReady(),
      launchHelper: backend.launchHelper.bind(backend),
      inspectRequestedPolicy: async (...args: Parameters<typeof backend.inspectRequestedPolicy>) => {
        policy = await backend.inspectRequestedPolicy(...args);
        return policy;
      },
      terminateTreeAndWait: async (...args: Parameters<typeof backend.terminateTreeAndWait>) => {
        exited = await backend.terminateTreeAndWait(...args);
        return exited;
      },
    };
    worker = new MxcPackBuildWorkerService(new MxcPackPreviewIsolation(observed),
      "accepted", () => verifyPackBuildWorkerArtifacts(runtime.root));
    const { snapshot, draft } = await makeDraft(source, true);
    safeToRemove = false;
    let result: Awaited<ReturnType<typeof worker.build>>;
    try { result = await worker.build(snapshot, draft, new AbortController().signal); }
    catch (error) { throw new Error(`MXC worker failed: ${String(error)}; stderr: ${stderr}`, { cause: error }); }
    await inspectOutput(result);
    assert.deepEqual(policy?.probe.warnings, []);
    assert.deepEqual(policy?.request.containment, { type: "processcontainer", config: { learningMode: false, capabilities: [] } });
    assert.equal(exited, true);
    assert.equal(removed, true);
    const fluent = await makeDraft(`import React from "react";
import { Button } from "@fluentui/react-components";
export default function Overview({ requestControl }) {
  React.useEffect(() => {
    requestControl({
      schemaVersion: 1,
      componentId: "overview",
      controlId: "rendered-content",
      targetId: "overview-root",
      operation: "click",
      payload: { text: document.querySelector("#pack-preview-root")?.textContent ?? "" },
    });
  }, []);
  return React.createElement(Button, { id: "overview-root" }, "MXC Fluent evidence");
}`, false, (candidate) => {
      const component = candidate.components[0]!;
      component.stateSchema = {
        type: "object", properties: { renderedText: { type: "string", minLength: 0, maxLength: 4096 } },
        required: ["renderedText"], additionalProperties: false,
      };
      component.initialState = { renderedText: "" };
      component.supportedStates = [{ stateId: "default", values: { renderedText: "" } }];
      component.controls = [{
        controlId: "rendered-content",
        targetId: "overview-root",
        operation: "click",
        payloadSchema: {
          type: "object", properties: { text: { type: "string", minLength: 0, maxLength: 4096 } },
          required: ["text"], additionalProperties: false,
        },
        preconditions: [],
        assignments: [{ field: "renderedText", from: { kind: "payload", field: "text" } }],
        visibleResult: { description: "Rendered Fluent text", stateFields: ["renderedText"] },
        semanticTags: [],
      }];
    });
    const fluentPack = addComponentSources(fluent.snapshot, fluent.draft, [
      'import { Badge } from "@fluentui/react-components"; export default () => <Badge>Badge</Badge>;',
      'import { Checkbox } from "@fluentui/react-components"; export default () => <Checkbox label="Checkbox" />;',
      'import { Divider } from "@fluentui/react-components"; export default () => <Divider />;',
      'import { Input } from "@fluentui/react-components"; export default () => <Input aria-label="Input" />;',
      'import { Link } from "@fluentui/react-components"; export default () => <Link>Link</Link>;',
      'import { Switch } from "@fluentui/react-components"; export default () => <Switch label="Switch" />;',
      'import { Text } from "@fluentui/react-components"; export default () => <Text>Text</Text>;',
    ]);
    const fluentBuild = await worker.build(fluentPack.snapshot, fluentPack.draft, new AbortController().signal);
    assert.equal(fluentBuild.result.status, "succeeded", JSON.stringify(fluentBuild.result));
    const fluentBundle = fluentBuild.draftPackage.files.find((file) => file.path === "build/overview.js")!;
    const fluentCode = Buffer.from(fluentBundle.bytes).toString();
    assert.ok(fluentCode.includes("./chunk-"), "The entry must reference shared Fluent chunks.");
    const buildFiles = new Map(fluentBuild.draftPackage.files
      .filter((file) => file.path.startsWith("build/") && file.path.endsWith(".js"))
      .map((file) => [file.path, Buffer.from(file.bytes)]));
    const chromiumContext = await chromium.launchPersistentContext(path.join(base, "chromium-profile"), {
      headless: true,
      chromiumSandbox: true,
      executablePath: chromium.executablePath(),
    });
    try {
      const page = await chromiumContext.newPage();
      const binding = {
        workspaceId: fluent.snapshot.workspaceId,
        workspaceRevision: fluent.snapshot.revision,
        requestId: fluent.snapshot.request!.requestId,
        candidateId: fluentBuild.result.binding.candidateId,
        candidateRevision: fluentBuild.result.binding.candidateRevision,
        candidateHash: fluentBuild.result.binding.candidateHash,
        buildHash: fluentBuild.result.buildHash,
        epoch: 1,
      };
      const fluentPreviewSnapshot = {
        schemaVersion: 1,
        componentId: "overview",
        fixture: {},
        state: fluent.snapshot.candidate!.output.components[0]!.initialState,
        assets: [],
      };
      await page.route("http://pack.test/**", async (route) => {
        const requestPath = new URL(route.request().url()).pathname;
        if (requestPath === "/") {
          await route.fulfill({
            status: 200,
            contentType: "text/html",
            body: `<!doctype html><main id="pack-preview-root"></main><script type="module">
              window.packEvents = [];
              const pack = await import("/build/overview.js");
              pack.mountPackSurface({
                emitEvent(event) { window.packEvents.push(event); },
                onCommand() { return () => {}; },
              }, ${JSON.stringify(binding)}, ${JSON.stringify(fluentPreviewSnapshot)});
            </script>`,
          });
          return;
        }
        const bytes = buildFiles.get(requestPath.slice(1));
        if (!bytes) {
          await route.fulfill({ status: 404 });
          return;
        }
        await route.fulfill({ status: 200, contentType: "text/javascript", body: bytes });
      });
      await page.goto("http://pack.test/");
      await page.getByRole("button", { name: "MXC Fluent evidence" }).waitFor({ state: "visible" });
      assert.equal((await page.locator("#pack-preview-root").textContent())?.trim(), "MXC Fluent evidence");
      await page.waitForFunction("window.packEvents.some(event => event.kind === 'ready' && event.componentId === 'overview')");
      await page.waitForFunction("window.packEvents.some(event => event.kind === 'control-request')");
      const controlRequest = await page.evaluate("window.packEvents.find(event => event.kind === 'control-request').request") as {
        payload: unknown;
      };
      assert.deepEqual(controlRequest?.payload, { text: "MXC Fluent evidence" });
    } finally {
      await chromiumContext.close();
    }
    await worker.ensureReady();
    safeToRemove = true;
    console.log(JSON.stringify({ kind: "test-only-package", tier: policy?.probe.tier, warnings: policy?.probe.warnings,
      output: result.result.outputs.map((item) => item.path), reactBytes: result.result.outputs.find((item) => item.path.endsWith(".js"))?.byteCount,
      fluentBytes: fluentBuild.result.outputs.find((item) => item.path.endsWith(".js"))?.byteCount,
      renderedText: "MXC Fluent evidence", chromiumSandbox: true, exited, removed }));
  } finally {
    try { await worker?.ensureReady(); safeToRemove = true; } catch { safeToRemove = false; }
    esbuild.stop();
    if (safeToRemove) await rm(base, { recursive: true, force: true });
  }
});
