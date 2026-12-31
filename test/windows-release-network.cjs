const { app, net, session } = require("electron");
const path = require("node:path");
const { mkdir } = require("node:fs/promises");
const setup = require("../dist/main/release-setup.cjs");

const work = process.env.DEMO_CREATOR_NETWORK_TEST_DIR;
if (!work) throw new Error("Missing network test directory.");
app.setPath("userData", path.join(work, "profile"));
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  setup.installReleaseNetworkGuard(session.defaultSession);
  const redirects = [];
  session.defaultSession.webRequest.onBeforeRedirect({ urls: ["https://*/*"] }, (details) => {
    redirects.push(details.redirectURL);
    console.log(`redirect: ${new URL(details.url).origin} -> ${new URL(details.redirectURL).origin}`);
  });
  for (const key of ["copilot", "foundry"]) {
    const item = setup.releaseManifest[key];
    const file = path.join(work, `${key}.tgz`);
    if (key === "copilot") {
      const response = await net.fetch(item.url, { method: "HEAD", redirect: "follow" });
      console.log(`${key}: HEAD ${response.status}`);
      if (response.status !== 200) throw new Error(`${key} HEAD returned ${response.status}`);
      if (!redirects.some((url) => new URL(url).hostname === "release-assets.githubusercontent.com")) throw new Error("Missing GitHub asset redirect.");
      console.log("copilot: redirect https://release-assets.githubusercontent.com");
    }
    const source = await setup.downloadReleaseDependency(item, file, (url, destination) => setup.downloadReleaseArchive(url, destination, 5, net.fetch));
    console.log(`${key}: source ${new URL(source).origin}`);
    const hash = await setup.hashFile(file, item.sha512 ? "sha512" : "sha256", item.sha512 ? "base64" : "hex");
    if (hash !== (item.sha512 ?? item.sha256)) throw new Error(`${key} archive digest mismatch: ${hash}`);
    console.log(`${key}: ${hash}`);
    const extracted = path.join(work, key);
    await mkdir(extracted, { recursive: true });
    await setup.extractReleasePayload(file, item, extracted);
    for (const [name, expected] of Object.entries(item.files)) {
      const actual = await setup.hashFile(path.join(extracted, name));
      if (actual !== expected) throw new Error(`${key} ${name} digest mismatch: ${actual}`);
    }
    console.log(`${key}: ${Object.keys(item.files).length} extracted file hashes matched`);
  }
}).then(() => app.exit(0), (error) => {
  console.error(error);
  app.exit(1);
});
