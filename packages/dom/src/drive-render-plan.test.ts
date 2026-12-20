/**
 * `driveRenderPlan` by name: the step that turns a compiled Pattern render plan into calls on a
 * live field. Custom hosts call it directly, so what it sends, and what it leaves alone, is contract.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { driveRenderPlan } from './apply-recipe.ts';
import type { PatternFieldTarget } from './apply-recipe.ts';

type Call = [string, unknown];

function target(): { field: Required<PatternFieldTarget>; calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    field: {
      setRender: (mode) => void calls.push(['setRender', mode]),
      setOverlay: (mode) => void calls.push(['setOverlay', mode]),
      setHeatmap: (on) => void calls.push(['setHeatmap', on]),
    },
  };
}

test('a full plan sets the underlay, then the overlays, then the heatmap', () => {
  const { field, calls } = target();
  driveRenderPlan(field, { underlay: 'flow', overlay: ['links', 'trails'], heatmap: true });
  assert.deepEqual(calls, [
    ['setRender', 'flow'],
    ['setOverlay', ['links', 'trails']],
    ['setHeatmap', true],
  ]);
});

test('a plan with no underlay leaves the render mode as it is', () => {
  const { field, calls } = target();
  driveRenderPlan(field, { underlay: null, overlay: ['links'], heatmap: false });
  assert.ok(!calls.some(([name]) => name === 'setRender'));
  assert.deepEqual(calls, [['setOverlay', ['links']], ['setHeatmap', false]]);
});

test('an empty underlay name is treated as no underlay', () => {
  const { field, calls } = target();
  driveRenderPlan(field, { underlay: '', overlay: [], heatmap: false });
  assert.ok(!calls.some(([name]) => name === 'setRender'));
});

test('a plan with no overlays turns the overlay off, so an earlier Pattern\'s overlay does not linger', () => {
  const { field, calls } = target();
  driveRenderPlan(field, { underlay: 'dots', overlay: [], heatmap: false });
  assert.deepEqual(calls, [['setRender', 'dots'], ['setOverlay', 'off'], ['setHeatmap', false]]);
});

test('the heatmap is always written, off included', () => {
  const { field, calls } = target();
  driveRenderPlan(field, { underlay: null, overlay: [], heatmap: false });
  assert.deepEqual(calls.at(-1), ['setHeatmap', false]);
});

test('a target with none of the setters is accepted and nothing is called', () => {
  assert.doesNotThrow(() => driveRenderPlan({}, { underlay: 'flow', overlay: ['links'], heatmap: true }));
});

test('a target with only some setters gets only those calls', () => {
  const calls: Call[] = [];
  const field: PatternFieldTarget = { setOverlay: (mode) => void calls.push(['setOverlay', mode]) };
  driveRenderPlan(field, { underlay: 'flow', overlay: ['links'], heatmap: true });
  assert.deepEqual(calls, [['setOverlay', ['links']]]);
});

test('the overlay list is passed through as given, not copied or reordered', () => {
  const { field, calls } = target();
  const overlay = ['trails', 'links', 'trails'];
  driveRenderPlan(field, { underlay: null, overlay, heatmap: false });
  assert.equal(calls[0]![1], overlay);
});
