import { app, dialog, net, session, shell } from "electron";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { releaseSetupNeeded, releaseUserDataArguments } from "./release-setup-state.js";

const requireFromApp = createRequire(__filename);
if (process.argv.includes("--release-setup") ||
    (app.isPackaged && process.platform === "win32" && process.arch === "x64" &&
      releaseSetupNeeded(path.dirname(process.execPath)))) {
  const userData = releaseUserDataArguments(process.argv);
  if (userData.length) {
    const directory = userData[0]?.startsWith("--user-data-dir=") ? userData[0].slice("--user-data-dir=".length) : userData[1];
    if (directory) app.setPath("userData", path.resolve(directory));
  } else {
    const profile = mkdtempSync(path.join(os.tmpdir(), "demo-creator-setup-"));
    app.setPath("userData", profile);
    app.once("quit", () => rmSync(profile, { recursive: true, force: true }));
  }
  const setup = requireFromApp("./release-setup.cjs") as typeof import("./release-setup.js");
  void app.whenReady().then(async () => {
    try {
      setup.installReleaseNetworkGuard(session.defaultSession);
      await setup.setupReleaseDependencies({
        root: path.dirname(process.execPath),
        download: (url, destination) => setup.downloadReleaseArchive(url, destination, 5, net.fetch),
        confirm: async (manifest) => {
          while (true) {
            const selection = dialog.showMessageBoxSync({
              type: "question",
              title: "Set up Demo Creator",
              message: "Demo Creator needs two vendor dependencies for Windows x64.",
              detail: `Read and accept the applicable terms before downloading.\n\nCopilot CLI 1.0.124-3: ${manifest.copilot.terms}\nOneAuthInterop.LICENSE.txt is in package/prebuilds/win32-x64 in the pinned GitHub archive: ${manifest.copilot.oneAuthTerms}\nFoundry Local SDK 2.2.1 (MIT); Windows ML 2.4.89: ${manifest.foundry.terms}\nIf npm is unavailable, setup uses Microsoft's public npm mirror with the same pinned hash.\n\nSetup downloads only pinned files and checks their integrity.`,
              buttons: ["Download and start", "View vendor terms", "Cancel"],
              defaultId: 2,
              cancelId: 2,
              noLink: true,
            });
            if (selection === 0) return true;
            if (selection !== 1) return false;
            await shell.openExternal(manifest.copilot.terms);
            if (manifest.copilot.oneAuthTerms) await shell.openExternal(manifest.copilot.oneAuthTerms);
            await shell.openExternal(manifest.foundry.terms);
          }
        },
      });
      const child = spawn(process.execPath, [...userData], { cwd: path.dirname(process.execPath), detached: true, stdio: "ignore" });
      child.unref();
      child.on("error", (error) => {
        dialog.showErrorBox("Demo Creator could not start", error.message);
        process.exitCode = 1;
        app.quit();
      });
    } catch (error) {
      dialog.showErrorBox("Demo Creator setup", error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    } finally {
      app.quit();
    }
  });
} else {
  requireFromApp("./app.js");
}
