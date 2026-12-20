/**
 * `netField` by name: the net structure field at a point, the superposition of every visible
 * body's `field()` hook. It is what the streamlines view draws and what `fieldflow` follows.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { netField } from './streamlines.ts';
import { coreForces } from '../forces/index.ts';
import { naturalForces } from '../forces/natural.ts';
import { extendedForces } from '../forces/extended.ts';
import type { Body, ForceRegistry } from './types.ts';

const forces: ForceRegistry = Object.fromEntries(
  [...coreForces, ...naturalForces, ...extendedForces].map((f) => [f.token, f]),
);

const body = (tokens: string[], cx: number, cy: number, over: Partial<Body> = {}): Body => ({
  el: {} as HTMLElement, tokens, strength: 1.5, range: 240, absorbR: 120, capacity: 60,
  spin: 1, angle: 0, ux: 1, uy: 0, when: '', feedback: false, fmin: 0, fmax: 0, opsz: '',
  M: 1, cx, cy, hw: 30, hh: 14, on: true, vis: true, accreted: 0, count: 0, d: 0, attn: 1,
  ...over,
});

const ZERO = { x: 0, y: 0 };
const nonZero = (v: { x: number; y: number }): boolean => Math.hypot(v.x, v.y) > 0;

test('no bodies: the field is zero', () => {
  assert.deepEqual(netField([], forces, 100, 100), ZERO);
});

test('a body whose forces have a field() hook contributes exactly that hook\'s value', () => {
  for (const token of ['gravity', 'charge', 'magnetism']) {
    const b = body([token], 400, 300);
    const want = forces[token]!.field!(b, 460, 330);
    assert.ok(nonZero(want), `${token} radiates at the sample point`);
    assert.deepEqual(netField([b], forces, 460, 330), want, token);
  }
});

test('forces with no field() hook contribute nothing', () => {
  assert.equal(forces.attract!.field, undefined);
  assert.deepEqual(netField([body(['attract', 'swirl'], 400, 300)], forces, 460, 330), ZERO);
});

test('an unknown token is skipped, and the known tokens beside it still count', () => {
  const b = body(['no-such-force', 'gravity'], 400, 300);
  assert.deepEqual(netField([b], forces, 460, 330), forces.gravity!.field!(b, 460, 330));
});

test('contributions superpose: across the tokens of one body and across bodies', () => {
  const a = body(['gravity', 'magnetism'], 300, 300);
  const b = body(['charge'], 520, 340);
  const parts = [
    forces.gravity!.field!(a, 420, 310),
    forces.magnetism!.field!(a, 420, 310),
    forces.charge!.field!(b, 420, 310),
  ];
  const got = netField([a, b], forces, 420, 310);
  assert.equal(got.x, parts[0]!.x + parts[1]!.x + parts[2]!.x);
  assert.equal(got.y, parts[0]!.y + parts[1]!.y + parts[2]!.y);
});

test('an invisible body and a body with no tokens contribute nothing', () => {
  assert.deepEqual(netField([body(['gravity'], 400, 300, { vis: false })], forces, 460, 330), ZERO);
  assert.deepEqual(netField([body([], 400, 300)], forces, 460, 330), ZERO);
});

test('range cull: nothing at or beyond 1.6 x range, the integrator\'s cull', () => {
  const b = body(['gravity'], 400, 300, { range: 100 });
  assert.ok(nonZero(netField([b], forces, 400 + 159, 300)), 'inside 1.6 x range');
  assert.deepEqual(netField([b], forces, 400 + 160, 300), ZERO, 'at 1.6 x range');
  assert.deepEqual(netField([b], forces, 400 + 400, 300), ZERO, 'far outside');
});

test('a body with range 0 is never culled', () => {
  const b = body(['gravity'], 400, 300, { range: 0 });
  assert.deepEqual(netField([b], forces, 5000, 300), forces.gravity!.field!(b, 5000, 300));
});

test('pure: repeated calls agree and the bodies are not modified', () => {
  const bodies = [body(['gravity', 'charge'], 300, 300), body(['magnetism'], 520, 340)];
  const before = JSON.stringify(bodies);
  const first = netField(bodies, forces, 420, 310);
  for (let i = 0; i < 50; i++) assert.deepEqual(netField(bodies, forces, 420, 310), first);
  assert.equal(JSON.stringify(bodies), before);
});
