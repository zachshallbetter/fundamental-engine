import { test } from 'node:test';
import assert from 'node:assert/strict';
import { costField } from './costs.mjs';
import { createGoalFields, stepField } from './goal-fields.mjs';
import { COLS, ROOM_GOAL, createScenario, mismatches, surface } from './scale.mjs';

const key = { surface: 'hall', revision: 1, costs: 'steps', goal: 5 };
const build = () => stepField(surface(false), 5);

test('the key is surface, goal, costs and topology revision', () => {
  const cache = createGoalFields();
  const first = cache.get(key, build);
  assert.equal(cache.get(key, build), first);
  for (const other of [{ surface: 'annex' }, { goal: 6 }, { costs: 'cost:2' }]) {
    assert.notEqual(cache.get({ ...key, ...other }, build), first, JSON.stringify(other));
  }
  assert.deepEqual(cache.stats, { hits: 1, misses: 4, invalidations: 0, evictions: 0 });
  // A new revision drops this surface's fields and leaves the other surface's alone.
  assert.notEqual(cache.get({ ...key, revision: 2 }, build), first);
  assert.equal(cache.stats.invalidations, 3);
  assert.equal(cache.size, 2);
});

test('a cost change is a different key, and matches its own cold rebuild', () => {
  const cache = createGoalFields();
  const grid = surface(false);
  const exposure = new Array(grid.dist.length).fill(0).map((_, i) => (i % COLS < 13 ? 1 : 0));
  const weighted = () => costField(grid, ROOM_GOAL, { exposure }, { exposure: 3000 });
  const plain = cache.get({ ...key, goal: ROOM_GOAL }, () => stepField(grid, ROOM_GOAL));
  const costly = cache.get({ ...key, goal: ROOM_GOAL, costs: 'cost:1' }, weighted);
  assert.deepEqual([...costly.dist], [...weighted().dist]);
  assert.notEqual(costly.dist[0], plain.dist[0] * 1000);
});

test('retention is bounded and the least recently used field goes first', () => {
  const cache = createGoalFields({ capacity: 2 });
  for (const goal of [1, 2, 1, 3, 1, 2]) cache.get({ ...key, goal }, build);
  assert.deepEqual(cache.stats, { hits: 2, misses: 4, invalidations: 0, evictions: 2 });
  assert.equal(cache.size, 2);
  assert.throws(() => createGoalFields({ capacity: 0 }), /capacity/);
});

test('shared fields equal a cold rebuild on every tick, through goal changes and a closed exit', () => {
  for (const placement of ['clustered', 'dispersed']) {
    const s = createScenario({ agents: 60, mode: 'changing', placement, strategy: 'shared' });
    let cutOff = 0;
    for (let t = 0; t < 120; t++) {
      s.step();
      assert.deepEqual(mismatches(s), [], `tick ${t}`);
      const room = s.bodies.filter((b) => b.goal === ROOM_GOAL);
      if (s.doorClosed) {
        cutOff += room.filter((b) => !b.reachable && !b.dir.x && !b.dir.y).length;
      } else {
        assert.ok(room.every((b) => b.reachable), `open door, tick ${t}`);
      }
    }
    assert.ok(cutOff > 0, 'agents outside the shut room are reported unreachable and hold still');
    assert.ok(s.cache.stats.invalidations > 0 && s.cache.stats.hits > 0);
  }
});

test('a field kept across a topology change is caught', () => {
  const cache = createGoalFields();
  const s = createScenario({ agents: 4, mode: 'several', placement: 'dispersed', strategy: 'shared' });
  s.step();
  // Negative control: the same key after the door has shut must not pass as current.
  const stale = cache.get({ ...key, goal: ROOM_GOAL }, () => stepField(surface(false), ROOM_GOAL));
  const again = cache.get({ ...key, goal: ROOM_GOAL }, () => stepField(surface(true), ROOM_GOAL));
  assert.equal(again, stale);
  assert.notDeepEqual([...again.dist], [...stepField(surface(true), ROOM_GOAL).dist]);
  const real = s.fieldFor(ROOM_GOAL);
  real.dist[0] += 1;
  assert.ok(mismatches(s).includes(ROOM_GOAL));
});

test('shared and per-agent routing move every agent identically', () => {
  for (const mode of ['one', 'several', 'changing', 'unique', 'churn']) {
    const run = (strategy) => {
      const s = createScenario({ agents: 30, mode, placement: 'dispersed', strategy, capacity: 8 });
      for (let t = 0; t < 120; t++) s.step();
      return { at: s.bodies.map((b) => [b.x, b.y, b.reachable]), sweeps: s.sweeps };
    };
    const a = run('per-agent');
    const b = run('shared');
    assert.deepEqual(b.at, a.at, mode);
    assert.equal(a.sweeps, 30 * 120);
    if (mode === 'one') assert.equal(b.sweeps, 1);
    if (mode === 'unique') assert.equal(b.sweeps, 30 * 120, 'no reuse when every goal overflows the cache');
  }
});

test('repeated setup and teardown leaves nothing retained', () => {
  const settle = () => {
    globalThis.gc();
    globalThis.gc();
    return process.memoryUsage().arrayBuffers;
  };
  assert.ok(globalThis.gc, 'run with --expose-gc (npm test does)');
  const cycle = () => {
    const s = createScenario({ agents: 150, mode: 'unique', placement: 'dispersed', strategy: 'shared' });
    for (let t = 0; t < 5; t++) s.step();
    assert.equal(s.cache.size, 150);
    s.dispose();
    assert.equal(s.cache.size, 0);
  };
  cycle();
  const start = settle();
  for (let i = 0; i < 20; i++) cycle();
  assert.ok(settle() - start < 150 * COLS * 24 * 4, 'less than one scenario of fields remains after 20 cycles');
});

test('unknown options are refused', () => {
  const base = { agents: 1, mode: 'one', placement: 'clustered', strategy: 'shared' };
  for (const bad of [{ mode: 'none' }, { placement: 'ring' }, { strategy: 'magic' }]) {
    assert.throws(() => createScenario({ ...base, ...bad }), /unknown/);
  }
});
