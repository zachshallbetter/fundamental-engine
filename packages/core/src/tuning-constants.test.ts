/**
 * Exported tuning and CSS constants, each checked through the function that reads it. A constant
 * exported for hosts to size or style against must be the value the engine itself uses, so each
 * test fails if the export and the behavior part ways.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  POINTER_DEFAULT_RADIUS,
  POINTER_DEFAULT_STRENGTH,
  POINTER_VELOCITY_SMOOTHING,
  makePointer,
  trackPointer,
} from './engine/pointer.ts';
import { BURST_RADIUS, burstImpulse } from './engine/reactions.ts';
import { TEMP_SPEED2_REF, ENTROPY_AGITATION_REF, thermoMetrics } from './engine/thermo.ts';
import { RESTING_FLOW_K, restingFlow } from './engine/integrator.ts';
import { FIELD_CANVAS_STYLE, FIELD_CANVAS_CSS } from './engine/surface.ts';
import { DEFAULT_RELATIONSHIP_DYNAMICS, updateRelationship, type RelationshipAgent } from './agents/relationship.ts';
import { SR_ONLY_CSS, semanticGlyphMarkup } from './visual/semantic-text.ts';
import { FIELD_ROLES, isFieldRole } from './visual/tokens.ts';

const near = (a: number, b: number, tol = 1e-12) => assert.ok(Math.abs(a - b) < tol, `${a} ≈ ${b}`);

test('POINTER_DEFAULT_RADIUS and POINTER_DEFAULT_STRENGTH are what makePointer falls back to', () => {
  const p = makePointer(0, 0);
  assert.equal(p.radius, POINTER_DEFAULT_RADIUS);
  assert.equal(p.strength, POINTER_DEFAULT_STRENGTH);
  assert.equal(makePointer(0, 0, { radius: -5 }).radius, POINTER_DEFAULT_RADIUS, 'a non-positive radius is refused');
  assert.equal(makePointer(0, 0, { radius: 40, strength: 0 }).radius, 40);
  assert.equal(makePointer(0, 0, { strength: 0 }).strength, 0, 'zero strength is a real setting');
});

test('POINTER_VELOCITY_SMOOTHING is the share of each new sample trackPointer takes', () => {
  const p = makePointer(0, 0);
  trackPointer(p, 100, 0, 1); // 100 px/s from rest
  near(p.vx, 100 * POINTER_VELOCITY_SMOOTHING);
  trackPointer(p, 200, 0, 1); // the same speed again closes the same share of the gap
  const a = POINTER_VELOCITY_SMOOTHING;
  near(p.vx, 100 * a + (100 - 100 * a) * a);
  assert.ok(a > 0 && a < 1);
});

test('BURST_RADIUS is a blast front: a kick just inside it, nothing at it', () => {
  const inside = burstImpulse(BURST_RADIUS - 1, 0, BURST_RADIUS);
  assert.ok(inside.vx > 0 && inside.heat > 0);
  assert.deepEqual(burstImpulse(BURST_RADIUS, 0, BURST_RADIUS), { vx: 0, vy: 0, vz: 0, heat: 0 });
  assert.ok(BURST_RADIUS > 0);
});

test('TEMP_SPEED2_REF is the squared speed at which cold matter reads half temperature', () => {
  // one cold sample moving at the reference speed: 0.5 × 0 heat + 0.5 × 1
  const speed = Math.sqrt(TEMP_SPEED2_REF);
  const at = (v: number) => thermoMetrics({ n: 1, sx: v, sy: 0, ss: v, ss2: v * v, sh: 0 }).temperature;
  near(at(speed), 0.5);
  near(at(speed * 2), 0.5, 1e-12); // saturated: faster reads no hotter
  near(at(speed / 2), 0.125);
});

test('ENTROPY_AGITATION_REF is the mean speed at which opposed motion reads full entropy', () => {
  // two samples moving in opposite directions: alignment 0, so entropy is the agitation term alone
  const opposed = (v: number) => thermoMetrics({ n: 2, sx: 0, sy: 0, ss: 2 * v, ss2: 2 * v * v, sh: 0 }).entropy;
  near(opposed(ENTROPY_AGITATION_REF), 1);
  near(opposed(ENTROPY_AGITATION_REF / 2), 0.5);
  near(opposed(ENTROPY_AGITATION_REF * 3), 1);
});

test('RESTING_FLOW_K gives the resting flow a 400px period on each axis', () => {
  const period = (2 * Math.PI) / RESTING_FLOW_K;
  near(period, 400, 1e-9);
  const here = restingFlow(37, 91, 0.6);
  for (const there of [restingFlow(37 + period, 91, 0.6), restingFlow(37, 91 + period, 0.6)]) {
    near(there.x, here.x, 1e-9);
    near(there.y, here.y, 1e-9);
  }
  const half = restingFlow(37 + period / 2, 91, 0.6);
  near(half.x, -here.x, 1e-9); // half a period along x flips the flow
});

test('FIELD_CANVAS_CSS is FIELD_CANVAS_STYLE as css text, a fixed layer that takes no clicks', () => {
  assert.equal(
    FIELD_CANVAS_CSS,
    'position:fixed;inset:0;width:100%;height:100%;z-index:0;pointer-events:none;display:block',
  );
  assert.equal(FIELD_CANVAS_CSS.split(';').length, Object.keys(FIELD_CANVAS_STYLE).length);
  assert.equal(FIELD_CANVAS_STYLE.pointerEvents, 'none');
  assert.equal(FIELD_CANVAS_STYLE.position, 'fixed');
});

test('DEFAULT_RELATIONSHIP_DYNAMICS are the rates updateRelationship uses when given none', () => {
  const agent = (): RelationshipAgent => ({ id: 'r', from: 'a', to: 'b', type: 't', strength: 0.5, tension: 0, memory: 0.5, active: false });
  const d = DEFAULT_RELATIONSHIP_DYNAMICS;
  const used = agent();
  updateRelationship(used, true, 0, 0.1);
  near(used.strength, 0.5 + d.strengthen * 0.1);
  near(used.memory, 0.5 + d.remember * 0.1);
  const idle = agent();
  updateRelationship(idle, false, 0, 0.1);
  near(idle.strength, 0.5 - d.decay * 0.1);
  near(idle.memory, 0.5 - d.remember * 0.5 * 0.1);
  assert.ok(d.strengthen > d.decay, 'a relationship builds faster than it fades');
});

test('SR_ONLY_CSS styles the class semanticGlyphMarkup puts its text in, hiding it without removing it', () => {
  const cls = /class="([^"]+)">Close</.exec(semanticGlyphMarkup('Close', '<path/>'))![1];
  assert.ok(SR_ONLY_CSS.startsWith(`.${cls}{`));
  assert.match(SR_ONLY_CSS, /position:absolute/);
  assert.match(SR_ONLY_CSS, /clip:rect\(0,0,0,0\)/);
  assert.doesNotMatch(SR_ONLY_CSS, /display:none|visibility:hidden/, 'either would hide it from screen readers too');
});

test('FIELD_ROLES is the list isFieldRole accepts', () => {
  assert.deepEqual([...FIELD_ROLES], ['source', 'sink', 'anchor', 'boundary', 'sensor', 'display']);
  for (const role of FIELD_ROLES) assert.equal(isFieldRole(role), true, role);
  assert.equal(isFieldRole('Source'), false);
  assert.equal(isFieldRole(''), false);
});
