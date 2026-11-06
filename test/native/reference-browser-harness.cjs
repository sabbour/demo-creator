const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
require("tsx/cjs");
const { app, BrowserWindow, nativeImage, screen } = require("electron");

const repoRoot = path.resolve(__dirname, "..", "..");
const buildRoot = path.join(repoRoot, "native", "webview2-host", "build");
const fixturePath = path.join(repoRoot, "test", "fixtures", "reference-browser", "index.html");
const addonPath = path.join(buildRoot, "Release", "webview2_host.node");
const diagnosticViewport = process.argv.includes("--diagnostic-whole-dip-568x520");
const diagnosticReport = diagnosticViewport
  ? {
      testCase: "diagnostic-whole-dip-568x520",
      layoutWidthDips: 568,
      layoutHeightDips: 520,
      expectedScaleFactor: 2.25,
      expectedPixelWidth: 1278,
      expectedPixelHeight: 1170
    }
  : {};
const { ReferenceBrowserController } = require(path.join(
  repoRoot, "src", "main", "reference-browser.ts"
));

function writeJson(stream, value) {
  fs.writeSync(stream.fd, `${JSON.stringify(value)}\n`, null, "utf8");
}

async function run() {
  await app.whenReady();
  let phase = "startup";
  let window;
  let controller;
  let browserId;
  let exitCode = 0;
  let diagnosticScaleFactor = null;
  let captureReport;
  let capturedBytes;

  try {
    window = new BrowserWindow({
      width: 720,
      height: 520,
      frame: false,
      show: true,
      autoHideMenuBar: true,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    });
    const fixtureContext = {
      projectFilePath: path.join(
        app.getPath("temp"),
        "demo-creator-synthetic-project",
        "demo.yaml"
      ),
      projectVersion: "fixture-version-1",
      requestId: "fixture-request-1"
    };
    controller = new ReferenceBrowserController({
      tempDirectory: app.getPath("temp"),
      fixtures: new Map([[
        "synthetic-reference",
        fs.readFileSync(fixturePath, "utf8")
      ]]),
      getContext: () => fixtureContext,
      getScaleFactor: (owner) => {
        if (diagnosticViewport) {
          if (diagnosticScaleFactor === null) {
            throw new Error("Diagnostic viewport scale was not verified.");
          }
          return diagnosticScaleFactor;
        }
        return screen.getDisplayMatching(owner.getBounds()).scaleFactor;
      },
      loadNativeAddon: () => require(addonPath),
      onCloseResult: (result) => writeJson(process.stdout, {
        kind: "reference-browser-close",
        result: result.kind
      }),
      onDiagnostic: (diagnostic) => {
        const {
          phase,
          step,
          hresult,
          foreignChildMatchesBrowserProcess,
          cancelledUriScheme,
          mimePrefix,
          webErrorStatus,
          httpStatus,
          expectedWidth,
          expectedHeight,
          pngWidth,
          pngHeight,
          scaleFactor,
          captureDpi,
          rasterizationScale,
          rasterizationScaleHresult,
          controllerWidth,
          controllerHeight,
          controllerBoundsHresult
        } = diagnostic;
        writeJson(process.stderr, {
          kind: "reference-browser-diagnostic",
          phase,
          step,
          hresult,
          foreignChildMatchesBrowserProcess,
          cancelledUriScheme,
          mimePrefix,
          webErrorStatus,
          httpStatus,
          expectedWidth,
          expectedHeight,
          pngWidth,
          pngHeight,
          scaleFactor,
          captureDpi,
          rasterizationScale,
          rasterizationScaleHresult,
          controllerWidth,
          controllerHeight,
          controllerBoundsHresult
        });
      }
    });

    phase = "open";
    const opened = await controller.open(window, "synthetic-reference");
    if (opened.kind === "unavailable") {
      writeJson(process.stdout, {
        status: "unavailable",
        reason: opened.reason,
        ...diagnosticReport
      });
      exitCode = 2;
    } else {
      browserId = opened.browserId;
      const [width, height] = window.getContentSize();
      const layout = { x: 0, y: 0, width, height, sequence: 1, overlayEpoch: 0 };
      phase = "layout";
      if (diagnosticViewport) {
        diagnosticScaleFactor = screen.getDisplayMatching(window.getBounds()).scaleFactor;
        if (diagnosticScaleFactor !== 2.25) {
          throw new Error("Diagnostic viewport requires a 2.25 display scale.");
        }
        if (width < 568 || height < 520) {
          throw new Error("Diagnostic viewport does not fit the owner window.");
        }
        layout.width = 568;
        layout.height = 520;
      }
      await controller.layout(window, browserId, layout);
      phase = "capture";
      const capture = await controller.captureLocal(window, browserId);
      capturedBytes = capture.png;
      phase = "verify-png";
      if (diagnosticViewport) {
        assert.equal(capture.pixelWidth, 1278);
        assert.equal(capture.pixelHeight, 1170);
      }
      assert.ok(capture.png.byteLength > 0);
      assert.ok(capture.png.byteLength <= 8 * 1024 * 1024);
      assert.equal(capture.supplyState, "unreviewed");
      assert.equal(capture.maySend, false);

      const image = nativeImage.createFromBuffer(Buffer.from(
        capture.png.buffer,
        capture.png.byteOffset,
        capture.png.byteLength
      ));
      assert.equal(image.isEmpty(), false);
      assert.equal(image.getSize().width, capture.pixelWidth);
      assert.equal(image.getSize().height, capture.pixelHeight);
      const bitmap = image.toBitmap();
      assert.equal(bitmap.byteLength, capture.pixelWidth * capture.pixelHeight * 4);
      let hasLightPixel = false;
      let hasDarkPixel = false;
      for (let offset = 0; offset < bitmap.byteLength; offset += 4) {
        const level = (bitmap[offset] + bitmap[offset + 1] + bitmap[offset + 2]) / 3;
        if (level > 230) hasLightPixel = true;
        if (level < 100) hasDarkPixel = true;
        if (hasLightPixel && hasDarkPixel) break;
      }
      assert.ok(hasLightPixel && hasDarkPixel, "The fixture viewport must contain its page and text.");

      captureReport = {
        ...diagnosticReport,
        ...(diagnosticViewport ? { observedScaleFactor: diagnosticScaleFactor } : {}),
        captureMode: "local-only",
        supplyState: capture.supplyState,
        maySend: capture.maySend,
        pixelWidth: capture.pixelWidth,
        pixelHeight: capture.pixelHeight,
        pngBytes: capture.png.byteLength,
        sha256: capture.sha256,
        modelConnections: 0
      };
    }
  } catch (error) {
    const errorName = error instanceof Error &&
      ["AssertionError", "Error", "TypeError", "RangeError", "SyntaxError"].includes(error.name)
      ? error.name
      : "Error";
    const knownControllerErrors = {
      "Browser initialization timed out.": "initialization-timeout",
      "Fixture loading timed out.": "fixture-load-timeout",
      "Browser capture timed out.": "capture-timeout",
      "The browser capture exceeds the 8 MiB limit.": "capture-too-large",
      "The browser returned an invalid PNG.": "capture-invalid-png",
      "The browser returned invalid PNG dimensions.": "capture-invalid-png-dimensions",
      "The captured image does not match the browser viewport.": "capture-viewport-mismatch",
      "Diagnostic viewport scale was not verified.": "diagnostic-scale-not-verified",
      "Diagnostic viewport requires a 2.25 display scale.": "diagnostic-scale-mismatch",
      "Diagnostic viewport does not fit the owner window.": "diagnostic-slot-does-not-fit",
      "The local browser capture failed.": "native-capture-failed",
      "The browser operation was cancelled.": "operation-cancelled",
      "The browser owner changed.": "owner-changed"
    };
    const reasonCode = error instanceof Error && Object.hasOwn(knownControllerErrors, error.message)
      ? knownControllerErrors[error.message]
      : "unknown";
    writeJson(process.stderr, {
      status: "harness-failed",
      phase,
      errorName,
      reasonCode,
      ...diagnosticReport,
      ...(diagnosticViewport ? { observedScaleFactor: diagnosticScaleFactor } : {})
    });
    exitCode = 1;
  } finally {
    let closeResult;
    capturedBytes?.fill(0);
    if (controller && browserId) {
      try {
        closeResult = await controller.close(window, browserId);
        if (closeResult.kind !== "closed") exitCode = 3;
      } catch {
        writeJson(process.stderr, { status: "close-acknowledgement-unavailable" });
        exitCode = 3;
      }
    }
    if (window && !window.isDestroyed()) window.close();
    if (captureReport) {
      const publicCloseAcknowledged = closeResult !== undefined;
      const cleanupConfirmed = closeResult?.kind === "closed";
      writeJson(process.stdout, {
        status: cleanupConfirmed
          ? "captured"
          : closeResult?.kind === "cleanup-pending"
            ? "captured-cleanup-pending"
            : "captured-close-unconfirmed",
        ...captureReport,
        closeResult: closeResult?.kind ?? "not-available",
        publicCloseAcknowledged,
        cleanupConfirmed
      });
      if (!cleanupConfirmed) exitCode = 3;
    }
    app.exit(exitCode);
  }
}

run().catch((error) => {
  const errorName = error instanceof Error &&
    ["AssertionError", "Error", "TypeError", "RangeError", "SyntaxError"].includes(error.name)
    ? error.name
    : "Error";
  writeJson(process.stderr, {
    status: "harness-start-failed",
    phase: "startup",
    errorName,
    reasonCode: "unknown",
    ...diagnosticReport
  });
  app.exit(1);
});
