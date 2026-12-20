/**
 * `rgbToHex`, `mixHex`, `sampleStops` and `monopoleField` by name: small pure helpers the renderers
 * and the charge force share. None had a test that named it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rgbToHex, mixHex, sampleStops, hexToRgb, type RGB } from './math.ts';
import { monopoleField } from './geometry.ts';

test('rgbToHex: lowercase, two digits a channel', () => {
  assert.equal(rgbToHex([255, 136, 0]), '#ff8800');
  assert.equal(rgbToHex([0, 0, 0]), '#000000');
  assert.equal(rgbToHex([1, 2, 3]), '#010203');
});

test('rgbToHex: rounds to the nearest integer and clamps to 0..255', () => {
  assert.equal(rgbToHex([127.4, 127.5, 127.6]), '#7f8080');
  assert.equal(rgbToHex([-20, 300, 255.4]), '#00ffff');
});

test('rgbToHex and hexToRgb round-trip', () => {
  for (const hex of ['#ff8200', '#005aff', '#0a0b0c', '#ffffff']) assert.equal(rgbToHex(hexToRgb(hex)), hex);
});

test('mixHex: the two ends, and the midpoint', () => {
  assert.equal(mixHex('#000000', '#ffffff', 0), '#000000');
  assert.equal(mixHex('#000000', '#ffffff', 1), '#ffffff');
  assert.equal(mixHex('#000000', '#ffffff', 0.5), '#808080');
  assert.equal(mixHex('#ff0000', '#0000ff', 0.25), '#bf0040');
});

test('mixHex: t is clamped to 0..1', () => {
  assert.equal(mixHex('#102030', '#405060', -3), '#102030');
  assert.equal(mixHex('#102030', '#405060', 7), '#405060');
});

test('mixHex: accepts the short #rgb form', () => {
  assert.equal(mixHex('#f00', '#00f', 0), '#ff0000');
  assert.equal(mixHex('#f00', '#00f', 1), '#0000ff');
});

test('mixHex: an unparseable colour falls back to the cool blue hexToRgb returns', () => {
  assert.equal(mixHex('not-a-colour', '#000000', 0), '#4da3ff');
});

const RAMP: RGB[] = [[0, 0, 0], [100, 200, 50], [200, 0, 250]];

test('sampleStops: the ends and the exact stops', () => {
  assert.deepEqual(sampleStops(RAMP, 0), [0, 0, 0]);
  assert.deepEqual(sampleStops(RAMP, 0.5), [100, 200, 50]);
  assert.deepEqual(sampleStops(RAMP, 1), [200, 0, 250]);
});

test('sampleStops: interpolates linearly inside a segment', () => {
  assert.deepEqual(sampleStops(RAMP, 0.25), [50, 100, 25]);
  assert.deepEqual(sampleStops(RAMP, 0.75), [150, 100, 150]);
});

test('sampleStops: frac is clamped to 0..1', () => {
  assert.deepEqual(sampleStops(RAMP, -1), [0, 0, 0]);
  assert.deepEqual(sampleStops(RAMP, 2), [200, 0, 250]);
});

test('sampleStops: one stop returns it; no stops returns the fallback blue', () => {
  const only: RGB = [9, 8, 7];
  assert.equal(sampleStops([only], 0.3), only);
  assert.deepEqual(sampleStops([], 0.3), [77, 163, 255]);
});

test('sampleStops: does not modify the ramp', () => {
  const before = JSON.stringify(RAMP);
  sampleStops(RAMP, 0.4);
  assert.equal(JSON.stringify(RAMP), before);
});

test('monopoleField: points away from a positive source, toward a negative one', () => {
  const out = monopoleField(0, 0, 1, 100, 10, 0);
  assert.ok(out.x > 0);
  assert.equal(out.y, 0);
  const inward = monopoleField(0, 0, -1, 100, 10, 0);
  assert.equal(inward.x, -out.x);
});

test('monopoleField: magnitude is s / d squared, along the radial direction', () => {
  const v = monopoleField(100, 100, 1, 50, 103, 104); // d = 5, direction (0.6, 0.8)
  assert.ok(Math.abs(v.x - 0.6 * 2) < 1e-12);
  assert.ok(Math.abs(v.y - 0.8 * 2) < 1e-12);
  const far = monopoleField(100, 100, 1, 50, 106, 108); // d = 10: a quarter of the strength
  assert.ok(Math.abs(Math.hypot(far.x, far.y) - 0.5) < 1e-12);
});

test('monopoleField: only the sign of `sign` matters, and zero counts as positive', () => {
  const a = monopoleField(0, 0, 1, 10, 3, 4);
  assert.deepEqual(monopoleField(0, 0, 250, 10, 3, 4), a);
  assert.deepEqual(monopoleField(0, 0, 0, 10, 3, 4), a);
  assert.deepEqual(monopoleField(0, 0, -0.001, 10, 3, 4), { x: -a.x, y: -a.y });
});

test('monopoleField: finite at the source itself', () => {
  const v = monopoleField(5, 5, 1, 10, 5, 5);
  assert.ok(Number.isFinite(v.x) && Number.isFinite(v.y));
  assert.deepEqual(v, { x: 0, y: 0 });
});
