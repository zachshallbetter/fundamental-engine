/**
 * readRelationships — one list of a page's relationships (audit M10). Core's query() and snapshot()
 * report only the edges added with addEdge; the registry that holds markup and Pattern relationships
 * is invisible to them. These tests run a real headless field beside a registry and check the join.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createField, headlessHost } from '@fundamental-engine/core';
import { RelationshipRegistry, readRelationships } from './relationships.ts';

function el(tagName: string, id = ''): Element {
  return { tagName, id, getAttribute: () => null } as unknown as Element;
}

function field() {
  const host = headlessHost({ width: 800, height: 600 });
  const f = createField(undefined as unknown as HTMLCanvasElement, { host, render: 'none' });
  const rect = () => ({ left: 10, top: 10, width: 40, height: 40 });
  const a = f.addBody({ tokens: ['attract'], rect });
  const b = f.addBody({ tokens: ['attract'], rect });
  return { f, host, a, b };
}

function registry(): RelationshipRegistry {
  const reg = new RelationshipRegistry();
  reg.add({ from: el('A', 'lnk'), to: el('SECTION', 'panel'), type: 'references', strength: 0.4, source: 'html' });
  return reg;
}

test('the field alone does not report a registry relationship, and the reader does', () => {
  const { f } = field();
  const reg = registry();
  assert.deepEqual(f.query({ include: ['relationships'] }).relationships, []);
  assert.deepEqual(readRelationships(f, reg), [
    { from: 'lnk', to: 'panel', type: 'references', strength: 0.4, memory: 0, active: false, causal: false, source: 'html', direction: 'from-to' },
  ]);
  f.destroy();
});

test('addEdge edges come first, unchanged, tagged as the field\'s', () => {
  const { f, a, b } = field();
  f.addEdge(a, b, { type: 'supports', strength: 0.7 });
  const own = f.query({ include: ['relationships'] }).relationships;
  assert.equal(own.length, 1);

  const all = readRelationships(f, registry());
  assert.equal(all.length, 2);
  assert.deepEqual(all[0], { ...own[0]!, source: 'field' });
  assert.equal(all[0]!.direction, undefined);
  assert.equal(all[1]!.source, 'html');
  f.destroy();
});

test('a registry edge carries its live state, source and direction', () => {
  const { f } = field();
  const reg = new RelationshipRegistry();
  const r = reg.add({ from: el('DIV', 'claim'), to: el('DIV', 'proof'), type: 'supports', strength: 0.9, source: 'recipe', direction: 'bidirectional' });
  r.active = true;
  r.memory = 0.5;
  const [got] = readRelationships(f, reg);
  assert.deepEqual(got, { from: 'claim', to: 'proof', type: 'supports', strength: 0.9, memory: 0.5, active: true, causal: true, source: 'recipe', direction: 'bidirectional' });
  f.destroy();
});

test('an endpoint with no DOM id gets a stable name of its own', () => {
  const { f } = field();
  const reg = new RelationshipRegistry();
  const x = el('A');
  const y = el('A');
  reg.add({ from: x, to: el('SECTION', 'panel'), type: 'references', strength: 0.4, source: 'html' });
  reg.add({ from: y, to: el('SECTION', 'panel'), type: 'references', strength: 0.4, source: 'html' });
  const first = readRelationships(f, reg);
  assert.equal(first.length, 2);
  assert.notEqual(first[0]!.from, first[1]!.from);
  assert.deepEqual(readRelationships(f, reg), first, 'the same elements read the same way twice');
  f.destroy();
});

test('idOf names endpoints, and falls back where it returns nothing', () => {
  const { f } = field();
  const reg = registry();
  const got = readRelationships(f, reg, { idOf: (e) => (e.id === 'lnk' ? 'card:9f3a' : undefined) });
  assert.equal(got[0]!.from, 'card:9f3a');
  assert.equal(got[0]!.to, 'panel');
  f.destroy();
});

test('reading changes neither the field nor the registry', () => {
  const { f, a, b } = field();
  f.addEdge(a, b);
  const reg = registry();
  const before = JSON.stringify([f.readEdges(), reg.toAgents()]);
  readRelationships(f, reg)[0]!.strength = 99;
  assert.equal(JSON.stringify([f.readEdges(), reg.toAgents()]), before);
  f.destroy();
});
