/**
 * Element motion in a live field: `[data-move]` with `data-warp` and `data-dock` (§22.3).
 *
 * An element's box already includes the transform the engine wrote, so the engine has to take that
 * transform off to find the layout slot. These elements measure that way, as in a browser.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createField } from './field.ts';
import type { FieldHost } from './host.ts';

(globalThis as { CustomEvent?: unknown }).CustomEvent ??= class {
  type: string;
  constructor(type: string) { this.type = type; }
};

const kebab = (s: string): string => s.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());

/** A 20px box centred on (x, 300) in the layout, drawn where its own `translate()` puts it. */
function element(x: number, dataset: Record<string, string>, id = '') {
  const attrs = new Map<string, string>();
  const events: string[] = [];
  const translate = (): [number, number] => {
    const m = /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(el.style.transform ?? '');
    return m ? [Number(m[1]), Number(m[2])] : [0, 0];
  };
  const el = {
    id, dataset, events, isConnected: true,
    style: { setProperty() {}, removeProperty() {} } as unknown as Record<string, string>,
    /** where the element's centre is drawn */
    get at(): number { return x + translate()[0]; },
    getAttribute: (n: string) => attrs.get(n) ?? Object.entries(dataset).find(([k]) => 'data-' + kebab(k) === n)?.[1] ?? null,
    hasAttribute: (n: string) => el.getAttribute(n) !== null,
    setAttribute: (n: string, v: string) => void attrs.set(n, v),
    removeAttribute: (n: string) => void attrs.delete(n),
    dispatchEvent: (e: { type: string }) => (events.push(e.type), true),
    addEventListener() {}, removeEventListener() {},
    closest: () => null, matches: () => false, contains: () => false,
    querySelector: () => null, querySelectorAll: () => [],
    getBoundingClientRect() {
      const [tx, ty] = translate();
      const left = x + tx - 10, top = 300 + ty - 10;
      return { left, top, right: left + 20, bottom: top + 20, width: 20, height: 20, x: left, y: top, toJSON: () => ({}) };
    },
  };
  return el;
}

function rig(...els: ReturnType<typeof element>[]) {
  let pending: ((t: number) => void) | null = null;
  let now = 0;
  const off = (): (() => void) => () => {};
  const host = {
    root: {
      querySelectorAll: (sel: string) => els.filter((e) =>
        (sel.includes('[data-body]') && 'body' in e.dataset) || (sel === '[data-move]' && 'move' in e.dataset)),
      querySelector: (sel: string) => els.find((e) => '#' + e.id === sel) ?? null,
    } as unknown as ParentNode,
    viewport: () => ({ width: 800, height: 600, dpr: 1 }),
    scrollY: () => 0, scrollHeight: () => 600, reducedMotion: () => false, hidden: () => false,
    raf: (cb: (t: number) => void) => ((pending = cb), 1), cancelRaf: () => void (pending = null),
    onResize: off, onScroll: off, onVisibility: off, onInput: off, onBodyEvent: off,
  } as unknown as FieldHost;
  const field = createField(null, { host, render: 'none', density: 0, waves: false, rng: () => 0.5 });
  const frames = (n: number): void => {
    for (let i = 0; i < n; i++) { now += 16; const cb = pending; pending = null; cb?.(now); }
  };
  return { field, frames };
}

test('a warped element arrives at the paired throat and walks home, however far that is', () => {
  const mover = element(100, { move: '', warp: '' });
  const { field, frames } = rig(
    mover,
    element(105, { body: 'warp', pair: '#far', absorb: '40', strength: '0' }),
    element(400, { body: 'warp', strength: '0' }, 'far'),
  );
  for (let i = 0; i < 30 && !mover.events.includes('field:relocated'); i++) frames(1);
  assert.ok(Math.abs(mover.at - 400) < 0.1, `lands at the far throat, at ${mover.at}`);
  const trail = Array.from({ length: 40 }, () => (frames(1), mover.at));
  assert.ok(trail[0]! > 350, `is still out there on the next frame, at ${trail[0]}`);
  assert.ok(trail.at(-1)! < 390, 'and is heading home');
  field.destroy();
});

test('a docked element reaches the core of the sink and holds there', () => {
  const mover = element(300, { move: '', dock: '' });
  const { field, frames } = rig(mover, element(340, { body: 'sink', absorb: '60', strength: '0' }));
  frames(80);
  assert.ok(mover.events.includes('field:captured'));
  assert.ok(Math.abs(mover.at - 340) < 0.1, `sits at the core, at ${mover.at}`);
  assert.equal(mover.getAttribute('aria-hidden'), 'true');
  field.destroy();
});

test('destroying the field gives a docked element back at full size', () => {
  const mover = element(300, { move: '', dock: '' });
  const { field, frames } = rig(mover, element(340, { body: 'sink', absorb: '60', strength: '0' }));
  frames(80);
  assert.match(mover.style.transform!, /scale\(0/);
  field.destroy();
  assert.equal(mover.style.transform, '');
  assert.equal(mover.style.opacity, '');
  assert.equal(mover.getAttribute('aria-hidden'), null);
});
