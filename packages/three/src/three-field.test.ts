/**
 * `createThreeField` by name: the lower-level builder under `createFieldLayer`, `createField` wired
 * to a `threeHost`, returning the raw `FieldHandle`. Also the two probes the package re-exports for
 * it (`forceAt`, `netField`). Constructed headlessly with `render: 'none'`; nothing here relies on
 * an animation frame firing.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

// The same minimal browser globals as substrate-api.test.ts: the three host installs listeners on
// `window`/`document` and creates a stub canvas. Set before importing the package.
const noop = (): void => {};
const fakeEventTarget = { addEventListener: noop, removeEventListener: noop };
const g = globalThis as unknown as Record<string, unknown>;
g.window ??= { ...fakeEventTarget };
let canvasesCreated = 0;
g.document ??= {
  ...fakeEventTarget,
  hidden: false,
  createElement: () => {
    canvasesCreated++;
    return { getContext: () => null, style: {}, setAttribute: noop };
  },
};
g.requestAnimationFrame ??= (() => 0) as typeof requestAnimationFrame;
g.cancelAnimationFrame ??= noop as typeof cancelAnimationFrame;
g.devicePixelRatio ??= 1;

import * as core from '@fundamental-engine/core';
import { createThreeField, FieldLayer, forceAt, netField } from './index.ts';

const viewport = () => ({ width: 800, height: 600, dpr: 1 });

test('createThreeField returns a raw FieldHandle, not a FieldLayer', () => {
  const field = createThreeField({ viewport, render: 'none' });
  try {
    assert.ok(!(field instanceof FieldLayer));
    for (const m of ['scan', 'sample', 'query', 'snapshot', 'particleCount', 'destroy'] as const) {
      assert.equal(typeof field[m], 'function', `field.${m} is a method`);
    }
  } finally {
    field.destroy();
  }
});

test('the field is sized from the viewport callback', () => {
  let reads = 0;
  const extent = (width: number, height: number): { maxX: number; maxY: number } => {
    const field = createThreeField({ viewport: () => (reads++, { width, height, dpr: 1 }), render: 'none' });
    try {
      const particles = field.snapshot({ includeParticles: true }).particles ?? [];
      assert.ok(particles.length > 0, 'matter is seeded');
      return {
        maxX: Math.max(...particles.map((p) => p.x)),
        maxY: Math.max(...particles.map((p) => p.y)),
      };
    } finally {
      field.destroy();
    }
  };
  const small = extent(400, 300);
  const large = extent(1600, 1200);
  assert.ok(reads > 0, 'the viewport callback is read');
  // 130 particles seeded across the viewport: the small field stays inside 400 x 300, the large
  // one spreads well past it.
  assert.ok(small.maxX <= 400 && small.maxY <= 300, `small field stays in its viewport: ${JSON.stringify(small)}`);
  assert.ok(large.maxX > 400 && large.maxY > 300, `large field uses its viewport: ${JSON.stringify(large)}`);
  assert.ok(large.maxX <= 1600 && large.maxY <= 1200);
});

test('field options pass through to the engine', () => {
  const seeded = (density: number): number => {
    const field = createThreeField({ viewport, render: 'none', density });
    try {
      return field.particleCount();
    } finally {
      field.destroy();
    }
  };
  assert.ok(seeded(0.25) < seeded(1), 'density reaches createField');
});

test('a supplied canvas is used; without one a stub is created', () => {
  const before = canvasesCreated;
  const own = { getContext: () => null, style: {}, setAttribute: noop } as unknown as HTMLCanvasElement;
  const withOwn = createThreeField({ viewport, canvas: own, render: 'none' });
  withOwn.destroy();
  assert.equal(canvasesCreated, before, 'no stub canvas when one is supplied');
  const withStub = createThreeField({ viewport, render: 'none' });
  withStub.destroy();
  assert.ok(canvasesCreated > before, 'a stub canvas is created when none is supplied');
});

test('with no root there are no DOM bodies, and scan() is safe', () => {
  const field = createThreeField({ viewport, render: 'none' });
  try {
    assert.doesNotThrow(() => field.scan());
    assert.equal(field.snapshot().bodies.length, 0);
  } finally {
    field.destroy();
  }
});

test('a root is the [data-body] scan root', () => {
  const selectors: string[] = [];
  const root = {
    querySelectorAll: (sel: string) => (selectors.push(sel), []),
    querySelector: () => null,
  } as unknown as ParentNode;
  const field = createThreeField({ viewport, root, render: 'none' });
  try {
    field.scan();
    assert.ok(selectors.some((s) => s.includes('[data-body]')), `scanned the root: ${selectors.join(' | ')}`);
  } finally {
    field.destroy();
  }
});

test('destroy() is idempotent', () => {
  const field = createThreeField({ viewport, render: 'none' });
  field.destroy();
  assert.doesNotThrow(() => field.destroy());
});

test('forceAt and netField are core\'s own functions, re-exported', () => {
  assert.equal(netField, core.netField);
  assert.equal(forceAt, core.forceAt);
});

test('netField through the three door reads a zero field from no bodies', () => {
  assert.deepEqual(netField([], {}, 10, 10), { x: 0, y: 0 });
});
