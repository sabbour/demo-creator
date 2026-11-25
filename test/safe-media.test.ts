import assert from "node:assert/strict";
import { symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { assertMediaFile, readMedia, renderSafeSvg, transformSafeSvgIds } from "../src/main/safe-media.js";
import { rasterDimensions } from "../src/main/raster-image.js";
import { makeTestDirectory } from "./helpers.js";

test("accepted image and video formats match the full extension and signature matrix", async () => {
  const testDirectory = await makeTestDirectory();
  try {
    const webp = Buffer.alloc(12);
    webp.write("RIFF", 0, "ascii");
    webp.write("WEBP", 8, "ascii");
    const mp4 = Buffer.alloc(12);
    mp4.write("ftyp", 4, "ascii");
    const accepted = [
      { extension: "png", kind: "screenshot", bytes: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]) },
      { extension: "jpg", kind: "screenshot", bytes: Buffer.from([0xff, 0xd8, 0xff]) },
      { extension: "jpeg", kind: "screenshot", bytes: Buffer.from([0xff, 0xd8, 0xff]) },
      { extension: "webp", kind: "screenshot", bytes: webp },
      { extension: "svg", kind: "screenshot", bytes: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>') },
      { extension: "mp4", kind: "walkthroughVideo", bytes: mp4 },
      { extension: "webm", kind: "walkthroughVideo", bytes: Buffer.from([0x1a, 0x45, 0xdf, 0xa3]) }
    ] as const;

    for (const media of accepted) {
      const file = path.join(testDirectory.path, `accepted.${media.extension}`);
      await writeFile(file, media.bytes);
      await assertMediaFile(file, media.kind);
      await writeFile(file, Buffer.from("not matching media"));
      await assert.rejects(() => assertMediaFile(file, media.kind), /contents do not match/i);
    }

    const unsupported = path.join(testDirectory.path, "screen.gif");
    await writeFile(unsupported, accepted[0].bytes);
    await assert.rejects(() => assertMediaFile(unsupported, "screenshot"), /file type does not match/i);
    await assert.rejects(() => assertMediaFile(
      path.join(testDirectory.path, "accepted.png"),
      "walkthroughVideo"
    ), /file type does not match/i);
  } finally {
    await testDirectory.cleanup();
  }
});

test("PNG preview accepts a matching signature", async () => {
  const testDirectory = await makeTestDirectory();
  try {
    const file = path.join(testDirectory.path, "screen.png");
    const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
    await writeFile(file, bytes);
    await assertMediaFile(file, "screenshot");
    const preview = await readMedia(file, "screenshot");
    assert.equal(preview.mimeType, "image/png");
    assert.equal(preview.bytes.toString("base64"), bytes.toString("base64"));
  } finally {
    await testDirectory.cleanup();
  }
});

test("SVG preview rasterizes inert content and rejects active or external content", async () => {
  const testDirectory = await makeTestDirectory();
  try {
    const safeFile = path.join(testDirectory.path, "safe.svg");
    await writeFile(safeFile, '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"><rect width="12" height="12" fill="#0876ad"/></svg>');
    const preview = await readMedia(safeFile, "screenshot");
    assert.equal(preview.mimeType, "image/png");
    assert.deepEqual([...preview.bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.equal(preview.bytes.includes(Buffer.from("<svg")), false);

    const activeFile = path.join(testDirectory.path, "active.svg");
    await writeFile(activeFile, '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script></svg>');
    await assert.rejects(() => readMedia(activeFile, "screenshot"), /active or external content/i);

    const externalFile = path.join(testDirectory.path, "external.svg");
    await writeFile(externalFile, '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://example.com/image.png"/></svg>');
    await assert.rejects(() => readMedia(externalFile, "screenshot"), /active or external content/i);

    const smilAnimateHref = path.join(testDirectory.path, "smil-animate.svg");
    await writeFile(
      smilAnimateHref,
      '<svg xmlns="http://www.w3.org/2000/svg"><use href="#local"><animate attributeName="href" to="https://evil.test/x.svg"/></use></svg>',
    );
    await assert.rejects(() => readMedia(smilAnimateHref, "screenshot"), /active or external content/i);

    const smilSetXlinkHref = path.join(testDirectory.path, "smil-set.svg");
    await writeFile(
      smilSetXlinkHref,
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><image xlink:href="#local"><set attributeName="xlink:href" to="https://evil.test/x.png"/></image></svg>',
    );
    await assert.rejects(() => readMedia(smilSetXlinkHref, "screenshot"), /active or external content/i);

    const cssEscapeStyleTag = path.join(testDirectory.path, "css-escape-style-tag.svg");
    await writeFile(
      cssEscapeStyleTag,
      '<svg xmlns="http://www.w3.org/2000/svg"><style>@\\69mport "https://evil.test/a.css"; rect { fill: u\\72l(https://evil.test/b.png); }</style><rect width="10" height="10"/></svg>',
    );
    await assert.rejects(() => readMedia(cssEscapeStyleTag, "screenshot"), /active or external content/i);

    const cssEscapeStyleAttr = path.join(testDirectory.path, "css-escape-style-attr.svg");
    await writeFile(
      cssEscapeStyleAttr,
      '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10" style="fill: u\\72l(https://evil.test/c.png)"/></svg>',
    );
    await assert.rejects(() => readMedia(cssEscapeStyleAttr, "screenshot"), /active or external content/i);

    const entityDoctypeFile = path.join(testDirectory.path, "doctype.svg");
    await writeFile(
      entityDoctypeFile,
      '<!DOCTYPE svg [<!ENTITY x "y">]><svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>',
    );
    await assert.rejects(() => readMedia(entityDoctypeFile, "screenshot"), /active or external content/i);
  } finally {
    await testDirectory.cleanup();
  }
});

test("SVG sanitizer renders multi-path icon with gradients and <use href=\"#id\">", () => {
  const source = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">' +
    '<defs>' +
    '<linearGradient id="grad-bg" x1="0" y1="0" x2="1" y2="1">' +
    '<stop offset="0%" stop-color="#0078d4"/><stop offset="100%" stop-color="#50e6ff"/>' +
    '</linearGradient>' +
    '<path id="badge" d="M4 4h16v16H4z"/>' +
    '</defs>' +
    '<!-- safe comment stripped during serialization -->' +
    '<use href="#badge" fill="url(#grad-bg)"/>' +
    '<path d="M8 12h8" stroke="#ffffff" stroke-width="2" stroke-linecap="round"/>' +
    '</svg>',
  );
  const png = renderSafeSvg(source, 24, 1);
  const dimensions = rasterDimensions(png);
  assert.ok(dimensions.width >= 48);
  const transformed = transformSafeSvgIds(source, "icon-multi").toString("utf8");
  assert.match(transformed, /id="icon-multi-grad-bg"/u);
  assert.match(transformed, /id="icon-multi-badge"/u);
  assert.match(transformed, /href="#icon-multi-badge"/u);
  assert.match(transformed, /url\(#icon-multi-grad-bg\)/u);
});

test("SVG preview renders at least twice the displayed size", () => {
  const source = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"><rect width="12" height="12"/></svg>',
  );
  const dimensions = rasterDimensions(renderSafeSvg(source, 24, 1));
  assert.ok(dimensions.width >= 48, `expected a crisp PNG width, received ${dimensions.width}`);
});

test("SVG ID transformation prefixes declarations and local references deterministically", () => {
  const source = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="tone"/></defs><path fill="url(#tone)"/></svg>',
  );
  const transformed = transformSafeSvgIds(source, "icon-one");
  assert.match(transformed.toString("utf8"), /id="icon-one-tone"/u);
  assert.match(transformed.toString("utf8"), /url\(#icon-one-tone\)/u);
  assert.deepEqual(transformSafeSvgIds(source, "icon-one"), transformed);
  assert.notDeepEqual(transformSafeSvgIds(source, "icon-two"), transformed);
  assert.throws(() => transformSafeSvgIds(
    Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><path fill="url(#missing)"/></svg>'),
    "icon-one",
  ), /unknown ID/u);
});

test("SVG ID transformation accepts numeric-leading IDs from real icon assets", () => {
  const source = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18">' +
    '<defs><radialGradient id="548fd318-b3ed-4f2d-8adb-48f6e9685bcf">' +
    '<stop offset="0" stop-color="#fff"/></radialGradient></defs>' +
    '<rect width="2.89" height=".34" fill="url(#548fd318-b3ed-4f2d-8adb-48f6e9685bcf)"/>' +
    '<rect width="2.89" height=".34" fill="#fff"/></svg>',
  );
  const transformed = transformSafeSvgIds(source, "icon-one").toString("utf8");
  assert.match(transformed, /width="18"/u);
  assert.match(transformed, /width="2\.89"/u);
  assert.match(transformed, /id="icon-one-548fd318-b3ed-4f2d-8adb-48f6e9685bcf"/u);
  assert.match(transformed, /url\(#icon-one-548fd318-b3ed-4f2d-8adb-48f6e9685bcf\)/u);
});

test("source media symbolic links are rejected", async (context) => {
  const testDirectory = await makeTestDirectory();
  try {
    const source = path.join(testDirectory.path, "screen.png");
    const link = path.join(testDirectory.path, "linked.png");
    await writeFile(source, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    try {
      await symlink(source, link);
    } catch (error) {
      const code = typeof error === "object" && error !== null && "code" in error
        ? String(error.code)
        : "";
      if (code === "EPERM" || code === "EACCES" || code === "UNKNOWN") {
        context.skip("This Windows account cannot create a symbolic link.");
        return;
      }
      throw error;
    }
    await assert.rejects(() => assertMediaFile(link, "screenshot"), /regular file/i);
  } finally {
    await testDirectory.cleanup();
  }
});

test("file extension and signature must match the selected reference kind", async () => {
  const testDirectory = await makeTestDirectory();
  try {
    const file = path.join(testDirectory.path, "screen.png");
    await writeFile(file, Buffer.from("not a PNG"));
    await assert.rejects(() => assertMediaFile(file, "screenshot"), /contents do not match/i);
    await assert.rejects(() => assertMediaFile(file, "walkthroughVideo"), /file type does not match/i);
  } finally {
    await testDirectory.cleanup();
  }
});
