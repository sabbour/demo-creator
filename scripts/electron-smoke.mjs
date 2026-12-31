import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { access, cp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const smokeRunId = `${process.pid}-${Date.now()}`;
const startupOnly = process.argv.includes("--startup-only");
const providersOnly = process.argv.includes("--providers-only");
const projectArgumentIndex = process.argv.indexOf("--project");
const projectArgument = projectArgumentIndex < 0 ? undefined : process.argv[projectArgumentIndex + 1];
if (projectArgumentIndex >= 0 && (!projectArgument || projectArgument.startsWith("--"))) {
  throw new Error("--project requires a project file path.");
}
const themeOnly = process.argv.includes("--theme-only");
const projectStoryboardOnly = process.argv.includes("--project-storyboard-only");
const c2VisualOnly = process.argv.includes("--c2-visual-only") || projectStoryboardOnly;
const c4LifecycleOnly = process.argv.includes("--c4-lifecycle-only");
const autosaveOnly = process.argv.includes("--autosave-only");
const projectCreationOnly = process.argv.includes("--project-creation-only");
const demoEditorOnly = process.argv.includes("--demo-editor-only");
const packagedArgumentIndex = process.argv.indexOf("--packaged");
const packagedArgument = packagedArgumentIndex < 0 ? undefined : process.argv[packagedArgumentIndex + 1];
if (packagedArgumentIndex >= 0 && (!packagedArgument || packagedArgument.startsWith("--"))) {
  throw new Error("--packaged requires a Windows application path.");
}
const packagedExecutable = packagedArgument ? path.resolve(packagedArgument) : undefined;
if (packagedExecutable) {
  await access(packagedExecutable);
}
const baseline = (demoEditorOnly || startupOnly || providersOnly) &&
  process.env.DEMO_CREATOR_SMOKE_BASELINE
  ? path.resolve(process.env.DEMO_CREATOR_SMOKE_BASELINE)
  : tmpdir();
const workspace = path.join(baseline, `.electron-smoke-workspace-${smokeRunId}`);
const artifactsDirectory = path.join(baseline, `demo-creator-smoke-artifacts-${smokeRunId}`);
if (providersOnly) {
  console.log(`[electron-smoke] provider screenshots: ${artifactsDirectory}`);
}
const startupScreenshotPath = path.join(artifactsDirectory, "packaged-startup.png");
if (c2VisualOnly) {
  console.log(`[electron-smoke] C2 screenshots: ${artifactsDirectory}`);
}
if (startupOnly) {
  console.log(`[electron-smoke] startup screenshot: ${startupScreenshotPath}`);
}
const marker = path.join(workspace, ".demo-creator-electron-smoke");
const markerText = "Owned by npm run smoke:electron\n";
const projectDirectory = path.join(workspace, "project");
const c2VisualProjectPath = path.join(projectDirectory, "demo.yaml");
const userDataDirectory = path.join(workspace, "user-data");
const recentProjectADirectory = path.join(workspace, "recent-a");
const recentProjectBDirectory = path.join(workspace, "recent-b");
const recentErrorProjectDirectory = path.join(workspace, "recent-error-project");
const recentProjectAPath = path.join(recentProjectADirectory, "demo.yaml");
const recentProjectBPath = path.join(recentProjectBDirectory, "demo.yaml");
const suppliedStartupProject = startupOnly && projectArgument ? path.resolve(projectArgument) : undefined;
if (suppliedStartupProject && path.basename(suppliedStartupProject) !== "demo.yaml") {
  throw new Error("--project must point to a file named demo.yaml.");
}
const startupProjectPath = suppliedStartupProject
  ? path.join(workspace, "startup-project", "demo.yaml")
  : recentProjectAPath;
let startupProjectName = "Recent A";
const recentMissingPath = path.join(workspace, "missing-project", "demo.yaml");
const recentListPath = path.join(userDataDirectory, "recent-projects.json");
const mediaPath = path.join(workspace, "source.png");
const externalSvgPath = path.join(workspace, "external.svg");
const homeEditions = themeOnly ? [{
  schemaVersion: 1,
  id: "review-edition",
  name: "Default",
  referenceIds: [],
  reviewState: "draft",
  story: { cues: [{ id: "review-cue", narration: "Review this step.", actions: [] }] }
}] : [];

let workspaceExists = false;
try {
  await access(workspace);
  workspaceExists = true;
} catch (error) {
  if (!(error instanceof Error) || !("code" in error) || error.code !== "ENOENT") {
    throw error;
  }
}

if (workspaceExists) {
  let existingMarker;
  try {
    existingMarker = await readFile(marker, "utf8");
  } catch {
    throw new Error(`Refusing to replace unowned smoke path: ${workspace}`);
  }
  if (existingMarker !== markerText) {
    throw new Error(`Refusing to replace unowned smoke path: ${workspace}`);
  }
  await rm(workspace, { recursive: true, force: true });
}

await mkdir(projectDirectory, { recursive: true });
await mkdir(path.join(recentProjectADirectory, "references"), { recursive: true });
await mkdir(recentProjectBDirectory, { recursive: true });
await mkdir(recentErrorProjectDirectory, { recursive: true });
await mkdir(path.join(userDataDirectory, "session-data"), { recursive: true });
await mkdir(path.join(userDataDirectory, "m1b-chat"), { recursive: true });
await writeFile(marker, markerText, { flag: "wx" });
if (suppliedStartupProject) {
  try {
    await cp(path.dirname(suppliedStartupProject), path.dirname(startupProjectPath), { recursive: true });
    const fixture = parseYaml(await readFile(startupProjectPath, "utf8"));
    if (!fixture || typeof fixture.name !== "string" || !fixture.name.trim()) {
      throw new Error(`The startup project fixture must have a name: ${startupProjectPath}`);
    }
    startupProjectName = fixture.name;
  } catch (error) {
    await rm(workspace, { recursive: true, force: true });
    throw error;
  }
}
if (autosaveOnly) {
  await writeFile(c2VisualProjectPath, stringifyYaml({
    schemaVersion: 2,
    id: "autosave-smoke",
    name: "Autosave close fixture",
    description: "Isolated automatic-save fixture.",
    references: [],
    editionIds: ["autosave-edition"],
    defaultEditionId: "autosave-edition",
    revision: "autosave-fixture-revision"
  }));
  await mkdir(path.join(projectDirectory, "editions", "autosave-edition"), { recursive: true });
  await writeFile(path.join(projectDirectory, "editions", "autosave-edition", "edition.yaml"), stringifyYaml({
    schemaVersion: 2,
    id: "autosave-edition",
    name: "Default",
    referenceIds: [],
    reviewState: "draft",
    story: { cues: [{ id: "autosave-cue", narration: "Original narration.", actions: [] }] }
  }));
}
await writeFile(
  recentProjectAPath,
  stringifyYaml({
    schemaVersion: 1,
    id: "smoke-recent-a",
    name: "Recent A",
    description: "Recent-project smoke fixture A.",
    references: [],
    editions: homeEditions
  })
);
await writeFile(
  recentProjectBPath,
  stringifyYaml({
    schemaVersion: 1,
    id: "smoke-recent-b",
    name: "Recent B",
    description: "Recent-project smoke fixture B.",
    references: [],
    editions: homeEditions
  })
);
for (const [projectFilePath, projectId] of [
  [recentProjectAPath, "smoke-recent-a"],
  [recentProjectBPath, "smoke-recent-b"]
]) {
  const canonicalPath = process.platform === "win32"
    ? path.normalize(path.resolve(projectFilePath)).toLowerCase()
    : path.resolve(projectFilePath);
  const key = createHash("sha256")
    .update(canonicalPath)
    .update("\0")
    .update(projectId)
    .digest("hex");
  const instanceId = `${projectId}-canvas`;
  const sessionId = "11111111-1111-4111-8111-111111111111";
  await writeFile(path.join(userDataDirectory, "m1b-chat", `${key}.json`), `${JSON.stringify({
    schemaVersion: 2,
    projectId,
    projectVersion: themeOnly
      ? createHash("sha256").update(await readFile(projectFilePath)).digest("hex")
      : "0".repeat(64),
    messages: themeOnly ? [{
      id: `${projectId}-review`,
      role: "assistant",
      text: "Review this change.",
      createdAt: "2026-11-30T00:00:00.000Z",
      outcome: "candidate",
      sessionId,
      targetEditionIds: ["review-edition"],
      deliveryOutcome: "sent"
    }] : [],
    sessions: themeOnly ? [{ id: sessionId, editionIds: ["review-edition"], archived: false }] : [],
    canvases: [{ instanceId, type: "project", projectId }],
    activeCanvasInstanceId: instanceId,
    selectedEditionId: null
  }, null, 2)}\n`);
}
await writeFile(path.join(recentProjectADirectory, "references", "preserved.png"), Buffer.from([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0
]));
await writeFile(recentListPath, `${JSON.stringify({
  schemaVersion: 1,
  entries: startupOnly ? [{ name: startupProjectName, projectFilePath: startupProjectPath }] : [
    { name: "Unavailable project", projectFilePath: recentMissingPath },
    { name: "Recent A", projectFilePath: recentProjectAPath },
    { name: "Recent B", projectFilePath: recentProjectBPath }
  ].filter((entry) => !themeOnly || entry.projectFilePath !== recentMissingPath)
}, null, 2)}\n`);
if (demoEditorOnly) {
  const { prototypeStageBridgeSource } = await import("../src/shared/prototype-stage.ts");
  const hash = (value) => createHash("sha256").update(value).digest("hex");
  const manifest = { schemaVersion: 1, initialScreenId: "home",
    screens: [{ screenId: "home", controls: [{ target: "name", kind: "type" }] }],
    interactions: [{ interactionId: "name", screenId: "home", target: "name", kind: "type", input: { type: "string", required: true } }] };
  const preview = `<!doctype html><html><body><main data-prototype-screen="home"><h1>Home</h1><input data-prototype-target="name" data-prototype-interaction="name"></main><script>${prototypeStageBridgeSource(manifest)}</script></body></html>`;
  const manifestJson = JSON.stringify(manifest);
  const reviewHash = hash("review");
  const contentHash = hash(JSON.stringify({ reviewHash, previewHash: hash(preview), manifestHash: hash(manifestJson) }));
  const pin = { packId: "sample", version: "1.0.0", contentHash: hash("pack") };
  await writeFile(recentProjectAPath, stringifyYaml({
    schemaVersion: 3, id: "smoke-recent-a", name: "D2 fixture", description: "D2 stage fixture.",
    packDependencies: [pin], references: [], editions: [{ schemaVersion: 1, id: "source", name: "Source",
      referenceIds: [], reviewState: "draft", story: { cues: [{ id: "cue", narration: "Original narration.",
        actions: [{ id: "action", kind: "type", summary: "Enter a name." }] }] } }],
  }));
  await mkdir(path.join(recentProjectADirectory, ".demo-creator"), { recursive: true });
  await writeFile(path.join(recentProjectADirectory, ".demo-creator", "prototypes.json"), JSON.stringify({
    schemaVersion: 1, projectId: "smoke-recent-a", prototypes: [{ id: "stage", name: "Stage", scenario: "D2 stage",
      revision: 2, packPins: [pin], referenceIds: [], files: [], versions: [{ id: "stage-v1", revision: 1,
        contentHash, createdAt: new Date().toISOString(), packPins: [pin], files: [], reviewHash,
        artifacts: { previewHtml: preview, previewHash: hash(preview), manifest, manifestJson, manifestHash: hash(manifestJson) } }] }],
  }));
}
if (c2VisualOnly) {
  await writeFile(
    c2VisualProjectPath,
    stringifyYaml({
      schemaVersion: 1,
      id: "c2-visual-project",
      name: "Visual shell check with a project name long enough to fade",
      description: "Isolated authoring-shell fixture.",
      references: [],
      editions: [{
        schemaVersion: 1,
        id: "c2-visual-edition",
        name: "Launch edition with a long name that fades",
        referenceIds: [],
        reviewState: "draft",
        story: {
          cues: [
            {
              id: "c2-visual-cue",
              narration: "Introduce the demo with a clear first step.",
              actions: projectStoryboardOnly ? [{
                id: "c2-visual-action",
                kind: "click",
                summary: "Open the project workspace.",
                target: "Project navigation"
              }] : []
            },
            {
              id: "c2-visual-cue-remove",
              narration: "Show the project outline before the summary.",
              actions: []
            },
            {
              id: "c2-visual-cue-move",
              narration: "End with the planned next step.",
              actions: []
            }
          ]
        }
      }]
    })
  );
}
await writeFile(mediaPath, Buffer.from([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0
]));
await writeFile(
  externalSvgPath,
  '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://example.test/asset.png"/></svg>'
);

const environment = {};
for (const name of [
  "APPDATA",
  "COMSPEC",
  "HOME",
  "LOCALAPPDATA",
  "PATH",
  "PATHEXT",
  "SYSTEMROOT",
  "TEMP",
  "TMP",
  "USERPROFILE",
  "WINDIR"
]) {
  const key = Object.keys(process.env).find((candidate) => candidate.toUpperCase() === name);
  if (key && process.env[key]) {
    environment[name] = process.env[key];
  }
}
Object.assign(environment, {
  DEMO_CREATOR_SMOKE_PROJECT_DIR: projectDirectory,
  DEMO_CREATOR_SMOKE_ARTIFACTS: artifactsDirectory,
  DEMO_CREATOR_SMOKE_MEDIA_PATH: mediaPath,
  DEMO_CREATOR_SMOKE_EXTERNAL_SVG_PATH: externalSvgPath,
  DEMO_CREATOR_SMOKE_USER_DATA: userDataDirectory,
  DEMO_CREATOR_SMOKE_C2_VISUAL_ONLY: c2VisualOnly ? "true" : "false",
  DEMO_CREATOR_SMOKE_PROJECT_STORYBOARD_ONLY: projectStoryboardOnly ? "true" : "false",
  DEMO_CREATOR_SMOKE_DIRECTOR_SHELL: themeOnly ? "true" : "false",
  DEMO_CREATOR_SMOKE_C4_ONLY: c4LifecycleOnly ? "true" : "false",
  DEMO_CREATOR_SMOKE_AUTOSAVE_ONLY: autosaveOnly ? "true" : "false",
  DEMO_CREATOR_SMOKE_PROJECT_CREATION_ONLY: projectCreationOnly ? "true" : "false",
  DEMO_CREATOR_SMOKE_DEMO_EDITOR_ONLY: demoEditorOnly ? "true" : "false",
  DEMO_CREATOR_SMOKE_STARTUP_ONLY: startupOnly ? "true" : "false",
  DEMO_CREATOR_SMOKE_PROVIDERS_ONLY: providersOnly ? "true" : "false",
  DEMO_CREATOR_SMOKE_RECENT_A: startupProjectPath,
  DEMO_CREATOR_SMOKE_RECENT_B: recentProjectBPath,
  DEMO_CREATOR_SMOKE_RECENT_MISSING: recentMissingPath,
  DEMO_CREATOR_SMOKE_RECENT_ERROR_PROJECT_DIR: recentErrorProjectDirectory,
  DEMO_CREATOR_SMOKE_OPEN_PROJECTS: JSON.stringify(startupOnly
    ? [startupProjectPath]
    : projectCreationOnly
    ? []
    : demoEditorOnly ? [recentProjectAPath]
    : autosaveOnly
    ? [c2VisualProjectPath, c2VisualProjectPath, c2VisualProjectPath]
    : c2VisualOnly
    ? [c2VisualProjectPath]
    : [
        recentProjectAPath,
        recentProjectBPath,
        path.join(projectDirectory, "demo.yaml")
      ])
});

const require = createRequire(import.meta.url);
const electronPath = packagedExecutable ?? require("electron");
let timedOut = false;
let timer;

try {
  const exitCode = await new Promise((resolve, reject) => {
    const child = spawn(electronPath, [
      ...(packagedExecutable ? [] : [root]),
      "--m1-electron-smoke",
      ...(themeOnly || c2VisualOnly ? ["--m1-electron-theme-smoke"] : [])
    ], {
      cwd: root,
      env: environment,
      stdio: "inherit"
    });
    timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, 120_000);
    timer.unref();
    child.once("error", reject);
    child.once("close", (code, signal) => {
      resolve(code ?? (signal ? 1 : 0));
    });
  });
  if (timedOut) {
    throw new Error("Electron smoke timed out after 120 seconds.");
  }
  if (exitCode !== 0) {
    throw new Error(`Electron smoke exited with code ${exitCode}.`);
  }
  if (startupOnly) {
    let screenshot;
    try {
      screenshot = await stat(startupScreenshotPath);
    } catch (error) {
      throw new Error(`Startup screenshot is missing: ${startupScreenshotPath}`, { cause: error });
    }
    if (!screenshot.isFile() || screenshot.size === 0) {
      throw new Error(`Startup screenshot is empty: ${startupScreenshotPath}`);
    }
  }
  console.log(`[electron-smoke] screenshots saved to ${artifactsDirectory}`);
} finally {
  clearTimeout(timer);
  try {
    if ((await readFile(marker, "utf8")) === markerText) {
      await rm(workspace, { recursive: true, force: true });
      if (!startupOnly && !providersOnly) {
        await rm(artifactsDirectory, { recursive: true, force: true });
      }
    }
  } catch (error) {
    if (!(error instanceof Error) || !("code" in error) || error.code !== "ENOENT") {
      throw error;
    }
  }
}
