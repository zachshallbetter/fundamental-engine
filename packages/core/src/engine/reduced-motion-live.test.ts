/**
 * Reduced motion is honoured LIVE by the draw path, not captured at boot (audit M7).
 *
 * The timestep already followed the host's setting frame by frame. Two things did not: the spark
 * gate read a constant captured when the field was created, and the thread, wave and bound-matter
 * draws animated from the running clock. So a field whose user turned reduced motion on after load
 * still popped sparks and still rippled. These tests toggle the host's answer mid-run and assert on
 * what reaches the canvas.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createField } from './field.ts';
import type { FieldHost } from './host.ts';

type Call = [name: string, ...args: unknown[]];

function rig(): {
  canvas: HTMLCanvasElement;
  host: FieldHost;
  calls: Call[];
  setReduced(on: boolean): void;
  /** run `n` frames 16ms apart and return the draw calls they made */
  frames(n: number): Call[];
} {
  const calls: Call[] = [];
  // gradients and the like: anything a call returns accepts any further call
  const sink: unknown = new Proxy(() => sink, { get: () => sink });
  const ctx = new Proxy({} as Record<string, unknown>, {
    get: (t, k: string) => (k in t ? t[k] : (...args: unknown[]) => (calls.push([k, ...args]), sink)),
    set: (t, k: string, v) => ((t[k] = v), true),
  }) as unknown as CanvasRenderingContext2D;
  const node = (): HTMLCanvasElement =>
    ({
      width: 0,
      height: 0,
      style: {} as Record<string, string>,
      setAttribute: () => {},
      getContext: () => ctx,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, x: 0, y: 0, toJSON: () => ({}) }),
    }) as unknown as HTMLCanvasElement;
  let reduced = false;
  let pending: ((t: number) => void) | null = null;
  let now = 0;
  const off = (): (() => void) => () => {};
  const host: FieldHost = {
    root: { querySelectorAll: () => [], querySelector: () => null } as unknown as ParentNode,
    viewport: () => ({ width: 800, height: 600, dpr: 1 }),
    scrollY: () => 0,
    scrollHeight: () => 600,
    reducedMotion: () => reduced,
    hidden: () => false,
    raf: (cb) => ((pending = cb), 1),
    cancelRaf: () => void (pending = null),
    createCanvas: node,
    onResize: off,
    onScroll: off,
    onVisibility: off,
    onInput: off,
    onBodyEvent: off,
  };
  return {
    canvas: node(),
    host,
    calls,
    setReduced: (on) => void (reduced = on),
    frames(n) {
      const from = calls.length;
      for (let i = 0; i < n; i++) {
        now += 16;
        const cb = pending;
        pending = null;
        cb?.(now);
      }
      return calls.slice(from);
    },
  };
}

/** the geometry a batch of frames drew: every path and arc coordinate, in order */
const geometry = (calls: Call[]): string =>
  JSON.stringify(calls.filter(([k]) => k === 'arc' || k === 'lineTo' || k === 'moveTo'));

// a seeded rng so two fields built the same way seed the same matter
const seeded = (): (() => number) => {
  let a = 7;
  return () => ((a = (a * 1664525 + 1013904223) >>> 0), a / 4294967296);
};

test('reduced motion turned on after boot stills the wave and bound-matter draws', () => {
  const r = rig();
  const field = createField(r.canvas, { host: r.host, render: 'dots', waves: true, rng: seeded() });
  try {
    r.frames(40); // boot, moving
    const movingA = geometry(r.frames(4));
    const movingB = geometry(r.frames(4));
    assert.notEqual(movingA, movingB, 'the scene animates while motion is allowed');

    r.setReduced(true);
    r.frames(8); // let the switch land
    // under reduced motion the engine redraws every 4th frame; compare two such redraws
    const stillA = geometry(r.frames(4));
    const stillB = geometry(r.frames(4));
    assert.ok(stillA.length > 2, 'the frozen scene is still drawn');
    assert.equal(stillA, stillB, 'nothing drawn moves between redraws under reduced motion');

    r.setReduced(false);
    r.frames(8);
    assert.notEqual(geometry(r.frames(4)), geometry(r.frames(4)), 'the scene animates again once motion is allowed');
  } finally {
    field.destroy();
  }
});

test('burst() spawns no sparks once reduced motion is on, and clears sparks already in flight', () => {
  const r = rig();
  let draws = 0;
  const base = seeded();
  const rng = (): number => (draws++, base());
  // no waves, so nothing is bound: the only thing burst() draws from the rng for is its sparks
  const field = createField(r.canvas, { host: r.host, render: 'dots', waves: false, rng });
  try {
    const arcs = (calls: Call[]): number => calls.filter(([k]) => k === 'arc').length;
    r.frames(10);
    const matter = arcs(r.frames(1)); // the arcs one draw of the matter alone makes
    assert.ok(matter > 0);

    let before = draws;
    field.burst(400, 300);
    assert.ok(draws > before, 'with motion allowed, burst() draws spark directions from the rng');
    assert.ok(arcs(r.frames(1)) > matter, 'and the sparks are drawn on top of the matter');

    r.setReduced(true);
    r.frames(4);
    // under reduced motion the engine redraws once every 4 frames
    assert.equal(arcs(r.frames(4)), matter, 'sparks in flight are cleared when motion is switched off');

    before = draws;
    field.burst(400, 300);
    assert.equal(draws, before, 'burst() spawns no sparks under reduced motion');
    assert.equal(arcs(r.frames(4)), matter);
  } finally {
    field.destroy();
  }
});
