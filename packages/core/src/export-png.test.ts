/**
 * `canvasToPng` by name: a PNG data URL from the canvas's own `toDataURL`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canvasToPng } from './export.ts';

test('asks the canvas for a PNG, once, and returns what it gives', () => {
  const calls: unknown[][] = [];
  const canvas = { toDataURL: (...args: unknown[]) => (calls.push(args), 'data:image/png;base64,AAAA') };
  assert.equal(canvasToPng(canvas as unknown as HTMLCanvasElement), 'data:image/png;base64,AAAA');
  assert.deepEqual(calls, [['image/png']]);
});

test('calls toDataURL as a method of the canvas', () => {
  const canvas = {
    tag: 'mine',
    toDataURL(this: { tag: string }) {
      return this.tag;
    },
  };
  assert.equal(canvasToPng(canvas as unknown as HTMLCanvasElement), 'mine');
});

test('a canvas that refuses (a tainted canvas throws) is not swallowed', () => {
  const canvas = { toDataURL: () => { throw new Error('tainted'); } };
  assert.throws(() => canvasToPng(canvas as unknown as HTMLCanvasElement), /tainted/);
});
