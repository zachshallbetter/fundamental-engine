import { test } from 'node:test';
import assert from 'node:assert/strict';
import { navFlowField, navGrid } from '@fundamental-engine/core';
import { STEP, MAX_CELLS, breakdown, costField, explainRoute, fluctuate, routeFrom } from './costs.mjs';
import { box, CELL } from './levels-fixture.mjs';

// 9 x 3 cells. A wall on the middle row leaves two equally long one-cell corridors, north and south.
const COLS = 9;
const N = 27;
const grid = () => navGrid(COLS * CELL, 3 * CELL, [box(2, 1, 5, 1)], CELL);
const cell = (x, y) => y * COLS + x;
const wall = [2, 3, 4, 5, 6].map((x) => cell(x, 1));
const paint = (cells, value) => {
  const s = new Array(N).fill(0);
  for (const c of cells) s[c] = value;
  return s;
};
const north = [2, 3, 4, 5, 6].map((x) => cell(x, 0));
const south = [2, 3, 4, 5, 6].map((x) => cell(x, 2));
const query = { start: cell(0, 1), goal: cell(8, 1), vias: { north: cell(4, 0), south: cell(4, 2) } };
const weights = { density: 500, exposure: 4000, attraction: 600 };
const side = (route) => (route.cells.some((c) => c < COLS) ? 'north' : 'south');
const neverBlocked = (g, cells) => cells.every((c) => !g.blocked[c]);

test('neutral input reproduces the NavGrid baseline on every cell', () => {
  const g = grid();
  const baseline = navFlowField(grid(), 8.5 * CELL, 1.5 * CELL);
  for (const [samples, w] of [[{}, {}], [{ density: paint(north, 0), exposure: paint(north, 0) }, weights]]) {
    const f = costField(g, query.goal, samples, w);
    assert.deepEqual([...f.dist], [...baseline.dist].map((d) => (d < 0 ? -1 : d * STEP)));
  }
  // Non-vacuity: a non-neutral sample does differ.
  assert.notDeepEqual([...costField(g, query.goal, { exposure: paint(north, 1) }, weights).dist], [...baseline.dist].map((d) => d * STEP));
});

test('equal costs break to the north corridor every time', () => {
  const r = explainRoute(grid(), { ...query, weights });
  assert.equal(r.candidates.north.cost.total, r.candidates.south.cost.total);
  assert.equal(side(r.chosen), 'north');
  assert.deepEqual(r.chosen.cells, explainRoute(grid(), { ...query, weights }).chosen.cells);
});

test('the breakdown accounts for the whole cost of each competing route', () => {
  const samples = { density: paint(north, 2), exposure: paint([cell(4, 2)], 0.5), attraction: paint([cell(4, 0)], 1) };
  const g = grid();
  const r = explainRoute(g, { ...query, samples, weights, revision: 7, seed: 3 });
  assert.deepEqual([r.revision, r.seed], [7, 3]);
  assert.deepEqual(r.candidates.north.cost, { steps: 10, base: 10000, density: 5000, exposure: 0, attraction: -600, total: 14400 });
  assert.deepEqual(r.candidates.south.cost, { steps: 10, base: 10000, density: 0, exposure: 2000, attraction: 0, total: 12000 });
  assert.equal(side(r.chosen), 'south');
  assert.equal(r.chosen.cost.total, costField(g, query.goal, samples, weights).dist[query.start]);
});

test('each influence alone switches the preferred route', () => {
  const g = grid();
  const mask = [...g.blocked];
  const switched = (samples) => side(explainRoute(g, { ...query, samples, weights }).chosen);
  assert.equal(switched({}), 'north');
  assert.equal(switched({ density: paint(north, 1) }), 'south');
  assert.equal(switched({ exposure: paint([cell(4, 0)], 0.1) }), 'south');
  assert.equal(switched({ attraction: paint(south, 0.1) }), 'south');
  assert.equal(switched({ density: paint(south, 1) }), 'north');
  assert.deepEqual([...g.blocked], mask);
});

test('maximum attraction cannot open a blocked cell, and a sealed goal stays unreachable', () => {
  const samples = { attraction: paint(wall, 1) };
  const r = explainRoute(grid(), { ...query, samples, weights });
  assert.ok(neverBlocked(grid(), r.chosen.cells));
  assert.equal(r.chosen.cost.attraction, 0);
  const sealed = navGrid(COLS * CELL, 3 * CELL, [box(7, 0, 1, 3)], CELL);
  const none = explainRoute(sealed, { ...query, samples: { attraction: paint([cell(7, 1)], 1) }, weights });
  assert.deepEqual([none.status, none.chosen, none.candidates.north], ['unreachable', null, null]);
  assert.equal(routeFrom(costField(grid(), wall[0]), query.start), null, 'a blocked goal has no field');
});

test('out-of-range and malformed input is rejected', () => {
  const run = (over) => () => explainRoute(grid(), { ...query, weights, ...over });
  for (const bad of [-0.1, 1.1, NaN, Infinity, undefined]) {
    const s = paint([], 0);
    s[3] = bad;
    assert.throws(run({ samples: { exposure: s } }), /exposure\[3\]/, String(bad));
  }
  assert.throws(run({ samples: { density: paint([1], 8.5) } }), /density\[1\]/);
  assert.throws(run({ samples: { density: [1, 2] } }), /27 samples/);
  assert.throws(run({ samples: { heat: paint([], 0) } }), /unknown influence/);
  assert.throws(run({ weights: { attraction: 1000 } }), /weight attraction/);
  assert.throws(run({ weights: { exposure: -1 } }), /weight exposure/);
  assert.throws(run({ weights: { density: 0.5 } }), /weight density/);
  assert.throws(run({ goal: N }), /off the grid/);
  assert.throws(() => costField({ cols: MAX_CELLS, rows: 2, blocked: [] }, 0), /bound/);
});

test('fluctuating input: repeatable by seed, bounded work, walls stay shut', () => {
  const g = grid();
  const open = N - wall.length;
  const run = (seed) => {
    const sides = [];
    for (let tick = 0; tick < 200; tick++) {
      const density = fluctuate(paint([...north, ...south], 2), { seed, tick, amount: 1, max: 8 });
      const r = explainRoute(g, { ...query, samples: { density }, weights, revision: tick, seed });
      assert.equal(r.revision, tick);
      assert.ok(neverBlocked(g, r.chosen.cells));
      assert.equal(r.work.expanded, open);
      assert.ok(r.work.pushed <= 4 * N + 1);
      sides.push(side(r.chosen));
    }
    return sides.join();
  };
  assert.equal(run(11), run(11));
  assert.notEqual(run(11), run(12));
  assert.ok(run(11).includes('north') && run(11).includes('south'), 'the preference really does move');
});

test('every reported route costs exactly what the field says, on random inputs', () => {
  const g = grid();
  for (let seed = 1; seed <= 50; seed++) {
    const samples = {
      density: fluctuate(paint([], 0), { seed, tick: 0, amount: 8, max: 8 }),
      exposure: fluctuate(paint([], 0), { seed, tick: 1, amount: 1, max: 1 }),
      attraction: fluctuate(paint([], 0), { seed, tick: 2, amount: 1, max: 1 }),
    };
    const f = costField(g, query.goal, samples, weights);
    const reference = bellmanFord(g, f.enter, query.goal);
    assert.deepEqual([...f.dist], reference);
    assert.equal(breakdown(routeFrom(f, query.start), samples, weights).total, reference[query.start]);
  }
});

/** An independent reference: relax every edge until nothing changes. */
function bellmanFord(g, enter, goal) {
  const dist = new Array(N).fill(Infinity);
  dist[goal] = 0;
  for (let again = true; again; ) {
    again = false;
    for (let a = 0; a < N; a++) {
      for (let b = 0; b < N; b++) {
        const apart = Math.abs((a % COLS) - (b % COLS)) + Math.abs(((a / COLS) | 0) - ((b / COLS) | 0));
        if (apart === 1 && !g.blocked[a] && !g.blocked[b] && dist[b] + enter[b] < dist[a]) {
          dist[a] = dist[b] + enter[b];
          again = true;
        }
      }
    }
  }
  return dist.map((d) => (d === Infinity ? -1 : d));
}
