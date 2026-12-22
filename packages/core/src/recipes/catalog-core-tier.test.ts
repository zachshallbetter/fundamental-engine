/**
 * The sixteen core-tier Patterns are exported one by one, and the catalog is built from them. These
 * tests name each export, so a Pattern dropped from the tier, reordered, or left invalid fails here
 * under its own name. FOCUS_PATTERNS is the experimental group that must stay outside the catalog.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PRIORITY_WELL,
  FOCUS_ORBIT,
  SEARCH_RELEVANCE_FIELD,
  SIGNAL_PATH,
  EVIDENCE_FIELD,
  CONFLICT_FIELD,
  RELATIONSHIP_BOND,
  CONCEPT_CLUSTER,
  COHERENCE_FIELD,
  READING_FIELD,
  MEMORY_TRACE,
  DECAY_NOTICE,
  PHASE_SHIFT,
  GUIDED_FLOW,
  DIAGNOSTIC_LENS,
  ACCESSIBILITY_EQUIVALENCE,
  FIELD_PATTERNS,
  PATTERN_TIERS,
  patternById,
} from './catalog.ts';
import { FOCUS_PATTERNS } from './focus.ts';
import { EXPERIMENTAL_PATTERNS } from './wayfinding.ts';
import { validatePattern } from './schema.ts';

const CORE = {
  PRIORITY_WELL,
  FOCUS_ORBIT,
  SEARCH_RELEVANCE_FIELD,
  SIGNAL_PATH,
  EVIDENCE_FIELD,
  CONFLICT_FIELD,
  RELATIONSHIP_BOND,
  CONCEPT_CLUSTER,
  COHERENCE_FIELD,
  READING_FIELD,
  MEMORY_TRACE,
  DECAY_NOTICE,
  PHASE_SHIFT,
  GUIDED_FLOW,
  DIAGNOSTIC_LENS,
  ACCESSIBILITY_EQUIVALENCE,
};

test('the sixteen exported Patterns are the core tier, in catalog order', () => {
  const tier = PATTERN_TIERS.find((t) => t.key === 'core')!;
  assert.deepEqual(
    tier.recipes.map((r) => r.id),
    Object.values(CORE).map((r) => r.id),
  );
  assert.deepEqual(
    FIELD_PATTERNS.slice(0, 16).map((r) => r.id),
    Object.values(CORE).map((r) => r.id),
    'the catalog opens with them',
  );
});

for (const [name, pattern] of Object.entries(CORE)) {
  test(`${name} is valid, and the catalog serves it with its authored bodies`, () => {
    // the id is the export name in kebab case
    assert.equal(pattern.id, name.toLowerCase().replaceAll('_', '-'));
    assert.deepEqual(validatePattern(pattern), []);
    const served = patternById(pattern.id);
    assert.ok(served, 'found by id');
    assert.equal(served.tier, 'core');
    assert.deepEqual(served.bodies, pattern.bodies);
    assert.equal(served.intent, pattern.intent);
  });
}

test('FOCUS_PATTERNS are valid, experimental, and outside the 64-Pattern catalog', () => {
  assert.ok(FOCUS_PATTERNS.length > 0);
  for (const p of FOCUS_PATTERNS) {
    assert.deepEqual(validatePattern(p), [], p.id);
    assert.equal(p.status, 'experimental', p.id);
    assert.ok(!FIELD_PATTERNS.some((c) => c.id === p.id), `${p.id} is not in the catalog`);
    assert.ok(EXPERIMENTAL_PATTERNS.includes(p), `${p.id} is listed with the experimental Patterns`);
  }
  assert.equal(FIELD_PATTERNS.length, 64);
});
