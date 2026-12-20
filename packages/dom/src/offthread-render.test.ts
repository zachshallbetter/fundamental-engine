import { test } from 'node:test';
import assert from 'node:assert/strict';

test('attachOffthreadRender returns supported=false when OffscreenCanvas unavailable (Node)', async () => {
  // In Node, OffscreenCanvas is not available → should return { supported: false }
  const { attachOffthreadRender } = await import('./worker/offthread-bridge.ts');
  const fakeField = { particleCount: () => 0, readParticles: () => 0 } as any;
  const fakeCanvas = { width: 400, height: 300, transferControlToOffscreen: undefined } as any;
  const result = attachOffthreadRender(fakeField, fakeCanvas);
  assert.equal(result.supported, false, 'graceful fallback in Node/no-OffscreenCanvas env');
  result.teardown(); // should not throw
});

// ── M12: resize, pool growth, worker failure ────────────────────────────────────────────────────
// A harness that stands in for the browser pieces the bridge touches: a Worker that records what it
// is sent, a canvas with a layout box, and a requestAnimationFrame the test steps by hand.

interface Posted { msg: any; transfer: unknown[] }

function harness(opts: { particles?: () => number; throwOnWorker?: boolean; resizeObserver?: boolean } = {}) {
  const g = globalThis as any;
  const saved: Record<string, unknown> = {};
  for (const k of ['OffscreenCanvas', 'Worker', 'requestAnimationFrame', 'cancelAnimationFrame', 'ResizeObserver', 'window']) saved[k] = g[k];

  const posted: Posted[] = [];
  const listeners: Record<string, ((e: any) => void)[]> = {};
  let terminated = 0;
  class FakeWorker {
    constructor() { if (opts.throwOnWorker) throw new Error('blocked by CSP'); }
    postMessage(msg: any, transfer: unknown[] = []) { posted.push({ msg, transfer }); }
    addEventListener(type: string, fn: (e: any) => void) { (listeners[type] ??= []).push(fn); }
    terminate() { terminated++; }
  }
  const emit = (type: string, e: any) => { for (const fn of listeners[type] ?? []) fn(e); };

  let rafCb: (() => void) | null = null;
  let cancelled = 0;
  g.requestAnimationFrame = (cb: () => void) => { rafCb = cb; return 1; };
  g.cancelAnimationFrame = () => { cancelled++; rafCb = null; };
  g.OffscreenCanvas = class {};
  g.Worker = FakeWorker;

  const observed: (() => void)[] = [];
  let disconnected = 0;
  if (opts.resizeObserver !== false) {
    g.ResizeObserver = class {
      cb: () => void;
      constructor(cb: () => void) { this.cb = cb; }
      observe() { observed.push(this.cb); }
      disconnect() { disconnected++; }
    };
  } else {
    g.ResizeObserver = undefined;
  }
  const winListeners: Record<string, (() => void)[]> = {};
  g.window = {
    devicePixelRatio: 2,
    addEventListener: (t: string, fn: () => void) => { (winListeners[t] ??= []).push(fn); },
    removeEventListener: (t: string, fn: () => void) => { winListeners[t] = (winListeners[t] ?? []).filter((f) => f !== fn); },
  };

  const box = { width: 400, height: 300 };
  let transfers = 0;
  const canvas = {
    width: 800,
    height: 600,
    getBoundingClientRect: () => ({ width: box.width, height: box.height }),
    transferControlToOffscreen: () => { transfers++; return {}; },
  } as any;

  const allocations: number[] = [];
  const field = {
    particleCount: () => (opts.particles ? opts.particles() : 10),
    readParticles: (buf: Float32Array) => { allocations.push(buf.length); return 0; },
  } as any;

  return {
    canvas, field, posted, box, allocations,
    frames: () => posted.filter((p) => p.msg.type === 'frame'),
    step: () => { const cb = rafCb; rafCb = null; cb?.(); },
    /** The worker finishes the frame in flight and hands its buffer back, as render-worker does. */
    done: () => {
      const last = posted.filter((p) => p.msg.type === 'frame').at(-1)!;
      emit('message', { data: { type: 'done', frameN: last.msg.frameN, particles: last.msg.particles } });
    },
    emit,
    resize: (w: number, h: number) => { box.width = w; box.height = h; for (const cb of observed) cb(); for (const fn of winListeners.resize ?? []) fn(); },
    get terminated() { return terminated; },
    get cancelled() { return cancelled; },
    get transfers() { return transfers; },
    get disconnected() { return disconnected; },
    get windowResizeListeners() { return (winListeners.resize ?? []).length; },
    get rafPending() { return rafCb != null; },
    restore: () => { for (const k of Object.keys(saved)) g[k] = saved[k]; },
  };
}

test('M12: the frame carries the canvas layout size, and follows a resize', async () => {
  const { attachOffthreadRender } = await import('./worker/offthread-bridge.ts');
  const h = harness();
  try {
    const bridge = attachOffthreadRender(h.field, h.canvas);
    assert.equal(bridge.supported, true);
    assert.deepEqual([h.frames()[0]!.msg.W, h.frames()[0]!.msg.H, h.frames()[0]!.msg.dpr], [400, 300, 2]);

    h.done();
    h.resize(1000, 700);
    h.step();
    const f = h.frames().at(-1)!.msg;
    assert.deepEqual([f.W, f.H], [1000, 700], 'the size sent after a resize is the new layout size, not the pre-transfer canvas size');
    bridge.teardown();
  } finally { h.restore(); }
});

test('M12: a pinned dpr is used; otherwise the live devicePixelRatio is followed', async () => {
  const { attachOffthreadRender } = await import('./worker/offthread-bridge.ts');
  const h = harness();
  try {
    const live = attachOffthreadRender(h.field, h.canvas);
    h.done();
    (globalThis as any).window.devicePixelRatio = 3;
    h.step();
    assert.equal(h.frames().at(-1)!.msg.dpr, 3, 'a move to another display is picked up');
    live.teardown();
  } finally { h.restore(); }
  const h2 = harness();
  try {
    const pinned = attachOffthreadRender(h2.field, h2.canvas, { dpr: 1 });
    assert.equal(h2.frames()[0]!.msg.dpr, 1);
    pinned.teardown();
  } finally { h2.restore(); }
});

test('M12: without ResizeObserver the bridge follows window resize, and removes the listener on teardown', async () => {
  const { attachOffthreadRender } = await import('./worker/offthread-bridge.ts');
  const h = harness({ resizeObserver: false });
  try {
    const bridge = attachOffthreadRender(h.field, h.canvas);
    assert.equal(h.windowResizeListeners, 1);
    h.done();
    h.resize(640, 480);
    h.step();
    assert.deepEqual([h.frames().at(-1)!.msg.W, h.frames().at(-1)!.msg.H], [640, 480]);
    bridge.teardown();
    assert.equal(h.windowResizeListeners, 0);
  } finally { h.restore(); }
});

test('M12: above 1000 particles the pool grows once and is then reused, not reallocated per frame', async () => {
  const { attachOffthreadRender } = await import('./worker/offthread-bridge.ts');
  const h = harness({ particles: () => 5000 });
  try {
    const bridge = attachOffthreadRender(h.field, h.canvas);
    const buffers = new Set<unknown>();
    buffers.add(h.frames()[0]!.msg.particles);
    for (let i = 0; i < 50; i++) {
      h.done();
      h.step();
      buffers.add(h.frames().at(-1)!.msg.particles);
    }
    assert.equal(h.frames().length, 51);
    assert.equal(buffers.size, 1, `51 frames of 5000 particles used ${buffers.size} buffer(s); the unfixed pool allocated one per frame`);
    assert.ok(h.allocations.every((len) => len >= 5000 * 5), 'every buffer handed to readParticles fits the field');
    bridge.teardown();
  } finally { h.restore(); }
});

test('M12: a field that keeps growing settles on a larger buffer', async () => {
  const { attachOffthreadRender } = await import('./worker/offthread-bridge.ts');
  let n = 500;
  const h = harness({ particles: () => n });
  try {
    const bridge = attachOffthreadRender(h.field, h.canvas);
    const seen = new Set<unknown>();
    for (const count of [500, 3000, 3000, 9000, 9000, 9000, 9000]) {
      n = count;
      h.done();
      h.step();
      const m = h.frames().at(-1)!.msg;
      assert.ok(m.particles.length >= count * 5, `buffer fits ${count} particles`);
      seen.add(m.particles);
    }
    assert.ok(seen.size <= 3, `three sizes of field needed at most three buffers, got ${seen.size}`);
    bridge.teardown();
  } finally { h.restore(); }
});

test('M12: a worker error stops the loop, terminates the worker and reports once', async () => {
  const { attachOffthreadRender } = await import('./worker/offthread-bridge.ts');
  const h = harness();
  try {
    const errors: Error[] = [];
    attachOffthreadRender(h.field, h.canvas, { onError: (e) => errors.push(e) });
    assert.equal(h.rafPending, true);
    h.emit('error', { message: 'boom in worker' });
    assert.equal(errors.length, 1);
    assert.equal(errors[0]!.message, 'boom in worker');
    assert.equal(h.terminated, 1);
    assert.equal(h.rafPending, false, 'the frame loop is cancelled, not left spinning behind a pending gate');
    assert.equal(h.disconnected, 1);
    h.emit('error', { message: 'again' });
    h.emit('messageerror', {});
    assert.equal(errors.length, 1, 'reported once');
    assert.equal(h.terminated, 1);
  } finally { h.restore(); }
});

test('M12: an error message posted by the worker, and an undecodable message, are failures too', async () => {
  const { attachOffthreadRender } = await import('./worker/offthread-bridge.ts');
  const h = harness();
  try {
    const errors: Error[] = [];
    attachOffthreadRender(h.field, h.canvas, { onError: (e) => errors.push(e) });
    h.emit('message', { data: { type: 'error', message: 'no 2D context for the transferred canvas' } });
    assert.equal(errors[0]!.message, 'no 2D context for the transferred canvas');
    assert.equal(h.terminated, 1);
  } finally { h.restore(); }
  const h2 = harness();
  try {
    const errors: Error[] = [];
    attachOffthreadRender(h2.field, h2.canvas, { onError: (e) => errors.push(e) });
    h2.emit('messageerror', {});
    assert.equal(errors.length, 1);
    assert.equal(h2.terminated, 1);
  } finally { h2.restore(); }
});

test('M12: a worker failure with no onError still stops cleanly', async () => {
  const { attachOffthreadRender } = await import('./worker/offthread-bridge.ts');
  const h = harness();
  try {
    const bridge = attachOffthreadRender(h.field, h.canvas);
    h.emit('error', { message: 'boom' });
    assert.equal(h.terminated, 1);
    assert.equal(h.rafPending, false);
    bridge.teardown(); // idempotent after a failure
    assert.equal(h.terminated, 1);
  } finally { h.restore(); }
});

test('M12: if the worker cannot be created the canvas is NOT transferred, so the caller can still draw to it', async () => {
  const { attachOffthreadRender } = await import('./worker/offthread-bridge.ts');
  const h = harness({ throwOnWorker: true });
  try {
    const bridge = attachOffthreadRender(h.field, h.canvas);
    assert.equal(bridge.supported, false);
    assert.equal(h.transfers, 0);
    assert.equal(h.rafPending, false);
    bridge.teardown();
  } finally { h.restore(); }
});

test('M12: teardown stops the loop, the observer and the worker, and is idempotent', async () => {
  const { attachOffthreadRender } = await import('./worker/offthread-bridge.ts');
  const h = harness();
  try {
    const bridge = attachOffthreadRender(h.field, h.canvas);
    bridge.teardown();
    bridge.teardown();
    assert.equal(h.terminated, 1);
    assert.equal(h.disconnected, 1);
    assert.equal(h.rafPending, false);
    const before = h.frames().length;
    h.step();
    assert.equal(h.frames().length, before, 'no frame is posted after teardown');
  } finally { h.restore(); }
});

// ── the worker side ─────────────────────────────────────────────────────────────────────────────

async function loadWorker() {
  const g = globalThis as any;
  const savedSelf = g.self;
  const out: any[] = [];
  let handler: ((e: any) => void) | null = null;
  g.self = {
    addEventListener: (_t: string, fn: (e: any) => void) => { handler = fn; },
    postMessage: (msg: any) => { out.push(msg); },
  };
  // a fresh module instance per test: the worker keeps its context in module state
  await import(`./worker/render-worker.ts?t=${Math.random()}`);
  g.self = savedSelf;
  return { send: (data: any) => handler!({ data }), out };
}

function fakeSurface(opts: { noContext?: boolean; throwOnArc?: boolean } = {}) {
  const sets: string[] = [];
  const calls: string[] = [];
  let w = 300, hgt = 150;
  const ctx = {
    clearRect: (...a: number[]) => calls.push(`clearRect ${a.join(',')}`),
    save: () => {}, restore: () => {}, beginPath: () => {}, fill: () => {},
    scale: (x: number, y: number) => calls.push(`scale ${x},${y}`),
    arc: () => { if (opts.throwOnArc) throw new Error('arc failed'); calls.push('arc'); },
    fillStyle: '',
  };
  const surface = {
    get width() { return w; }, set width(v: number) { w = v; sets.push(`w=${v}`); },
    get height() { return hgt; }, set height(v: number) { hgt = v; sets.push(`h=${v}`); },
    getContext: () => (opts.noContext ? null : ctx),
  };
  return { surface, sets, calls };
}

test('M12 worker: resizes the backing store to the size sent, and only when it changes', async () => {
  const w = await loadWorker();
  const s = fakeSurface();
  w.send({ type: 'init', canvas: s.surface });
  const frame = (W: number, H: number, dpr: number, frameN: number) =>
    w.send({ type: 'frame', particles: new Float32Array(5), count: 1, W, H, dpr, frameN });

  frame(400, 300, 2, 0);
  assert.deepEqual(s.sets, ['w=800', 'h=600']);
  assert.ok(s.calls.includes('clearRect 0,0,800,600'));
  frame(400, 300, 2, 1);
  assert.deepEqual(s.sets, ['w=800', 'h=600'], 'an unchanged size is not reassigned (assigning clears the canvas)');
  frame(1000, 300, 2, 2);
  assert.deepEqual(s.sets, ['w=800', 'h=600', 'w=2000']);
  frame(0, 0, 2, 3);
  assert.deepEqual(s.sets.slice(-2), ['w=1', 'h=1'], 'a collapsed canvas is clamped to 1px, never 0');
  assert.deepEqual(w.out.map((m) => m.type), ['done', 'done', 'done', 'done']);
  assert.ok(w.out[0].particles instanceof Float32Array, 'the buffer comes back for the pool');
});

test('M12 worker: no 2D context is reported, not swallowed', async () => {
  const w = await loadWorker();
  w.send({ type: 'init', canvas: fakeSurface({ noContext: true }).surface });
  assert.deepEqual(w.out, [{ type: 'error', message: 'no 2D context for the transferred canvas' }]);
});

test('M12 worker: a frame that throws posts an error instead of going silent', async () => {
  const w = await loadWorker();
  w.send({ type: 'init', canvas: fakeSurface({ throwOnArc: true }).surface });
  w.send({ type: 'frame', particles: new Float32Array(5), count: 1, W: 10, H: 10, dpr: 1, frameN: 0 });
  assert.deepEqual(w.out, [{ type: 'error', message: 'arc failed' }]);
});
