// A dense-population scenario over one surface. Routing (which way does each agent head) and
// collision separation (keeping bodies apart) are separate passes, timed separately; movement is
// the host's. Both strategies must produce the same positions.
import { SpatialHash, navFlowAtInto, navGrid, navReachable } from '@fundamental-engine/core';
import { createGoalFields, stepField } from './goal-fields.mjs';
import { box, CELL } from './levels-fixture.mjs';

export const COLS = 40;
export const ROWS = 24;
/** Two dividing walls with gaps, and a walled room (top right) whose one doorway can be closed. */
export function obstacles(doorClosed = false) {
  return [
    box(13, 0, 1, 10), box(13, 14, 1, 10),
    box(27, 0, 1, 2), box(27, 5, 1, 13), box(27, 21, 1, 3),
    box(32, 0, 1, 7), box(32, 7, 3, 1), box(36, 7, 4, 1),
    ...(doorClosed ? [box(35, 7, 1, 1)] : []),
  ];
}
export const surface = (doorClosed) => navGrid(COLS * CELL, ROWS * CELL, obstacles(doorClosed), CELL);
/** A cell inside the room. */
export const ROOM_GOAL = 3 * COLS + 36;

function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * How goals are handed out. `one`, `several` (4) and `unique` (one per agent) never change.
 * `changing` moves 4 goals every 30 ticks and shuts the room door for the third quarter of the run.
 * `churn` gives `distinct` goals that all change every tick, so nothing carries over between ticks.
 */
export const MODES = ['one', 'several', 'changing', 'unique', 'churn'];

export function createScenario({ agents, mode, placement, strategy, ticks = 120, distinct = 4, seed = 1, capacity = 512 }) {
  if (!MODES.includes(mode)) throw new Error(`unknown mode: ${mode}`);
  if (placement !== 'clustered' && placement !== 'dispersed') throw new Error(`unknown placement: ${placement}`);
  if (strategy !== 'per-agent' && strategy !== 'shared') throw new Error(`unknown strategy: ${strategy}`);
  const rand = random(seed);
  let grid = surface(false);
  let revision = 1;
  let doorClosed = false;
  let tick = 0;

  // Goal cells: open outside the room, shuffled once by the seed.
  const open = [];
  for (let c = 0; c < COLS * ROWS; c++) if (!grid.blocked[c] && !(c % COLS > 32 && c < 7 * COLS)) open.push(c);
  const pool = [...open];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const count = { one: 1, several: 4, changing: 4, unique: agents, churn: distinct }[mode];
  const goals = () => {
    if (mode === 'churn') return Array.from({ length: count }, (_, i) => pool[(tick * count + i) % pool.length]);
    const phase = mode === 'changing' ? Math.floor(tick / 30) : 0;
    const list = Array.from({ length: count }, (_, i) => pool[(phase * count + i) % pool.length]);
    if (mode === 'several' || mode === 'changing') list[0] = ROOM_GOAL;
    return list;
  };

  const from = placement === 'clustered' ? open.filter((c) => c % COLS < 8 && ((c / COLS) | 0) >= 8 && ((c / COLS) | 0) < 16) : open;
  const bodies = Array.from({ length: agents }, () => {
    const c = from[Math.floor(rand() * from.length)];
    return { x: ((c % COLS) + rand()) * CELL, y: (((c / COLS) | 0) + rand()) * CELL, dir: { x: 0, y: 0 }, goal: 0, reachable: false };
  });

  const cache = strategy === 'shared' ? createGoalFields({ capacity }) : null;
  const scratch = new Int32Array(COLS * ROWS);
  const hash = new SpatialHash(CELL);
  let sweeps = 0;

  const fieldFor = (goal) => {
    if (!cache) {
      sweeps++;
      return stepField(grid, goal, scratch);
    }
    return cache.get({ surface: 'hall', revision, costs: 'steps', goal }, () => {
      sweeps++;
      return stepField(grid, goal);
    });
  };

  function move(b, x, y) {
    const cx = Math.floor(x / CELL);
    const cy = Math.floor(y / CELL);
    if (cx >= 0 && cy >= 0 && cx < COLS && cy < ROWS && !grid.blocked[cy * COLS + cx]) {
      b.x = x;
      b.y = y;
    }
  }

  /** One tick. Returns the milliseconds spent routing and separating. */
  function step() {
    const close = mode === 'changing' && tick >= ticks / 2 && tick < (ticks * 3) / 4;
    if (close !== doorClosed) {
      doorClosed = close;
      grid = surface(close);
      revision++;
    }
    const list = goals();

    const t0 = performance.now();
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i];
      b.goal = list[i % list.length];
      const field = fieldFor(b.goal);
      navFlowAtInto(b.dir, field, b.x, b.y);
      b.reachable = navReachable(field, b.x, b.y);
    }
    const t1 = performance.now();
    for (const b of bodies) move(b, b.x + b.dir.x * 4, b.y + b.dir.y * 4);
    const t2 = performance.now();
    hash.rebuild(bodies);
    const apart = CELL / 3;
    for (const b of bodies) {
      for (const o of hash.near(b.x, b.y, apart)) {
        const d = Math.hypot(b.x - o.x, b.y - o.y);
        if (o !== b && d > 0) move(b, b.x + ((b.x - o.x) / d) * (apart - d) * 0.5, b.y + ((b.y - o.y) / d) * (apart - d) * 0.5);
      }
    }
    const t3 = performance.now();
    tick++;
    return { routing: t1 - t0, collision: t3 - t2 };
  }

  return {
    step,
    bodies,
    cache,
    get doorClosed() {
      return doorClosed;
    },
    get grid() {
      return grid;
    },
    get sweeps() {
      return sweeps;
    },
    /** The field this scenario would steer by for `goal`. */
    fieldFor,
    dispose() {
      cache?.clear();
      bodies.length = 0;
      hash.clear();
    },
  };
}

/** Goal cells whose field differs from a cold rebuild of the current surface. Empty when correct. */
export function mismatches(scenario) {
  const cold = surface(scenario.doorClosed);
  return [...new Set(scenario.bodies.map((b) => b.goal))].filter((goal) => {
    const a = scenario.fieldFor(goal).dist;
    const b = stepField(cold, goal).dist;
    return b.some((d, i) => d !== a[i]);
  });
}
