import { app } from "electron";
import { createRequire } from "node:module";
import path from "node:path";
import {
  dispatchPackPreviewHelperV1,
  packPreviewHelperSwitchV1,
} from "./pack-preview-dispatch.js";

const requireFromApp = createRequire(__filename);

console.error("Pack preview entry arguments:", JSON.stringify(process.argv));

if (process.argv.includes(packPreviewHelperSwitchV1)) {
  const appPath = app.getAppPath();
  const root = app.isPackaged ? `${appPath}.unpacked` : appPath;
  try {
    dispatchPackPreviewHelperV1(
      process.argv,
      path.join(root, "dist", "main", "pack-preview-helper.js"),
      requireFromApp,
    );
  } catch (error) {
    console.error("Could not load the Pack preview helper:", error);
    app.quit();
    process.exitCode = 1;
  }
} else {
  requireFromApp("./app.js");
}
