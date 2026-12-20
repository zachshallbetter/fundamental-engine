/**
 * `flowBiasInto` and `navFlowAtInto` by name: the allocation-free forms the renderer's hot paths
 * call with a shared scratch vector. Each must give the same vector as its allocating twin, write
 * into the vector it is handed, and overwrite whatever was left there.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flowBias, flowBiasInto, makeFlowFocus } from './flow.ts';
import { navGrid, navFlowField, navFlowAt, navFlowAtInto } from './nav-grid.ts';

const STALE = (): { x: number; y: number } => ({ x: 123, y: -456 });

test('flowBiasInto: writes into the vector it is given and returns that same vector', () => {
  const out = STALE();
  const f = makeFlowFocus(100, 0, { radius: 200, strength: 1 });
  const got = flowBiasInto(out, 0, 0, f, 1);
  assert.equal(got, out);
  assert.deepEqual(out, { x: 0.5, y: 0 });
});

test('flowBiasInto: same vector as flowBias across a grid of points and gains', () => {
  const f = makeFlowFocus(240, 180, { radius: 160, strength: 1.4 });
  const out = STALE();
  for (let px = 0; px <= 480; px += 40) {
    for (let py = 0; py <= 360; py += 40) {
      for (const gain of [undefined, 0.6, 2]) {
        const want = gain === undefined ? flowBias(px, py, f) : flowBias(px, py, f, gain);
        const got = gain === undefined ? flowBiasInto(out, px, py, f) : flowBiasInto(out, px, py, f, gain);
        assert.deepEqual({ ...got }, want, `${px},${py} gain ${gain}`);
      }
    }
  }
});

test('flowBiasInto: zeroes a stale vector outside the radius, on it, and at the focus', () => {
  const f = makeFlowFocus(100, 100, { radius: 50, strength: 1 });
  for (const [px, py, where] of [[400, 100, 'outside'], [150, 100, 'on the radius'], [100, 100, 'at the focus']] as const) {
    assert.deepEqual(flowBiasInto(STALE(), px, py, f), { x: 0, y: 0 }, where);
  }
});

test('flowBiasInto: the default gain is 0.6', () => {
  const f = makeFlowFocus(100, 0, { radius: 200, strength: 1 });
  assert.deepEqual(flowBiasInto(STALE(), 0, 0, f), flowBiasInto(STALE(), 0, 0, f, 0.6));
  assert.ok(Math.abs(flowBiasInto(STALE(), 0, 0, f).x - 0.3) < 1e-12);
});

test('flowBiasInto: one scratch vector reused across calls carries nothing over', () => {
  const f = makeFlowFocus(100, 0, { radius: 200, strength: 1 });
  const scratch = STALE();
  flowBiasInto(scratch, 0, 0, f, 1);
  flowBiasInto(scratch, 900, 900, f, 1);
  assert.deepEqual(scratch, { x: 0, y: 0 });
});

const fenced = () =>
  navFlowField(navGrid(480, 480, [{ x: 200, y: 120, width: 40, height: 240 }]), 440, 240);

test('navFlowAtInto: writes into the vector it is given and returns that same vector', () => {
  const g = fenced();
  const out = STALE();
  const got = navFlowAtInto(out, g, 20, 240);
  assert.equal(got, out);
  assert.ok(Math.abs(Math.hypot(out.x, out.y) - 1) < 1e-9, 'a unit direction');
});

test('navFlowAtInto: same vector as navFlowAt across the whole grid', () => {
  const g = fenced();
  const out = STALE();
  let moving = 0;
  for (let x = 6; x < 480; x += 12) {
    for (let y = 6; y < 480; y += 12) {
      const want = navFlowAt(g, x, y);
      assert.deepEqual({ ...navFlowAtInto(out, g, x, y) }, want, `${x},${y}`);
      if (want.x !== 0 || want.y !== 0) moving++;
    }
  }
  assert.ok(moving > 100, 'the comparison covered real directions, not only zeros');
});

test('navFlowAtInto: zeroes a stale vector for every "stay put" case', () => {
  const noGoal = navGrid(480, 480);
  assert.deepEqual(navFlowAtInto(STALE(), noGoal, 50, 50), { x: 0, y: 0 }, 'no goal');
  const g = fenced();
  assert.deepEqual(navFlowAtInto(STALE(), g, -10, 50), { x: 0, y: 0 }, 'off the grid');
  assert.deepEqual(navFlowAtInto(STALE(), g, 220, 240), { x: 0, y: 0 }, 'inside the fence');
  assert.deepEqual(navFlowAtInto(STALE(), g, 440, 240), { x: 0, y: 0 }, 'at the goal');
  const sealed = navFlowField(
    navGrid(480, 480, [
      { x: 96, y: 96, width: 192, height: 24 }, { x: 96, y: 264, width: 192, height: 24 },
      { x: 96, y: 96, width: 24, height: 192 }, { x: 264, y: 96, width: 24, height: 192 },
    ]),
    440, 440,
  );
  assert.deepEqual(navFlowAtInto(STALE(), sealed, 192, 192), { x: 0, y: 0 }, 'sealed in, unreachable');
});

test('navFlowAtInto: does not modify the grid', () => {
  const g = fenced();
  const before = [g.goal, Array.from(g.dist).join(), Array.from(g.blocked).join()].join('|');
  const out = STALE();
  for (let i = 0; i < 200; i++) navFlowAtInto(out, g, 20 + (i % 400), 20 + ((i * 7) % 400));
  assert.equal([g.goal, Array.from(g.dist).join(), Array.from(g.blocked).join()].join('|'), before);
});
