import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { _electron as electron } from "playwright-core";

const require = createRequire(import.meta.url);
const root = path.resolve(".");
const fixtureParent = process.env.PACK_CAPTURE_FIXTURE ?? path.join(root, "test", "artifacts");
await mkdir(fixtureParent, { recursive: true });
const fixture = await mkdtemp(path.join(fixtureParent, "pack-capture-webview2-"));
const userData = path.join(fixture, "user-data");
const scratch = path.join(fixture, "scratch");
const executable = process.env.PACK_CAPTURE_EXECUTABLE;
await mkdir(userData, { recursive: true });
await mkdir(scratch, { recursive: true });
const project = path.join(fixture, "demo.yaml");
await writeFile(project, JSON.stringify({
  schemaVersion: 1, id: "capture-fixture", name: "Capture fixture",
  description: "Local capture fixture.", references: [], editions: [],
}));
await writeFile(path.join(userData, "recent-projects.json"), JSON.stringify({
  schemaVersion: 1, entries: [{ name: "Capture fixture", projectFilePath: project }],
}));
const script = "window.captureFixture = 'script-v1';";
const style = "body{color:rgb(10,20,30)}";
const document = `<!doctype html><html><head><title>Capture fixture</title><link rel="stylesheet" href="/style.css"><script src="/app.js"></script></head><body><main id="target">Capture fixture</main></body></html>`;
const hash = (body) => createHash("sha256").update(body).digest("hex");
const hits = [];
const server = createServer((request, response) => {
  const pathname = new URL(request.url, "http://127.0.0.1").pathname;
  hits.push(pathname);
  if (pathname === "/redirect") {
    response.writeHead(302, { location: "/target" });
    response.end("redirect response, not document");
  } else if (pathname === "/app.js") {
    response.writeHead(200, { "content-type": "application/javascript" });
    response.end(script);
  } else if (pathname === "/style.css") {
    response.writeHead(200, { "content-type": "text/css" });
    response.end(style);
  } else if (pathname === "/target") {
    response.writeHead(200, { "content-type": "text/html" });
    response.end(document);
  } else {
    response.writeHead(200, { "content-type": "text/html" });
    response.end("<!doctype html><title>Before</title><main>Before capture</main>");
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
let app;
try {
  app = await electron.launch({
    executablePath: executable ?? require("electron"),
    args: executable ? [`--user-data-dir=${userData}`] : [root, `--user-data-dir=${userData}`],
    env: { ...process.env, TEMP: scratch, TMP: scratch },
  });
  const page = await app.firstWindow();
  await page.getByRole("button", { name: "Open Capture fixture chat and Canvas" }).click();
  await page.evaluate((url) => window.demoCreator.packWorkspace.create({
    schemaVersion: 1, productName: "Capture fixture", surfaces: ["Overview"], references: [url],
  }), `${origin}/before`);
  await page.evaluate(async () => {
    const owner = await window.demoCreator.packWorkspace.owner();
    return window.demoCreator.referenceBrowser.openOwned({
      kind: "pack", expectedRevision: owner.revision, expectedOwnerGeneration: owner.ownerGeneration,
    });
  });
  await page.getByRole("region", { name: "Website viewport" }).waitFor({ timeout: 20_000 });
  const address = page.getByRole("textbox", { name: "Website address" });
  await address.waitFor();
  const state = await page.evaluate(() => window.demoCreator.referenceBrowser.activeState());
  const browserId = state.browserId;
  await address.fill(`${origin}/before`);
  await address.press("Enter");
  await page.waitForFunction((expected) => document.querySelector("#m1d-reference-browser-address")?.value === expected,
    `${origin}/before`, { timeout: 15_000 });
  await page.evaluate((id) => window.demoCreator.browserAgent.share(id, true), browserId);
  await address.fill(`${origin}/redirect`);
  await address.press("Enter");
  await page.waitForFunction((expected) => document.querySelector("#m1d-reference-browser-address")?.value === expected,
    `${origin}/target`, { timeout: 15_000 }).catch(async () => {
      await page.waitForTimeout(1000);
      assert.equal(await address.inputValue(), `${origin}/target`);
    });
  const before = await page.evaluate(() => window.demoCreator.getPackWorkspace());
  const binding = {
    workspaceId: before.workspaceId, expectedWorkspaceRevision: before.revision,
    requestId: before.request?.requestId ?? null, candidateId: before.candidate?.candidateId ?? null,
    expectedCandidateRevision: before.candidate?.revision ?? null, candidateHash: before.candidate?.contentHash ?? null,
    browserEpoch: null,
  };
  const reference = (await page.evaluate((owner) => window.demoCreator.packWorkspace.references(owner),
    await page.evaluate(() => window.demoCreator.packWorkspace.owner())))[0];
  const capture = await page.evaluate(({ browserId, binding, referenceId, surfaceId, profileId }) =>
    window.demoCreator.capturePackBrowserEvidence({
      schemaVersion: 1, binding, browserId, referenceId, surfaceId, profileId, stateDescription: "Default",
    }), { browserId, binding, referenceId: reference.referenceId, surfaceId: before.brief.surfaces[0].surfaceId,
    profileId: before.brief.requestedCompatibility.renderProfiles[0].profileId });
  assert.equal(capture.captureGroupGap ?? null, null);
  assert.ok(capture.domPreview);
  assert.ok(capture.stylesPreview);
  const review = await page.evaluate(({ capture }) => window.demoCreator.reviewPackBrowserEvidence({
    schemaVersion: 1, binding: capture.binding, captureId: capture.captureId, sha256: capture.sha256,
    contentReviewed: true, redaction: "not-required", allowModelContext: false, groupTextReviewed: true,
  }), { capture });
  assert.equal(review.receipt.groupId, review.receipt.evidenceId);
  const saved = await page.evaluate(() => window.demoCreator.getPackWorkspace());
  const session = saved.captureSession;
  assert.ok(session);
  const tuple = session.tuples.find((item) => item.groupId === review.receipt.groupId);
  assert.ok(tuple);
  assert.equal(tuple.documentUrl, `${origin}/target`);
  assert.equal(tuple.documentHash, hash(document));
  assert.deepEqual(tuple.resources, [
    { url: `${origin}/app.js`, hash: hash(script) },
    { url: `${origin}/style.css`, hash: hash(style) },
  ]);
  assert.notEqual(tuple.documentHash, hash("redirect response, not document"));
  assert.equal(tuple.missingResources ?? false, false);
  assert.ok(hits.includes("/redirect") && hits.includes("/target"));
  const persisted = async (directory) => {
    const items = await readdir(directory, { withFileTypes: true });
    for (const item of items) {
      const next = path.join(directory, item.name);
      if (item.isDirectory()) {
        const found = await persisted(next);
        if (found) return found;
      } else if (item.name === "workspace.json") {
        const value = JSON.parse(await readFile(next, "utf8"));
        if (value.snapshot?.captureSession || value.workspace?.captureSession || value.captureSession) {
          return value.snapshot?.captureSession ?? value.workspace?.captureSession ?? value.captureSession;
        }
      }
    }
    return null;
  };
  let disk = null;
  for (let attempt = 0; attempt < 30 && !disk; attempt++) {
    disk = await persisted(userData);
    if (!disk) await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(disk);
  assert.deepEqual(disk.tuples.find((item) => item.groupId === review.receipt.groupId), tuple);
  console.log(JSON.stringify({ packaged: Boolean(executable), group: review.receipt.groupId, documentHash: tuple.documentHash,
    resources: tuple.resources.map((item) => item.hash), persisted: true }));
} finally {
  if (app) await app.close();
  await new Promise((resolve) => server.close(resolve));
  if (process.env.PACK_CAPTURE_KEEP !== "1") await rm(fixture, { recursive: true, force: true });
}
