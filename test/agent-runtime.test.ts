import assert from "node:assert/strict";
import { cp, mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { realpathSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import type {
  GetAuthStatusResponse,
  Model,
  CreateSessionOptions,
  Tool
} from "@microsoft/copilot-sdk";
import {
  assembleAgentTaskRuntime,
  formatAgentDisclosure,
  agentTaskAllowedTools,
  formatAgentTaskSendPrompt,
  namedAgentTools,
  resolveAgentRuntimeDirectory
} from "../src/main/agent-runtime.js";
import { ChatService } from "../src/main/chat-service.js";
import { ChatMetadataStore } from "../src/main/chat-metadata-store.js";
import { ProjectStore } from "../src/main/project-store.js";
import type { IndexedArchiveEntry } from "../src/main/archive-reader.js";
import { PackDownloadSourceService } from "../src/main/pack-download-sources.js";
import {
  CopilotService,
  type DraftClient,
  type DraftSession
} from "../src/main/copilot.js";
import type { PackChatActivityUpdate } from "../src/shared/pack-chat-activity.js";
import { makeTestDirectory, sampleProject } from "./helpers.js";

function fakeTool(name: string): Tool {
  return {
    name,
    description: `Fake ${name}`,
    parameters: { type: "object", properties: {}, required: [] },
    handler: async () => "ok",
  };
}

test("Pack efficiency prompts require compact reuse and bounded retries", async () => {
  const runtime = resolveAgentRuntimeDirectory();
  const files = await Promise.all([
    readFile(path.join(runtime, "tasks", "pack-component-chat.md"), "utf8"),
    readFile(path.join(runtime, "tasks", "pack-icons-chat.md"), "utf8"),
    readFile(path.join(runtime, "tasks", "director-coordinate.md"), "utf8"),
    readFile(path.join(runtime, "skills", "pack-shared-browser", "SKILL.md"), "utf8"),
    readFile(path.join(runtime, "skills", "pack-canvas-protocol", "SKILL.md"), "utf8"),
    readFile(path.join(runtime, "skills", "pack-component-extract", "SKILL.md"), "utf8"),
  ]);
  const prompt = files.join("\n");
  assert.match(prompt, /browser_explore/u);
  assert.match(prompt, /evidence ID/u);
  assert.match(prompt, /next.*Coverage gap/iu);
  assert.match(prompt, /batch related/iu);
  assert.match(prompt, /deterministic failure/iu);
  assert.match(prompt, /transient failure once/iu);
  assert.match(prompt, /reobserve/iu);
  assert.match(prompt, /In\s+Autopilot, do not ask: set `choice` to null and continue/u);
  assert.doesNotMatch(prompt, /request the next gap|Request the next\s+missing/u);
  assert.doesNotMatch(prompt, /Fluent UI|Material UI|Chakra UI/u);
});

test("Component capture prompts describe the bounded whole-page fallback consistently", async () => {
  const runtime = resolveAgentRuntimeDirectory();
  const task = await readFile(path.join(runtime, "tasks", "pack-component-chat.md"), "utf8");
  const skill = await readFile(path.join(runtime, "skills", "pack-component-extract", "SKILL.md"), "utf8");
  for (const text of [task, skill]) {
    assert.match(text, /bounded read of page structure and styles/u);
    assert.match(text, /smaller region/u);
    assert.doesNotMatch(text, /reports that the structure is missing|image with an explicit structure gap/u);
  }
  assert.equal((task.match(/complete same-state measurement/gu) ?? []).length, 1);
  assert.equal((task.match(/invent a\s+CSS selector from page text/gu) ?? []).length, 1);
  assert.match(task, /real surface ID from the brief as `surfaceId`/u);
  assert.match(task, /planned page\s+pattern or component ID as `targetId`/u);
  assert.match(task, /An unlinked target needs an explicit real surface when several surfaces\s+exist/u);
  assert.doesNotMatch(task, /pass\s+its exact ID as `surfaceId`/u);
});

class InspectableClient implements DraftClient {
  configs: CreateSessionOptions[] = [];
  prompts: string[] = [];
  response: unknown = { message: "Done.", a2uiMessages: [] };
  eventsToEmitOnCreate: Array<{ type: string; agentId?: string; data: Record<string, unknown> }> = [];
  selectedAgentMode: "from-config" | "missing" | "null-rpc" | "wrong-rpc" = "from-config";

  async start(): Promise<void> {}
  async stop(): Promise<Error[]> { return []; }
  async getAuthStatus(): Promise<GetAuthStatusResponse> {
    return { isAuthenticated: true, authType: "user", host: "https://github.com", login: "alice" };
  }
  async listModels(): Promise<Model[]> {
    return [{
      id: "model-live",
      name: "Live model",
      capabilities: { supports: { vision: false, reasoningEffort: false, structured_outputs: true }, limits: { max_context_window_tokens: 10_000 } } as Model["capabilities"],
    }];
  }
  async createSession(config: CreateSessionOptions): Promise<DraftSession> {
    this.configs.push(config);
    for (const event of this.eventsToEmitOnCreate) {
      config.events?.onEvent?.(event as never);
    }
    const mode = this.selectedAgentMode;
    const canvases = config.canvases?.definitions ?? [];
    const extensionId = config.canvases?.provider?.id ?? "";
    return {
      ...(config.sessionId ? { agentTaskSession: {
        sessionId: config.sessionId,
        rpc: { tasks: {
          list: async () => ({ tasks: [] }),
          getProgress: async () => ({}),
          sendMessage: async () => ({ sent: true }),
        } },
        getEvents: async () => [],
      } } : {}),
      ...(canvases.length ? {
        canvasSession: {
          sessionId: "inspectable-session",
          rpc: {
            canvas: {
              list: async () => ({
                canvases: canvases.map((canvas) => ({
                  ...canvas.declaration,
                  extensionId,
                  canvasId: canvas.declaration.id,
                })),
              }),
              listOpen: async () => ({ openCanvases: [] }),
              open: async () => { throw new Error("Not used."); },
              close: async () => { throw new Error("Not used."); },
              action: { invoke: async () => { throw new Error("Not used."); } },
            },
          },
        },
      } : {}),
      ...(mode === "from-config"
        ? { getSelectedAgent: async () => config.agents?.selected ?? null }
        : mode === "null-rpc"
          ? { getSelectedAgent: async () => null }
          : mode === "wrong-rpc"
            ? { getSelectedAgent: async () => "unexpected-agent" }
            : {}),
      sendAndWait: async (prompt) => {
        this.prompts.push(prompt);
        return this.response;
      },
      disconnect: async () => {},
    };
  }
  async resumeSession(sessionId: string, config: CreateSessionOptions): Promise<DraftSession> {
    return this.createSession({ ...config, sessionId });
  }
}

test("resolves agent-runtime from app root regardless of cwd and from resourcesPath when packaged", () => {
  const originalCwd = process.cwd();
  try {
    process.chdir(path.dirname(originalCwd));
    const devDir = resolveAgentRuntimeDirectory();
    assert.equal(devDir, path.join(realpathSync(originalCwd), "resources", "agent-runtime"));
    const pkgResources = path.join("C:\\Program Files", "Demo Creator", "resources");
    assert.equal(
      resolveAgentRuntimeDirectory(pkgResources),
      path.join(pkgResources, "agent-runtime"),
    );
  } finally {
    process.chdir(originalCwd);
  }
});

test("assembles isolated Pack consumer smoke instructions", () => {
  const runtime = assembleAgentTaskRuntime("pack-consumer-smoke", {
    agentRuntimeDirectory: resolveAgentRuntimeDirectory(),
  });
  assert.equal(runtime.agentName, "prototype");
  assert.equal(runtime.profile.name, "prototype");
  assert.equal(runtime.profile.displayName, "Prototype");
  assert.match(runtime.profile.prompt, /exact Pack consumer kits/u);
  assert.deepEqual(runtime.skillNames, []);
  assert.deepEqual(runtime.tools, []);
  assert.match(runtime.taskInstructions, /consumer\/smoke\.tsx/u);
  assert.doesNotMatch(
    [runtime.profile.prompt, runtime.taskInstructions].join("\n"),
    /story|a2uiMessages|Canvas|fidelity/iu,
  );
});

test("ignores profile front matter configuration and scopes tools and skills per agent and task", async () => {
  const dir = await makeTestDirectory();
  const runtimeDir = path.join(dir.path, "agent-runtime");
  await cp(resolveAgentRuntimeDirectory(), runtimeDir, { recursive: true });
  // Inject disallowed front-matter keys into pack.agent.md to prove host ignores them.
  await writeFile(path.join(runtimeDir, "agents", "pack.agent.md"), [
    "---",
    "name: pack",
    "displayName: Pack",
    "description: Pack profile.",
    "tools:",
    "  - bash",
    "skills:",
    "  - arbitrary-skill",
    "model: evil-model",
    "---",
    "",
    "Role instructions for Pack."
  ].join("\n"));

  try {
    const allBrowserTools = [
      "browser_open_tab",
      "browser_list_tabs",
      "browser_list_viewports",
      "browser_set_viewport",
      "browser_switch_tab",
      "browser_close_tab",
      "browser_snapshot",
      "browser_screenshot",
      "browser_explore",
      "browser_icon_candidates",
      "browser_discover_icon_inventory",
      "pack_inventory_status",
      "pack_download_icons",
      "pack_capture_evidence",
      "browser_component_styles",
      "browser_component_fonts",
      "browser_component_snapshot",
      "browser_component_state",
      "browser_component_breakpoints",
      "browser_compare_component_screenshots",
      "browser_compare_pattern_screenshots",
      "browser_click",
      "browser_hover",
      "browser_type",
      "browser_select",
      "browser_press",
      "browser_scroll",
      "browser_scroll_to_element",
      "browser_navigate",
      "canvas_list_capabilities",
      "canvas_get_state",
      "canvas_invoke_action",
      "pack_workspace_list",
      "pack_workspace_read",
      "pack_workspace_write",
      "pack_build",
      "pack_workspace_run",
      "pack_list_dependency_choices",
      "pack_propose_dependency_pin",
      "pack_search_dependency_icons",
      "pack_fetch_source_file",
      "pack_list_archive_entries",
      "pack_import_source_icons",
    ].map(fakeTool);

    const demoSingle = assembleAgentTaskRuntime("demo-story-single", {
      agentRuntimeDirectory: runtimeDir,
      browserTools: allBrowserTools,
    });
    assert.equal(demoSingle.agentName, "demo");
    assert.deepEqual(demoSingle.skillNames, ["demo-story-a2ui", "demo-shared-browser"]);
    assert.deepEqual(demoSingle.tools.map((t) => t.name), [
      "browser_open_tab",
      "browser_list_tabs",
      "browser_list_viewports",
      "browser_set_viewport",
      "browser_switch_tab",
      "browser_close_tab",
      "browser_snapshot",
      "browser_click",
      "browser_hover",
      "browser_type",
      "browser_select",
      "browser_press",
      "browser_scroll",
      "browser_scroll_to_element",
      "browser_navigate",
      "canvas_list_capabilities",
      "canvas_get_state",
      "canvas_invoke_action",
    ]);

    const demoBatchNoBrowser = assembleAgentTaskRuntime("demo-story-batch", {
      agentRuntimeDirectory: runtimeDir,
      browserTools: [],
    });
    assert.equal(demoBatchNoBrowser.enableSkills, false);
    assert.deepEqual(demoBatchNoBrowser.skillNames, []);
    assert.equal(demoBatchNoBrowser.profile.skills, undefined);

    const packIcons = assembleAgentTaskRuntime("pack-icons-chat", {
      agentRuntimeDirectory: runtimeDir,
      browserTools: allBrowserTools,
    });
    assert.equal(packIcons.profile.tools, undefined);
    assert.equal(packIcons.profile.model, undefined);
    assert.deepEqual(packIcons.profile.skills, [
      "pack-canvas-protocol",
      "pack-icon-target",
      "pack-shared-browser",
    ]);
    assert.equal(packIcons.tools.length, 32);
    assert.deepEqual(packIcons.tools.map((tool) => tool.name).slice(-8), [
      "pack_workspace_list",
      "pack_workspace_read",
      "pack_workspace_write",
      "pack_build",
      "pack_workspace_run",
      "pack_fetch_source_file",
      "pack_list_archive_entries",
      "pack_import_source_icons",
    ]);
    const iconSkill = await readFile(
      path.join(runtimeDir, "skills", "pack-icon-target", "SKILL.md"),
      "utf8",
    );
    const canvasSkill = await readFile(
      path.join(runtimeDir, "skills", "pack-canvas-protocol", "SKILL.md"),
      "utf8",
    );
    assert.match(iconSkill, /kind: "svg"/u);
    assert.match(iconSkill, /browser_discover_icon_inventory` once/u);
    assert.match(iconSkill, /browser_screenshot` once/u);
    assert.match(iconSkill, /pack_download_icons.*exactly once/u);
    assert.match(iconSkill, /download_queued/u);
    assert.doesNotMatch(iconSkill, /acquire-browser-assets/u);
    assert.doesNotMatch(iconSkill, /`pack_download_icons` downloads the icons and builds the Pack/u);
    assert.doesNotMatch(iconSkill, /Do not request approval for a redirect target\./u);
    assert.match(iconSkill, /original download link on the approved page/u);
    assert.match(iconSkill, /Do not pass an unlinked final redirect URL/u);
    assert.match(iconSkill, /Leave `requestLinkedSiteApproval` unset for a same-site link/u);
    assert.match(iconSkill, /Pack-scoped approval card for that exact redirect site before contacting it and resumes the same call/u);
    assert.match(iconSkill, /Decide from the current `pack_fetch_source_file` tool result, not from earlier chat replies/u);
    assert.match(iconSkill, /SITE_DENIED.*report the denied site and stop instead of retrying/u);
    assert.match(packIcons.taskInstructions, /call `pack_fetch_source_file` and decide from its current tool result, not from earlier chat replies/u);
    assert.match(packIcons.taskInstructions, /earlier "blocked" answer is not a `SITE_DENIED` result/u);
    assert.match(packIcons.taskInstructions, /Use `browser_explore` for multi-step/u);
    assert.match(canvasSkill, /set the initial Pack version to `0\.1\.0`/u);
    assert.match(canvasSkill, /do not present it as a source release/u);

    const packCandidate = assembleAgentTaskRuntime("pack-candidate", {
      agentRuntimeDirectory: runtimeDir,
      browserTools: allBrowserTools,
    });
    assert.equal(packCandidate.enableSkills, true);
    assert.equal(packCandidate.agentName, "pack-component");
    assert.equal(packCandidate.tools.some((tool) => tool.name === "browser_screenshot"), true);
    assert.equal(packCandidate.tools.some((tool) => tool.name === "browser_snapshot"), true);
    assert.equal(packCandidate.tools.some((tool) => tool.name === "browser_component_snapshot"), true);
    assert.equal(packCandidate.tools.some((tool) => tool.name === "pack_capture_evidence"), true);
    assert.deepEqual(packCandidate.skillNames, [
      "pack-canvas-protocol",
      "pack-component-document",
      "pack-component-extract",
      "pack-component-fidelity-audit",
      "pack-shared-browser",
    ]);
    const packComponents = assembleAgentTaskRuntime("pack-components-chat", {
      agentRuntimeDirectory: runtimeDir,
      browserTools: allBrowserTools,
    });
    assert.deepEqual(packComponents.tools.map((tool) => tool.name).slice(-7), [
      "pack_workspace_list",
      "pack_workspace_read",
      "pack_workspace_write",
      "pack_build",
      "pack_list_dependency_choices",
      "pack_propose_dependency_pin",
      "pack_search_dependency_icons",
    ]);
    assert.equal(packComponents.tools.some((tool) => tool.name === "browser_screenshot"), true);
    assert.equal(packComponents.tools.some((tool) => tool.name === "browser_snapshot"), true);
    assert.equal(packComponents.tools.some((tool) => tool.name === "browser_click"), true);
    assert.equal(packComponents.tools.some((tool) => tool.name === "browser_component_snapshot"), true);
    assert.doesNotMatch(packComponents.taskInstructions, /every turn/u);
    assert.match(packComponents.taskInstructions,
      /`canvas_get_state` once at turn start[\s\S]*after a Canvas or workspace write/u);
    assert.match(packComponents.taskInstructions, /site-agnostic building-block taxonomy/u);
    assert.match(packComponents.taskInstructions, /small reusable components, not one page/u);
    assert.match(packComponents.taskInstructions, /Pack References and pinned dependencies/u);
    assert.match(packComponents.taskInstructions, /referenced Component Packs/u);
    assert.match(packComponents.taskInstructions, /packFidelityPolicyDefaultsV1/u);
    assert.match(packComponents.taskInstructions, /synthetic example data/u);
    assert.match(packComponents.taskInstructions, /Use `browser_explore` for a multi-step/u);
    assert.doesNotMatch(packComponents.taskInstructions, /at or above 1%|below 1%|at the 1%/u);
    assert.doesNotMatch(packComponents.taskInstructions, /Write each page pattern as one page/u);
    assert.match(packComponents.profile.prompt,
      /Mixed screens must isolate each Pack's tokens, CSS, and IDs/u);
    assert.equal(packComponents.agentName, "pack-component");
    assert.equal(packComponents.profile.displayName, "Component Pack");
    assert.deepEqual(packComponents.skillNames, [
      "pack-canvas-protocol",
      "pack-component-document",
      "pack-component-extract",
      "pack-component-fidelity-audit",
      "pack-shared-browser",
    ]);
    const componentInstructions = (await Promise.all(
      packComponents.skillDirectories.map((directory) =>
        readFile(path.join(directory, "SKILL.md"), "utf8")),
    ).then((instructions) => [packComponents.taskInstructions, ...instructions].join("\n")));
    assert.match(componentInstructions, /interchangeable `string\[\]`|interchangeable string lists/u);
    assert.match(componentInstructions, /arrays of named row objects/u);
    assert.match(componentInstructions, /stable icon names/u);
    assert.match(componentInstructions, /referenced Component Packs/u);
    assert.match(componentInstructions,
      /only the page types and states shown by the brief's requested surfaces/u);
    assert.match(componentInstructions,
      /Do not turn unrequested surfaces into planned entries or blockers/u);
    assert.doesNotMatch(componentInstructions, /Fluent UI|Fluent React/u);
    assert.doesNotMatch(componentInstructions, /raw capture replay|one page component per pattern/u);

    for (const taskName of [
      "pack-intake",
      "pack-icons-chat",
    ] as const) {
      assert.ok(
        assembleAgentTaskRuntime(taskName, {
          agentRuntimeDirectory: runtimeDir,
          browserTools: allBrowserTools,
        }).tools.some((tool) => tool.name === "browser_screenshot"),
        `${taskName} exposes browser_screenshot`,
      );
    }
    assert.ok(packComponents.tools.some((tool) => tool.name === "pack_capture_evidence"));
    assert.equal(packComponents.tools.some((tool) => tool.name === "pack_fetch_source_file"), false);
    assert.equal(packComponents.tools.some((tool) => tool.name === "pack_list_archive_entries"), false);
    assert.equal(packComponents.tools.some((tool) => tool.name === "pack_import_source_icons"), false);
    const packIntake = assembleAgentTaskRuntime("pack-intake", {
      agentRuntimeDirectory: runtimeDir,
      browserTools: allBrowserTools,
    });
    assert.equal(packIntake.tools.some((tool) => tool.name === "pack_fetch_source_file"), false);
    assert.equal(packIntake.tools.some((tool) => tool.name === "pack_list_archive_entries"), false);
    assert.equal(packIntake.tools.some((tool) => tool.name === "pack_import_source_icons"), false);
    assert.doesNotMatch(iconSkill, /google|github/iu);
    assert.match(iconSkill, /offers the requested icons as a download/u);
    assert.match(iconSkill, /not page chrome/u);
    assert.match(iconSkill, /only one variant, say so in chat/u);
  } finally {
    await dir.cleanup();
  }
});

test("Pack target tasks disclose opening tools without an existing browser", () => {
  const tools = [
    "browser_open_tab",
    "browser_list_tabs",
    "canvas_list_capabilities",
    "canvas_get_state",
    "canvas_invoke_action",
  ].map(fakeTool);
  for (const taskName of [
    "pack-intake",
    "pack-icons-chat",
    "pack-components-chat",
    "pack-candidate",
  ] as const) {
    const runtime = assembleAgentTaskRuntime(taskName, {
      agentRuntimeDirectory: resolveAgentRuntimeDirectory(),
      browserTools: tools,
    });
    assert.deepEqual(runtime.tools.map((tool) => tool.name), [
      "browser_open_tab",
      "browser_list_tabs",
      "canvas_list_capabilities",
      "canvas_get_state",
      "canvas_invoke_action",
    ]);
    assert.ok(runtime.skillNames.includes("pack-shared-browser"));
  }
  const demo = assembleAgentTaskRuntime("demo-story-single", {
    agentRuntimeDirectory: resolveAgentRuntimeDirectory(),
    browserTools: tools.filter((tool) => tool.name.startsWith("canvas_")),
  });
  assert.deepEqual(demo.tools.map((tool) => tool.name), [
    "canvas_list_capabilities",
    "canvas_get_state",
    "canvas_invoke_action",
  ]);
});

test("Pack icon prompt chooses one scalable SVG size without dropping distinct variants", async () => {
  const runtime = assembleAgentTaskRuntime("pack-icons-chat", {
    agentRuntimeDirectory: resolveAgentRuntimeDirectory(),
  });
  const prompt = formatAgentTaskSendPrompt(
    runtime.taskInstructions,
    JSON.stringify({ message: "Build the icon Pack." }),
  );

  assert.match(
    prompt,
    /For the same scalable SVG design offered at several sizes, choose the one size that best fits the author's request and the source\./u,
  );
  assert.match(prompt, /Do not set a global SVG size\./u);
  assert.match(prompt, /Preserve distinct designs, styles, and shapes\./u);
  assert.match(prompt, /Put only interchangeable size folder names in `preferVariantFolders`/u);

  const skillDirectory = runtime.skillDirectories.find((directory) =>
    directory.endsWith(path.join("pack-icon-target")));
  assert.ok(skillDirectory);
  const iconSkill = await readFile(path.join(skillDirectory, "SKILL.md"), "utf8");
  assert.match(iconSkill, /Do not put filled, regular, outline, or other visual-style or shape folders/u);
  assert.match(iconSkill, /Put only interchangeable size folder names in `preferVariants`/u);
  assert.match(iconSkill, /Put only interchangeable size folder names in `preferVariantFolders`/u);
});

test("Pack icon archive selection preserves styles while choosing one size", () => {
  const entry = (entryId: number, archivePath: string): IndexedArchiveEntry => {
    const segments = archivePath.split("/");
    const fileName = segments.at(-1)!;
    return {
      entryId: `entry-${entryId}`,
      path: archivePath,
      normalizedKey: archivePath.normalize("NFKC").toLowerCase(),
      normalizedSegments: segments.map((segment) => segment.normalize("NFKC").toLowerCase()),
      folderSegments: segments.slice(0, -1),
      fileName,
      stem: fileName.replace(/\.svg$/u, ""),
      sizeBytes: 100,
      compressedSizeBytes: 80,
      crc32: entryId,
      type: "svg",
      isDirectory: false,
    };
  };
  const service = Object.create(PackDownloadSourceService.prototype) as PackDownloadSourceService;
  const importTool = service.toolsForWindow({} as never)
    .find((tool) => tool.name === "pack_import_source_icons");
  assert.ok(importTool);
  const importParameters = importTool.parameters as {
    properties: {
      selection: {
        properties: Record<string, unknown>;
      };
    };
  };
  assert.ok(importParameters.properties.selection.properties.preferVariantFolders);
  const select = (service as unknown as {
    selectArchiveEntries(
      archive: unknown,
      selection: {
        preferFormats: ["svg"];
        preferVariantFolders: string[];
      },
      context: {
        existingAssetCount: number;
        existingAssetBytes: number;
        existingAssetNames: ReadonlySet<string>;
      },
    ): {
      chosen: Array<{ archivePath: string | null; category?: string }>;
      omittedVariants: number;
    };
  }).selectArchiveEntries.bind(service);
  const context = {
    existingAssetCount: 0,
    existingAssetBytes: 0,
    existingAssetNames: new Set<string>(),
  };

  const stylePreference = select({
    index: {
      entries: [
        entry(1, "SVG/Filled/activity.svg"),
        entry(2, "SVG/Regular/activity.svg"),
      ],
    },
  }, {
    preferFormats: ["svg"],
    preferVariantFolders: ["filled", "regular"],
  }, context);
  assert.deepEqual(stylePreference.chosen.map((item) => item.archivePath), [
    "SVG/Filled/activity.svg",
  ]);
  assert.equal(stylePreference.omittedVariants, 1);

  const sizePreference = select({
    index: {
      entries: [
        entry(3, "SVG/Filled/16/activity.svg"),
        entry(4, "SVG/Filled/24/activity.svg"),
        entry(5, "SVG/Regular/16/activity.svg"),
        entry(6, "SVG/Regular/24/activity.svg"),
      ],
    },
  }, {
    preferFormats: ["svg"],
    preferVariantFolders: ["16", "24"],
  }, context);
  assert.deepEqual(sizePreference.chosen.map((item) => item.archivePath), [
    "SVG/Filled/16/activity.svg",
    "SVG/Regular/16/activity.svg",
  ]);
  assert.deepEqual(sizePreference.chosen.map((item) => item.category).sort(), [
    "Filled",
    "Regular",
  ]);
  assert.equal(sizePreference.omittedVariants, 2);
});

test("agent tasks receive only the browser tools allowed for their owner and task", () => {
  const names = [
    "browser_open_tab",
    "browser_list_tabs",
    "browser_list_viewports",
    "browser_set_viewport",
    "browser_switch_tab",
    "browser_close_tab",
    "browser_snapshot",
    "browser_screenshot",
    "browser_explore",
    "browser_icon_candidates",
    "browser_discover_icon_inventory",
    "pack_inventory_status",
    "pack_download_icons",
    "pack_capture_evidence",
    "browser_click",
    "browser_hover",
    "browser_type",
    "browser_select",
    "browser_press",
    "browser_scroll",
    "browser_scroll_to_element",
    "browser_navigate",
    "browser_component_styles",
    "browser_component_fonts",
    "browser_component_snapshot",
    "browser_component_state",
    "browser_component_breakpoints",
    "browser_compare_component_screenshots",
    "browser_compare_pattern_screenshots",
    "canvas_list_capabilities",
    "canvas_get_state",
    "canvas_invoke_action",
    "pack_workspace_list",
    "pack_workspace_read",
    "pack_workspace_write",
    "pack_build",
    "pack_workspace_run",
    "pack_list_dependency_choices",
    "pack_propose_dependency_pin",
    "pack_search_dependency_icons",
  ].map(fakeTool);
  const toolNames = (taskName: Parameters<typeof assembleAgentTaskRuntime>[0]) =>
    assembleAgentTaskRuntime(taskName, {
      agentRuntimeDirectory: resolveAgentRuntimeDirectory(),
      browserTools: names,
    }).tools.map((tool) => tool.name);

  const projectSingle = toolNames("demo-story-single");
  const projectBatch = toolNames("demo-story-batch");
  for (const projectTask of [projectSingle, projectBatch]) {
    assert.equal(projectTask.includes("browser_snapshot"), true);
    assert.equal(projectTask.includes("browser_navigate"), true);
    assert.equal(projectTask.includes("browser_screenshot"), false);
    assert.equal(projectTask.includes("browser_icon_candidates"), false);
    assert.equal(projectTask.includes("pack_capture_evidence"), false);
    assert.equal(projectTask.some((name) => name.startsWith("pack_")), false);
  }

  const intake = toolNames("pack-intake");
  assert.equal(intake.includes("browser_screenshot"), true);
  assert.equal(intake.includes("browser_icon_candidates"), true);
  assert.equal(intake.includes("pack_download_icons"), true);
  assert.equal(intake.includes("pack_capture_evidence"), false);

  const icons = toolNames("pack-icons-chat");
  assert.equal(icons.includes("browser_explore"), true);
  assert.equal(icons.includes("browser_screenshot"), true);
  assert.equal(icons.includes("browser_icon_candidates"), true);
  assert.equal(icons.includes("pack_workspace_run"), true);
  assert.equal(icons.includes("pack_capture_evidence"), false);
  assert.equal(icons.some((name) => name.startsWith("browser_component_")), false);
  assert.equal(icons.includes("browser_compare_component_screenshots"), false);

  const components = toolNames("pack-components-chat");
  assert.equal(components.includes("browser_explore"), true);
  assert.equal(components.includes("browser_screenshot"), true);
  assert.equal(components.includes("browser_snapshot"), true);
  assert.equal(components.includes("pack_capture_evidence"), true);
  assert.equal(components.includes("browser_icon_candidates"), false);
  assert.equal(components.includes("pack_workspace_run"), false);
  assert.equal(components.includes("browser_click"), true);
  assert.equal(components.includes("browser_type"), true);
  assert.equal(components.includes("browser_hover"), true);
  assert.equal(components.includes("browser_select"), true);
  assert.equal(components.includes("browser_press"), true);
  assert.equal(components.includes("browser_scroll"), true);
  assert.equal(components.includes("browser_scroll_to_element"), true);
  assert.equal(components.includes("browser_navigate"), true);
  assert.equal(components.includes("browser_component_styles"), true);
  assert.equal(components.includes("browser_component_snapshot"), true);
  assert.equal(components.includes("browser_compare_component_screenshots"), true);
  assert.equal(components.includes("browser_compare_pattern_screenshots"), true);
  assert.equal(components.includes("pack_list_dependency_choices"), true);
  assert.equal(components.includes("pack_propose_dependency_pin"), true);
  assert.equal(components.includes("pack_search_dependency_icons"), true);

  const candidate = toolNames("pack-candidate");
  assert.equal(candidate.includes("browser_screenshot"), true);
  assert.equal(candidate.includes("browser_snapshot"), true);
  assert.equal(candidate.includes("pack_capture_evidence"), true);
  assert.equal(candidate.includes("browser_component_styles"), true);
  assert.equal(candidate.includes("browser_component_snapshot"), true);
  assert.equal(candidate.includes("browser_compare_pattern_screenshots"), true);
  assert.equal(candidate.includes("browser_icon_candidates"), false);
});

test("fails explicitly before Send when a required asset is missing, invalid, or symlinked", async (t) => {
  const dir = await makeTestDirectory();
  const runtimeDir = path.join(dir.path, "agent-runtime");
  await cp(resolveAgentRuntimeDirectory(), runtimeDir, { recursive: true });
  const fake = new InspectableClient();
  const service = new CopilotService(dir.path, () => fake, undefined, undefined, 120_000, runtimeDir);

  try {
    await service.check();
    // Corrupt SKILL.md name mismatch
    await writeFile(
      path.join(runtimeDir, "skills", "pack-canvas-protocol", "SKILL.md"),
      "---\nname: wrong-name\ndescription: Broken.\n---\n\nBody.",
    );
    await assert.rejects(
      () => service.generatePackChatResponse("Update brief", "model-live", [], new AbortController().signal),
      /mismatched name/,
    );
    assert.equal(fake.configs.length, 0);

    // Restore valid skill, then delete system.md
    await cp(
      path.join(resolveAgentRuntimeDirectory(), "skills", "pack-canvas-protocol", "SKILL.md"),
      path.join(runtimeDir, "skills", "pack-canvas-protocol", "SKILL.md"),
    );
    await writeFile(path.join(runtimeDir, "system.md"), "   \n");
    await assert.rejects(
      () => service.generateWelcomeProject("Create demo", "model-live"),
      /is empty/,
    );
    assert.equal(fake.configs.length, 0);

    // Next valid request still works (requestInFlight was not left stuck)
    await cp(path.join(resolveAgentRuntimeDirectory(), "system.md"), path.join(runtimeDir, "system.md"));
    const welcome = await service.generateWelcomeProject("Create demo", "model-live");
    assert.equal(welcome.message, "Done.");
    assert.equal(fake.configs.length, 1);

    // Symlinked skill directory is rejected if symlinks can be created
    const outsideDir = path.join(dir.path, "outside-skill");
    await mkdir(outsideDir, { recursive: true });
    await writeFile(path.join(outsideDir, "SKILL.md"), "---\nname: demo-story-a2ui\ndescription: x\n---\n\ndemo-creator.chat.v1");
    const linkTarget = path.join(runtimeDir, "skills", "demo-story-a2ui");
    await writeFile(path.join(runtimeDir, "tasks", "demo-story-batch.md"), "Bad {{UNRESOLVED}} template.");
    assert.throws(
      () => assembleAgentTaskRuntime("demo-story-batch", { agentRuntimeDirectory: runtimeDir }),
      /unresolved placeholders/,
    );
    try {
      await cp(linkTarget, path.join(dir.path, "backup-a2ui"), { recursive: true });
      const fsPromises = await import("node:fs/promises");
      await fsPromises.rm(linkTarget, { recursive: true, force: true });
      await symlink(outsideDir, linkTarget, "junction");
      assert.throws(
        () => assembleAgentTaskRuntime("demo-story-single", { agentRuntimeDirectory: runtimeDir }),
        /must be a real directory/,
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EPERM") {
        t.diagnostic("Skipping symlink check without privilege.");
      } else {
        throw error;
      }
    }
  } finally {
    await service.stop();
    await dir.cleanup();
  }
});

test("records skill-invoked only from runtime skill.invoked events and rejects agent mismatch", async () => {
  const dir = await makeTestDirectory();
  const fake = new InspectableClient();
  const service = new CopilotService(dir.path, () => fake);

  try {
    await service.check();
    fake.response = { message: "Updated.", scope: { productName: null, surfaces: null }, a2uiMessages: [] };

    // No skill.invoked emitted -> no skill-invoked activity inferred
    const updatesWithoutEvent: PackChatActivityUpdate[] = [];
    await service.generatePackIntakeResponse(
      "Create pack",
      "model-live",
      new AbortController().signal,
      JSON.stringify({ message: "Create pack", sentinel: "UNTRUSTED_JSON_SENTINEL" }),
      (u) => updatesWithoutEvent.push(u),
    );
    assert.deepEqual(updatesWithoutEvent, []);
    assert.doesNotMatch(JSON.stringify(fake.configs[0]?.systemMessage ?? ""), /UNTRUSTED_JSON_SENTINEL/);
    assert.match(fake.prompts[0] ?? "", /UNTRUSTED_JSON_SENTINEL/);

    // Emits subagent.selected + skill.invoked during createSession
    fake.eventsToEmitOnCreate = [
      { type: "subagent.selected", data: { agentName: "pack" } },
      { type: "skill.invoked", data: { name: "pack-canvas-protocol", source: "custom" } },
      { type: "skill.invoked", data: { name: "pack-canvas-protocol", source: "custom" } },
      { type: "skill.invoked", data: { name: "unauthorized-skill", source: "custom" } },
      { type: "skill.invoked", data: { name: "pack-shared-browser", source: "builtin" } },
    ];
    const updatesWithEvent: PackChatActivityUpdate[] = [];
    await service.generatePackIntakeResponse(
      "Create pack",
      "model-live",
      new AbortController().signal,
      undefined,
      (u) => updatesWithEvent.push(u),
    );
    assert.deepEqual(updatesWithEvent, [{ type: "skill-invoked", skillName: "pack-canvas-protocol" }]);

    // Mismatched agent selection event fails before Send
    fake.eventsToEmitOnCreate = [
      { type: "subagent.selected", data: { agentName: "demo" } },
    ];
    const sendsBeforeMismatch = fake.prompts.length;
    await assert.rejects(
      () => service.generatePackIntakeResponse("Create pack", "model-live", new AbortController().signal),
      /Expected agent "pack" but runtime selected "demo"/,
    );
    assert.equal(fake.prompts.length, sendsBeforeMismatch);

    // Missing selection (neither subagent.selected nor getSelectedAgent) fails closed before Send
    fake.eventsToEmitOnCreate = [];
    fake.selectedAgentMode = "missing";
    await assert.rejects(
      () => service.generatePackIntakeResponse("Create pack", "model-live", new AbortController().signal),
      /did not confirm selection of agent "pack" before Send/,
    );
    assert.equal(fake.prompts.length, sendsBeforeMismatch);

    // Null getSelectedAgent result fails closed before Send
    fake.selectedAgentMode = "null-rpc";
    await assert.rejects(
      () => service.generatePackIntakeResponse("Create pack", "model-live", new AbortController().signal),
      /Expected agent "pack" to be selected before Send, but runtime reported "none"/,
    );
    assert.equal(fake.prompts.length, sendsBeforeMismatch);

    // Wrong getSelectedAgent result fails closed before Send
    fake.selectedAgentMode = "wrong-rpc";
    await assert.rejects(
      () => service.generatePackIntakeResponse("Create pack", "model-live", new AbortController().signal),
      /Expected agent "pack" to be selected before Send, but runtime reported "unexpected-agent"/,
    );
    assert.equal(fake.prompts.length, sendsBeforeMismatch);
  } finally {
    await service.stop();
    await dir.cleanup();
  }
});

test("production paths keep system, agent role, task instructions, and bound data separate without cross-agent leakage", async () => {
  const dir = await makeTestDirectory();
  const fake = new InspectableClient();
  const service = new CopilotService(dir.path, () => fake);
  const runtimeDir = resolveAgentRuntimeDirectory();

  try {
    await service.check();
    const projectDirectory = path.join(dir.path, "project");
    await mkdir(projectDirectory);
    const store = new ProjectStore();
    const project = sampleProject();
    project.description = "DEMO_PROJECT_SECRET_SENTINEL";
    await store.create(projectDirectory, project);
    const metadata = new ChatMetadataStore(dir.path);
    service.setProjectSessionPersistence({
      binding: async (projectId) => {
        assert.equal(store.getOpenProjectContext().project.id, projectId);
        return metadata.projectCopilotSession(store.getOpenProjectContext());
      },
      created: async (projectId, sessionId) => {
        assert.equal(store.getOpenProjectContext().project.id, projectId);
        await metadata.markCopilotSessionCreated(store.getOpenProjectContext(), sessionId);
      },
      canvases: async (projectId, sessionId, canvases, bindings) => {
        assert.equal(store.getOpenProjectContext().project.id, projectId);
        await metadata.updateCopilotSessionCanvases(
          store.getOpenProjectContext(), sessionId, canvases, bindings,
        );
      },
    });
    const chat = new ChatService(store, service, undefined, undefined, async () => {});

    // 1. Demo Story Chat through ChatService (preview + Send)
    fake.response = {
      message: "Updated.",
      story: {
        cues: [{ id: "cue-1", narration: "Updated cue.", actions: [], componentRef: null }],
      },
      a2uiMessages: [],
    };
    const preview = await chat.prepareRequest("DEMO_USER_MSG_SENTINEL", "edition-1", "model-live");
    const expectedDemo = assembleAgentTaskRuntime("demo-story-single", {
      agentRuntimeDirectory: runtimeDir,
    });
    assert.equal(preview.instructions, formatAgentDisclosure(expectedDemo));
    assert.match(preview.instructions, /^Agent: Demo \(demo\)/u);
    assert.match(preview.instructions, /Skills: demo-story-a2ui/u);
    assert.match(preview.instructions, /System instructions:/u);
    assert.match(preview.instructions, /Agent role instructions:/u);
    assert.match(preview.instructions, /Task instructions \(sent with request data\):/u);

    const sentDemo = await chat.sendPreparedRequest(preview.consentId);
    const demoConfig = fake.configs[0]!;
    const demoSendPrompt = fake.prompts[0]!;
    assert.equal(demoConfig.agents?.selected, "demo");
    assert.equal(demoConfig.systemMessage?.mode, "customize");
    assert.equal(demoConfig.systemMessage?.content, expectedDemo.systemInstructions);
    assert.doesNotMatch(demoConfig.systemMessage?.content ?? "", /Propose an M1 story replacement|DEMO_USER_MSG_SENTINEL|DEMO_PROJECT_SECRET_SENTINEL/);
    assert.equal(demoConfig.agents?.definitions?.[0]?.prompt, expectedDemo.profile.prompt);
    assert.deepEqual(demoConfig.agents?.definitions?.[0]?.skills, ["demo-story-a2ui"]);
    assert.equal(demoSendPrompt, formatAgentTaskSendPrompt(expectedDemo.taskInstructions, preview.prompt));
    assert.match(demoSendPrompt, /Propose an M1 story replacement/);
    assert.match(demoSendPrompt, /DEMO_USER_MSG_SENTINEL/);

    // 2. Pack Intake with browser sharing enabled (must not include Demo context)
    service.setBrowserToolsProvider(() => [fakeTool("browser_snapshot"), fakeTool("browser_icon_candidates")]);
    fake.response = {
      message: "Inspected.",
      scope: { productName: "Fluent", surfaces: null },
      a2uiMessages: [],
    };
    const packContext = JSON.stringify({
      kind: "components",
      currentScope: { productName: "Fluent", surfaces: [] },
      message: "PACK_USER_MSG_SENTINEL",
    });
    await service.generatePackIntakeResponse(
      "PACK_USER_MSG_SENTINEL",
      "model-live",
      new AbortController().signal,
      packContext,
    );
    const expectedPack = assembleAgentTaskRuntime("pack-intake", {
      agentRuntimeDirectory: runtimeDir,
      browserTools: [fakeTool("browser_snapshot"), fakeTool("browser_icon_candidates")],
    });
    const packConfig = fake.configs[1]!;
    const packSendPrompt = fake.prompts[1]!;
    assert.equal(packConfig.agents?.selected, "pack");
    assert.equal(packConfig.systemMessage?.content, expectedPack.systemInstructions);
    assert.equal(packConfig.agents?.definitions?.[0]?.prompt, expectedPack.profile.prompt);
    assert.deepEqual(packConfig.agents?.definitions?.[0]?.skills, [
      "pack-canvas-protocol",
      "pack-icon-target",
      "pack-website-target",
      "pack-shared-browser",
    ]);
    assert.equal(packSendPrompt, formatAgentTaskSendPrompt(expectedPack.taskInstructions, packContext));
    assert.match(packSendPrompt, /PACK_USER_MSG_SENTINEL/);
    assert.doesNotMatch(packSendPrompt, /DEMO_USER_MSG_SENTINEL|DEMO_PROJECT_SECRET_SENTINEL/);
    assert.doesNotMatch(JSON.stringify(packConfig), /DEMO_USER_MSG_SENTINEL|DEMO_PROJECT_SECRET_SENTINEL/);

    // 3. Disclosure reflects active browser skill when browser is shared
    const demoDisclosureWithBrowser = service.getTaskInstructions("demo-story-single");
    assert.match(demoDisclosureWithBrowser, /Skills: demo-story-a2ui, demo-shared-browser/);

    // 4. Prepare-then-send rejects if browser sharing changes between prepare and send
    let sharedTools: Tool[] = [];
    service.setBrowserToolsProvider(() => sharedTools);
    const preparedWithoutBrowser = await chat.prepareRequest("Without browser.", "edition-1", "model-live");
    assert.match(preparedWithoutBrowser.instructions, /Skills: demo-story-a2ui\n/);
    sharedTools = [fakeTool("browser_snapshot")];
    const sessionsBeforeChange = fake.configs.length;
    await assert.rejects(
      () => chat.sendPreparedRequest(preparedWithoutBrowser.consentId),
      /shared browser or agent instructions changed/i,
    );
    assert.equal(fake.configs.length, sessionsBeforeChange);

    // Turning browser sharing OFF after preparing with browser ON also rejects before createSession
    chat.discardCandidate(sentDemo.candidateId);
    const projectAfter = store.getSavedProject();
    const savedBatch = await store.save(
      { ...projectAfter, editions: [...projectAfter.editions, { ...structuredClone(projectAfter.editions[0]!), id: "edition-2", name: "Second" }] },
      store.getOpenProjectContext().version,
    );
    const preparedBatchWithBrowser = await chat.prepareBatchRequest(
      "With browser.",
      ["edition-1", "edition-2"],
      "model-live",
      savedBatch.version,
    );
    assert.match(preparedBatchWithBrowser.instructions, /Skills: demo-shared-browser\n/);
    sharedTools = [];
    await assert.rejects(
      () => chat.sendPreparedBatchRequest(preparedBatchWithBrowser.consentId),
      /shared browser or agent instructions changed/i,
    );
    assert.equal(fake.configs.length, sessionsBeforeChange);

    // Changing browser sharing during beforeSend/resource recheck stops before sendAndWait
    sharedTools = [];
    const batchBeforeSend = await chat.prepareBatchRequest(
      "Check beforeSend.",
      ["edition-1", "edition-2"],
      "model-live",
      savedBatch.version,
    );
    // Simulate browser toggling after preflight while sendPreparedBatchRequest's beforeSend runs
    const originalGetTask = service.getTaskInstructions.bind(service);
    let callsToTask = 0;
    service.getTaskInstructions = (taskName) => {
      callsToTask += 1;
      if (callsToTask === 2) sharedTools = [fakeTool("browser_snapshot")];
      return originalGetTask(taskName);
    };
    const sendsBeforeToggle = fake.prompts.length;
    await assert.rejects(
      () => chat.sendPreparedBatchRequest(batchBeforeSend.consentId),
      /shared browser or agent instructions changed/i,
    );
    assert.equal(fake.prompts.length, sendsBeforeToggle);
  } finally {
    await service.stop();
    await dir.cleanup();
  }
});

test("package.json copies agent-runtime outside app.asar and app.ts passes explicit runtime path", async () => {
  const pkg = JSON.parse(await readFile("package.json", "utf8")) as {
    build: {
      extraResources?: Array<{ from: string; to: string }>;
      win?: { icon?: string };
    };
  };
  assert.deepEqual(pkg.build.extraResources, [
    { from: "resources/agent-runtime", to: "agent-runtime" },
    { from: "dist/copilot-runtime/win32-x64", to: "copilot-runtime/win32-x64" },
    { from: "resources/icon.png", to: "icon.png" },
  ]);
  assert.equal(pkg.build.win?.icon, "resources/icon.ico");
  const appSource = await readFile("src/main/app.ts", "utf8");
  assert.match(appSource, /path\.join\(process\.resourcesPath, "agent-runtime"\)/);
  assert.match(appSource, /path\.join\(app\.getAppPath\(\), "resources", "agent-runtime"\)/);
  assert.match(appSource, /app\.isPackaged \? process\.resourcesPath : path\.join\(__dirname, "\.\.", "\.\.", "resources"\)/);
});

test("every tool named in a task's instructions or skills is available to that task or stated as unavailable", async () => {
  const runtimeDirectory = resolveAgentRuntimeDirectory();
  const tasks = [
    "pack-intake", "pack-components-chat", "pack-icons-chat", "pack-candidate",
    "demo-welcome-setup", "demo-story-single", "demo-story-batch",
  ] as const;
  const knownTools = new Set(tasks.flatMap((task) => [...agentTaskAllowedTools(task)]));
  for (const task of tasks) {
    const allowed = new Set(agentTaskAllowedTools(task));
    const runtime = assembleAgentTaskRuntime(task, {
      agentRuntimeDirectory: runtimeDirectory,
      browserTools: [...allowed].map(fakeTool),
    });
    const skillText = await Promise.all(runtime.skillNames.map((skill) =>
      readFile(path.join(runtimeDirectory, "skills", skill, "SKILL.md"), "utf8")));
    const named = namedAgentTools([runtime.taskInstructions, ...skillText].join("\n"));
    const availability = runtime.taskInstructions.split("\n")
      .find((line) => line.startsWith("Tool availability:")) ?? "";
    for (const name of named) {
      assert.ok(knownTools.has(name), `${task} names unknown tool ${name}`);
      if (!allowed.has(name)) {
        assert.ok(availability.includes(`\`${name}\``), `${task} names ${name} without saying it is unavailable`);
      }
    }
  }
  const intake = assembleAgentTaskRuntime("pack-intake", {
    agentRuntimeDirectory: runtimeDirectory,
    browserTools: [...agentTaskAllowedTools("pack-intake")].map(fakeTool),
  });
  assert.match(intake.taskInstructions,
    /Tool availability: this task does not have .*`pack_fetch_source_file`.*When `set-scope` saves a complete icon scope.*the host opens the Pack workspace/u);
  assert.match(intake.taskInstructions, /download.*When `set-scope` saves a complete icon scope.*the host ends this setup turn/u);
});
