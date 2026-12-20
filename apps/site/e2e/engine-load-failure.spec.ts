import { test, expect } from "./fixtures";

// The engine loads off the critical path, by a lazy import in Base.astro. When that load fails or is
// cancelled (offline, a blocked chunk, a reload while it is in flight) the page must stay the static
// site it already is, with no page error. Unguarded, it raised "Importing a module script failed" on
// WebKit, which failed /lab's saved-configs test in CI whenever its reload landed mid-import.
test("a failed engine load leaves a working static page and no page error", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  // `mount` is the elements package's own chunk, and on /lab only the lazy import asks for it
  let blocked = 0;
  await page.route("**/_astro/mount.*.js", (route) => {
    blocked++;
    return route.abort();
  });

  await page.goto("/lab");
  await expect(page.locator("#tabs"), "the page's own script still runs").toBeVisible();
  await expect.poll(() => blocked, "the engine chunk was requested, and blocked").toBeGreaterThan(0);
  await page.waitForTimeout(500); // let a rejection surface
  expect(await page.evaluate(() => !!customElements.get("field-root")), "the engine never arrived").toBe(false);
  expect(errors).toEqual([]);
});
