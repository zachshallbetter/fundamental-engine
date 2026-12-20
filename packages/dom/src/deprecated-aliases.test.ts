/**
 * The deprecated `*Recipe` names are aliases of the `*Pattern` names until they are removed at 1.0
 * (the recipe → Pattern rename). Nothing inside the repository uses them any more, so this file is
 * what keeps them covered: each value alias must be the very same object as its canonical name, read
 * through the package entry point a consumer imports from.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as pkg from './index.ts';
import type {
  AppliedRecipe,
  AppliedPattern,
  AppliedRecipeInspection,
  AppliedPatternInspection,
  ApplyRecipeOptions,
  ApplyPatternOptions,
  RecipeFieldTarget,
  PatternFieldTarget,
} from './index.ts';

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

// The type aliases have no runtime form. These assignments fail the typecheck if an alias is removed
// or stops being interchangeable with its canonical type.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;
export const TYPE_ALIASES: readonly true[] = [
  true satisfies Same<AppliedRecipe, AppliedPattern>,
  true satisfies Same<AppliedRecipeInspection, AppliedPatternInspection>,
  true satisfies Same<ApplyRecipeOptions, ApplyPatternOptions>,
  true satisfies Same<RecipeFieldTarget, PatternFieldTarget>,
];

test('the type alias table is complete', () => {
  assert.equal(TYPE_ALIASES.length, 4);
});
