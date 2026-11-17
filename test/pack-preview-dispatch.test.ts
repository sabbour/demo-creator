import assert from "node:assert/strict";
import test from "node:test";
import {
  dispatchPackPreviewHelperV1,
  packPreviewHelperSwitchV1,
} from "../src/main/pack-preview-dispatch.js";

test("the helper switch synchronously loads the packaged CommonJS helper path", () => {
  const helperPath = "C:\\app\\resources\\app.asar.unpacked\\dist\\main\\pack-preview-helper.js";
  let loadedPath: string | undefined;
  assert.equal(dispatchPackPreviewHelperV1(
    ["Demo Creator.exe", "C:\\app\\helper-app", packPreviewHelperSwitchV1],
    helperPath,
    (path) => { loadedPath = path; },
  ), true);
  assert.equal(loadedPath, helperPath);
});

test("normal startup does not load the helper", () => {
  let loaded = false;
  assert.equal(dispatchPackPreviewHelperV1(["Demo Creator.exe"], "helper.js", () => { loaded = true; }), false);
  assert.equal(loaded, false);
});

test("helper load errors propagate to the entry point", () => {
  const error = new Error("Synthetic load failure.");
  assert.throws(() => dispatchPackPreviewHelperV1(
    ["Demo Creator.exe", packPreviewHelperSwitchV1],
    "helper.js",
    () => { throw error; },
  ), (caught) => caught === error);
});
