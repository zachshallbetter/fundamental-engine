import { test } from "./fixtures";

// TEMPORARY diagnostic, not for merge: which part of the page makes WebKit in CI paint at 2 frames/s?
// Each variant removes one suspect and reports the browser's own frame pacing.
test.describe.configure({ mode: "serial" });

const WINDOW = 5000;
const VARIANTS: Record<string, { dsf?: number; css?: string; fieldOff?: boolean }> = {
  "as shipped": {},
  "density 1": { dsf: 1 },
  "engine never loads": { fieldOff: true },
  "field canvas hidden": { css: "field-root { display: none !important; }" },
  "all canvases hidden": { css: "field-root, canvas { display: none !important; }" },
  "no blend, blur or filter": {
    css: "*, *::before, *::after { mix-blend-mode: normal !important; backdrop-filter: none !important; -webkit-backdrop-filter: none !important; filter: none !important; }",
  },
  "no css animation": { css: "*, *::before, *::after { animation: none !important; transition: none !important; }" },
  "density 1, no blend, blur or filter": {
    dsf: 1,
    css: "*, *::before, *::after { mix-blend-mode: normal !important; backdrop-filter: none !important; -webkit-backdrop-filter: none !important; filter: none !important; }",
  },
};

for (const path of ["/ai-evidence", "/lab"]) {
  for (const [name, v] of Object.entries(VARIANTS)) {
    test(`paint probe ${path} ${name}`, async ({ browser, browserName }) => {
      const context = await browser.newContext({
        baseURL: "http://localhost:4399",
        viewport: { width: 1280, height: 720 },
        ...(v.dsf ? { deviceScaleFactor: v.dsf } : browserName === "webkit" ? { deviceScaleFactor: 2 } : {}),
      });
      const page = await context.newPage();
      await page.addInitScript(
        ([css, off]) => {
          const raf = window.requestAnimationFrame.bind(window);
          const st = { frames: 0 };
          (window as any).__probe = st;
          const tick = () => {
            st.frames++;
            raf(tick);
          };
          raf(tick);
          if (css) {
            const add = () => {
              const s = document.createElement("style");
              s.textContent = css as string;
              document.head.appendChild(s);
            };
            if (document.head) add();
            else document.addEventListener("DOMContentLoaded", add);
          }
        },
        [v.css ?? "", !!v.fieldOff] as const,
      );
      if (v.fieldOff) await page.route("**/_astro/mount.*.js", (route) => route.abort());
      await page.goto(path);
      await page.waitForTimeout(3000);
      await page.evaluate(() => ((window as any).__probe.frames = 0));
      await page.waitForTimeout(WINDOW);
      const r = await page.evaluate(() => ({
        frames: (window as any).__probe.frames as number,
        dpr: devicePixelRatio,
        engine: !!customElements.get("field-root"),
        field: document.documentElement.dataset.field ?? "",
      }));
      console.log(
        `PAINT ${browserName} ${path} [${name}]: ${(r.frames / (WINDOW / 1000)).toFixed(1)} frames/s (dpr ${r.dpr}, engine loaded ${r.engine}, field "${r.field}")`,
      );
      await context.close();
    });
  }
}
