import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import test from "node:test";
import { chromium } from "playwright-core";
import { PackCaptureResponses } from "../src/main/pack-capture-responses.js";
import { captureIdentityDigest, captureIdentityGap, captureIdentityGroupsMatch, captureIdentityTuple, type PackCaptureSession } from "../src/shared/pack-capture-identity.js";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const sha256 = (value: Uint8Array) => createHash("sha256").update(value).digest("hex");
const tuple = (groupId: string, documentUrl: string, document: string, resources: Array<[string, string]> = []) =>
  captureIdentityTuple(groupId, { documentUrl, documentHash: hash(document),
    resources: resources.map(([url, body]) => ({ url, hash: hash(body) })) })!;

test("fingerprints sort canonical tuples and resources, strip private URL parts, and do not infer old evidence", () => {
  const origin = "https://example.test";
  const one = tuple("group-a", `${origin}/a?secret=1#private`, "a", [
    [`${origin}/z.css?private=1`, "z"], [`${origin}/b.js#private`, "b"], [`${origin}/z.css?other=2`, "z"],
  ]);
  const two = tuple("group-b", `${origin}/b`, "b");
  const session: PackCaptureSession = { sessionId: "session-one", origin, tuples: [two, one], frozen: true, digest: null };
  const expected = sha256(new TextEncoder().encode(JSON.stringify([origin, [one, two]])));
  assert.equal(captureIdentityDigest(session, sha256), expected);
  assert.equal(captureIdentityDigest({ ...session, tuples: [one, two] }, sha256), expected);
  assert.deepEqual(one.resources.map((item) => item.url), [`${origin}/b.js`, `${origin}/z.css`]);
  assert.notEqual(captureIdentityDigest({ ...session, tuples: [one, { ...two, groupId: "group-c" }] }, sha256), expected);
  assert.match(captureIdentityGap({ ...session, tuples: [{ ...one, documentHash: null }] })!, /navigation response/u);
  assert.match(captureIdentityGap({ ...session, tuples: [{ ...one, missingResources: true }] })!, /resource response/u);
  assert.match(captureIdentityGap({ ...session, tuples: [one, { ...one, groupId: "another", documentHash: hash("changed") }] })!, /navigation response hashes/u);
  assert.match(captureIdentityGap({ ...session, tuples: [one, { ...one, groupId: "another", resources: [] }] })!, /resource lists/u);
  assert.match(captureIdentityGap({ ...session, tuples: [one, { ...two, resources: [{ url: one.resources[0]!.url, hash: hash("changed") }] }] })!, /resource response hashes/u);
  assert.match(captureIdentityGap({ ...session, tuples: [{ ...one, resources: [
    ...one.resources, { url: one.resources[0]!.url, hash: hash("changed") },
  ] }] })!, /resource response hashes/u);
  assert.equal(captureIdentityTuple("group", { documentUrl: "https://user:secret@example.test/", documentHash: hash("x"), resources: [] })?.documentUrl, "https://example.test/");
  const obsolete = { ...one, documentHash: null, missingResources: true, obsolete: true };
  const active = { ...session, tuples: [two] };
  const digest = captureIdentityDigest(active, sha256);
  assert.equal(captureIdentityDigest({ ...session, tuples: [obsolete, two] }, sha256), digest);
  assert.equal(captureIdentityGroupsMatch({ ...session, tuples: [obsolete, two], digest }, ["group-b"], sha256), true);
  assert.equal(captureIdentityGroupsMatch({ ...session, tuples: [obsolete, two], digest }, ["group-a"], sha256), false);
});

test("Main observes real navigation, scripts and styles, SPA history/hash routes, and missing responses", async () => {
  let script = "window.loaded = true;";
  let style = "body{color:red}";
  const html = "<!doctype html><link rel='stylesheet' href='/style.css?private=1'><script src='/app.js?private=2'></script><main>test</main>";
  const server = createServer((request, response) => {
    const url = new URL(request.url!, "http://127.0.0.1");
    if (url.pathname === "/app.js") { response.setHeader("content-type", "application/javascript"); response.end(script); }
    else if (url.pathname === "/style.css") { response.setHeader("content-type", "text/css"); response.end(style); }
    else if (url.pathname === "/missing.js") { response.destroy(); }
    else { response.setHeader("content-type", "text/html"); response.end(html); }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const origin = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const observer = new PackCaptureResponses();
    assert.equal(await observer.observe(page), true);
    await page.goto(`${origin}/first?private=1`);
    const first = await observer.bind(page)("group-one", page.url());
    assert.ok(first);
    assert.equal(first.documentUrl, `${origin}/first`);
    assert.equal(first.documentHash, hash(html));
    assert.deepEqual(first.resources, [
      { url: `${origin}/app.js`, hash: hash(script) },
      { url: `${origin}/style.css`, hash: hash(style) },
    ]);
    const beforeRoute = observer.bind(page);
    await page.evaluate(() => {
      history.pushState({}, "", "/temporary");
      history.pushState({}, "", "/first?private=1");
    });
    assert.equal(await beforeRoute("group-stale-route", page.url()), null);
    await page.evaluate(() => { history.pushState({}, "", "/route?private=2"); location.hash = "panel"; });
    const route = await observer.bind(page)("group-two", page.url());
    assert.deepEqual(route, { ...first, groupId: "group-two" });
    const beforeReplacement = observer.bind(page);
    script = "window.loaded = false;";
    style = "body{color:blue}";
    await page.reload();
    assert.equal(await beforeReplacement("group-stale", page.url()), null);
    const changed = await observer.bind(page)("group-three", page.url());
    assert.ok(changed);
    assert.equal(changed.resources[0]!.hash, hash(script));
    assert.equal(changed.resources[1]!.hash, hash(style));
    const session: PackCaptureSession = { sessionId: "session-one", origin, tuples: [first, changed], frozen: true, digest: null };
    assert.match(captureIdentityGap(session)!, /resource response hashes/u);
    await page.evaluate(() => {
      const script = document.createElement("script"); script.src = "/missing.js"; document.body.append(script);
    });
    await page.waitForTimeout(100);
    const missing = await observer.bind(page)("group-four", page.url());
    assert.equal(missing?.missingResources, true);
    const fresh = await browser.newPage();
    await fresh.goto(`${origin}/old`);
    const context = fresh.context();
    const cdp = await context.newCDPSession(fresh);
    const openSession = context.newCDPSession.bind(context);
    context.newCDPSession = (target) => target === fresh ? Promise.resolve(cdp) : openSession(target);
    assert.equal(await observer.observe(fresh), true);
    const beforeNavigation = observer.bind(fresh);
    assert.equal(await beforeNavigation("legacy", fresh.url()), null);
    await fresh.goto(`${origin}/shared`);
    assert.equal(await beforeNavigation("legacy", fresh.url()), null);
    const shared = await observer.bind(fresh)("group-shared", fresh.url());
    assert.deepEqual(shared, { ...changed, groupId: "group-shared", documentUrl: `${origin}/shared` });
    const { frame } = (await cdp.send("Page.getFrameTree")).frameTree;
    assert.ok("emit" in cdp && typeof cdp.emit === "function");
    cdp.emit("Page.frameNavigated", { frame, type: "BackForwardCacheRestore" });
    assert.equal(await observer.bind(fresh)("group-restored", fresh.url()), null);
  } finally {
    await browser.close();
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
