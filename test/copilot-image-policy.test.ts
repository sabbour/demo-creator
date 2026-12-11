import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import type { GetAuthStatusResponse, ModelInfo, SessionConfig } from "@github/copilot-sdk";
import { CopilotService, type DraftClient, type DraftSession } from "../src/main/copilot.js";
import { copilotRequestFailedMessage } from "../src/shared/copilot-errors.js";
import type { ResourceBlob } from "../src/shared/resources.js";
import { makeTestDirectory } from "./helpers.js";

const modelId = "synthetic-vision-model";
const imageBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const image: ResourceBlob = {
  type: "blob",
  data: imageBytes.toString("base64"),
  mimeType: "image/png"
};
const requestStory = {
  cues: [{
    id: "cue-1",
    narration: "Describe the selected image.",
    actions: [{ id: "action-1", kind: "click", summary: "Open the feature" }]
  }]
};
const responseStory = {
  cues: [{
    id: "cue-1",
    narration: "Describe the selected image.",
    actions: [{ id: "action-1", kind: "click", summary: "Open the feature", target: null }],
    componentRef: null
  }]
};

function modelInfo(support: unknown, visionLimits?: unknown): ModelInfo {
  return {
    id: modelId,
    name: "Synthetic image model",
    capabilities: {
      supports: { vision: support, reasoningEffort: false, structured_outputs: true },
      limits: {
        max_context_window_tokens: 10000,
        ...(visionLimits === undefined ? {} : { vision: visionLimits })
      }
    }
  } as unknown as ModelInfo;
}

function auth(login = "alice"): GetAuthStatusResponse {
  return {
    isAuthenticated: true,
    authType: "user",
    host: "https://github.com",
    login
  };
}

function activeAccount(selectionId = "image-selection", login = "alice") {
  return {
    kind: "activeAccount",
    account: {
      kind: "github",
      active: true,
      selectionId,
      host: "https://github.com",
      login
    }
  };
}

function requestPrompt(blob: ResourceBlob): string {
  const bytes = Buffer.from(blob.data, "base64");
  return JSON.stringify({
    message: "Use the selected image.",
    editions: [{ editionId: "edition-a", story: requestStory }],
    references: [{
      referenceId: "image-1",
      representation: {
        type: "attachment",
        mimeType: blob.mimeType,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        byteLength: bytes.length
      }
    }]
  });
}

class FakeImageClient implements DraftClient {
  authStatus = auth();
  authQueue: GetAuthStatusResponse[] = [];
  models: ModelInfo[];
  modelQueue: ModelInfo[][] = [];
  activeAccountValue: unknown = activeAccount();
  activeAccountQueue: unknown[] = [];
  sendError: Error | undefined;
  sends: Array<{ prompt: string; attachments: ResourceBlob[] }> = [];

  constructor(models: ModelInfo[]) {
    this.models = models;
  }

  async start(): Promise<void> {}
  async stop(): Promise<Error[]> { return []; }
  async getAuthStatus(): Promise<GetAuthStatusResponse> {
    return this.authQueue.shift() ?? this.authStatus;
  }
  async listModels(): Promise<ModelInfo[]> {
    return this.modelQueue.shift() ?? this.models;
  }

  async createSession(config: SessionConfig): Promise<DraftSession> {
    return {
      getSelectedAgent: async () => config.agent ?? null,
      getActiveAccount: async () => this.activeAccountQueue.shift() ?? this.activeAccountValue,
      sendAndWait: async () => { throw new Error("Image Send must use the byte attachment route."); },
      sendWithAttachments: async (prompt, _schema, attachments) => {
        this.sends.push({ prompt, attachments: structuredClone(attachments) });
        if (this.sendError) throw this.sendError;
        return {
          message: "No changes.",
          editions: [{ editionId: "edition-a", story: responseStory }]
        };
      },
      abort: async () => {},
      disconnect: async () => {}
    };
  }
}

async function readyService(models: ModelInfo[]) {
  const directory = (await makeTestDirectory(undefined, "copilot-image-policy-")).path;
  await mkdir(directory, { recursive: true });
  const client = new FakeImageClient(models);
  const service = new CopilotService(directory, () => client);
  assert.equal((await service.check()).ready, true);
  return {
    client,
    service,
    cleanup: async () => {
      await service.stop();
      await rm(directory, { recursive: true, force: true });
    }
  };
}

test("reported image limits enforce MIME and count without treating size as bytes", async () => {
  const fixture = await readyService([modelInfo(true, {
    supported_media_types: ["image/png"],
    max_prompt_images: 2,
    max_prompt_image_size: 1
  })]);
  try {
    const vision = fixture.service.getModelChoice(modelId)?.vision;
    assert.equal(vision?.support, "supported");
    assert.deepEqual(vision?.mediaTypes, ["image/png"]);
    assert.equal(vision?.maxImages, 2);
    assert.equal(vision?.maxPromptImageSize, 1);
    assert.doesNotThrow(() => fixture.service.assertImageAttachments(modelId, [image, image]));
    assert.throws(() => fixture.service.assertImageAttachments(modelId, [image, image, image]),
      /maximum of 2 images/);
    assert.throws(() => fixture.service.assertImageAttachments(modelId, [{ ...image, mimeType: "image/jpeg" }]),
      /does not report support for this image format/);

    await fixture.service.generateChatBatch(requestPrompt(image), modelId, undefined, [image]);
    assert.deepEqual(fixture.client.sends[0]?.attachments, [image]);
    assert.deepEqual(Buffer.from(fixture.client.sends[0]!.attachments[0]!.data, "base64"), imageBytes);
  } finally {
    await fixture.cleanup();
  }
});

test("missing optional limits stay unreported and invalid vision metadata blocks images", async () => {
  const cases: Array<{
    label: string;
    support: unknown;
    limits?: unknown;
    expectedSupport: string;
    mediaTypes?: string[];
    maxImages?: number;
    maxPromptImageSize?: number;
    malformedLimits?: boolean;
    acceptedCount?: number;
    extraCount?: number;
    unsupportedMime?: string;
  }> = [
    { label: "optional limits missing", support: true, expectedSupport: "supported", acceptedCount: 3 },
    { label: "MIME only", support: true, limits: { supported_media_types: ["image/png"] },
      expectedSupport: "supported", mediaTypes: ["image/png"], acceptedCount: 3, unsupportedMime: "image/jpeg" },
    { label: "count only", support: true, limits: { max_prompt_images: 2 },
      expectedSupport: "supported", maxImages: 2, acceptedCount: 2, extraCount: 3 },
    { label: "size only", support: true, limits: { max_prompt_image_size: 1 },
      expectedSupport: "supported", maxPromptImageSize: 1, acceptedCount: 3 },
    { label: "empty MIME list", support: true, limits: { supported_media_types: [] },
      expectedSupport: "supported", mediaTypes: [] },
    { label: "vision false", support: false, expectedSupport: "unsupported" },
    { label: "vision unknown", support: undefined, expectedSupport: "unknown" },
    { label: "vision malformed", support: "true", expectedSupport: "malformed" },
    { label: "malformed MIME list", support: true, limits: { supported_media_types: [" "] },
      expectedSupport: "supported", malformedLimits: true },
    { label: "malformed count", support: true, limits: { max_prompt_images: 0 },
      expectedSupport: "supported", malformedLimits: true },
    { label: "malformed size", support: true, limits: { max_prompt_image_size: 1.5 },
      expectedSupport: "supported", malformedLimits: true },
    { label: "malformed limits object", support: true, limits: "invalid",
      expectedSupport: "supported", malformedLimits: true }
  ];

  for (const item of cases) {
    const fixture = await readyService([modelInfo(item.support, item.limits)]);
    try {
      const vision = fixture.service.getModelChoice(modelId)?.vision;
      assert.equal(vision?.support, item.expectedSupport, item.label);
      assert.deepEqual(vision?.mediaTypes, item.mediaTypes, item.label);
      assert.equal(vision?.maxImages, item.maxImages, item.label);
      assert.equal(vision?.maxPromptImageSize, item.maxPromptImageSize, item.label);
      assert.equal(vision?.limitsMalformed, item.malformedLimits ?? false, item.label);
      const acceptedCount = item.acceptedCount;
      if (acceptedCount !== undefined) {
        assert.doesNotThrow(() => fixture.service.assertImageAttachments(
          modelId, Array.from({ length: acceptedCount }, () => image)), item.label);
        const extraCount = item.extraCount;
        if (extraCount !== undefined) {
          assert.throws(() => fixture.service.assertImageAttachments(
            modelId, Array.from({ length: extraCount }, () => image)), /maximum of/);
        }
        const unsupportedMime = item.unsupportedMime;
        if (unsupportedMime !== undefined) {
          assert.throws(() => fixture.service.assertImageAttachments(
            modelId, [{ ...image, mimeType: unsupportedMime }]), /does not report support/);
        }
      } else {
        assert.throws(() => fixture.service.assertImageAttachments(modelId, [image]), /No image was sent/, item.label);
        assert.equal(fixture.client.sends.length, 0, item.label);
      }
    } finally {
      await fixture.cleanup();
    }
  }
});

test("image Send rechecks account, model, and review state before transport", async () => {
  const fixture = await readyService([modelInfo(true)]);
  const prompt = requestPrompt(image);
  const review = {
    projectVersion: "project-version-1",
    sourceSha256: createHash("sha256").update(imageBytes).digest("hex"),
    annotationRevision: "reviewed-revision-1",
    renderedSha256: createHash("sha256").update(imageBytes).digest("hex")
  };
  const reviewedSnapshot = structuredClone(review);
  try {
    fixture.client.authQueue = [auth("alice"), auth("bob")];
    await assert.rejects(
      fixture.service.generateChatBatch(prompt, modelId, undefined, [image], async () => {
        assert.deepEqual(review, reviewedSnapshot);
      }),
      /account or selected model changed/
    );
    assert.equal(fixture.client.sends.length, 0);

    fixture.client.authQueue = [];
    fixture.client.modelQueue = [[modelInfo(false)]];
    await assert.rejects(
      fixture.service.generateChatBatch(prompt, modelId, undefined, [image]),
      /does not report vision support/
    );
    assert.equal(fixture.client.sends.length, 0);

    fixture.client.modelQueue = [[modelInfo(true)]];
    await assert.rejects(
      fixture.service.generateChatBatch(prompt, modelId, undefined, [image], async () => {
        assert.deepEqual(review, reviewedSnapshot);
        throw new Error("The reviewed image changed before Send.");
      }),
      /changed before Send/
    );
    assert.equal(fixture.client.sends.length, 0);
    assert.deepEqual(review, reviewedSnapshot);
  } finally {
    await fixture.cleanup();
  }
});

test("a server rejection preserves the exact image request and does not retry", async () => {
  const fixture = await readyService([modelInfo(true)]);
  fixture.client.sendError = new Error("HTTP 413: server rejected the image request.");
  try {
    await assert.rejects(
      fixture.service.generateChatBatch(requestPrompt(image), modelId, undefined, [image]),
      (error: unknown) => {
        assert.equal((error as Error).message, copilotRequestFailedMessage);
        return true;
      }
    );
    assert.equal(fixture.client.sends.length, 1);
    assert.deepEqual(fixture.client.sends[0]?.attachments, [image]);
    assert.deepEqual(Buffer.from(fixture.client.sends[0]!.attachments[0]!.data, "base64"), imageBytes);
    assert.equal(fixture.service.getModelChoice(modelId)?.id, modelId);
  } finally {
    await fixture.cleanup();
  }
});
