/**
 * scanRelationships — the relationships one element declares, split into edges whose target exists
 * and declarations whose target does not (audit L6: this export had no test that named it, and the
 * site's docs runtime depends on it).
 *
 * It is pure given a resolver for id-refs, so these tests use plain objects, not a document.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  scanRelationships,
  relationshipsFromElement,
  unresolvedRelationshipsFromElement,
  type Resolver,
} from './relationships.ts';

function el(tagName: string, attrs: Record<string, string> = {}, id = ''): Element {
  return { tagName, id, getAttribute: (n: string) => attrs[n] ?? null } as unknown as Element;
}

/** a resolver over a fixed set of elements, recording the ids it was asked for */
function page(...els: Element[]): { resolve: Resolver; asked: string[] } {
  const asked: string[] = [];
  return { asked, resolve: (id) => (asked.push(id), els.find((e) => e.id === id) ?? null) };
}

const shape = (r: { from: Element; to: Element; type: string; source: string; strength: number }) =>
  ({ from: r.from.id, to: r.to.id, type: r.type, source: r.source, strength: r.strength });

test('a[href="#id"] is a native "references" edge to the element with that id', () => {
  const target = el('SECTION', {}, 'intro');
  const a = el('A', { href: '#intro' }, 'link');
  const p = page(target);
  const { resolved, unresolved } = scanRelationships(a, p.resolve);
  assert.deepEqual(resolved.map(shape), [{ from: 'link', to: 'intro', type: 'references', source: 'html', strength: 0.5 }]);
  assert.deepEqual(unresolved, []);
  assert.deepEqual(p.asked, ['intro'], 'the resolver is given the id without its #');
  assert.equal(resolved[0]!.to, target, 'the edge holds the resolved element itself');
});

test('only a same-page fragment on an <a> counts: a path, a URL, and an href on another tag do not', () => {
  const t = el('DIV', {}, 'x');
  const p = page(t);
  for (const e of [
    el('A', { href: '/docs#x' }),
    el('A', { href: 'https://example.com/#x' }),
    el('A', {}),
    el('LINK', { href: '#x' }),
    el('DIV', { href: '#x' }),
  ]) {
    assert.deepEqual(scanRelationships(e, p.resolve), { resolved: [], unresolved: [] });
  }
  assert.deepEqual(p.asked, [], 'nothing is even looked up');
});

test('the tag match is case-insensitive (XHTML and SVG report lowercase names)', () => {
  const t = el('DIV', {}, 'x');
  const { resolved } = scanRelationships(el('a', { href: '#x' }, 'l'), page(t).resolve);
  assert.equal(resolved.length, 1);
  assert.equal(scanRelationships(el('label', { for: 'x' }, 'l'), page(t).resolve).resolved[0]!.type, 'labels');
});

test('label[for] is a native "labels" edge; for on another tag is ignored', () => {
  const input = el('INPUT', {}, 'email');
  const { resolved } = scanRelationships(el('LABEL', { for: 'email' }, 'lbl'), page(input).resolve);
  assert.deepEqual(resolved.map(shape), [{ from: 'lbl', to: 'email', type: 'labels', source: 'html', strength: 0.8 }]);
  assert.deepEqual(scanRelationships(el('OUTPUT', { for: 'email' }), page(input).resolve), { resolved: [], unresolved: [] });
});

test('the four ARIA id-ref attributes each map to their relationship type', () => {
  const t = el('DIV', {}, 't');
  for (const [attr, type] of [
    ['aria-controls', 'controls'],
    ['aria-describedby', 'describes'],
    ['aria-labelledby', 'labelledby'],
    ['aria-flowto', 'flowto'],
  ] as const) {
    const { resolved } = scanRelationships(el('BUTTON', { [attr]: 't' }, 'b'), page(t).resolve);
    assert.deepEqual(resolved.map(shape), [{ from: 'b', to: 't', type, source: 'aria', strength: 0.6 }], attr);
  }
});

test('an ARIA attribute is a space-separated id list: one edge per id, any whitespace, blanks ignored', () => {
  const a = el('DIV', {}, 'a');
  const b = el('DIV', {}, 'b');
  const { resolved, unresolved } = scanRelationships(el('INPUT', { 'aria-describedby': '  a \t b\n' }, 'i'), page(a, b).resolve);
  assert.deepEqual(resolved.map((r) => r.to.id), ['a', 'b']);
  assert.deepEqual(unresolved, []);
  assert.deepEqual(scanRelationships(el('INPUT', { 'aria-describedby': '   ' }), page(a).resolve), { resolved: [], unresolved: [] });
});

test('a target that does not exist is reported as unresolved, as authored, never dropped', () => {
  const real = el('DIV', {}, 'real');
  const from = el('A', { href: '#ghost', 'aria-describedby': 'real missing' }, 'l');
  const { resolved, unresolved } = scanRelationships(from, page(real).resolve);
  assert.deepEqual(resolved.map((r) => [r.type, r.to.id]), [['describes', 'real']]);
  assert.deepEqual(unresolved, [
    { from, type: 'references', target: '#ghost', source: 'html' }, // keeps the # it was written with
    { from, type: 'describes', target: 'missing', source: 'aria' },
  ]);
});

test('data-field-relation needs data-field-target; the target may be written with or without #', () => {
  const t = el('DIV', {}, 't');
  const p = page(t);
  assert.deepEqual(scanRelationships(el('DIV', { 'data-field-relation': 'supports' }), p.resolve), { resolved: [], unresolved: [] });
  assert.deepEqual(scanRelationships(el('DIV', { 'data-field-target': 't' }), p.resolve), { resolved: [], unresolved: [] });
  for (const target of ['t', '#t']) {
    const { resolved } = scanRelationships(el('DIV', { 'data-field-relation': 'supports', 'data-field-target': target }, 'd'), p.resolve);
    assert.deepEqual(resolved.map(shape), [{ from: 'd', to: 't', type: 'supports', source: 'data', strength: 0.7 }], target);
  }
});

test('data-field-strength sets the strength when it is a positive number, else the 0.7 default', () => {
  const t = el('DIV', {}, 't');
  const strength = (s?: string): number =>
    scanRelationships(
      el('DIV', { 'data-field-relation': 'supports', 'data-field-target': 't', ...(s === undefined ? {} : { 'data-field-strength': s }) }),
      page(t).resolve,
    ).resolved[0]!.strength;
  assert.equal(strength('0.25'), 0.25);
  assert.equal(strength('3'), 3, 'no upper clamp here');
  for (const bad of [undefined, '', '0', '-1', 'strong', 'NaN', 'Infinity']) assert.equal(strength(bad), 0.7, String(bad));
});

test('one element can declare several kinds at once; native ones come first, data-field-relation last', () => {
  const a = el('DIV', {}, 'a');
  const b = el('DIV', {}, 'b');
  const c = el('DIV', {}, 'c');
  const from = el('A', {
    href: '#a',
    'aria-flowto': 'b',
    'aria-controls': 'b',
    'data-field-relation': 'cites',
    'data-field-target': 'c',
  }, 'l');
  const { resolved } = scanRelationships(from, page(a, b, c).resolve);
  assert.deepEqual(resolved.map((r) => `${r.type}>${r.to.id}`), ['references>a', 'controls>b', 'flowto>b', 'cites>c']);
});

test('every edge starts from-to, inactive, with no memory, and an id built from both ends and the type', () => {
  const t = el('DIV', {}, 'target');
  const [r] = scanRelationships(el('A', { href: '#target' }, 'source'), page(t).resolve).resolved;
  assert.equal(r!.id, 'source~references~target');
  assert.equal(r!.direction, 'from-to');
  assert.equal(r!.active, false);
  assert.equal(r!.memory, 0);
});

test('elements without an id get a stable, distinct fallback id, so their edges do not collide', () => {
  const t = el('DIV', {}, 't');
  const one = el('A', { href: '#t' });
  const two = el('A', { href: '#t' });
  const p = page(t);
  const id1 = scanRelationships(one, p.resolve).resolved[0]!.id;
  const id2 = scanRelationships(two, p.resolve).resolved[0]!.id;
  assert.notEqual(id1, id2, 'two id-less links to one target are two edges');
  assert.equal(scanRelationships(one, p.resolve).resolved[0]!.id, id1, 'the same element keeps its id across scans');
  assert.match(id1, /^el-\d+~references~t$/);
});

test('an element can relate to itself', () => {
  const self = el('A', { href: '#me' }, 'me');
  const [r] = scanRelationships(self, page(self).resolve).resolved;
  assert.equal(r!.from, self);
  assert.equal(r!.to, self);
});

test('an element with no tagName (a non-element node) is read for ARIA and data only', () => {
  const t = el('DIV', {}, 't');
  const odd = { id: 'odd', getAttribute: (n: string) => ({ href: '#t', 'aria-controls': 't' } as Record<string, string>)[n] ?? null } as unknown as Element;
  const { resolved } = scanRelationships(odd, page(t).resolve);
  assert.deepEqual(resolved.map((r) => r.type), ['controls']);
});

test('relationshipsFromElement and unresolvedRelationshipsFromElement are the two halves of one scan', () => {
  const real = el('DIV', {}, 'real');
  const from = el('BUTTON', { 'aria-controls': 'real gone' }, 'b');
  const scan = scanRelationships(from, page(real).resolve);
  assert.deepEqual(relationshipsFromElement(from, page(real).resolve), scan.resolved);
  assert.deepEqual(unresolvedRelationshipsFromElement(from, page(real).resolve), scan.unresolved);
});
