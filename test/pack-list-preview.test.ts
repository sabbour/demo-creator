import assert from "node:assert/strict";
import test from "node:test";
import {
  selectPackIconPreviewAssets,
  type PackIconListPreviewV1,
} from "../src/shared/pack-icon-collection.js";
import { renderPackListPreview } from "../src/renderer/pack-list-preview.js";

test("Pack preview selection prefers the first icon from distinct categories", () => {
  const assets = [
    { assetId: "a1", category: "A" },
    { assetId: "a2", category: "A" },
    { assetId: "b1", category: "B" },
    { assetId: "c1", category: "C" },
    { assetId: "d1", category: "D" },
    { assetId: "a3", category: "A" },
  ];
  assert.deepEqual(
    selectPackIconPreviewAssets(assets).map((asset) => asset.assetId),
    ["a1", "b1", "c1", "d1"],
  );
  assert.deepEqual(
    selectPackIconPreviewAssets(assets.slice(0, 3)).map((asset) => asset.assetId),
    ["a1", "b1", "a2"],
  );
});

test("Pack list preview renders four safe local data images", () => {
  class Element {
    className = "";
    alt = "";
    src = "";
    draggable = true;
    children: Element[] = [];
    attributes = new Map<string, string>();
    append(...children: Element[]) { this.children.push(...children); }
    setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  }
  const previousDocument = globalThis.document;
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: { createElement: () => new Element() },
  });
  try {
    const icons: PackIconListPreviewV1[] = [
      { assetId: "one", name: "One", mime: "image/png", dataBase64: "AA==" },
      { assetId: "two", name: "Two", mime: "image/svg+xml", dataBase64: "PHN2Zz4=" },
    ];
    const preview = renderPackListPreview(icons) as unknown as Element;
    assert.equal(preview.className, "pack-list-thumbnail");
    assert.equal(preview.children.length, 4);
    assert.equal(preview.children[0]?.children[0]?.src, "data:image/png;base64,AA==");
    assert.equal(preview.children[1]?.children[0]?.src, "data:image/svg+xml;base64,PHN2Zz4=");
    assert.equal(preview.children[2]?.children.length, 0);
    assert.equal(preview.children[3]?.children.length, 0);
    assert.equal(renderPackListPreview([
      { ...icons[0]!, mime: "text/html" as PackIconListPreviewV1["mime"] },
    ]), null);
    assert.equal(renderPackListPreview([]), null);
  } finally {
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: previousDocument,
    });
  }
});
