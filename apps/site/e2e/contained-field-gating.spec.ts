import { test, expect } from "./fixtures";

/**
 * Viewport gating for CONTAINED fields (#672 lane S2, Field Surfaces program §6.1 C-4).
 *
 * The unit tests pin the host contract — `hidden()` and the `onVisibility` subscription. This one
 * pins the thing that contract exists for, in a real browser: a card-scoped field must actually stop
 * doing work when its box scrolls out of view, and start again when it comes back.
 *
 * Frames are read from the engine's own frame counter, which the page prints into its JSON panel
 * about once a second (`field.query().frame`). An earlier version counted `style` mutations under
 * the box instead. Those are not frames: a mutation is recorded only when a feedback value changes
 * at three decimals, so the count swings from about 150 to 1200 per 1.2 s on one machine, and it
 * said nothing about how long a paused field takes to resume. That version waited a fixed 1.5 s
 * after each scroll and failed on WebKit in CI about every other run with "0 frames" in view.
 *
 * So this waits for the state it expects, up to a bound, and prints how long each change took.
 *
 * "Stopped" is judged over a long look, not two close reads. On WebKit in CI the engine has run at
 * under one frame a second (three frames in 4.5 to 7 s on another page of the same job), so a field
 * that is still running can show the same count 1.1 s apart. The first version of this check took
 * that for stopped, then saw one more frame and failed.
 */
test("a contained field runs in view, stops when scrolled away, and resumes when it returns", async ({ page, browserName }) => {
  await page.goto("/ai-evidence");

  const boundary = "[data-field-boundary]";
  await expect(page.locator(boundary).first(), "the page really does build a contained field").toBeAttached();

  /** The engine's frame counter as last printed, or -1 before the first print. */
  const frame = (): Promise<number> =>
    page.evaluate(() => {
      try {
        const f = JSON.parse(document.querySelector("[data-ai-json]")?.textContent ?? "").frame;
        return typeof f === "number" ? f : -1;
      } catch {
        return -1;
      }
    });
  const STEP = 1100; // just over the panel's 900 ms refresh, so two reads never share a print
  const BOUND = 20_000;
  const HOLD = 8000; // a running field advances within this even at the slowest rate seen in CI

  /** Wait until the counter is seen to advance; returns how long that took. */
  const untilRunning = async (what: string): Promise<number> => {
    const t0 = Date.now();
    let last = await frame();
    await expect
      .poll(async () => {
        await page.waitForTimeout(STEP);
        const now = await frame();
        const moved = last >= 0 && now > last;
        last = now;
        return moved;
      }, { message: what, intervals: [0], timeout: BOUND })
      .toBe(true);
    return Date.now() - t0;
  };
  /** Wait until the counter holds still for a whole HOLD; returns how long until that hold began. */
  const untilStopped = async (what: string): Promise<number> => {
    const t0 = Date.now();
    let last = await frame();
    let since = Date.now();
    await expect
      .poll(async () => {
        await page.waitForTimeout(STEP);
        const now = await frame();
        if (now !== last || now < 0) {
          last = now;
          since = Date.now();
        }
        return Date.now() - since >= HOLD;
      }, { message: what, intervals: [0], timeout: BOUND + HOLD })
      .toBe(true);
    return since - t0;
  };
  const scrollTo = (where: "box" | "top") =>
    page.evaluate(
      ([sel, w]) => (w === "box"
        ? (document.querySelector(sel as string) as HTMLElement).scrollIntoView()
        : window.scrollTo(0, 0)),
      [boundary, where] as const,
    );
  /** Where the box sits against the viewport, for the log line. */
  const place = () =>
    page.evaluate((sel) => {
      const r = (document.querySelector(sel) as HTMLElement).getBoundingClientRect();
      return `${Math.round(r.top)}..${Math.round(r.bottom)} of ${innerHeight}`;
    }, boundary);

  await scrollTo("box");
  const placeIn = await place();
  const started = await untilRunning("runs while its box is in view");
  // the rate it runs at here, for the log line: what "slow" means on this machine
  const f0 = await frame();
  await page.waitForTimeout(3 * STEP);
  const rate = (((await frame()) - f0) / ((3 * STEP) / 1000)).toFixed(1);

  await scrollTo("top");
  const placeAway = await place();
  // stopped ENTIRELY, not merely slow: the counter does not move at all for HOLD
  const stopped = await untilStopped("stops once the box is off-screen");

  await scrollTo("box");
  const resumed = await untilRunning("and comes back when the box returns");

  console.log(
    `GATING ${browserName}: in view at ${placeIn}, running after ${started} ms at ${rate} frames/s; ` +
      `away at ${placeAway}, last frame ${stopped} ms after scrolling, then none for ${HOLD} ms; ` +
      `resumed after ${resumed} ms`,
  );
});
