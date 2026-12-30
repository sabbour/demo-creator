import assert from "node:assert/strict";
import test from "node:test";
import { AudienceWindow } from "../src/main/audience-window.js";
import { layoutDemoRehearsalAudience } from "../src/renderer/demo-rehearsal-layout.js";

function windowState(fullScreen = false, maximized = false) {
  const state = { fullScreen, maximized };
  return {
    state,
    isFullScreen: () => state.fullScreen,
    isMaximized: () => state.maximized,
    setFullScreen: (value: boolean) => { state.fullScreen = value; },
    maximize: () => { state.maximized = true; },
    unmaximize: () => { state.maximized = false; },
  };
}

test("audience restores windowed, maximized and already-fullscreen author states", () => {
  for (const [fullScreen, maximized] of [[false, false], [false, true], [true, false], [true, true]]) {
    const window = windowState(fullScreen, maximized);
    const audience = new AudienceWindow(window);
    audience.enter();
    audience.enter();
    assert.equal(window.state.fullScreen, true);
    assert.equal(audience.active, true);
    audience.leave();
    audience.leave();
    assert.deepEqual(window.state, { fullScreen, maximized });
    assert.equal(audience.active, false);
  }
});

test("native exit releases audience ownership; author fullscreen toggles independently", () => {
  const window = windowState(true);
  const audience = new AudienceWindow(window);
  audience.enter();
  window.state.fullScreen = false;
  assert.equal(audience.nativeChanged(), true);
  assert.equal(audience.nativeChanged(), false);
  audience.leave();
  assert.equal(window.state.fullScreen, false);
  audience.toggleAuthor();
  assert.equal(window.state.fullScreen, true);
  audience.toggleAuthor();
  assert.equal(window.state.fullScreen, false);
});

test("rehearsal canvas fits the Browser logical viewport and rescales without changing it", () => {
  const style = { left: "", top: "", width: "", height: "", transform: "", visibility: "",
    set cssText(value: string) { if (!value) for (const key of Object.keys(this)) if (key !== "cssText") Reflect.set(this, key, ""); },
    get cssText() { return this.width ? "set" : ""; } };
  const frames = { style };
  let bounds = { width: 600, height: 400 };
  const audience = { getBoundingClientRect: () => bounds };
  const viewport = { width: 1280, height: 800 };
  layoutDemoRehearsalAudience(audience, frames, false, viewport);
  assert.equal(frames.style.width, "1280px");
  assert.equal(frames.style.height, "800px");
  assert.equal(frames.style.transform, "scale(0.4375)");
  assert.equal(frames.style.left, "20px");
  assert.equal(frames.style.top, "25px");
  bounds = { width: 300, height: 200 };
  layoutDemoRehearsalAudience(audience, frames, false, viewport);
  assert.equal(frames.style.transform, "scale(0.2)");
  assert.equal(frames.style.left, "22px");
  assert.equal(frames.style.top, "20px");
  layoutDemoRehearsalAudience(audience, frames, true, viewport);
  assert.equal(frames.style.cssText, "");
  assert.equal(frames.style.transform, "");
  layoutDemoRehearsalAudience(audience, frames, true, viewport, { width: 1280, height: 800 });
  assert.equal(frames.style.width, "1280px");
  assert.equal(frames.style.transform, "scale(0.234375)");
  assert.equal(frames.style.top, "6.25px");
  bounds = { width: 20, height: 20 };
  layoutDemoRehearsalAudience(audience, frames, false, viewport);
  assert.equal(frames.style.visibility, "hidden");
});
