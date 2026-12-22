/**
 * `makeFieldCanvas` builds the decorative canvas the managed mounts run on. It is exported, so a
 * host can call it directly; these check the three things it promises: where the canvas goes, that
 * assistive technology skips it, and that it carries the one shared surface style.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIELD_CANVAS_CSS } from '@fundamental-engine/core';
import { makeFieldCanvas } from './index.ts';

interface StubCanvas {
  tag: string;
  attrs: Record<string, string>;
  style: { cssText: string };
}

function withDocument<T>(fn: (body: { children: unknown[] }) => T): T {
  const g = globalThis as Record<string, unknown>;
  const saved = g.document;
  const body = { children: [] as unknown[], appendChild: (n: unknown) => void body.children.push(n) };
  g.document = {
    body,
    createElement: (tag: string): StubCanvas & { setAttribute(k: string, v: string): void } => {
      const el = { tag, attrs: {} as Record<string, string>, style: { cssText: '' }, setAttribute: (k: string, v: string) => void (el.attrs[k] = v) };
      return el;
    },
  };
  try {
    return fn(body);
  } finally {
    if (saved === undefined) delete g.document;
    else g.document = saved;
  }
}

test('makeFieldCanvas appends a hidden-from-assistive-technology canvas to the body by default', () => {
  withDocument((body) => {
    const canvas = makeFieldCanvas() as unknown as StubCanvas;
    assert.deepEqual(body.children, [canvas]);
    assert.equal(canvas.tag, 'canvas');
    assert.equal(canvas.attrs['aria-hidden'], 'true');
  });
});

test('makeFieldCanvas styles the canvas with the shared field surface', () => {
  withDocument(() => {
    const canvas = makeFieldCanvas() as unknown as StubCanvas;
    assert.equal(canvas.style.cssText, FIELD_CANVAS_CSS);
    assert.match(canvas.style.cssText, /pointer-events:none/, 'the page under it stays clickable');
  });
});

test('makeFieldCanvas appends to the target it is given, not the body', () => {
  withDocument((body) => {
    const kids: unknown[] = [];
    const target = { appendChild: (n: unknown) => void kids.push(n) } as unknown as HTMLElement;
    const canvas = makeFieldCanvas(target);
    assert.deepEqual(kids, [canvas]);
    assert.equal(body.children.length, 0);
  });
});
