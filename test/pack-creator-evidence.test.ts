import assert from "node:assert/strict";
import test from "node:test";
import { PackCreatorEvidenceStore } from "../src/main/pack-creator-evidence.js";
import { makeReceipt, sha256 } from "./pack-creator-fixtures.js";

test("stores and returns only receipt-matched evidence bytes", async () => {
  const receipt = makeReceipt();
  const bytes = new TextEncoder().encode("Selected evidence only.");
  const licenseBytes = new TextEncoder().encode("Fixture license text.");
  const store = new PackCreatorEvidenceStore();
  store.register(receipt, { bytes, mimeType: "text/plain", licenseBytes });

  bytes[0] = 0;
  licenseBytes[0] = 0;
  const loaded = await store.read(receipt);
  assert.equal(new TextDecoder().decode(loaded.bytes), "Selected evidence only.");
  assert.equal(new TextDecoder().decode(loaded.licenseBytes), "Fixture license text.");
});

test("rejects mismatched bytes, replaced receipts, and cancelled reads", async () => {
  const receipt = makeReceipt();
  const bytes = new TextEncoder().encode("Selected evidence only.");
  const store = new PackCreatorEvidenceStore();

  assert.throws(
    () => store.register(receipt, { bytes: new TextEncoder().encode("different"), mimeType: "text/plain" }),
    /do not match/i,
  );
  store.register(receipt, {
    bytes,
    mimeType: "text/plain",
    licenseBytes: new TextEncoder().encode("Fixture license text."),
  });
  assert.throws(() => store.register(
    { ...receipt, sha256: sha256(new TextEncoder().encode("different")) },
    { bytes, mimeType: "text/plain", licenseBytes: new TextEncoder().encode("Fixture license text.") },
  ));
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(store.read(receipt, controller.signal), /stopped/i);
});

test("requires valid bounded UTF-8 license text for reviewed evidence", () => {
  const store = new PackCreatorEvidenceStore();
  assert.throws(
    () => store.register(makeReceipt(), {
      bytes: new TextEncoder().encode("Selected evidence only."),
      mimeType: "text/plain",
      licenseBytes: Uint8Array.of(0xff),
    }),
    /valid UTF-8/i,
  );
  assert.throws(
    () => store.register(makeReceipt(), {
      bytes: new TextEncoder().encode("Selected evidence only."),
      mimeType: "text/plain",
    }),
    /license text/i,
  );
});
