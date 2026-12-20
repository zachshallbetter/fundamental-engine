/**
 * Off-main-thread render worker. Receives particle data each frame via postMessage,
 * draws to an OffscreenCanvas using the canvas2d API.
 * Protocol: main → worker: { type:'frame', particles: Float32Array, count: number,
 *   W: number, H: number, dpr: number, frameN: number }  — `particles.buffer` is transferred.
 * worker → main: { type:'done', frameN: number, particles: Float32Array } — the particle buffer is
 *   transferred BACK so the main thread can recycle it (see offthread-bridge pool, #991).
 * worker → main: { type:'error', message: string } — no 2D context, or a frame that threw. The bridge
 *   stops on it; without it the main thread would wait on a 'done' that never comes.
 *
 * The worker owns the canvas's backing store: the main thread cannot size a transferred canvas, so
 * each frame carries the size it should be (W × H CSS pixels at `dpr`) and the worker resizes to it.
 */

let ctx: OffscreenCanvasRenderingContext2D | null = null;
let surface: OffscreenCanvas | null = null;

// This module runs in a DedicatedWorkerGlobalScope, but the package tsconfig uses the DOM lib (not
// WebWorker), so `self` types as Window — whose postMessage overloads differ (targetOrigin first).
// Narrow to the worker shape for the transfer-list call below.
const workerScope = self as unknown as {
  postMessage(message: unknown, transfer: Transferable[]): void;
};

self.addEventListener('message', (e: MessageEvent) => {
  const msg = e.data;
  if (msg.type === 'init') {
    surface = msg.canvas as OffscreenCanvas;
    ctx = surface.getContext('2d');
    if (!ctx) workerScope.postMessage({ type: 'error', message: 'no 2D context for the transferred canvas' }, []);
    return;
  }
  if (msg.type === 'frame' && ctx && surface) {
    const { particles, count, W, H, dpr, frameN } = msg;
    try {
      draw(ctx, surface, particles, count, W, H, dpr);
    } catch (err) {
      workerScope.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) }, []);
      return;
    }
    // Transfer the particle buffer back to the main thread so it can be recycled (zero-copy pool).
    workerScope.postMessage(
      { type: 'done', frameN, particles },
      particles?.buffer ? [particles.buffer] : []
    );
  }
});

function draw(
  ctx: OffscreenCanvasRenderingContext2D,
  surface: OffscreenCanvas,
  particles: Float32Array,
  count: number,
  W: number,
  H: number,
  dpr: number,
): void {
  // Match the backing store to the size the main thread measured. Assigning width or height clears
  // the canvas and resets its state, so only assign on a real change.
  const pw = Math.max(1, Math.round(W * dpr));
  const ph = Math.max(1, Math.round(H * dpr));
  if (surface.width !== pw) surface.width = pw;
  if (surface.height !== ph) surface.height = ph;
  ctx.clearRect(0, 0, pw, ph);
  ctx.save();
  ctx.scale(dpr, dpr);
  // draw particles: stride 5 [x, y, z, heat, size]
  for (let i = 0; i < count; i++) {
    const base = i * 5;
    const x = particles[base]!;
    const y = particles[base + 1]!;
    const heat = particles[base + 3]!;
    const size = particles[base + 4]!;
    const alpha = 0.4 + heat * 0.6;
    const radius = Math.max(1, size);
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    // simple heat colour: cool = accent, hot = white
    const r = Math.round(80 + heat * 175);
    const g = Math.round(120 + heat * 135);
    const b = Math.round(255 - heat * 80);
    ctx.fillStyle = `rgba(${r},${g},${b},${alpha.toFixed(2)})`;
    ctx.fill();
  }
  ctx.restore();
}
