import assert from "node:assert/strict";
import test from "node:test";
import { summarizePackCaptureGroup } from "../src/renderer/pack-capture-group-summary.js";

test("capture group summary trims, deduplicates, truncates, and counts values", () => {
  const texts = Array.from({ length: 21 }, (_, index) => ` Text ${index} `);
  const dom = JSON.stringify({
    schemaVersion: 1,
    nodes: [
      ...texts.map((text, index) => ({
        text,
        valueReplaced: index === 1,
      })),
      { text: "   " },
    ],
  });
  const styles = JSON.stringify({ schemaVersion: 1, styles: [{}, {}, {}] });

  const result = summarizePackCaptureGroup(dom, styles);

  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(result.summary.texts, texts.slice(0, 20).map((text) => text.trim()));
  assert.equal(result.summary.additionalTextCount, 1);
  assert.equal(result.summary.elementCount, 22);
  assert.equal(result.summary.styleSetCount, 3);
  assert.equal(result.summary.replacedValueCount, 1);
});

test("capture group summary returns failure for invalid or incomplete JSON", () => {
  assert.deepEqual(summarizePackCaptureGroup("{", '{"styles":[]}'), { ok: false });
  assert.deepEqual(summarizePackCaptureGroup('{"nodes":[]}', "{}"), { ok: false });
});

test("viewport layout review names regions without treating them as page text", () => {
  const dom = JSON.stringify({ projection: "viewport-layout", nodes: [
    { tag: "body", text: "" },
    { tag: "div", attributes: { role: "navigation" }, text: "Private field" },
    { tag: "h1", text: "" },
    { tag: "h2", text: "" },
  ] });
  const result = summarizePackCaptureGroup(dom, '{"projection":"viewport-layout","styles":[{}]}');
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(result.summary.viewportRegions, ["Page", "Navigation", "Heading"]);
  assert.deepEqual(result.summary.texts, []);
  assert.equal(result.summary.elementCount, 4);
  assert.deepEqual(summarizePackCaptureGroup(dom, '{"styles":[{}]}'), { ok: false });
});
