import { randomUUID, createHash } from "node:crypto";
import type { PackDraftPackageV1 } from "./pack-store.js";
import type { PackWorkspaceSnapshotV1 } from "../shared/pack-creator.js";
import type { PackPreviewBindingV1, PackPreviewEventV1 } from "../shared/pack-runtime.js";
import type { PackConsumerManifestV2 } from "../shared/pack-consumer.js";
import { packConsumerManifestSchemaV2 } from "../shared/pack-consumer.js";
import {
  packConsumerCheckCheckerVersion,
  packConsumerCheckDefaultLimitsV1,
  packConsumerCheckRecipeSchemaV1,
  packConsumerCheckResultSchemaV1,
  type PackConsumerCheckRecipeV1,
  type PackConsumerCheckResultV1,
  type PackResolvedKitDigestV1,
} from "../shared/pack-usability.js";

export class PackConsumerSmokeUnavailableError extends Error {
  override name = "PackConsumerSmokeUnavailableError";
}

export interface PackConsumerSmokeAgentOutput {
  files: ReadonlyArray<{ path: string; content: string }>;
  usage: { modelRequests: number; toolCalls: number };
}

export interface PackConsumerSmokeRenderedTree {
  identities: ReadonlyArray<{
    identityId: string;
    componentId: string;
    exportName: string;
    placementId: string;
    regionId: string;
  }>;
  visibleText: string[];
}

export interface PackConsumerSmokeAdapter {
  runAgent(input: {
    modelId: string;
    recipe: PackConsumerCheckRecipeV1;
    kit: PackDraftPackageV1;
    workspace: PackWorkspaceSnapshotV1;
    readOnlyFiles: ReadonlyMap<string, Uint8Array>;
    signal: AbortSignal;
    limits: typeof packConsumerCheckDefaultLimitsV1;
  }): Promise<PackConsumerSmokeAgentOutput>;
  render(input: {
    kit: PackDraftPackageV1;
    workspace: PackWorkspaceSnapshotV1;
    recipe: PackConsumerCheckRecipeV1;
    output: PackConsumerSmokeAgentOutput;
    inputIndex: number;
    signal: AbortSignal;
  }): Promise<PackConsumerSmokeRenderedTree>;
  drive?(input: {
    kit: PackDraftPackageV1;
    workspace: PackWorkspaceSnapshotV1;
    recipe: PackConsumerCheckRecipeV1;
    output: PackConsumerSmokeAgentOutput;
    stepIndex: number;
    controlId: string;
    signal: AbortSignal;
  }): Promise<PackConsumerSmokeRenderedTree>;
  cleanup?(input: { runId: string; reason: string }): Promise<void>;
  cancel?(): Promise<void>;
  closePreview?(binding?: PackPreviewBindingV1): Promise<void>;
}

export function resolvedConsumerKitDigest(
  draft: PackDraftPackageV1,
  _sha256: (bytes: Uint8Array) => string,
): PackResolvedKitDigestV1 {
  const manifest = draft.manifest;
  const kitPaths = draft.files
    .filter((file) => file.path === manifest.consumerManifestPath ||
      file.path.startsWith("consumer/") || file.path.startsWith("dependencies/") ||
      manifest.components.some((component) =>
        component.sourceEntry === file.path || component.stylePaths.includes(file.path)))
    .sort((left, right) => left.path.localeCompare(right.path));
  const packageHash = createHash("sha256")
    .update(manifest.identity.packId).update("\0").update(manifest.identity.version).update("\0");
  for (const file of kitPaths) {
    packageHash.update(file.path).update("\0").update(file.bytes);
  }
  const packageHasher = createHash("sha256")
    .update(draft.manifestYaml);
  for (const file of [...draft.files].sort((left, right) => left.path.localeCompare(right.path))) {
    packageHasher.update("\0").update(file.path).update("\0").update(file.bytes);
  }
  const packageContentHash = packageHasher.digest("hex");
  return {
    schemaVersion: 1,
    sha256: packageHash.digest("hex"),
    packageContentHash,
    dependencyContentHashes: manifest.dependencies
      .map((pin) => pin.contentHash)
      .sort(),
    runtimeHash: manifest.runtimeManifestHash,
  };
}

export function buildStaticConsumerCheckRecipe(
  manifest: PackConsumerManifestV2,
  seed: string,
): PackConsumerCheckRecipeV1 {
  const template = manifest.templates?.find((item) => item.supportedProfiles.length) ??
    (() => { throw new Error("The consumer kit has no renderable template."); })();
  const fixtureKey = "content";
  const requiredComponentIds = [...new Set(
    manifest.identityMap
      ?.filter((item) => item.templateId === template.templateId)
      .map((item) => item.componentId) ?? [],
  )];
  if (!requiredComponentIds.length) {
    throw new Error(`Template "${template.templateId}" has no compiled Pack components.`);
  }
  return packConsumerCheckRecipeSchemaV1.parse({
    schemaVersion: 1,
    kind: "static",
    recipeId: `static-${template.templateId}`,
    seed,
    templateId: template.templateId,
    profileId: template.supportedProfiles[0]!,
    requiredComponentIds,
    expectedVisibleResults: [`${seed}-alpha`, `${seed}-beta`],
    inputs: [
      { inputId: "first", values: { [fixtureKey]: `${seed}-alpha` } },
      { inputId: "second", values: { [fixtureKey]: `${seed}-beta` } },
    ],
    steps: [
      { kind: "render", inputId: "first" },
      { kind: "render", inputId: "second" },
    ],
  });
}

export class PackConsumerSmokeTest {
  private active = new Map<string, {
    controller: AbortController;
    stale: boolean;
    reason: "stopped" | "stale";
  }>();

  constructor(
    private readonly adapter: PackConsumerSmokeAdapter,
    private readonly limits = packConsumerCheckDefaultLimitsV1,
  ) {}

  stop(runId?: string): void {
    for (const [id, run] of this.active) {
      if (!runId || id === runId) {
        run.stale = true;
        run.reason = "stopped";
        run.controller.abort();
      }
    }
  }

  async run(
    draft: PackDraftPackageV1,
    recipeValue: PackConsumerCheckRecipeV1,
    sha256: (bytes: Uint8Array) => string,
    modelId: string,
    workspace?: PackWorkspaceSnapshotV1,
    signal?: AbortSignal,
  ): Promise<PackConsumerCheckResultV1> {
    const recipe = packConsumerCheckRecipeSchemaV1.parse(recipeValue);
    if (!modelId.length) return this.failure(draft, recipe, sha256, "unavailable",
      ["Select an available model before the consumer smoke test."]);
    const manifestPath = draft.manifest.consumerManifestPath;
    if (!manifestPath) return this.failure(draft, recipe, sha256, "unavailable",
      ["The consumer manifest is unavailable."]);
    const manifestBytes = draft.files.find((file) => file.path === manifestPath)?.bytes;
    if (!manifestBytes) return this.failure(draft, recipe, sha256, "unavailable",
      ["The consumer manifest bytes are unavailable."]);
    const manifest = packConsumerManifestSchemaV2.parse(JSON.parse(new TextDecoder().decode(manifestBytes)));
    const runId = randomUUID();
    const controller = new AbortController();
    const active = {
      controller,
      stale: false,
      reason: "stale" as "stopped" | "stale",
    };
    this.active.set(runId, active);
    const started = Date.now();
    let limitsUsed = { elapsedMs: 0, modelRequests: 0, toolCalls: 0 };
    let reason = "unavailable";
    let failures: string[] = [];
    const stop = () => {
      active.stale = true;
      active.reason = signal?.aborted ? "stopped" : active.reason;
      controller.abort();
    };
    signal?.addEventListener("abort", stop, { once: true });
    const timer = setTimeout(stop, this.limits.elapsedMs);
    timer.unref?.();
    try {
      const readOnlyFiles = new Map(draft.files.filter((file) =>
        /\.(?:ts|tsx|css|json|md)$/u.test(file.path) &&
        (file.path === manifestPath || file.path.startsWith("consumer/") ||
          file.path.startsWith("src/") || file.path.startsWith("dependencies/") ||
          file.path.startsWith("design/"))
      ).map((file) => [file.path, new Uint8Array(file.bytes)]));
      const output = await Promise.race([
        this.adapter.runAgent({
          modelId,
          recipe, kit: draft, workspace: workspace ?? ({} as PackWorkspaceSnapshotV1),
          readOnlyFiles, signal: controller.signal,
          limits: this.limits,
        }),
        new Promise<never>((_resolve, reject) => {
          controller.signal.addEventListener("abort", () =>
            reject(new Error("The consumer check stopped.")), { once: true });
        }),
      ]);
      limitsUsed = { ...limitsUsed, ...output.usage };
      if (limitsUsed.modelRequests > this.limits.modelRequests) {
        failures = ["The model request limit was exceeded."];
        reason = "failed";
      } else if (limitsUsed.toolCalls > this.limits.toolCalls) {
        failures = ["The tool call limit was exceeded."];
        reason = "failed";
      } else if (active.stale || signal?.aborted) {
        failures = ["The consumer check stopped before verification."];
        reason = "stopped";
      } else {
        failures = this.rejectHandBuiltOutput(output);
        if (!failures.length) {
          const rendered: PackConsumerSmokeRenderedTree[] = [];
          for (let index = 0; index < recipe.inputs.length; index++) {
            rendered.push(await this.adapter.render({
              recipe, kit: draft, workspace: workspace ?? ({} as PackWorkspaceSnapshotV1),
              output, inputIndex: index, signal: controller.signal,
            }));
          }
          failures = this.verifyRendered(manifest, recipe, rendered);
          if (recipe.kind === "interactive" && !failures.length && this.adapter.drive) {
            for (let index = 0; index < recipe.steps.length; index++) {
              const step = recipe.steps[index]!;
              if (step.kind !== "drive-control" || !step.controlId) continue;
              const after = await this.adapter.drive({
                recipe, kit: draft, workspace: workspace ?? ({} as PackWorkspaceSnapshotV1),
                output, stepIndex: index, controlId: step.controlId,
                signal: controller.signal,
              });
              const expected = step.expectedResult;
              if (expected &&
                  !after.visibleText.some((line) => line.includes(expected))) {
                failures.push(`Control "${step.controlId}" did not show "${expected}".`);
              }
            }
          } else if (recipe.kind === "interactive" && !this.adapter.drive) {
            failures.push("The interactive recipe cannot drive Pack controls.");
          }
        }
        reason = failures.length ? "failed" : "passed";
      }
    } catch (error) {
      const timedOut = Date.now() - started >= this.limits.elapsedMs;
      reason = timedOut ? "timed-out" : active.stale ? active.reason :
        error instanceof PackConsumerSmokeUnavailableError ? "unavailable" : "failed";
      failures = [error instanceof Error ? error.message : String(error)];
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
      if (reason !== "passed") await this.adapter.cancel?.().catch(() => undefined);
      await this.adapter.closePreview?.().catch(() => undefined);
      await this.adapter.cleanup?.({ runId, reason }).catch(() => undefined);
      this.active.delete(runId);
    }

    return this.finish(draft, recipe, sha256, started, reason, limitsUsed, failures);
  }

  previewEventMatches(event: PackPreviewEventV1, runId: string): boolean {
    return !this.active.get(runId)?.stale &&
      event.kind !== "closed" &&
      this.active.has(runId);
  }

  private rejectHandBuiltOutput(output: PackConsumerSmokeAgentOutput): string[] {
    const source = output.files.map((file) => file.content).join("\n");
    if (!source.trim()) return ["The consumer check produced no composition."];
    if (/<(?:button|input|select|textarea)\b/iu.test(source)) {
      return ["The composition uses hand-built controls instead of Pack controls."];
    }
    const withoutImports = source.replace(/import[\s\S]*?from\s+["'][^"']+["'];?/gu, "");
    const imports = [...source.matchAll(
      /import\s+([\w$]+|\{[^}]+\})\s+from\s+["']([^"']+)["']/gu,
    )];
    const unused = imports.flatMap((match) => {
      const names = match[1]!.startsWith("{")
        ? match[1]!.slice(1, -1).split(",").map((item) =>
          item.trim().split(/\s+as\s+/u).at(-1)!)
        : [match[1]!];
      return names.some((name) => new RegExp(`\\b${name}\\b`, "u").test(withoutImports))
        ? []
        : [match[2]!];
    });
    return unused.length ? [`The composition has unused imports: ${unused.join(", ")}.`] : [];
  }

  private verifyRendered(
    manifest: PackConsumerManifestV2,
    recipe: PackConsumerCheckRecipeV1,
    rendered: PackConsumerSmokeRenderedTree[],
  ): string[] {
    const failures: string[] = [];
    const expected = manifest.identityMap?.filter((item) =>
      item.templateId === recipe.templateId &&
      recipe.requiredComponentIds.includes(item.componentId)) ?? [];
    for (const [index, tree] of rendered.entries()) {
      for (const identity of expected) {
        if (!tree.identities.some((item) =>
          item.identityId === identity.identityId &&
          item.componentId === identity.componentId &&
          item.exportName === identity.exportName &&
          item.placementId === identity.placementId &&
          item.regionId === identity.regionId)) {
          failures.push(
            `Dataset ${index + 1} did not render identity "${identity.identityId}" from the resolved Pack kit.`,
          );
        }
      }
      const expectedText = recipe.inputs[index] === undefined
        ? undefined
        : Object.values(recipe.inputs[index]!.values).flatMap((value) =>
          typeof value === "string" ? [value] : []);
      for (const text of expectedText ?? []) {
        if (!tree.visibleText.some((line) => line.includes(text))) failures.push(
          `Dataset ${index + 1} did not show synthetic content "${text}".`,
        );
      }
    }
    return failures;
  }

  private failure(
    draft: PackDraftPackageV1,
    recipe: PackConsumerCheckRecipeV1,
    sha256: (bytes: Uint8Array) => string,
    status: "unavailable",
    failureReasons: string[],
  ): PackConsumerCheckResultV1 {
    return this.finish(draft, recipe, sha256, Date.now(), status, {
      elapsedMs: 0, modelRequests: 0, toolCalls: 0,
    }, failureReasons);
  }

  private finish(
    draft: PackDraftPackageV1,
    recipe: PackConsumerCheckRecipeV1,
    sha256: (bytes: Uint8Array) => string,
    started: number,
    status: string,
    limits: { elapsedMs: number; modelRequests: number; toolCalls: number },
    failureReasons: string[],
  ): PackConsumerCheckResultV1 {
    const measured = Date.now() - started;
    const elapsedMs = Math.max(limits.elapsedMs, Math.min(
      measured,
      this.limits.elapsedMs,
    ));
    const completedAt = new Date().toISOString();
    return packConsumerCheckResultSchemaV1.parse({
      schemaVersion: 1,
      recipe,
      status,
      limitsUsed: { ...limits, elapsedMs },
      timings: {
        startedAt: new Date(started).toISOString(),
        completedAt,
        elapsedMs,
      },
      failureReasons,
      checkerVersion: packConsumerCheckCheckerVersion,
      kitDigest: resolvedConsumerKitDigest(draft, sha256),
    });
  }
}
