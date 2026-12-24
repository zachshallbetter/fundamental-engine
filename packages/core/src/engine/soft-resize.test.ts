/**
 * Soft resize — a mobile browser's URL bar showing/hiding fires `resize` with a small height-only
 * change, continuously, as the page scrolls. Every resize used to rebuild the whole swarm (new
 * particles, captured matter dropped) and re-scan the DOM, so the field reset mid-scroll. A
 * height-only change within the soft band now keeps the swarm and only re-measures bodies; a width
 * change or a large height change still rebuilds, once, after the host's resize events stop: a window
 * drag sends one per step. Driven headlessly through a host whose resize callback the test fires by
 * hand, with the rebuild timer mocked.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createField } from './field.ts';
import type { FieldHost } from './host.ts';

function resizableHost(): { host: FieldHost; resize: (w: number, h: number) => void; scans: () => number } {
  let W = 400;
  let H = 800;
  let onResize: (() => void) | null = null;
  let scans = 0;
  const off = (): void => {};
  const host: FieldHost = {
    root: {
      querySelectorAll: () => {
        scans++;
        return [];
      },
      querySelector: () => null,
    } as unknown as ParentNode,
    viewport: () => ({ width: W, height: H, dpr: 1 }),
    scrollY: () => 0,
    scrollHeight: () => H,
    reducedMotion: () => false,
    hidden: () => false,
    raf: () => 0, // never auto-loops; the test drives resize directly
    cancelRaf: off,
    createCanvas: () => ({}) as unknown as HTMLCanvasElement,
    onResize: (cb) => {
      onResize = cb;
      return off;
    },
    onScroll: () => off,
    onVisibility: () => off,
    onInput: () => off,
    onBodyEvent: () => off,
  };
  return {
    host,
    resize: (w, h) => {
      W = w;
      H = h;
      onResize?.();
    },
    scans: () => scans,
  };
}

function ids(field: ReturnType<typeof createField>): number[] {
  const out = new Uint32Array(4096);
  return [...out.subarray(0, field.readParticleIds(out))];
}

function ys(field: ReturnType<typeof createField>): number[] {
  const n = field.particleCount();
  const out = new Float32Array(n * 5);
  const w = field.readParticles(out);
  return Array.from({ length: w }, (_, i) => out[i * 5 + 1]!);
}

test('a small height-only resize (URL bar) keeps the swarm and does not re-scan the DOM', () => {
  const { host, resize, scans } = resizableHost();
  const field = createField({} as HTMLCanvasElement, { host, render: 'none' });
  try {
    const before = ids(field);
    assert.ok(before.length > 0, 'the field seeded a swarm');
    const scansBefore = scans();

    resize(400, 744); // the URL bar collapses: 56px shorter
    assert.deepEqual(ids(field), before, 'every particle survives the resize');
    assert.equal(scans() - scansBefore, 0, 'no DOM re-scan for a soft resize');

    resize(400, 800); // and expands again
    assert.deepEqual(ids(field), before, 'still the same swarm');
  } finally {
    field.destroy();
  }
});

test('a soft shrink folds matter below the new floor back into the field', () => {
  const { host, resize } = resizableHost();
  const field = createField({} as HTMLCanvasElement, { host, render: 'none' });
  try {
    resize(400, 660); // 140px shorter — inside the soft band
    for (const y of ys(field)) assert.ok(y <= 660, `particle y ${y} is inside the 660px field`);
  } finally {
    field.destroy();
  }
});

function xs(field: ReturnType<typeof createField>): number[] {
  const n = field.particleCount();
  const out = new Float32Array(n * 5);
  const w = field.readParticles(out);
  return Array.from({ length: w }, (_, i) => out[i * 5]!);
}

/** The wait the engine holds after the last resize event before it rebuilds (RESIZE_REBUILD_MS). */
const WAIT = 150;

test('a width change or a large height change rebuilds the swarm once the viewport holds still', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { host, resize, scans } = resizableHost();
  const field = createField({} as HTMLCanvasElement, { host, render: 'none' });
  try {
    const first = ids(field);
    let s = scans();
    resize(420, 800); // width changed: rotate, window drag
    assert.deepEqual(ids(field), first, 'the swarm is kept while the resize may still be going');
    assert.equal(scans(), s, 'and the DOM is not re-scanned yet');
    t.mock.timers.tick(WAIT);
    assert.notDeepEqual(ids(field), first, 'a width change rebuilds after the wait');
    assert.ok(scans() > s, 'and re-scans the DOM');

    const second = ids(field);
    s = scans();
    resize(420, 500); // 300px shorter, well outside the soft band
    t.mock.timers.tick(WAIT);
    assert.notDeepEqual(ids(field), second, 'a large height change rebuilds');
    assert.ok(scans() > s, 'and re-scans the DOM');
  } finally {
    field.destroy();
  }
});

test('soft resizes are measured from the built height, so they cannot creep past the band', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { host, resize, scans } = resizableHost();
  const field = createField({} as HTMLCanvasElement, { host, render: 'none' });
  try {
    const first = ids(field);
    resize(400, 700); // -100: soft
    t.mock.timers.tick(WAIT);
    assert.deepEqual(ids(field), first, 'a soft resize schedules no rebuild');
    const s = scans();
    resize(400, 600); // -200 from the built 800: rebuild, even though this step is only -100
    t.mock.timers.tick(WAIT);
    assert.notDeepEqual(ids(field), first, 'cumulative drift past the band rebuilds');
    assert.ok(scans() > s);
  } finally {
    field.destroy();
  }
});

test('a window drag rebuilds once, after the last event, not once per event', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { host, resize, scans } = resizableHost();
  const field = createField({} as HTMLCanvasElement, { host, render: 'none' });
  try {
    const first = ids(field);
    const s = scans();
    for (let w = 410; w <= 600; w += 10) {
      resize(w, 800);
      t.mock.timers.tick(WAIT - 1); // each event restarts the wait
    }
    assert.deepEqual(ids(field), first, 'twenty width changes, and the swarm is still the first one');
    assert.equal(scans(), s, 'with no DOM re-scan during the drag');
    t.mock.timers.tick(1);
    const rebuilt = ids(field);
    assert.notDeepEqual(rebuilt, first, 'the rebuild runs when the wait completes');
    const after = scans();
    assert.ok(after > s, 'with one re-scan');
    t.mock.timers.tick(WAIT * 4);
    assert.deepEqual(ids(field), rebuilt, 'and nothing rebuilds again');
    assert.equal(scans(), after);
  } finally {
    field.destroy();
  }
});

test('a deferred shrink folds matter back inside the new width at once', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { host, resize } = resizableHost();
  const field = createField({} as HTMLCanvasElement, { host, render: 'none' });
  try {
    assert.ok(xs(field).some((x) => x > 250), 'the 400px swarm has matter past 250px');
    resize(250, 800);
    for (const x of xs(field)) assert.ok(x <= 250, `particle x ${x} is inside the 250px field before the rebuild`);
  } finally {
    field.destroy();
  }
});

test('returning to the built viewport cancels the pending rebuild', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { host, resize, scans } = resizableHost();
  const field = createField({} as HTMLCanvasElement, { host, render: 'none' });
  try {
    const first = ids(field);
    const s = scans();
    resize(520, 800);
    resize(400, 800); // dragged back to where it was built
    t.mock.timers.tick(WAIT * 4);
    assert.deepEqual(ids(field), first, 'the swarm built for 400x800 is kept');
    assert.equal(scans(), s);
  } finally {
    field.destroy();
  }
});

test('destroy cancels the pending rebuild', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { host, resize, scans } = resizableHost();
  const field = createField({} as HTMLCanvasElement, { host, render: 'none' });
  resize(520, 800);
  const s = scans();
  field.destroy();
  t.mock.timers.tick(WAIT * 4);
  assert.equal(scans(), s, 'no scan runs on a destroyed field');
});

test('a field mounted at 0x0 builds for its first real size at once', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { host, resize, scans } = resizableHost();
  resize(0, 0); // sets the size the host reports before the field exists
  const field = createField({} as HTMLCanvasElement, { host, render: 'none' });
  try {
    const s = scans();
    resize(400, 800);
    assert.ok(scans() > s, 're-scans without waiting');
    assert.ok(field.particleCount() > 0, 'and has a swarm');
  } finally {
    field.destroy();
  }
});
