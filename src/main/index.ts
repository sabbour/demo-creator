import { app } from "electron";
import { createRequire } from "node:module";

const requireFromApp = createRequire(__filename);
requireFromApp("./app.js");
