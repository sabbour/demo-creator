const { request } = require("node:http");

const operationDeadlineMs = 10_000;
const maxDiscoveryBytes = 64 * 1024;
const maxCaptureBytes = 8 * 1024 * 1024;

async function connectFixtureObservationDriver(binding, options = {}) {
  validateBinding(binding);
  const recordLoopbackOperation = options.onLoopbackOperation ?? (() => undefined);
  let browser;
  try {
    await assertBinding(binding);
    const version = await getDiscovery(binding.port, "/json/version", recordLoopbackOperation);
    const browserEndpoint = requireWebSocketEndpoint(
      version?.webSocketDebuggerUrl,
      binding.port,
      /^\/devtools\/browser\/[a-zA-Z0-9_-]+$/
    );
    await requireExpectedTarget(binding, recordLoopbackOperation);

    const chromium = options.chromium ?? require("playwright-core").chromium;
    const connect = options.connectOverCDP ?? chromium.connectOverCDP.bind(chromium);
    recordLoopbackOperation();
    browser = await connect(browserEndpoint, { timeout: operationDeadlineMs });
    const contexts = browser.contexts();
    if (contexts.length !== 1) throw new Error("The fixture browser context is unavailable.");
    const pages = contexts[0].pages();
    if (pages.length !== 1 || !isSyntheticDocumentUrl(pages[0].url())) {
      throw new Error("The fixture browser page is unavailable.");
    }
    await requireExpectedTarget(binding, recordLoopbackOperation);
    return new PlaywrightFixtureObservationDriver(
      binding,
      browser,
      contexts[0],
      pages[0],
      options.onInvalid,
      recordLoopbackOperation
    );
  } catch {
    try { await browser?.close(); } catch { /* The owned native host controls final teardown. */ }
    throw new Error("The fixture observation connection failed.");
  }
}

class PlaywrightFixtureObservationDriver {
  constructor(binding, browser, context, page, onInvalid, recordLoopbackOperation) {
    this.binding = binding;
    this.browser = browser;
    this.context = context;
    this.page = page;
    this.onInvalid = onInvalid;
    this.recordLoopbackOperation = recordLoopbackOperation;
    this.acceptingObservations = false;
    this.closed = false;
    this.epoch = 0;
    this.inFlight = null;
    this.invalid = false;
    browser.on("disconnected", this.handleDisconnected);
    browser.on("context", this.handleUnexpectedTarget);
    context.on("page", this.handleUnexpectedTarget);
    context.on("close", this.handleInvalid);
    page.on("close", this.handleInvalid);
    page.on("popup", this.handleUnexpectedTarget);
    page.on("framenavigated", this.handleFrameNavigation);
  }

  pause() {
    this.acceptingObservations = false;
    this.epoch++;
  }

  async drain() {
    const current = this.inFlight;
    if (current) {
      try { await current; } catch { /* Settlement is the drain barrier. */ }
    }
  }

  resume() {
    if (this.closed || this.invalid) throw new Error("The fixture observation connection is closed.");
    this.epoch++;
    this.acceptingObservations = true;
  }

  observe() {
    if (this.closed || this.invalid || !this.acceptingObservations || this.inFlight) {
      throw new Error("The fixture observation is not available.");
    }
    const epoch = this.epoch;
    const current = this.captureViewport(epoch, false);
    this.inFlight = current;
    return current.finally(() => {
      if (this.inFlight === current) this.inFlight = null;
    });
  }

  observeCurrentViewport() {
    if (this.closed || this.invalid || this.acceptingObservations || this.inFlight) {
      throw new Error("The current fixture viewport is not available.");
    }
    const epoch = this.epoch;
    const current = this.captureViewport(epoch, true);
    this.inFlight = current;
    return current.finally(() => {
      if (this.inFlight === current) this.inFlight = null;
    });
  }

  async close() {
    if (this.closed) return;
    this.closed = true;
    this.acceptingObservations = false;
    this.epoch++;
    try {
      await this.browser.close();
    } finally {
      await this.drain();
      this.browser.off("disconnected", this.handleDisconnected);
      this.browser.off("context", this.handleUnexpectedTarget);
      this.context.off("page", this.handleUnexpectedTarget);
      this.context.off("close", this.handleInvalid);
      this.page.off("close", this.handleInvalid);
      this.page.off("popup", this.handleUnexpectedTarget);
      this.page.off("framenavigated", this.handleFrameNavigation);
    }
  }

  async captureViewport(epoch, duringReturn) {
    await assertBinding(this.binding);
    await requireExpectedTarget(this.binding, this.recordLoopbackOperation);
    if (!isSyntheticDocumentUrl(this.page.url())) {
      this.invalidate();
      throw new Error("The fixture page changed.");
    }
    this.recordLoopbackOperation();
    const png = await this.page.screenshot({
      type: "png",
      scale: "device",
      caret: "hide",
      animations: "allow",
      timeout: operationDeadlineMs
    });
    if (png.byteLength > maxCaptureBytes) {
      png.fill(0);
      throw new Error("The fixture observation exceeds the 8 MiB limit.");
    }
    try {
      await assertBinding(this.binding);
      await requireExpectedTarget(this.binding, this.recordLoopbackOperation);
      const stateMatches = !this.closed &&
        !this.invalid &&
        epoch === this.epoch &&
        (duringReturn ? !this.acceptingObservations : this.acceptingObservations);
      if (!stateMatches || !isSyntheticDocumentUrl(this.page.url())) {
        png.fill(0);
        throw new Error("The fixture observation became stale.");
      }
      return new Uint8Array(png.buffer, png.byteOffset, png.byteLength);
    } catch (error) {
      png.fill(0);
      throw error;
    }
  }

  handleDisconnected = () => {
    if (!this.closed) this.invalidate();
  };

  handleUnexpectedTarget = () => this.invalidate();

  handleInvalid = () => this.invalidate();

  handleFrameNavigation = (frame) => {
    if (frame === this.page.mainFrame() && !isSyntheticDocumentUrl(frame.url())) {
      this.invalidate();
    }
  };

  invalidate() {
    if (this.invalid || this.closed) return;
    this.invalid = true;
    this.pause();
    try { this.onInvalid?.(); } catch { /* Invalid state remains fail-closed. */ }
  }
}

async function assertBinding(binding) {
  if (!binding.isCurrent() || binding.getListenerStatus() !== "owned") {
    throw new Error("The fixture debugging binding is unavailable.");
  }
  const identity = await binding.getNativeIdentity();
  if (!binding.isCurrent() ||
      binding.getListenerStatus() !== "owned" ||
      identity?.processId !== binding.processId ||
      identity?.targetId !== binding.targetId) {
    throw new Error("The fixture debugging binding changed.");
  }
}

async function requireExpectedTarget(binding, recordLoopbackOperation) {
  await assertBinding(binding);
  const targets = await getDiscovery(binding.port, "/json/list", recordLoopbackOperation);
  if (!Array.isArray(targets) || targets.length !== 1) {
    throw new Error("The fixture debugging target is unavailable.");
  }
  const target = targets[0];
  if (!target ||
      target.id !== binding.targetId ||
      target.type !== "page" ||
      !isSyntheticDocumentUrl(target.url)) {
    throw new Error("The fixture debugging target is unavailable.");
  }
  requireWebSocketEndpoint(
    target.webSocketDebuggerUrl,
    binding.port,
    new RegExp(`^/devtools/page/${escapeRegExp(binding.targetId)}$`)
  );
  await assertBinding(binding);
}

function getDiscovery(port, endpointPath, recordLoopbackOperation) {
  return new Promise((resolve, reject) => {
    recordLoopbackOperation();
    const client = request({
      hostname: "127.0.0.1",
      family: 4,
      port,
      path: endpointPath,
      method: "GET",
      agent: false,
      headers: { accept: "application/json" }
    }, (response) => {
      const remoteAddress = response.socket.remoteAddress;
      const contentType = response.headers["content-type"];
      const declaredLength = Number(response.headers["content-length"] ?? 0);
      if (response.statusCode !== 200 ||
          remoteAddress !== "127.0.0.1" ||
          response.headers.location !== undefined ||
          typeof contentType !== "string" ||
          !contentType.toLowerCase().startsWith("application/json") ||
          (declaredLength > 0 && declaredLength > maxDiscoveryBytes)) {
        response.destroy();
        reject(new Error("The fixture debugging endpoint is invalid."));
        return;
      }
      const chunks = [];
      let totalBytes = 0;
      response.on("data", (chunk) => {
        totalBytes += chunk.byteLength;
        if (totalBytes > maxDiscoveryBytes) {
          response.destroy(new Error("The fixture debugging response is too large."));
          return;
        }
        chunks.push(chunk);
      });
      response.on("end", () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
        } catch {
          reject(new Error("The fixture debugging response is invalid."));
        }
      });
      response.on("error", () => reject(new Error("The fixture debugging endpoint failed.")));
    });
    client.setTimeout(operationDeadlineMs, () => {
      client.destroy(new Error("The fixture debugging endpoint timed out."));
    });
    client.on("error", () => reject(new Error("The fixture debugging endpoint failed.")));
    client.end();
  });
}

function requireWebSocketEndpoint(value, port, path) {
  let endpoint;
  try {
    endpoint = new URL(value);
  } catch {
    throw new Error("The fixture debugging endpoint is invalid.");
  }
  if (endpoint.protocol !== "ws:" ||
      !["127.0.0.1", "localhost"].includes(endpoint.hostname) ||
      endpoint.port !== String(port) ||
      endpoint.username !== "" ||
      endpoint.password !== "" ||
      endpoint.search !== "" ||
      endpoint.hash !== "" ||
      !path.test(endpoint.pathname)) {
    throw new Error("The fixture debugging endpoint is invalid.");
  }
  endpoint.hostname = "127.0.0.1";
  return endpoint.href;
}

function isSyntheticDocumentUrl(value) {
  if (value === "about:blank") return true;
  if (typeof value !== "string" || !value.startsWith("data:")) return false;
  const comma = value.indexOf(",");
  if (comma <= 5) return false;
  const metadata = value.slice(5, comma);
  const mime = metadata.split(";", 1)[0].toLowerCase();
  return mime === "text/html";
}

function validateBinding(binding) {
  if (!binding ||
      !Number.isSafeInteger(binding.port) ||
      binding.port < 1 ||
      binding.port > 65_535 ||
      !Number.isSafeInteger(binding.processId) ||
      binding.processId < 1 ||
      !/^[a-f\d]{32}$/i.test(binding.targetId) ||
      typeof binding.getNativeIdentity !== "function" ||
      typeof binding.getListenerStatus !== "function" ||
      typeof binding.isCurrent !== "function") {
    throw new Error("The fixture debugging identity is invalid.");
  }
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

module.exports = { connectFixtureObservationDriver };
