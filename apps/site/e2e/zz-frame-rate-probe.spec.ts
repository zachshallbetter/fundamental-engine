import { test } from "./fixtures";

// TEMPORARY diagnostic, not for merge: why does the engine run at under one frame a second on
// WebKit in CI? Separates the browser's own frame pacing from the cost of the page's frame work.
test.describe.configure({ mode: "serial" });

const WINDOW = 6000;

for (const path of ["/robots.txt", "/ai-evidence", "/engine-tour", "/lab"]) {
  test(`frame-rate probe ${path}`, async ({ page, browserName }) => {
    await page.addInitScript(() => {
      const raf = window.requestAnimationFrame.bind(window);
      const st = { frames: 0, cbs: 0, busy: 0, max: 0, lagSum: 0, lagMax: 0, lagN: 0 };
      (window as any).__probe = st;
      // every callback the PAGE schedules, timed
      window.requestAnimationFrame = (cb: FrameRequestCallback) =>
        raf((t) => {
          const a = performance.now();
          try {
            cb(t);
          } finally {
            const d = performance.now() - a;
            st.cbs++;
            st.busy += d;
            if (d > st.max) st.max = d;
          }
        });
      // the browser's own pacing: an empty loop on the untouched rAF
      const tick = () => {
        st.frames++;
        raf(tick);
      };
      raf(tick);
      // main-thread lag: how late a 50 ms timer fires
      let due = performance.now() + 50;
      setInterval(() => {
        const late = Math.max(0, performance.now() - due);
        st.lagSum += late;
        st.lagN++;
        if (late > st.lagMax) st.lagMax = late;
        due = performance.now() + 50;
      }, 50);
    });
    await page.goto(path);
    if (path === "/ai-evidence") {
      await page.evaluate(() => (document.querySelector("[data-field-boundary]") as HTMLElement | null)?.scrollIntoView());
    }
    await page.waitForTimeout(3000); // past boot
    const engineFrame = () =>
      page.evaluate(() => {
        const root = document.querySelector("field-root") as any;
        const f = root?.snapshot?.().frame;
        if (typeof f === "number") return f;
        try {
          return JSON.parse(document.querySelector("[data-ai-json]")?.textContent ?? "").frame ?? -1;
        } catch {
          return -1;
        }
      });
    await page.evaluate(() => Object.assign((window as any).__probe, { frames: 0, cbs: 0, busy: 0, max: 0, lagSum: 0, lagMax: 0, lagN: 0 }));
    const e0 = await engineFrame();
    await page.waitForTimeout(WINDOW);
    const e1 = await engineFrame();
    const st = await page.evaluate(() => (window as any).__probe);
    const info = await page.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = 1280;
      c.height = 720;
      const g = c.getContext("2d")!;
      let a = performance.now();
      for (let i = 0; i < 2000; i++) {
        g.fillStyle = `rgba(${i % 255},80,200,0.5)`;
        g.beginPath();
        g.arc((i * 37) % 1280, (i * 91) % 720, 3, 0, 6.283);
        g.fill();
      }
      g.getImageData(0, 0, 1, 1); // force the draws to land
      const draw = performance.now() - a;
      a = performance.now();
      g.getImageData(0, 0, 1280, 720);
      const read = performance.now() - a;
      const gl = document.createElement("canvas").getContext("webgl");
      const dbg = gl?.getExtension("WEBGL_debug_renderer_info");
      return {
        draw: Math.round(draw),
        read: Math.round(read),
        gl: gl ? String(dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) : "none",
        cores: navigator.hardwareConcurrency,
        dpr: devicePixelRatio,
        canvases: [...document.querySelectorAll("canvas")].map((k) => `${k.width}x${k.height}`).join(","),
        shadowCanvases: [...document.querySelectorAll("field-root")].map((r) => [...(r.shadowRoot?.querySelectorAll("canvas") ?? [])].map((k) => `${k.width}x${k.height}`).join(",")).join("|"),
        animations: document.getAnimations().length,
      };
    });
    const s = WINDOW / 1000;
    console.log(
      `RATE ${browserName} ${path}: browser ${(st.frames / s).toFixed(1)} frames/s; engine ${e0 < 0 ? "n/a" : ((e1 - e0) / s).toFixed(1) + " frames/s"}; ` +
        `page rAF callbacks ${(st.cbs / s).toFixed(1)}/s, ${Math.round(st.busy / s)} ms busy per s, longest ${Math.round(st.max)} ms; ` +
        `timer lag avg ${Math.round(st.lagSum / Math.max(1, st.lagN))} ms, max ${Math.round(st.lagMax)} ms; ` +
        `2000 arcs ${info.draw} ms, full readback ${info.read} ms; gl ${info.gl}; cores ${info.cores}; dpr ${info.dpr}; ` +
        `canvases [${info.canvases}] shadow [${info.shadowCanvases}]; css animations ${info.animations}`,
    );
  });
}
