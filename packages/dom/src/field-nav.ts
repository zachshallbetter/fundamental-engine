/**
 * `bindFieldNav` — the navigation-chrome idiom the Fundamental site hand-spread across a dozen surfaces
 * (top nav, chapter rail, docs sidebar/outline/search, breadcrumbs, pagers, footer, filter rosters),
 * lifted into the platform. It runs a recipe SIGNALS-ONLY (`render: []`) over the `<a>` links inside a
 * root: every link becomes a body, the current link can be pinned as the "well" (`data-field-attention
 * = 1`), and previously-visited links can be marked (`data-field-memory = 1` + a `nav-visited` class)
 * from a caller-supplied predicate. The platform writes the recipe's `--field-*` lanes back onto each
 * link; CSS turns them into ink, weight, glows, and marks. Nothing is drawn.
 *
 * Progressive enhancement is the contract: under `prefers-reduced-motion` it writes nothing and the
 * links stay plain and reachable. The setting is followed LIVE: the handle is returned either way,
 * `handle.bound` says whether the links are bound right now, and turning reduced motion on or off
 * while the page is open unbinds or binds them. It returns `null` only when there is nothing to bind
 * at all (the recipe can't be resolved, there are no links) or when `opts.reducedMotion: true` pins
 * the reduced path. The caller owns the visit log and the recipe lookup; this helper owns the binding
 * and its teardown. Unfrozen (experimental) — option names may refine before 1.0.
 */
import { patternById, type FieldPattern } from '@fundamental-engine/core';
import { applyPattern } from './apply-recipe.ts';
import { prefersReducedMotion } from './env.ts';

export interface FieldNavOptions {
  /** the link to pin as the current/"well" — its attention lane is held at 1. */
  pin?: Element | null;
  /** predicate over a link's `href`: true → mark it visited (`data-field-memory=1` + `nav-visited`). */
  visited?: (href: string) => boolean;
  /** extra metric lanes to bind beyond the recipe's (default `['attention','memory']`). */
  extraMetrics?: string[];
  /**
   * Pin the reduced-motion answer instead of following the OS setting: `true` binds nothing and
   * returns `null`; `false` binds and stays bound. Omit it to follow `prefers-reduced-motion` live.
   */
  reducedMotion?: boolean;
}

export interface FieldNavHandle {
  /** whether the links are bound right now (false while reduced motion is on). */
  readonly bound: boolean;
  destroy(): void;
}

/** The `--field-*` lanes a nav binding may write — cleared on teardown so a re-bind starts clean. */
const NAV_METRIC_VARS = [
  '--field-attention',
  '--field-memory',
  '--field-priority',
  '--field-density',
  '--field-recency',
];

/**
 * Bind a recipe signals-only over the `<a href>` links inside `root`. `recipe` may be a `FieldPattern`
 * or a catalog id. Returns a handle, or `null` when there's nothing to bind (no links, an unknown
 * recipe id, or `opts.reducedMotion: true`).
 */
export function bindFieldNav(
  root: Element,
  recipe: FieldPattern | string,
  opts: FieldNavOptions = {},
): FieldNavHandle | null {
  if (opts.reducedMotion === true) return null;
  const resolved = typeof recipe === 'string' ? patternById(recipe) : recipe;
  if (!resolved) return null;
  const links = [...root.querySelectorAll<HTMLAnchorElement>('a[href]')];
  if (!links.length) return null;

  const pinned = (opts.pin as HTMLElement | null) ?? null;
  let applied: { destroy(): void } | null = null;
  let marked: HTMLElement[] = [];

  const undoAnnotations = (): void => {
    pinned?.removeAttribute('data-field-attention');
    for (const a of marked) {
      a.removeAttribute('data-field-memory');
      a.classList.remove('nav-visited');
    }
    marked = [];
  };

  const bind = (): void => {
    if (applied) return;
    pinned?.setAttribute('data-field-attention', '1');
    if (opts.visited) {
      for (const a of links) {
        if (opts.visited(a.getAttribute('href') ?? '')) {
          a.setAttribute('data-field-memory', '1');
          a.classList.add('nav-visited');
          marked.push(a);
        }
      }
    }
    try {
      applied = applyPattern(root, resolved, {
        bodies: links,
        annotateBodies: false,
        renderless: true,
        reducedMotion: false, // this helper has already decided; a signals-only run drives no field
        extraMetrics: opts.extraMetrics ?? ['attention', 'memory'],
      });
    } catch {
      // The plain links stand on their own. The handle stays unbound; the next change of the
      // setting tries again.
      undoAnnotations();
    }
  };

  const unbind = (): void => {
    if (!applied) return;
    applied.destroy();
    applied = null;
    undoAnnotations();
    for (const a of links) for (const v of NAV_METRIC_VARS) a.style.removeProperty(v);
  };

  // Follow the OS setting live unless the caller pinned an answer. The query list is this binding's
  // own, so its listener is removed with the binding.
  const query =
    opts.reducedMotion === undefined && typeof matchMedia !== 'undefined'
      ? matchMedia('(prefers-reduced-motion: reduce)')
      : null;
  const sync = (): void => (prefersReducedMotion() ? unbind() : bind());
  if (opts.reducedMotion === false) bind();
  else sync();
  query?.addEventListener?.('change', sync);

  return {
    get bound() {
      return applied !== null;
    },
    destroy() {
      query?.removeEventListener?.('change', sync);
      unbind();
    },
  };
}
