import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";

// The live manual + the field shell, across the three routes that run it: / (the slimmed homepage —
// hero, install, the real-interface proof), /engine-tour (the full force-by-force manual, moved off the
// homepage in the restructure), and /eli5 (the plain-language homepage). All three share the field shell
// (<field-root>, HomeRuntime, StageFieldOverlay), so boot + no-errors pin over all of them; the sections
// a page lacks skip by *checking the DOM* (skipUnless), not by hardcoding a route list — so the slimmed
// homepage runs the boot/no-errors invariant and skips the manual-stage ones it no longer carries.
// Pins the behaviors the home QA audit verified (and the two bugs it fixed): the engine boots and
// seeds, every chip-bearing stage gets its traced field-line canvas (preset compositions included),
// the install chip copies, body chips drag with a real pointer, agitate fires a shock ring, the
// natural-field picker drives the overlay surface while in view and releases it on leave, the
// accretion vessel genuinely fills (--load is engine-written — the data-feedback regression), and
// the atom inspector opens on dwell+click. Sections one page lacks skip by *checking the DOM*, not
// by hardcoding a route list — if /eli5 grows an install chip tomorrow, it gets covered for free.

/** Skip the current test when the page doesn't render the section under test. */
async function skipUnless(page: Page, selector: string, what: string) {
  test.skip((await page.locator(selector).count()) === 0, `${what} — not on this page`);
}

for (const route of ["/", "/engine-tour", "/eli5"] as const) {
  test.describe(`${route} (the live manual)`, () => {
    test.beforeEach(async ({ page }) => {
      await page.goto(route);
    });

    test("boots clean: engine runs, every chip-bearing stage is traced, no errors", async ({
      page,
    }) => {
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(String(e)));
      // the persisted engine simulates with a real particle pool
      await expect
        .poll(async () => page.evaluate(() => (document.querySelector("field-root") as any)?.particleCount?.() ?? 0))
        .toBeGreaterThan(50);
      // Every demo stage with a live chip gets a traced field-line canvas — the preset
      // compositions (blackhole, galaxy, …) included; every engine token has a probe config,
      // no exceptions. Deriving the expected set from the DOM (instead of a >=N threshold)
      // is the point: one silently missing canvas fails the count, which is how eight broken
      // stages once hid for months.
      // runs IN the page (Playwright serializes it): the chip stages that are missing
      // their canvas (or holding more than one), named by their stage label
      const untracedStages = () =>
        [...document.querySelectorAll(".stage")]
          .filter((s) => s.querySelector("[data-body], [data-preset]"))
          .filter((s) => s.querySelectorAll("canvas.stage-field").length !== 1)
          .map((s) => s.querySelector(".stage-label")?.textContent?.trim() ?? "unlabeled stage");
      // The manual stages only exist on the pages that carry the manual (/engine-tour, /eli5). On the
      // slimmed / homepage there are none — so gate the traced-canvas invariant on their presence, while
      // still pinning boot + no-errors on every route (a clean-boot regression guard for the home too).
      const stageCount = await page
        .locator(".stage:has([data-body]), .stage:has([data-preset])")
        .count();
      if (stageCount > 0) {
        // painting is time-sliced (it yields between stages), so the canvases land progressively
        await expect
          .poll(async () => page.evaluate(untracedStages), { timeout: 20000 })
          .toEqual([]);
      }
      expect(errors).toEqual([]);
    });

    test("the install chip copies the command", async ({ page }) => {
      await skipUnless(page, "[data-copy]", "install chip");
      // stub the clipboard (WebKit has no grantable clipboard permission) — the page's
      // .copied feedback only fires after writeText resolves, which is what we pin
      await page.evaluate(() => {
        Object.defineProperty(navigator.clipboard, "writeText", {
          value: () => Promise.resolve(),
          configurable: true,
        });
      });
      const chip = page.locator("[data-copy]").first();
      await chip.click();
      await expect(chip).toHaveClass(/copied/);
    });

    test("a body chip drags with a real pointer and moves with arrow keys", async ({ page, browserName }) => {
      await skipUnless(page, "[data-drag][data-body]", "draggable body chip");
      const chip = page.locator("[data-drag][data-body]").first();
      await chip.scrollIntoViewIfNeeded();
      const leftOf = () => chip.evaluate((el) => (el as HTMLElement).style.left);
      // Pointer path. HomeRuntime wires the [data-drag] pointer handler on its DEFERRED boot, so a drag
      // fired before boot is a silent no-op (the chip never moves) — the source of the chromium cold-start
      // flake. Retry the WHOLE gesture until the chip actually moves, racing neither the boot nor sparse
      // pointer delivery (same fix shape as the agitate test). WebKit under CI software rendering delivers
      // pointer moves too sparsely for the per-frame drag tracker to follow (the limitation backlog.spec
      // documents), so the pointer path is chromium + mobile; the keyboard path below covers WebKit.
      if (browserName !== "webkit") {
        await expect(async () => {
          const before = await leftOf();
          const box = (await chip.boundingBox())!;
          await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
          await page.mouse.down();
          await page.mouse.move(box.x + box.width / 2 + 70, box.y + box.height / 2 + 40, { steps: 6 });
          await page.mouse.up();
          expect(await leftOf(), "pointer drag moved the chip").not.toBe(before);
        }).toPass({ timeout: 15_000 });
      }
      // Keyboard path — browser-agnostic, the same handler nudges the chip right on ArrowRight. Retry to
      // clear the deferred-boot race (a pre-boot keypress is a silent no-op too). Capture `start` fresh
      // inside the loop so a stray warm-up press can't make the assertion falsely pass or fail.
      await chip.focus();
      await expect(async () => {
        const start = parseFloat((await leftOf()) || "0");
        await page.keyboard.press("ArrowRight");
        expect(parseFloat((await leftOf()) || "0"), "ArrowRight nudged the chip right").toBeGreaterThan(start);
      }).toPass({ timeout: 8_000 });
    });

    test("agitate kicks the target and fires a shock ring", async ({ page }) => {
      await skipUnless(page, "[data-agitate]", "agitate button");
      const btn = page.locator("[data-agitate]").first();
      await btn.scrollIntoViewIfNeeded();
      // HomeRuntime wires the [data-agitate] click handler on its (deferred) boot, and the shock
      // ring is transient (~700ms). A single click before boot is a silent no-op — the source of
      // the chromium flake. Retry the click until a ring fires, so we race neither the boot nor
      // the ring's lifetime.
      await expect(async () => {
        await btn.click();
        await expect(page.locator(".shock")).not.toHaveCount(0, { timeout: 1000 });
      }).toPass({ timeout: 15_000 });
    });

    test("the natural-field picker drives the overlay while in view and releases on leave", async ({
      page,
    }) => {
      await skipUnless(page, "[data-forcepick]", "natural-field picker");
      const picker = page.locator("[data-forcepick]");
      await picker.scrollIntoViewIfNeeded();
      // in view → the source body arms
      await expect
        .poll(async () =>
          page.evaluate(() => document.querySelector("[data-forcesource]")?.getAttribute("data-body")),
        )
        .not.toBeNull();
      // pick gravity → the overlay surface (streamlines) genuinely paints. The overlay canvas
      // is created by <field-root>'s deferred boot (Base.astro idle boot — a plain setTimeout
      // under WebKit), so it may not exist on the first poll iterations: report -1 until it
      // does rather than crashing the poll (a thrown evaluate aborts expect.poll for good).
      // The assertion still demands genuinely painted pixels within the window.
      await page.locator('.force-card[data-token="gravity"]').click();
      await expect
        .poll(
          async () =>
            page.evaluate(() => {
              const cvs = [...document.querySelectorAll<HTMLCanvasElement>("body > canvas")].pop();
              if (!cvs || cvs.width === 0 || cvs.height === 0) return -1; // not booted yet
              const d = cvs.getContext("2d")!.getImageData(0, 0, cvs.width, cvs.height).data;
              let n = 0;
              for (let i = 3; i < d.length; i += 400) if (d[i]! > 0) n++;
              return n;
            }),
          { timeout: 8000 },
        )
        .toBeGreaterThan(5);
      // leave → the source disarms (the picker releases the page)
      await page.evaluate(() => scrollTo(0, 0));
      await expect
        .poll(async () =>
          page.evaluate(() => document.querySelector("[data-forcesource]")?.getAttribute("data-body")),
        )
        .toBeNull();
    });

    test.slow("Contour Charge: charges with attention, discharges on the falling edge", async ({
      page,
    }) => {
      await skipUnless(page, "[data-chargetour]", "Contour Charge stage");
      const stage = page.locator("[data-chargetour]");
      await stage.scrollIntoViewIfNeeded();
      const ringLoad = () =>
        page.evaluate(() => {
          const svg = document.querySelector<SVGElement>('svg[data-field-visual-for="charge-title"]');
          return svg ? parseFloat(svg.style.getPropertyValue("--load") || "0") : -1;
        });
      // attend: hover the vessel — engagement gates the sink open and matter accretes;
      // the mirrored --load on the BOUND SVG is the proof the whole chain runs
      await page.locator("#charge-title").hover();
      await expect.poll(ringLoad, { timeout: 15000 }).toBeGreaterThan(0);
      // attention leaves: pointer far away → data-active drops → the engine discharges on
      // the falling edge (releases what it held; --load decays back toward 0). The mirrored
      // --load is a smoothly-decaying feedback value, so assert it falls to near-zero rather
      // than exact machine-zero — on a loaded CI runner it can still read ~0.05 mid-decay
      // within the window, which is the discharge working, not a stuck sink.
      await page.mouse.move(2, 2);
      await expect.poll(ringLoad, { timeout: 10000 }).toBeLessThan(0.1);
    });

    test("Field Surfaces readings stack additively on the overlay and restore on leave", async ({
      page,
    }) => {
      await skipUnless(page, "[data-rendertour] button[data-overlay-mode]", "Field Surfaces readings");
      const tour = page.locator("[data-rendertour]");
      await tour.scrollIntoViewIfNeeded();
      // Readiness gate for the chronic CI flake. The overlay only paints while the panel is in view —
      // initRenderTour() applies the reading stack behind an IntersectionObserver (threshold 0.4) and
      // setOverlay("off") whenever it isn't (GalleryRuntime.ts). Clicking before the engine boots or
      // before the observer reports inView still flips aria-pressed (pure DOM) but pushes no overlay, so
      // the pixel probe used to race the observer/scroll timing and read 0 on a contended runner.
      // Instead of inferring readiness, gate on the runtime's own data-rt-overlay signal (the count of
      // readings actually pushed to the surface) — deterministic regardless of how slow the observer is.
      await expect
        .poll(async () => page.evaluate(() => (document.querySelector("field-root") as any)?.particleCount?.() ?? 0), {
          timeout: 15000,
        })
        .toBeGreaterThan(0);
      // stack two readings — deformation grid + traced paths — over the default matter mode
      await tour.locator('button[data-overlay-mode="grid"]').click();
      await tour.locator('button[data-overlay-mode="path"]').click();
      await expect(tour.locator('button[data-overlay-mode="grid"]')).toHaveAttribute("aria-pressed", "true");
      await expect(tour.locator('button[data-overlay-mode="path"]')).toHaveAttribute("aria-pressed", "true");
      // the caption defines the last-touched reading (the in-place definition contract)
      await expect(tour.locator("[data-rt-caption]")).toContainText("path —");
      // both readings are genuinely pushed to the overlay surface (the observer has reported inView and
      // run() applied the stack) — the deterministic precondition for the pixel probe below
      await expect(tour).toHaveAttribute("data-rt-overlay", "2", { timeout: 15000 });
      // …and they genuinely paint on the overlay canvas (same painted-pixels probe as the picker test —
      // report -1 until the deferred boot creates the canvas)
      await expect
        .poll(
          async () =>
            page.evaluate(() => {
              const cvs = [...document.querySelectorAll<HTMLCanvasElement>("body > canvas")].pop();
              if (!cvs || cvs.width === 0 || cvs.height === 0) return -1; // not booted yet
              const d = cvs.getContext("2d")!.getImageData(0, 0, cvs.width, cvs.height).data;
              let n = 0;
              for (let i = 3; i < d.length; i += 400) if (d[i]! > 0) n++;
              return n;
            }),
          { timeout: 12000 },
        )
        .toBeGreaterThan(5);
      // leave → the panel releases the page field: the overlay surface clears. The page-wide field
      // flow lives on the UNDERLAY ('flow' render), not this overlay, so releasing the overlay genuinely
      // empties the front surface (the engine clears it and the element takes the canvas out of the
      // compositing tree — the Field-Surfaces-when-idle perf path). Gate on the runtime confirming the
      // release (data-rt-overlay back to 0) before probing the cleared canvas, for the same reason.
      await page.evaluate(() => scrollTo(0, 0));
      await expect(tour).toHaveAttribute("data-rt-overlay", "0", { timeout: 15000 });
      await expect
        .poll(
          async () =>
            page.evaluate(() => {
              const cvs = [...document.querySelectorAll<HTMLCanvasElement>("body > canvas")].pop();
              if (!cvs || cvs.width === 0 || cvs.height === 0) return 0;
              const d = cvs.getContext("2d")!.getImageData(0, 0, cvs.width, cvs.height).data;
              let n = 0;
              for (let i = 3; i < d.length; i += 400) if (d[i]! > 0) n++;
              return n;
            }),
          { timeout: 12000 },
        )
        .toBe(0);
    });

    test("the accretion vessel fills — the engine writes --load back (data-feedback)", async ({
      page,
      browserName,
    }) => {
      // accretion is simulation-time-bound: under full-suite CPU contention the engine's rAF
      // slows and capture takes longer in WALL time. Pacing, not weakening — the assertion is
      // unchanged; the poll just gets the time the physics actually needs on a loaded machine.
      test.slow();
      await skipUnless(page, "#bim-core", "accretion vessel");
      const core = page.locator("#bim-core");
      await expect(core).toHaveAttribute("data-feedback", "");
      await core.scrollIntoViewIfNeeded();
      // Read the engine's frame counter and pool beside --load, and print them pass or fail: a vessel
      // that stays empty with frames advancing is a capture problem, one with frames standing still
      // is an engine that is not running. On WebKit in CI this has taken over 30 s, or never filled.
      const read = () =>
        core.evaluate((el) => {
          const root = document.querySelector("field-root") as any;
          return {
            load: parseFloat((el as HTMLElement).style.getPropertyValue("--load")) || 0,
            frame: (root?.snapshot?.().frame as number | undefined) ?? -1,
            particles: (root?.particleCount?.() as number | undefined) ?? 0,
          };
        });
      const t0 = Date.now();
      const first = await read();
      let last = first;
      try {
        await expect.poll(async () => (last = await read()).load, { timeout: 30000 }).toBeGreaterThan(0);
      } finally {
        console.log(
          `VESSEL ${browserName} ${route}: --load ${last.load} after ${Date.now() - t0} ms, ` +
            `engine frames ${first.frame} to ${last.frame}, ${last.particles} particles`,
        );
      }
      // and the vessel's own meter mirrors it
      await expect
        .poll(async () =>
          page.evaluate(() =>
            parseFloat(document.querySelector<HTMLElement>(".stage:has(#bim-core) .meter i")?.style.width ?? "0"),
          ),
        )
        .toBeGreaterThan(0);
    });

    test("the atom inspector: dwell focuses a seeded particle, click opens the card, × closes", async ({
      page,
    }) => {
      const evidence = page.locator("#evidence .wf-plane");
      if (await evidence.count()) {
        await page.locator("#evidence").scrollIntoViewIfNeeded();
        const invitation = page.locator(".atom-ring");
        await expect(invitation).toBeVisible({ timeout: 20000 });
        await invitation.click();
        const card = page.locator(".atom-card");
        await expect(card).toBeVisible();
        await card.locator(".at-close").click();
        await expect(card).toBeHidden();
        return;
      }

      // find a seeded particle with the engine's own picker, then drive a real pointer to it
      const hit = await page.evaluate(async () => {
        const fr = document.querySelector("field-root") as any;
        // atoms seed async (cache-first); a cold browser with no IndexedDB cache seeds from
        // scratch, so give the scan up to ~20s rather than 10s before giving up.
        for (let tries = 0; tries < 80; tries++) {
          for (let y = 140; y < 700; y += 60) {
            for (let x = 80; x < 900; x += 60) {
              const a = fr.atomAt?.(x, y);
              if (a) return { x, y };
            }
          }
          await new Promise((r) => setTimeout(r, 250)); // atoms seed async (cache-first)
        }
        return null;
      });
      expect(hit).not.toBeNull();
      // settle the pointer and wait for the dwell to arm (the html gets .atom-armed);
      // then click with down/up ONLY — mouse.click() emits a move first, and any move
      // releases the focus (that's the inspector's design: no tooltip chasing the cursor)
      await page.mouse.move(hit!.x, hit!.y, { steps: 2 });
      const armed = expect.poll(
        async () => page.evaluate(() => document.documentElement.classList.contains("atom-armed")),
        { timeout: 6000 },
      );
      try {
        await armed.toBe(true);
      } catch {
        await page.mouse.move(hit!.x + 1, hit!.y); // one wiggle, then the dwell re-arms
        await armed.toBe(true);
      }
      await page.mouse.down();
      await page.mouse.up();
      const card = page.locator(".atom-card");
      await expect(card).toBeVisible();
      await card.locator(".at-close").click();
      await expect(card).toBeHidden();
    });

    test("the inbox proof is a real reading — the engine writes --d back to the data-feedback asks (#973)", async ({
      page,
    }) => {
      // gathering is simulation-time-bound (same pacing rationale as the accretion test): under
      // full-suite contention the rAF slows and the dots take longer in WALL time to collect.
      test.slow();
      await skipUnless(page, ".lp-inbox .lp-ask", "inbox proof");
      const rows = page.locator(".lp-inbox .lp-ask");
      await expect(rows).toHaveCount(4);
      // every ask is a DECLARED body on the page field: data-body + data-feedback, urgency → mass
      for (let i = 0; i < 4; i++) {
        await expect(rows.nth(i)).toHaveAttribute("data-body", "attract");
        await expect(rows.nth(i)).toHaveAttribute("data-feedback", "");
        expect(parseFloat((await rows.nth(i).getAttribute("data-strength")) ?? "0")).toBeGreaterThan(0);
      }
      // the hardcoded mock is gone: no authored inline --u anywhere on the rows
      expect(
        await rows.evaluateAll((els) => els.some((el) => (el as HTMLElement).style.getPropertyValue("--u"))),
      ).toBe(false);
      // readiness gate (the chromium cold-start pattern): the engine's deferred boot must have
      // seeded a real pool before any gathering can happen — same gate the boot test uses.
      await expect
        .poll(
          async () =>
            page.evaluate(() => (document.querySelector("field-root") as any)?.particleCount?.() ?? 0),
          { timeout: 30000 },
        )
        .toBeGreaterThan(50);
      // scroll the proof into view; the engine gathers matter at the asks and writes the reading
      // back INLINE as --d (engine-written provenance — the authored --u0 never appears there)
      await rows.first().scrollIntoViewIfNeeded();
      const d = (i: number) =>
        rows.nth(i).evaluate((el) => parseFloat((el as HTMLElement).style.getPropertyValue("--d")) || 0);
      await expect.poll(() => d(0), { timeout: 60000 }).toBeGreaterThan(0.05);
      // …and the hierarchy is the FIELD's: the urgent ask (mass 1.0) outweighs the idle one (0.24)
      await expect
        .poll(async () => (await d(0)) - (await d(3)), { timeout: 30000 })
        .toBeGreaterThan(0.02);
    });

    test("formation pills retune the whole field and the readout follows", async ({ page }) => {
      await skipUnless(page, '.form-pill[data-form="wells"]', "formation pills");
      const pill = page.locator('.form-pill[data-form="wells"]');
      await pill.scrollIntoViewIfNeeded();
      await pill.click();
      await expect(page.locator("#form-name")).toHaveText("wells");
    });
  });
}
