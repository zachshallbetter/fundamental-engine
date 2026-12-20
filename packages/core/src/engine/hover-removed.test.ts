/**
 * A hovered [data-hot] element that is removed from the DOM releases its hover state (audit L9).
 *
 * Removing an element fires no pointerleave and no focusout, so nothing ran the leave handler: the
 * accent stayed on the removed element's colour, its thread links kept pointing at detached nodes
 * (which measure as an empty box at the origin, so the threads drew to the corner), and the element
 * kept `data-active="1"`. The rescan prune then dropped the listeners that could have cleared it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createField } from './field.ts';
import type { FieldHost } from './host.ts';

type Call = [name: string, ...args: unknown[]];

interface Hot {
  dataset: Record<string, string>;
  isConnected: boolean;
  rects: number;
  fire(type: string): void;
}

function rig() {
  const calls: Call[] = [];
  const styles: string[] = [];
  const strokes: string[] = [];
  const sink: unknown = new Proxy(() => sink, { get: () => sink });
  const ctx = new Proxy({} as Record<string, unknown>, {
    get: (t, k: string) => (k in t ? t[k] : (...args: unknown[]) => (calls.push([k, ...args]), sink)),
    set: (t, k: string, v) => {
      if (k === 'fillStyle' || k === 'strokeStyle') styles.push(String(v));
      if (k === 'strokeStyle') strokes.push(String(v));
      t[k] = v;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  const node = (): HTMLCanvasElement =>
    ({
      width: 0, height: 0, style: {} as Record<string, string>, setAttribute: () => {}, getContext: () => ctx,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, x: 0, y: 0, toJSON: () => ({}) }),
    }) as unknown as HTMLCanvasElement;

  const hots: Hot[] = [];
  const group = { querySelectorAll: () => hots.filter((h) => h.isConnected) };
  const hot = (x: number, color?: string): Hot => {
    const handlers = new Map<string, Set<() => void>>();
    const el = {
      dataset: (color ? { color } : {}) as Record<string, string>,
      isConnected: true,
      rects: 0,
      closest: () => group,
      querySelectorAll: () => [],
      addEventListener: (type: string, fn: () => void) => void (handlers.get(type) ?? handlers.set(type, new Set()).get(type)!).add(fn),
      removeEventListener: (type: string, fn: () => void) => void handlers.get(type)?.delete(fn),
      getBoundingClientRect() {
        el.rects++;
        // a detached element measures as an empty box at the origin, as in a browser
        return el.isConnected
          ? { left: x, top: 300, right: x + 20, bottom: 320, width: 20, height: 20, x, y: 300, toJSON: () => ({}) }
          : { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) };
      },
      fire: (type: string) => handlers.get(type)?.forEach((fn) => fn()),
    };
    hots.push(el);
    return el;
  };

  let pending: ((t: number) => void) | null = null;
  let now = 0;
  const off = (): (() => void) => () => {};
  const host: FieldHost = {
    root: {
      querySelectorAll: (sel: string) => (sel.startsWith('[data-hot]') ? hots.filter((h) => h.isConnected) : []),
      querySelector: () => null,
    } as unknown as ParentNode,
    viewport: () => ({ width: 800, height: 600, dpr: 1 }),
    scrollY: () => 0, scrollHeight: () => 600, reducedMotion: () => false, hidden: () => false,
    raf: (cb) => ((pending = cb), 1), cancelRaf: () => void (pending = null),
    createCanvas: node,
    onResize: off, onScroll: off, onVisibility: off, onInput: off, onBodyEvent: off,
  };
  return {
    canvas: node(), host, hot,
    /** run `n` frames and return the draw calls and the colours set during them */
    frames(n: number) {
      const from = calls.length;
      const sFrom = styles.length;
      const kFrom = strokes.length;
      for (let i = 0; i < n; i++) { now += 16; const cb = pending; pending = null; cb?.(now); }
      return { calls: calls.slice(from), styles: styles.slice(sFrom), strokes: strokes.slice(kFrom) };
    },
  };
}

const seeded = (): (() => number) => {
  let a = 7;
  return () => ((a = (a * 1664525 + 1013904223) >>> 0), a / 4294967296);
};

/** the thread strokes: threads are the only 0.22-alpha strokes the dots renderer makes */
const threadStrokes = (styles: string[]): number => styles.filter((s) => /,0\.22\)$/.test(s)).length;
/** how red the accent is: mean of (r - b) over the stroke colours (the links renderer strokes its
 *  links in the live accent; a lone element has no siblings, so no thread strokes are mixed in) */
const redness = (styles: string[]): number => {
  let sum = 0, n = 0;
  for (const s of styles) {
    if (!s.startsWith('rgba(')) continue;
    // the eased accent is fractional and can print in exponent form, so parse rather than match digits
    const [red, , blue] = s.slice(5).split(',').map(Number);
    sum += red! - blue!;
    n++;
  }
  assert.ok(n > 0, 'the sample holds accent strokes');
  return sum / n;
};

test('hover draws threads to the siblings; a normal pointerleave clears them (baseline)', () => {
  const r = rig();
  const a = r.hot(100, '#ff0000');
  r.hot(400);
  r.hot(700);
  const field = createField(r.canvas, { host: r.host, render: 'dots', rng: seeded() });
  try {
    field.scan();
    r.frames(5);
    a.fire('pointerenter');
    assert.equal(threadStrokes(r.frames(1).styles), 2, 'one thread to each of the two siblings');
    a.fire('pointerleave');
    assert.equal(threadStrokes(r.frames(1).styles), 0);
  } finally { field.destroy(); }
});

test('L9: a hovered element removed from the DOM stops drawing threads on the next frame, with no rescan', () => {
  const r = rig();
  const a = r.hot(100, '#ff0000');
  const b = r.hot(400);
  r.hot(700);
  const field = createField(r.canvas, { host: r.host, render: 'dots', rng: seeded() });
  try {
    field.scan();
    r.frames(5);
    a.fire('pointerenter');
    assert.equal(threadStrokes(r.frames(1).styles), 2);
    assert.equal(a.dataset.active, '1');

    a.isConnected = false; // removed while hovered: no pointerleave fires
    const before = [a.rects, b.rects];
    const after = r.frames(3);
    assert.equal(threadStrokes(after.styles), 0, 'no thread is drawn from a detached element');
    assert.deepEqual([a.rects, b.rects], before, 'the detached element and its siblings are no longer measured');
    assert.equal(a.dataset.active, '0', 'the removed element is not left marked active');
    assert.ok(!after.calls.some(([k, x, y]) => k === 'moveTo' && x === 0 && y === 0), 'nothing is drawn from the corner');
  } finally { field.destroy(); }
});

test('L9: the accent returns from the removed element\'s colour', () => {
  const run = (remove: boolean): number => {
    const r = rig();
    const a = r.hot(100, '#ff0000');
    const field = createField(r.canvas, { host: r.host, render: 'links', rng: seeded() });
    try {
      field.scan();
      r.frames(5);
      a.fire('pointerenter');
      r.frames(120); // the accent eases to red
      if (remove) a.isConnected = false;
      r.frames(240); // and, once released, eases back
      return redness(r.frames(30).strokes);
    } finally { field.destroy(); }
  };
  const never = (() => {
    const r = rig();
    r.hot(100, '#ff0000');
    const field = createField(r.canvas, { host: r.host, render: 'links', rng: seeded() });
    try { field.scan(); r.frames(366); return redness(r.frames(30).strokes); } finally { field.destroy(); }
  })();
  const held = run(false);
  const removed = run(true);
  assert.ok(held > never + 40, `a held hover reddens the field (held ${held.toFixed(1)}, never hovered ${never.toFixed(1)})`);
  assert.ok(Math.abs(removed - never) < 5, `after removal the field is back at its own accent (removed ${removed.toFixed(1)}, never hovered ${never.toFixed(1)})`);
});

test('L9: a rescan after the removal releases the hover state too, before the prune drops its listeners', () => {
  const r = rig();
  const a = r.hot(100, '#ff0000');
  r.hot(400);
  // render 'none': no frame runs, so only the rescan path can release it
  const field = createField({} as HTMLCanvasElement, { host: r.host, render: 'none' });
  try {
    field.scan();
    a.fire('pointerenter');
    assert.equal(a.dataset.active, '1');
    a.isConnected = false;
    field.scan();
    assert.equal(a.dataset.active, '0');
    assert.equal(a.dataset.fxEngaged, undefined, 'and it is still pruned');
  } finally { field.destroy(); }
});

test('L9: a removed SIBLING stops being a thread endpoint while the hovered element stays', () => {
  const r = rig();
  const a = r.hot(100, '#ff0000');
  const b = r.hot(400);
  r.hot(700);
  const field = createField(r.canvas, { host: r.host, render: 'dots', rng: seeded() });
  try {
    field.scan();
    r.frames(5);
    a.fire('pointerenter');
    assert.equal(threadStrokes(r.frames(1).styles), 2);
    b.isConnected = false;
    const after = r.frames(1);
    assert.equal(threadStrokes(after.styles), 1, 'the thread to the remaining sibling is still drawn');
    assert.equal(a.dataset.active, '1', 'the hovered element is untouched');
    b.isConnected = true;
    assert.equal(threadStrokes(r.frames(1).styles), 2, 'and the thread returns with the element');
  } finally { field.destroy(); }
});

test('L9: an element with no isConnected property is treated as present (non-DOM hosts)', () => {
  const r = rig();
  const a = r.hot(100, '#ff0000');
  const b = r.hot(400);
  delete (a as unknown as { isConnected?: boolean }).isConnected;
  delete (b as unknown as { isConnected?: boolean }).isConnected;
  const field = createField(r.canvas, { host: r.host, render: 'dots', rng: seeded() });
  try {
    (r.host.root as unknown as { querySelectorAll: (sel: string) => unknown[] }).querySelectorAll = (sel) =>
      sel.startsWith('[data-hot]') ? [a, b] : [];
    field.scan();
    r.frames(5);
    a.fire('pointerenter');
    assert.equal(a.dataset.active, '1');
    r.frames(3);
    assert.equal(a.dataset.active, '1', 'not released');
  } finally { field.destroy(); }
});
