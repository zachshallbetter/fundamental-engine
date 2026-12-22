/**
 * The lookup tables behind the manual, the Lab and the scroll journey. Each is keyed by a name that
 * lives somewhere else (a registered force, a formation, a condition), so each is checked against
 * that source: a force added without its copy, or a key that names nothing, fails here.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FORCE_COLORS,
  FORCE_EXAMPLES,
  FORCE_SYMBOLS,
  FORCE_SUMMARIES,
  FORCE_EFFECTS,
  MANUAL_CONDITIONS,
  MANUAL_FORCES,
} from './manual.ts';
import { SECTION_FORM, CONDITION_BY, CONDITIONS, FORMATION_BY } from './forces.config.ts';
import { allForces } from '../conformance/run.ts';
import { conditions } from '../engine/conditions.ts';

const registered = Object.keys(allForces()).sort();

for (const [name, table] of Object.entries({ FORCE_COLORS, FORCE_EXAMPLES, FORCE_SYMBOLS, FORCE_SUMMARIES, FORCE_EFFECTS })) {
  test(`${name} has an entry for every registered force and no other`, () => {
    assert.deepEqual(Object.keys(table).sort(), registered);
    for (const [token, value] of Object.entries(table)) assert.ok(value.trim().length > 0, token);
  });
}

test('FORCE_COLORS are six-digit hex colors', () => {
  for (const [token, color] of Object.entries(FORCE_COLORS)) assert.match(color, /^#[0-9a-f]{6}$/i, token);
});

test('FORCE_SYMBOLS are two letters, capital then lower case, and unique', () => {
  const symbols = Object.values(FORCE_SYMBOLS);
  for (const s of symbols) assert.match(s, /^[A-Z][a-z]$/);
  assert.equal(new Set(symbols).size, symbols.length);
});

test('MANUAL_FORCES carries each table into its entry', () => {
  for (const e of MANUAL_FORCES) {
    assert.equal(e.color, FORCE_COLORS[e.token], e.token);
    assert.equal(e.symbol, FORCE_SYMBOLS[e.token], e.token);
    assert.equal(e.summary, FORCE_SUMMARIES[e.token], e.token);
    assert.equal(e.effect, FORCE_EFFECTS[e.token], e.token);
    assert.equal(e.example, FORCE_EXAMPLES[e.token], e.token);
  }
});

test('MANUAL_CONDITIONS documents every condition the engine evaluates, in the config order', () => {
  const ids = MANUAL_CONDITIONS.map((c) => c.id);
  assert.deepEqual(ids, CONDITIONS.map((c) => c.id).filter((id) => id !== ''));
  assert.deepEqual([...ids].sort(), Object.keys(conditions).sort());
  for (const c of MANUAL_CONDITIONS) assert.ok(c.desc.length > 0, c.id);
});

test('CONDITION_BY indexes CONDITIONS by id', () => {
  assert.deepEqual(Object.keys(CONDITION_BY), CONDITIONS.map((c) => c.id));
  for (const c of CONDITIONS) assert.equal(CONDITION_BY[c.id], c);
  assert.equal(CONDITION_BY[''].selective, false, 'the empty condition always applies');
});

test('SECTION_FORM maps each journey section to a formation that exists', () => {
  assert.deepEqual(Object.keys(SECTION_FORM), ['top', 'capabilities', 'work', 'writing', 'contact']);
  for (const [section, id] of Object.entries(SECTION_FORM)) assert.ok(FORMATION_BY[id], `${section} → ${id}`);
  assert.equal(new Set(Object.values(SECTION_FORM)).size, 5, 'each section takes a different formation');
});
