import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DirectorCreationService } from "../src/main/director-creation.js";
import {
  findReusableDirectorPack,
  packSetupFromResponse,
  projectSetupFromResponse,
} from "../src/main/director-creation-setup.js";
import { a2uiCatalogId } from "../src/shared/a2ui.js";
import type { DirectorCreationState } from "../src/shared/director-creation.js";
import { CopilotService, type DraftClient, type DraftSession } from "../src/main/copilot.js";
import type { CreateSessionOptions } from "@microsoft/copilot-sdk";
import { makeTestDirectory } from "./helpers.js";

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
    findReusablePack?: (...args: any[]) => Promise<any>;
    resolveRoute?: (request: any) => Promise<any>;
    setupBlock?: Promise<void>;
    runSetup?: (request: any, isCurrent: () => boolean) => Promise<unknown>;
    stopSetup?: (requestId: string) => Promise<void>;
    onPackCreated?: (state: DirectorCreationState) => Promise<void>;
    recordSetupDiagnostic?: (details: {
      cause: string;
      error: string;
    }) => Promise<void>;
    listAcceptedPackReferences?: () => Promise<any[]>;
  } = {},
) {
  const directory = (await makeTestDirectory(undefined, ".director-creation-test-")).path;
  const setup: any[] = [];
  let createProjectCalls = 0;
  let createPackCalls = 0;
  const service = new DirectorCreationService({
    userDataDirectory: directory,
    isModelAvailable: (modelId) => modelId === "model",
    ...(options.resolveRoute ? { resolveRoute: options.resolveRoute } : {}),
    runSetup: async (request, isCurrent) => {
      setup.push(request);
      if (options.runSetup) return options.runSetup(request, isCurrent);
      await options.setupBlock;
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
    ...(options.recordSetupDiagnostic
      ? { recordSetupDiagnostic: options.recordSetupDiagnostic }
      : {}),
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
    ...(options.findReusablePack ? { findReusablePack: options.findReusablePack } : {}),
    ...(options.onPackCreated ? { onPackCreated: options.onPackCreated } : {}),
    ...(options.stopSetup ? { stopSetup: options.stopSetup } : {}),
    listAcceptedPackReferences: options.listAcceptedPackReferences ?? (async () => [{
      packId: "shared-icons",
      version: "1.0.0",
      contentHash: "1".repeat(64),
      name: "Shared Icons",
      kind: "icon-collection",
    }, {
      packId: "shared-components",
      version: "2.0.0",
      contentHash: "2".repeat(64),
      name: "Shared Components",
      kind: "component-pack",
    }]),
  });
  return {
    directory,
    service,
    setup,
    createProjectCalls: () => createProjectCalls,
    createPackCalls: () => createPackCalls,
  };
}

test("Director creation blocks commit when a Pack Reference hash changes", async () => {
  let changed = false;
  let created = false;
  const reference = {
    packId: "shared-icons",
    version: "1.0.0",
    contentHash: "1".repeat(64),
    name: "Shared Icons",
    kind: "icon-collection" as const,
  };
  const h = await harness({
    createProject: async () => {
      created = true;
      return null;
    },
    listAcceptedPackReferences: async () => [{
      ...reference,
      contentHash: changed ? "f".repeat(64) : reference.contentHash,
    }],
  });
  try {
    const prepared = await h.service.prepare({
      message: "Create a Project",
      modelId: "model",
      kind: "project",
      packReferences: [reference],
    });
    assert.equal(prepared.kind, "setup");
    const review = await h.service.send({
      requestId: prepared.requestId,
      attemptId: prepared.attemptId,
    });
    assert.ok("attemptId" in review);
    changed = true;
    await assert.rejects(
      h.service.confirm({} as never, {
        attemptId: review.attemptId,
        proposalRevision: review.proposalRevision,
        lifetimeId: review.lifetimeId,
      }),
      /changed/u,
    );
    assert.equal(created, false);
  } finally {
    await rm(h.directory, { recursive: true, force: true });
  }
});

test("Director creation carries exact Pack References into Project and Pack creation", async () => {
  const projectCalls: Array<any> = [];
  const packCalls: Array<any> = [];
  const h = await harness({
    createProject: async (...args) => {
      projectCalls.push(args);
      return {
        snapshot: { project: { id: args[1].id, defaultEditionId: "edition-default" } },
        projectFilePath: "C:\\projects\\demo.yaml",
        warnings: [],
      };
    },
    createPack: async (...args) => {
      packCalls.push(args);
      return {
        ownerId: "pack-owner",
        packId: "pack-owner",
        workspaceId: args[1].expectedWorkspaceId,
        revision: 0,
        warnings: [],
      };
    },
  });

  try {
    const references = [{
      packId: "shared-icons",
      version: "1.0.0",
      contentHash: "1".repeat(64),
      name: "Shared Icons",
      kind: "icon-collection" as const,
    }, {
      packId: "shared-components",
      version: "2.0.0",
      contentHash: "2".repeat(64),
      name: "Shared Components",
      kind: "component-pack" as const,
    }];
    const projectPrepared = await h.service.prepare({
      message: "Create a Project",
      modelId: "model",
      kind: "project",
      packReferences: references,
    });
    assert.equal(projectPrepared.kind, "setup");
    const projectReview = await h.service.send({
      requestId: projectPrepared.requestId,
      attemptId: projectPrepared.attemptId,
    });
    assert.equal("status" in projectReview && projectReview.status, "review");
    assert.ok("attemptId" in projectReview);
    await h.service.confirm({} as never, {
      attemptId: projectReview.attemptId,
      proposalRevision: projectReview.proposalRevision,
      lifetimeId: projectReview.lifetimeId,
    });
    assert.deepEqual(projectCalls[0][1].packDependencies, references.map((reference) => ({
      packId: reference.packId,
      version: reference.version,
      contentHash: reference.contentHash,
    })));
    assert.deepEqual(projectCalls[0][2].packReferences, references);

    const packPrepared = await h.service.prepare({
      message: "Create a Pack",
      modelId: "model",
      kind: "pack",
      packReferences: references,
    });
    assert.equal(packPrepared.kind, "setup");
    const packReview = await h.service.send({
      requestId: packPrepared.requestId,
      attemptId: packPrepared.attemptId,
    });
    assert.equal("status" in packReview && packReview.status, "review");
    assert.ok("attemptId" in packReview);
    await h.service.confirm({} as never, {
      attemptId: packReview.attemptId,
      proposalRevision: packReview.proposalRevision,
      lifetimeId: packReview.lifetimeId,
    });
    assert.deepEqual(packCalls[0][1].packReferences, references);
  } finally {
    await rm(h.directory, { recursive: true, force: true });
  }
});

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

test("Director routes a committed icon Pack start without sidebar data", async () => {
  let created: DirectorCreationState | undefined;
  const h = await harness({
    onPackCreated: async (state) => { created = structuredClone(state); },
  });

  test("Director Pack creation reuses an existing matching name and source", async () => {
    let reusablePackCalls = 0;
    const h = await harness({
      createPack: async () => assert.fail("The duplicate Pack must not be created."),
      findReusablePack: async () => {
        reusablePackCalls += 1;
        return {
          ownerId: "icon-workspace-existing",
          packId: "product-azure",
          workspaceId: "icon-workspace-existing",
          revision: 4,
          warnings: [],
          name: "Azure",
        };
      },
    });
    try {
      const { sent } = await prepare(h.service, "Create a new Pack for Azure icons");
      assert.equal(sent.message, 'The existing Pack "Azure" will be used.');
      assert.equal(sent.existingPack?.workspaceId, "icon-workspace-existing");
      const result = await h.service.confirm({} as never, {
        attemptId: sent.attemptId,
        proposalRevision: sent.proposalRevision,
        lifetimeId: sent.lifetimeId,
      });
      assert.equal(result.result?.ownerId, "icon-workspace-existing");
      assert.equal(h.createPackCalls(), 0);
      assert.equal(reusablePackCalls, 2);
    } finally {
      await rm(h.directory, { recursive: true, force: true });
    }
  });

  test("Director Pack confirmation rejects a selected Pack removed after review", async () => {
    let reuseCalls = 0;
    const h = await harness({
      createPack: async () => assert.fail("The removed Pack must not be replaced."),
      findReusablePack: async () => {
        reuseCalls += 1;
        if (reuseCalls > 1) return null;
        return {
          ownerId: "icon-workspace-existing",
          packId: "product-azure",
          workspaceId: "icon-workspace-existing",
          revision: 4,
          warnings: [],
          name: "Azure",
        };
      },
    });
    try {
      const { sent } = await prepare(h.service, "Create a new Pack for Azure icons");
      await assert.rejects(
        h.service.confirm({} as never, {
          attemptId: sent.attemptId,
          proposalRevision: sent.proposalRevision,
          lifetimeId: sent.lifetimeId,
        }),
        /Pack "Azure" changed or is no longer available/u,
      );
      assert.equal(h.createPackCalls(), 0);
      const [saved] = await h.service.load();
      assert.equal(saved?.status, "recovery");
    } finally {
      await rm(h.directory, { recursive: true, force: true });
    }
  });

  test("Director Pack reuse normalizes vendor prefixes and prefers the most recently used", () => {
    const proposal = {
      kind: "pack" as const,
      packKind: "icons" as const,
      productName: " Microsoft Azure ",
      surfaces: [],
      references: ["https://iconcloud.design/icons"],
      version: "1.0.0",
      intendedContents: "All icons",
      approvedRequest: "Create Azure",
    };
    const older = {
      id: "older",
      name: "azure",
      references: ["https://iconcloud.design/"],
      lastUsedAt: "2026-12-01T12:00:00.000Z",
    };
    const newer = {
      id: "newer",
      name: "Azure icons",
      references: ["https://www.iconcloud.design/icons"],
      lastUsedAt: "2026-12-03T12:00:00.000Z",
    };
    assert.equal(findReusableDirectorPack(proposal, [older, newer]), newer);
    assert.equal(findReusableDirectorPack(proposal, [{
      ...older,
      references: ["https://other.example/icons"],
    }]), undefined);
  });
  try {
    const { sent } = await prepare(h.service, "Create a new Pack for Azure icons");
    assert.equal("status" in sent && sent.status, "review");
    const result = await h.service.confirm({} as never, {
      attemptId: sent.attemptId,
      proposalRevision: sent.proposalRevision,
      lifetimeId: sent.lifetimeId,
    });
    assert.equal(result.status, "created");
    assert.equal(created?.result?.kind, "pack");
    assert.equal(created?.result?.nextAction?.requestText, "Create a new Pack for Azure icons");
  } finally {
    await rm(h.directory, { recursive: true, force: true });
  }
});

test("Director confirms a new Component Pack and starts its first run once", async () => {
  const starts: DirectorCreationState[] = [];
  const reference = {
    packId: "shared-icons",
    version: "1.0.0",
    contentHash: "1".repeat(64),
    name: "Shared Icons",
    kind: "icon-collection" as const,
  };
  const h = await harness({
    runSetup: async (request) => ({
      proposal: {
        kind: "pack",
        packKind: "components",
        productName: "Azure Portal",
        surfaces: ["portal.azure.com"],
        references: ["https://portal.azure.com"],
        version: "1.0.0",
        intendedContents: "Azure Portal components",
        approvedRequest: request.message,
      },
    }),
    onPackCreated: async (state) => { starts.push(structuredClone(state)); },
  });
  try {
    const prepared = await h.service.prepare({
      message: "Create a Pack for portal.azure.com and use @Shared Icons 1.0.0",
      modelId: "model",
      mode: "autopilot",
      kind: "pack",
      packReferences: [reference],
    });
    assert.equal(prepared.kind, "setup");
    const review = await h.service.send({
      requestId: prepared.requestId,
      attemptId: prepared.attemptId,
    });
    assert.ok("attemptId" in review);
    await h.service.confirm({} as never, {
      attemptId: review.attemptId,
      proposalRevision: review.proposalRevision,
      lifetimeId: review.lifetimeId,
    });
    assert.equal(starts.length, 1);
    assert.equal(starts[0]?.mode, "autopilot");
    assert.deepEqual(starts[0]?.packReferences, [reference]);
    assert.equal(
      starts[0]?.result?.nextAction?.requestText,
      "Create a Pack for portal.azure.com and use @Shared Icons 1.0.0",
    );
  } finally {
    await rm(h.directory, { recursive: true, force: true });
  }
});

test("Director does not start a run when it reuses an existing Pack", async () => {
  let starts = 0;
  const h = await harness({
    findReusablePack: async () => ({
      ownerId: "workspace-existing",
      packId: "product-azure-components",
      workspaceId: "workspace-existing",
      revision: 4,
      warnings: [],
      name: "Azure",
    }),
    onPackCreated: async () => { starts += 1; },
  });
  try {
    const { sent } = await prepare(h.service, "Create a new Pack for Azure icons");
    await h.service.confirm({} as never, {
      attemptId: sent.attemptId,
      proposalRevision: sent.proposalRevision,
      lifetimeId: sent.lifetimeId,
    });
    assert.equal(starts, 0);
  } finally {
    await rm(h.directory, { recursive: true, force: true });
  }
});

test("Director Pack setup registers no canvas or browser tools", async () => {
  const directory = (await makeTestDirectory(undefined, ".director-setup-tools-test-")).path;
  let config: CreateSessionOptions | undefined;
  const session: DraftSession = {
    sendAndWait: async () => ({
      message: "Review the Pack details.",
      scope: {
        productName: "Azure icons",
        surfaces: [],
        references: ["https://iconcloud.design"],
        kind: "icons",
      },
      a2uiMessages: [],
    }),
    disconnect: async () => {},
  };
  const client: DraftClient = {
    start: async () => {},
    stop: async () => [],
    getAuthStatus: async () => ({
      isAuthenticated: true,
      authType: "user",
      host: "https://github.com",
      login: "alice",
    }),
    listModels: async () => [{
      id: "model-live",
      name: "Live model",
      capabilities: {
        supports: { vision: false, reasoningEffort: false, structured_outputs: true },
        limits: { max_context_window_tokens: 10000 },
      },
    } as any],
    createSession: async (next) => {
      config = next;
      return session;
    },
  };
  const service = new CopilotService(directory, () => client);
  try {
    await service.check();
    await service.generateDirectorPackSetupResponse(
      "Create Azure icons",
      "model-live",
      new AbortController().signal,
      "Return proposal data only.",
    );
    assert.equal(config?.tools?.definitions?.length ?? 0, 0);
    assert.equal(config?.canvases?.definitions?.length ?? 0, 0);
    assert.equal(config?.canvases?.provider, undefined);
  } finally {
    await service.stop();
    await rm(directory, { recursive: true, force: true });
  }
});

test("Director icon work starts a separate Pack agent SDK session", async () => {
  const directory = (await makeTestDirectory(undefined, ".director-icon-session-test-")).path;
  const configs: CreateSessionOptions[] = [];
  let sentPrompt = "";
  let createCalls = 0;
  const client: DraftClient = {
    start: async () => {},
    stop: async () => [],
    getAuthStatus: async () => ({
      isAuthenticated: true,
      authType: "user",
      host: "https://github.com",
      login: "alice",
    }),
    listModels: async () => [{
      id: "model-live",
      name: "Live model",
      capabilities: {
        supports: { vision: false, reasoningEffort: false, structured_outputs: true },
        limits: { max_context_window_tokens: 10000 },
      },
    } as any],
    createSession: async (config) => {
      createCalls += 1;
      configs.push(config);
      return {
        agentTaskSession: {
          sessionId: "icon-session-1",
          rpc: {} as any,
          getEvents: async () => [],
        },
        getSelectedAgent: async () => "pack",
        sendAndWait: async (prompt) => {
          sentPrompt = prompt;
          return {
            message: "Import started.",
            changeSet: null,
          };
        },
        disconnect: async () => {},
      } as DraftSession;
    },
  };
  const service = new CopilotService(directory, () => client);
  try {
    await service.check();
    await service.generateIconPackChatResponse(
      "Import all Azure icons.",
      "model-live",
      new AbortController().signal,
      "Import all Azure icons.",
      undefined,
      undefined,
      "request-1",
      "icon-workspace-1",
    );
    assert.equal(createCalls, 1);
    assert.equal(configs[0]?.agents?.selected, "pack");
    assert.equal(configs[0]?.agents?.definitions?.[0]?.name, "pack");
    assert.match(sentPrompt, /Import all Azure icons\./u);
  } finally {
    await service.stop();
    await rm(directory, { recursive: true, force: true });
  }
});

test("Director creation asks clarification and answers information without setup", async () => {
  const h = await harness({ resolveRoute: async (request) =>
    request.message.includes("new Project") ? "new-project" : "information" });
  try {
    const clarification = await h.service.prepare({ message: "Open the demo", modelId: "model" });
    assert.equal(clarification.kind, "route");
    const classified = await h.service.send({ requestId: clarification.requestId });
    assert.equal(classified.kind, "information");
    const selectedCreation = await h.service.prepare({
      message: "Create a new Project",
      modelId: "model",
      ownerSelected: true,
    });
    assert.equal(selectedCreation.kind, "route");
    assert.equal((await h.service.send({ requestId: selectedCreation.requestId })).kind, "clarification");
    const owner = await h.service.prepare({
      message: "Update this demo",
      modelId: "model",
      ownerSelected: true,
      route: "owner",
    });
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

  test("Director Pack setup uses Component Pack for website UI with Icon Pack references", async () => {
    const reference = {
      packId: "shared-icons",
      version: "1.0.0",
      contentHash: "1".repeat(64),
      name: "Shared Icons",
      kind: "icon-collection" as const,
    };
    const h = await harness({
      runSetup: async () => ({
        proposal: {
          kind: "pack",
          packKind: "icons",
          productName: "Azure Portal",
          surfaces: ["Dashboard"],
          references: ["https://portal.azure.com"],
          version: "1.0.0",
          intendedContents: "Portal screens",
          approvedRequest: "Create a Pack for https://portal.azure.com",
        },
      }),
    });
    try {
      const prepared = await h.service.prepare({
        message: "Create a Pack for https://portal.azure.com using @Shared Icons 1.0.0",
        modelId: "model",
        kind: "pack",
        packReferences: [reference],
      });
      assert.equal(prepared.kind, "setup");
      const review = await h.service.send({
        requestId: prepared.requestId,
        attemptId: prepared.attemptId,
      });
      assert.ok("proposal" in review);
      assert.equal(review.proposal?.kind, "pack");
      assert.equal(review.proposal && review.proposal.kind === "pack"
        ? review.proposal.packKind
        : null, "components");
    } finally {
      await rm(h.directory, { recursive: true, force: true });
    }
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

test("Director reserves one setup Send and drops a second call", async () => {
  let finish!: () => void;
  const block = new Promise<void>((resolve) => { finish = resolve; });
  const h = await harness({ setupBlock: block });
  try {
    const prepared = await h.service.prepare({
      message: "Create a Project",
      modelId: "model",
      kind: "project",
    });
    assert.equal(prepared.kind, "setup");
    const first = h.service.send({
      requestId: prepared.requestId,
      attemptId: prepared.attemptId,
    });
    const second = h.service.send({
      requestId: prepared.requestId,
      attemptId: prepared.attemptId,
    });
    finish();
    const [firstResult, secondResult] = await Promise.all([first, second]);
    assert.equal(h.setup.length, 1);
    assert.deepEqual(firstResult, secondResult);
  } finally {
    await rm(h.directory, { recursive: true, force: true });
  }
});

test("Director aborts an active setup before saving stopped state", async () => {
  let start!: () => void;
  let finish!: () => void;
  const release = new Promise<void>((resolve) => { finish = resolve; });
  const started = new Promise<void>((resolve) => { start = resolve; });
  let observedStatus: string | undefined;
  let stopSetupCalls = 0;
  let attemptId = "";
  let h!: Awaited<ReturnType<typeof harness>>;
  h = await harness({
    runSetup: async () => {
      start();
      await release;
      return { proposal: projectProposal() };
    },
    stopSetup: async () => {
      stopSetupCalls += 1;
      const files = await readFile(
        path.join(h.directory, "director-creation", `${attemptId}.json`),
        "utf8",
      );
      observedStatus = JSON.parse(files).status;
      throw new Error("Stop failed after the abort.");
    },
  });
  try {
    const prepared = await h.service.prepare({
      message: "Create a Project",
      modelId: "model",
      kind: "project",
    });
    assert.equal(prepared.kind, "setup");
    attemptId = prepared.attemptId;
    const sending = h.service.send({
      requestId: prepared.requestId,
      attemptId: prepared.attemptId,
    });
    await started;
    const stopped = await h.service.stop({ attemptId: prepared.attemptId });
    assert.equal(stopSetupCalls, 1);
    assert.equal(observedStatus, "setup-running");
    assert.equal(stopped.status, "stopped");
    assert.equal(stopped.error, "Creation stopped.");
    const [saved] = await h.service.load();
    assert.equal(saved?.status, "stopped");
    finish();
    const result = await sending;
    assert.ok("status" in result);
    assert.equal(result.status, "stopped");
  } finally {
    finish();
    await rm(h.directory, { recursive: true, force: true });
  }
});

test("Director restores setup status after runSetup rejection and permits a resend", async () => {
  let calls = 0;
  const h = await harness({
    runSetup: async (request) => {
      calls += 1;
      if (calls === 1) throw new Error("sensitive model failure");
      return { proposal: request.kind === "project" ? projectProposal() : null };
    },
  });

  test("Director identifies a concurrent Copilot request and records a safe diagnostic", async () => {
    const diagnostics: Array<{ cause: string; error: string }> = [];
    const h = await harness({
      runSetup: async () => {
        throw new Error("Wait for the current Copilot request to finish. Secret prompt: hidden");
      },
      recordSetupDiagnostic: async (details) => {
        diagnostics.push(details);
      },
    });
    try {
      const prepared = await h.service.prepare({
        message: "Create a Project",
        modelId: "model",
        kind: "project",
      });
      assert.equal(prepared.kind, "setup");
      const expected = "Another Copilot request is in progress. Wait for it to finish, then send again.";
      await assert.rejects(
        () => h.service.send({ requestId: prepared.requestId, attemptId: prepared.attemptId }),
        (error: unknown) => error instanceof Error && error.message === expected,
      );
      const [saved] = await h.service.load();
      assert.equal(saved?.error, expected);
      assert.equal(diagnostics[0]?.cause, "request-in-flight");
      assert.equal(diagnostics[0]?.error.includes("Secret prompt"), false);
    } finally {
      await rm(h.directory, { recursive: true, force: true });
    }
  });

  test("Director identifies a model that is not ready without exposing the cause", async () => {
    const h = await harness({
      runSetup: async () => {
        throw new Error("Copilot is not ready.");
      },
    });
    try {
      const prepared = await h.service.prepare({
        message: "Create a Pack",
        modelId: "model",
        kind: "pack",
      });
      assert.equal(prepared.kind, "setup");
      await assert.rejects(
        () => h.service.send({ requestId: prepared.requestId, attemptId: prepared.attemptId }),
        (error: unknown) => error instanceof Error &&
          error.message === "Copilot is not ready. Wait for it to connect, then send again.",
      );
    } finally {
      await rm(h.directory, { recursive: true, force: true });
    }
  });
  try {
    const prepared = await h.service.prepare({
      message: "Create a Project",
      modelId: "model",
      kind: "project",
    });
    assert.equal(prepared.kind, "setup");
    await assert.rejects(
      () => h.service.send({ requestId: prepared.requestId, attemptId: prepared.attemptId }),
      /Setup failed/,
    );
    const reopened = new DirectorCreationService({
      userDataDirectory: h.directory,
      isModelAvailable: () => true,
      runSetup: async () => { throw new Error("must not run"); },
      parseSetup: () => { throw new Error("must not parse"); },
      createProject: async () => { throw new Error("must not create project"); },
      createPack: async () => { throw new Error("must not create pack"); },
    });
    const [saved] = await reopened.load();
    assert.equal(saved?.status, "needs-details");
    assert.equal(saved?.error, "Setup failed. Review the current details and send again.");
    const resent = await h.service.send({
      requestId: prepared.requestId,
      attemptId: prepared.attemptId,
    });
    assert.equal("status" in resent && resent.status, "review");
    assert.equal(calls, 2);
  } finally {
    await rm(h.directory, { recursive: true, force: true });
  }
});

test("Director restores review status after parseSetup rejection and permits a resend", async () => {
  let calls = 0;
  const h = await harness({
    parse: (value) => {
      calls += 1;
      if (calls === 2) throw new Error("sensitive parse failure");
      return { complete: true, proposal: (value as any).proposal };
    },
  });
  try {
    const prepared = await h.service.prepare({
      message: "Create a Project",
      modelId: "model",
      kind: "project",
    });
    assert.equal(prepared.kind, "setup");
    const initial = await h.service.send({
      requestId: prepared.requestId,
      attemptId: prepared.attemptId,
    });
    assert.equal("status" in initial && initial.status, "review");
    await assert.rejects(
      () => h.service.send({ requestId: prepared.requestId, attemptId: prepared.attemptId }),
      /Setup failed/,
    );
    const [saved] = await h.service.load();
    assert.equal(saved?.status, "review");
    const resent = await h.service.send({
      requestId: prepared.requestId,
      attemptId: prepared.attemptId,
    });
    assert.equal("status" in resent && resent.status, "review");
    assert.equal("error" in resent ? resent.error : undefined, undefined);
    assert.equal(calls, 3);
  } finally {
    await rm(h.directory, { recursive: true, force: true });
  }
});

test("Director keeps every message when a saved attempt receives a new request", async () => {
  const h = await harness();
  try {
    const first = await h.service.prepare({ message: "Resume the existing Pack", modelId: "model", kind: "pack" });
    assert.equal(first.kind, "setup");
    const second = await h.service.prepare({
      message: "Create a new Icon Pack",
      modelId: "model",
      kind: "pack",
      attemptId: first.attemptId,
    });
    assert.equal(second.kind === "setup" && second.attemptId, first.attemptId);
    const [saved] = await h.service.load();
    assert.equal(saved?.draft, "Create a new Icon Pack");
    assert.deepEqual(saved?.messages?.map((message) => message.text), [
      "Resume the existing Pack",
      "Create a new Icon Pack",
    ]);
  } finally {
    await rm(h.directory, { recursive: true, force: true });
  }
});

test("Production setup adapters retain current values and return missing Pack fields", () => {
  const messages = [JSON.stringify({
    version: "1.0",
    createSurface: {
      surfaceId: "setup",
      catalogId: a2uiCatalogId,
      sendDataModel: false,
      components: [{
        id: "root",
        component: "Column",
        children: ["name"],
      }, {
        id: "name",
        component: "TextField",
        label: "Project name",
        value: { "@path": "/project/name" },
        variant: "shortText",
      }],
      dataModel: {
        project: {
          name: "",
          description: "Existing description",
        },
      },
    },
  })];
  const project = projectSetupFromResponse(
    { message: "Name the Project.", a2uiMessages: messages },
    randomUUID(),
    randomUUID(),
    { name: "Demo", description: "Existing description" },
  );
  assert.equal(project.complete, true);
  if (project.complete) assert.equal(project.proposal.kind, "project");

  const pack = packSetupFromResponse({
    message: "Choose the Pack type.",
    kind: "icons",
    scope: {
      productName: "Azure",
      surfaces: null,
      references: ["https://iconcloud.design"],
      version: null,
      intendedContents: null,
    },
    a2uiMessages: [],
  }, { request: "Collect Azure icons" });
  assert.equal(pack.complete, true);
  if (pack.complete) {
    assert.equal(pack.proposal.kind, "pack");
    assert.equal(pack.proposal.version, "1.0.0");
    assert.equal(pack.proposal.intendedContents, "");
  }
});

test("Director Pack setup drops tagged Pack names from reference URLs", () => {
  const setup = packSetupFromResponse({
    message: "Review the Pack details.",
    kind: "components",
    scope: {
      productName: "Azure Portal",
      surfaces: ["Dashboard"],
      references: [
        "Fluent UI System Icons 1.0.0",
        "https://portal.azure.com",
        "Azure 1.0.0",
      ],
      version: "1.0.0",
      intendedContents: "Azure Portal components",
    },
    a2uiMessages: [],
  }, { request: "Create an Azure Portal Pack" });

  assert.equal(setup.complete, true);
  if (setup.complete && setup.proposal.kind === "pack") {
    assert.deepEqual(setup.proposal.references, ["https://portal.azure.com"]);
  }
});

test("Director Component Pack setup derives intended surfaces from reference URLs", () => {
  const setup = packSetupFromResponse({
    message: "Review the Pack details.",
    kind: "components",
    scope: {
      productName: "Azure Portal",
      surfaces: [],
      references: ["https://portal.azure.com"],
      version: "1.0.0",
      intendedContents: "Azure Portal components",
    },
    a2uiMessages: [],
  }, { request: "Create an Azure Portal Pack" });

  assert.equal(setup.complete, true);
  if (setup.complete && setup.proposal.kind === "pack") {
    assert.deepEqual(setup.proposal.surfaces, ["portal.azure.com"]);
  }

  const missing = packSetupFromResponse({
    message: "Choose at least one intended surface.",
    kind: "components",
    scope: {
      productName: "Azure Portal",
      surfaces: [],
      references: [],
      version: "1.0.0",
      intendedContents: "Azure Portal components",
    },
    a2uiMessages: [],
  }, { request: "Create an Azure Portal Pack" });

  assert.equal(missing.complete, false);
  if (!missing.complete) {
    assert.deepEqual(missing.details.missing, ["intended surfaces"]);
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
  let targetReached!: () => void;
  const targetPending = new Promise<void>((resolve) => { saveTarget = resolve; });
  const reached = new Promise<void>((resolve) => { targetReached = resolve; });
  const h = await harness({
    createProject: async (_event, _project, attempt) => {
      await attempt.onTargetChosen("C:\\projects\\demo");
      targetReached();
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
    await reached;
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

test("Director retries a persisted creating state without replaying a second setup", async () => {
  const h = await harness();
  let started!: () => void;
  const entered = new Promise<void>((resolve) => { started = resolve; });
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => { release = resolve; });
  const originalCreate = (h.service as any).options.createPack as (...args: any[]) => Promise<any>;
  (h.service as any).options.createPack = async (...args: any[]) => {
    started();
    await blocked;
    return originalCreate(...args);
  };
  try {
    const { sent } = await prepare(h.service, "Create an Icon Pack");
    const pending = h.service.confirm({} as never, {
      attemptId: sent.attemptId,
      proposalRevision: sent.proposalRevision,
      lifetimeId: sent.lifetimeId,
    });
    await entered;
    const reopened = new DirectorCreationService({
      userDataDirectory: h.directory,
      isModelAvailable: () => true,
      runSetup: async () => { throw new Error("setup must not replay"); },
      parseSetup: () => { throw new Error("setup must not parse"); },
      createProject: async () => { throw new Error("wrong owner type"); },
      createPack: async (_proposal, attempt) => ({
        ownerId: attempt.expectedWorkspaceId,
        packId: attempt.expectedWorkspaceId,
        workspaceId: attempt.expectedWorkspaceId,
        revision: 0,
        warnings: [],
      }),
    });
    const [saved] = await reopened.load();
    assert.ok(saved);
    assert.equal(saved.status, "creating");
    const recovered = await reopened.confirm({} as never, {
      attemptId: saved.attemptId,
      proposalRevision: saved.proposalRevision,
      lifetimeId: saved.lifetimeId,
    });
    assert.equal(recovered.result?.workspaceId, saved.expectedWorkspaceId);
    release();
    await pending;
  } finally {
    release?.();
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

test("Director edits a failed recovery attempt that has no result", async () => {
  const h = await harness({
    createPack: async () => { throw new Error("Pack creation failed."); },
  });
  try {
    const { sent } = await prepare(h.service, "Create an Icon Pack");
    await assert.rejects(
      () => h.service.confirm({} as never, {
        attemptId: sent.attemptId,
        proposalRevision: sent.proposalRevision,
        lifetimeId: sent.lifetimeId,
      }),
      /Pack creation failed/u,
    );
    const [recovery] = await h.service.load();
    assert.equal(recovery?.status, "recovery");
    assert.equal(recovery?.result, undefined);

    const edited = await h.service.edit({
      attemptId: sent.attemptId,
      proposalRevision: sent.proposalRevision,
      proposal: sent.proposal,
    });
    assert.equal(edited.status, "review");
    assert.equal(edited.error, undefined);
  } finally {
    await rm(h.directory, { recursive: true, force: true });
  }
});

test("Director edits show a plain error for invalid reference URLs", async () => {
  const h = await harness();
  try {
    const { sent } = await prepare(h.service, "Create a Pack for Azure");
    await assert.rejects(
      () => h.service.edit({
        attemptId: sent.attemptId,
        proposalRevision: sent.proposalRevision,
        proposal: {
          kind: "pack",
          packKind: "components",
          productName: "Azure",
          surfaces: [],
          references: ["https://portal.azure.com"],
          version: "1.0.0",
          intendedContents: "Azure components",
          approvedRequest: "Create a Pack for Azure",
        },
      }),
      /Enter at least one intended surface\./u,
    );
    await assert.rejects(
      () => h.service.edit({
        attemptId: sent.attemptId,
        proposalRevision: sent.proposalRevision,
        proposal: {
          kind: "pack",
          packKind: "icons",
          productName: "Azure",
          surfaces: [],
          references: ["Azure 1.0.0"],
          version: "1.0.0",
          intendedContents: "Azure icons",
          approvedRequest: "Create a Pack for Azure",
        },
      }),
      (error: Error) => {
        assert.equal(
          error.message,
          "Enter valid http or https URLs in Reference URLs, one per line.",
        );
        return true;
      },
    );
  } finally {
    await rm(h.directory, { recursive: true, force: true });
  }
});
