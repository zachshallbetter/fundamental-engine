/**
 * The diagnostic draw functions, run against a context that records every call. The data they draw
 * from is tested in render.test.ts and modes.test.ts; these check what reaches the canvas: where,
 * how much, and that each function leaves the context as it found it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DIAGNOSTICS } from './index.ts';
import { drawContours, drawPotential, drawForceVectors, drawVelocityVectors, drawEnergyBar } from './render.ts';
import { drawTopology, drawInspector, drawCausality, drawPrediction } from './modes.ts';
import type { ScalarGridData } from './potential.ts';
import type { RelationshipAgent } from '../agents/relationship.ts';
import type { Body, Force, Particle } from '../engine/types.ts';

interface Call {
  name: string;
  args: unknown[];
  /** the style properties in force when the call was made */
  style: Record<string, unknown>;
}

function recorder(): { ctx: CanvasRenderingContext2D; calls: Call[]; named: (n: string) => Call[] } {
  const calls: Call[] = [];
  const style: Record<string, unknown> = {};
  const ctx = new Proxy(
    {},
    {
      get: (_t, name: string) => (...args: unknown[]) => void calls.push({ name, args, style: { ...style } }),
      set: (_t, name: string, value) => {
        style[name] = value;
        return true;
      },
    },
  ) as unknown as CanvasRenderingContext2D;
  return { ctx, calls, named: (n) => calls.filter((c) => c.name === n) };
}

/** save() first, restore() last, once each. */
function balanced(calls: Call[]): void {
  assert.equal(calls[0]!.name, 'save');
  assert.equal(calls[calls.length - 1]!.name, 'restore');
  assert.equal(calls.filter((c) => c.name === 'save' || c.name === 'restore').length, 2);
}

const grid = (values: number[], cols: number, rows: number, res = 10): ScalarGridData => ({
  width: cols * res,
  height: rows * res,
  resolution: res,
  cols,
  rows,
  values: Float32Array.from(values),
  min: Math.min(...values),
  max: Math.max(...values),
});

const particle = (x: number, y: number, vx: number, vy: number) => ({ x, y, vx, vy }) as unknown as Particle;

test('DIAGNOSTICS lists each diagnostic once, with what it provides and reads', () => {
  const names = DIAGNOSTICS.map((d) => d.name);
  assert.deepEqual(names, [
    'energy',
    'potential',
    'force-vectors',
    'causality',
    'heatmap-variants',
    'topology',
    'inspector',
    'prediction',
  ]);
  for (const d of DIAGNOSTICS) assert.ok(d.provides.length > 0 && d.reads.length > 0, d.name);
});

test('drawContours strokes one segment per isoline crossing, in the given color', () => {
  // left two columns 0, right column 1: one vertical isoline at x = 15, crossing two cells
  const { ctx, calls, named } = recorder();
  drawContours(ctx, grid([0, 0, 1, 0, 0, 1, 0, 0, 1], 3, 3), { levels: 1, color: 'red' });
  balanced(calls);
  assert.equal(named('stroke').length, 2);
  for (const c of [...named('moveTo'), ...named('lineTo')]) assert.equal(c.args[0], 15);
  assert.equal(named('stroke')[0]!.style.strokeStyle, 'red');
});

test('drawContours strokes nothing for a flat grid', () => {
  const { ctx, calls, named } = recorder();
  drawContours(ctx, grid(new Array(9).fill(0.5), 3, 3));
  balanced(calls);
  assert.equal(named('stroke').length, 0);
});

test('drawPotential fills one cell per sample, alpha rising with the value', () => {
  const { ctx, calls, named } = recorder();
  drawPotential(ctx, grid([0, 1, 2, 4], 2, 2));
  balanced(calls);
  const fills = named('fillRect');
  assert.deepEqual(
    fills.map((f) => f.args),
    [
      [0, 0, 10, 10],
      [10, 0, 10, 10],
      [0, 10, 10, 10],
      [10, 10, 10, 10],
    ],
  );
  // normalized over [0, 4], then halved: 0, 0.125, 0.25, 0.5
  assert.deepEqual(
    fills.map((f) => f.style.fillStyle),
    ['rgba(77,163,255,0.000)', 'rgba(77,163,255,0.125)', 'rgba(77,163,255,0.250)', 'rgba(77,163,255,0.500)'],
  );
});

test('drawPotential draws a flat grid without dividing by zero', () => {
  const { ctx, named } = recorder();
  drawPotential(ctx, grid([3, 3, 3, 3], 2, 2));
  assert.deepEqual(
    named('fillRect').map((f) => f.style.fillStyle),
    new Array(4).fill('rgba(77,163,255,0.000)'),
  );
});

test('drawForceVectors probes the force on a grid and draws each push from its sample point', () => {
  const push: Force = {
    apply(_b: Body, p: Particle) {
      p.vx += 2; // a uniform push along +x
    },
  } as unknown as Force;
  const { ctx, calls, named } = recorder();
  drawForceVectors(ctx, push, { cx: 0, cy: 0 } as unknown as Body, 100, 50, { spacing: 50, scale: 3 });
  balanced(calls);
  // sample points: (25, 25) and (75, 25); each arrow is one shaft from the point, 2 × 3 = 6px long
  const shafts = named('beginPath').map((_, i) => [named('moveTo')[i * 2]!.args, named('lineTo')[i * 3]!.args]);
  assert.deepEqual(shafts, [
    [
      [25, 25],
      [31, 25],
    ],
    [
      [75, 25],
      [81, 25],
    ],
  ]);
});

test('drawForceVectors draws nothing where the force does nothing', () => {
  const none: Force = { apply() {} } as unknown as Force;
  const { ctx, named } = recorder();
  drawForceVectors(ctx, none, { cx: 0, cy: 0 } as unknown as Body, 100, 100);
  assert.equal(named('stroke').length, 0);
});

test('drawVelocityVectors draws one arrow per moving particle, scaled', () => {
  const { ctx, calls, named } = recorder();
  drawVelocityVectors(ctx, [particle(10, 20, 2, 0), particle(50, 50, 0, 0), particle(0, 0, 0, -1)], { scale: 5 });
  balanced(calls);
  assert.equal(named('stroke').length, 2, 'the particle at rest gets no arrow');
  assert.deepEqual(named('moveTo')[0]!.args, [10, 20]);
  assert.deepEqual(named('lineTo')[0]!.args, [20, 20]);
});

test('drawEnergyBar splits the bar by each share of the total', () => {
  const { ctx, calls, named } = recorder();
  drawEnergyBar(ctx, { kinetic: 3, thermal: 1, total: 4, count: 10 }, { x: 0, y: 0, w: 100 });
  balanced(calls);
  assert.deepEqual(
    named('fillText').map((c) => c.args[0]),
    ['K', 'T'],
  );
  // per row: the track at full width, then the share
  assert.deepEqual(
    named('fillRect').map((c) => c.args),
    [
      [16, 0, 100, 10],
      [16, 0, 75, 10],
      [16, 16, 100, 10],
      [16, 16, 25, 10],
    ],
  );
});

test('drawEnergyBar draws empty bars for a field with no energy', () => {
  const { ctx, named } = recorder();
  drawEnergyBar(ctx, { kinetic: 0, thermal: 0, total: 0, count: 0 }, { w: 100 });
  assert.deepEqual(
    named('fillRect').map((c) => c.args[2]),
    [100, 0, 100, 0],
  );
});

test('drawTopology strokes placed relationships, width by strength and alpha by memory', () => {
  const agents: RelationshipAgent[] = [
    { id: 'r1', from: 'a', to: 'b', type: 'cites', strength: 1, tension: 0, memory: 1, active: true },
    { id: 'r2', from: 'a', to: 'b', type: 'cites', strength: 0, tension: 0, memory: 0, active: false },
    { id: 'r3', from: 'a', to: 'nowhere', type: 'cites', strength: 1, tension: 0, memory: 1, active: true },
  ];
  const pos: Record<string, { x: number; y: number }> = { a: { x: 0, y: 0 }, b: { x: 30, y: 40 } };
  const { ctx, calls, named } = recorder();
  drawTopology(ctx, agents, (id) => pos[id]);
  balanced(calls);
  const strokes = named('stroke');
  assert.equal(strokes.length, 2, 'the relationship with an unplaced end is not drawn');
  assert.deepEqual(named('lineTo')[0]!.args, [30, 40]);
  assert.equal(strokes[0]!.style.strokeStyle, 'rgba(45,212,191,0.800)', 'active, full memory');
  assert.equal(strokes[0]!.style.lineWidth, 4.5);
  assert.equal(strokes[1]!.style.strokeStyle, 'rgba(77,163,255,0.180)', 'idle, no memory');
  assert.equal(strokes[1]!.style.lineWidth, 0.5);
});

test('drawInspector draws a panel sized to its rows, label left and value right', () => {
  const { ctx, calls, named } = recorder();
  drawInspector(ctx, { bodies: 3, particles: 120 }, { x: 10, y: 20, width: 200 });
  balanced(calls);
  assert.deepEqual(named('fillRect')[0]!.args, [10, 20, 200, 2 * 16 + 10]);
  assert.deepEqual(
    named('fillText').map((c) => c.args),
    [
      ['bodies', 18, 36],
      ['3', 202, 36],
      ['particles', 18, 52],
      ['120', 202, 52],
    ],
  );
  assert.equal(named('fillText')[1]!.style.textAlign, 'right');
});

test('drawCausality draws a vector per contribution and a ranked bar per token', () => {
  const { ctx, calls, named } = recorder();
  drawCausality(
    ctx,
    [
      { token: 'drag', dvx: 0, dvy: 0 },
      { token: 'gravity', dvx: 3, dvy: 4 },
    ],
    { x: 100, y: 100 },
    { scale: 2, x: 0, y: 0, width: 100 },
  );
  balanced(calls);
  assert.equal(named('stroke').length, 1, 'the zero contribution has no vector');
  assert.deepEqual(named('lineTo')[0]!.args, [106, 108]);
  assert.deepEqual(
    named('fillText').map((c) => c.args[0]),
    ['gravity', 'drag'],
    'largest first',
  );
  // per bar: the track, then the fraction of the total
  assert.deepEqual(
    named('fillRect').map((c) => c.args[2]),
    [100, 100, 100, 0],
  );
});

test('drawPrediction dashes the path and fades it toward the end', () => {
  const { ctx, calls, named } = recorder();
  drawPrediction(ctx, [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 20, y: 0 },
  ]);
  balanced(calls);
  assert.deepEqual(named('setLineDash')[0]!.args, [[3, 4]]);
  assert.deepEqual(
    named('stroke').map((c) => c.style.strokeStyle),
    ['rgba(255,255,255,0.400)', 'rgba(255,255,255,0.200)'],
  );
});

test('drawPrediction draws nothing for fewer than two points', () => {
  const { ctx, calls } = recorder();
  drawPrediction(ctx, [{ x: 0, y: 0 }]);
  assert.equal(calls.length, 0);
});
