import assert from "node:assert/strict";
import { createPackageWithOptions } from "@electron/asar";
import { buildSync } from "esbuild";
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import {
  createMxcPackPreviewRequestV1,
  createPackBuildWorkerCommandV1,
  quoteWindowsArgument,
} from "../src/main/mxc-pack-preview-isolation.js";

test("packaged worker reaches its entry under MXC without following a junction outside its policy", {
  skip: process.platform !== "win32" || process.env.MXC_NATIVE_TEST_APPROVED !== "1",
  timeout: 90_000,
}, async () => {
  const sdk = await import("@microsoft/mxc-sdk/v1");
  const base = await mkdtemp(path.join(process.cwd(), ".worker-startup-probe-"));
  const staging = path.join(base, "package");
  const archive = path.join(base, "resources", "app.asar");
  const root = `${archive}.unpacked`;
  const main = path.join(root, "dist", "main");
  const worker = path.join(main, "pack-build-worker.js");
  const scratch = path.join(base, "scratch");
  const hostOnly = path.join(base, "host-only");
  const electron = path.join(process.cwd(), "node_modules", "electron", "dist", "electron.exe");
  let processHandle: Awaited<ReturnType<typeof sdk.spawn>> | undefined;
  let safeToRemove = true;
  try {
    await mkdir(path.join(staging, "node_modules"), { recursive: true });
    await mkdir(path.dirname(archive), { recursive: true });
    await mkdir(scratch);
    await mkdir(hostOnly);
    await writeFile(path.join(hostOnly, "canary.cjs"), "module.exports = 'outside';");
    await writeFile(path.join(staging, "package.json"), '{"name":"worker-probe","version":"1.0.0"}');
    await cp(path.join(process.cwd(), "node_modules", "esbuild"), path.join(staging, "node_modules", "esbuild"), { recursive: true });
    await createPackageWithOptions(staging, archive, { unpackDir: "node_modules" });
    await mkdir(main, { recursive: true });
    await mkdir(path.join(root, "node_modules", "@esbuild"), { recursive: true });
    await cp(path.join(process.cwd(), "node_modules", "@esbuild", "win32-x64"),
      path.join(root, "node_modules", "@esbuild", "win32-x64"), { recursive: true });
    await symlink(hostOnly, path.join(root, "outside-link"), "junction");
    assert.equal(await readFile(path.join(root, "outside-link", "canary.cjs"), "utf8"), "module.exports = 'outside';");

    const compiled = buildSync({
      entryPoints: [path.join("src", "main", "pack-build-worker-entry.ts")],
      bundle: true,
      platform: "node",
      format: "cjs",
      target: "node20.19",
      external: ["esbuild"],
      write: false,
    }).outputFiles[0]!.text;
    const marker = "  const requireFromApp = (0, import_node_module.createRequire)(appPackagePath);";
    assert.ok(compiled.includes(marker));
    const canary = JSON.stringify(path.join(root, "outside-link", "canary.cjs"));
    const instrumentation = `
  (async () => {
    try {
      const compiler = requireFromApp("esbuild");
      process.stderr.write("COMPILER:" + compiler.version + "\\n");
      const context = await compiler.context({ stdin: { contents: "export const synthetic = 1", loader: "js" }, bundle: true, write: false });
      try {
        const output = await context.rebuild();
        process.stderr.write("BUILD:" + (output.outputFiles[0].text.includes("synthetic") ? "ok" : "missing") + "\\n");
      } finally { await context.dispose(); compiler.stop(); }
    } catch (error) { process.stderr.write("COMPILER_ERROR:" + (error.code || error.message) + "\\n"); }
  })();
  try { require("node:fs").readFileSync(${canary}); process.stderr.write("READ:allowed\\n"); }
  catch (error) { process.stderr.write("READ:" + error.code + "\\n"); }
  try { require(${canary}); process.stderr.write("JUNCTION:allowed\\n"); }
  catch (error) { process.stderr.write("JUNCTION:" + error.code + "\\n"); }
  process.stderr.write("WORKER_ENTRY_REACHED\\n");`;
    await writeFile(worker, compiled.replace(marker, marker + instrumentation));
    const paths = {
      appRuntimePaths: [root, archive, path.dirname(electron)],
      helperAppDirectory: path.join(root, "dist", "pack-preview-helper-app"),
      helperScriptPath: path.join(main, "pack-preview-helper.js"),
      buildWorkerScriptPath: worker,
      appPackagePath: path.join(archive, "package.json"),
      appRuntimeDirectory: root,
      executablePath: electron,
      tempDirectory: base,
      systemRoot: process.env.SystemRoot ?? process.env.SYSTEMROOT ?? "C:\\Windows",
    };
    const variants = [
      { name: "baseline", command: `${quoteWindowsArgument(electron)} ${quoteWindowsArgument(worker)}` },
      { name: "no-boundary", command: createPackBuildWorkerCommandV1(paths) },
      { name: "main-only", command: `${quoteWindowsArgument(electron)} --preserve-symlinks-main ${quoteWindowsArgument(worker)}` },
      { name: "production", command: createPackBuildWorkerCommandV1(paths) },
    ];
    for (const variant of variants) {
      if (variant.name === "main-only") {
        await cp(path.join("src", "main", "pack-build-worker-package.json"), path.join(main, "package.json"));
      }
      const request = createMxcPackPreviewRequestV1(variant.command, paths, scratch, true);
      request.environment!.ESBUILD_BINARY_PATH = path.join(hostOnly, "untrusted.exe");
      const probe = sdk.probe(request);
      assert.equal(probe.error, undefined);
      assert.notEqual(probe.tier, "appcontainer-dacl");
      assert.notEqual(probe.needsDaclAugmentation, true);
      assert.deepEqual(probe.warnings, []);
      processHandle = await sdk.spawn(request, { telemetry: { enabled: false } });
      safeToRemove = false;
      let stderr = "";
      processHandle.standardError?.on("data", (chunk: Buffer) => { stderr += chunk.toString(); });
      processHandle.standardOutput?.resume();
      processHandle.standardInput?.end();
      const result = await processHandle.wait();
      assert.equal(result.timedOut, false);
      safeToRemove = true;
      await new Promise<void>((resolve) => setTimeout(resolve, 200));
      processHandle.dispose();
      processHandle = undefined;
      if (variant.name === "baseline") {
        assert.equal(result.exitCode, 1);
        assert.match(stderr, /EPERM.*lstat/s);
      } else if (variant.name === "no-boundary") {
        assert.equal(result.exitCode, 1);
        assert.match(stderr, /ERR_INVALID_PACKAGE_CONFIG/);
      } else {
        assert.equal(result.exitCode, 0, stderr);
        assert.match(stderr, /WORKER_ENTRY_REACHED/);
        assert.match(stderr, /READ:(EPERM|EACCES)/);
        assert.match(stderr, /JUNCTION:(MODULE_NOT_FOUND|EPERM|EACCES)/);
        if (variant.name === "main-only") assert.match(stderr, /COMPILER_ERROR:EPERM/);
        else {
          assert.match(stderr, /COMPILER:0\.28\.2/);
          assert.match(stderr, /BUILD:ok/);
        }
      }
    }
    assert.deepEqual(JSON.parse(await readFile(path.join(main, "package.json"), "utf8")), { type: "commonjs" });
  } finally {
    if (processHandle) {
      try {
        processHandle.kill();
        const result = await processHandle.wait();
        safeToRemove = !result.timedOut;
        processHandle.dispose();
      } catch {
        safeToRemove = false;
      }
    }
    if (safeToRemove) await rm(base, { recursive: true, force: true });
  }
});
