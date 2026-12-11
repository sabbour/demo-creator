import { randomUUID } from "node:crypto";
import type { PackBuildService } from "./pack-build-service.js";
import type { PackPreviewRendererHost } from "./pack-preview-renderer-host.js";
import type { PackCreatorModel } from "./pack-creator-service.js";
import { PackCreatorService } from "./pack-creator-service.js";
import type {
  PackConsumerSmokeAdapter,
  PackConsumerSmokeAgentOutput,
  PackConsumerSmokeRenderedTree,
} from "./pack-consumer-smoke-test.js";
import { PackConsumerSmokeUnavailableError } from "./pack-consumer-smoke-test.js";
import type { PackDraftPackageV1, PackStore } from "./pack-store.js";
import type { PackWorkspaceSnapshotV1 } from "../shared/pack-creator.js";
import type {
  PackCandidateOutputV1,
  PackComponentV1,
  PackJsonValue,
  PackLocalSchemaV1,
} from "../shared/packs.js";
import { packPathSchema } from "../shared/packs.js";
import type { PackPreviewBindingV1 } from "../shared/pack-runtime.js";
import { validatePackPackageBytesForFormat } from "../shared/pack-validation.js";

interface RenderContext {
  component: PackComponentV1;
  binding: PackPreviewBindingV1;
  handle: Awaited<ReturnType<PackPreviewRendererHost["open"]>>;
  release(): void;
}

function fileRole(path: string): "source" | "style" | "tokens" {
  if (path.endsWith(".css")) return "style";
  if (path.endsWith(".json")) return "tokens";
  return "source";
}

function localValueSchema(value: unknown): PackLocalSchemaV1 {
  if (typeof value === "string") return { type: "string", minLength: 0, maxLength: 4096 };
  if (typeof value === "number") return { type: "number", minimum: 0, maximum: 1_000_000 };
  if (typeof value === "boolean") return { type: "boolean" };
  if (Array.isArray(value)) {
    return { type: "array", items: localValueSchema(value[0] ?? ""), minItems: 0, maxItems: 16 };
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value);
    return {
      type: "object",
      properties: Object.fromEntries(entries.map(([key, child]) => [key, localValueSchema(child)])),
      required: entries.map(([key]) => key),
      additionalProperties: false,
    };
  }
  throw new Error("The smoke-test recipe contains an unsupported value.");
}

function fixtureSchema(recipe: Parameters<PackConsumerSmokeAdapter["runAgent"]>[0]["recipe"]): PackLocalSchemaV1 {
  const values = Object.assign({}, ...recipe.inputs.map((input) => input.values));
  return localValueSchema(values);
}

export function createPackConsumerSmokeAdapter(options: {
  model: PackCreatorModel;
  builder: Pick<PackBuildService, "build">;
  materialize?(draft: PackDraftPackageV1): Promise<PackDraftPackageV1>;
  renderer: Pick<PackPreviewRendererHost,
    "open" | "inspectConsumer" | "driveConsumerControl">;
  claimBinding(binding: PackPreviewBindingV1): () => void;
  sha256(bytes: Uint8Array): string;
}): PackConsumerSmokeAdapter {
  const bindingFor = (snapshot: PackWorkspaceSnapshotV1) => ({
    workspaceId: snapshot.workspaceId,
    expectedWorkspaceRevision: snapshot.revision,
    requestId: snapshot.request?.requestId ?? null,
    candidateId: snapshot.candidate?.candidateId ?? null,
    expectedCandidateRevision: snapshot.candidate?.revision ?? null,
    candidateHash: snapshot.candidate?.contentHash ?? null,
    browserEpoch: snapshot.browser?.epoch ?? null,
  });
  const rendered = new WeakMap<PackConsumerSmokeAgentOutput, RenderContext>();
  let currentOutput: PackConsumerSmokeAgentOutput | undefined;

  const close = async () => {
    if (!currentOutput) return;
    const context = rendered.get(currentOutput);
    if (context) {
      await context.handle.close().catch(() => undefined);
      context.release();
    }
    rendered.delete(currentOutput);
    currentOutput = undefined;
  };

  return {
    async runAgent({ modelId, recipe, kit, workspace, readOnlyFiles, signal, limits }) {
      const controller = new AbortController();
      const abort = () => controller.abort();
      signal.addEventListener("abort", abort, { once: true });
      let toolCalls = 0;
      try {
        const result = await options.model.generateConsumerSmokeResponse!(
          JSON.stringify({
            recipe,
            files: [...readOnlyFiles].map(([path, bytes]) => ({
              path,
              content: new TextDecoder().decode(bytes),
            })),
            instructions: [
              "Return one default-exported React TSX composition at consumer/smoke.tsx.",
              "Import and render the selected Pack template and only its exact pinned exports.",
              "Read the two synthetic fixtures from props.fixture.",
              "Return no identity or rendering claims; Main inspects the isolated DOM.",
            ].join(" "),
          }),
          modelId,
          controller.signal,
          (update) => {
            if (update.type !== "tool-start") return;
            toolCalls++;
            if (toolCalls > limits.toolCalls) controller.abort();
          },
        );
        if (signal.aborted || controller.signal.aborted) {
          throw new Error("The consumer check stopped.");
        }
        const parsed = result as { files?: Array<{ path: string; content: string }> };
        if (!Array.isArray(parsed.files)) throw new Error("The consumer model returned no composition files.");
        const files = parsed.files.map((file) => ({
          path: packPathSchema.parse(file.path),
          content: file.content,
        }));
        if (files.some((file) =>
          file.path !== "consumer/smoke.tsx" && file.path !== "consumer/smoke.css")) {
          throw new Error("The consumer model returned files outside the smoke composition.");
        }
        if (!files.some((file) => file.path === "consumer/smoke.tsx")) {
          throw new Error("The consumer model did not return consumer/smoke.tsx.");
        }
        await close();
        const output = {
          files,
          usage: { modelRequests: 1, toolCalls },
        };
        currentOutput = output;
        return output;
      } finally {
        signal.removeEventListener("abort", abort);
      }
    },

    async render({ kit, workspace, recipe, output, inputIndex, signal }) {
      let context = rendered.get(output);
      if (!context) {
        const smokeSource = output.files.find((file) => file.path === "consumer/smoke.tsx");
        if (!smokeSource) throw new PackConsumerSmokeUnavailableError(
          "The isolated consumer renderer has no composition entry.",
        );
        const candidate = workspace.candidate;
        const baseComponent = candidate?.output.components[0];
        if (!candidate || !baseComponent) throw new PackConsumerSmokeUnavailableError(
          "The isolated consumer renderer has no source Pack component.",
        );
        const component: PackComponentV1 = {
          ...baseComponent,
          componentId: "consumer-smoke",
          name: "Consumer smoke",
          sourceEntry: smokeSource.path,
          stylePaths: output.files.filter((file) => file.path.endsWith(".css")).map((file) => file.path),
          fixtureSchema: fixtureSchema(recipe),
          stateSchema: { type: "object", properties: {}, required: [], additionalProperties: false },
          initialState: {},
          testFixtures: [],
          controls: [],
          targets: ["consumer-smoke-root"],
          supportedStates: [{ stateId: "default", values: {} }],
          dependencies: {
            shells: [],
            tokens: [],
            themes: [],
            layouts: [],
            icons: [],
          },
          evidenceIds: [],
          assetIds: [],
        };
        const candidateOutput: PackCandidateOutputV1 = {
          ...candidate.output,
          components: [...candidate.output.components, component],
          files: [
            ...candidate.output.files,
            ...kit.files.filter((file) =>
              file.path.startsWith("dependencies/") &&
              /\.(?:ts|tsx|css|json)$/u.test(file.path) &&
              !candidate.output.files.some((existing) => existing.path === file.path))
              .map((file) => ({
                path: file.path,
                role: fileRole(file.path),
                content: new TextDecoder().decode(file.bytes),
              })),
            ...output.files
              .filter((file) => file.path !== smokeSource.path)
              .map((file) => ({ path: file.path, role: fileRole(file.path), content: file.content })),
            { path: smokeSource.path, role: "source", content: smokeSource.content },
          ],
        };
        let smokeDraft: PackDraftPackageV1 | undefined;
        const creator = new PackCreatorService(workspace, {
          model: options.model,
          evidenceReader: { async read() { throw new Error("Smoke tests do not read capture evidence."); } },
          store: {
            async saveDraft(_snapshot: PackWorkspaceSnapshotV1, draftPackage: PackDraftPackageV1) {
              smokeDraft = draftPackage;
            },
          } as unknown as PackStore,
          builder: options.builder,
        }, kit);
        const replacement = creator.replaceCandidate(
          candidateOutput,
          bindingFor(workspace),
        );
        await creator.saveDraft(bindingFor(replacement));
        if (!smokeDraft) throw new PackConsumerSmokeUnavailableError(
          "The isolated consumer build could not be materialized.",
        );
        const materializedDraft = options.materialize
          ? await options.materialize(smokeDraft)
          : smokeDraft;
        const outcome = await options.builder.build(replacement, materializedDraft, signal);
        if (outcome.result.status !== "succeeded") {
          throw new Error(
            `The isolated consumer render could not build: ${outcome.result.reason}`,
          );
        }
        const outputRecord = outcome.result.outputs.find((file) =>
          file.path === `build/${component.componentId}.js`);
        if (!outputRecord) throw new Error(
          "The isolated consumer render produced no entry.",
        );
        const binding: PackPreviewBindingV1 = {
          workspaceId: replacement.workspaceId,
          workspaceRevision: replacement.revision,
          requestId: `consumer-${randomUUID()}`,
          candidateId: replacement.candidate!.candidateId,
          candidateRevision: replacement.candidate!.revision,
          candidateHash: replacement.candidate!.contentHash,
          buildHash: outcome.result.buildHash!,
          epoch: replacement.revision,
        };
        const profile = candidateOutput.compatibility.renderProfiles.find((item) =>
          item.profileId === recipe.profileId) ?? candidateOutput.compatibility.renderProfiles[0];
        if (!profile) throw new PackConsumerSmokeUnavailableError(
          "The isolated consumer renderer has no render profile.",
        );
        const files = new Map(outcome.draftPackage.files.map((file) => [file.path, file.bytes]));
        const records = new Map(outcome.draftPackage.manifest.files.map((file) => [file.path, file]));
        const resources = outcome.result.outputs
          .filter((file) => file.path === `build/${component.componentId}.js` ||
            file.path.startsWith(`build/${component.componentId}.`) ||
            file.path.startsWith("build/chunk-"))
          .map((file) => {
            const bytes = files.get(file.path);
            const record = records.get(file.path);
            if (!bytes || !record || record.sha256 !== file.sha256) {
              throw new PackConsumerSmokeUnavailableError(
                "The isolated consumer renderer build files failed their hash check.",
              );
            }
            return {
              path: file.path,
              mimeType: file.mime,
              sha256: file.sha256,
              bytes: new Uint8Array(bytes),
            };
          });
        const release = options.claimBinding(binding);
        try {
          validatePackPackageBytesForFormat(
            new TextEncoder().encode(outcome.draftPackage.manifestYaml),
            outcome.draftPackage.files.map((file) => ({ ...file, kind: "file" as const })),
            options.sha256,
          );
          const handle = await options.renderer.open({
            binding,
            component,
            profile,
            build: outcome.result,
            entryPath: outputRecord.path,
            snapshot: {
              schemaVersion: 1,
              componentId: component.componentId,
              fixture: recipe.inputs[0]!.values as PackJsonValue,
              state: component.initialState,
              assets: [],
            },
            resources,
            assets: [],
          });
          context = {
            component,
            binding,
            handle,
            release,
          };
          rendered.set(output, context);
        } catch (error) {
          release();
          throw error instanceof PackConsumerSmokeUnavailableError
            ? error
            : new PackConsumerSmokeUnavailableError(
              error instanceof Error ? error.message : "The isolated consumer renderer is unavailable.",
            );
        }
      }
      context.handle.send({
        schemaVersion: 1,
        binding: context.binding,
        kind: "render",
        snapshot: {
          schemaVersion: 1,
          componentId: context.component.componentId,
          fixture: recipe.inputs[inputIndex]!.values as PackJsonValue,
          state: context.component.initialState,
          assets: [],
        },
      });
      await new Promise((resolve) => setTimeout(resolve, 100));
      try {
        return await options.renderer.inspectConsumer(context.binding);
      } catch (error) {
        throw new PackConsumerSmokeUnavailableError(
          error instanceof Error ? error.message : "The isolated consumer render inspection failed.",
        );
      }
    },

    async drive({ output, controlId }) {
      const context = rendered.get(output);
      if (!context) throw new PackConsumerSmokeUnavailableError(
        "The consumer preview is unavailable before control drive.",
      );
      await options.renderer.driveConsumerControl(context.binding, controlId);
      await new Promise((resolve) => setTimeout(resolve, 100));
      return options.renderer.inspectConsumer(context.binding);
    },

    async cleanup() { await close(); },
    async cancel() { await close(); },
    async closePreview() { await close(); },
  } as PackConsumerSmokeAdapter;
}
