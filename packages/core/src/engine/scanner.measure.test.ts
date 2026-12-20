/**
 * `measureBodyGeometry`, `refreshBodyAttrs` and `morphTargetRef` by name: the two halves of a body
 * measure (#689) and the morph-target lookup the geometry half uses. Stand-in elements only.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bodyFromElement, measureBodyGeometry, refreshBodyAttrs, measureBodies, morphTargetRef } from './scanner.ts';
import type { Body } from './types.ts';

interface Stub {
  dataset: Record<string, string>;
  rect: { left: number; top: number; width: number; height: number };
  isConnected?: boolean;
  rectReads: number;
}

function stub(dataset: Record<string, string>, rect = { left: 100, top: 200, width: 60, height: 40 }): { el: HTMLElement; s: Stub } {
  const s: Stub = { dataset, rect, rectReads: 0 };
  const el = {
    dataset,
    getAttribute: (n: string) => (n.startsWith('data-') ? dataset[n.slice(5)] ?? null : null),
    hasAttribute: (n: string) => n.startsWith('data-') && n.slice(5) in dataset,
    getBoundingClientRect: () => (s.rectReads++, s.rect as DOMRect),
    get isConnected() {
      return s.isConnected;
    },
  } as unknown as HTMLElement;
  return { el, s };
}

const W = 1000;
const H = 800;

test('measureBodyGeometry: centre and half-extents come from the element box', () => {
  const { el } = stub({ body: 'attract' });
  const b = bodyFromElement(el);
  assert.equal(measureBodyGeometry([b], W, H), false);
  assert.deepEqual([b.cx, b.cy, b.hw, b.hh], [130, 220, 30, 20]);
  assert.equal(b.vis, true);
});

test('measureBodyGeometry: the host origin is subtracted, for a contained field', () => {
  const { el } = stub({ body: 'attract' });
  const b = bodyFromElement(el);
  measureBodyGeometry([b], W, H, 40, 150);
  assert.deepEqual([b.cx, b.cy, b.hw, b.hh], [90, 70, 30, 20]);
});

test('measureBodyGeometry: visible within 15% of the height past each edge, hidden beyond', () => {
  const at = (left: number, top: number): boolean => {
    const { el } = stub({ body: 'attract' }, { left, top, width: 60, height: 40 });
    const b = bodyFromElement(el);
    measureBodyGeometry([b], W, H);
    return b.vis;
  };
  const m = H * 0.15; // 120
  assert.equal(at(W + m - 1, 100), true, 'just inside the right margin');
  assert.equal(at(W + m, 100), false, 'at the right margin');
  assert.equal(at(-60 - m + 1, 100), true, 'just inside the left margin');
  assert.equal(at(-60 - m, 100), false, 'at the left margin');
  assert.equal(at(100, H + m - 1), true, 'just inside the bottom margin');
  assert.equal(at(100, H + m), false, 'at the bottom margin');
  assert.equal(at(100, -40 - m + 1), true, 'just inside the top margin');
  assert.equal(at(100, -40 - m), false, 'at the top margin');
});

test('measureBodyGeometry: a custom rect provider is used and the element box is not read', () => {
  const { el, s } = stub({ body: 'attract' });
  const b = bodyFromElement(el);
  b.rect = () => ({ left: 0, top: 0, width: 20, height: 10 }) as DOMRect;
  measureBodyGeometry([b], W, H);
  assert.deepEqual([b.cx, b.cy, b.hw, b.hh], [10, 5, 10, 5]);
  assert.equal(s.rectReads, 0);
});

test('measureBodyGeometry: a detached body is switched off, reported, and not measured', () => {
  const live = stub({ body: 'attract' });
  const gone = stub({ body: 'attract' });
  gone.s.isConnected = false;
  const a = bodyFromElement(live.el);
  const b = bodyFromElement(gone.el);
  b.vis = true;
  b.on = true;
  b.cx = -1;
  assert.equal(measureBodyGeometry([a, b], W, H), true);
  assert.equal(b.vis, false);
  assert.equal(b.on, false);
  assert.equal(b.cx, -1, 'geometry left as it was');
  assert.equal(gone.s.rectReads, 0);
  assert.equal(a.cx, 130, 'the live body is still measured');
});

test('measureBodyGeometry: an element that does not model isConnected counts as live', () => {
  const { el } = stub({ body: 'attract' });
  const b = bodyFromElement(el);
  assert.equal(measureBodyGeometry([b], W, H), false);
  assert.equal(b.vis, true);
});

test('measureBodyGeometry: a detached body with a rect provider is still measured', () => {
  const { el, s } = stub({ body: 'attract' });
  s.isConnected = false;
  const b = bodyFromElement(el);
  b.rect = () => ({ left: 0, top: 0, width: 20, height: 10 }) as DOMRect;
  assert.equal(measureBodyGeometry([b], W, H), false);
  assert.equal(b.cx, 10);
});

test('measureBodyGeometry: does not touch engagement or force parameters', () => {
  const { el, s } = stub({ body: 'attract', strength: '2' });
  const b = bodyFromElement(el);
  s.dataset.active = '1';
  s.dataset.strength = '9';
  measureBodyGeometry([b], W, H);
  assert.equal(b.on, false);
  assert.equal(b.strength, 2);
});

test('morphTargetRef: the data-target of the body, undefined without one', () => {
  assert.equal(morphTargetRef(bodyFromElement(stub({ body: 'attract', target: '#slot' }).el)), '#slot');
  assert.equal(morphTargetRef(bodyFromElement(stub({ body: 'attract' }).el)), undefined);
  assert.equal(morphTargetRef({} as Body), undefined, 'a body the scanner never built');
});

test('measureBodyGeometry: resolves a morph target with the element, selector and origin', () => {
  const { el } = stub({ body: 'attract', target: '#slot' });
  const b = bodyFromElement(el);
  const calls: unknown[][] = [];
  const points = [{ x: 1, y: 2 }];
  measureBodyGeometry([b], W, H, 7, 9, (...args) => (calls.push(args), points));
  assert.deepEqual(calls, [[el, '#slot', 7, 9]]);
  assert.equal(b.targets, points);
});

test('measureBodyGeometry: targets are cleared with no resolver, and never resolved without a data-target', () => {
  const withTarget = bodyFromElement(stub({ body: 'attract', target: '#slot' }).el);
  withTarget.targets = [{ x: 1, y: 1 }];
  measureBodyGeometry([withTarget], W, H);
  assert.equal(withTarget.targets, undefined);

  const plain = bodyFromElement(stub({ body: 'attract' }).el);
  let called = 0;
  measureBodyGeometry([plain], W, H, 0, 0, () => (called++, []));
  assert.equal(called, 0);
  assert.equal(plain.targets, undefined);
});

test('refreshBodyAttrs: engagement follows data-active exactly', () => {
  const { el, s } = stub({ body: 'attract' });
  const b = bodyFromElement(el);
  s.dataset.active = '1';
  assert.equal(refreshBodyAttrs([b]), false);
  assert.equal(b.on, true);
  for (const v of ['0', 'true', '']) {
    s.dataset.active = v;
    refreshBodyAttrs([b]);
    assert.equal(b.on, false, `data-active="${v}"`);
  }
});

test('refreshBodyAttrs: live strength, range, spin and angle are re-read', () => {
  const { el, s } = stub({ body: 'attract', strength: '1', range: '100', spin: '1', angle: '0' });
  const b = bodyFromElement(el);
  Object.assign(s.dataset, { strength: '2.5', range: '320', spin: '-1.5', angle: '90' });
  refreshBodyAttrs([b]);
  assert.equal(b.strength, 2.5);
  assert.equal(b.M, 2.5, 'source mass tracks strength');
  assert.equal(b.range, 320);
  assert.equal(b.spin, -1.5);
  assert.ok(Math.abs(b.angle - Math.PI / 2) < 1e-12);
  assert.ok(Math.abs(b.ux) < 1e-12 && Math.abs(b.uy - 1) < 1e-12);
});

test('refreshBodyAttrs: a value that is not a number leaves the parameter as it was', () => {
  const { el, s } = stub({ body: 'attract', strength: '2', range: '100' });
  const b = bodyFromElement(el);
  Object.assign(s.dataset, { strength: 'lots', range: '' });
  refreshBodyAttrs([b]);
  assert.equal(b.strength, 2);
  assert.equal(b.range, 100);
});

test('refreshBodyAttrs: reads no layout, and leaves geometry alone', () => {
  const { el, s } = stub({ body: 'attract' });
  const b = bodyFromElement(el);
  const reads = s.rectReads;
  b.cx = 55;
  refreshBodyAttrs([b]);
  assert.equal(s.rectReads, reads);
  assert.equal(b.cx, 55);
});

test('refreshBodyAttrs: a detached body is switched off and reported, even if data-active says on', () => {
  const { el, s } = stub({ body: 'attract', active: '1' });
  s.isConnected = false;
  const b = bodyFromElement(el);
  b.vis = true;
  assert.equal(refreshBodyAttrs([b]), true);
  assert.equal(b.on, false);
  assert.equal(b.vis, false);
});

test('the two halves together are measureBodies', () => {
  const make = (): { b: Body; s: Stub } => {
    const { el, s } = stub({ body: 'attract', strength: '1', target: '#slot' });
    const b = bodyFromElement(el);
    Object.assign(s.dataset, { active: '1', strength: '3' });
    return { b, s };
  };
  const resolve = () => [{ x: 4, y: 5 }];
  const whole = make();
  const halves = make();
  const r1 = measureBodies([whole.b], W, H, 10, 20, resolve);
  const g = measureBodyGeometry([halves.b], W, H, 10, 20, resolve);
  const a = refreshBodyAttrs([halves.b]);
  assert.equal(r1, g || a);
  const pick = (b: Body) => [b.cx, b.cy, b.hw, b.hh, b.vis, b.on, b.strength, b.M, b.targets];
  assert.deepEqual(pick(halves.b), pick(whole.b));
});

test('an empty body list is fine for both halves', () => {
  assert.equal(measureBodyGeometry([], W, H), false);
  assert.equal(refreshBodyAttrs([]), false);
});
