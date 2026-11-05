import assert from "node:assert/strict";
import { Resvg } from "@resvg/resvg-js";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
import test from "node:test";
import { ProjectStore } from "../src/main/project-store.js";
import { makeTestDirectory, sampleProject } from "./helpers.js";

async function mutateModule(name: string, from: string, to: string) {
  const entry = path.join(process.cwd(), "src", "main", name);
  const source = await readFile(entry, "utf8");
  assert.ok(source.includes(from), `The mutation must change the real ${name} gate.`);
  const result = await build({ entryPoints: [entry], bundle: true, platform: "node", format: "cjs",
    packages: "external", write: false, logLevel: "silent", plugins: [{
      name: "test-real-source-mutation", setup(builder) {
        builder.onLoad({ filter: /\.ts$/ }, (args) => path.resolve(args.path) === entry
          ? { contents: source.replace(from, to), loader: "ts", resolveDir: path.dirname(entry) } : undefined);
      }
    }] });
  const module = { exports: {} as any };
  new Function("require", "module", "exports", result.outputFiles[0]!.text)(createRequire(path.join(process.cwd(), "package.json")), module, module.exports);
  return module.exports;
}

test("the private-DNS assertion turns red when the actual fetch gate is removed", async () => {
  const altered = await mutateModule("safe-link-fetch.ts", "!isPublicAddress(address)", "false");
  const fetcher = new altered.SafeLinkFetcher(async () => [{ address: "10.0.0.1", family: 4 }],
    async () => ({ status: 200, headers: { "content-type": "text/html" }, bytes: Buffer.from("<html>private</html>") }));
  await assert.rejects(async () => assert.rejects(fetcher.fetch("https://public.example"), /private/), /Missing expected rejection/);
});

test("burned-redaction and review assertions turn red when the actual rendering/gate code is removed", async () => {
  const directory = await makeTestDirectory();
  try {
    await mkdir(path.join(directory.path, "references"));
    const source = Buffer.from(new Resvg('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="24"><rect width="32" height="24" fill="#00ff00"/></svg>').render().asPng());
    await writeFile(path.join(directory.path, "references", "original.png"), source);
    const project = sampleProject(), id = randomUUID();
    project.references = [{ id, kind: "screenshot", uri: "references/original.png" }];
    const store = new ProjectStore(), created = await store.create(directory.path, project);
    const alteredRender = await mutateModule("image-annotations.ts", '${redactions.join("")}', "");
    const stage = await new alteredRender.ImageAnnotationService(store).stage(id, created.snapshot.version,
      createHash("sha256").update(source).digest("hex"), [{ type: "solid-redact", x: 0, y: 0, width: 1, height: 1 }]);
    const output = stage.preview.dataUrl;
    const rgba = new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="32" height="24"><image width="32" height="24" href="${output}"/></svg>`).render().pixels;
    assert.throws(() => assert.deepEqual([...rgba.subarray(0, 4)], [0, 0, 0, 255]), /Expected values/);
    const alteredReview = await mutateModule("image-annotations.ts", "requireReview && record.marks.length > 0 && !reviewed", "false");
    const reference = { ...project.references[0], annotations: stage.binding };
    await assert.rejects(async () => assert.rejects(alteredReview.readAnnotatedImage(store.getOpenProjectContext().filePath, reference, true),
      /Review the exact/), /Missing expected rejection/);
  } finally { await directory.cleanup(); }
});
