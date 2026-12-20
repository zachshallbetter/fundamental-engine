/**
 * Creates a Worker-backed render bridge. Call attachOffthreadRender(field, canvas) to
 * transfer the canvas to the worker and drive it from field.readParticles() each frame.
 * Returns a teardown function.
 *
 * Requires OffscreenCanvas support (Chrome 69+, Firefox 105+). Falls back gracefully
 * (`supported: false`, canvas untouched) when it is not available or the worker cannot be created,
 * so callers can fall back to main-thread render.
 *
 * Once the canvas is transferred the main thread can no longer draw to it or size it, so two things
 * are this bridge's job: it tells the worker the canvas's current size with every frame (the worker
 * resizes its backing store to match), and it reports a worker failure through `onError` instead of
 * leaving the canvas frozen on its last frame.
 */
import type { FieldHandle } from '@fundamental-engine/core';

/** Particle buffer stride: [x, y, z, heat, size] per particle. */
const PARTICLE_STRIDE = 5;

export interface OffthreadBridgeOptions {
  /** Pin the device pixel ratio. Omitted, the live `window.devicePixelRatio` is followed. */
  dpr?: number;
  /**
   * Called once if the worker fails (a script error, a message that cannot be decoded, or no 2D
   * context for the canvas). The bridge has already stopped and terminated the worker. The canvas was
   * transferred and cannot be drawn to from the main thread again: to fall back, replace it with a
   * new canvas and render there.
   */
  onError?: (error: Error) => void;
}

export interface OffthreadBridgeResult {
  teardown: () => void;
  supported: boolean;
}

export function attachOffthreadRender(
  field: FieldHandle,
  canvas: HTMLCanvasElement,
  opts: OffthreadBridgeOptions = {}
): OffthreadBridgeResult {
  const unsupported: OffthreadBridgeResult = { teardown: () => {}, supported: false };
  // Feature-detect OffscreenCanvas
  if (typeof OffscreenCanvas === 'undefined' || !canvas.transferControlToOffscreen) return unsupported;

  // Create the worker BEFORE transferring the canvas: construction can throw (a CSP that forbids
  // workers, a missing worker file under some bundlers), and a transfer cannot be undone. Failing
  // here leaves the caller a canvas it can still render to on the main thread.
  let worker: Worker;
  try {
    worker = new Worker(new URL('./render-worker.js', import.meta.url), { type: 'module' });
  } catch {
    return unsupported;
  }

  const liveDpr = (): number => opts.dpr ?? (typeof window !== 'undefined' ? window.devicePixelRatio : 1) ?? 1;
  // The canvas's size in CSS pixels. `canvas.width` is frozen at its pre-transfer value, so the
  // layout box is the only source that follows a window resize. Measured on change, not per frame.
  let cssW = 0;
  let cssH = 0;
  const measure = (): void => {
    const r = canvas.getBoundingClientRect?.();
    const dpr = liveDpr();
    cssW = r && r.width > 0 ? r.width : canvas.width / dpr;
    cssH = r && r.height > 0 ? r.height : canvas.height / dpr;
  };
  measure();
  let observer: ResizeObserver | null = null;
  const onWindowResize = (): void => measure();
  if (typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(measure);
    observer.observe(canvas);
  } else if (typeof window !== 'undefined') {
    window.addEventListener('resize', onWindowResize);
  }

  const offscreen = canvas.transferControlToOffscreen();
  worker.postMessage({ type: 'init', canvas: offscreen }, [offscreen as unknown as Transferable]);

  let frameN = 0;
  let pending = false;
  let raf: number | null = null;
  let stopped = false;

  // Double-buffered particle transfer (#991). Instead of `buf.slice(...)` allocating a fresh copy
  // every posted frame, we keep a small free-list of buffers and *transfer* ownership to the worker
  // (zero-copy). The worker posts the buffer back on 'done', where it re-enters the pool. A pool of
  // two lets frame N+1 fill one buffer while the worker still holds frame N's — but rendering is
  // gated on `pending` (one frame in flight), so at most one buffer is ever out on the worker.
  const pool: Float32Array[] = [
    new Float32Array(1000 * PARTICLE_STRIDE),
    new Float32Array(1000 * PARTICLE_STRIDE),
  ];

  function takeBuffer(minLen: number): Float32Array {
    for (let i = 0; i < pool.length; i++) {
      if (pool[i]!.length >= minLen) return pool.splice(i, 1)[0]!;
    }
    // Nothing pooled is large enough, so the field has outgrown the pool. Drop the undersized
    // buffers: left in place they fill both slots, the larger buffer has nowhere to return to, and
    // every frame allocates a new one. Allocate with headroom so steady growth settles.
    pool.length = 0;
    return new Float32Array(minLen * 2);
  }

  function stop(): void {
    if (stopped) return;
    stopped = true;
    if (raf != null) cancelAnimationFrame(raf);
    raf = null;
    observer?.disconnect();
    if (typeof window !== 'undefined') window.removeEventListener('resize', onWindowResize);
    worker.terminate();
  }

  function fail(error: Error): void {
    if (stopped) return;
    stop();
    opts.onError?.(error);
  }

  function tick() {
    if (stopped) return;
    raf = requestAnimationFrame(tick);
    if (pending) return; // worker still rendering previous frame (its buffer is still out)

    const n = field.particleCount();
    const need = n * PARTICLE_STRIDE;
    const buf = takeBuffer(need);
    field.readParticles(buf);

    pending = true;
    // Transfer the underlying ArrayBuffer — zero-copy hand-off. The buffer is neutered on this side
    // until the worker returns it (below), which is safe because `pending` blocks the next fill.
    worker.postMessage(
      {
        type: 'frame',
        particles: buf,
        count: n,
        W: cssW,
        H: cssH,
        dpr: liveDpr(),
        frameN: frameN++,
      },
      [buf.buffer]
    );
  }

  worker.addEventListener('message', (e: MessageEvent) => {
    const data = e.data as { type?: string; particles?: Float32Array; message?: string } | null;
    if (data?.type === 'error') {
      fail(new Error(data.message || 'off-thread render worker failed'));
      return;
    }
    // Reclaim the transferred buffer the worker sends back, and clear the in-flight gate.
    const returned = data?.particles;
    if (returned instanceof Float32Array && pool.length < 2) pool.push(returned);
    pending = false;
  });
  // Without these a worker that throws leaves `pending` true forever: the loop keeps running, posts
  // nothing, and the canvas shows its last frame with no signal to anyone.
  worker.addEventListener('error', (e: ErrorEvent) => {
    fail(e.error instanceof Error ? e.error : new Error(e.message || 'off-thread render worker failed'));
  });
  worker.addEventListener('messageerror', () => {
    fail(new Error('off-thread render worker sent a message that could not be decoded'));
  });
  tick();

  return { supported: true, teardown: stop };
}
