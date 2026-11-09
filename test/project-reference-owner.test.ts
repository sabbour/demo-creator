import assert from "node:assert/strict";
import test from "node:test";
import {
  ProjectReferenceOwnerResolverV3,
  type ProjectFileIdentityV3
} from "../src/main/project-reference-owner.js";
import type { OpenProjectContext } from "../src/main/project-store.js";
import type { ReferenceBrowserWindow } from "../src/main/reference-browser.js";

const version = "a".repeat(64);
const context: OpenProjectContext = {
  filePath: "C:\\projects\\demo\\demo.yaml",
  project: { id: "project-one" } as OpenProjectContext["project"],
  version
};
const identity: ProjectFileIdentityV3 = {
  projectFilePath: context.filePath,
  projectDirectory: "C:\\projects\\demo",
  device: 1,
  inode: 2,
  directoryDevice: 1,
  directoryInode: 3
};

function fakeWindow(id: number): ReferenceBrowserWindow {
  return {
    id,
    isDestroyed: () => false,
    webContents: { isDestroyed: () => false }
  } as unknown as ReferenceBrowserWindow;
}

function createStore(getContext: () => OpenProjectContext, assertVersion = async () => {}):
  ConstructorParameters<typeof ProjectReferenceOwnerResolverV3>[0] {
  return {
    getOpenProjectContext: getContext,
    assertCurrentVersion: assertVersion
  };
}

test("resolves one associated window and maps its owner request to the browser owner", async () => {
  const window = fakeWindow(1);
  const resolver = new ProjectReferenceOwnerResolverV3(
    createStore(() => context),
    async () => identity
  );
  resolver.associate(window, context);

  const result = await resolver.resolve(window);
  assert.equal(result.kind, "ready");
  if (result.kind !== "ready") return;
  assert.equal(result.binding.projectId, "project-one");
  assert.equal(result.binding.ownerGeneration, 2);
  assert.equal(result.binding.requestId, result.binding.ownerRequestId);
  const owner = resolver.getCurrentOwner(window);
  assert.equal(owner?.kind, "project");
  if (owner?.kind !== "project") return;
  assert.equal(owner.requestId, result.binding.ownerRequestId);
  await resolver.assertCurrent(result.binding);
});

test("does not share the global project with an unassociated window", async () => {
  const resolver = new ProjectReferenceOwnerResolverV3(
    createStore(() => context),
    async () => identity
  );
  resolver.associate(fakeWindow(1), context);

  assert.deepEqual(await resolver.resolve(fakeWindow(2)), {
    kind: "unavailable",
    code: "unavailable"
  });
});

test("invalidates admission when the saved project version changes", async () => {
  const window = fakeWindow(3);
  let versionCurrent = true;
  let changes = 0;
  const resolver = new ProjectReferenceOwnerResolverV3(
    createStore(
      () => context,
      async () => {
        if (!versionCurrent) throw new Error("changed");
      }
    ),
    async () => identity
  );
  resolver.onChanged(() => changes++);
  resolver.associate(window, context);
  const result = await resolver.resolve(window);
  assert.equal(result.kind, "ready");
  if (result.kind !== "ready") return;

  versionCurrent = false;
  await assert.rejects(resolver.assertCurrent(result.binding), /stale/);
  assert.equal(resolver.getCurrentOwner(window), null);
  assert.equal(changes, 2);
});

test("does not publish an owner after invalidation during identity resolution", async () => {
  const window = fakeWindow(5);
  let finishIdentity!: (value: ProjectFileIdentityV3) => void;
  const resolver = new ProjectReferenceOwnerResolverV3(
    createStore(() => context),
    () => new Promise((resolve) => { finishIdentity = resolve; })
  );
  resolver.associate(window, context);

  const pending = resolver.resolve(window);
  resolver.invalidate(window);
  finishIdentity(identity);

  assert.deepEqual(await pending, { kind: "unavailable", code: "stale" });
  assert.equal(resolver.getCurrentOwner(window), null);
});

test("concurrent resolutions share one current owner", async () => {
  const window = fakeWindow(6);
  let finish!: (value: ProjectFileIdentityV3) => void;
  let reads = 0;
  const resolver = new ProjectReferenceOwnerResolverV3(createStore(() => context), () => {
    reads++;
    return new Promise((resolve) => { finish = resolve; });
  });
  resolver.associate(window, context);
  const first = resolver.resolve(window);
  const second = resolver.resolve(window);
  finish(identity);
  const [a, b] = await Promise.all([first, second]);
  assert.equal(reads, 1);
  assert.equal(a.kind, "ready");
  assert.equal(b.kind, "ready");
  if (a.kind === "ready" && b.kind === "ready") {
    assert.equal(a.binding, b.binding);
    assert.equal(resolver.getBinding(window), a.binding);
  }
});

test("an old identity failure does not invalidate a new association", async () => {
  const window = fakeWindow(7);
  let rejectOld!: (reason: Error) => void;
  let current = context;
  const next = { ...context, project: { id: "project-two" } as OpenProjectContext["project"] };
  let first = true;
  const resolver = new ProjectReferenceOwnerResolverV3(createStore(() => current), () => {
    if (first) {
      first = false;
      return new Promise((_resolve, reject) => { rejectOld = reject; });
    }
    return Promise.resolve(identity);
  });
  resolver.associate(window, context);
  const old = resolver.resolve(window);
  current = next;
  resolver.associate(window, next);
  const fresh = await resolver.resolve(window);
  assert.equal(fresh.kind, "ready");
  rejectOld(new Error("old identity failed"));
  assert.equal((await old).kind, "unavailable");
  assert.equal(resolver.getBinding(window), fresh.kind === "ready" ? fresh.binding : null);
});

test("an old binding identity failure does not invalidate a new association", async () => {
  const window = fakeWindow(8);
  let rejectOld!: (reason: Error) => void;
  let current = context;
  let hold = false;
  const next = { ...context, project: { id: "project-two" } as OpenProjectContext["project"] };
  const resolver = new ProjectReferenceOwnerResolverV3(createStore(() => current), () =>
    hold ? new Promise((_resolve, reject) => { rejectOld = reject; }) : Promise.resolve(identity));
  resolver.associate(window, context);
  const initial = await resolver.resolve(window);
  assert.equal(initial.kind, "ready");
  if (initial.kind !== "ready") return;
  hold = true;
  const old = resolver.assertCurrent(initial.binding);
  await new Promise<void>((resolve) => setImmediate(resolve));
  hold = false;
  current = next;
  resolver.associate(window, next);
  const fresh = await resolver.resolve(window);
  assert.equal(fresh.kind, "ready");
  rejectOld(new Error("old identity failed"));
  await assert.rejects(old);
  assert.equal(resolver.getBinding(window), fresh.kind === "ready" ? fresh.binding : null);
});
