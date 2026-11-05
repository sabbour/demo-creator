import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { intakeResources } from "../src/main/resource-intake.js";
import { makeTestDirectory } from "./helpers.js";

const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const mp4 = Buffer.alloc(12);
mp4.write("ftyp", 4, "ascii");

test("resource batches keep valid copies, links, and per-item failures in order", async () => {
  const testDirectory = await makeTestDirectory();
  const projectDirectory = path.join(testDirectory.path, "project");
  await mkdir(projectDirectory);
  try {
    const imagePath = path.join(testDirectory.path, "screen.png");
    const videoPath = path.join(testDirectory.path, "demo.mp4");
    const docxPath = path.join(testDirectory.path, "guide.docx");
    const invalidImagePath = path.join(testDirectory.path, "broken.png");
    const projectFile = path.join(projectDirectory, "demo.yaml");
    const projectBytes = Buffer.from("keep the saved story unchanged");
    const docxBytes = Buffer.from("opaque original DOCX bytes");
    await writeFile(imagePath, png);
    await writeFile(videoPath, mp4);
    await writeFile(docxPath, docxBytes);
    await writeFile(invalidImagePath, Buffer.from("not an image"));
    await writeFile(projectFile, projectBytes);

    let fetchCount = 0;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      fetchCount += 1;
      throw new Error("URL intake must not fetch.");
    };
    let result;
    try {
      result = await intakeResources(projectDirectory, [
        { type: "file", path: imagePath },
        { type: "url", value: "https://example.test/guide.docx" },
        { type: "file", path: invalidImagePath },
        { type: "file", path: videoPath },
        { type: "file", path: docxPath }
      ]);
    } finally {
      globalThis.fetch = originalFetch;
    }

    assert.deepEqual(result.successes.map(({ inputIndex }) => inputIndex), [0, 1, 3, 4]);
    assert.deepEqual(result.failures.map(({ inputIndex }) => inputIndex), [2]);
    assert.deepEqual(result.successes[1], {
      inputIndex: 1,
      type: "url",
      kind: "link",
      uri: "https://example.test/guide.docx",
      content: { status: "url-only", value: "https://example.test/guide.docx" }
    });
    assert.deepEqual(result.successes[2]?.content, {
      status: "unsupported",
      reason: "video representation is not verified"
    });
    const docx = result.successes[3];
    assert.equal(docx?.type, "file");
    assert.equal(docx?.kind, "document");
    if (docx?.type !== "file" || docx.kind !== "document") {
      assert.fail("DOCX should be retained as a document resource.");
    }
    assert.deepEqual(docx.content, {
      status: "unsupported",
      reason: "DOCX input is not verified for the selected model"
    });
    assert.equal(docx.formatStatus, "not-inspected");
    assert.equal(docx.byteLength, docxBytes.byteLength);
    assert.equal(docx.sha256, createHash("sha256").update(docxBytes).digest("hex"));
    assert.equal(fetchCount, 0);

    const referencesDirectory = path.join(projectDirectory, "references");
    const copiedNames = await readdir(referencesDirectory);
    assert.equal(copiedNames.length, 3);
    assert.ok(copiedNames.every((name) => /^[0-9a-f-]+\.(png|mp4|docx)$/i.test(name)));
    assert.deepEqual(await readFile(path.join(referencesDirectory, copiedNames.find((name) => name.endsWith(".png"))!)), png);
    assert.deepEqual(await readFile(path.join(referencesDirectory, copiedNames.find((name) => name.endsWith(".mp4"))!)), mp4);
    assert.deepEqual(await readFile(path.join(referencesDirectory, copiedNames.find((name) => name.endsWith(".docx"))!)), docxBytes);
    assert.deepEqual(await readFile(imagePath), png);
    assert.deepEqual(await readFile(videoPath), mp4);
    assert.deepEqual(await readFile(docxPath), docxBytes);
    assert.deepEqual(await readFile(projectFile), projectBytes);
  } finally {
    await testDirectory.cleanup();
  }
});

test("unsupported Word formats and mismatched media fail with clear per-file errors", async () => {
  const testDirectory = await makeTestDirectory();
  const projectDirectory = path.join(testDirectory.path, "project");
  await mkdir(projectDirectory);
  try {
    const docPath = path.join(testDirectory.path, "legacy.doc");
    const mismatchPath = path.join(testDirectory.path, "renamed.png");
    await writeFile(docPath, Buffer.from("legacy Word data"));
    await writeFile(mismatchPath, Buffer.from("not a PNG"));

    const result = await intakeResources(projectDirectory, [
      { type: "file", path: docPath },
      { type: "file", path: mismatchPath },
      { type: "url", value: "file:///local/path" }
    ]);

    assert.deepEqual(result.successes, []);
    assert.deepEqual(result.failures.map(({ inputIndex }) => inputIndex), [0, 1, 2]);
    assert.match(result.failures[0]?.message ?? "", /\.doc files are not supported/i);
    assert.match(result.failures[1]?.message ?? "", /contents do not match/i);
    assert.match(result.failures[2]?.message ?? "", /absolute HTTP or HTTPS URL/i);
    assert.deepEqual(await readdir(projectDirectory), []);
  } finally {
    await testDirectory.cleanup();
  }
});

test("unsafe SVG files do not enter the project references folder", async () => {
  const testDirectory = await makeTestDirectory();
  const projectDirectory = path.join(testDirectory.path, "project");
  await mkdir(projectDirectory);
  try {
    const svgPath = path.join(testDirectory.path, "active.svg");
    await writeFile(svgPath, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>'));

    const result = await intakeResources(projectDirectory, [{ type: "file", path: svgPath }]);

    assert.deepEqual(result.successes, []);
    assert.match(result.failures[0]?.message ?? "", /active or external content/i);
    assert.deepEqual(await readdir(projectDirectory), []);
  } finally {
    await testDirectory.cleanup();
  }
});
