/**
 * The expectation builders, checked one at a time. The conformance suite runs them only against
 * forces that satisfy them, so a builder that always passed would go unnoticed there. Each test
 * here gives a builder one result it must accept and one it must reject, except where noted.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allForces, resolveBody } from './run.ts';
import {
  movesToward,
  movesAway,
  endsFartherOut,
  exactDelta,
  speedPreserved,
  speedReduced,
  perpendicularToVelocity,
  momentumConserved,
  approachesBody,
  recedesFromBody,
  noEffectBeyondRange,
  followsGradient,
  gatesOutsideCone,
  unaffectedWhenNeutral,
  adoptsTint,
  modulatesStrength,
} from './expectations.ts';
import type { ApplyDelta, FrameState, Scenario, ScenarioResult } from './types.ts';

const at = (x: number, y = 0): FrameState => ({ x, y, vx: 0, vy: 0, heat: 0, speed: 0 });

/** A result built by hand: a body 100px to the right of a particle at the origin, unless overridden. */
function result(
  over: { scenario?: Partial<Scenario>; applyDelta?: ApplyDelta[]; path?: number[] } = {},
): ScenarioResult {
  const scenario: Scenario = {
    force: 'attract',
    label: 'hand-built',
    family: 'canonical',
    klass: 'A',
    body: { cx: 100, cy: 0 },
    particles: [{ x: 0, y: 0 }],
    frames: 1,
    ...over.scenario,
  };
  return {
    scenario,
    body: resolveBody(scenario),
    applyDelta: over.applyDelta ?? [{ dvx: 0, dvy: 0 }],
    trajectory: (over.path ?? [0, 0]).map((x) => [at(x)]),
  };
}

const delta = (dvx: number, dvy: number) => result({ applyDelta: [{ dvx, dvy }] });
const moving = (dvx: number, dvy: number) =>
  result({ scenario: { particles: [{ x: 0, y: 0, vx: 3, vy: 0 }] }, applyDelta: [{ dvx, dvy }] });

test('resolveBody fills the engine defaults and keeps the scenario attributes', () => {
  const plain = resolveBody(result().scenario);
  assert.deepEqual(plain.tokens, ['attract'], 'tokens default to the force under test');
  assert.equal(plain.strength, 1);
  assert.equal(plain.range, 300);
  assert.equal(plain.cx, 100, 'a scenario attribute overrides the default');

  const paired = resolveBody(result({ scenario: { tokens: ['resonate', 'attract'] } }).scenario);
  assert.deepEqual(paired.tokens, ['resonate', 'attract']);

  const turned = resolveBody(result({ scenario: { body: { angle: Math.PI / 2 } } }).scenario);
  assert.ok(Math.abs(turned.ux) < 1e-12 && Math.abs(turned.uy - 1) < 1e-12, 'heading follows the angle');
});

test('movesToward and movesAway read the sign of the push along the line to the body', () => {
  assert.equal(movesToward().check(delta(1, 0)).pass, true);
  assert.equal(movesAway().check(delta(1, 0)).pass, false);
  assert.equal(movesToward().check(delta(-1, 0)).pass, false);
  assert.equal(movesAway().check(delta(-1, 0)).pass, true);
  // a push across the line is neither
  assert.equal(movesToward().check(delta(0, 1)).pass, false);
  assert.equal(movesAway().check(delta(0, 1)).pass, false);
});

test('exactDelta accepts the spec value within its tolerance and names it in the label', () => {
  const e = exactDelta(0.125, 0);
  assert.equal(e.kind, 'exact');
  assert.equal(e.label, 'Δv = (0.125, 0)');
  assert.equal(e.check(delta(0.1255, 0)).pass, true);
  assert.equal(e.check(delta(0.135, 0)).pass, false, '0.01 off is outside the default 0.002');
  assert.equal(exactDelta(0.125, 0, 0.05).check(delta(0.135, 0)).pass, true, 'a wider tolerance admits it');
  assert.equal(e.check(delta(0.125, 0.01)).pass, false, 'both components are held');
});

test('speedPreserved accepts a pure turn and rejects a push that changes speed', () => {
  assert.equal(speedPreserved().check(moving(-3, 3)).pass, true, '(3,0) turned to (0,3)');
  assert.equal(speedPreserved().check(moving(1, 0)).pass, false);
});

test('speedReduced needs the speed to fall', () => {
  assert.equal(speedReduced().check(moving(-1, 0)).pass, true);
  assert.equal(speedReduced().check(moving(0, 0)).pass, false, 'no change is not a reduction');
  assert.equal(speedReduced().check(moving(1, 0)).pass, false);
});

test('perpendicularToVelocity needs a push across the motion, and a push at all', () => {
  assert.equal(perpendicularToVelocity().check(moving(0, 1)).pass, true);
  assert.equal(perpendicularToVelocity().check(moving(1, 0)).pass, false, 'along the motion');
  assert.equal(perpendicularToVelocity().check(moving(0, 0)).pass, false, 'no push cannot pass by default');
});

test('momentumConserved sums the push over every particle', () => {
  const pair = (b: ApplyDelta) => result({ applyDelta: [{ dvx: 1, dvy: 2 }, b] });
  assert.equal(momentumConserved().check(pair({ dvx: -1, dvy: -2 })).pass, true);
  assert.equal(momentumConserved().check(pair({ dvx: 0, dvy: 0 })).pass, false);
});

test('approachesBody and recedesFromBody compare the first and last distance to the body', () => {
  const closer = result({ path: [0, 20, 40] }); // body at x = 100
  const farther = result({ path: [0, -20, -40] });
  const still = result({ path: [0, 30, 0] });
  assert.equal(approachesBody().check(closer).pass, true);
  assert.equal(recedesFromBody().check(closer).pass, false);
  assert.equal(approachesBody().check(farther).pass, false);
  assert.equal(recedesFromBody().check(farther).pass, true);
  assert.equal(approachesBody().check(still).pass, false, 'ending where it began is neither');
  assert.equal(recedesFromBody().check(still).pass, false);
});

test('endsFartherOut needs the radius to grow by the given factor', () => {
  const out = result({ path: [50, 40] }); // radius 50 to 60
  assert.equal(endsFartherOut().check(out).pass, true, '60 clears 1.05 × 50');
  assert.equal(endsFartherOut(1.5).check(out).pass, false, '60 does not clear 1.5 × 50');
  assert.equal(endsFartherOut().check(result({ path: [50, 48] })).pass, false, '52 does not clear 52.5');
});

// No rejecting case: the builder reads the real registry, and every registered force leaves still,
// neutral matter alone at twice its range. That is asserted here for all of them, so a force that
// loses its cutoff fails this test by name.
test('noEffectBeyondRange holds for every registered force, probed at twice its range', () => {
  const r = noEffectBeyondRange().check(result());
  assert.equal(r.pass, true);
  assert.equal(r.measured, '|Δv| = 0 at 2× range');
  const acting = Object.keys(allForces()).filter(
    (force) => !noEffectBeyondRange().check(result({ scenario: { force } })).pass,
  );
  assert.deepEqual(acting, []);
});

test('unaffectedWhenNeutral passes charge and fails a force that moves any matter', () => {
  const charge = result({ scenario: { force: 'charge', body: { cx: 120, M: 2000 }, particles: [{ x: 0, y: 0, charge: 1 }] } });
  assert.equal(unaffectedWhenNeutral().check(charge).pass, true);
  assert.equal(unaffectedWhenNeutral().check(result()).pass, false, 'attract pulls neutral matter');
});

test('adoptsTint passes pigment inside its staining radius and fails a force that sets no color', () => {
  const pigment = result({ scenario: { force: 'pigment', body: { cx: 0, cy: 0, range: 100, tint: '#ff0000' }, particles: [{ x: 10, y: 0 }] } });
  const r = adoptsTint().check(pigment);
  assert.equal(r.pass, true);
  assert.equal(r.measured, 'color = #ff0000');
  assert.equal(adoptsTint().check(result()).pass, false);
});

test('followsGradient needs a deposit and a push up the gradient', () => {
  const diffuse = result({ scenario: { force: 'diffuse', body: { cx: 0, cy: 0, range: 300, strength: 0.5 }, particles: [{ x: 50, y: 0 }] } });
  assert.equal(followsGradient(2, 0).check(diffuse).pass, true);
  const none = followsGradient(2, 0).check(result());
  assert.equal(none.pass, false, 'attract deposits nothing');
  assert.match(none.measured, /^deposits 0,/);
});

test('gatesOutsideCone tells the two angles apart and rejects a force with no modify()', () => {
  const spotlight = result({ scenario: { force: 'spotlight', tokens: ['spotlight', 'stream'], body: { cx: 0, cy: 0, angle: 0 } } });
  assert.equal(gatesOutsideCone(0, Math.PI).check(spotlight).pass, true, 'heading +x: open ahead, gated behind');
  assert.equal(gatesOutsideCone(Math.PI, 0).check(spotlight).pass, false, 'the angles swapped');
  assert.equal(gatesOutsideCone(0, Math.PI).check(result()).measured, 'no modify()');
});

test('modulatesStrength passes resonate and rejects a force with no modify()', () => {
  const resonate = result({ scenario: { force: 'resonate', tokens: ['resonate', 'attract'], body: { cx: 150 } } });
  assert.equal(modulatesStrength().check(resonate).pass, true);
  const plain = modulatesStrength().check(result());
  assert.equal(plain.pass, false);
  assert.equal(plain.measured, 'no modify()');
});
