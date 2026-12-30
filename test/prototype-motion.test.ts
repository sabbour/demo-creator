import assert from "node:assert/strict";
import test from "node:test";
import { _electron as electron } from "playwright-core";
import { prototypeMotionSource } from "../src/shared/prototype-motion.js";

test("isolated motion paints intermediate frames, one click, progressive Unicode typing and replay", { timeout: 45_000 }, async () => {
  const app = await electron.launch({ executablePath: require("electron"), args: ["test/prototype-motion-electron.cjs"] });
  try {
    const page = await app.firstWindow();
    await page.setContent('<div id="root"><button id="click" style="position:absolute;left:20px;top:20px">Click</button><input id="field" style="position:absolute;left:250px;top:150px"><select id="select" style="position:absolute;left:250px;top:250px"><option value="a">A</option><option value="b">B</option></select></div>');
    await page.evaluate(() => { Object.assign(globalThis, { __name: Function("return function(target){return target}")() }); });
    await page.evaluate((source) => {
      const state = globalThis as typeof globalThis & { motion: ReturnType<typeof import("../src/shared/prototype-motion.js").prototypeMotion>; events: unknown[]; values: string[]; clicks: number };
      state.motion = (0, eval)(source);
      state.events = []; state.values = []; state.clicks = 0;
      document.addEventListener("demo-motion", (event) => state.events.push((event as CustomEvent).detail));
      document.querySelector("#click")!.addEventListener("click", () => { state.clicks++; });
      document.querySelector("#field")!.addEventListener("input", (event) => state.values.push((event.target as HTMLInputElement).value));
    }, prototypeMotionSource());
    await page.evaluate(() => {
      const state = globalThis as typeof globalThis & { motion: ReturnType<typeof import("../src/shared/prototype-motion.js").prototypeMotion> };
      void state.motion.run({ target: "click", kind: "click", element: () => document.querySelector<HTMLElement>("#click")! });
    });
    await page.waitForTimeout(180);
    assert.equal(await page.locator("[data-demo-motion-pointer]").count(), 1);
    assert.ok(await page.locator("[data-demo-motion-pointer]").evaluate((element) => (element as HTMLElement).style.transform !== "translate(0px, 0px)"));
    await page.waitForFunction(() => (globalThis as typeof globalThis & { clicks: number }).clicks === 1);
    assert.equal(await page.evaluate(() => (globalThis as typeof globalThis & { clicks: number }).clicks), 1);
    const events = await page.evaluate(() => (globalThis as typeof globalThis & { events: { phase: string }[] }).events);
    assert.ok(events.filter((item) => item.phase === "approach").length > 2);
    assert.ok(events.findIndex((item) => item.phase === "press") < events.findIndex((item) => item.phase === "release"));
    assert.ok(events.findIndex((item) => item.phase === "release") < events.findIndex((item) => item.phase === "activate"));
    await page.evaluate(() => {
      const state = globalThis as typeof globalThis & { motion: ReturnType<typeof import("../src/shared/prototype-motion.js").prototypeMotion> };
      void state.motion.run({ target: "field", kind: "type", input: "A😀 B", element: () => document.querySelector<HTMLElement>("#field")! });
    });
    await page.waitForFunction(() => (globalThis as typeof globalThis & { values: string[] }).values.length >= 2);
    assert.notEqual(await page.locator("#field").inputValue(), "A😀 B");
    await page.waitForFunction(() => (document.querySelector("#field") as HTMLInputElement).value === "A😀 B");
    assert.deepEqual(await page.evaluate(() => (globalThis as typeof globalThis & { values: string[] }).values), ["A", "A😀", "A😀 ", "A😀 B"]);
    await page.evaluate(() => {
      const state = globalThis as typeof globalThis & { motion: ReturnType<typeof import("../src/shared/prototype-motion.js").prototypeMotion> };
      state.motion.reset();
    });
    assert.equal(await page.locator("[data-demo-motion-pointer]").count(), 0);
    await page.evaluate(() => {
      const state = globalThis as typeof globalThis & { motion: ReturnType<typeof import("../src/shared/prototype-motion.js").prototypeMotion> };
      void state.motion.run({ target: "select", kind: "select", input: "b", element: () => document.querySelector<HTMLElement>("#select")! });
    });
    await page.locator('[role="listbox"]').waitFor();
    await page.locator('[data-demo-motion-choice]').waitFor();
    await page.waitForFunction(() => (document.querySelector("#select") as HTMLSelectElement).value === "b");
    await page.setViewportSize({ width: 960, height: 720 });
    await page.evaluate(() => {
      const state = globalThis as typeof globalThis & { motion: ReturnType<typeof import("../src/shared/prototype-motion.js").prototypeMotion> };
      state.motion.reset();
      const target = document.createElement("button");
      target.id = "offscreen"; target.textContent = "Offscreen"; target.style.cssText = "position:absolute;top:1800px;left:20px";
      document.body.append(target);
    });
    await page.evaluate(() => {
      const state = globalThis as typeof globalThis & { motion: ReturnType<typeof import("../src/shared/prototype-motion.js").prototypeMotion> };
      void state.motion.run({ target: "offscreen", kind: "click", element: () => document.querySelector<HTMLElement>("#offscreen")! });
    });
    await page.waitForFunction(() => scrollY > 0);
    await page.waitForFunction(() => (globalThis as typeof globalThis & { events: { target: string; phase: string }[] }).events.some((event) => event.target === "offscreen" && event.phase === "activate"));
    await page.evaluate(() => {
      const state = globalThis as typeof globalThis & { motion: ReturnType<typeof import("../src/shared/prototype-motion.js").prototypeMotion> };
      state.motion.reset();
      const blocker = document.createElement("div");
      blocker.id = "blocker"; blocker.style.cssText = "position:fixed;inset:0;z-index:100";
      document.body.append(blocker);
    });
    assert.equal(await page.evaluate(async () => {
      const state = globalThis as typeof globalThis & { motion: ReturnType<typeof import("../src/shared/prototype-motion.js").prototypeMotion> };
      try { await state.motion.run({ target: "offscreen", kind: "click", element: () => document.querySelector<HTMLElement>("#offscreen")! }); return ""; }
      catch (error) { return (error as Error).message; }
    }), "The preview target is obstructed.");
    await page.evaluate(() => {
      const state = globalThis as typeof globalThis & { motion: ReturnType<typeof import("../src/shared/prototype-motion.js").prototypeMotion> };
      document.querySelector("#blocker")!.remove();
      void state.motion.run({ target: "offscreen", kind: "click", element: () => document.querySelector<HTMLElement>("#offscreen")! }).catch(() => undefined);
      state.motion.cancel();
    });
    assert.equal(await page.evaluate(() => (globalThis as typeof globalThis & { events: { target: string; phase: string }[] }).events.filter((event) => event.target === "offscreen" && event.phase === "activate").length), 1);
    await page.evaluate(() => {
      const state = globalThis as typeof globalThis & { motion: ReturnType<typeof import("../src/shared/prototype-motion.js").prototypeMotion> };
      state.motion.reset();
      document.querySelector("#offscreen")!.remove();
      const panel = document.createElement("div");
      panel.style.cssText = "position:fixed;left:20px;top:20px;width:150px;height:100px;overflow:auto";
      panel.innerHTML = '<div style="height:300px"></div><button id="nested">Nested</button>';
      document.body.append(panel);
    });
    await page.evaluate(() => {
      const state = globalThis as typeof globalThis & { motion: ReturnType<typeof import("../src/shared/prototype-motion.js").prototypeMotion> };
      void state.motion.run({ target: "nested", kind: "click", element: () => document.querySelector<HTMLElement>("#nested")! });
    });
    await page.waitForFunction(() => (document.querySelector("#nested") as HTMLElement).parentElement!.scrollTop > 0);
    await page.waitForFunction(() => (globalThis as typeof globalThis & { events: { target: string; phase: string }[] }).events.some((event) => event.target === "nested" && event.phase === "activate"));
  } finally { await app.close(); }
});
