/**
 * `createBrowserField` is `createField` on the browser host, plus one seam: a reduced-motion
 * override that the engine reads through the host. The engine exposes no reduced-motion readout, so
 * these check the wiring that can be seen from outside: the field starts on the stubbed browser,
 * and the override is consulted when the field is built and again on every frame.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBrowserField } from './index.ts';
import { clearEnvOverrides, setEnvOverrides } from './env.ts';

/** The globals the browser host reads, with the frame callback captured so a test can run frames. */
function withBrowser<T>(fn: (b: { canvas: HTMLCanvasElement; frame: () => void; pending: () => boolean }) => T): T {
  const g = globalThis as Record<string, unknown>;
  const keys = ['window', 'document', 'requestAnimationFrame', 'cancelAnimationFrame'];
  const saved = keys.map((k) => [k, g[k]] as const);
  const noop = (): void => {};
  let next: ((t: number) => void) | undefined;
  let now = 0;
  const makeCanvas = () => ({ width: 0, height: 0, style: {}, setAttribute: noop, getContext: () => null, remove: noop });
  g.window = { innerWidth: 800, innerHeight: 600, devicePixelRatio: 1, scrollY: 0, addEventListener: noop, removeEventListener: noop };
  g.document = {
    body: { appendChild: noop },
    documentElement: { scrollHeight: 1200 },
    createElement: makeCanvas,
    querySelectorAll: () => [],
    addEventListener: noop,
    removeEventListener: noop,
    hidden: false,
  };
  g.requestAnimationFrame = (cb: (t: number) => void) => ((next = cb), 1);
  g.cancelAnimationFrame = () => void (next = undefined);
  try {
    return fn({
      canvas: makeCanvas() as unknown as HTMLCanvasElement,
      frame: () => {
        const cb = next;
        next = undefined;
        cb?.((now += 16));
      },
      pending: () => next !== undefined,
    });
  } finally {
    for (const [k, v] of saved) {
      if (v === undefined) delete g[k];
      else g[k] = v;
    }
  }
}

test('createBrowserField starts a field on the browser host and stops it on destroy', () => {
  withBrowser(({ canvas, pending }) => {
    const field = createBrowserField(canvas, { render: 'none' });
    assert.equal(typeof field.destroy, 'function');
    assert.equal(pending(), true, 'the loop is scheduled through requestAnimationFrame');
    field.destroy();
    assert.equal(pending(), false, 'destroy cancels the pending frame');
  });
});

test('the reducedMotion override is read when the field is built and again on every frame', () => {
  withBrowser(({ canvas, frame }) => {
    let reads = 0;
    const field = createBrowserField(canvas, { render: 'none' }, { reducedMotion: () => (reads++, false) });
    const atBuild = reads;
    assert.ok(atBuild > 0, 'read at build');
    frame();
    const afterOne = reads;
    assert.ok(afterOne > atBuild, 'read on the first frame');
    frame();
    assert.ok(reads > afterOne, 'read again on the next: a host can change it without rebuilding');
    field.destroy();
  });
});

test('a true override answers without asking the browser; a false one falls through to it', () => {
  withBrowser(({ canvas }) => {
    const g = globalThis as Record<string, unknown>;
    let asked = 0;
    g.matchMedia = () => (asked++, { matches: false });
    try {
      createBrowserField(canvas, { render: 'none' }, { reducedMotion: () => true }).destroy();
      assert.equal(asked, 0, 'the override alone settles it');
      createBrowserField(canvas, { render: 'none' }, { reducedMotion: () => false }).destroy();
      assert.ok(asked > 0, 'the browser preference is still consulted');
    } finally {
      delete g.matchMedia;
    }
  });
});

test('with no override the field builds under a reduced-motion preference', () => {
  withBrowser(({ canvas, frame }) => {
    setEnvOverrides({ reducedMotion: true });
    try {
      const field = createBrowserField(canvas, { render: 'none' });
      assert.doesNotThrow(frame);
      field.destroy();
    } finally {
      clearEnvOverrides();
    }
  });
});
