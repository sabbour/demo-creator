import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { access, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { stringify as stringifyYaml } from "yaml";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const smokeRunId = `${process.pid}-${Date.now()}`;
const themeOnly = process.argv.includes("--theme-only");
const projectStoryboardOnly = process.argv.includes("--project-storyboard-only");
const c2VisualOnly = process.argv.includes("--c2-visual-only") || projectStoryboardOnly;
const c4LifecycleOnly = process.argv.includes("--c4-lifecycle-only");
const autosaveOnly = process.argv.includes("--autosave-only");
const projectCreationOnly = process.argv.includes("--project-creation-only");
const packagedArgumentIndex = process.argv.indexOf("--packaged");
const packagedExecutable = packagedArgumentIndex < 0
  ? undefined
  : process.argv[packagedArgumentIndex + 1]
    ? path.resolve(process.argv[packagedArgumentIndex + 1])
    : (() => { throw new Error("--packaged requires a Windows application path."); })();
if (packagedExecutable) {
  await access(packagedExecutable);
}
const workspace = path.join(tmpdir(), `.electron-smoke-workspace-${smokeRunId}`);
const artifactsDirectory = path.join(tmpdir(), `demo-creator-smoke-artifacts-${smokeRunId}`);
if (c2VisualOnly) {
  console.log(`[electron-smoke] C2 screenshots: ${artifactsDirectory}`);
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
  entries: [
    { name: "Unavailable project", projectFilePath: recentMissingPath },
    { name: "Recent A", projectFilePath: recentProjectAPath },
    { name: "Recent B", projectFilePath: recentProjectBPath }
  ].filter((entry) => !themeOnly || entry.projectFilePath !== recentMissingPath)
}, null, 2)}\n`);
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
  DEMO_CREATOR_SMOKE_RECENT_A: recentProjectAPath,
  DEMO_CREATOR_SMOKE_RECENT_B: recentProjectBPath,
  DEMO_CREATOR_SMOKE_RECENT_MISSING: recentMissingPath,
  DEMO_CREATOR_SMOKE_RECENT_ERROR_PROJECT_DIR: recentErrorProjectDirectory,
  DEMO_CREATOR_SMOKE_OPEN_PROJECTS: JSON.stringify(projectCreationOnly
    ? []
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
  console.log(`[electron-smoke] screenshots saved to ${artifactsDirectory}`);
} finally {
  clearTimeout(timer);
  try {
    if ((await readFile(marker, "utf8")) === markerText) {
      await rm(workspace, { recursive: true, force: true });
      await rm(artifactsDirectory, { recursive: true, force: true });
    }
  } catch (error) {
    if (!(error instanceof Error) || !("code" in error) || error.code !== "ENOENT") {
      throw error;
    }
  }
}
