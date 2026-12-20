/**
 * `classifyBodyToken` by name: which application class one `data-body` token belongs to.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyBodyToken, classifyBodyTokens, MODIFIER_ORDER, SOURCE_TOKENS } from './forces.config.ts';

test('every modifier token is a modifier, every source token a source', () => {
  assert.ok(MODIFIER_ORDER.length > 0 && SOURCE_TOKENS.length > 0);
  for (const t of MODIFIER_ORDER) assert.equal(classifyBodyToken(t), 'modifier', t);
  for (const t of SOURCE_TOKENS) assert.equal(classifyBodyToken(t), 'source', t);
});

test('the two lists do not overlap, so the order of the checks cannot matter', () => {
  for (const t of MODIFIER_ORDER) assert.ok(!SOURCE_TOKENS.includes(t), t);
});

test('ordinary force tokens are forces', () => {
  for (const t of ['attract', 'swirl', 'gravity', 'sink']) assert.equal(classifyBodyToken(t), 'force', t);
});

test('an unknown token is a plain force, not an error', () => {
  assert.equal(classifyBodyToken('no-such-token'), 'force');
  assert.equal(classifyBodyToken(''), 'force');
});

test('matching is exact: case and whitespace are not normalised', () => {
  const m = MODIFIER_ORDER[0]!;
  assert.equal(classifyBodyToken(m.toUpperCase()), 'force');
  assert.equal(classifyBodyToken(` ${m}`), 'force');
});

test('agrees with classifyBodyTokens, the list form', () => {
  const tokens = ['attract', ...MODIFIER_ORDER, ...SOURCE_TOKENS, 'no-such-token'];
  const split = classifyBodyTokens(tokens);
  for (const t of tokens) {
    const kind = classifyBodyToken(t);
    const bucket = kind === 'modifier' ? split.modifiers : kind === 'source' ? split.sources : split.forces;
    assert.ok(bucket.includes(t), `${t} is in the ${kind} bucket`);
  }
});
