/**
 * `lintVisuals` by name: the mapping from the visual-binding registry's own warnings to platform
 * lint warnings. Stand-in elements only need `getAttribute`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lintVisuals } from './lint.ts';
import { VisualBindingRegistry } from './visual-bindings.ts';

const el = (attrs: Record<string, string> = {}): Element =>
  ({ getAttribute: (name: string) => attrs[name] ?? null }) as unknown as Element;
const hidden = (): Element => el({ 'aria-hidden': 'true' });

test('an empty registry yields no warnings', () => {
  assert.deepEqual(lintVisuals(new VisualBindingRegistry()), []);
});

test('correctly bound visuals yield no warnings', () => {
  const visuals = new VisualBindingRegistry();
  visuals.bind({ visual: hidden(), source: el(), role: 'representation' });
  visuals.bind({ visual: hidden(), role: 'decorative' });
  assert.deepEqual(lintVisuals(visuals), []);
});

test('a representation with no source is a visual-orphan error on that visual', () => {
  const visuals = new VisualBindingRegistry();
  const visual = hidden();
  visuals.bind({ visual, role: 'representation' });
  const out = lintVisuals(visuals);
  assert.equal(out.length, 1);
  assert.equal(out[0]!.code, 'visual-orphan');
  assert.equal(out[0]!.severity, 'error');
  assert.equal(out[0]!.element, visual);
  assert.match(out[0]!.message, /representation visual must bind a semantic source/);
});

test('a decorative visual that is not aria-hidden is a visual-not-hidden warning', () => {
  const visuals = new VisualBindingRegistry();
  const visual = el();
  visuals.bind({ visual, role: 'decorative' });
  const out = lintVisuals(visuals);
  assert.equal(out.length, 1);
  assert.equal(out[0]!.code, 'visual-not-hidden');
  assert.equal(out[0]!.severity, 'warning');
  assert.equal(out[0]!.element, visual);
});

// The registry tells these two apart ('duplicate-semantics' vs 'visual-not-hidden'); the platform
// lint has one code for both, and the message carries the difference.
test('a source-bound visual that is not aria-hidden also maps to visual-not-hidden', () => {
  const visuals = new VisualBindingRegistry();
  visuals.bind({ visual: el(), source: el(), role: 'representation' });
  assert.deepEqual(visuals.lint().map((w) => w.code), ['duplicate-semantics']);
  const out = lintVisuals(visuals);
  assert.equal(out.length, 1);
  assert.equal(out[0]!.code, 'visual-not-hidden');
  assert.equal(out[0]!.severity, 'warning');
  assert.match(out[0]!.message, /assistive tech reads only the semantic source/);
});

test('a visual that is both orphaned and not hidden is reported once, as the orphan', () => {
  const visuals = new VisualBindingRegistry();
  visuals.bind({ visual: el(), role: 'representation' });
  assert.deepEqual(lintVisuals(visuals).map((w) => w.code), ['visual-orphan']);
});

test('aria-hidden must be exactly "true" to count as hidden', () => {
  const visuals = new VisualBindingRegistry();
  visuals.bind({ visual: el({ 'aria-hidden': 'false' }), role: 'decorative' });
  visuals.bind({ visual: el({ 'aria-hidden': '' }), role: 'decorative' });
  assert.deepEqual(lintVisuals(visuals).map((w) => w.code), ['visual-not-hidden', 'visual-not-hidden']);
});

test('one warning per offending binding, in binding order, with message and severity carried over', () => {
  const visuals = new VisualBindingRegistry();
  const a = el();
  const b = hidden();
  const c = hidden();
  visuals.bind({ visual: a, role: 'decorative' });
  visuals.bind({ visual: b, role: 'representation' });
  visuals.bind({ visual: c, source: el(), role: 'representation' });
  const out = lintVisuals(visuals);
  assert.deepEqual(out.map((w) => w.element), [a, b]);
  const raw = visuals.lint();
  assert.deepEqual(out.map((w) => w.message), raw.map((w) => w.message));
  assert.deepEqual(out.map((w) => w.severity), raw.map((w) => w.severity));
});

test('re-binding a visual replaces its warning; it does not add a second', () => {
  const visuals = new VisualBindingRegistry();
  const visual = hidden();
  visuals.bind({ visual, role: 'representation' });
  assert.equal(lintVisuals(visuals).length, 1);
  visuals.bind({ visual, source: el(), role: 'representation' });
  assert.deepEqual(lintVisuals(visuals), []);
});
