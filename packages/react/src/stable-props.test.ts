/**
 * Inline option literals must not rebuild the field (audit L1).
 *
 * React compares effect dependencies by identity. `palette={['#f80', '#05f']}`, `overlay={['grid']}`,
 * `waveCenter={{ x, y }}` and `restingMotion={{ mode }}` written inline are new values on every
 * render, so the mount effect tore the field down and built a new one each time the parent rendered:
 * every particle reseeded, every body rescanned. `onReady` fires once per field built, which makes it
 * the count these tests read. `useFieldField` also dropped `restingMotion`; the last test covers it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import TestRenderer from 'react-test-renderer';
// the BUILT door: node --test strips types but does not transform JSX (same as field.test.ts)
import { FieldField, useFieldField } from '../dist/index.js';
import type { FieldHandle, FieldOptions } from '@fundamental-engine/core';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const act = React.act;

const noop = (): void => {};
const makeCanvas = (): unknown => ({
  width: 0,
  height: 0,
  style: {} as Record<string, string>,
  setAttribute: noop,
  getContext: () => ({ setTransform: noop, clearRect: noop, fillRect: noop }),
  remove: noop,
});
const g = globalThis as Record<string, unknown>;
g.window = { innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1, scrollY: 0, addEventListener: noop, removeEventListener: noop };
g.document = {
  body: { appendChild: noop },
  documentElement: { scrollHeight: 2000 },
  createElement: makeCanvas,
  querySelectorAll: () => [],
  addEventListener: noop,
  removeEventListener: noop,
  hidden: false,
};
g.requestAnimationFrame = () => 1; // never invoked: only mount and teardown are exercised
g.cancelAnimationFrame = noop;

/** render `<FieldField>` with props from `make()`, re-render it `again` more times, return the fields built */
async function fieldsBuilt(make: (i: number) => FieldOptions, again = 5): Promise<FieldHandle[]> {
  const built: FieldHandle[] = [];
  const el = (i: number): React.ReactElement =>
    React.createElement(FieldField, { ...make(i), onReady: (f: FieldHandle) => void built.push(f) });
  let renderer!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = TestRenderer.create(el(0), { createNodeMock: makeCanvas });
  });
  for (let i = 1; i <= again; i++) await act(async () => renderer.update(el(i)));
  await act(async () => renderer.unmount());
  return built;
}

test('an inline palette array does not rebuild the field on re-render', async () => {
  assert.equal((await fieldsBuilt(() => ({ palette: ['#ff8200', '#005aff'] }))).length, 1);
});

test('an inline overlay stack does not rebuild the field on re-render', async () => {
  assert.equal((await fieldsBuilt(() => ({ overlay: ['grid', 'path'] }))).length, 1);
});

test('an inline waveCenter object or function does not rebuild the field on re-render', async () => {
  assert.equal((await fieldsBuilt(() => ({ waves: true, waveCenter: { x: 0.5, y: 0.5 } }))).length, 1);
  assert.equal((await fieldsBuilt(() => ({ waves: true, waveCenter: () => ({ x: 0.5, y: 0.5 }) }))).length, 1);
});

test('an inline restingMotion object does not rebuild the field on re-render', async () => {
  assert.equal((await fieldsBuilt(() => ({ restingMotion: { mode: 'thermal' } }))).length, 1);
});

test('a real change to one of those options still rebuilds the field', async () => {
  assert.equal((await fieldsBuilt((i) => ({ palette: ['#ff8200', i < 3 ? '#005aff' : '#00ff88'] }))).length, 2);
  assert.equal((await fieldsBuilt((i) => ({ waves: true, waveCenter: { x: i < 3 ? 0.2 : 0.8, y: 0.5 } }))).length, 2);
  assert.equal((await fieldsBuilt((i) => ({ overlay: i < 3 ? ['grid'] : ['grid', 'path'] }))).length, 2);
});

/** mount `useFieldField(opts)`, run `frames` engine frames, and return the particle buffer it ends on */
async function particlesAfter(opts: FieldOptions, frames: number): Promise<number[]> {
  let pending: ((t: number) => void) | null = null;
  const prevRaf = g.requestAnimationFrame;
  g.requestAnimationFrame = (cb: (t: number) => void) => ((pending = cb), 1);
  let field: FieldHandle | null = null;
  function Harness(): React.ReactElement {
    const { canvasRef, fieldRef } = useFieldField(opts);
    React.useEffect(() => void (field = fieldRef.current));
    return React.createElement('canvas', { ref: canvasRef });
  }
  let renderer!: TestRenderer.ReactTestRenderer;
  try {
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(Harness), { createNodeMock: makeCanvas });
    });
    assert.ok(field, 'the hook built a field');
    for (let i = 1; i <= frames; i++) {
      const cb = pending as ((t: number) => void) | null;
      pending = null;
      cb?.(i * 16);
    }
    const out = new Float32Array(4096);
    const n = (field as FieldHandle).readParticles(out);
    assert.ok(n > 0, 'the field holds particles');
    return [...out.subarray(0, 64)];
  } finally {
    await act(async () => renderer.unmount());
    g.requestAnimationFrame = prevRaf;
  }
}

test('useFieldField forwards restingMotion to the engine', async () => {
  // the same seeded field twice; the only difference is the resting-motion floor
  const seeded = (): (() => number) => {
    let a = 11;
    return () => ((a = (a * 1664525 + 1013904223) >>> 0), a / 4294967296);
  };
  const base = (): FieldOptions => ({ render: 'none', rng: seeded() });
  const still = await particlesAfter(base(), 60);
  const again = await particlesAfter(base(), 60);
  assert.deepEqual(again, still, 'the rig is deterministic');
  const stirred = await particlesAfter({ ...base(), restingMotion: { mode: 'thermal', strength: 4 } }, 60);
  assert.notDeepEqual(stirred, still, 'the floor reached the engine and moved the matter');
});
