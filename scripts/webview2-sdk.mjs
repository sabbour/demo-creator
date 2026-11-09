import { spawnSync } from "node:child_process";
import { access, mkdir, readFile, rename, rm } from "node:fs/promises";
import { resolve } from "node:path";

const version = "1.0.4314.35";
const packageName = "Microsoft.Web.WebView2";
const source = "https://www.nuget.org/api/v2/";

async function validateSdk(sdkPackage) {
  const native = resolve(sdkPackage, "build", "native");
  try {
    const [metadata] = await Promise.all([
      readFile(resolve(sdkPackage, `${packageName}.nuspec`), "utf8"),
      access(resolve(native, "include", "WebView2.h")),
      access(resolve(native, "include", "WebView2EnvironmentOptions.h")),
      access(resolve(native, "x64", "WebView2LoaderStatic.lib")),
      access(resolve(sdkPackage, "LICENSE.txt")),
      access(resolve(sdkPackage, "NOTICE.txt"))
    ]);
    const ids = metadata.match(/<id>[^<]+<\/id>/gu);
    const versions = metadata.match(/<version>[^<]+<\/version>/gu);
    if (ids?.length !== 1 || ids[0] !== `<id>${packageName}</id>` ||
        versions?.length !== 1 || versions[0] !== `<version>${version}</version>`) {
      throw new Error("SDK identity or version mismatch");
    }
  } catch (error) {
    throw new Error(`The WebView2 SDK ${version} build inputs or notices are missing or have the wrong version: ${sdkPackage}`, { cause: error });
  }
}

export async function ensureWebView2Sdk(root, run = spawnSync) {
  const thirdParty = resolve(root, "spikes", "webview2-host", "third_party");
  const sdkPackage = resolve(thirdParty, packageName);
  try {
    await access(sdkPackage);
    await validateSdk(sdkPackage);
    return sdkPackage;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }

  await mkdir(thirdParty, { recursive: true });
  const staging = resolve(thirdParty, ".webview2-installing");
  try {
    await mkdir(staging);
  } catch (error) {
    if (error.code === "EEXIST") {
      throw new Error(`WebView2 SDK setup is already in progress or was interrupted. Check ${staging} before removing it.`);
    }
    throw error;
  }
  try {
    const result = run("nuget", [
      "install", packageName, "-Version", version, "-Source", source,
      "-OutputDirectory", staging, "-ExcludeVersion", "-NoHttpCache",
      "-DirectDownload", "-NonInteractive", "-PackageSaveMode", "nuspec;nupkg"
    ], { cwd: root, stdio: "inherit", windowsHide: true });
    if (result.error?.code === "ENOENT") {
      throw new Error("WebView2 SDK setup requires NuGet CLI on PATH.", { cause: result.error });
    }
    if (result.error) throw new Error("NuGet could not start WebView2 SDK setup.", { cause: result.error });
    if (result.status !== 0) {
      throw new Error(`NuGet could not install WebView2 SDK ${version} from ${source}.`);
    }
    const downloaded = resolve(staging, packageName);
    await validateSdk(downloaded);
    await rename(downloaded, sdkPackage);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
  return sdkPackage;
}
