import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { ChatService } from "../src/main/chat-service.js";
import type { CopilotService } from "../src/main/copilot.js";
import { ProjectAutosave } from "../src/main/project-autosave.js";
import { readProjectLayout } from "../src/main/project-layout.js";
import { ProjectStore } from "../src/main/project-store.js";
import { sampleProject } from "./helpers.js";

const markerName = ".project-no-implicit-git-test";
const markerText = "Owned by test/project-no-implicit-git.test.ts\n";

function runGit(cwd: string, args: string[]) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8", windowsHide: true });
  if (result.error) throw result.error;
  return result;
}

test("autosave, guarded Apply, and Undo leave a synthetic project repository unborn", async () => {
  const fixtureDirectory = path.resolve(
    "test",
    "artifacts",
    `project-no-implicit-git-${process.pid}-${randomUUID()}`
  );
  await mkdir(fixtureDirectory, { recursive: true });
  const markerPath = path.join(fixtureDirectory, markerName);
  const projectDirectory = path.join(fixtureDirectory, "project");
  const globalConfigPath = path.join(fixtureDirectory, "empty-global-config");
  const templateDirectory = path.join(fixtureDirectory, "empty-templates");
  const gitEnvironment = {
    GIT_CONFIG_GLOBAL: globalConfigPath,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_COUNT: "0",
    GIT_CONFIG_PARAMETERS: undefined,
    GIT_ALLOW_PROTOCOL: "file",
    GIT_TERMINAL_PROMPT: "0",
    GIT_AUTHOR_NAME: "Synthetic fixture",
    GIT_AUTHOR_EMAIL: "fixture@example.invalid",
    GIT_COMMITTER_NAME: "Synthetic fixture",
    GIT_COMMITTER_EMAIL: "fixture@example.invalid",
    GIT_DIR: undefined,
    GIT_WORK_TREE: undefined,
    GIT_INDEX_FILE: undefined,
    GIT_COMMON_DIR: undefined,
    GIT_OBJECT_DIRECTORY: undefined,
    GIT_ALTERNATE_OBJECT_DIRECTORIES: undefined,
    GIT_NAMESPACE: undefined
  };
  const previousEnvironment = new Map(
    Object.keys(gitEnvironment).map((name) => [name, process.env[name]])
  );
  let markerWritten = false;
  let autosave: ProjectAutosave | undefined;
  let chat: ChatService | undefined;

  try {
    await writeFile(markerPath, markerText, { flag: "wx" });
    markerWritten = true;
    await mkdir(projectDirectory);
    await mkdir(templateDirectory);
    await writeFile(globalConfigPath, "");
    for (const [name, value] of Object.entries(gitEnvironment)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }

    const initialized = runGit(projectDirectory, [
      "-c",
      "init.defaultBranch=main",
      "init",
      "--quiet",
      `--template=${templateDirectory}`
    ]);
    assert.equal(initialized.status, 0, initialized.stderr);

    const initialHeadRef = runGit(projectDirectory, ["symbolic-ref", "--quiet", "HEAD"]);
    assert.equal(initialHeadRef.status, 0, initialHeadRef.stderr);
    const initialHead = runGit(projectDirectory, ["rev-parse", "--verify", "--quiet", "HEAD"]);
    assert.notEqual(initialHead.status, 0, "The synthetic repository must start without a commit.");
    const initialCommitCount = runGit(projectDirectory, ["rev-list", "--all", "--reflog", "--count"]);
    assert.equal(initialCommitCount.status, 0, initialCommitCount.stderr);
    assert.equal(initialCommitCount.stdout.trim(), "0");

    const assertStillUnborn = (operation: string) => {
      const headRef = runGit(projectDirectory, ["symbolic-ref", "--quiet", "HEAD"]);
      assert.equal(headRef.status, 0, `${operation}: ${headRef.stderr}`);
      assert.equal(headRef.stdout.trim(), initialHeadRef.stdout.trim(), `${operation} changed HEAD.`);
      const head = runGit(projectDirectory, ["rev-parse", "--verify", "--quiet", "HEAD"]);
      assert.notEqual(head.status, 0, `${operation} created a HEAD commit.`);
      const commitCount = runGit(projectDirectory, ["rev-list", "--all", "--reflog", "--count"]);
      assert.equal(commitCount.status, 0, `${operation}: ${commitCount.stderr}`);
      assert.equal(commitCount.stdout.trim(), "0", `${operation} created a Git checkpoint.`);
      assert.equal(commitCount.stdout.trim(), initialCommitCount.stdout.trim());
    };

    const store = new ProjectStore();
    const project = sampleProject();
    project.editions[0]!.reviewState = "reviewed";
    const created = await store.create(projectDirectory, project, 2);
    assertStillUnborn("Project creation");

    autosave = new ProjectAutosave(store);
    const autosaveDraft = structuredClone(created.snapshot.project);
    autosaveDraft.name = "Autosaved synthetic project";
    autosave.queue(autosaveDraft, created.snapshot.version);
    const saved = await autosave.flush();
    assert.equal(saved.snapshot?.project.name, autosaveDraft.name);
    assert.equal((await readProjectLayout(projectDirectory)).project.name, autosaveDraft.name);
    assertStillUnborn("Autosave");

    const beforeApply = store.getOpenProjectContext().project;
    const revisedStory = structuredClone(beforeApply.editions[0]!.story);
    revisedStory.cues[0]!.narration = "Revised by a guarded candidate.";
    const copilot = {
      isModelAvailable: () => true,
      getModelChoice: () => undefined,
      generateChat: async () => ({ story: revisedStory, a2uiMessages: [] })
    } as unknown as CopilotService;
    chat = new ChatService(store, copilot, undefined, undefined, async () => {});
    const request = await chat.prepareRequest("Revise the opening.", "edition-1", "fixture-model");
    const candidate = await chat.sendPreparedRequest(request.consentId);
    const applied = await chat.applyCandidate(candidate.candidateId);
    const appliedProject = (await readProjectLayout(projectDirectory)).project;
    assert.deepEqual(appliedProject.editions[0]!.story, revisedStory);
    assert.equal(appliedProject.editions[0]!.reviewState, "draft");
    assertStillUnborn("Guarded Apply");

    await chat.undoChange(applied.undoId);
    const restoredProject = (await readProjectLayout(projectDirectory)).project;
    assert.deepEqual(restoredProject, beforeApply);
    assert.equal(restoredProject.editions[0]!.reviewState, "reviewed");
    assertStillUnborn("Guarded Undo");
  } finally {
    autosave?.dispose();
    chat?.clearTransient();
    for (const [name, value] of previousEnvironment) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    if (markerWritten && (await readFile(markerPath, "utf8").catch(() => undefined)) === markerText) {
      await rm(fixtureDirectory, { recursive: true });
    }
  }
});
