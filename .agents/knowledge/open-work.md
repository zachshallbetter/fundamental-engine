# Open work — status as of 2026-10-19

What is open, in flight, or deliberately left, with evidence and a concrete next step. IDs like `M7`
refer to [`docs/analysis/engine-audit-2026-10-14.md`](../../docs/analysis/engine-audit-2026-10-14.md).
Update this file when you close or open something; delete lines that stop being true.

## Released state

npm `latest` = **0.11.1** (2026-10-14). `main` is ahead of it with #1248, #1249 (site) and #1250
(x-ray hotkey + body-swap fix, in `[Unreleased]`). Next release is a patch unless a protected symbol
changes.

## Engine defects — open

| ID | What | Evidence / where | Next step |
|---|---|---|---|
| #1207 | `reaction: true` not deterministic across repeated runs in one process | PR #1208 identifies construction-time clock origin as the mechanism; the original shared-probe explanation was a hypothesis | Fix PR #1208 conflicts; inspect its shared merge base, preserve repeated-run regression coverage, reconcile newer main changes, and re-run gates under #1274 |
| #1176 | parity `force-tokens` counts registration, not reachability | issue; Kotlin `warp` case | Kotlin fix #1175 conflicts; recover with public pairing-path tests under #1274, then address the broader reachability gate |
| M10 | `query()`/`snapshot()` relationships are only `addEdge` edges — pattern/DOM relationships invisible to the read API | `field.ts` `programmaticEdges` in query/snapshot | decide: merge `RelationshipRegistry` edges into readings, or document the split as the contract |
| M5 | `<field-root>` runs up to three rAF loops (platform runtime, engine, pattern drive) interleaving writes and layout reads in one frame | `elements/src/platform-runtime.ts`, `field.ts` measure/movers/threads, `dom/src/apply-recipe.ts` | consolidate onto the six-phase scheduler or order reads before writes |
| L6 | value exports with no test in their own package that names them: core 79 of 420, dom 4 of 74 (`createBrowserField`, `downloadCanvasPng`, `downloadText`, `downloadUrl`), vanilla 1 of its own (`makeFieldCanvas`); three, create and elements' own exports 0 | re-counted 2026-12-19 at `723bda16` from each package's entry point with the TypeScript checker; a name counts as covered if it appears as a word in any test file of the package, comments included. Audit of 2026-10-14 had core 87 of 391 | core's 79 by group: 16 catalog Pattern constants and `FOCUS_PATTERNS` (exercised through `FIELD_PATTERNS`, never by name), 16 conformance expectation helpers and `resolveBody`, 9 diagnostics draw functions and `DIAGNOSTICS`, 9 manual and config tables, 12 tuning and CSS constants, 15 functions (`watchRelationship`, `writeElementAgent`, `clearElementAgent`, `classifyBodyToken`, `flowBiasInto`, `navFlowAtInto`, `measureBodyGeometry`, `morphTargetRef`, `refreshBodyAttrs`, `cssFeedbackSink`, `canvasToPng`, `monopoleField`, `mixHex`, `rgbToHex`, `sampleStops`). The 15 functions are the ones worth tests by name |
| — | `createField(canvas, …)` requires an `HTMLCanvasElement`, so headless callers cast `undefined as unknown as HTMLCanvasElement` (README, cookbook) | `core/src/engine/field.ts` signature | widen to optional (additive API change) and drop the casts |
| — | width-changing resizes (window drag) still rebuild per event | `field.ts` `resize()` | debounce the rebuild while keeping surface sizing synchronous |
| — | detached bodies are skipped at once but pruned only on the every-6th-frame measure, so an SPA swap leaves the old page's bodies acting from their last rect for up to 5 frames (consumers rescan on swap to cover it) | `field.ts` measure cadence; zachshallbetter.com `d0b8eeb` | prune on detection in `measureBodies`'s caller, or on the next frame |
| — | `cargo fmt --check` fails on `rust/crates/fundamental-core/examples/cms.rs` | pre-existing; not run in CI | `cargo fmt`, then consider adding fmt to `rust.yml` |

## Repository state

- **14 open PRs report conflicts**: #1175, #1179, #1180, #1208, #1209, #1210, #1211, #1212, #1213,
  #1214, #1215, #1216, #1217, #1221. Current comparisons of all 17 open heads against `main` at
  `9fdea89b` find shared merge bases; the previous blanket no-ancestry claim was inaccurate. Inspect
  actual conflicts before choosing merge resolution or a separate recovery branch; see
  [`runbooks/workflow.md`](../runbooks/workflow.md#recovering-from-a-history-rewrite) and #1274.
- #1219 is clean with retrieved passing checks; review its interaction with #1216. #1229 is clean
  but explicitly held as a draft/do-not-merge. #1237 is mergeable but browser e2e and `conclusion`
  fail; diagnose those failures separately from ancestry/conflict recovery.
- Convergence #1274 tracks recovery and epic reconciliation; #1269 tracks contract investigations
  and site case studies; #1270 tracks comparative consumer audits, feeding #1271–#1273. #1111 remains
  parked research. Issue closure, merged implementation, released behavior and empirical validation
  are separate states.
- Perf (hardware) has rows that flake by one vsync step (see
  [`runbooks/gates-and-ci.md`](../runbooks/gates-and-ci.md#perf-hardware-on-the-titan-gpu-runner));
  `trails dprCap=1 density=64` is the most recent. Re-measure through the workflow if a row keeps
  failing with no code cause.
- `check:consumer` runs informational in CI (registry-dependent) and blocking in `release.yml`.
  Promoting it to required is a policy decision.
- `scripts/check-doc-links.mjs` checks markdown only; `.astro` hrefs are unchecked between audits. A
  post-build crawl of `apps/site/dist/**/*.html` would close that.

## Sites

- fundamental-engine.com: pick one positioning tagline (title / JSON-LD / `llms.txt` disagree) —
  maintainer's call. Optional next step for #1249: merge the adjacent `#how`/`#trust`/`#engine` and
  `#shipped`/`#hosts` sections (copy work).
- zachshallbetter.com: after the next engine release, bump the pin and remove the x-ray workaround
  (`XRAY_KEY` in `src/scripts/field-runtime.ts`). `interact.ts` rescans on every resize — debounce it
  or skip height-only changes. `textBodies` (hero/H1) and `threadOverlay` (article
  map) fit but change visuals — design decisions. See [`runbooks/sites.md`](../runbooks/sites.md).

## Strategic (maintainer's decisions, from the external review of 2026-10-14)

- Separate conformance classes (force · whole-simulation · isolation · observation · replay ·
  cross-platform) instead of one golden.
- A published support level per capability (declared → reachable → tested → conformant → validated),
  generated from the gates.
- Mid-tier mobile benchmarks that measure whole-application overhead; one independent third-party
  integration.
- Keep the world-substrate research (#1111) parked and separate from the production runtime.
