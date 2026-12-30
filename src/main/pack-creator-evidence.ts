import { createHash } from "node:crypto";
import {
  packEvidenceReceiptSchemaV1,
  packLimitsV1,
  type PackEvidenceReceiptV1,
} from "../shared/packs.js";
import {
  packEvidenceReviewItemSchemaV1,
  type PackEvidenceReviewItemV1,
} from "../shared/pack-creator-api.js";
import type {
  PackCreatorEvidenceReader,
  PackEvidenceContentV1,
} from "./pack-creator-tools.js";
import type { PackDraftPackageV1, PackStoredEvidenceV1 } from "./pack-store.js";

interface StoredEvidence extends PackEvidenceContentV1 {
  receipt: PackEvidenceReceiptV1;
}

export class PackCreatorEvidenceStore implements PackCreatorEvidenceReader {
  private readonly evidence = new Map<string, StoredEvidence>();
  private readonly receipts = new Map<string, PackEvidenceReceiptV1>();

  reviewItems(selectedIds: readonly string[] = []): PackEvidenceReviewItemV1[] {
    const selected = new Set(selectedIds);
    return [...this.receipts.values()].map((receipt) => {
      const stored = this.evidence.get(receipt.evidenceId);
      const blockers = stored
        ? evidenceModelBlockers(receipt, stored.mimeType, stored.bytes)
        : ["The reference bytes are not available for review.",
            ...evidenceModelBlockers(receipt, "text/plain", new Uint8Array()).filter((message) =>
              message !== "This image reference has an unsupported format.")];
      return packEvidenceReviewItemSchemaV1.parse({
        receipt: structuredClone(receipt),
        selected: selected.has(receipt.evidenceId),
        modelEligible: blockers.length === 0,
        blockers,
        suitability: evidenceSuitability(receipt),
      });
    });
  }

  register(receiptValue: PackEvidenceReceiptV1, content: PackEvidenceContentV1): void {
    const receipt = packEvidenceReceiptSchemaV1.parse(receiptValue);
    if (this.receipts.get(receipt.evidenceId)?.review === "rejected" && receipt.review !== "rejected") {
      throw new Error("A rejected Pack evidence ID cannot be replaced.");
    }
    if (!(content.bytes instanceof Uint8Array) ||
        content.bytes.byteLength !== receipt.byteCount ||
        hash(content.bytes) !== receipt.sha256) {
      throw new Error("Pack evidence bytes do not match their receipt.");
    }
    if (content.licenseBytes && content.licenseBytes.byteLength > packLimitsV1.textBytes) {
      throw new Error("The Pack evidence license exceeds its byte limit.");
    }
    if (content.licenseBytes) decodeUtf8(content.licenseBytes, "The Pack evidence license is not valid UTF-8.");

    const existing = this.evidence.get(receipt.evidenceId);
    const next = copyEvidence(receipt, content);
    if (existing) {
      if (!sameEvidence(existing, next)) throw new Error("A Pack evidence ID cannot be replaced.");
      return;
    }
    this.evidence.set(receipt.evidenceId, next);
    this.receipts.set(receipt.evidenceId, structuredClone(receipt));
  }

  restoreReceipts(receipts: readonly PackEvidenceReceiptV1[]): void {
    for (const value of receipts) {
      const receipt = packEvidenceReceiptSchemaV1.parse(value);
      if (!this.receipts.has(receipt.evidenceId)) {
        this.receipts.set(receipt.evidenceId, structuredClone(receipt));
      }
    }
  }

  restoreDraft(
    draft: PackDraftPackageV1,
    sourceReceipts: readonly PackEvidenceReceiptV1[],
  ): void {
    const files = new Map(draft.files.map((file) => [file.path, file.bytes]));
    const selected = new Map(sourceReceipts.map((receipt) => [receipt.evidenceId, receipt]));
    if (draft.manifest.schemaVersion === 3) return;
    for (const receipt of draft.manifest.references) {
      if (!("filePath" in receipt) || !receipt.filePath) continue;
      const bytes = files.get(receipt.filePath);
      const file = draft.manifest.files.find((entry) => entry.path === receipt.filePath);
      if (!bytes || !file) {
        throw new Error("The saved Pack evidence files are incomplete.");
      }
      const sourceReceipt = selected.get(receipt.evidenceId) ?? receipt;
      const { filePath: _storedPath, rights: _storedRights, ...storedMetadata } = receipt;
      const { filePath: _sourcePath, rights: _sourceRights, ...sourceMetadata } = sourceReceipt;
      if (JSON.stringify(storedMetadata) !== JSON.stringify(sourceMetadata)) {
        throw new Error("The saved Pack evidence receipt changed.");
      }
      this.register(sourceReceipt, {
        bytes,
        mimeType: file.mime,
      });
    }
  }

  restoreEvidence(evidence: readonly PackStoredEvidenceV1[]): void {
    for (const item of evidence) {
      this.register(item.receipt, {
        bytes: item.bytes,
        mimeType: item.mimeType,
        ...(item.licenseBytes ? { licenseBytes: item.licenseBytes } : {}),
      });
    }
  }

  async read(receiptValue: PackEvidenceReceiptV1, signal?: AbortSignal): Promise<PackEvidenceContentV1> {
    if (signal?.aborted) throw new Error("The Pack request was stopped.");
    const receipt = packEvidenceReceiptSchemaV1.parse(receiptValue);
    const stored = this.evidence.get(receipt.evidenceId);
    if (!stored || JSON.stringify(stored.receipt) !== JSON.stringify(receipt)) {
      throw new Error("Pack evidence is not available for this receipt.");
    }
    if (hash(stored.bytes) !== receipt.sha256 || stored.bytes.byteLength !== receipt.byteCount) {
      throw new Error("Pack evidence changed after review.");
    }
    if (signal?.aborted) throw new Error("The Pack request was stopped.");
    return {
      bytes: new Uint8Array(stored.bytes),
      mimeType: stored.mimeType,
      ...(stored.licenseBytes ? { licenseBytes: new Uint8Array(stored.licenseBytes) } : {}),
    };
  }

  peek(receipt: PackEvidenceReceiptV1): PackEvidenceContentV1 | undefined {
    const stored = this.evidence.get(receipt.evidenceId);
    if (!stored || JSON.stringify(stored.receipt) !== JSON.stringify(receipt) ||
        hash(stored.bytes) !== receipt.sha256 || stored.bytes.byteLength !== receipt.byteCount) return undefined;
    return {
      bytes: new Uint8Array(stored.bytes),
      mimeType: stored.mimeType,
      ...(stored.licenseBytes ? { licenseBytes: new Uint8Array(stored.licenseBytes) } : {}),
    };
  }

  remove(evidenceId: string): void {
    this.evidence.delete(evidenceId);
    this.receipts.delete(evidenceId);
  }

  updateReview(evidenceId: string, review: "reviewed" | "rejected"): PackEvidenceReceiptV1 {
    const current = this.receipts.get(evidenceId);
    const stored = this.evidence.get(evidenceId);
    if (!current || (!stored && review === "reviewed")) throw new Error("The Pack capture is not available.");
    const receipt = packEvidenceReceiptSchemaV1.parse({ ...current, review });
    if (stored) this.evidence.set(evidenceId, { ...stored, receipt });
    this.receipts.set(evidenceId, receipt);
    return structuredClone(receipt);
  }

  updateCaptureIdentity(evidenceId: string, identity: PackEvidenceReceiptV1["captureIdentity"]): void {
    const stored = this.evidence.get(evidenceId);
    if (!stored) return;
    const { captureIdentity: _identity, ...receipt } = stored.receipt;
    this.evidence.set(evidenceId, { ...stored, receipt: packEvidenceReceiptSchemaV1.parse({
      ...receipt, ...(identity ? { captureIdentity: identity } : {}),
    }) });
  }

  clear(): void {
    this.evidence.clear();
    this.receipts.clear();
  }
}

function evidenceModelBlockers(receipt: PackEvidenceReceiptV1, mimeType: string, bytes: Uint8Array): string[] {
  const blockers: string[] = [];
  if (receipt.provenance?.kind === "synthetic-browser-fixture") {
    blockers.push("A synthetic browser fixture is not product evidence and cannot be sent to a model.");
  }
  if (receipt.review !== "reviewed") blockers.push("Review this reference before Send.");
  if (receipt.redaction !== "reviewed" && receipt.redaction !== "not-required") {
    blockers.push("Review redaction before Send.");
  }
  if (!receipt.supplyPurposes.includes("model-context")) blockers.push("This reference is not approved for model context.");
  if (receipt.representation === "screenshot" || receipt.representation === "icon") {
    if (!["image/png", "image/jpeg", "image/webp"].includes(mimeType)) {
      blockers.push("This image reference has an unsupported format.");
    }
  } else if (receipt.representation === "font") {
    blockers.push("Font bytes are not supported in Pack model context.");
  } else if (!["dom", "styles", "source", "document"].includes(receipt.representation) ||
      !["text/plain", "application/json"].includes(mimeType)) {
    blockers.push("This reference representation is not supported in Pack model context.");
  } else {
    try {
      new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      blockers.push("This text reference is not valid UTF-8.");
    }
  }
  return blockers;
}

function evidenceSuitability(receipt: PackEvidenceReceiptV1) {
  switch (receipt.representation) {
    case "screenshot":
      return {
        establishes: ["Visible appearance and text."],
        limitations: ["Does not establish hidden states, token values, or action behavior."],
      };
    case "dom":
      return {
        establishes: ["Captured document structure and text."],
        limitations: ["Does not establish pixel fidelity or inaccessible cross-origin content."],
      };
    case "styles":
      return {
        establishes: ["Captured style values."],
        limitations: ["Does not establish rendered fidelity across themes or states."],
      };
    case "icon":
      return {
        establishes: ["The supplied icon bytes."],
        limitations: ["Does not establish the surrounding product layout or behavior."],
      };
    case "font":
      return {
        establishes: ["The supplied font bytes."],
        limitations: ["Does not establish layout or typography in every supported profile."],
      };
    case "source":
      return {
        establishes: ["The supplied source text."],
        limitations: ["The source is not executed and does not establish runtime behavior."],
      };
    case "document":
      return {
        establishes: ["The supplied documented claims."],
        limitations: ["Documentation does not establish the current product behavior."],
      };
  }
}

function hash(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function decodeUtf8(bytes: Uint8Array, message: string): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error(message);
  }
}

function copyEvidence(receipt: PackEvidenceReceiptV1, content: PackEvidenceContentV1): StoredEvidence {
  return {
    receipt: structuredClone(receipt),
    bytes: new Uint8Array(content.bytes),
    mimeType: content.mimeType,
    ...(content.licenseBytes ? { licenseBytes: new Uint8Array(content.licenseBytes) } : {}),
  };
}

function sameEvidence(left: StoredEvidence, right: StoredEvidence): boolean {
  return JSON.stringify(left.receipt) === JSON.stringify(right.receipt) &&
    left.mimeType === right.mimeType &&
    Buffer.from(left.bytes).equals(Buffer.from(right.bytes)) &&
    Buffer.from(left.licenseBytes ?? []).equals(Buffer.from(right.licenseBytes ?? []));
}
