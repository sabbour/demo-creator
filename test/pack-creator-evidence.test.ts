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

test("rejects license text that is not valid UTF-8", () => {
  const store = new PackCreatorEvidenceStore();
  assert.throws(
    () => store.register(makeReceipt(), {
      bytes: new TextEncoder().encode("Selected evidence only."),
      mimeType: "text/plain",
      licenseBytes: Uint8Array.of(0xff),
    }),
    /valid UTF-8/i,
  );
});

test("missing receipt metadata is reviewable for rejection but not approval", async () => {
  const receipt = { ...makeReceipt(), representation: "screenshot" as const };
  const store = new PackCreatorEvidenceStore();
  store.restoreReceipts([receipt]);
  assert.equal(store.reviewItems([receipt.evidenceId])[0]?.selected, true);
  assert.equal(store.reviewItems()[0]?.modelEligible, false);
  assert.ok(store.reviewItems()[0]?.blockers.includes("The reference bytes are not available for review."));
  assert.throws(() => store.updateReview(receipt.evidenceId, "reviewed"), /not available/u);
  assert.equal(store.updateReview(receipt.evidenceId, "rejected").review, "rejected");
  assert.equal(store.reviewItems()[0]?.receipt.review, "rejected");
  await assert.rejects(store.read(receipt), /not available/u);
  assert.throws(() => store.register(receipt, {
    bytes: new TextEncoder().encode("Selected evidence only."), mimeType: "image/png",
  }), /cannot be replaced/u);
});
