const { app, BrowserWindow } = require("electron");

app.setPath("userData", process.env.DECISION_SETTINGS_TEST_PROFILE);
app.whenReady().then(() => {
  const window = new BrowserWindow({ width: 800, height: 720, show: false });
  window.loadURL("about:blank");
});
app.on("window-all-closed", () => app.quit());
