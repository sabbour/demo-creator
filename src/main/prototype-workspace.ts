import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Plugin } from "esbuild";
import { z } from "zod";
import type { IpcMain } from "electron";
import {
  prototypeCandidateSchemaV1,
  prototypeCompositionSchemaV1,
  prototypeCreateRequestSchemaV1,
  prototypeFileSchemaV1,
  prototypeIpcChannels,
  prototypeStartRequestSchemaV1,
  prototypeStateSchemaV1,
  type PrototypeCandidateV1,
  type PrototypeDraftV1,
  type PrototypeStateV1,
  type PrototypeAppliedArtifactsV1,
} from "../shared/prototype.js";
import { invalidPrototypeClick, prototypeInteractionManifestSchemaV1, prototypeStageBridgeSource, prototypeStageControlAvailable, prototypeStageInteractionMatches,
  prototypeStageSnapshotSchemaV1, upgradePrototypeStageBridge,
  type PrototypeStageSnapshotV1 } from "../shared/prototype-stage.js";
import {
  checkPackConsumerComposition,
  packConsumerManifestSchemaV2,
  type PackConsumerCompositionV1,
  type PackConsumerManifestV2,
} from "../shared/pack-consumer.js";
import type { PackLibraryPackageV1 } from "./pack-library-store.js";
import type { ProjectStore } from "./project-store.js";
import type { AgentTasksAdapter } from "./agent-tasks.js";
import type { DemoProject, Story } from "../shared/model.js";
import { isProjectReferencePath } from "../shared/validation.js";
import { assembleAgentTaskRuntime, formatAgentTaskDispatchPrompt, resolveAgentRuntimeDirectory } from "./agent-runtime.js";
import { prototypeGoalCoverageProblem, prototypeGoalPath, prototypeGoalRequirements, prototypeGoalReviewInput } from "../shared/demo-actions.js";
import { responseFormatProblem } from "../shared/copilot-errors.js";

if (process.platform === "win32" && process.versions.electron &&
    !process.env.ESBUILD_BINARY_PATH) {
  process.env.ESBUILD_BINARY_PATH = path.join(
    `${process.resourcesPath}`, "app.asar.unpacked", "node_modules", "@esbuild",
    process.arch === "arm64" ? "win32-arm64" : "win32-x64", "esbuild.exe",
  );
}

const agentOutputSchema = z.strictObject({
  files: z.array(prototypeFileSchemaV1).min(1).max(128),
  manifest: prototypeInteractionManifestSchemaV1.optional(),
  basePackId: z.string().min(1).max(255),
  compositions: z.array(prototypeCompositionSchemaV1).min(1).max(32),
});
type AgentOutput = z.infer<typeof agentOutputSchema>;

const agentOutputContract = {
  schema: z.toJSONSchema(agentOutputSchema.required({ manifest: true }), { io: "input", target: "draft-7" }),
  example: {
    files: [{ path: "src/App.tsx", content: 'export default function App() { return <main data-prototype-screen="home"><details><summary data-prototype-target="open" data-prototype-interaction="open">Open</summary>Details</details></main>; }' }],
    manifest: {
      schemaVersion: 1,
      initialScreenId: "home",
      screens: [{ screenId: "home", controls: [{ target: "open", kind: "click" }] }],
      interactions: [{ interactionId: "open", screenId: "home", target: "open", kind: "click" }],
    },
    basePackId: "pinned-pack-id",
    compositions: [{
      packId: "pinned-pack-id",
      composition: {
        patternId: "pattern-from-the-pinned-pack",
        profileId: "profile-from-the-pinned-pack",
        regions: [{ regionId: "region-from-the-pattern", componentIds: [] }],
        gaps: [],
        validation: null,
      },
    }],
  },
  compositionWithForm: {
    patternId: "pattern-from-the-pinned-pack",
    profileId: "profile-from-the-pinned-pack",
    regions: [{ regionId: "region-from-the-pattern", componentIds: ["component-from-the-pinned-pack"] }],
    gaps: [{ tokenId: "spacing-token-from-the-pinned-pack", value: 0 }],
    validation: { invalid: true, recovered: true, fieldIds: ["field-from-the-pinned-pack"], errorMessage: "Enter a value." },
  },
  rules: [
    "Return one JSON object. Use files[].path and files[].content for generated Prototype source. The disclosed consumerKits[].files[].text is input only; never use text as a generated file field.",
    "Return the manifest for a playable candidate. Every interaction must name a matching screen control; a screen change declares destinationScreenId. IDs are unique as described by the schema.",
    "For every click, put data-prototype-target and data-prototype-interaction on the visible control itself. If a pinned Pack renders the link or button internally, put both markers and data-prototype-click-label on its wrapper. Set the label to the exact visible text of one intended link or button. Keep the Pack intact. Handle that control's click, not blank space or sibling links. Never choose by position or a shared href. Correct all such bindings together.",
    "Return a compositions[] entry for every Pack used as a base or mounted kit. Each entry has exactly packId and composition. Put patternId, profileId, regions, gaps and validation inside composition, never alongside packId.",
    "Select patternId, profileId, regionId and componentIds from the exact pinned Pack's disclosed patterns and consumer manifest. Keep every region in declared order. Use componentIds for components placed in a region, including an empty array when none are placed; do not use componentPlacementIds or placements.",
    "gaps is a required array inside composition. For each spacing token declared by the selected layout, return { tokenId, value } using the exact token ID and a number from the selected profile's token values. Use [] when no gaps are declared.",
    "validation is required inside composition and is null when there is no form validation. For a declared form, use { invalid: true, recovered: true, fieldIds: [field IDs from the pattern], errorMessage: a nonempty string } and use the same fields in the actual local flow. Do not use invalidObserved or fieldPlacementIds.",
    "The example shows field names and nesting only. Use the actual Pack, pattern, profile, region, token and field IDs from the disclosed kit; do not copy placeholder IDs or example source.",
  ],
  files: {
    entrypoint: "src/App.tsx",
    allowedRoots: ["src", "fixtures"],
    imports: "Use react imports for React, relative imports inside the Prototype, and pack:<packId>:<consumer-path> for exact Pack kit files.",
  },
};

interface PrototypeWorkspaceOptions {
  projectStore: ProjectStore;
  library: {
    load(packId: string, version: string): Promise<PackLibraryPackageV1 | null>;
  };
  agentTasks: AgentTasksAdapter;
  ensureParentSession(context: ReturnType<ProjectStore["getOpenProjectContext"]>): Promise<void>;
  agentRuntimeDirectory?: string;
}

interface LoadedPack {
  packId: string;
  version: string;
  contentHash: string;
  package: PackLibraryPackageV1;
  consumer: PackConsumerManifestV2;
}

export class PrototypeWorkspace {
  private readonly liveStages = new Map<string, string>();

  constructor(private readonly options: PrototypeWorkspaceOptions) {}

  async load(): Promise<PrototypeStateV1> {
    const state = await this.readState();
    for (const prototype of state.prototypes) {
      const candidate = prototype.candidate;
      if (candidate?.manifest && !this.liveStages.has(this.stageKey(state.projectId, prototype.id, candidate.id, candidate.contentHash))) {
        delete candidate.stageReadiness;
        candidate.checks = candidate.checks.filter((item) => item.id !== "stage-manifest");
        candidate.checks.push({ id: "stage-manifest", status: "failing", message: "Open the candidate preview and wait for its stage controls to respond." });
      }
    }
    return publicState(state);
  }

  async loadAppliedPrototype(prototypeId: string, revision: number, contentHash: string): Promise<PrototypeAppliedArtifactsV1> {
    const state = await this.readState();
    const prototype = this.requirePrototype(state, prototypeId);
    const version = prototype.versions.find((item) => item.revision === revision && item.contentHash === contentHash);
    if (!version) throw new Error(`Applied Prototype revision ${revision} with the requested content hash is missing.`);
    if (!version.artifacts) throw new Error(`Applied Prototype revision ${revision} has no saved stage. Apply a new demo-ready version.`);
    const artifacts = version.artifacts;
    if (!version.reviewHash || digest(artifacts.previewHtml) !== artifacts.previewHash ||
        digest(artifacts.manifestJson ?? manifestBytes(artifacts.manifest)) !== artifacts.manifestHash ||
        !manifestMatches(artifacts.manifest, artifacts.manifestJson) ||
        (version.reviewHash && digest(JSON.stringify({
          reviewHash: version.reviewHash, previewHash: artifacts.previewHash, manifestHash: artifacts.manifestHash,
        })) !== contentHash)) {
      throw new Error(`Applied Prototype revision ${revision} stage hashes do not match. Restore the exact version.`);
    }
    return {
      prototypeId, revision, contentHash, stageId: appliedStageId(state.projectId, prototypeId, revision, contentHash),
      previewHtml: artifacts.previewHtml, manifest: structuredClone(artifacts.manifest),
    };
  }

  async previewForStage(stageId: string): Promise<string | undefined> {
    const state = await this.readState();
    for (const prototype of state.prototypes) {
      if (prototype.candidate?.id === stageId && z.string().uuid().safeParse(stageId).success) {
        const candidate = prototype.candidate;
        return candidate.manifest ? upgradePrototypeStageBridge(candidate.previewHtml, candidate.manifest) : candidate.previewHtml;
      }
      for (const version of prototype.versions) {
        if (appliedStageId(state.projectId, prototype.id, version.revision, version.contentHash) === stageId) {
          const applied = await this.loadAppliedPrototype(prototype.id, version.revision, version.contentHash);
          return upgradePrototypeStageBridge(applied.previewHtml, applied.manifest);
        }
      }
    }
    return undefined;
  }

  async confirmPrototypeStage(prototypeId: string, candidateId: string, candidateHash: string,
    instanceId: string, snapshot: PrototypeStageSnapshotV1, goalSnapshots?: PrototypeStageSnapshotV1[]): Promise<PrototypeStateV1> {
    return this.options.projectStore.withProjectWriteLock(async () => {
      const context = this.options.projectStore.getOpenProjectContext();
      const state = await this.readState();
      const prototype = this.requirePrototype(state, prototypeId);
      const candidate = prototype.candidate;
      if (!candidate || candidate.id !== candidateId || candidate.contentHash !== candidateHash ||
          candidate.projectVersion !== context.version || candidate.prototypeRevision !== prototype.revision) {
        throw new Error("The displayed Prototype candidate changed. Refresh review before confirming its stage.");
      }
      if (!candidate.manifest || !candidate.compositions || !candidate.reviewHash ||
          candidate.reviewHash !== candidateReviewHash(candidate, context.project.id) ||
          candidate.contentHash !== candidateDigest(candidate) || !manifestMatches(candidate.manifest, candidate.manifestJson)) {
        throw new Error("The reviewed Prototype bytes changed. Refresh review before confirming its stage.");
      }
      if (!stageInstanceMatches(candidateId, instanceId)) {
        throw new Error("The stage instance does not belong to this candidate.");
      }
      const parsed = prototypeStageSnapshotSchemaV1.parse(snapshot);
      const goal = goalSnapshots?.map((item) => prototypeStageSnapshotSchemaV1.parse(item));
      const problem = stageReadinessProblem(candidate.manifest, parsed, prototype.task?.goal?.story, goal);
      if (problem) {
        this.liveStages.delete(this.stageKey(context.project.id, prototypeId, candidateId, candidateHash));
        delete candidate.stageReadiness;
        const task = prototype.task;
        if (typeof problem !== "string" && task?.status === "done" && !task.correction && candidate.outputHash &&
            task.id === candidate.taskId && task.requestId === candidate.requestId && task.inputHash === candidate.inputHash &&
            task.projectVersion === context.version && task.prototypeRevision === prototype.revision) {
          const info = await this.options.agentTasks.task(context, task.id);
          const raw = info?.result ?? info?.latestResponse;
          if (info?.status === "idle" && raw && digest(raw) === candidate.outputHash &&
              task.parentSessionId === this.options.agentTasks.parentSessionId(context.project.id)) {
            await this.correctCandidate(context, prototype, task, raw, new Error(problem.invalidClick));
            return publicState(state);
          }
        }
        candidate.checks = candidate.checks.filter((item) => item.id !== "stage-manifest");
        candidate.checks.push({ id: "stage-manifest", status: "failing", message: typeof problem === "string" ? problem : problem.invalidClick });
        await this.writeState(state);
        return publicState(state);
      }
      this.liveStages.set(this.stageKey(context.project.id, prototypeId, candidateId, candidateHash), instanceId);
      candidate.stageReadiness = { instanceId, contentHash: candidateHash, snapshot: parsed, ...(goal ? { goalSnapshots: goal } : {}) };
      candidate.checks = candidate.checks.filter((item) => item.id !== "stage-manifest");
      candidate.checks.push({ id: "stage-manifest", status: "passing", message: prototype.task?.goal?.story
        ? "The stage is ready and the selected Story path is complete."
        : "The stage is ready and its initial controls are available." });
      await this.writeState(state);
      return publicState(state);
    });
  }

  async closePrototypeStage(prototypeId: string, candidateId: string, instanceId: string): Promise<void> {
    const prefix = `:${prototypeId}:${candidateId}:`;
    for (const [key, active] of this.liveStages) {
      if (key.includes(prefix) && active === instanceId) this.liveStages.delete(key);
    }
  }

  async create(value: unknown): Promise<PrototypeStateV1> {
    const request = prototypeCreateRequestSchemaV1.parse(value);
    return this.options.projectStore.withProjectWriteLock(async () => {
      const context = this.options.projectStore.getOpenProjectContext();
      await this.validateReferences(context.project, request.referenceIds ?? []);
      const state = await this.readState();
      const identifier = prototypeId(request.name, state.prototypes.length + 1);
      if (state.prototypes.some((item) => item.id === identifier)) {
        throw new Error(`Prototype "${request.name}" already exists.`);
      }
      await this.loadComponentPacks(context.project);
      const prototype = prototypeDraftSchema(context.project, {
        id: identifier,
        name: request.name,
        scenario: request.scenario,
        referenceIds: request.referenceIds ?? [],
      });
      state.prototypes.push(prototype);
      await this.writeState(state);
      return publicState(state);
    });
  }

  async start(prototypeId: string, message: string, goalEditionId?: string): Promise<PrototypeStateV1> {
    return this.options.projectStore.withProjectWriteLock(async () => {
      const context = this.options.projectStore.getOpenProjectContext();
      const state = await this.readState();
      const prototype = this.requirePrototype(state, prototypeId);
      if (prototype.task?.status === "running") {
        throw new Error("This Prototype already has a running task. Reply to or stop that task first.");
      }
      if (prototype.candidate) {
        throw new Error("Review or discard the current Prototype candidate before starting another task.");
      }
      await this.options.projectStore.assertCurrentVersion(context.version);
      await this.options.ensureParentSession(context);
      const packs = await this.loadComponentPacks(context.project);
      await this.validateReferences(context.project, prototype.referenceIds);
      const source = goalEditionId ? context.project.editions.find((edition) => edition.id === goalEditionId) : undefined;
      if (goalEditionId && !source) throw new Error("The selected Story Edition no longer exists. Choose another Story.");
      const goal = source ? { editionId: source.id, revision: digest(JSON.stringify(source.story)), story: structuredClone(source.story) } : undefined;
      const input = {
        project: {
          id: context.project.id,
          version: context.version,
          name: context.project.name,
          description: context.project.description,
        },
        prototype: {
          id: prototype.id,
          name: prototype.name,
          revision: prototype.revision,
          scenario: prototype.scenario,
          files: prototype.files,
        },
        request: z.string().trim().min(1).max(16_384).parse(message),
        ...(goal ? { goal } : {}),
        ...(goal ? prototypeGoalPrompt(goal.story) : {}),
        packPins: packs.map(({ packId, version, contentHash }) => ({
          packId, version, contentHash,
        })),
        references: await this.referenceDisclosures(context.project, prototype.referenceIds),
        consumerKits: packs.map((pack) => ({
          packId: pack.packId,
          version: pack.version,
          contentHash: pack.contentHash,
          manifest: pack.consumer,
          files: pack.package.files
            .filter((file) => file.path.startsWith("consumer/") ||
              file.path.startsWith("src/") || file.path === "design/patterns.json")
            .map((file) => ({
              path: file.path,
              text: new TextDecoder("utf-8", { fatal: true }).decode(file.bytes),
            })),
        })),
        outputContract: agentOutputContract,
      };
      const inputHash = digest(JSON.stringify(input));
      const requestId = randomUUID();
      const runtimeDirectory = this.options.agentRuntimeDirectory ?? resolveAgentRuntimeDirectory();
      const runtime = assembleAgentTaskRuntime("prototype-build", { agentRuntimeDirectory: runtimeDirectory });
      const prompt = formatAgentTaskDispatchPrompt(runtime, runtimeDirectory, JSON.stringify(input));
      if (goal) prototypeStartRequestSchemaV1.parse({ message, goal });
      const taskId = await this.options.agentTasks.startProject(context, {
        agentType: "prototype",
        name: `Prototype ${prototype.name}`,
        description: `${prototype.name} for ${context.project.name}`,
        prompt,
      });
      const parentSessionId = this.options.agentTasks.parentSessionId(context.project.id);
      prototype.task = {
        id: taskId,
        parentSessionId,
        requestId,
        inputHash,
        projectVersion: context.version,
        prototypeRevision: prototype.revision,
        ...(goal ? { goal } : {}),
        startedAt: new Date().toISOString(),
        status: "running",
        message: "The Prototype task is running.",
      };
      delete prototype.candidate;
      await this.writeState(state);
      return publicState(state);
    });
  }

  async refresh(prototypeId: string): Promise<PrototypeStateV1> {
    return this.options.projectStore.withProjectWriteLock(() => this.refreshLocked(prototypeId));
  }

  private async refreshLocked(prototypeId: string): Promise<PrototypeStateV1> {
    const context = this.options.projectStore.getOpenProjectContext();
    const state = await this.readState();
    const prototype = this.requirePrototype(state, prototypeId);
    const task = prototype.task;
    if (!task) return publicState(state);
    if (task.status === "done" && prototype.candidate) return publicState(state);
    if (task.parentSessionId !== this.options.agentTasks.parentSessionId(context.project.id)) {
      task.status = "interrupted";
      task.message = "The Project parent session changed. Send a new Prototype request.";
      await this.writeState(state);
      return publicState(state);
    }
    if (task.projectVersion !== context.version || task.prototypeRevision !== prototype.revision) {
      task.status = "interrupted";
      task.message = "The Prototype input changed. Send a new Prototype request.";
      delete prototype.candidate;
      await this.writeState(state);
      return publicState(state);
    }
    await this.options.agentTasks.refresh(context);
    const info = await this.options.agentTasks.task(context, task.id);
    if (!info) {
      task.status = "interrupted";
      task.message = "The runtime no longer reports this Prototype task.";
    } else if (info.status === "running") {
      if (task.correction?.sent) task.correction.observedRunning = true;
      task.status = "running";
      task.message = info.displayName ?? "The Prototype task is running.";
    } else if (info.status === "idle") {
      const fromResult = info.result !== undefined;
      const raw = fromResult ? info.result : info.latestResponse;
      if (raw) {
        if (prototypeQuestion(raw)) {
          task.status = "needs-input";
          task.message = raw.slice(0, 4000);
          delete task.error;
          delete prototype.candidate;
          await this.writeState(state);
          return publicState(state);
        }
        try {
          prototype.candidate = await this.buildCandidate(context, prototype, task, raw);
          const coverage = goalCoverage(task, prototype.candidate, context);
          if (coverage) throw new Error(coverage);
          task.status = "done";
          task.message = "A Prototype candidate is ready for review.";
        } catch (error) {
          if (await this.correctCandidate(context, prototype, task, raw, error)) return publicState(state);
          if (fromResult) {
            task.status = "failed";
            task.error = error instanceof Error ? error.message : String(error);
            task.message = "The Prototype task result was invalid.";
          } else {
            task.status = "needs-input";
            task.message = info.displayName ?? "The Prototype task needs input.";
            delete task.error;
          }
          delete prototype.candidate;
        }
      } else {
        task.status = "needs-input";
        task.message = info.displayName ?? "The Prototype task needs input.";
      }
    } else if (info.status === "failed" || info.status === "cancelled") {
      task.status = info.status === "cancelled" ? "interrupted" : "failed";
      task.error = info.error ?? "The Prototype task ended without a candidate.";
      task.message = "The Prototype task did not produce a candidate.";
    } else if (info.status === "completed") {
      const raw = info.result ?? info.latestResponse;
      if (!raw) {
        task.status = "failed";
        task.error = "The Prototype task completed without a result.";
      } else {
        try {
          prototype.candidate = await this.buildCandidate(context, prototype, task, raw);
          const coverage = goalCoverage(task, prototype.candidate, context);
          if (coverage) throw new Error(coverage);
          task.status = "done";
          task.message = "A Prototype candidate is ready for review.";
        } catch (error) {
          if (prototypeQuestion(raw)) {
            task.status = "needs-input";
            task.message = raw.slice(0, 4000);
            delete prototype.candidate;
            await this.writeState(state);
            return publicState(state);
          }
          if (await this.correctCandidate(context, prototype, task, raw, error, true)) return publicState(state);
          task.status = "failed";
          task.error = error instanceof Error ? error.message : String(error);
          task.message = "The Prototype task result was invalid.";
          delete prototype.candidate;
        }
      }
    }
    await this.writeState(state);
    return publicState(state);
  }

  private async correctCandidate(
    context: ReturnType<ProjectStore["getOpenProjectContext"]>,
    prototype: PrototypeDraftV1,
    task: NonNullable<PrototypeDraftV1["task"]>,
    raw: string,
    error: unknown,
    terminal = false,
  ): Promise<boolean> {
    const outputHash = digest(raw);
    if (task.correction?.outputHash === outputHash) {
      if (task.status === "running" && !terminal) {
        if (!task.correction.observedRunning) {
          task.correction.idleRepeats = (task.correction.idleRepeats ?? 0) + 1;
          if (task.correction.idleRepeats < 2) {
            const state = await this.readState();
            this.requirePrototype(state, prototype.id).task = task;
            await this.writeState(state);
            return true;
          }
        } else {
          task.correction.idleRepeats = 0;
        }
      }
      task.status = "failed";
      task.message = "The Prototype correction did not produce a usable candidate.";
      task.error = error instanceof Error ? error.message : String(error);
      delete prototype.candidate;
      const state = await this.readState();
      this.requirePrototype(state, prototype.id).task = task;
      delete this.requirePrototype(state, prototype.id).candidate;
      await this.writeState(state);
      return true;
    }
    if (task.correction) {
      task.status = "failed";
      task.message = "The Prototype correction did not produce a usable candidate.";
      task.error = error instanceof Error ? error.message : String(error);
      delete prototype.candidate;
      const state = await this.readState();
      this.requirePrototype(state, prototype.id).task = task;
      delete this.requirePrototype(state, prototype.id).candidate;
      await this.writeState(state);
      return true;
    }
    const structured = /^\s*(?:```|[{\[])/u.test(raw);
    if (prototypeQuestion(raw)) return false;
    const problem = (responseFormatProblem(error) ?? (error instanceof Error ? error.message : String(error))).slice(0, 4000);
    if (!structured && !/JSON|candidate|manifest|coverage|interaction|control|screen/iu.test(problem)) return false;
    const state = await this.readState();
    const saved = this.requirePrototype(state, prototype.id);
    if (saved.task?.correction) return true;
    saved.task = task;
    delete saved.candidate;
    task.correction = { sent: false, problem, outputHash };
    task.status = "running";
    task.message = "Sending one mechanical correction to this active Prototype task.";
    delete prototype.candidate;
    await this.writeState(state);
    try {
      if (!this.options.agentTasks.correctProject) throw new Error("The active child cannot receive a correction.");
      const requirements = task.goal ? prototypeGoalPrompt(task.goal.story) : undefined;
      const sent = await this.options.agentTasks.correctProject(context, task.id,
        `Correct only this reply; do not repeat work or tools. ${problem} Return one corrected JSON candidate object. Do not ask the author to repair schema.\n` +
        (requirements ? `Goal requirements (same as the initial request):\n${JSON.stringify(requirements)}\n` : "") +
        `Candidate output contract (same as the initial request):\n${JSON.stringify(agentOutputContract)}`);
      if (!sent) throw new Error("The active child did not accept the correction.");
      task.correction.sent = true;
      task.message = "One mechanical correction was sent to this active Prototype task.";
      await this.writeState(state);
    } catch (failure) {
      task.status = "failed";
      task.message = "The active Prototype child could not receive the correction.";
      task.error = `${failure instanceof Error ? failure.message : String(failure)} ${problem}`.slice(0, 8000);
      await this.writeState(state);
    }
    return true;
  }

  async apply(prototypeId: string, candidateId: string, candidateHash: string, instanceId?: string): Promise<PrototypeStateV1> {
    return this.options.projectStore.withProjectWriteLock(async () => {
      const context = this.options.projectStore.getOpenProjectContext();
      const state = await this.readState();
      const prototype = this.requirePrototype(state, prototypeId);
      const candidate = prototype.candidate;
      if (!candidate || candidate.id !== candidateId || candidate.contentHash !== candidateHash) {
        throw new Error("The displayed Prototype candidate changed. Refresh review before applying.");
      }
      if (candidate.projectVersion !== context.version ||
          candidate.prototypeRevision !== prototype.revision ||
          candidate.inputHash !== prototype.task?.inputHash) {
        throw new Error("The Prototype input changed. Build and review a new candidate.");
      }
      if (candidate.manifest && (!candidate.compositions || !candidate.reviewHash)) {
        throw new Error("The Prototype candidate has no verified stage bytes. Refresh review before applying.");
      }
      const stageProblem = candidate.manifest && candidate.stageReadiness
        ? stageReadinessProblem(candidate.manifest, candidate.stageReadiness.snapshot, prototype.task?.goal?.story, candidate.stageReadiness.goalSnapshots)
        : undefined;
      if (candidate.manifest && (!instanceId || this.liveStages.get(this.stageKey(context.project.id, prototypeId, candidateId, candidateHash)) !== instanceId ||
          !candidate.stageReadiness || candidate.stageReadiness.contentHash !== candidateHash ||
          candidate.stageReadiness.instanceId !== instanceId ||
          !stageInstanceMatches(candidateId, candidate.stageReadiness.instanceId) ||
          stageProblem)) {
        const stage = candidate.checks.find((item) => item.id === "stage-manifest");
        const reason = typeof stageProblem === "object" ? stageProblem.invalidClick : stageProblem;
        throw new Error(`The Prototype stage is not ready. ${reason ?? (stage?.status === "failing" ? stage.message : "Open review and wait for its controls to respond.")}`);
      }
      if (candidate.reviewHash && (!candidate.compositions || candidate.reviewHash !== candidateReviewHash(candidate, context.project.id) ||
          candidate.contentHash !== candidateDigest(candidate) || !manifestMatches(candidate.manifest, candidate.manifestJson))) {
        throw new Error("The reviewed Prototype bytes changed. Refresh review before applying.");
      }
      if (candidate.reviewHash && !candidate.manifest) {
        throw new Error("The new Prototype candidate needs a stage manifest. Build a playable candidate and review it again.");
      }
      if (candidate.checks.some((check) => check.status === "failing")) {
        throw new Error("A Prototype check failed. Fix the candidate before Apply.");
      }
      const pins = await this.loadComponentPacks(context.project);
      if (JSON.stringify(candidate.packPins) !== JSON.stringify(pins.map(({ packId, version, contentHash }) => ({
        packId, version, contentHash,
      })))) {
        throw new Error("The exact Pack pins changed. Build and review a new candidate.");
      }
      await this.options.projectStore.assertCurrentVersion(context.version);
      if (candidate.projectVersion !== context.version) throw new Error("The Prototype input changed. Build and review a new candidate.");
      const versionId = `${prototype.id}-v${prototype.revision}`;
      prototype.versions.push({
        id: versionId,
        revision: prototype.revision,
        contentHash: candidate.contentHash,
        createdAt: new Date().toISOString(),
        packPins: structuredClone(candidate.packPins),
        files: structuredClone(candidate.files),
        ...(candidate.reviewHash ? { reviewHash: candidate.reviewHash } : {}),
        ...(candidate.manifest ? { artifacts: {
          previewHtml: candidate.previewHtml,
          previewHash: digest(candidate.previewHtml),
          manifest: structuredClone(candidate.manifest),
          manifestJson: candidate.manifestJson ?? manifestBytes(candidate.manifest),
          manifestHash: digest(candidate.manifestJson ?? manifestBytes(candidate.manifest)),
        } } : {}),
      });
      prototype.files = structuredClone(candidate.files);
      prototype.revision += 1;
      delete prototype.task;
      delete prototype.candidate;
      await this.writeState(state);
      this.liveStages.delete(this.stageKey(context.project.id, prototypeId, candidateId, candidateHash));
      return publicState(state);
    });
  }

  async discard(prototypeId: string, candidateId: string): Promise<PrototypeStateV1> {
    return this.options.projectStore.withProjectWriteLock(() => this.discardLocked(prototypeId, candidateId));
  }

  private async discardLocked(prototypeId: string, candidateId: string): Promise<PrototypeStateV1> {
    const state = await this.readState();
    const prototype = this.requirePrototype(state, prototypeId);
    if (!prototype.candidate || prototype.candidate.id !== candidateId) {
      throw new Error("The Prototype candidate changed. Refresh review before discarding.");
    }
    delete prototype.candidate;
    if (prototype.task?.status !== "running") delete prototype.task;
    await this.writeState(state);
    return publicState(state);
  }

  async edit(
    prototypeId: string,
    expectedRevision: number,
    filePath: string,
    content: string,
  ): Promise<PrototypeStateV1> {
    return this.options.projectStore.withProjectWriteLock(async () => {
      const state = await this.readState();
      const prototype = this.requirePrototype(state, prototypeId);
      if (prototype.revision !== expectedRevision) {
        throw new Error("The Prototype changed. Reload its source before editing.");
      }
      if (prototype.task?.status === "running" || prototype.candidate) {
        throw new Error("Stop the task or finish candidate review before editing saved source.");
      }
      const file = prototypeFileSchemaV1.parse({ path: filePath, content });
      const index = prototype.files.findIndex((item) => item.path === file.path);
      if (index < 0) throw new Error("The selected Prototype source file no longer exists.");
      prototype.files[index] = file;
      prototype.revision += 1;
      delete prototype.task;
      await this.writeState(state);
      return publicState(state);
    });
  }

  async stop(prototypeId: string): Promise<PrototypeStateV1> {
    return this.options.projectStore.withProjectWriteLock(() => this.stopLocked(prototypeId));
  }

  private async stopLocked(prototypeId: string): Promise<PrototypeStateV1> {
    const context = this.options.projectStore.getOpenProjectContext();
    const state = await this.readState();
    const prototype = this.requirePrototype(state, prototypeId);
    const task = prototype.task;
    if (!task) return publicState(state);
    const result = await this.options.agentTasks.cancelProject(context, task.id);
    if (result === "failed") throw new Error("The Prototype task could not be stopped.");
    task.status = "interrupted";
    task.message = "The Prototype task was stopped.";
    delete prototype.candidate;
    await this.writeState(state);
    return publicState(state);
  }

  private async buildCandidate(
    context: ReturnType<ProjectStore["getOpenProjectContext"]>,
    prototype: PrototypeDraftV1,
    task: NonNullable<PrototypeDraftV1["task"]>,
    raw: string,
  ): Promise<PrototypeCandidateV1> {
    if (task.projectVersion !== context.version || task.prototypeRevision !== prototype.revision) {
      throw new Error("The Prototype changed while its task was running.");
    }
    const outputHash = digest(raw);
    if (task.correction?.outputHash === outputHash) throw new Error(task.correction.problem);
    const output = parseAgentOutput(raw);
    const packs = await this.loadComponentPacks(context.project);
    const checks: PrototypeCandidateV1["checks"] = [];
    const base = packs.find((pack) => pack.packId === output.basePackId);
    if (!base) checks.push({ id: "base-pack", status: "failing", message: "The base Pack is not pinned to this Project." });
    const importedPackIds = new Set(output.files.flatMap((file) =>
      [...file.content.matchAll(/["']pack:([^:/"']+):/gu)].map((match) => match[1]!)));
    for (const packId of importedPackIds) {
      if (!packs.some((pack) => pack.packId === packId)) {
        checks.push({ id: `import:${packId}`, status: "failing", message: "The source imports a Pack outside the reviewed pins." });
      }
      if (!output.compositions.some((composition) => composition.packId === packId)) {
        checks.push({ id: `composition:${packId}:missing`, status: "failing", message: "A mounted Pack has no composition review record." });
      }
    }
    for (const composition of output.compositions) {
      const pack = packs.find((item) => item.packId === composition.packId);
      if (!pack) {
        checks.push({ id: `pack:${composition.packId}`, status: "failing", message: "The composition uses a Pack outside the reviewed pins." });
        continue;
      }
      const patternsPath = pack.consumer.patterns!;
      const patternsFile = pack.package.files.find((file) => file.path === patternsPath);
      const tokensPath = pack.consumer.tokenFiles!.json;
      const tokensFile = pack.package.files.find((file) => file.path === tokensPath);
      if (!patternsFile || !tokensFile) {
        checks.push({ id: `kit:${pack.packId}`, status: "failing", message: "The consumer kit patterns or tokens are missing." });
        continue;
      }
      const result = checkPackConsumerComposition(
        JSON.parse(new TextDecoder().decode(patternsFile.bytes)),
        JSON.parse(new TextDecoder().decode(tokensFile.bytes)),
        composition.composition as PackConsumerCompositionV1,
      );
      checks.push(result.status === "passing"
        ? { id: `composition:${pack.packId}`, status: "passing", message: "Pack regions, placement, spacing, and recovery checks pass." }
        : { id: `composition:${pack.packId}`, status: "failing", message: `Pack composition differences: ${result.differences.join(", ")}` });
    }
    const preview = await this.buildPreview(output, packs);
    checks.push(preview.ok
      ? { id: "offline-build", status: "passing", message: "The offline Prototype build completed." }
      : { id: "offline-build", status: "failing", message: preview.error });
    if (output.manifest) checks.push({
      id: "stage-manifest",
      status: "failing",
      message: "Open the candidate preview and wait for its stage controls to respond.",
    });
    else checks.push({
      id: "stage-manifest",
      status: "failing",
      message: "The new Prototype candidate needs a stage manifest. Build a playable candidate and review it again.",
    });
    const candidate = {
      id: randomUUID(),
      taskId: task.id,
      outputHash,
      requestId: task.requestId,
      inputHash: task.inputHash,
      contentHash: "",
      projectVersion: context.version,
      prototypeId: prototype.id,
      prototypeRevision: prototype.revision,
      packPins: packs.map(({ packId, version, contentHash }) => ({ packId, version, contentHash })),
      files: output.files,
      ...(output.manifest ? { manifest: output.manifest } : {}),
      ...(output.manifest ? { manifestJson: manifestBytes(output.manifest) } : {}),
      previewHtml: preview.html,
      compositions: output.compositions,
      reviewHash: "",
      checks,
      createdAt: new Date().toISOString(),
    };
    candidate.reviewHash = candidateReviewHash(candidate, context.project.id);
    candidate.contentHash = candidateDigest(candidate);
    return prototypeCandidateSchemaV1.parse(candidate);
  }

  private async buildPreview(
    output: AgentOutput,
    packs: LoadedPack[],
  ): Promise<{ ok: boolean; html: string; error: string }> {
    const files = new Map(output.files.map((file) => [file.path, file.content]));
    if (!files.has("src/App.tsx")) {
      return previewFailure("The candidate does not contain src/App.tsx.");
    }
    const packFiles = new Map<string, Uint8Array>();
    for (const pack of packs) {
      for (const file of pack.package.files) {
        if (file.path.startsWith("consumer/") || file.path.startsWith("src/") ||
            file.path === "design/patterns.json") {
          packFiles.set(`${pack.packId}:${file.path}`, file.bytes);
        }
      }
    }
    const plugin: Plugin = {
      name: "prototype-virtual-files",
      setup(instance) {
        instance.onResolve({ filter: /^react-dom\/client$/ }, () => ({
          path: packagedModulePath("react-dom/client"),
        }));
        instance.onResolve({ filter: /^react\/jsx-runtime$/ }, () => ({
          path: packagedModulePath("react/jsx-runtime"),
        }));
        instance.onResolve({ filter: /^react$/ }, () => ({
          path: packagedModulePath("react"),
        }));
        instance.onResolve({ filter: /^@fluentui\/react-components$/ }, () => ({
          path: packagedModulePath("@fluentui/react-components"),
        }));
        instance.onResolve({ filter: /^@fluentui\/react-icons$/ }, () => ({
          path: packagedModulePath("@fluentui/react-icons"),
        }));
        instance.onResolve({ filter: /^pack:/ }, (args) => ({
          path: args.path.slice("pack:".length), namespace: "pack",
        }));
        instance.onResolve({ filter: /^\.\.?[\\/]/ }, (args) => {
          if (args.namespace === "prototype") {
            return { path: path.posix.normalize(path.posix.join(path.posix.dirname(args.importer), args.path)), namespace: "prototype" };
          }
          if (args.namespace === "pack") {
            const separator = args.importer.indexOf(":");
            const packId = args.importer.slice(0, separator);
            const file = args.importer.slice(separator + 1);
            const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(file), args.path));
            const extension = packFiles.has(`${packId}:${resolved}`)
              ? ""
              : packFiles.has(`${packId}:${resolved}.tsx`)
                ? ".tsx"
                : packFiles.has(`${packId}:${resolved}.ts`)
                  ? ".ts"
                  : packFiles.has(`${packId}:${resolved}/index.tsx`)
                    ? "/index.tsx"
                    : packFiles.has(`${packId}:${resolved}/index.ts`)
                      ? "/index.ts"
                      : "";
            return {
              path: `${packId}:${resolved}${extension}`,
              namespace: "pack",
            };
          }
          const resolved = path.posix.normalize(args.path);
          if (files.has(resolved) || files.has(`${resolved}.tsx`) || files.has(`${resolved}.ts`)) {
            return {
              path: files.has(resolved) ? resolved :
                files.has(`${resolved}.tsx`) ? `${resolved}.tsx` : `${resolved}.ts`,
              namespace: "prototype",
            };
          }
          return null;
        });
        instance.onLoad({ filter: /.*/, namespace: "prototype" }, (args) => {
          const content = files.get(args.path);
          return content === undefined ? null : {
            contents: content,
            loader: args.path.endsWith(".css") ? "css" : "tsx",
            resolveDir: path.dirname(args.path),
          };
        });
        instance.onLoad({ filter: /.*/, namespace: "pack" }, (args) => {
          const bytes = packFiles.get(args.path);
          return bytes === undefined ? null : {
            contents: bytes,
            loader: args.path.endsWith(".css") ? "css" :
              args.path.endsWith(".json") ? "json" : "tsx",
          };
        });
        instance.onResolve({ filter: /.*/ }, (args) => {
          if (args.kind === "entry-point") return null;
          if (args.path === "react" || args.path.startsWith("react/") ||
              args.path === "react-dom/client" ||
              args.path === "@fluentui/react-components" ||
              args.path === "@fluentui/react-icons" ||
              args.path.startsWith("pack:")) return null;
          if (args.namespace === "prototype" || args.namespace === "file") return null;
          return { errors: [{ text: `Unsupported Prototype import "${args.path}".` }] };
        });
      },
    };
    try {
      const { build } = await import("esbuild");
      const result = await build({
        stdin: {
          contents: [
            'import React from "react";',
            'import { createRoot } from "react-dom/client";',
            'import App from "./src/App";',
            'createRoot(document.getElementById("root")!).render(<App />);',
          ].join("\n"),
          sourcefile: "entry.tsx",
          loader: "tsx",
          resolveDir: "",
        },
        plugins: [plugin],
        bundle: true,
        write: false,
        outdir: "preview",
        platform: "browser",
        absWorkingDir: process.cwd(),
        format: "iife",
        target: "es2022",
        jsx: "automatic",
        logLevel: "silent",
      });
      const javascript = result.outputFiles.find((file) => file.path.endsWith(".js"))?.text;
      const css = result.outputFiles.filter((file) => file.path.endsWith(".css")).map((file) => file.text).join("\n");
      if (!javascript) throw new Error("The Prototype build did not emit JavaScript.");
      return {
        ok: true,
        html: `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'"><style>html,body,#root{min-height:100%;margin:0}body{font-family:Segoe UI,system-ui,sans-serif}${escapeStyle(css)}</style></head><body><div id="root"></div>${output.manifest ? `<script data-prototype-click-controls>${escapeScript(prototypeStageBridgeSource(output.manifest))}</script>` : ""}<script>${escapeScript(javascript)}</script></body></html>`,
        error: "",
      };
    } catch (error) {
      return previewFailure(error instanceof Error ? error.message : String(error));
    }
  }

  private async loadComponentPacks(project: DemoProject): Promise<LoadedPack[]> {
    const pins = project.packDependencies ?? [];
    const unique = new Map<string, { version: string; contentHash: string }>();
    for (const pin of pins) {
      const prior = unique.get(pin.packId);
      if (prior && (prior.version !== pin.version || prior.contentHash !== pin.contentHash)) {
        throw new Error(`Project Pack "${pin.packId}" has conflicting exact pins.`);
      }
      unique.set(pin.packId, pin);
    }
    const loaded: LoadedPack[] = [];
    for (const pin of pins) {
      if (loaded.some((item) => item.packId === pin.packId && item.version === pin.version)) continue;
      const accepted = await this.options.library.load(pin.packId, pin.version);
      if (!accepted) throw new Error(`Accepted Pack "${pin.packId}" version ${pin.version} is missing.`);
      if (accepted.record.contentHash !== pin.contentHash) {
        throw new Error(`Accepted Pack "${pin.packId}" version ${pin.version} changed. Review the exact pin again.`);
      }
      const manifestPath = accepted.manifest.consumerManifestPath;
      if (!manifestPath) continue;
      const file = accepted.files.find((item) => item.path === manifestPath);
      if (!file) throw new Error(`Component Pack "${pin.packId}" has no consumer manifest.`);
      const consumer = packConsumerManifestSchemaV2.parse(JSON.parse(new TextDecoder().decode(file.bytes)));
      if (!consumer.components?.length) continue;
      loaded.push({
        packId: pin.packId,
        version: pin.version,
        contentHash: pin.contentHash,
        package: accepted,
        consumer,
      });
      for (const dependency of accepted.manifest.dependencies ?? []) {
        const existing = unique.get(dependency.packId);
        if (existing && (existing.version !== dependency.version ||
            existing.contentHash !== dependency.contentHash)) {
          throw new Error(`Pack "${pin.packId}" and another input require conflicting exact pins for "${dependency.packId}".`);
        }
        unique.set(dependency.packId, dependency);
        if (dependency.kind === "components" &&
            !loaded.some((item) => item.packId === dependency.packId)) {
          const packageValue = await this.options.library.load(dependency.packId, dependency.version);
          if (!packageValue || packageValue.record.contentHash !== dependency.contentHash) {
            throw new Error(`Component Pack dependency "${dependency.packId}" version ${dependency.version} is missing or changed.`);
          }
          const dependencyPath = packageValue.manifest.consumerManifestPath;
          const dependencyFile = dependencyPath &&
            packageValue.files.find((item) => item.path === dependencyPath);
          if (!dependencyFile) throw new Error(`Component Pack dependency "${dependency.packId}" has no consumer manifest.`);
          loaded.push({
            packId: dependency.packId,
            version: dependency.version,
            contentHash: dependency.contentHash,
            package: packageValue,
            consumer: packConsumerManifestSchemaV2.parse(JSON.parse(new TextDecoder().decode(dependencyFile.bytes))),
          });
        }
      }
    }
    if (!loaded.length) throw new Error("Link at least one accepted Component Pack with a consumer kit before building a Prototype.");
    return loaded.sort((left, right) => left.packId.localeCompare(right.packId));
  }

  private async validateReferences(project: DemoProject, referenceIds: readonly string[]): Promise<void> {
    for (const id of referenceIds) {
      const reference = project.references.find((item) => item.id === id);
      if (!reference) throw new Error(`Reference "${id}" is no longer in this Project.`);
      if (reference.kind === "webPage" || reference.kind === "figma") continue;
      if (!isProjectReferencePath(reference.uri)) {
        throw new Error(`Reference "${id}" has an unsafe local path.`);
      }
    }
  }

  private async referenceDisclosures(
    project: DemoProject,
    referenceIds: readonly string[],
  ): Promise<Array<Record<string, unknown>>> {
    const context = this.options.projectStore.getOpenProjectContext();
    const root = path.dirname(context.filePath);
    return Promise.all(referenceIds.map(async (id) => {
      const reference = project.references.find((item) => item.id === id);
      if (!reference) throw new Error(`Reference "${id}" is no longer in this Project.`);
      if (reference.kind === "webPage" || reference.kind === "figma") {
        return { id, kind: reference.kind, uri: reference.uri, title: reference.title ?? "" };
      }
      if (!isProjectReferencePath(reference.uri)) throw new Error(`Reference "${id}" has an unsafe local path.`);
      const filePath = path.join(root, ...reference.uri.split("/"));
      const info = await lstat(filePath);
      if (info.isSymbolicLink() || !info.isFile()) throw new Error(`Reference "${id}" is not a regular local file.`);
      const bytes = await readFile(filePath);
      if (bytes.length !== reference.byteLength ||
          createHash("sha256").update(bytes).digest("hex") !== reference.sha256) {
        throw new Error(`Reference "${id}" changed. Review it again before building.`);
      }
      if (bytes.length > 1_000_000) throw new Error(`Reference "${id}" exceeds the Prototype disclosure limit.`);
      return {
        id,
        kind: reference.kind,
        title: reference.title ?? "",
        mimeType: reference.kind === "screenshot" ? "image/png" : "application/octet-stream",
        dataBase64: bytes.toString("base64"),
        byteLength: bytes.length,
        sha256: reference.sha256,
      };
    }));
  }

  private requirePrototype(state: PrototypeStateV1, id: string): PrototypeDraftV1 {
    const prototype = state.prototypes.find((item) => item.id === id);
    if (!prototype) throw new Error("The selected Prototype no longer exists.");
    return prototype;
  }

  private async readState(): Promise<PrototypeStateV1> {
    const context = this.options.projectStore.getOpenProjectContext();
    try {
      const raw = await readFile(this.statePath(), "utf8");
      const state = prototypeStateSchemaV1.parse(JSON.parse(raw));
      if (state.projectId !== context.project.id) {
        throw new Error("The Prototype state belongs to another Project.");
      }
      return state;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return { schemaVersion: 1, projectId: context.project.id, prototypes: [] };
      }
      throw error;
    }
  }

  private async writeState(state: PrototypeStateV1): Promise<void> {
    prototypeStateSchemaV1.parse(state);
    const target = this.statePath();
    const directory = path.dirname(target);
    await mkdir(directory, { recursive: true });
    const temporary = `${target}.${randomUUID()}.tmp`;
    await writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`, { flag: "wx", mode: 0o600 });
    try {
      await rename(temporary, target);
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  private statePath(): string {
    return path.join(path.dirname(this.options.projectStore.getOpenProjectContext().filePath),
      ".demo-creator", "prototypes.json");
  }

  private stageKey(projectId: string, prototypeId: string, candidateId: string, candidateHash: string): string {
    return `${projectId}:${prototypeId}:${candidateId}:${candidateHash}`;
  }
}

function prototypeDraftSchema(project: DemoProject, value: {
  id: string; name: string; scenario: string; referenceIds: string[];
}): PrototypeDraftV1 {
  return {
    ...value,
    revision: 1,
    packPins: structuredClone(project.packDependencies ?? []),
    files: [],
    versions: [],
  };
}

function prototypeId(name: string, index: number): string {
  return `${name.toLowerCase().replace(/[^a-z0-9]+/gu, "-").replace(/^-|-$/gu, "").slice(0, 80) || "prototype"}-${index}`;
}

function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function manifestBytes(manifest: NonNullable<PrototypeCandidateV1["manifest"]>): string {
  return JSON.stringify(manifest);
}

function manifestMatches(manifest: PrototypeCandidateV1["manifest"], bytes: string | undefined): boolean {
  if (!bytes) return true;
  if (!manifest) return false;
  try {
    return manifestBytes(prototypeInteractionManifestSchemaV1.parse(JSON.parse(bytes))) === manifestBytes(manifest);
  } catch {
    return false;
  }
}

function stageInstanceMatches(candidateId: string, instanceId: string): boolean {
  return instanceId.startsWith(`${candidateId}-`) &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(instanceId.slice(candidateId.length + 1));
}

function stageReadinessProblem(manifest: NonNullable<PrototypeCandidateV1["manifest"]>, snapshot: PrototypeStageSnapshotV1,
  story?: Story, snapshots: PrototypeStageSnapshotV1[] = []): string | { invalidClick: string } | undefined {
  const controls = manifest.screens.find((screen) => screen.screenId === manifest.initialScreenId)!.controls;
  const hasInitialInteraction = manifest.interactions.some((item) => item.screenId === manifest.initialScreenId);
  if (snapshot.activeScreenId !== manifest.initialScreenId || !snapshot.settled || !snapshot.controls ||
      !controls.length || !hasInitialInteraction) {
    return "The stage needs a live interaction on its initial screen. Mark a usable control, declare its interaction, and build again.";
  }

  const path = story ? prototypeGoalPath(story, manifest) : { interactions: [], reviewInputs: undefined, problem: undefined };
  if (path.problem) return path.problem;
  const incomplete = "Run the selected Story path in the live preview before applying this candidate.";
  if (snapshots.length !== path.interactions.length) {
    const next = path.interactions[snapshots.length];
    if (!next || !invalidPrototypeClick(snapshots.at(-1) ?? snapshot, next)) return incomplete;
  }
  const invalidClick = (screen: string, target: string) => ({
    invalidClick: `Click target "${target}" on screen "${screen}" must identify one visible control. Mark the control itself or set data-prototype-click-label to the exact text of one Pack link or button.`,
  });
  const unavailable = controls.filter((control) =>
    !path.interactions.some((item) => item.screenId === manifest.initialScreenId && item.target === control.target && item.kind === control.kind) &&
    !prototypeStageControlAvailable(snapshot, control));
  if (unavailable.length) {
    const invalid = unavailable.find((control) => invalidPrototypeClick(snapshot, control));
    if (invalid) return invalidClick(snapshot.activeScreenId, invalid.target);
    return `The stage control "${unavailable.map((item) => item.target).join(", ")}" is missing, disabled, or ambiguous. Mark a unique usable control on the initial screen and build again.`;
  }

  let source = snapshot;
  for (const [index, interaction] of path.interactions.entries()) {
    const result = snapshots[index];
    if (!result && source.settled && source.activeScreenId === interaction.screenId && invalidPrototypeClick(source, interaction)) {
      return invalidClick(source.activeScreenId, interaction.target);
    }
    if (!result) return incomplete;
    if (!source.settled || source.activeScreenId !== interaction.screenId ||
        !prototypeStageControlAvailable(source, interaction)) {
      return `The live Story path did not find a unique usable control "${interaction.target}" for interaction "${interaction.interactionId}" on screen "${interaction.screenId}".`;
    }
    if (!result.settled || !prototypeStageInteractionMatches(result, interaction) ||
        result.activeScreenId !== (interaction.destinationScreenId ?? interaction.screenId)) {
      return `The live Story path did not complete interaction "${interaction.interactionId}".`;
    }
    if (interaction.kind === "type" || interaction.kind === "select") {
      if (!prototypeStageControlAvailable(result, interaction)) {
        return `The live Story path did not complete interaction "${interaction.interactionId}".`;
      }
      if (interaction.input?.required) {
        const input = prototypeGoalReviewInput(interaction, path.reviewInputs?.[index]);
        const value = result.values?.[interaction.target];
        if (input === undefined || value === undefined || String(value) !== String(input)) {
          return `The live Story path did not retain the value for "${interaction.target}".`;
        }
      }
    }
    source = result;
  }
  return undefined;
}

function prototypeGoalPrompt(story: Story): {
  goalRequirements: ReturnType<typeof prototypeGoalRequirements>; goalInstructions: string[];
} {
  const goalRequirements = prototypeGoalRequirements(story);
  const goalInstructions = [
    "Preserve the Story narration, cue order and IDs, and action IDs. Keep explicit screen IDs, interaction IDs and targets. Use an action ID as its interactionId when no explicit interaction ID is supplied.",
    "Start at the manifest initialScreenId. Follow cue order and each cue's step order in one continuous path. Build the start and return path as reachable interactions; declare destinationScreenId for each screen change. An empty steps array is orientation, not an interaction.",
    "Honor any prohibition on submission in the Story: do not submit the form or call a submission API.",
  ];
  if (goalRequirements.some((cue) => cue.steps.some((step) => step.kind === "type"))) {
    goalInstructions.push(
      "For every type step, declare kind: \"type\" and matching input: { \"type\": \"string\", \"required\": true }, even when the Story supplies no quoted value. Use a real native writable control; a click is not a substitute for typing.",
      "Keep the pinned Pack form. When its field is read-only, add a labeled local draft input in a supported slot alongside the form. Do not replace the form, overlay it, disable a field, invent a Pack API, or override the DOM.",
      "Keep entered values in local state across rerenders and keep distinct values separate. Mark the actual writable control with the matching target and interaction ID.",
    );
  }
  return { goalRequirements, goalInstructions };
}

function goalCoverage(
  task: NonNullable<PrototypeDraftV1["task"]>,
  candidate: PrototypeCandidateV1,
  context: ReturnType<ProjectStore["getOpenProjectContext"]>,
): string | undefined {
  if (!task.goal) return undefined;
  const edition = context.project.editions.find((item) => item.id === task.goal!.editionId);
  if (!edition || digest(JSON.stringify(edition.story)) !== task.goal.revision) {
    return "The selected Story changed. Choose the current Story and start a new Prototype build.";
  }

  return prototypeGoalCoverageProblem(task.goal.story, candidate.manifest);
}

function prototypeQuestion(raw: string): boolean {
  if (!/^\s*(?:```|[{\[])/u.test(raw)) {
    return /\?\s*$|^(?:which|what|could|can|please|do you|would you)\b/iu.test(raw.trim());
  }
  try {
    const reply = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/gu, ""));
    return Boolean(reply && typeof reply === "object" && !("files" in reply) &&
      typeof reply.message === "string" && /\?/u.test(reply.message));
  } catch {
    return false;
  }
}

function publicState(state: PrototypeStateV1): PrototypeStateV1 {
  const result = structuredClone(state);
  for (const prototype of result.prototypes) {
    for (const version of prototype.versions) delete version.artifacts;
  }
  return result;
}

function candidateReviewHash(
  candidate: Pick<PrototypeCandidateV1, "projectVersion" | "prototypeId" | "prototypeRevision" | "taskId" |
    "inputHash" | "outputHash" | "files" | "packPins" | "compositions">,
  projectId: string,
): string {
  return digest(JSON.stringify({
    projectId,
    projectVersion: candidate.projectVersion,
    prototypeId: candidate.prototypeId,
    prototypeRevision: candidate.prototypeRevision,
    taskId: candidate.taskId,
    inputHash: candidate.inputHash,
    outputHash: candidate.outputHash,
    files: candidate.files,
    packPins: candidate.packPins,
    compositions: candidate.compositions,
  }));
}

function candidateDigest(candidate: Pick<PrototypeCandidateV1, "previewHtml" | "manifest" | "manifestJson" | "reviewHash">): string {
  return digest(JSON.stringify({
    reviewHash: candidate.reviewHash,
    previewHash: digest(candidate.previewHtml),
    ...(candidate.manifest ? { manifestHash: digest(candidate.manifestJson ?? manifestBytes(candidate.manifest)) } : {}),
  }));
}

function appliedStageId(projectId: string, prototypeId: string, revision: number, contentHash: string): string {
  return digest(JSON.stringify([projectId, prototypeId, revision, contentHash]));
}

function packagedModulePath(request: string): string {
  const resolved = require.resolve(request);
  return process.platform === "win32" && process.versions.electron
    ? resolved.replace(`${path.sep}app.asar${path.sep}`, `${path.sep}app.asar.unpacked${path.sep}`)
    : resolved;
}

function parseAgentOutput(value: string): AgentOutput {
  const trimmed = value.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/u.exec(trimmed);
  return agentOutputSchema.parse(JSON.parse(fenced?.[1] ?? trimmed));
}

function previewFailure(error: string): { ok: false; html: string; error: string } {
  const safe = error.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  return {
    ok: false,
    html: `<!doctype html><html><body style="font-family:Segoe UI;padding:24px"><h1>Preview build failed</h1><pre>${safe}</pre></body></html>`,
    error,
  };
}

function escapeScript(value: string): string {
  return value.replace(/<\/script/giu, "<\\/script");
}

function escapeStyle(value: string): string {
  return value.replace(/<\/style/giu, "<\\/style");
}

export function registerPrototypeIpc(
  ipcMain: IpcMain,
  requireTrustedWindow: (event: Electron.IpcMainInvokeEvent) => Electron.BrowserWindow,
  workspace: PrototypeWorkspace,
): void {
  ipcMain.handle(prototypeIpcChannels.load, (event) => {
    requireTrustedWindow(event);
    return workspace.load();
  });
  ipcMain.handle(prototypeIpcChannels.create, (event, value) => {
    requireTrustedWindow(event);
    return workspace.create(value);
  });
  ipcMain.handle(prototypeIpcChannels.start, (event, id, message, goalEditionId) => {
    requireTrustedWindow(event);
    return workspace.start(z.string().min(1).parse(id), z.string().min(1).max(16_384).parse(message),
      goalEditionId === undefined ? undefined : z.string().min(1).parse(goalEditionId));
  });
  ipcMain.handle(prototypeIpcChannels.refresh, (event, id) => {
    requireTrustedWindow(event);
    return workspace.refresh(z.string().min(1).parse(id));
  });
  ipcMain.handle(prototypeIpcChannels.apply, (event, id, candidateId, candidateHash, instanceId) => {
    requireTrustedWindow(event);
    return workspace.apply(z.string().min(1).parse(id), z.string().min(1).parse(candidateId),
      z.string().regex(/^[a-f0-9]{64}$/u).parse(candidateHash), instanceId === undefined ? undefined : z.string().min(1).parse(instanceId));
  });
  ipcMain.handle(prototypeIpcChannels.discard, (event, id, candidateId) => {
    requireTrustedWindow(event);
    return workspace.discard(z.string().min(1).parse(id), z.string().min(1).parse(candidateId));
  });
  ipcMain.handle(prototypeIpcChannels.edit, (event, id, revision, filePath, content) => {
    requireTrustedWindow(event);
    return workspace.edit(
      z.string().min(1).parse(id),
      z.number().int().positive().parse(revision),
      z.string().min(1).parse(filePath),
      z.string().max(256_000).parse(content),
    );
  });
  ipcMain.handle(prototypeIpcChannels.stop, (event, id) => {
    requireTrustedWindow(event);
    return workspace.stop(z.string().min(1).parse(id));
  });
  ipcMain.handle(prototypeIpcChannels.applied, (event, id, revision, contentHash) => {
    requireTrustedWindow(event);
    return workspace.loadAppliedPrototype(
      z.string().min(1).parse(id), z.number().int().positive().parse(revision),
      z.string().regex(/^[a-f0-9]{64}$/u).parse(contentHash),
    );
  });
  ipcMain.handle(prototypeIpcChannels.confirmStage, (event, id, candidateId, candidateHash, instanceId, snapshot, goalSnapshots) => {
    requireTrustedWindow(event);
    return workspace.confirmPrototypeStage(z.string().min(1).parse(id), z.string().min(1).parse(candidateId),
      z.string().regex(/^[a-f0-9]{64}$/u).parse(candidateHash), z.string().min(1).parse(instanceId),
      prototypeStageSnapshotSchemaV1.parse(snapshot),
      goalSnapshots === undefined ? undefined : z.array(prototypeStageSnapshotSchemaV1).max(256).parse(goalSnapshots));
  });
  ipcMain.handle(prototypeIpcChannels.closeStage, (event, id, candidateId, instanceId) => {
    requireTrustedWindow(event);
    return workspace.closePrototypeStage(z.string().min(1).parse(id), z.string().min(1).parse(candidateId), z.string().min(1).parse(instanceId));
  });
}
