const { app, BrowserWindow, protocol } = require("electron");
const path = require("node:path");

const root = process.env.APPLIED_STAGE_TEST_ROOT;
const stageId = process.env.APPLIED_STAGE_TEST_ID;
const projectId = process.env.APPLIED_STAGE_TEST_PROJECT;
const { PrototypeWorkspace } = require(path.join(root, "workspace.cjs"));
const { registerPrototypeStageScheme, registerPrototypeStageProtocol } = require(path.join(root, "stage.cjs"));
registerPrototypeStageScheme(protocol);

app.whenReady().then(async () => {
  const workspace = new PrototypeWorkspace({
    projectStore: { getOpenProjectContext: () => ({ filePath: path.join(root, "demo.yaml"), project: { id: projectId } }) },
    agentTasks: {}, library: {}, ensureParentSession: async () => {},
  });
  registerPrototypeStageProtocol(protocol, (id) => workspace.previewForStage(id));
  const window = new BrowserWindow({ show: false, webPreferences: {
    sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true,
  } });
  await window.loadURL(`data:text/html,${encodeURIComponent(`<iframe sandbox="allow-scripts" src="prototype-stage://preview/${stageId}"></iframe>`)}`);
  for (let attempt = 0; attempt < 100; attempt++) {
    const frame = window.webContents.mainFrame.frames.find((item) => item.url === `prototype-stage://preview/${stageId}`);
    if (frame) {
      const title = await frame.executeJavaScript(`new Promise(resolve => { const read = () => { const title = document.querySelector("h1")?.textContent; if (title) resolve(title); else setTimeout(read, 20); }; read(); })`);
      process.stdout.write(`APPLIED_STAGE:${title}\n`);
      window.close();
      app.exit(0);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("The exact applied stage did not load.");
}).catch((error) => {
  process.stderr.write(String(error.stack || error));
  app.exit(1);
});
