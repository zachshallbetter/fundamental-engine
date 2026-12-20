/**
 * Two costs a field paid while nothing was happening (audit L8).
 *
 * - The idle-detection interval kept firing every 1.2 s in a hidden tab, where the frame loop is
 *   already stopped and there is no reader to go idle on.
 * - Every scroll event ran `querySelectorAll('[data-formation]')` over the whole root, on pages with
 *   no formation sections as much as on pages with some.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createField } from './field.ts';
import type { FieldHost } from './host.ts';

interface Section {
  dataset: { formation: string };
  rects: number;
  getBoundingClientRect(): { top: number; bottom: number };
}

function rig(sections: Section[] = []): {
  canvas: HTMLCanvasElement;
  host: FieldHost;
  formationQueries: () => number;
  scroll(): void;
  setHidden(on: boolean): void;
} {
  const node = (): HTMLCanvasElement =>
    ({ width: 0, height: 0, style: {}, setAttribute: () => {}, getContext: () => null }) as unknown as HTMLCanvasElement;
  let queries = 0;
  let hidden = false;
  let onScroll: (() => void) | null = null;
  let onVisibility: (() => void) | null = null;
  const off = (): (() => void) => () => {};
  const host: FieldHost = {
    root: {
      querySelectorAll: (sel: string) => {
        if (sel !== '[data-formation]') return [];
        queries++;
        return sections;
      },
      querySelector: () => null,
    } as unknown as ParentNode,
    viewport: () => ({ width: 800, height: 600, dpr: 1 }),
    scrollY: () => 0,
    scrollHeight: () => 600,
    reducedMotion: () => false,
    hidden: () => hidden,
    raf: () => 1,
    cancelRaf: () => {},
    createCanvas: node,
    onResize: off,
    onScroll: (cb) => ((onScroll = cb), off()),
    onVisibility: (cb) => ((onVisibility = cb), off()),
    onInput: off,
    onBodyEvent: off,
  };
  return {
    canvas: node(),
    host,
    formationQueries: () => queries,
    scroll: () => onScroll?.(),
    setHidden: (on) => {
      hidden = on;
      onVisibility?.();
    },
  };
}

/** count the 1200 ms intervals alive while `run` executes */
function withIntervals(run: (live: () => number) => void): void {
  const g = globalThis as unknown as { setInterval: unknown; clearInterval: unknown };
  const realSet = g.setInterval as typeof setInterval;
  const realClear = g.clearInterval as typeof clearInterval;
  const live = new Set<unknown>();
  g.setInterval = ((fn: () => void, ms: number) => {
    const id = realSet(fn, ms);
    if (ms === 1200) live.add(id);
    return id;
  }) as unknown;
  g.clearInterval = ((id: unknown) => {
    live.delete(id);
    realClear(id as Parameters<typeof clearInterval>[0]);
  }) as unknown;
  try {
    run(() => live.size);
  } finally {
    g.setInterval = realSet;
    g.clearInterval = realClear;
  }
}

test('the idle timer stops while the tab is hidden and restarts when it is shown', () => {
  withIntervals((live) => {
    const r = rig();
    const field = createField(r.canvas, { host: r.host, render: 'none' });
    assert.equal(live(), 1, 'one idle timer while visible');
    r.setHidden(true);
    assert.equal(live(), 0, 'none while hidden');
    r.setHidden(true);
    assert.equal(live(), 0);
    r.setHidden(false);
    assert.equal(live(), 1, 'one again when shown');
    r.setHidden(false);
    assert.equal(live(), 1, 'a repeated visibility event does not stack a second timer');
    field.destroy();
    assert.equal(live(), 0, 'destroy clears it');
    r.setHidden(false);
    assert.equal(live(), 0, 'and a destroyed field does not restart it');
  });
});

test('a field created in a hidden tab starts no idle timer until it is shown', () => {
  withIntervals((live) => {
    const r = rig();
    r.setHidden(true);
    const field = createField(r.canvas, { host: r.host, render: 'none' });
    assert.equal(live(), 0);
    r.setHidden(false);
    assert.equal(live(), 1);
    field.destroy();
  });
});

test('scrolling looks the formation sections up once, not once per scroll event', () => {
  const r = rig();
  const field = createField(r.canvas, { host: r.host, render: 'none' });
  const afterBoot = r.formationQueries();
  assert.ok(afterBoot <= 1);
  for (let i = 0; i < 50; i++) r.scroll();
  assert.equal(r.formationQueries(), 1, 'one lookup for any number of scroll events');
  field.scan();
  for (let i = 0; i < 50; i++) r.scroll();
  assert.equal(r.formationQueries(), 2, 'scan() refreshes the list, once');
  field.destroy();
});

test('cached formation sections are still measured on each scroll and still drive the formation', () => {
  const section = (name: string, top: number, bottom: number): Section => {
    const s: Section = {
      dataset: { formation: name },
      rects: 0,
      getBoundingClientRect: () => (s.rects++, { top, bottom }),
    };
    return s;
  };
  const wells = section('wells', 0, 600); // spans mid-viewport (300)
  const below = section('lanes', 700, 1300);
  const r = rig([wells, below]);
  const field = createField(r.canvas, { host: r.host, render: 'none' });
  const before = wells.rects;
  r.scroll();
  r.scroll();
  assert.equal(wells.rects, before + 2, 'positions are read fresh each scroll; only the lookup is cached');
  assert.deepEqual(field.snapshot().formations, ['wells']);
  field.destroy();
});
