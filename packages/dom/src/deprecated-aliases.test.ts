/**
 * The deprecated `*Recipe` names are aliases of the `*Pattern` names until they are removed at 1.0
 * (the recipe → Pattern rename). Nothing inside the repository uses them any more, so this file is
 * what keeps the value aliases covered: each must be the very same object as its canonical name,
 * read through the package entry point a consumer imports from.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as pkg from './index.ts';

const VALUE_ALIASES: readonly (readonly [alias: string, canonical: string])[] = [
  ['applyRecipe', 'applyPattern'],
  ['destroyRecipe', 'destroyPattern'],
];

test('every deprecated value alias is exported and is identical to its canonical name', () => {
  const api = pkg as unknown as Record<string, unknown>;
  for (const [alias, canonical] of VALUE_ALIASES) {
    assert.notEqual(api[canonical], undefined, `${canonical} is exported`);
    assert.equal(api[alias], api[canonical], `${alias} is the same object as ${canonical}`);
  }
});

// The type aliases have no runtime form, and test files are not typechecked: they are covered at
// compile time by scripts/api-deprecated-aliases.ts, which `pnpm check:api` compiles.
