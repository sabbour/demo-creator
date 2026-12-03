import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DirectorCreationService } from "../src/main/director-creation.js";
import type { DirectorCreationState } from "../src/shared/director-creation.js";

function projectProposal() {
  return {
    kind: "project" as const,
    name: "Azure demo",
    description: "Show Azure Portal navigation.",
  };
}

async function harness(
  options: {
    parse?: (value: unknown, kind: "project" | "pack") => any;
    createProject?: (...args: any[]) => Promise<any>;
    createPack?: (...args: any[]) => Promise<any>;
  } = {},
) {
  const directory = await mkdtemp(path.join(process.cwd(), ".director-creation-test-"));
  const setup: any[] = [];
  let createProjectCalls = 0;
  let createPackCalls = 0;
  const service = new DirectorCreationService({
    userDataDirectory: directory,
    isModelAvailable: (modelId) => modelId === "model",
    runSetup: async (request) => {
      setup.push(request);
      return { proposal: request.kind === "project" ? projectProposal() : {
        kind: "pack",
        packKind: "icons",
        productName: "Azure icons",
        surfaces: [],
        references: ["https://iconcloud.design"],
        version: "1.0.0",
        intendedContents: "Azure service icons",
        approvedRequest: request.message,
      } };
    },
    parseSetup: options.parse ?? ((value) => ({ complete: true, proposal: (value as any).proposal })),
    createProject: async (...args) => {
      createProjectCalls += 1;
      return options.createProject
        ? options.createProject(...args)
        : {
            snapshot: {
              project: {
                id: args[1].id,
                name: args[1].name,
                defaultEditionId: "edition-default",
              },
            },
            projectFilePath: "C:\\projects\\demo.yaml",
            warnings: [],
          };
    },
    createPack: async (...args) => {
      createPackCalls += 1;
      return options.createPack
        ? options.createPack(...args)
        : {
            ownerId: "pack-1",
            packId: "pack-1",
            workspaceId: args[1].expectedWorkspaceId,
            revision: 0,
            warnings: [],
          };
    },
  });
  return {
    directory,
    service,
    setup,
    createProjectCalls: () => createProjectCalls,
    createPackCalls: () => createPackCalls,
  };
}

async function prepare(service: DirectorCreationService, message = "Create a new Project") {
  const prepared = await service.prepare({
    message,
    modelId: "model",
    kind: message.includes("Pack") ? "pack" : "project",
  });
  assert.equal(prepared.kind, "setup");
  const sent = await service.send({ requestId: prepared.requestId, attemptId: prepared.attemptId });
  assert.ok("status" in sent);
  return { prepared, sent };
}

test("Director creation works with zero owners and resolves before owner preparation", async () => {
  const h = await harness();
  try {
    const { sent } = await prepare(h.service);
    assert.equal(sent.status, "review");
    assert.equal(h.createProjectCalls(), 0);
    assert.deepEqual(h.setup[0].currentValues, {});
  } finally {
    await rm(h.directory, { recursive: true, force: true });
  }
});

test("Director creation asks clarification and answers information without setup", async () => {
  const h = await harness();
  try {
    const clarification = await h.service.prepare({ message: "Open the demo", modelId: "model" });
    assert.equal(clarification.kind, "route");
    const owner = await h.service.prepare({ message: "Update this demo", modelId: "model", ownerSelected: true });
    assert.equal(owner.kind, "owner");
    assert.equal((await h.service.prepare({
      message: "How do I create a Project?",
      modelId: "model",
      route: "information",
    })).kind, "information");
    assert.equal(h.setup.length, 0);
  } finally {
    await rm(h.directory, { recursive: true, force: true });
  }
});

test("Director Pack setup requires a type and does not default it", async () => {
  const h = await harness({
    parse: () => ({
      complete: false,
      details: {
        kind: "pack",
        missing: ["Pack type"],
        approvedRequest: "Create Azure icons",
        message: "Choose Icon Pack or Component Pack.",
      },
    }),
  });
  try {
    const { sent } = await prepare(h.service, "Create a new Pack for Azure icons");
    assert.equal(sent.status, "needs-details");
    assert.equal(sent.details?.packKind, undefined);
    await assert.rejects(() => h.service.confirm({} as never, {
      attemptId: sent.attemptId,
      proposalRevision: sent.proposalRevision,
      lifetimeId: sent.lifetimeId,
    }), /proposal changed|current proposal/i);
  } finally {
    await rm(h.directory, { recursive: true, force: true });
  }
});

test("Director confirmation rejects stale and concurrent actions but shares the winner", async () => {
  const h = await harness({
    createProject: async (_event, _project, attempt) => {
      attempt.beforeFirstWrite();
      await new Promise((resolve) => setTimeout(resolve, 5));
      return {
        snapshot: { project: { id: "project", defaultEditionId: "edition" } },
        projectFilePath: "C:\\project\\demo.yaml",
        warnings: [],
      };
    },
  });
  try {
    const { sent } = await prepare(h.service);
    const event = {} as never;
    const first = h.service.confirm(event, {
      attemptId: sent.attemptId,
      proposalRevision: sent.proposalRevision,
      lifetimeId: sent.lifetimeId,
    });
    const second = h.service.confirm(event, {
      attemptId: sent.attemptId,
      proposalRevision: sent.proposalRevision,
      lifetimeId: sent.lifetimeId,
    });
    const [a, b] = await Promise.all([first, second]);
    assert.equal(a.result?.ownerId, b.result?.ownerId);
    assert.equal(h.createProjectCalls(), 1);
    await assert.rejects(() => h.service.edit({
      attemptId: sent.attemptId,
      proposalRevision: sent.proposalRevision,
      proposal: projectProposal(),
    }), /complete/i);
  } finally {
    await rm(h.directory, { recursive: true, force: true });
  }
});

test("Director canceled folder picker keeps the draft and writes no Project", async () => {
  const h = await harness({ createProject: async () => null });
  try {
    const { sent } = await prepare(h.service);
    const result = await h.service.confirm({} as never, {
      attemptId: sent.attemptId,
      proposalRevision: sent.proposalRevision,
      lifetimeId: sent.lifetimeId,
    });
    assert.equal(result.status, "review");
    assert.equal(result.proposal?.kind, "project");
    assert.equal(result.result, undefined);
  } finally {
    await rm(h.directory, { recursive: true, force: true });
  }
});

test("Director Stop while target save is pending prevents the first Project write", async () => {
  let saveTarget!: () => void;
  const targetPending = new Promise<void>((resolve) => { saveTarget = resolve; });
  const h = await harness({
    createProject: async (_event, _project, attempt) => {
      await attempt.onTargetChosen("C:\\projects\\demo");
      await targetPending;
      attempt.beforeFirstWrite();
      return null;
    },
  });
  try {
    const { sent } = await prepare(h.service);
    const confirming = h.service.confirm({} as never, {
      attemptId: sent.attemptId,
      proposalRevision: sent.proposalRevision,
      lifetimeId: sent.lifetimeId,
    });
    await new Promise((resolve) => setTimeout(resolve, 2));
    await h.service.stop({ attemptId: sent.attemptId });
    saveTarget();
    await assert.rejects(confirming, /stopped before the first Project write/i);
  } finally {
    await rm(h.directory, { recursive: true, force: true });
  }
});

test("Director recovery persists exact Pack ownership and reuses it", async () => {
  const h = await harness();
  try {
    const { sent } = await prepare(h.service, "Create an Icon Pack from iconcloud.design");
    const result = await h.service.confirm({} as never, {
      attemptId: sent.attemptId,
      proposalRevision: sent.proposalRevision,
      lifetimeId: sent.lifetimeId,
    });
    const reopened = new DirectorCreationService({
      userDataDirectory: h.directory,
      isModelAvailable: () => false,
      runSetup: async () => { throw new Error("must not run"); },
      parseSetup: () => { throw new Error("must not parse"); },
      createProject: async () => { throw new Error("must not create project"); },
      createPack: async () => { throw new Error("must not create pack"); },
    });
    const [saved] = await reopened.load();
    assert.ok(saved);
    assert.equal(saved.status, "created");
    assert.equal(saved.result?.workspaceId, result.result?.workspaceId);
    const same = await reopened.confirm({} as never, {
      attemptId: result.attemptId,
      proposalRevision: result.proposalRevision,
      lifetimeId: result.lifetimeId,
    });
    assert.equal(same.result?.workspaceId, result.result?.workspaceId);
  } finally {
    await rm(h.directory, { recursive: true, force: true });
  }
});

test("Director edits invalidate confirmation and Plan remains read-only", async () => {
  const h = await harness();
  try {
    const plan = await h.service.prepare({
      message: "Create a new Project",
      modelId: "model",
      mode: "plan",
      kind: "project",
    });
    assert.equal(plan.kind, "setup");
    const planned = await h.service.send({ requestId: plan.requestId, attemptId: plan.attemptId });
    assert.ok("status" in planned);
    await assert.rejects(() => h.service.confirm({} as never, {
      attemptId: planned.attemptId,
      proposalRevision: planned.proposalRevision,
      lifetimeId: planned.lifetimeId,
    }), /read-only/i);

    const { sent } = await prepare(h.service, "Create another Project");
    const edited = await h.service.edit({
      attemptId: sent.attemptId,
      proposalRevision: sent.proposalRevision,
      proposal: { ...projectProposal(), name: "Edited project" },
    });
    await assert.rejects(() => h.service.confirm({} as never, {
      attemptId: edited.attemptId,
      proposalRevision: sent.proposalRevision,
      lifetimeId: sent.lifetimeId,
    }), /changed/i);
  } finally {
    await rm(h.directory, { recursive: true, force: true });
  }
});
