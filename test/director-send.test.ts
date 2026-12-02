import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  DirectorSendService,
  type DirectorSendOwnerBinding,
} from "../src/main/director-send.js";
import {
  buildDirectorTargetOptions,
  DirectorDraftStore,
  shouldSendOnComposerKeydown,
} from "../src/renderer/director-composer.js";
import type { DirectorProjection, DirectorTargetRef } from "../src/shared/director.js";

function makeProjectOwner(overrides: Partial<DirectorSendOwnerBinding> = {}): DirectorSendOwnerBinding {
  return {
    ownerId: "proj-1",
    ownerKind: "project",
    ownerLabel: "Checkout demo",
    ownerEpoch: "proj-1:v1",
    routeKey: "project:proj-1",
    lifecycle: "open",
    taskName: "demo-story-single",
    supportedOperations: ["story-edit"],
    ready: true,
    bindings: {
      projectId: "proj-1",
      editionId: "ed-1",
      projectVersion: "v1",
      workRevision: 1,
      contentHash: "hash-v1",
    },
    claims: [{ id: "project-file:Q:\\demos\\checkout\\demo.yaml", access: "write" }],
    claimsKnown: true,
    dependenciesReady: true,
    capacityLimit: 1,
    activeCapacityUsed: 0,
    ...overrides,
  };
}

test("DirectorSend rejects accepted Packs and stale owner/input changes after prepare", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "director-send-"));
  try {
    let liveOwner = makeProjectOwner();
    const service = new DirectorSendService({
      userDataDirectory: dir,
      resolveOwner: async (target) => {
        if (target.kind === "pack") {
          return makeProjectOwner({
            ownerId: target.packId,
            ownerKind: "pack",
            lifecycle: target.lifecycle,
            taskName: "pack-components-chat",
          });
        }
        return liveOwner;
      },
      prepareOwnerRequest: async () => ({
        instructions: "instructions",
        payloadPreview: "payload",
        summary: "Checkout demo",
        preparedHandle: { ok: true },
      }),
      dispatchOwnerRequest: async () => ({ accepted: true }),
      runCoordinationTurn: async () => {},
    });

    await assert.rejects(
      () =>
        service.prepareSend({
          target: { kind: "pack", packId: "pack-1", lifecycle: "accepted", version: "1.0.0" },
          message: "Update icon",
          modelId: "gpt-6.2-sol",
        }),
      /Accepted Pack versions are read-only/,
    );

    const prepared = await service.prepareSend({
      target: { kind: "project", projectId: "proj-1", editionId: "ed-1" },
      message: "Refine narration",
      modelId: "gpt-6.2-sol",
    });

    // Mutate live owner version after prepare, before send.
    liveOwner = makeProjectOwner({
      ownerEpoch: "proj-1:v2",
      bindings: { ...liveOwner.bindings, projectVersion: "v2", contentHash: "hash-v2" },
    });

    const rejected = await service.send({
      prepareId: prepared.prepareId,
      expectedRequestId: prepared.requestId,
    });
    assert.equal(rejected.status, "rejected");
    assert.equal(rejected.reasonCode, "stale");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("DirectorSend coordinates start, queues competing claims, and releases when blocker clears", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "director-send-"));
  try {
    const dispatched: string[] = [];
    let externalActive = true;
    const owners: Record<string, DirectorSendOwnerBinding> = {
      "proj-1": makeProjectOwner({
        ownerId: "proj-1",
        claims: [{ id: "project-file:Q:\\demos\\shared\\demo.yaml", access: "write" }],
      }),
    };

    const service = new DirectorSendService({
      userDataDirectory: dir,
      resolveOwner: async (target) =>
        target.kind === "project" ? owners[target.projectId] ?? null : null,
      externalClaims: () =>
        externalActive
          ? [{ id: "project-file:Q:\\demos\\shared\\demo.yaml", access: "write" }]
          : [],
      prepareOwnerRequest: async (owner, req) => ({
        instructions: "inst",
        payloadPreview: req.message,
        summary: owner.ownerLabel,
        preparedHandle: { requestId: req.requestId },
      }),
      dispatchOwnerRequest: async (_owner, entry) => {
        dispatched.push(entry.prepared.requestId);
        return { accepted: true };
      },
      runCoordinationTurn: async (turn) => {
        assert.equal(turn.enableSkills, true);
        const getState = turn.tools.find((t) => t.name === "director_get_work_state")!;
        const coord = turn.tools.find((t) => t.name === "director_coordinate_request")!;
        const report = turn.tools.find((t) => t.name === "director_report_status")!;
        const state = (await getState.handler({}, {} as never)) as { snapshotRevision: number };
        const res = (await coord.handler(
          {
            snapshotRevision: state.snapshotRevision,
            action: "start",
            reasonCode: "eligible",
          },
          {} as never,
        )) as { disposition: string };
        // Repeat call returns same outcome without duplicate dispatch.
        const res2 = (await coord.handler(
          {
            snapshotRevision: state.snapshotRevision,
            action: "start",
            reasonCode: "eligible",
          },
          {} as never,
        )) as { disposition: string };
        assert.equal(res2.disposition, res.disposition);
        await report.handler(
          { revision: 1, statusCode: res.disposition, message: "Coordinated." },
          {} as never,
        );
        // Duplicate revision is ignored.
        await report.handler(
          { revision: 1, statusCode: res.disposition, message: "Duplicate." },
          {} as never,
        );
      },
    });

    const prep = await service.prepareSend({
      target: { kind: "project", projectId: "proj-1", editionId: "ed-1" },
      message: "Draft captions",
      modelId: "gpt-6.2-sol",
    });
    const queued = await service.send({
      prepareId: prep.prepareId,
      expectedRequestId: prep.requestId,
    });
    assert.equal(queued.status, "queued");
    assert.equal(queued.reasonCode, "claim-conflict");
    assert.equal(dispatched.length, 0);
    assert.equal(queued.timeline.entries[0]?.assistantUpdates.length, 1);

    // Clear external blocker and recheck queue -> automatic dispatch once.
    externalActive = false;
    await service.recheckQueue();
    assert.deepEqual(dispatched, [prep.requestId]);
    const snap = await service.load();
    assert.equal(snap.entries[0]?.status, "running");
    assert.equal(snap.queue.length, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("DirectorSend removal prevents dispatch, restart marks queued Not sent, and monitor deduplicates", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "director-send-"));
  try {
    let dispatched = 0;
    let monitorFail = true;
    const owner = makeProjectOwner({
      claimsKnown: false, // Forces unknown-state queue.
    });
    const service1 = new DirectorSendService({
      userDataDirectory: dir,
      resolveOwner: async () => owner,
      prepareOwnerRequest: async () => ({
        instructions: "inst",
        payloadPreview: "msg",
        summary: "Checkout demo",
        preparedHandle: {},
      }),
      dispatchOwnerRequest: async () => {
        dispatched += 1;
        return { accepted: true };
      },
      runCoordinationTurn: async (turn) => {
        if (turn.taskName === "director-monitor" && monitorFail) {
          throw new Error("Monitor model unavailable");
        }
        const getState = turn.tools.find((t) => t.name === "director_get_work_state")!;
        const coord = turn.tools.find((t) => t.name === "director_coordinate_request");
        if (coord) {
          const state = (await getState.handler({}, {} as never)) as { snapshotRevision: number };
          await coord.handler(
            {
              snapshotRevision: state.snapshotRevision,
              action: "queue",
              reasonCode: "unknown-state",
            },
            {} as never,
          );
        }
      },
    });

    const p1 = await service1.prepareSend({
      target: { kind: "project", projectId: "proj-1", editionId: "ed-1" },
      message: "First",
      modelId: "gpt-6.2-sol",
    });
    await service1.send({ prepareId: p1.prepareId, expectedRequestId: p1.requestId });

    // Remove p1 from queue before claims become known -> must not dispatch.
    await service1.removeQueueItem({ requestId: p1.requestId });
    owner.claimsKnown = true;
    await service1.recheckQueue();
    assert.equal(dispatched, 0);

    // Queue p2 while claims unknown, then simulate restart.
    owner.claimsKnown = false;
    const p2 = await service1.prepareSend({
      target: { kind: "project", projectId: "proj-1", editionId: "ed-1" },
      message: "Second",
      modelId: "gpt-6.2-sol",
    });
    await service1.send({ prepareId: p2.prepareId, expectedRequestId: p2.requestId });

    const service2 = new DirectorSendService({
      userDataDirectory: dir,
      resolveOwner: async () => ({ ...owner, claimsKnown: true }),
      prepareOwnerRequest: async () => ({
        instructions: "inst",
        payloadPreview: "msg",
        summary: "Checkout demo",
        preparedHandle: {},
      }),
      dispatchOwnerRequest: async () => {
        dispatched += 1;
        return { accepted: true };
      },
      runCoordinationTurn: async () => {
        if (monitorFail) throw new Error("Monitor model unavailable");
      },
    });
    const afterRestart = await service2.load();
    const p2After = afterRestart.entries.find((e) => e.requestId === p2.requestId);
    assert.equal(p2After?.status, "not-sent");
    await service2.recheckQueue();
    assert.equal(dispatched, 0);

    // Live owner event updates status even when monitor model fails, and ignores stale revisions.
    await service2.recordOwnerEvent({
      requestId: p2.requestId,
      ownerId: "proj-1",
      ownerEpoch: "proj-1:v1",
      eventRevision: 2,
      state: "needs-you",
      requiresAuthorAction: true,
      decisionId: "dec-1",
    });
    await service2.recordOwnerEvent({
      requestId: p2.requestId,
      ownerId: "proj-1",
      ownerEpoch: "proj-1:v1",
      eventRevision: 1, // Stale revision!
      state: "completed",
    });
    const snap = await service2.load();
    assert.equal(snap.entries.find((e) => e.requestId === p2.requestId)?.status, "needs-you");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Renderer composer drafts, target options, and Enter/IME rules stay isolated", () => {
  const drafts = new DirectorDraftStore();
  const projTarget: DirectorTargetRef = { kind: "project", projectId: "p1", editionId: "e1" };
  const packTarget: DirectorTargetRef = { kind: "pack", packId: "pk1", lifecycle: "draft" };
  drafts.set("project:p1:e1", "Project draft");
  drafts.set("pack:pk1:draft:draft", "Pack draft");
  assert.equal(drafts.get("project:p1:e1"), "Project draft");
  assert.equal(drafts.get("pack:pk1:draft:draft"), "Pack draft");
  drafts.clearSubmitted("project:p1:e1", "Changed text");
  assert.equal(drafts.get("project:p1:e1"), "Project draft");
  drafts.clearSubmitted("project:p1:e1", "Project draft");
  assert.equal(drafts.get("project:p1:e1"), "");

  assert.equal(
    shouldSendOnComposerKeydown(
      { key: "Enter", shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, repeat: false },
      true,
    ),
    "ignore",
  );
  assert.equal(
    shouldSendOnComposerKeydown(
      { key: "Enter", shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, repeat: true },
      false,
    ),
    "ignore",
  );
  assert.equal(
    shouldSendOnComposerKeydown(
      { key: "Enter", shiftKey: true, ctrlKey: false, metaKey: false, altKey: false, repeat: false },
      false,
    ),
    "newline",
  );
  assert.equal(
    shouldSendOnComposerKeydown(
      { key: "Enter", shiftKey: false, ctrlKey: true, metaKey: false, altKey: false, repeat: false },
      false,
    ),
    "newline",
  );
  assert.equal(
    shouldSendOnComposerKeydown(
      { key: "Enter", shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, repeat: false },
      false,
    ),
    "send",
  );

  const projection: DirectorProjection = {
    revision: 1,
    coverage: [],
    owners: [
      {
        id: projTarget.projectId,
        kind: "project",
        label: "Demo",
        routeKey: "project:p1",
        source: "projects",
        lifecycle: "open",
        state: "idle",
        availability: "current",
        lastUpdatedAt: new Date().toISOString(),
        editions: [{ id: "e1", name: "Main" }],
      },
      {
        id: packTarget.packId,
        kind: "pack",
        label: "Azure Pack",
        routeKey: "pack:pk1",
        source: "packs",
        lifecycle: "accepted",
        state: "idle",
        availability: "current",
        lastUpdatedAt: new Date().toISOString(),
        packVersion: "1.0.0",
      },
    ],
    work: [],
  };
  const opts = buildDirectorTargetOptions(projection);
  assert.equal(opts.length, 2);
  assert.equal(opts[0]?.ready, true);
  assert.equal(opts[1]?.ready, false);
  assert.match(opts[1]?.reason ?? "", /read-only/i);
});
