import { createHash } from "node:crypto";
import path from "node:path";
import type { BuildOptions, BuildResult, Plugin } from "esbuild";
import type { z } from "zod";
import {
  packLimitsV1,
  packRuntimeProfileV1,
  packInventoryContainsCapturePixels,
  packStaticImportsV1,
  type PackBuildResultV1,
  type PackFileV1,
  type PackComponentManifest,
  packBuildResultSchemaV1,
} from "../shared/packs.js";
import {
  computePackCandidateHash,
  computePackValidationInputHashesV1,
  stringifyPackManifestYamlForFormat,
  validatePackCandidateOutput,
  validatePackManifestForFormat,
  validatePackPackageBytesForFormat,
  validatePackWorkspaceSnapshot,
  type PackSha256V1,
} from "../shared/pack-validation.js";
import type { PackWorkspaceSnapshotV1 } from "../shared/pack-creator.js";
import {
  packConsumerManifestSchemaV2,
  packConsumerTemplateSchemaV2,
  packConsumerUsabilityFailures,
} from "../shared/pack-consumer.js";
import type { PackDraftPackageV1 } from "./pack-store.js";
import { readPackBuildRuntime } from "./pack-build-worker-artifacts.js";

interface PackBuildContext {
  rebuild(): Promise<BuildResult>;
  cancel(): void;
  dispose(): Promise<void>;
}

interface PackEsbuild {
  version: string;
  context(options: BuildOptions): Promise<PackBuildContext>;
}

export interface PackBuildServiceOptions {
  loadEsbuild?: () => Promise<PackEsbuild>;
  resolveDirectory?: string;
  sha256?: PackSha256V1;
}

export interface PackBuildOutcomeV1 {
  result: PackBuildResultV1;
  draftPackage: PackDraftPackageV1;
}
export type PackBuildToolStatusListenerV1 =
  (status: "running" | "idle" | "unavailable") => void;

type PackDiagnosticV1 = PackBuildResultV1["diagnostics"][number];

class BuildInterrupted extends Error {
  constructor(readonly status: "cancelled" | "timed-out") {
    super(status);
  }
}

function hash(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function hashJson(value: unknown, sha256: PackSha256V1): string {
  return sha256(new TextEncoder().encode(JSON.stringify(value)));
}

function safeErrorMessage(value: unknown): string {
  const message = value instanceof Error ? value.message : "The Pack build did not complete.";
  return message.replace(/[\r\n\t]+/g, " ").slice(0, 4096) || "The Pack build did not complete.";
}

function diagnostic(
  severity: PackDiagnosticV1["severity"],
  message: string,
  pathValue: string | null = null,
  line: number | null = null,
  column: number | null = null,
): PackDiagnosticV1 {
  return {
    severity,
    message: message.slice(0, 4096) || "Pack build diagnostic.",
    path: pathValue,
    line,
    column,
  };
}

function resolveCandidateFile(
  importer: string,
  specifier: string,
  files: ReadonlyMap<string, PackDraftPackageV1["files"][number]>,
): string | null {
  if (!specifier.startsWith("./") && !specifier.startsWith("../")) return null;
  const normalized = path.posix.normalize(path.posix.join(path.posix.dirname(importer), specifier));
  if (normalized === ".." || normalized.startsWith("../") || normalized.startsWith("/")) return null;
  const exact = [
    normalized,
    `${normalized}.tsx`,
    `${normalized}.ts`,
    `${normalized}.css`,
    `${normalized}.json`,
    `${normalized}/index.tsx`,
    `${normalized}/index.ts`,
  ];
  return exact.find((candidate) => files.has(candidate)) ?? null;
}

function loaderFor(filePath: string): "tsx" | "ts" | "css" | "json" | null {
  if (filePath.endsWith(".tsx")) return "tsx";
  if (filePath.endsWith(".ts")) return "ts";
  if (filePath.endsWith(".css")) return "css";
  if (filePath.endsWith(".json")) return "json";
  return null;
}

function sourcePlugin(
  input: PackDraftPackageV1,
  resolveDirectory: string,
): Plugin {
  const fileMap = new Map(input.files.map((file) => [file.path, file]));
  const runtimeEntries: Record<string, string> = {
    react: "react.js",
    "react-dom/client": "client.js",
    "react/jsx-runtime": "jsx.js",
    "react/jsx-dev-runtime": "jsxdev.js",
    "@fluentui/react-components": "fluent.js",
  };
  const entryComponents = new Map(input.manifest.components.map((component) =>
    [`__pack_entry__/${component.componentId}.tsx`, component]));
  const consumerManifestFile = input.files.find((file) =>
    file.path === input.manifest.consumerManifestPath);
  const consumerManifest = consumerManifestFile
    ? packConsumerManifestSchemaV2.parse(JSON.parse(new TextDecoder().decode(consumerManifestFile.bytes)))
    : null;
  const entryPatterns = new Map((consumerManifest?.templates ?? []).map((template) => [
    `__pack_pattern__/${template.templateId}.tsx`,
    template,
  ]));
  const componentExamplePaths = (consumerManifest?.components ?? []).map((component) =>
    component.examplePath);
  const consumerEntries = new Set([
    ...componentExamplePaths,
    ...(consumerManifest?.templates ?? []).map((template) => template.examplePath),
  ]);
  let runtimePromise: Promise<Map<string, Uint8Array>> | undefined;
  const consumerExamples = componentExamplePaths;
  const consumerMountBody = (elementExpression: string, componentIdExpression: string) => `
  const root = createRoot(element);
  // A render error closes the preview with its message instead of leaving a blank page.
  class Boundary extends React.Component {
    constructor(props) {
      super(props);
      this.state = { failed: false };
    }
    static getDerivedStateFromError() {
      return { failed: true };
    }
    componentDidCatch(error) {
      const detail = String((error && error.message) || error || "Unknown error").replace(/\\s+/g, " ").slice(0, 300);
      bridge.emitEvent({
        schemaVersion: 1, binding, kind: "closed",
        reason: {
          code: "preview-crash", severity: "error",
          message: "The component failed to render: " + detail,
          componentId: ${componentIdExpression}, path: null,
        },
      });
    }
    render() {
      return this.state.failed ? null : this.props.children;
    }
  }
  let stopped = false;
  let sequence = 0;
  const unsubscribe = bridge.onCommand((command) => {
    if (command && typeof command === "object" &&
        JSON.stringify(command.binding) === JSON.stringify(binding) &&
        command.kind === "close") stop();
  });
  const heartbeat = setInterval(() => {
    if (!stopped) bridge.emitEvent({
      schemaVersion: 1, binding, kind: "heartbeat", sequence: ++sequence,
    });
  }, 1000);
  function stop() {
    if (stopped) return;
    stopped = true;
    clearInterval(heartbeat);
    unsubscribe();
    root.unmount();
  }
  root.render(React.createElement(Boundary, null, ${elementExpression}));
  bridge.emitEvent({
    schemaVersion: 1, binding, kind: "ready", componentId: ${componentIdExpression},
  });
  return stop;`;
  const patternEntrySource = (
    template: z.infer<typeof packConsumerTemplateSchemaV2>,
  ) => [
    'import React from "react";',
    'import { createRoot } from "react-dom/client";',
    `import ConsumerExample, { PackPreviewConsumerExample } from "../${template.examplePath}";`,
    "export default ConsumerExample;",
    `export function mountPackConsumerExample(bridge, binding, _index, componentFixtures, profileId, stateId, componentId) {
  const element = document.getElementById("pack-preview-root");
  if (!element) throw new Error("The Pack preview root is missing.");${consumerMountBody(
    `React.createElement(PackPreviewConsumerExample, {
    componentFixtures, profileId, stateId,
  })`,
    `typeof componentId === "string" && componentId.length > 0 ? componentId : ${JSON.stringify(template.patternId)}`,
  )}
}`,
  ].join("\n");
  const entrySource = (component: PackComponentManifest["components"][number]) => [
    'import React from "react";',
    'import { createRoot } from "react-dom/client";',
    `import Component from "../${component.sourceEntry}";`,
    ...consumerExamples.flatMap((entryPath, index) => [
      `import ConsumerExample${index} from "../${entryPath}";`,
      `import { PackPreviewConsumerExample as ConsumerPreview${index} } from "../${entryPath}";`,
    ]),
    ...component.stylePaths.map((stylePath) => `import "../${stylePath}";`),
    "export default Component;",
    `export const consumerExamples = [${consumerExamples.map((_, index) =>
      `ConsumerExample${index}`).join(", ")}];`,
    `export function renderConsumerExample(index, element) {
  const Example = consumerExamples[index];
  if (!Example) throw new Error("The consumer example is missing.");
  const root = createRoot(element);
  root.render(React.createElement(Example));
  return () => root.unmount();
}`,
    `export function mountPackConsumerExample(bridge, binding, index, componentFixtures) {
  const element = document.getElementById("pack-preview-root");
  if (!element) throw new Error("The Pack preview root is missing.");
  const Example = [${consumerExamples.map((_, index) => `ConsumerPreview${index}`).join(", ")}][index];
  if (!Example) throw new Error("The Pack consumer preview is missing.");${consumerMountBody(
    "React.createElement(Example, { componentFixtures })",
    JSON.stringify(component.componentId),
  )}
}`,
    `export function mountPackSurface(bridge, binding, initialSnapshot) {
  const element = document.getElementById("pack-preview-root");
  if (!element) throw new Error("The Pack preview root is missing.");
  const root = createRoot(element);
  let stopped = false;
  let sequence = 0;
  let unsubscribe = () => {};
  // A render error reports its message, so the agent can repair the component.
  class Boundary extends React.Component {
    constructor(props) {
      super(props);
      this.state = { failed: false };
    }
    static getDerivedStateFromError() {
      return { failed: true };
    }
    componentDidCatch(error) {
      const detail = String((error && error.message) || error || "Unknown error").replace(/\\s+/g, " ").slice(0, 300);
      bridge.emitEvent({
        schemaVersion: 1,
        binding,
        kind: "closed",
        reason: {
          code: "preview-crash",
          severity: "error",
          message: "The component failed to render: " + detail,
          componentId: ${JSON.stringify(component.componentId)},
          path: null,
        },
      });
    }
    render() {
      return this.state.failed ? null : this.props.children;
    }
  }
  const render = (snapshot) => root.render(
    React.createElement(Boundary, null, React.createElement(Preview, { snapshot })),
  );
  function Preview({ snapshot }) {
    React.useEffect(() => {
      bridge.emitEvent({
        schemaVersion: 1,
        binding,
        kind: "ready",
        componentId: ${JSON.stringify(component.componentId)},
      });
    }, []);
    return React.createElement(Component, {
      ...snapshot,
      requestControl(request) {
        bridge.emitEvent({ schemaVersion: 1, binding, kind: "control-request", request });
      },
    });
  }
  unsubscribe = bridge.onCommand((command) => {
    if (JSON.stringify(command.binding) !== JSON.stringify(binding)) return;
    if (command.kind === "render" || command.kind === "reset") render(command.snapshot);
    if (command.kind === "close") stop();
  });
  const heartbeat = setInterval(() => {
    if (!stopped) bridge.emitEvent({
      schemaVersion: 1,
      binding,
      kind: "heartbeat",
      sequence: ++sequence,
    });
  }, 1000);
  function stop() {
    if (stopped) return;
    stopped = true;
    clearInterval(heartbeat);
    unsubscribe();
    root.unmount();
  }
  render(initialSnapshot);
  return stop;
}`,
  ].join("\n");
  return {
    name: "pack-closed-source",
    setup(build) {
      build.onResolve({ filter: /.*/ }, (args) => {
        if (args.kind === "entry-point") {
          if (entryComponents.has(args.path)) return { path: args.path, namespace: "pack-source" };
          if (entryPatterns.has(args.path)) return { path: args.path, namespace: "pack-source" };
          if (consumerEntries.has(args.path)) return { path: args.path, namespace: "pack-source" };
          return { errors: [{ text: "Pack entry is outside the declared component." }] };
        }
        if (args.namespace === "pack-runtime") {
          if (args.kind !== "import-statement" || !/^\.\/chunk-[A-Z0-9]+\.js$/.test(args.path)) {
            return { errors: [{ text: "The Pack runtime import is invalid." }] };
          }
          return { path: args.path.slice(2), namespace: "pack-runtime" };
        }
        if (args.namespace !== "pack-source") {
          return { errors: [{ text: "The Pack import namespace is invalid." }] };
        }
        if (args.kind === "url-token") {
          const resolved = resolveCandidateFile(args.importer, args.path, fileMap);
          const asset = input.manifest.assets.find((item) => item.filePath === resolved);
          return asset
            ? { path: `pack-asset://${asset.assetId}`, external: true }
            : { errors: [{ text: "CSS URLs must reference a declared Pack asset." }] };
        }
        if (args.kind !== "import-statement" && args.kind !== "import-rule") {
          return { errors: [{ text: "Only static Pack imports are allowed." }] };
        }
        if (!args.path.startsWith("./") && !args.path.startsWith("../")) {
          const appRuntimeImport = (entryComponents.has(args.importer) ||
              entryPatterns.has(args.importer)) &&
            args.path === "react-dom/client";
          const allowed = appRuntimeImport || (packStaticImportsV1 as readonly string[]).includes(args.path);
          if (!allowed) return { errors: [{ text: `Pack import "${args.path}" is not allowed.` }] };
          const entry = runtimeEntries[args.path];
          if (entry) return { path: entry, namespace: "pack-runtime" };
          if (args.path === "@demo-creator/pack-runtime" || args.path === "@demo-creator/pack-primitives") {
            return { errors: [{ text: `Pack runtime import "${args.path}" is type-only; use import type.` }] };
          }
          return { errors: [{ text: `Pack runtime import "${args.path}" is not available.` }] };
        }
        const resolved = resolveCandidateFile(args.importer, args.path, fileMap);
        if (!resolved) return { errors: [{ text: "Pack import is not a declared source file." }] };
        const file = fileMap.get(resolved);
        if (!file || !["source", "style", "tokens", "theme", "layout", "test-fixture"].includes(
          input.manifest.files.find((record) => record.path === resolved)?.role ?? "",
        )) {
          return { errors: [{ text: "Pack import is not a declared source file." }] };
        }
        return { path: resolved, namespace: "pack-source" };
      });
      build.onLoad({ filter: /.*/, namespace: "pack-runtime" }, async (args) => {
        runtimePromise ??= readPackBuildRuntime(resolveDirectory);
        const runtime = await runtimePromise;
        const contents = runtime.get(args.path);
        return contents
          ? { contents, loader: "js" }
          : { errors: [{ text: "The Pack runtime file is not in the artifact manifest." }] };
      });
      build.onLoad({ filter: /.*/, namespace: "pack-source" }, (args) => {
        const pattern = entryPatterns.get(args.path);
        if (pattern) {
          return { contents: patternEntrySource(pattern), loader: "tsx", resolveDir: resolveDirectory };
        }
        const component = entryComponents.get(args.path);
        if (component) {
          return { contents: entrySource(component), loader: "tsx", resolveDir: resolveDirectory };
        }
        const file = fileMap.get(args.path);
        const loader = loaderFor(args.path);
        if (!file || !loader) {
          return { errors: [{ text: "Pack source is not a declared, supported file." }] };
        }
        return {
          contents: file.bytes,
          loader,
          resolveDir: resolveDirectory,
        };
      });
    },
  };
}

function buildOptions(
  input: PackDraftPackageV1,
  resolveDirectory: string,
): BuildOptions {
  const consumerManifestFile = input.files.find((file) =>
    file.path === input.manifest.consumerManifestPath);
  const consumerManifest = consumerManifestFile
    ? packConsumerManifestSchemaV2.parse(JSON.parse(new TextDecoder().decode(consumerManifestFile.bytes)))
    : null;
  const consumerEntries = [
    ...(consumerManifest?.components ?? []).map((component) => component.examplePath),
    ...(consumerManifest?.templates ?? []).map((template) => template.examplePath),
  ];
  return {
    absWorkingDir: resolveDirectory,
    entryPoints: Object.fromEntries([
      ...input.manifest.components.map((component) =>
        [component.componentId, `__pack_entry__/${component.componentId}.tsx`] as const),
      ...(consumerManifest?.templates ?? []).map((template) =>
        [`pattern-${template.templateId}`, `__pack_pattern__/${template.templateId}.tsx`] as const),
    ]),
    bundle: true,
    write: false,
    outdir: path.resolve(resolveDirectory, ".pack-build-output"),
    entryNames: "build/[name]",
    chunkNames: "build/chunk-[hash]",
    assetNames: "assets/[name]-[hash]",
    sourcemap: "external",
    sourcesContent: false,
    metafile: true,
    minify: true,
    splitting: true,
    platform: "browser",
    format: "esm",
    target: "chrome132",
    jsx: "automatic",
    mainFields: ["browser", "module", "main"],
    conditions: ["browser", "production"],
    resolveExtensions: [".tsx", ".ts", ".css", ".json"],
    logLevel: "silent",
    plugins: [sourcePlugin(input, resolveDirectory)],
  };
}

function outputPath(outputRoot: string, filePath: string): string | null {
  const relative = path.relative(outputRoot, filePath).split(path.sep).join("/");
  return relative && relative !== ".." && !relative.startsWith("../") && !relative.startsWith("/")
    ? relative
    : null;
}

function outputRole(filePath: string): PackFileV1["role"] | null {
  if (filePath.endsWith(".js")) return "built-js";
  if (filePath.endsWith(".css")) return "built-css";
  if (filePath.endsWith(".map")) return "source-map";
  return null;
}

function outputMime(role: PackFileV1["role"]): PackFileV1["mime"] {
  return role === "built-css" ? "text/css"
    : role === "source-map" ? "application/json"
    : "text/javascript";
}

function compilerDiagnostics(
  result: BuildResult,
  packagePaths: ReadonlySet<string>,
): PackDiagnosticV1[] {
  return [
    ...result.warnings.map((item) => ({ item, severity: "warning" as const })),
    ...result.errors.map((item) => ({ item, severity: "error" as const })),
  ].slice(0, packLimitsV1.diagnostics).map(({ item, severity }) => {
    const rawPath = item.location?.file?.replace(/\\/g, "/") ?? "";
    const matched = [...packagePaths].find((candidate) => rawPath.endsWith(`/${candidate}`) || rawPath === candidate) ?? null;
    return diagnostic(
      severity,
      item.text,
      matched,
      item.location?.line ?? null,
      item.location?.column ?? null,
    );
  });
}

export class PackBuildService {
  private readonly loadEsbuild: () => Promise<PackEsbuild>;
  private readonly resolveDirectory: string;
  private readonly sha256: PackSha256V1;

  constructor(options: PackBuildServiceOptions = {}) {
    this.loadEsbuild = options.loadEsbuild ?? (async () => {
      throw new Error("No Pack compiler loader is configured.");
    });
    this.resolveDirectory = path.resolve(options.resolveDirectory ?? process.cwd());
    this.sha256 = options.sha256 ?? hash;
  }

  async build(
    snapshotValue: PackWorkspaceSnapshotV1,
    draftPackage: PackDraftPackageV1,
    signal: AbortSignal,
    _onToolStatus?: PackBuildToolStatusListenerV1,
    _onExecutionStarted?: () => void,
  ): Promise<PackBuildOutcomeV1> {
    const snapshot = validatePackWorkspaceSnapshot(snapshotValue, this.sha256);
    const candidate = snapshot.candidate;
    if (!candidate) throw new Error("A Pack candidate is required before build.");
    const validatedCandidate = validatePackCandidateOutput(candidate.output, {
      evidenceIds: draftPackage.manifest.references.map((receipt) => receipt.evidenceId),
      assetIds: draftPackage.manifest.assets.map((asset) => asset.assetId),
    });
    if (validatedCandidate.findings.some((item) => item.severity === "error") ||
        computePackCandidateHash(candidate.output, this.sha256) !== candidate.contentHash) {
      throw new Error("The Pack candidate binding is invalid.");
    }

    const packageFiles = draftPackage.files.map((file) => ({ ...file, kind: "file" as const }));
    const initialBytes = new TextEncoder().encode(draftPackage.manifestYaml);
    const inspected = validatePackPackageBytesForFormat(initialBytes, packageFiles, this.sha256);
    if (JSON.stringify(inspected.manifest) !== JSON.stringify(draftPackage.manifest)) {
      throw new Error("The Pack manifest changed after materialization.");
    }
    const materialized = new Map(draftPackage.files.map((file) => [file.path, file.bytes]));
    for (const source of candidate.output.files) {
      const bytes = materialized.get(source.path);
      const record = inspected.manifest.files.find((file) => file.path === source.path);
      if (!bytes || !record || record.role !== source.role ||
          new TextDecoder("utf-8", { fatal: true }).decode(bytes) !== source.content) {
        throw new Error(`The Pack source file "${source.path}" does not match the candidate.`);
      }
    }
    const authorableComponents = inspected.manifest.components.map((component) =>
      Object.fromEntries(Object.entries(component).filter(([key]) =>
        !["builtEntry", "sourceHash", "buildHash"].includes(key))));
    if (JSON.stringify(authorableComponents) !== JSON.stringify(candidate.output.components)) {
      throw new Error("The Pack component inventory does not match the candidate.");
    }
    const binding = inspected.manifest.build.binding;
    if (binding.candidateId !== candidate.candidateId || binding.candidateRevision !== candidate.revision ||
        binding.candidateHash !== candidate.contentHash) {
      throw new Error("The Pack build input is stale.");
    }

    const basePackage = this.withBuildArtifacts(draftPackage, [], {
      result: packBuildResultSchemaV1.parse({
        schemaVersion: 1,
        status: "not-run",
        binding,
        runtime: packRuntimeProfileV1,
        options: {
          platform: "browser",
          format: "esm",
          target: "chrome132",
          jsx: "automatic",
          production: true,
          splitting: true,
        },
        diagnostics: [],
        outputs: [],
        reason: "A Pack build has not run.",
      }),
    });
    const consumerFile = draftPackage.files.find((file) =>
      file.path === draftPackage.manifest.consumerManifestPath);
    if (consumerFile) {
      const usabilityFiles = new Map(draftPackage.files.map((file) => [file.path, file.bytes]));
      let usabilityFailures: string[];
      try {
        usabilityFailures = packConsumerUsabilityFailures(
          JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(consumerFile.bytes)),
          candidate.output,
          usabilityFiles,
        );
      } catch (error) {
        usabilityFailures = [safeErrorMessage(error)];
      }
      if (usabilityFailures.length) {
        return this.failure(
          basePackage,
          "failed",
          "The public Pack kit is not reusable.",
          usabilityFailures.map((message) => diagnostic("error", message)),
        );
      }
    }
    const deadline = Date.now() + packLimitsV1.buildDeadlineMs;
    let compiler: PackEsbuild;
    try {
      if (signal.aborted) return this.failure(basePackage, "cancelled", "Pack build was cancelled.");
      compiler = await this.withDeadline(this.loadEsbuild(), deadline, signal);
    } catch (error) {
      if (error instanceof BuildInterrupted) {
        return this.failure(basePackage, error.status, error.status === "cancelled"
          ? "Pack build was cancelled."
          : "The Pack build exceeded its time limit.");
      }
      return this.failure(basePackage, "blocked", "The Pack compiler is not available in this app build.");
    }
    if (compiler.version !== packRuntimeProfileV1.esbuild) {
      return this.failure(basePackage, "blocked", "The Pack compiler version does not match the pinned runtime.");
    }

    const sourcePaths = new Set(draftPackage.manifest.files.map((file) => file.path));
    const sourceFiles = new Map(draftPackage.files.map((file) => [file.path, file.bytes]));
    const outputRoot = path.resolve(this.resolveDirectory, ".pack-build-output");
    const outputs: Array<{ path: string; bytes: Uint8Array }> = [];
    const diagnostics: PackDiagnosticV1[] = [];
    const entries = new Map<string, string>();
    let outputBytes = 0;
    let context: PackBuildContext | undefined;
    try {
      if (signal.aborted) throw new BuildInterrupted("cancelled");
      const contextPromise = compiler.context(buildOptions(draftPackage, this.resolveDirectory))
        .then((created) => {
          context = created;
          if (signal.aborted || Date.now() >= deadline) {
            created.cancel();
            void created.dispose();
            throw new BuildInterrupted(signal.aborted ? "cancelled" : "timed-out");
          }
          return created;
        });
      context = await this.withDeadline(contextPromise, deadline, signal);
      const result = await this.withDeadline(context.rebuild(), deadline, signal, () => context?.cancel());
      diagnostics.push(...compilerDiagnostics(result, sourcePaths));
      if (result.errors.length) {
        return this.failure(basePackage, "failed", "The Pack source did not compile.", diagnostics);
      }
      for (const output of result.outputFiles ?? []) {
        const relative = outputPath(outputRoot, output.path);
        const role = relative && outputRole(relative);
        if (!relative || !role) {
          return this.failure(basePackage, "failed", "The Pack compiler returned an unsupported output.", diagnostics);
        }
        let bytes = output.contents;
        if (role === "source-map") {
          const map = JSON.parse(new TextDecoder().decode(bytes)) as { sources: string[]; sourcesContent?: Array<string | null> };
          const normalizedSources = map.sources.map((source) => {
            const prefix = "pack-source:";
            const raw = source.startsWith(prefix) ? source.slice(prefix.length) : source;
            const matched = [...sourceFiles.keys()].find((candidate) =>
              raw === candidate || raw.endsWith(`/${candidate}`));
            return matched ? `${prefix}${matched}` : source;
          });
          const mapOwner = relative.replace(/\.js\.map$/u, ".js");
          const ownerComponent = inspected.manifest.components.find((component) =>
            component.builtEntry === mapOwner ||
            mapOwner === `build/${component.componentId}.js`);
          if (ownerComponent && !normalizedSources.includes(`pack-source:${ownerComponent.sourceEntry}`)) {
            normalizedSources.push(`pack-source:${ownerComponent.sourceEntry}`);
          }
          map.sources = normalizedSources;
          map.sourcesContent = normalizedSources.map((source) => {
            const prefix = "pack-source:";
            const file = source.startsWith(prefix) ? sourceFiles.get(source.slice(prefix.length)) : undefined;
            return file ? new TextDecoder().decode(file) : null;
          });
          bytes = new TextEncoder().encode(JSON.stringify(map));
        }
        outputBytes += bytes.byteLength;
        if (outputBytes > packLimitsV1.outputBytes) {
          return this.failure(basePackage, "failed", "The Pack build output limit was reached.", [
            ...diagnostics,
            diagnostic("error", "The Pack build output limit was reached."),
          ]);
        }
        outputs.push({ path: relative, bytes });
        if (role === "built-js") {
          for (const component of inspected.manifest.components) {
            if (relative === `build/${component.componentId}.js`) entries.set(component.componentId, relative);
          }
        }
      }
      if (inspected.manifest.components.some((component) => !entries.has(component.componentId))) {
        return this.failure(basePackage, "failed", "A Pack component has no emitted JavaScript entry.", diagnostics);
      }
    } catch (error) {
      if (error instanceof BuildInterrupted) {
        return this.failure(basePackage, error.status, error.status === "cancelled"
          ? "Pack build was cancelled."
          : "The Pack build exceeded its time limit.", diagnostics);
      }
      return this.failure(basePackage, "failed", safeErrorMessage(error), [
        ...diagnostics,
        diagnostic("error", safeErrorMessage(error)),
      ]);
    } finally {
      if (context) await context.dispose().catch(() => undefined);
    }

    if (signal.aborted) return this.failure(basePackage, "cancelled", "Pack build was cancelled.", diagnostics);
    if (!outputs.length || outputs.length > packLimitsV1.files) {
      return this.failure(basePackage, "failed", "The Pack compiler returned an invalid output set.", diagnostics);
    }
    const buildHash = hashJson([
      binding,
      outputs.map(({ path: outputFilePath, bytes }) => [outputFilePath, bytes.byteLength, this.sha256(bytes)]),
    ], this.sha256);
    const buildResult = packBuildResultSchemaV1.parse({
      schemaVersion: 1,
      status: "succeeded",
      binding,
      runtime: packRuntimeProfileV1,
      options: {
        platform: "browser",
        format: "esm",
        target: "chrome132",
        jsx: "automatic",
        production: true,
        splitting: true,
      },
      diagnostics,
      outputs: outputs.map(({ path: outputFilePath, bytes }) =>
        this.fileRecord(outputFilePath, outputRole(outputFilePath)!, bytes)),
      buildHash,
    });
    return {
      result: buildResult,
      draftPackage: this.withBuildArtifacts(draftPackage, outputs, {
        result: buildResult,
        entries,
      }),
    };
  }

  private failure(
    input: PackDraftPackageV1,
    status: "blocked" | "failed" | "cancelled" | "timed-out",
    reason: string,
    diagnostics: PackDiagnosticV1[] = [],
  ): PackBuildOutcomeV1 {
    const binding = input.manifest.build.binding;
    const result = packBuildResultSchemaV1.parse({
      schemaVersion: 1,
      status,
      binding,
      runtime: packRuntimeProfileV1,
      options: {
        platform: "browser",
        format: "esm",
        target: "chrome132",
        jsx: "automatic",
        production: true,
        splitting: true,
      },
      diagnostics: diagnostics.slice(0, packLimitsV1.diagnostics),
      outputs: [],
      reason,
    });
    return { result, draftPackage: this.withBuildArtifacts(input, [], { result }) };
  }

  private withBuildArtifacts(
    input: PackDraftPackageV1,
    outputs: Array<{ path: string; bytes: Uint8Array }>,
    build: { result: PackBuildResultV1; entries?: Map<string, string> } | null,
  ): PackDraftPackageV1 {
    const buildRoles = new Set(["built-js", "built-css", "source-map"]);
    const convertLegacy = input.manifest.schemaVersion === 1;
    const removedPixelPaths = new Set(input.manifest.files.filter((record) =>
      packInventoryContainsCapturePixels([record])).map((record) => record.path));
    const files = input.files.filter((file) =>
      !file.path.startsWith("checks/") &&
      !(convertLegacy && removedPixelPaths.has(file.path)) &&
      !buildRoles.has(input.manifest.files.find((record) =>
        record.path === file.path)?.role ?? ""));
    const inventory = input.manifest.files.filter((record) =>
      !record.path.startsWith("checks/") &&
      !(convertLegacy && removedPixelPaths.has(record.path)) &&
      !buildRoles.has(record.role));
    for (const output of outputs) {
      files.push({ path: output.path, bytes: output.bytes });
      inventory.push(this.fileRecord(output.path, outputRole(output.path)!, output.bytes));
    }

    const result = build?.result ?? input.manifest.build;
    const components: PackComponentManifest["components"] = input.manifest.components.map((component) => ({
      ...component,
      builtEntry: result.status === "succeeded" ? build?.entries?.get(component.componentId) ?? null : null,
      buildHash: result.status === "succeeded" ? result.buildHash : null,
    }));
    const validation = input.manifest.validation.filter((record) => record.check !== "rights").map((record) => ({
      ...record,
      status: record.check === "schema" ? "passing" as const
        : record.check === "build"
          ? result.status === "succeeded" ? "passing" as const
            : result.status === "cancelled" || result.status === "not-run" ? "not-run" as const
            : result.status === "blocked" ? "blocked" as const : "failing" as const
          : "not-run" as const,
      evidencePaths: [],
      reason: record.check === "schema" ? null
        : record.check === "build"
          ? result.status === "succeeded" ? null
            : result.status === "cancelled" ? "Pack build was cancelled." : result.reason
          : "Run candidate validation after the current build.",
    }));
    const inputHashes = computePackValidationInputHashesV1({
      components,
      files: inventory,
      references: input.manifest.references,
      dependencies: input.manifest.dependencies,
      compatibility: input.manifest.compatibility,
      runtimeManifestHash: input.manifest.runtimeManifestHash,
      build: result,
    }, this.sha256);
    const currentValidation = validation.map((record) => ({ ...record, inputHashes }));
    const references = convertLegacy
      ? input.manifest.references.map((reference) => {
        if (!("filePath" in reference) ||
            !removedPixelPaths.has(reference.filePath)) return reference;
        const { filePath: _filePath, ...metadata } = reference;
        return { ...metadata, schemaVersion: 3 as const };
      })
      : input.manifest.references;
    const manifest = validatePackManifestForFormat({
      ...input.manifest,
      ...(convertLegacy ? { schemaVersion: 3, kind: "component-pack" } : {}),
      status: "draft",
      components,
      files: inventory,
      references,
      validation: currentValidation,
      build: result,
      blockedReasons: currentValidation.filter((record) => record.status !== "passing").map((record) => record.reason!),
    });
    if (manifest.schemaVersion === 2) throw new Error("A Component Pack is required.");
    const manifestYaml = stringifyPackManifestYamlForFormat(manifest);
    validatePackPackageBytesForFormat(
      new TextEncoder().encode(manifestYaml),
      files.map((file) => ({ ...file, kind: "file" as const })),
      this.sha256,
    );
    return { manifest, manifestYaml, files };
  }

  private fileRecord(pathValue: string, role: PackFileV1["role"], bytes: Uint8Array): PackFileV1 {
    return {
      path: pathValue,
      role,
      mime: outputMime(role),
      byteCount: bytes.byteLength,
      sha256: this.sha256(bytes),
    };
  }

  private withDeadline<T>(
    promise: Promise<T>,
    deadline: number,
    signal: AbortSignal,
    onInterrupt?: () => void,
  ): Promise<T> {
    if (signal.aborted) {
      onInterrupt?.();
      return Promise.reject(new BuildInterrupted("cancelled"));
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      onInterrupt?.();
      return Promise.reject(new BuildInterrupted("timed-out"));
    }
    return new Promise<T>((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", onAbort);
      };
      const onAbort = () => {
        cleanup();
        onInterrupt?.();
        reject(new BuildInterrupted("cancelled"));
      };
      const timer = setTimeout(() => {
        cleanup();
        onInterrupt?.();
        reject(new BuildInterrupted("timed-out"));
      }, remaining);
      signal.addEventListener("abort", onAbort, { once: true });
      promise.then((value) => {
        cleanup();
        resolve(value);
      }, (error) => {
        cleanup();
        reject(error);
      });
    });
  }
}
