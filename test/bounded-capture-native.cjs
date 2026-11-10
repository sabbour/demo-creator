const { app, BrowserWindow, nativeImage } = require("electron");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const addon = require(process.env.BOUNDED_CAPTURE_TEST_ADDON || "../dist/native/webview2_host.node");
const root = process.env.BOUNDED_CAPTURE_TEST_ROOT;
if (!root || !path.isAbsolute(root)) throw new Error("The test root must be an absolute path.");
fs.mkdirSync(root);
app.setPath("userData", path.join(root, "electron"));
const log = (entry) => fs.appendFileSync(path.join(root, "result.log"), JSON.stringify(entry) + "\n");

(async () => {
  let host;
  let window;
  let code = 1;
  try {
    await app.whenReady();
    window = new BrowserWindow({ show: true, width: 420, height: 320 });
    const profile = path.join(root, "profile");
    fs.mkdirSync(profile);
    host = new addon.WebView2Host(window.getNativeWindowHandle(), profile);
    log({ phase: "created" });
    await host.init();
    log({ phase: "initialized" });
    await host.loadFixture("<!doctype html><html><body style='background:white;color:black'>Visible fixture text</body></html>");
    log({ phase: "loaded" });
    assert.equal(host.setBounds(0, 0, 400, 280), true);
    assert.equal(host.setVisible(true), true);
    let bytes = null;
    let size = null;
    if (!process.env.BOUNDED_CAPTURE_SKIP_IMAGE) {
      log({ phase: "capturing" });
      bytes = await host.captureLocal();
      log({ phase: "captured" });
      assert.ok(bytes.length > 8 && bytes.length <= 8 * 1024 * 1024);
      assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
      log({ phase: "png-header", length: bytes.length });
      if (!process.env.BOUNDED_CAPTURE_SKIP_DECODE) {
        const image = nativeImage.createFromBuffer(bytes);
        assert.equal(image.isEmpty(), false);
        size = image.getSize();
        assert.ok(size.width > 0 && size.height > 0);
        log({ phase: "decoded" });
      }
    }
    if (process.env.BOUNDED_CAPTURE_YIELD) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      log({ phase: "yielded" });
    }
    const close = host.close();
    log({ phase: "closed", close });
    const exited = process.env.BOUNDED_CAPTURE_SKIP_WAIT
      ? (await new Promise((resolve) => setTimeout(resolve, 2000)), null)
      : await host.waitForProcessExit(5000);
    log({ pngBytes: bytes?.length ?? null, dimensions: size, closed: close, exited });
    assert.equal(close, true);
    if (!process.env.BOUNDED_CAPTURE_SKIP_WAIT) {
      assert.equal(exited, true);
      fs.rmSync(profile, { recursive: true, maxRetries: 10, retryDelay: 100 });
    }
    code = 0;
  } catch (error) {
    log({ error: error.stack });
  } finally {
    if (host) { try { host.close(); } catch {} }
    if (window && !window.isDestroyed()) window.close();
    app.exit(code);
  }
})().catch((error) => { log({ error: error.stack }); app.exit(1); });
