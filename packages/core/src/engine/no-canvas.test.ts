/**
 * createField with no canvas. A field that never draws does not touch its canvas, so a headless
 * caller passes null. These tests pin what happens when such a field is asked to draw.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createField } from './field.ts';
import { headlessHost } from './host-headless.ts';

const rect = () => ({ left: 100, top: 100, width: 80, height: 80 });

for (const canvas of [null, undefined]) {
  test(`a signals-only field runs with canvas ${canvas}`, () => {
    const host = headlessHost({ width: 800, height: 600 });
    const field = createField(canvas, { host, render: 'none' });
    field.addBody({ tokens: ['attract'], rect });
    for (let i = 0; i < 5; i++) host.tick(i * 16);
    assert.ok(field.particleCount() > 0);
    assert.equal(field.query({ include: ['bodies'] }).bodies.length, 1);
    host.resize(1024, 768);
    host.tick(96);
    field.destroy();
  });
}

test('the default render mode needs no canvas', () => {
  const host = headlessHost({ width: 800, height: 600 });
  const field = createField(null, { host });
  host.tick(0);
  field.destroy();
});

test('creating a drawing field with no canvas throws and names the mode', () => {
  const host = headlessHost({ width: 800, height: 600 });
  assert.throws(() => createField(null, { host, render: 'dots' }), /render 'dots' needs a canvas/);
});

test('setRender to a drawing mode with no canvas warns once and the field keeps running', () => {
  const host = headlessHost({ width: 800, height: 600 });
  const field = createField(null, { host, render: 'none' });
  const warned: string[] = [];
  const original = console.warn;
  console.warn = (m: string) => void warned.push(m);
  try {
    field.setRender('dots');
  } finally {
    console.warn = original;
  }
  assert.equal(warned.length, 1);
  assert.match(warned[0]!, /setRender\('dots'\) needs a canvas/);
  for (let i = 0; i < 3; i++) host.tick(i * 16);
  assert.ok(field.particleCount() > 0);
  field.destroy();
});
