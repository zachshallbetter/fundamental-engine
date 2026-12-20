/**
 * Deprecated TYPE aliases (the recipe → Pattern rename) — compile-time coverage.
 *
 * The `*Recipe` type aliases stay exported until 1.0 and nothing in the repository uses them, so no
 * ordinary typecheck would notice one being dropped or drifting from its canonical type. The package
 * test files are excluded from `tsc`, so a table there would not be checked either. This file is
 * compiled by `pnpm check:api` (see tsconfig.api.json) against the BUILT declarations: removing an
 * alias, or making it a different type from its canonical name, is a compile error here.
 *
 * The value aliases are covered at runtime by `deprecated-aliases.test.ts` in core and dom.
 * Delete this file together with the aliases at 1.0.
 */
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
} from '@fundamental-engine/core';
import type {
  AppliedRecipe,
  AppliedPattern,
  AppliedRecipeInspection,
  AppliedPatternInspection,
  ApplyRecipeOptions,
  ApplyPatternOptions,
  RecipeFieldTarget,
  PatternFieldTarget,
} from '@fundamental-engine/dom';

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;

export const DEPRECATED_TYPE_ALIASES = [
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
  true satisfies Same<AppliedRecipe, AppliedPattern>,
  true satisfies Same<AppliedRecipeInspection, AppliedPatternInspection>,
  true satisfies Same<ApplyRecipeOptions, ApplyPatternOptions>,
  true satisfies Same<RecipeFieldTarget, PatternFieldTarget>,
] as const;
