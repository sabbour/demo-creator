import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { PackSiteApprovalStore, PermissionService } from "../src/main/permissions.js";
import type {
  PermissionCapability,
  PermissionChoice,
  PermissionRequest
} from "../src/shared/permissions.js";

import { makeTestDirectory } from "./helpers.js";
const target = "https://example.test";

async function makeUserData(): Promise<{ path: string; cleanup: () => Promise<void> }> {
  const directory = (await makeTestDirectory(undefined, ".permissions-data-")).path;
  await mkdir(directory, { recursive: true });
  return {
    path: directory,
    cleanup: () => rm(directory, { recursive: true, force: true })
  };
}

function choose(choice: PermissionChoice) {
  return async () => choice;
}

function permissionRequest(
  capability: PermissionCapability,
  target: string,
  workspace?: string
): PermissionRequest {
  const context = { target, ...(workspace !== undefined ? { workspace } : {}) };
  if (capability === "network.fetch") {
    const url = new URL(target);
    return {
      ...context,
      capability,
      facts: {
        kind: capability,
        origin: url.origin,
        protocol: url.protocol === "http:" ? "http:" : "https:",
        method: "GET",
        hasCredentials: false,
        httpAllowed: false
      }
    };
  }
  if (capability === "external.open") {
    const url = new URL(target);
    return {
      ...context,
      capability,
      facts: {
        kind: capability,
        origin: url.origin,
        protocol: url.protocol === "http:" ? "http:" : "https:",
        hasCredentials: false
      }
    };
  }
  if (capability === "clipboard.write") {
    return {
      ...context,
      capability,
      facts: { kind: capability, format: "review-script-v1", mimeTypes: ["text/plain", "text/html"] }
    };
  }
  return {
    ...context,
    capability,
    facts: {
      kind: capability,
      format: "story-v1",
      projectId: target,
      targetIds: ["edition-1"],
      currentTargetIds: ["edition-1"],
      expectedRevision: "revision-1",
      currentRevision: "revision-1",
      proposalDigestValid: true
    }
  };
}

test("the compiled OPA policy matches the exact capability and origin", async () => {
  const data = await makeUserData();
  try {
    let prompts = 0;
    const service = new PermissionService(data.path, async () => {
      prompts += 1;
      return prompts === 1 ? "session" : "deny";
    });

    await service.authorize(permissionRequest("network.fetch", target));
    await service.authorize(permissionRequest("network.fetch", target));
    assert.equal(prompts, 1);
    await assert.rejects(service.authorize(permissionRequest("network.fetch", "https://other.test")));
    await assert.rejects(service.authorize(permissionRequest("external.open", target)));
  } finally {
    await data.cleanup();
  }
});

test("invalid network facts deny even when a matching grant exists", async () => {
  const data = await makeUserData();
  try {
    let prompts = 0;
    const service = new PermissionService(data.path, async () => {
      prompts += 1;
      return "always";
    });
    const request = permissionRequest("network.fetch", target);
    await service.authorize(request);
    if (request.capability !== "network.fetch") throw new Error("Expected network request facts.");
    await assert.rejects(
      service.authorize({
        ...request,
        facts: { ...request.facts, hasCredentials: true }
      }),
      /required checks/
    );
    assert.equal(prompts, 1, "Invalid facts must not open another permission prompt.");
  } finally {
    await data.cleanup();
  }
});

test("stale project revisions deny even when a matching grant exists", async () => {
  const data = await makeUserData();
  try {
    let prompts = 0;
    const service = new PermissionService(data.path, async () => {
      prompts += 1;
      return "always";
    });
    const request = permissionRequest("project.apply", "project-1");
    await service.authorize(request);
    if (request.capability !== "project.apply") throw new Error("Expected project apply facts.");
    await assert.rejects(
      service.authorize({
        ...request,
        facts: { ...request.facts, currentRevision: "revision-2" }
      }),
      /project changed/
    );
    assert.equal(prompts, 1, "A stale project must not open another permission prompt.");
  } finally {
    await data.cleanup();
  }
});

test("project apply keeps once, session, and workspace grant scopes", async () => {
  for (const choice of ["once", "session", "workspace"] as const) {
    const data = await makeUserData();
    try {
      let prompts = 0;
      const workspace = path.join(data.path, "workspace");
      const service = new PermissionService(data.path, async () => {
        prompts += 1;
        return prompts === 1 ? choice : "deny";
      });
      await service.authorize(permissionRequest("project.apply", "project-1", workspace));
      if (choice === "once") {
        await assert.rejects(
          service.authorize(permissionRequest("project.apply", "project-1", workspace))
        );
        assert.equal(prompts, 2);
      } else {
        await service.authorize(permissionRequest("project.apply", "project-1", workspace));
        assert.equal(prompts, 1);
        if (choice === "session") {
          await assert.rejects(
            new PermissionService(data.path, choose("deny")).authorize(
              permissionRequest("project.apply", "project-1", workspace)
            )
          );
        } else {
          await assert.rejects(
            service.authorize(permissionRequest(
              "project.apply",
              "project-1",
              path.join(data.path, "different-workspace")
            ))
          );
          assert.equal(prompts, 2);
        }
      }
    } finally {
      await data.cleanup();
    }
  }
});

test("session and one-time grants do not survive a new service", async () => {
  const data = await makeUserData();
  try {
    const session = new PermissionService(data.path, choose("session"));
    await session.authorize(permissionRequest("network.fetch", target));
    assert.equal((await session.list())[0]?.scope, "session");
    assert.equal((await new PermissionService(data.path, choose("deny")).list()).length, 0);

    let oncePrompts = 0;
    const once = new PermissionService(data.path, async () => { oncePrompts++; return "once"; });
    await once.authorize(permissionRequest("external.open", target));
    await once.authorize(permissionRequest("external.open", target));
    assert.equal(oncePrompts, 2);
    assert.equal((await once.list()).length, 0);
    await assert.rejects(
      new PermissionService(data.path, choose("deny")).authorize(permissionRequest("external.open", target))
    );
  } finally {
    await data.cleanup();
  }
});

test("workspace grants store only a hash and apply only to the same workspace", async () => {
  const data = await makeUserData();
  try {
    const workspace = path.join(data.path, "trusted-workspace");
    const service = new PermissionService(data.path, choose("workspace"));
    await service.authorize(permissionRequest("network.fetch", target, workspace));

    const [grant] = await service.list();
    assert.equal(grant?.scope, "workspace");
    assert.notEqual(grant?.workspace, workspace);
    assert.match(grant?.workspace ?? "", /^[0-9a-f]{64}$/);

    await new PermissionService(data.path, async () => {
      throw new Error("A matching saved grant must not prompt.");
    }).authorize(permissionRequest("network.fetch", target, workspace));
    await assert.rejects(
      new PermissionService(data.path, choose("deny")).authorize(
        permissionRequest("network.fetch", target, path.join(data.path, "different-workspace"))
      )
    );

    const saved = await readFile(path.join(data.path, "permissions", "permissions.json"), "utf8");
    assert.doesNotMatch(saved, /trusted-workspace/);
  } finally {
    await data.cleanup();
  }
});

test("always grants reload, and revocation blocks the next authorization", async () => {
  const data = await makeUserData();
  try {
    const service = new PermissionService(data.path, choose("always"));
    await service.authorize(permissionRequest("external.open", target));
    const [grant] = await service.list();
    assert.ok(grant);

    const reloaded = new PermissionService(data.path, async () => {
      throw new Error("A matching saved grant must not prompt.");
    });
    await reloaded.authorize(permissionRequest("external.open", target));
    await reloaded.revoke(grant.id);
    assert.deepEqual(await reloaded.list(), []);
    await assert.rejects(
      new PermissionService(data.path, choose("deny")).authorize(permissionRequest("external.open", target))
    );
  } finally {
    await data.cleanup();
  }
});

test("revocation waits for an authorization already in progress", async () => {
  const data = await makeUserData();
  try {
    const grantService = new PermissionService(data.path, choose("always"));
    await grantService.authorize(permissionRequest("external.open", target));
    const [grant] = await grantService.list();
    assert.ok(grant);

    let markEvaluationStarted!: () => void;
    let releaseEvaluation!: () => void;
    const evaluationStarted = new Promise<void>((resolve) => {
      markEvaluationStarted = resolve;
    });
    const evaluationGate = new Promise<void>((resolve) => {
      releaseEvaluation = resolve;
    });
    const service = new PermissionService(data.path, choose("deny"), {
      policyEvaluator: {
        async evaluate() {
          markEvaluationStarted();
          await evaluationGate;
          return [{ result: { outcome: "allow", reason: "matching-grant" } }];
        }
      }
    });
    const authorization = service.authorize(permissionRequest("external.open", target));
    await evaluationStarted;
    let revoked = false;
    const revocation = service.revoke(grant.id).then(() => {
      revoked = true;
    });
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(revoked, false);

    releaseEvaluation();
    await authorization;
    await revocation;
    assert.equal(revoked, true);
    assert.deepEqual(await service.list(), []);
  } finally {
    await data.cleanup();
  }
});

test("dismissal, denial, and stale approval do not create grants", async () => {
  const data = await makeUserData();
  try {
    const denied = new PermissionService(data.path, choose("deny"));
    await assert.rejects(denied.authorize(permissionRequest("network.fetch", target)));

    const dismissed = new PermissionService(data.path, async () => {
      throw new Error("Dialog dismissed.");
    });
    await assert.rejects(dismissed.authorize(permissionRequest("network.fetch", target)));

    const stale = new PermissionService(data.path, choose("always"));
    let currentChecks = 0;
    await assert.rejects(stale.authorize(permissionRequest("network.fetch", target), () => {
      currentChecks += 1;
      return currentChecks === 1;
    }));
    assert.deepEqual(await stale.list(), []);

    const saved = JSON.parse(await readFile(
      path.join(data.path, "permissions", "permissions.json"),
      "utf8"
    )) as { audit: Array<{ event: string; decision?: string }> };
    assert.ok(saved.audit.some((record) => record.event === "decision" && record.decision === "deny"));
    assert.ok(saved.audit.some((record) => record.event === "stale"));
  } finally {
    await data.cleanup();
  }
});

test("audit history keeps a bounded number of local records", async () => {
  const data = await makeUserData();
  try {
    const directory = path.join(data.path, "permissions");
    await mkdir(directory);
    const firstRecord = Date.UTC(2024, 0, 1);
    const audit = Array.from({ length: 1000 }, (_, index) => ({
      at: new Date(firstRecord + index * 1000).toISOString(),
      event: "request",
      capability: "network.fetch",
      target
    }));
    await writeFile(path.join(directory, "permissions.json"), JSON.stringify({
      schemaVersion: 1,
      grants: [],
      audit
    }));

    await new PermissionService(data.path, choose("deny")).recordOutcome(
      "network.fetch",
      target,
      "succeeded"
    );
    const saved = JSON.parse(await readFile(
      path.join(directory, "permissions.json"),
      "utf8"
    )) as { audit: Array<{ at: string; event: string }> };
    assert.equal(saved.audit.length, 1000);
    assert.equal(saved.audit[0]?.at, new Date(firstRecord + 1000).toISOString());
    assert.equal(saved.audit.at(-1)?.event, "outcome");
  } finally {
    await data.cleanup();
  }
});

test("a workspace change during grant preparation prevents the saved grant", async () => {
  const data = await makeUserData();
  try {
    let current = true;
    let approved = false;
    let commits = 0;
    const service = new PermissionService(data.path, async () => {
      approved = true;
      return "always";
    }, {
      fileSystem: {
        readFile: (async (...args: Parameters<typeof readFile>) => {
          const contents = await readFile(...args);
          if (approved && String(args[0]).endsWith(".tmp")) current = false;
          return contents;
        }) as typeof readFile,
        renameSync: () => { commits++; }
      }
    });
    await assert.rejects(service.authorize(permissionRequest("network.fetch", target), () => current),
      /could not be saved/);
    assert.equal(commits, 0);
    assert.deepEqual(await service.list(), []);
    assert.deepEqual(await new PermissionService(data.path, choose("deny")).list(), []);
  } finally {
    await data.cleanup();
  }
});

test("a failed guarded grant commit provides no saved authority", async () => {
  const data = await makeUserData();
  try {
    const service = new PermissionService(data.path, choose("always"), {
      fileSystem: {
        renameSync: () => { throw new Error("Injected final commit failure."); }
      }
    });
    await assert.rejects(service.authorize(permissionRequest("network.fetch", target), () => true),
      /could not be saved/);
    assert.deepEqual(await service.list(), []);
    assert.deepEqual(await new PermissionService(data.path, choose("deny")).list(), []);
    assert.deepEqual(
      (await readdir(path.join(data.path, "permissions"))).filter((name) => name.endsWith(".tmp")),
      []
    );
  } finally {
    await data.cleanup();
  }
});

test("corrupt storage, evaluator errors, and failed saves fail closed", async () => {
  const data = await makeUserData();
  try {
    let prompts = 0;
    const badPolicy = new PermissionService(data.path, async () => {
      prompts += 1;
      return "always";
    }, {
      policyEvaluator: { evaluate: () => null }
    });
    await assert.rejects(badPolicy.authorize(permissionRequest("network.fetch", target)));
    assert.equal(prompts, 0);

    const documentPath = path.join(data.path, "permissions", "permissions.json");
    const original = await readFile(documentPath);
    await writeFile(documentPath, '{"schemaVersion":1,"grants":[]}');
    await assert.rejects(
      new PermissionService(data.path, async () => {
        prompts += 1;
        return "always";
      }).authorize(permissionRequest("network.fetch", target))
    );
    assert.equal(prompts, 0);
    assert.deepEqual(await readFile(documentPath), Buffer.from('{"schemaVersion":1,"grants":[]}'));

    await writeFile(documentPath, original);
    let failSave = false;
    const failingSave = new PermissionService(data.path, async () => {
      failSave = true;
      return "always";
    }, {
      fileSystem: {
        rename: async (source, destination) => {
          if (failSave) throw new Error("Injected save failure.");
          await rename(source, destination);
        }
      }
    });
    await assert.rejects(failingSave.authorize(permissionRequest("external.open", target)));
    assert.equal((await failingSave.list()).length, 0);
    assert.deepEqual(
      (await readdir(path.join(data.path, "permissions"))).filter((name) => name.endsWith(".tmp")),
      []
    );
  } finally {
    await data.cleanup();
  }
});

test("audit records are local, bounded, and contain sanitized operation data", async () => {
  const data = await makeUserData();
  try {
    const workspace = path.join(data.path, "private-workspace");
    const service = new PermissionService(data.path, choose("always"));
    await service.authorize(permissionRequest("network.fetch", target, workspace));
    await service.recordOutcome("network.fetch", target, "succeeded");
    await service.recordOutcome("clipboard.write", "review-script", "failed");

    await assert.rejects(
      service.authorize(permissionRequest("network.fetch", "https://example.test/?token=private"))
    );

    const contents = await readFile(path.join(data.path, "permissions", "permissions.json"), "utf8");
    assert.doesNotMatch(contents, /private-workspace|token=private/);
    const document = JSON.parse(contents) as {
      audit: Array<{ event: string; target: string; outcome?: string }>;
    };
    assert.equal(document.audit.filter((record) => record.event === "outcome").length, 2);
    assert.ok(document.audit.some((record) =>
      record.event === "outcome" && record.target === "https://example.test" &&
      record.outcome === "succeeded"
    ));
  } finally {
    await data.cleanup();
  }
});

test("PackSiteApprovalStore works across ancestor junctions, rejects symlinked permissions directory, and tracks deniedOrigins", async (t) => {
  const { path: root } = await makeTestDirectory(undefined, '.pack-approvals-junction-');
  const realUserData = path.join(root, "real-userdata");
  const aliasUserData = path.join(root, "alias-userdata");
  await mkdir(realUserData, { recursive: true });
  t.after(() => rm(root, { recursive: true, force: true }));

  const linkType = process.platform === "win32" ? "junction" : "dir";
  await symlink(realUserData, aliasUserData, linkType);

  const store = PackSiteApprovalStore.forUserData(aliasUserData);
  await store.approve("intake:intake-1", "https://iconcloud.design/icons", "origin");
  await store.approve("intake:intake-1", "https://cdn.iconcloud.design/icon.png", "asset");
  await store.deny("intake:intake-1", "https://evil.test/login");

  const reloaded = PackSiteApprovalStore.forUserData(aliasUserData);
  assert.deepEqual(await reloaded.get("intake:intake-1"), {
    origins: ["https://iconcloud.design"],
    assetOrigins: ["https://cdn.iconcloud.design"],
    deniedOrigins: ["https://evil.test"],
  });
  assert.deepEqual(reloaded.readDocumentSync().approvals["intake:intake-1"]?.deniedOrigins, ["https://evil.test"]);

  // Explicit approval clears a prior denial, and promote carries deniedOrigins.
  await reloaded.deny("intake:intake-1", "https://blocked.test");
  await reloaded.approve("intake:intake-1", "https://blocked.test/asset.png", "asset");
  assert.equal((await reloaded.get("intake:intake-1")).assetOrigins.includes("https://blocked.test"), false);
  await reloaded.approve("intake:intake-1", "https://evil.test", "origin");
  await reloaded.promote("intake:intake-1", "pack:ws-1");
  assert.deepEqual(await reloaded.get("pack:ws-1"), {
    origins: ["https://iconcloud.design", "https://evil.test"],
    assetOrigins: ["https://cdn.iconcloud.design"],
    deniedOrigins: ["https://blocked.test"],
  });

  // A leaf symlink/junction at the permissions folder itself is rejected.
  const symlinkRoot = path.join(root, "symlink-leaf");
  const outsidePermissions = path.join(root, "outside-permissions");
  await mkdir(symlinkRoot, { recursive: true });
  await mkdir(outsidePermissions, { recursive: true });
  await symlink(outsidePermissions, path.join(symlinkRoot, "permissions"), linkType);
  const badStore = PackSiteApprovalStore.forUserData(symlinkRoot);
  await assert.rejects(badStore.approve("pack:ws-bad", "https://example.test", "origin"), /regular folder/i);

  // Source-scoped assetOriginsBySource persists, survives promote, and clears on deny.
  await reloaded.approve("intake:src-scope", "https://source-a.test", "origin");
  await reloaded.approve("intake:src-scope", "https://source-b.test", "origin");
  await reloaded.approve("intake:src-scope", "https://cdn-a.test", "asset", "https://source-a.test");
  await reloaded.approve("intake:src-scope", "https://cdn-b.test", "asset", "https://source-b.test");
  await reloaded.promote("intake:src-scope", "pack:src-scope");
  const reloadedDoc = reloaded.readDocumentSync().approvals["pack:src-scope"];
  assert.deepEqual(reloadedDoc?.assetOriginsBySource, {
    "https://source-a.test": ["https://cdn-a.test"],
    "https://source-b.test": ["https://cdn-b.test"],
  });
  await reloaded.deny("pack:src-scope", "https://cdn-a.test");
  const afterDeny = reloaded.readDocumentSync().approvals["pack:src-scope"];
  assert.deepEqual(afterDeny?.assetOriginsBySource, {
    "https://source-b.test": ["https://cdn-b.test"],
  });
});
