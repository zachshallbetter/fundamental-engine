/**
 * The deprecated `*Recipe` names are aliases of the `*Pattern` names until they are removed at 1.0
 * (the recipe → Pattern rename). Nothing inside the repository uses them any more, so this file is
 * what keeps them covered: each value alias must be the very same object as its canonical name, read
 * through the package entry point a consumer imports from.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as pkg from '../index.ts';
import type {
  AccessibilityRecipe,
  AccessibilityPattern,
  BodyRecipe,
  BodyPattern,
  CompiledRecipe,
  CompiledPattern,
  FieldRecipe,
  FieldPattern,
  RecipeAuthoring,
  PatternAuthoring,
  RecipeBodyRegistration,
  PatternBodyRegistration,
  RecipeFeedbackBinding,
  PatternFeedbackBinding,
  RecipeProblem,
  PatternProblem,
  RecipeReducedMotionPlan,
  PatternReducedMotionPlan,
  RecipeRelationshipRegistration,
  PatternRelationshipRegistration,
  RecipeRenderPlan,
  PatternRenderPlan,
  RecipeStatus,
  PatternStatus,
  RecipeTier,
  PatternTier,
  RecipeTierGroup,
  PatternTierGroup,
  RelationshipRecipe,
  RelationshipPattern,
  SceneRecipe,
} from '../index.ts';

const VALUE_ALIASES: readonly (readonly [alias: string, canonical: string])[] = [
  ['ESSENTIAL_RECIPES', 'FIELD_PATTERNS'],
  ['EXPERIMENTAL_RECIPES', 'EXPERIMENTAL_PATTERNS'],
  ['FIELD_RECIPES', 'FIELD_PATTERNS'],
  ['FIRST_RELEASE_RECIPES', 'FIRST_RELEASE_PATTERNS'],
  ['FIRST_RELEASE_RECIPE_IDS', 'FIRST_RELEASE_PATTERN_IDS'],
  ['RECIPE_CONTRACTS', 'PATTERN_CONTRACTS'],
  ['RECIPE_TIERS', 'PATTERN_TIERS'],
  ['compileRecipe', 'compilePattern'],
  ['parseRecipe', 'parsePattern'],
  ['recipeAuthoring', 'patternAuthoring'],
  ['recipeBodyAttributes', 'patternBodyAttributes'],
  ['recipeById', 'patternById'],
  ['recipeRenderPlan', 'patternRenderPlan'],
  ['recipeToMarkup', 'patternToMarkup'],
  ['serializeRecipe', 'serializePattern'],
  ['validateRecipe', 'validatePattern'],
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
  true satisfies Same<AccessibilityRecipe, AccessibilityPattern>,
  true satisfies Same<BodyRecipe, BodyPattern>,
  true satisfies Same<CompiledRecipe, CompiledPattern>,
  true satisfies Same<FieldRecipe, FieldPattern>,
  true satisfies Same<RecipeAuthoring, PatternAuthoring>,
  true satisfies Same<RecipeBodyRegistration, PatternBodyRegistration>,
  true satisfies Same<RecipeFeedbackBinding, PatternFeedbackBinding>,
  true satisfies Same<RecipeProblem, PatternProblem>,
  true satisfies Same<RecipeReducedMotionPlan, PatternReducedMotionPlan>,
  true satisfies Same<RecipeRelationshipRegistration, PatternRelationshipRegistration>,
  true satisfies Same<RecipeRenderPlan, PatternRenderPlan>,
  true satisfies Same<RecipeStatus, PatternStatus>,
  true satisfies Same<RecipeTier, PatternTier>,
  true satisfies Same<RecipeTierGroup, PatternTierGroup>,
  true satisfies Same<RelationshipRecipe, RelationshipPattern>,
  true satisfies Same<SceneRecipe, FieldPattern>,
];

test('the type alias table is complete', () => {
  assert.equal(TYPE_ALIASES.length, 16);
});
