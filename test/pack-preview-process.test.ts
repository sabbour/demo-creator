import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import {
  encodePackPreviewProcessFrame,
  PackPreviewProcessDecoderV1,
  packPreviewProcessLimitsV1,
} from "../src/shared/pack-preview-process.js";
import type { PackPreviewBindingV1 } from "../src/shared/pack-runtime.js";
import { packRuntimeProfileV1, type PackBuildResultV1, type PackComponentV1 } from "../src/shared/packs.js";
import { runPackPreviewSessionV1 } from "../src/main/pack-preview-session.js";
import type { PackPreviewRendererHostOpenV1 } from "../src/main/pack-preview-renderer-host.js";

const binding: PackPreviewBindingV1 = {
  workspaceId: "workspace-main",
  workspaceRevision: 2,
  requestId: "request-main",
  candidateId: "candidate-main",
  candidateRevision: 1,
  candidateHash: "a".repeat(64),
  buildHash: "b".repeat(64),
  epoch: 2,
};

function hash(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function helperInput() {
  const component = {
    componentId: "overview",
    name: "Overview",
    sourceEntry: "src/Overview.tsx",
    stylePaths: [],
    fixtureSchema: { type: "object", properties: {}, required: [], additionalProperties: false },
    stateSchema: { type: "object", properties: {}, required: [], additionalProperties: false },
    initialState: {},
    testFixtures: [],
    controls: [],
    targets: ["overview-root"],
    supportedStates: [{ stateId: "default", values: {} }],
    dependencies: { shells: [], tokens: [], themes: [], layouts: [], icons: [] },
    evidenceIds: [],
    assetIds: [],
  } as PackComponentV1;
  const binding: PackPreviewBindingV1 = {
    workspaceId: "workspace-main",
    workspaceRevision: 2,
    requestId: "request-main",
    candidateId: "candidate-main",
    candidateRevision: 1,
    candidateHash: "a".repeat(64),
    buildHash: "b".repeat(64),
    epoch: 2,
  };
  const outputBytes = new TextEncoder().encode("export default function Preview() {};");
  const outputHash = hash(outputBytes);
  const buildBinding = {
    candidateId: binding.candidateId,
    candidateRevision: binding.candidateRevision,
    candidateHash: binding.candidateHash,
    sourceHash: "c".repeat(64),
    styleHash: "d".repeat(64),
    assetHash: "e".repeat(64),
    runtimeManifestHash: "f".repeat(64),
  };
  const outputs = [{
    path: "build/overview.js",
    role: "built-js" as const,
    mime: "text/javascript" as const,
    byteCount: outputBytes.byteLength,
    sha256: outputHash,
  }];
  const buildHash = hash(new TextEncoder().encode(JSON.stringify([
    buildBinding,
    outputs.map((output) => [output.path, output.byteCount, output.sha256]),
  ])));
  binding.buildHash = buildHash;
  const build: PackBuildResultV1 = {
    schemaVersion: 1,
    status: "succeeded",
    binding: buildBinding,
    runtime: packRuntimeProfileV1,
    options: {
      platform: "browser",
      format: "esm",
      target: "chrome132",
      jsx: "automatic",
      production: true,
      splitting: false,
    },
    diagnostics: [],
    outputs,
    buildHash,
  };
  return {
    binding,
    component,
    profile: { profileId: "desktop-light", width: 1280, height: 800, dpr: 1, uiScale: 100, theme: "light" },
    build,
    outputBytes,
    snapshot: { schemaVersion: 1 as const, componentId: "overview", fixture: {}, state: {}, assets: [] },
  };
}

test("process framing accepts split frames and keeps binary resource chunks intact", () => {
  const payload = new Uint8Array(packPreviewProcessLimitsV1.resourceChunkBytes);
  payload.fill(31);
  const frame = encodePackPreviewProcessFrame({
    schemaVersion: 1,
    binding,
    kind: "resource-chunk",
    resourceId: "resource-1",
    offset: 0,
    byteLength: payload.byteLength,
    sha256: hash(payload),
  }, payload);
  const decoder = new PackPreviewProcessDecoderV1();
  assert.deepEqual(decoder.push(frame.slice(0, 3)), []);
  assert.deepEqual(decoder.push(frame.slice(3, 73)), []);
  const decoded = decoder.push(frame.slice(73));
  decoder.finish();
  assert.equal(decoded.length, 1);
  assert.equal(decoded[0]?.header.kind, "resource-chunk");
  assert.deepEqual(decoded[0]?.payload, payload);
});

test("process framing rejects oversized lengths before decoding a body", () => {
  const prefix = new Uint8Array(8);
  new DataView(prefix.buffer).setUint32(0, packPreviewProcessLimitsV1.frameBytes + 1);
  new DataView(prefix.buffer).setUint32(4, 0);
  const decoder = new PackPreviewProcessDecoderV1();
  assert.throws(() => decoder.push(prefix), /length/i);
});

test("process framing rejects mismatched binary size and chunk hash", () => {
  const payload = Uint8Array.of(1, 2, 3);
  assert.throws(() => encodePackPreviewProcessFrame({
    schemaVersion: 1,
    binding,
    kind: "resource-chunk",
    resourceId: "resource-1",
    offset: 0,
    byteLength: 4,
    sha256: hash(payload),
  }, payload), /chunk/i);
});

test("process framing rejects partial pipe data at end of stream", () => {
  const decoder = new PackPreviewProcessDecoderV1();
  decoder.push(Uint8Array.of(0, 0));
  assert.throws(() => decoder.finish(), /mid-frame/i);
});

test("private helper verifies the full resource hash and component owner before opening", async () => {
  const input = helperInput();
  const frames = [
    encodePackPreviewProcessFrame({
      schemaVersion: 1,
      binding: input.binding,
      kind: "resource-start",
      resourceId: "resource-output",
      resourceKind: "output",
      ownerId: "overview",
      path: "build/overview.js",
      mimeType: "text/javascript",
      sha256: hash(input.outputBytes),
      byteLength: input.outputBytes.byteLength,
    }),
    encodePackPreviewProcessFrame({
      schemaVersion: 1,
      binding: input.binding,
      kind: "resource-chunk",
      resourceId: "resource-output",
      offset: 0,
      byteLength: input.outputBytes.byteLength,
      sha256: hash(input.outputBytes),
    }, input.outputBytes),
    encodePackPreviewProcessFrame({
      schemaVersion: 1,
      binding: input.binding,
      kind: "resource-end",
      resourceId: "resource-output",
    }),
    encodePackPreviewProcessFrame({
      schemaVersion: 1,
      binding: input.binding,
      kind: "open",
      component: input.component,
      profile: input.profile,
      build: input.build,
      entryPath: "build/overview.js",
      snapshot: input.snapshot,
    }),
  ];
  const stream = new Uint8Array(frames.reduce((sum, frame) => sum + frame.byteLength, 0));
  let offset = 0;
  for (const frame of frames) {
    stream.set(frame, offset);
    offset += frame.byteLength;
  }
  let readCount = 0;
  let opened: PackPreviewRendererHostOpenV1 | undefined;
  let closed = 0;
  await runPackPreviewSessionV1({
    async read() {
      return readCount++ === 0 ? stream : null;
    },
    async write() { throw new Error("No events expected in this fixture."); },
    async close() {},
  }, {
    create() {
      return {
        async open(value) {
          opened = {
            ...value,
            resources: value.resources.map((resource) => ({ ...resource, bytes: new Uint8Array(resource.bytes) })),
          };
          return {
            binding: value.binding,
            send() {},
            setLayout() {},
            async close() { closed += 1; },
          };
        },
      };
    },
  }, new AbortController().signal);
  assert.equal(opened?.component.componentId, "overview");
  assert.deepEqual(opened?.resources[0]?.bytes, input.outputBytes);
  assert.equal(closed, 1);
});

test("private helper rejects a resource whose transferred bytes do not match its inventory hash", async () => {
  const input = helperInput();
  const frames = [
    encodePackPreviewProcessFrame({
      schemaVersion: 1,
      binding: input.binding,
      kind: "resource-start",
      resourceId: "resource-output",
      resourceKind: "output",
      ownerId: "overview",
      path: "build/overview.js",
      mimeType: "text/javascript",
      sha256: "0".repeat(64),
      byteLength: input.outputBytes.byteLength,
    }),
    encodePackPreviewProcessFrame({
      schemaVersion: 1,
      binding: input.binding,
      kind: "resource-chunk",
      resourceId: "resource-output",
      offset: 0,
      byteLength: input.outputBytes.byteLength,
      sha256: hash(input.outputBytes),
    }, input.outputBytes),
    encodePackPreviewProcessFrame({
      schemaVersion: 1,
      binding: input.binding,
      kind: "resource-end",
      resourceId: "resource-output",
    }),
  ];
  const stream = new Uint8Array(frames.reduce((sum, frame) => sum + frame.byteLength, 0));
  let offset = 0;
  for (const frame of frames) {
    stream.set(frame, offset);
    offset += frame.byteLength;
  }
  let readCount = 0;
  let openCount = 0;
  await assert.rejects(runPackPreviewSessionV1({
    async read() { return readCount++ === 0 ? stream : null; },
    async write() { throw new Error("No events expected in this fixture."); },
    async close() {},
  }, {
    create() {
      return {
        async open() {
          openCount += 1;
          throw new Error("The invalid inventory must not open.");
        },
      };
    },
  }, new AbortController().signal), /resource hash or length/i);
  assert.equal(openCount, 0);
});
