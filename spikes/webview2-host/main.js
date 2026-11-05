// Standalone Electron harness for the WebView2 host spike.
// Usage: electron . --mode=none|flag|api|both|copilot [--fresh] [--auto] [--wait=40] [--url=https://...]
const { app, BrowserWindow, screen } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { WebView2Host, runtimeVersion } = require('./build/Release/webview2_host.node');

const argv = Object.fromEntries(
  process.argv.slice(1).filter((a) => a.startsWith('--')).map((a) => {
    const [k, v] = a.slice(2).split('=');
    return [k, v ?? true];
  }),
);
const mode = argv.mode || 'flag';
const url = argv.url || 'https://ms.portal.azure.com';
const waitSec = Number(argv.wait || 40);
const TOOLBAR_DIP = 48;
const SSO_FLAG = '--enable-features=msSingleSignOnOSForPrimaryAccountIsShared';
const COPILOT_ARGS =
  '--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required ' + SSO_FLAG;

const MODES = {
  none: { args: '', allowSso: false },
  flag: { args: SSO_FLAG, allowSso: false },
  api: { args: '', allowSso: true },
  both: { args: SSO_FLAG, allowSso: true },
  copilot: { args: COPILOT_ARGS, allowSso: false },
};

const resultsDir = path.join(__dirname, 'results');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(`[spike:${mode}]`, ...a);

// Privacy: only host, path, title and structural signals. No cookies, storage, or page text.
const PROBE = `(() => {
  const isLogin = /login\\.(microsoftonline|live)\\.com$/.test(location.hostname);
  return {
    host: location.hostname,
    path: location.pathname,
    title: document.title,
    isLoginHost: isLogin,
    hasPasswordInput: !!document.querySelector('input[type=password]'),
    hasAccountTiles: !!document.querySelector('#tilesHolder, [data-test-id="accountList"], .table[role=listbox]'),
    portalShell: !!document.querySelector('[class*="fxs-"]'),
    visibleTextLength: (document.body && document.body.innerText || '').length,
    headings: document.querySelectorAll('h1,h2,h3,[role=heading]').length,
  };
})()`;

function pngSize(buf) {
  return buf.length > 24 ? { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) } : null;
}

function physicalBounds(win) {
  const [cw, ch] = win.getContentSize();
  const s = screen.getDisplayMatching(win.getBounds()).scaleFactor;
  return { x: 0, y: Math.round(TOOLBAR_DIP * s), width: Math.round(cw * s), height: Math.round((ch - TOOLBAR_DIP) * s), scale: s };
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function main() {
  const cfg = MODES[mode];
  if (!cfg) throw new Error(`unknown mode ${mode}`);
  fs.mkdirSync(resultsDir, { recursive: true });
  const userDataFolder = path.join(app.getPath('userData'), `ref-browser-${mode}`);
  if (argv.fresh) fs.rmSync(userDataFolder, { recursive: true, force: true });

  const result = { mode, url, config: cfg, startedAt: new Date().toISOString(), electron: process.versions.electron, runtime: runtimeVersion() };
  const win = new BrowserWindow({ width: 1200, height: 800, title: `WebView2 host spike (${mode})`, webPreferences: { sandbox: true, contextIsolation: true } });
  // The default Windows menu bar lives inside the client area but outside getContentSize(),
  // which would shift the WebView2 child window upward over the toolbar.
  win.removeMenu();
  await win.loadFile(path.join(__dirname, 'index.html'));

  const b = physicalBounds(win);
  result.scaleFactor = b.scale;
  const host = new WebView2Host(win.getNativeWindowHandle(), {
    userDataFolder,
    additionalBrowserArguments: cfg.args,
    allowSso: cfg.allowSso,
    bounds: b,
  });
  const t0 = Date.now();
  result.init = await host.init();
  result.initMs = Date.now() - t0;
  log('ready', result.init.browserVersion, `${result.initMs}ms`);

  const relayout = () => {
    const p = physicalBounds(win);
    host.setBounds(p.x, p.y, p.width, p.height);
  };
  win.on('resize', relayout);
  win.on('move', () => host.notifyParentMoved());
  screen.on('display-metrics-changed', relayout);
  let closed = false;
  win.on('close', () => {
    if (!closed) {
      closed = true;
      host.close();
    }
  });

  const navStart = Date.now();
  result.firstNavigation = await host.navigate(url).catch((e) => ({ error: String(e) }));
  result.firstNavigationMs = Date.now() - navStart;

  if (!argv.auto) {
    log('interactive mode; close the window to exit');
    const timer = setInterval(() => {
      if (closed) return clearInterval(timer);
      const s = host.state();
      log(new URL(s.source || 'about:blank').host, 'nav', s.navCount, 'focus', s.gotFocus, s.lostFocus, s.moveFocusRequested);
    }, 10000);
    return;
  }

  // Record the host sequence (redirect chain) without query strings.
  const hosts = [];
  for (let i = 0; i < waitSec; i++) {
    await sleep(1000);
    const src = host.state().source;
    let h = '';
    try {
      h = new URL(src).host;
    } catch {}
    if (hosts[hosts.length - 1] !== h) hosts.push(h);
  }
  result.hostSequence = hosts;
  result.probe = JSON.parse(await host.executeScript(PROBE));
  const shot = await host.capturePreview();
  fs.writeFileSync(path.join(resultsDir, `${mode}-portal.png`), shot);
  result.capture = { bytes: shot.length, ...pngSize(shot) };

  try {
    await host.callCdp('Accessibility.enable');
    const ax = JSON.parse(await host.callCdp('Accessibility.getFullAXTree'));
    const roles = {};
    for (const n of ax.nodes || []) {
      const r = n.role && n.role.value;
      if (r) roles[r] = (roles[r] || 0) + 1;
    }
    result.axSnapshot = { nodes: (ax.nodes || []).length, topRoles: Object.entries(roles).sort((a, c) => c[1] - a[1]).slice(0, 8) };
  } catch (e) {
    result.axSnapshot = { error: String(e) };
  }

  // Resize: the child window and the capture must follow the Electron window.
  win.setSize(900, 600);
  await sleep(1500);
  const resized = await host.capturePreview();
  fs.writeFileSync(path.join(resultsDir, `${mode}-resized.png`), resized);
  const rb = physicalBounds(win);
  result.resize = { expected: { width: rb.width, height: rb.height }, capture: pngSize(resized), state: host.state() };

  // Focus: programmatic move into WebView2, then back to the Electron renderer.
  win.focus();
  await sleep(300);
  const focusOk = host.focus();
  await sleep(700);
  const afterIn = host.state();
  win.webContents.focus();
  const active = await win.webContents.executeJavaScript("document.getElementById('probe').focus(); document.activeElement && document.activeElement.id");
  await sleep(700);
  const afterOut = host.state();
  host.focus();
  await sleep(500);
  const released = host.releaseFocus();
  win.webContents.focus();
  await sleep(700);
  const afterRelease = host.state();
  result.focus = {
    release: { call: released, gotFocus: afterRelease.gotFocus, lostFocus: afterRelease.lostFocus, hostHwndHasFocus: afterRelease.hostHwndHasFocus },
    moveFocusCall: focusOk,
    into: { gotFocus: afterIn.gotFocus, lostFocus: afterIn.lostFocus, hostHwndHasFocus: afterIn.hostHwndHasFocus },
    back: { gotFocus: afterOut.gotFocus, lostFocus: afterOut.lostFocus, hostHwndHasFocus: afterOut.hostHwndHasFocus, rendererActive: active },
  };

  // Crash: kill the renderer through CDP, then check recovery by navigating again.
  host.callCdp('Page.crash').catch(() => {});
  await sleep(2500);
  const crashed = host.state();
  const recover = await host.navigate('about:blank').catch((e) => ({ error: String(e) }));
  result.crash = { processFailures: crashed.processFailures, kind: crashed.lastProcessFailedKind, recoverNavigation: recover };

  // Cleanup: browser process must exit after close.
  const pid = host.state().browserProcessId;
  closed = true;
  result.closeReturned = host.close();
  let exitedAfterMs = null;
  for (let i = 0; i < 20; i++) {
    await sleep(250);
    if (!alive(pid)) {
      exitedAfterMs = (i + 1) * 250;
      break;
    }
  }
  result.cleanup = { browserProcessId: pid, exitedAfterMs };
  result.finishedAt = new Date().toISOString();
  fs.writeFileSync(path.join(resultsDir, `${mode}.json`), JSON.stringify(result, null, 2));
  log('done', JSON.stringify({ hosts, probe: result.probe }));
  win.destroy();
  app.quit();
}

app.whenReady().then(() =>
  main().catch((e) => {
    console.error('[spike] failed', e);
    fs.mkdirSync(resultsDir, { recursive: true });
    fs.writeFileSync(path.join(resultsDir, `${mode}-error.txt`), String(e && e.stack ? e.stack : e));
    app.exit(1);
  }),
);
app.on('window-all-closed', () => app.quit());
