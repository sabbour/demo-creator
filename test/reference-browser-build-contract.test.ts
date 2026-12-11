import assert from "node:assert/strict";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import path from "node:path";
import test from "node:test";
import { makeTestDirectory } from "./helpers.js";

test("build stages and unpacks the browser addon at its fixed loader path", async () => {
  const build = await readFile("scripts/build.mjs", "utf8");
  const sdk = await readFile("scripts/webview2-sdk.mjs", "utf8");
  const manifest = JSON.parse(await readFile("package.json", "utf8"));
  const lock = JSON.parse(await readFile("package-lock.json", "utf8"));
  const spikeLock = JSON.parse(await readFile("spikes/webview2-host/package-lock.json", "utf8"));
  const gyp = await readFile("native/webview2-host/binding.gyp", "utf8");
  const controller = await readFile("src/main/reference-browser.ts", "utf8");
  assert.match(build, /"native", "webview2-host"/);
  assert.match(build, /"Release", "webview2_host\.node"/);
  assert.match(build, /nativeOutput, "webview2_host\.node"/);
  assert.ok(manifest.build.asarUnpack.includes("dist/native/webview2_host.node"));
  assert.match(controller, /"native", "webview2_host\.node"/);
  assert.equal(manifest.devDependencies["node-addon-api"], "8.9.2");
  assert.equal(lock.packages[""].devDependencies["node-addon-api"], "8.9.2");
  assert.equal(lock.packages["node_modules/node-addon-api"].integrity,
    spikeLock.packages["node_modules/node-addon-api"].integrity);
  assert.match(gyp, /require\('node-addon-api'\)\.include_dir/);
  assert.match(build, /await ensureWebView2Sdk\(root\)/);
  assert.ok(build.indexOf("await ensureWebView2Sdk(root)") < build.indexOf("await rm(output"));
  assert.match(sdk, /WebView2EnvironmentOptions\.h/);
  assert.match(sdk, /WebView2LoaderStatic\.lib/);
  assert.match(sdk, /1\.0\.4314\.35/);
  assert.match(build, /sdkPackage, "LICENSE\.txt"/);
  assert.match(build, /sdkPackage, "NOTICE\.txt"/);
});

test("Windows build rejects missing or wrong-version SDK inputs before native builds", async (t) => {
  if (process.platform !== "win32") return t.skip("Windows build preflight");
  const fixture = await makeTestDirectory();
  try {
    const scripts = path.join(fixture.path, "scripts");
    const sdk = path.join(fixture.path, "spikes", "webview2-host", "third_party", "Microsoft.Web.WebView2");
    await mkdir(scripts, { recursive: true });
    await copyFile("scripts/build.mjs", path.join(scripts, "build.mjs"));
    await copyFile("scripts/webview2-sdk.mjs", path.join(scripts, "webview2-sdk.mjs"));
    await copyFile("scripts/pack-build-runtime.mjs", path.join(scripts, "pack-build-runtime.mjs"));
    await mkdir(path.join(fixture.path, "dist"), { recursive: true });
    await writeFile(path.join(fixture.path, "dist", "sentinel.txt"), "keep");
    const rejects = (message: RegExp, env = process.env) => assert.throws(
      () => execFileSync(process.execPath, ["scripts\\build.mjs"], {
        cwd: fixture.path, encoding: "utf8", stdio: "pipe", env, timeout: 30000
      }),
      message
    );
    rejects(/WebView2 SDK setup requires NuGet CLI on PATH/, { ...process.env, PATH: "" });
    assert.equal(await readFile(path.join(fixture.path, "dist", "sentinel.txt"), "utf8"), "keep");
    await mkdir(path.join(sdk, "build", "native", "include"), { recursive: true });
    await mkdir(path.join(sdk, "build", "native", "x64"), { recursive: true });
    await writeFile(path.join(sdk, "Microsoft.Web.WebView2.nuspec"), "<id>Microsoft.Web.WebView2</id><version>1.0.0.0</version>");
    await writeFile(path.join(sdk, "build", "native", "include", "WebView2.h"), "");
    await writeFile(path.join(sdk, "build", "native", "include", "WebView2EnvironmentOptions.h"), "");
    await writeFile(path.join(sdk, "build", "native", "x64", "WebView2LoaderStatic.lib"), "");
    await writeFile(path.join(sdk, "LICENSE.txt"), "");
    await writeFile(path.join(sdk, "NOTICE.txt"), "");
    rejects(/WebView2 SDK 1\.0\.4314\.35 build inputs or notices are missing or have the wrong version/);
    assert.equal(await readFile(path.join(fixture.path, "dist", "sentinel.txt"), "utf8"), "keep");
  } finally {
    await fixture.cleanup();
  }
});

test("SDK setup uses the official pinned package and publishes only valid inputs", async () => {
  const fixture = await makeTestDirectory();
  try {
    const modulePath = path.resolve("scripts/webview2-sdk.mjs");
    const script = `
      import assert from "node:assert/strict";
      import fs from "node:fs";
      import path from "node:path";
      import { pathToFileURL } from "node:url";
      const { ensureWebView2Sdk } = await import(pathToFileURL(process.argv[1]));
      const root = process.argv[2];
      let calls = 0;
      const run = (exe, args) => {
        calls++;
        assert.equal(exe, "nuget");
        assert.deepEqual(args.slice(0, 6), ["install", "Microsoft.Web.WebView2", "-Version", "1.0.4314.35", "-Source", "https://www.nuget.org/api/v2/"]);
        assert.ok(args.includes("-NonInteractive"));
        assert.ok(args.includes("-DirectDownload"));
        assert.equal(args[args.indexOf("-PackageSaveMode") + 1], "nuspec;nupkg");
        const sdk = path.join(args[args.indexOf("-OutputDirectory") + 1], "Microsoft.Web.WebView2");
        for (const [file, text] of [
          ["Microsoft.Web.WebView2.nuspec", "<id>Microsoft.Web.WebView2</id><version>1.0.4314.35</version>"],
          ["build/native/include/WebView2.h", ""],
          ["build/native/include/WebView2EnvironmentOptions.h", ""],
          ["build/native/x64/WebView2LoaderStatic.lib", ""],
          ["LICENSE.txt", "license"], ["NOTICE.txt", "notice"]
        ]) {
          const target = path.join(sdk, file);
          fs.mkdirSync(path.dirname(target), { recursive: true });
          fs.writeFileSync(target, text);
        }
        return { status: 0 };
      };
      const sdk = await ensureWebView2Sdk(root, run);
      assert.equal(fs.readFileSync(path.join(sdk, "LICENSE.txt"), "utf8"), "license");
      assert.equal(fs.readFileSync(path.join(sdk, "NOTICE.txt"), "utf8"), "notice");
      assert.equal(await ensureWebView2Sdk(root, run), sdk);
      assert.equal(calls, 1);
      assert.equal(fs.existsSync(path.join(path.dirname(sdk), ".webview2-installing")), false);
    `;
    execFileSync(process.execPath, ["--input-type=module", "-e", script, modulePath, fixture.path], {
      encoding: "utf8", timeout: 30000
    });
  } finally {
    await fixture.cleanup();
  }
});

test("SDK setup failure and concurrent setup leave the SDK destination untouched", async () => {
  const fixture = await makeTestDirectory();
  try {
    const modulePath = path.resolve("scripts/webview2-sdk.mjs");
    const script = `
      import assert from "node:assert/strict";
      import fs from "node:fs";
      import path from "node:path";
      import { pathToFileURL } from "node:url";
      const { ensureWebView2Sdk } = await import(pathToFileURL(process.argv[1]));
      const root = process.argv[2];
      const parent = path.join(root, "spikes", "webview2-host", "third_party");
      await assert.rejects(ensureWebView2Sdk(root, () => ({ status: 1 })), /NuGet could not install/);
      assert.equal(fs.existsSync(path.join(parent, "Microsoft.Web.WebView2")), false);
      assert.equal(fs.existsSync(path.join(parent, ".webview2-installing")), false);
      await assert.rejects(ensureWebView2Sdk(root, (exe, args) => {
        fs.mkdirSync(path.join(args[args.indexOf("-OutputDirectory") + 1], "Microsoft.Web.WebView2"));
        return { status: 0 };
      }), /build inputs or notices are missing/);
      assert.equal(fs.existsSync(path.join(parent, "Microsoft.Web.WebView2")), false);
      assert.equal(fs.existsSync(path.join(parent, ".webview2-installing")), false);
      fs.mkdirSync(path.join(parent, ".webview2-installing"));
      await assert.rejects(ensureWebView2Sdk(root, () => { throw Error("must not run"); }), /already in progress or was interrupted/);
      assert.equal(fs.existsSync(path.join(parent, "Microsoft.Web.WebView2")), false);
    `;
    execFileSync(process.execPath, ["--input-type=module", "-e", script, modulePath, fixture.path], {
      encoding: "utf8", timeout: 30000
    });
  } finally {
    await fixture.cleanup();
  }
});

test("native navigation can recover after a page load fails but not after process failure", async () => {
  const source = await readFile("native/webview2-host/src/addon.cc", "utf8");
  const method = source.slice(source.indexOf("Napi::Value NavigateReferenceUrl("),
    source.indexOf("Napi::Value SetBounds("));
  assert.match(method, /!authorReferenceEnabled_.*!IsHttpAuthorUri/s);
  assert.match(method, /!webView_ \|\| closed_ \|\| processFailed_ \|\| loadPending_/);
  assert.doesNotMatch(method, /!loaded_/);
  assert.match(method, /webView_->Navigate/);
});

test("shared Browser modules own engine, tool binding, and canvas presentation", async () => {
  const [
    appSource,
    controlSource,
    sessionSource,
    ownerSource,
    toolsSource,
    shellSource,
    canvasSource,
  ] = await Promise.all([
    readFile("src/main/app.ts", "utf8"),
    readFile("src/main/browser-agent-control.ts", "utf8"),
    readFile("src/main/browser-session.ts", "utf8"),
    readFile("src/main/browser-owner-adapters.ts", "utf8"),
    readFile("src/main/browser-tools.ts", "utf8"),
    readFile("src/renderer/index.ts", "utf8"),
    readFile("src/renderer/browser-canvas.ts", "utf8"),
  ]);

  assert.match(appSource, /new BrowserSession\(/);
  assert.match(appSource, /browserSession\.openTarget/);
  assert.match(appSource, /browserSession\.switchTarget/);
  assert.match(appSource, /bindBrowserTools\(/);
  assert.match(sessionSource, /resolveBrowserOwnerAdapter/);
  assert.match(sessionSource, /completeAgentBrowserTargetOpen/);
  assert.match(ownerSource, /class PackBrowserOwnerAdapter/);
  assert.match(ownerSource, /class ProjectBrowserOwnerAdapter/);
  assert.match(toolsSource, /browser_open_tab/);
  assert.match(toolsSource, /browser_navigate/);
  assert.doesNotMatch(controlSource, /^function sameBrowserOwner/um);
  assert.doesNotMatch(controlSource, /^function normalizePackScopeKey/um);
  assert.match(shellSource, /BrowserCanvas\(\{/);
  assert.match(canvasSource, /export function BrowserCanvas/);
  assert.doesNotMatch(shellSource, /function appendBrowserAgentControls/);

  const { bindBrowserTools } = await import("../src/main/browser-tools.js");
  const called: string[] = [];
  const catalog = {
    tools: () => { called.push("shared"); return []; },
    packTools: () => { called.push("pack"); return []; },
    demoTools: () => { called.push("project"); return []; },
  };
  assert.deepEqual(bindBrowserTools(catalog, { owner: null, mode: "pack" }), []);
  assert.deepEqual(bindBrowserTools(catalog, { owner: null, mode: "project" }), []);
  assert.deepEqual(called, ["pack", "project"]);
});

test("native Browser aborts unsupported navigations, external launches, and downloads", async () => {
  const source = await readFile("native/webview2-host/src/addon.cc", "utf8");
  const mainNavigation = source.slice(
    source.indexOf('failureStep_ = "register-navigation-starting";'),
    source.indexOf('failureStep_ = "register-navigation-completed";')
  );
  const mainDownloads = source.slice(
    source.indexOf('failureStep_ = "register-download-starting";'),
    source.indexOf('failureStep_ = "query-certificate-api";')
  );
  const popupPolicy = source.slice(
    source.indexOf("HRESULT InstallPopupPolicy()"),
    source.indexOf("HRESULT ClosePopupNative(", source.indexOf("HRESULT InstallPopupPolicy()"))
  );

  assert.match(mainNavigation, /args->put_Cancel\(TRUE\)/);
  assert.match(mainNavigation, /cancel-navigation/);
  assert.match(mainNavigation, /cancel-frame-navigation/);
  assert.match(mainDownloads, /add_DownloadStarting/);
  assert.match(mainDownloads, /args->put_Cancel\(TRUE\)/);
  assert.match(source, /add_LaunchingExternalUriScheme/);
  assert.match(popupPolicy, /add_DownloadStarting/);
  assert.match(popupPolicy, /event->put_Cancel\(TRUE\)/);
});

test("native startup enables documented OS SSO for author browsing alongside loopback automation", async () => {
  const source = await readFile("native/webview2-host/src/addon.cc", "utf8");
  const startup = source.slice(source.indexOf("auto options = Make<CoreWebView2EnvironmentOptions>()"),
    source.indexOf("const HRESULT result = CreateCoreWebView2EnvironmentWithOptions("));
  assert.match(startup,
    /put_AllowSingleSignOnUsingOSPrimaryAccount\(\s*authorReferenceEnabled_ \? TRUE : FALSE\)/);
  assert.match(startup, /if \(FAILED\(ssoResult\)\)[\s\S]*RejectNative\(initPending_, "init", "set-os-account-sso"/);
  assert.match(startup, /"os-account-sso-enabled" : "os-account-sso-disabled"/);
  assert.match(startup, /if \(fixtureDebuggingEnabled_ \|\| agentControlPort_ != 0\)/);
  assert.match(startup, /--remote-debugging-address=127\.0\.0\.1/);
  assert.doesNotMatch(startup, /msSingleSignOnOSForPrimaryAccountIsShared/);
});

test("native web resource blocking registers its filter only for fixture browsing", async () => {
  const source = await readFile("native/webview2-host/src/addon.cc", "utf8");
  const policy = source.slice(
    source.indexOf("HRESULT InstallPolicy()"),
    source.indexOf('failureStep_ = "register-navigation-starting";'),
  );
  assert.match(policy,
    /if \(!authorReferenceEnabled_\)\s*\{[\s\S]*AddWebResourceRequestedFilter\(/);
  const handler = source.slice(
    source.indexOf('failureStep_ = "register-web-resource-requested";'),
    source.indexOf('failureStep_ = "register-permission-requested";'),
  );
  assert.match(handler, /if \(authorReferenceEnabled_\) return S_OK;/);
});

test("both browser paths render grayscale text so Pack fidelity compares like for like", async () => {
  const source = await readFile("native/webview2-host/src/addon.cc", "utf8");
  const startup = source.slice(source.indexOf("auto options = Make<CoreWebView2EnvironmentOptions>()"),
    source.indexOf("const HRESULT result = CreateCoreWebView2EnvironmentWithOptions("));
  const lcdSwitch = startup.indexOf('L"--disable-lcd-text"');
  assert.ok(lcdSwitch >= 0, "WebView2 must always receive --disable-lcd-text");
  assert.ok(lcdSwitch < startup.indexOf("if (fixtureDebuggingEnabled_ || agentControlPort_ != 0)"),
    "the switch must not depend on the debugging port");
  assert.match(startup, /put_AdditionalBrowserArguments\(browserArguments\.c_str\(\)\)/);
  const app = await readFile("src/main/app.ts", "utf8");
  assert.match(app, /^app\.commandLine\.appendSwitch\("disable-lcd-text"\);$/m);
  assert.ok(app.indexOf('appendSwitch("disable-lcd-text")') < app.indexOf("app.whenReady("));
});
