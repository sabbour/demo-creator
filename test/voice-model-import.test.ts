import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import type { BrowserWindow } from "electron";
import { foundryDictationModel } from "../src/shared/voice.js";
import { importVoiceModel } from "../src/main/voice-model-import.js";
import { VoiceModelInstaller } from "../src/main/voice-model-installer.js";

import { makeTestDirectory } from "./helpers.js";
const Zip = require("adm-zip") as new () => {
  addFile(name: string, value: Buffer): void;
  toBuffer(): Buffer;
};
const variant = `${foundryDictationModel}-generic-cpu`;

async function fixture() {
  const root = (await makeTestDirectory(undefined, "voice-work-import-")).path;
  const input = path.join(root, "input");
  const cache = path.join(root, "cache");
  await mkdir(input, { recursive: true });
  return { root, input, cache, cleanup: () => rm(root, { recursive: true, force: true }) };
}

function preparedZip(modelBytes: Buffer | string = "onnx model"): Buffer {
  const inner = new Zip();
  inner.addFile("v3/inference_model.json", Buffer.from(JSON.stringify({ Name: `${variant}:3` })));
  inner.addFile("v3/genai_config.json", Buffer.from('{"model":"test"}'));
  inner.addFile("v3/model.onnx", Buffer.from(modelBytes));
  const outer = new Zip();
  outer.addFile("Package.zip", inner.toBuffer());
  return outer.toBuffer();
}

async function makeOci(root: string, corrupt = false, unsafePath = false): Promise<void> {
  const blobRoot = path.join(root, "blobs", "sha256");
  await mkdir(blobRoot, { recursive: true });
  const blob = async (value: string) => {
    const bytes = Buffer.from(value);
    const hash = createHash("sha256").update(bytes).digest("hex");
    await writeFile(path.join(blobRoot, hash), bytes);
    return `sha256:${hash}`;
  };
  const configDigest = await blob('{"model":"test"}');
  const modelDigest = await blob("onnx model");
  const manifest = JSON.stringify({ layers: [
    { digest: configDigest, annotations: { "org.opencontainers.image.title": "v3/genai_config.json" } },
    { digest: modelDigest, annotations: {
      "org.opencontainers.image.title": unsafePath ? "v3/../../../escaped.onnx" : "v3/model.onnx"
    } }
  ] });
  const manifestDigest = await blob(manifest);
  if (corrupt) await writeFile(path.join(blobRoot, modelDigest.slice(7)), "bad model");
  await writeFile(path.join(root, "oci-layout"), '{"imageLayoutVersion":"1.0.0"}');
  await writeFile(path.join(root, "index.json"), JSON.stringify({ manifests: [{ digest: manifestDigest }] }));
}

test("local ZIP and OCI packages install the selected model in the Foundry cache", async () => {
  const { root, input, cache, cleanup } = await fixture();
  try {
    const zip = path.join(input, "model.zip");
    await writeFile(zip, preparedZip());
    assert.equal(await importVoiceModel(zip, cache, new AbortController().signal), 3);
    const target = path.join(cache, "Microsoft", `${variant}-3`, "v3");
    assert.equal(await readFile(path.join(target, "model.onnx"), "utf8"), "onnx model");
    assert.deepEqual(JSON.parse(await readFile(path.join(target, "inference_model.json"), "utf8")), {
      Name: `${variant}:3`, PromptTemplate: null
    });
    await writeFile(path.join(target, "user-note.txt"), "keep this file");

    const conflictingZip = path.join(input, "conflicting.zip");
    await writeFile(conflictingZip, preparedZip("replacement model"));
    assert.equal(await importVoiceModel(conflictingZip, cache, new AbortController().signal), 3);
    assert.equal(await readFile(path.join(target, "model.onnx"), "utf8"), "onnx model");
    assert.equal(await readFile(path.join(target, "user-note.txt"), "utf8"), "keep this file");

    const oci = path.join(input, "oci");
    await makeOci(oci);
    const ociCache = path.join(root, "oci-cache");
    assert.equal(await importVoiceModel(oci, ociCache, new AbortController().signal), 3);
    assert.equal(await readFile(path.join(ociCache, "Microsoft", `${variant}-3`, "v3", "model.onnx"), "utf8"), "onnx model");
    assert.deepEqual((await readdir(path.join(cache, "Microsoft"))).filter((name) => name.startsWith(".")), []);
  } finally {
    await cleanup();
  }
});

test("a cached version without Foundry metadata is rejected without changing its files", async () => {
  const { input, cache, cleanup } = await fixture();
  try {
    const target = path.join(cache, "Microsoft", `${variant}-3`);
    const version = path.join(target, "v3");
    const existing = new Map([
      ["genai_config.json", Buffer.from('{"model":"existing"}')],
      ["model.onnx", Buffer.from("existing ONNX bytes")],
      ["author-note.txt", Buffer.from("keep this file")]
    ]);
    await mkdir(version, { recursive: true });
    for (const [name, bytes] of existing) await writeFile(path.join(version, name), bytes);
    const zip = path.join(input, "model.zip");
    await writeFile(zip, preparedZip("replacement model"));

    await assert.rejects(
      importVoiceModel(zip, cache, new AbortController().signal),
      /model path.*already exists/i
    );
    assert.deepEqual((await readdir(version)).sort(), [...existing.keys()].sort());
    for (const [name, bytes] of existing) {
      assert.ok((await readFile(path.join(version, name))).equals(bytes), `${name} changed`);
    }
    assert.deepEqual(await readdir(target), ["v3"]);
  } finally {
    await cleanup();
  }
});

test("competing imports publish one complete model version", async () => {
  const { input, cache, cleanup } = await fixture();
  try {
    const first = Buffer.alloc(1024 * 1024, 0x41);
    const second = Buffer.alloc(1024 * 1024, 0x42);
    const firstZip = path.join(input, "first.zip");
    const secondZip = path.join(input, "second.zip");
    await Promise.all([
      writeFile(firstZip, preparedZip(first)),
      writeFile(secondZip, preparedZip(second))
    ]);

    assert.deepEqual(await Promise.all([
      importVoiceModel(firstZip, cache, new AbortController().signal),
      importVoiceModel(secondZip, cache, new AbortController().signal)
    ]), [3, 3]);
    const installed = await readFile(path.join(cache, "Microsoft", `${variant}-3`, "v3", "model.onnx"));
    assert.ok(installed.equals(first) || installed.equals(second));
    assert.deepEqual((await readdir(path.join(cache, "Microsoft"))).filter((name) => name.startsWith(".")), []);
  } finally {
    await cleanup();
  }
});

test("an in-progress Foundry download is preserved when a package import targets its version", async () => {
  const { input, cache, cleanup } = await fixture();
  try {
    const target = path.join(cache, "Microsoft", `${variant}-3`);
    await mkdir(path.join(target, "v3"), { recursive: true });
    await writeFile(path.join(target, "v3", "inference_model.json"), JSON.stringify({ Name: `${variant}:3` }));
    await writeFile(path.join(target, "v3", "genai_config.json"), '{"model":"test"}');
    await writeFile(path.join(target, "v3", "model.onnx"), "existing model data");
    await writeFile(path.join(target, ".download.lock"), "active SDK lock");
    await writeFile(path.join(target, "download.tmp"), "");
    const zip = path.join(input, "model.zip");
    await writeFile(zip, preparedZip("replacement model"));

    await assert.rejects(importVoiceModel(zip, cache, new AbortController().signal), /Foundry download/);
    assert.equal(await readFile(path.join(target, ".download.lock"), "utf8"), "active SDK lock");
    assert.equal(await readFile(path.join(target, "download.tmp"), "utf8"), "");
    assert.equal(await readFile(path.join(target, "v3", "model.onnx"), "utf8"), "existing model data");
  } finally {
    await cleanup();
  }
});

test("publication does not replace an SDK target created after the final cache check", async (t) => {
  const { input, cache, cleanup } = await fixture();
  try {
    const target = path.join(cache, "Microsoft", `${variant}-3`);
    const zip = path.join(input, "model.zip");
    const sdkFiles = new Map([
      ["sdk-partial.bin", Buffer.from("SDK-owned bytes")],
      [".download.lock", Buffer.from("active lock")],
      ["download.tmp", Buffer.alloc(0)]
    ]);
    await writeFile(zip, preparedZip());
    const originalRename = fs.promises.rename;
    t.mock.method(fs.promises, "rename", (async (source, destination) => {
      if (destination === target) {
        await mkdir(target);
        for (const [name, bytes] of sdkFiles) await writeFile(path.join(target, name), bytes);
      }
      return originalRename(source, destination);
    }) as typeof originalRename);
    syncBuiltinESMExports();

    await assert.rejects(
      importVoiceModel(zip, cache, new AbortController().signal),
      /Foundry download/
    );
    assert.deepEqual((await readdir(target)).sort(), [...sdkFiles.keys()].sort());
    for (const [name, bytes] of sdkFiles) {
      assert.ok((await readFile(path.join(target, name))).equals(bytes), `${name} changed`);
    }
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
    await cleanup();
  }
});

test("ZIP and OCI paths cannot escape the installation folder", async () => {
  const { input, cache, cleanup } = await fixture();
  try {
    const installed = path.join(input, "model.zip");
    await writeFile(installed, preparedZip());
    await importVoiceModel(installed, cache, new AbortController().signal);
    const target = path.join(cache, "Microsoft", `${variant}-3`, "v3", "model.onnx");

    const archive = new Zip();
    archive.addFile("__/__/escaped.onnx", Buffer.from("outside"));
    const bytes = archive.toBuffer();
    const safeName = Buffer.from("__/__/escaped.onnx");
    const unsafeName = Buffer.from("../../escaped.onnx");
    let replaced = 0;
    for (let index = 0; (index = bytes.indexOf(safeName, index)) !== -1; index += safeName.length) {
      unsafeName.copy(bytes, index);
      replaced += 1;
    }
    assert.equal(replaced, 2);
    const zip = path.join(input, "unsafe.zip");
    await writeFile(zip, bytes);
    await assert.rejects(importVoiceModel(zip, cache, new AbortController().signal), /invalid.*path/i);

    const oci = path.join(input, "unsafe-oci");
    await makeOci(oci, false, true);
    await assert.rejects(importVoiceModel(oci, cache, new AbortController().signal), /invalid.*path/i);
    await assert.rejects(readFile(path.join(cache, "escaped.onnx")), { code: "ENOENT" });
    assert.equal(await readFile(target, "utf8"), "onnx model");
  } finally {
    await cleanup();
  }
});

test("a corrupt OCI package and cancelled selection preserve an installed model", async () => {
  const { input, cache, cleanup } = await fixture();
  try {
    const zip = path.join(input, "model.zip");
    await writeFile(zip, preparedZip());
    await importVoiceModel(zip, cache, new AbortController().signal);
    const target = path.join(cache, "Microsoft", `${variant}-3`, "v3", "model.onnx");
    const oci = path.join(input, "bad-oci");
    await makeOci(oci, true);
    await assert.rejects(importVoiceModel(oci, cache, new AbortController().signal), /checksum/);
    assert.equal(await readFile(target, "utf8"), "onnx model");

    let choose!: (source: string | null) => void;
    const selection = new Promise<string | null>((resolve) => { choose = resolve; });
    const installer = new VoiceModelInstaller(cache, () => false, () => selection);
    const installing = installer.install({} as BrowserWindow, "owner-a", "zip");
    assert.equal(installer.busy, true);
    await installer.cancel("other-owner");
    assert.equal(installer.busy, true);
    const cancelling = installer.cancel("owner-a");
    choose(zip);
    assert.deepEqual(await installing, { kind: "cancelled" });
    await cancelling;
    assert.equal(installer.busy, false);
    assert.equal(await readFile(target, "utf8"), "onnx model");
  } finally {
    await cleanup();
  }
});

test("installation retires the warm worker after selection and keeps it warm on dismissal", async () => {
  const { input, cache, cleanup } = await fixture();
  try {
    const zip = path.join(input, "model.zip");
    await writeFile(zip, preparedZip());
    const steps: string[] = [];
    const dismissed = new VoiceModelInstaller(
      cache,
      () => false,
      async () => { steps.push("dismissed"); return null; },
      async () => { steps.push("retire"); return true; },
      () => steps.push("release")
    );
    assert.deepEqual(await dismissed.install({} as BrowserWindow, "owner-a", "zip"), { kind: "cancelled" });
    assert.deepEqual(steps, ["dismissed"]);

    const installer = new VoiceModelInstaller(
      cache,
      () => false,
      async () => { steps.push("selected"); return zip; },
      async () => { steps.push("retire"); return true; },
      () => steps.push("release")
    );
    assert.deepEqual(await installer.install({} as BrowserWindow, "owner-a", "zip"), {
      kind: "installed", version: 3
    });
    assert.deepEqual(steps, ["dismissed", "selected", "retire", "release"]);
  } finally {
    await cleanup();
  }
});
