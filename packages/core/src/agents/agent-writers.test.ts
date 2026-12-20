/**
 * `writeElementAgent`, `clearElementAgent` and `watchRelationship` by name.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeElementAgent, clearElementAgent, elementAgentVars, elementAgentState } from './element-agent.ts';
import { watchRelationship, type RelationshipAgent } from './relationship.ts';
import { Thresholder } from './event-agent.ts';

function fakeEl(): { el: HTMLElement; style: Map<string, string>; attrs: Map<string, string> } {
  const style = new Map<string, string>();
  const attrs = new Map<string, string>();
  const el = {
    style: {
      setProperty: (n: string, v: string) => void style.set(n, v),
      removeProperty: (n: string) => void style.delete(n),
    },
    setAttribute: (n: string, v: string) => void attrs.set(n, v),
    removeAttribute: (n: string) => void attrs.delete(n),
  } as unknown as HTMLElement;
  return { el, style, attrs };
}

test('writeElementAgent: writes exactly the vars and state bands the pure functions describe', () => {
  const m = { density: 0.2, attention: 0.5, heat: 0.9, pullX: -0.25, pullY: 4 };
  const { el, style, attrs } = fakeEl();
  writeElementAgent(el, m);
  assert.deepEqual(Object.fromEntries(style), elementAgentVars(m));
  assert.deepEqual(Object.fromEntries(attrs), elementAgentState(m));
  assert.equal(style.get('--field-density'), '0.200');
  assert.equal(style.get('--field-pull-x'), '-0.250');
  assert.equal(attrs.get('data-field-density'), 'low');
  assert.equal(attrs.get('data-field-attention'), 'mid');
  assert.equal(attrs.get('data-field-heat'), 'high');
  assert.ok(!attrs.has('data-field-pull-x'), 'pull has no band');
});

test('writeElementAgent: metrics left out are not written, and an earlier value for them stays', () => {
  const { el, style, attrs } = fakeEl();
  writeElementAgent(el, { density: 0.9, heat: 0.1 });
  writeElementAgent(el, { density: 0.1 });
  assert.equal(style.get('--field-density'), '0.100');
  assert.equal(attrs.get('data-field-density'), 'low');
  assert.equal(style.get('--field-heat'), '0.100', 'heat from the first write is untouched');
});

test('writeElementAgent: an empty metric set writes nothing', () => {
  const { el, style, attrs } = fakeEl();
  writeElementAgent(el, {});
  assert.equal(style.size + attrs.size, 0);
});

test('writeElementAgent: a value that is not finite is written as 0', () => {
  const { el, style } = fakeEl();
  writeElementAgent(el, { density: Number.NaN, heat: Number.POSITIVE_INFINITY });
  assert.equal(style.get('--field-density'), '0');
  assert.equal(style.get('--field-heat'), '0');
});

test('clearElementAgent: removes everything writeElementAgent can write', () => {
  const all = { density: 0.5, attention: 0.5, heat: 0.5, entropy: 0.5, coherence: 0.5, memory: 0.5, pressure: 0.5, pullX: 1, pullY: 1 };
  const { el, style, attrs } = fakeEl();
  writeElementAgent(el, all);
  assert.equal(style.size, 9);
  assert.equal(attrs.size, 7);
  clearElementAgent(el);
  assert.equal(style.size, 0);
  assert.equal(attrs.size, 0);
});

test('clearElementAgent: leaves the author\'s own styles and attributes alone', () => {
  const { el, style, attrs } = fakeEl();
  style.set('--d', '0.4');
  style.set('color', 'red');
  attrs.set('data-body', 'attract');
  attrs.set('data-field-role', 'anchor');
  writeElementAgent(el, { density: 0.5 });
  clearElementAgent(el);
  assert.deepEqual([...style.keys()], ['--d', 'color']);
  assert.deepEqual([...attrs.keys()], ['data-body', 'data-field-role']);
});

test('clearElementAgent: safe on an element that was never written', () => {
  const { el } = fakeEl();
  assert.doesNotThrow(() => clearElementAgent(el));
});

const agent = (): RelationshipAgent => ({
  id: 'r1', from: 'a', to: 'b', type: 'cites', strength: 0, tension: 0, memory: 0, active: false,
});

test('watchRelationship: pairs the same agent object with a fresh thresholder', () => {
  const a = agent();
  const w = watchRelationship(a);
  assert.equal(w.agent, a);
  assert.ok(w.threshold instanceof Thresholder);
  assert.equal(w.threshold.isLit, false);
  assert.notEqual(watchRelationship(a).threshold, w.threshold, 'each watch has its own');
});

test('watchRelationship: enters at 0.6 strength and exits at 0.3', () => {
  const t = watchRelationship(agent(), 0).threshold;
  assert.equal(t.update(0.59, 0), null);
  assert.equal(t.update(0.6, 1), 'entered');
  assert.equal(t.update(0.31, 2), null, 'between the two thresholds it stays lit');
  assert.equal(t.update(0.3, 3), 'exited');
});

test('watchRelationship: the default debounce is 400 ms, and the argument overrides it', () => {
  const t = watchRelationship(agent()).threshold;
  assert.equal(t.update(0.9, 1000), 'entered');
  assert.equal(t.update(0.1, 1399), null, 'inside the debounce');
  assert.equal(t.update(0.1, 1400), 'exited');

  const quick = watchRelationship(agent(), 50).threshold;
  assert.equal(quick.update(0.9, 1000), 'entered');
  assert.equal(quick.update(0.1, 1049), null);
  assert.equal(quick.update(0.1, 1050), 'exited');
});
