import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import {
  ARCHIVE_OUTPUT_READ_CONCURRENCY,
  readArchiveOutputs,
} from "../src/main/file-download-sandbox.js";

test("readArchiveOutputs keeps open files bounded for a full icon repository", async () => {
  const manifest = Array.from({ length: 21_903 }, (_, index) => ({
    path: `assets/icon-${index}.svg`,
    file: `output-${index}.bin`,
    sizeBytes: (index % 7) + 1,
  }));
  let open = 0;
  let maxOpen = 0;
  const outputs = await readArchiveOutputs("scratch", manifest, async (filePath) => {
    open += 1;
    maxOpen = Math.max(maxOpen, open);
    await new Promise((resolve) => setImmediate(resolve));
    open -= 1;
    const index = Number(/output-(\d+)\.bin$/.exec(filePath)![1]);
    assert.equal(filePath, path.join("scratch", `output-${index}.bin`));
    return new Uint8Array((index % 7) + 1);
  });

  assert.ok(maxOpen <= ARCHIVE_OUTPUT_READ_CONCURRENCY, `opened ${maxOpen} files at once`);
  assert.equal(outputs.length, manifest.length);
  assert.equal(outputs[0]!.path, "assets/icon-0.svg");
  assert.equal(outputs[21_902]!.path, "assets/icon-21902.svg");
  assert.equal(outputs[21_902]!.bytes.byteLength, (21_902 % 7) + 1);
});

test("readArchiveOutputs rejects an output whose size does not match the manifest", async () => {
  await assert.rejects(
    readArchiveOutputs("scratch", [{ path: "a.svg", file: "output-0.bin", sizeBytes: 5 }], async () => new Uint8Array(4)),
    /The archive sandbox output size is invalid\./,
  );
});
