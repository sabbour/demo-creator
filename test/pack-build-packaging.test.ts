import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("packaged Pack builds include the esbuild service and platform binaries", () => {
  const manifest = JSON.parse(readFileSync("package.json", "utf8"));
  const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
  const version = manifest.dependencies.esbuild;
  assert.equal(version, "0.28.2");
  assert.equal(manifest.devDependencies.esbuild, undefined);
  assert.equal(lock.packages[""].dependencies.esbuild, version);
  assert.equal(lock.packages[""].devDependencies.esbuild, undefined);
  const esbuild = lock.packages["node_modules/esbuild"];
  assert.equal(esbuild.version, version);
  assert.notEqual(esbuild.dev, true);
  for (const [name, expectedVersion] of Object.entries(esbuild.optionalDependencies)) {
    const binary = lock.packages[`node_modules/${name}`];
    assert.ok(binary, `Missing locked platform package ${name}`);
    assert.equal(binary.version, expectedVersion);
    assert.notEqual(binary.dev, true);
    assert.equal(binary.optional, true);
  }
  assert.equal(esbuild.optionalDependencies["@esbuild/win32-x64"], version);
  assert.ok(manifest.build.asarUnpack.includes("node_modules/esbuild/**/*"));
  assert.ok(manifest.build.asarUnpack.includes("node_modules/@esbuild/**/*"));
  for (const packageName of ["react", "react-dom", "scheduler"]) {
    assert.ok(manifest.build.asarUnpack.includes(`node_modules/${packageName}/**/*`));
  }
});
