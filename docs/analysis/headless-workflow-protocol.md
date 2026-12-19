# D2 headless workflow: evaluation card v1

Scope: first independent baseline slice of #1313 and D2 portion of #1311. FE source baseline baf3c65111e1806316ef37bc0c17a047ff87f36f. This card precedes baseline code and any FE adapter or outcome tuning. #1302, #1303 and #1307 remain open dependencies for complete comparison; no activation of #1111 or API promotion.

## Domain and tasks

A synthetic document release has a draft, candidate revision, time-limited review, scoped publisher permission and an append-only attempt log. The domain policy owns all effects. Actors: author edits/submits/recovers a local candidate, reviewer accepts a submitted revision, publisher publishes within scope, administrator revokes publisher permission, read-only agent observes public status. The clock is an explicit nondecreasing integer. An escalation request is declared but need not occur in the primary scenario. Publish represents a simulated irreversible external commitment, not an external call. No DOM, credentials or network.

Baseline: plain reducer plus explicit policy predicates and event log; no FE/FCI imports. Fixed primary trace: edit, submit, review, denied wrong-scope publish, denied agent publish, expired review denial, recover, resubmit, review, revoke, denied publish. A separate success trace publishes while evidence is current and then refuses recovery. Negative cases include stale candidate revision, invalid actor, invalid clock, missing event and visibility changes. Freeze the domain and fixtures before evaluating any adapter.

## Measurement plan

- Correctness: exact decision, reason, resulting state and sequence per attempt; zero unauthorized effects. A failed or incomplete trace is not parity.
- Diagnostic fidelity: distinguish capability, permission, enabled state, exposure and recovery; compare explanation specificity against the baseline's explicit denial reasons. Hidden backend operations may still execute if policy allows; exposure must not grant permission.
- Preservation: same backend decisions and state regardless of visual/text/agent projection. Agent sees only a declared public status view. No human interpretation inferred.
- Cost: record adapter-owned policy logic, source size, runtime and memory on the same pinned fixture; no result claimed before measurement. Report no gain or adverse cost without reweighting. Human outcomes not measured.
- Falsifiers: baseline equally correct and equally diagnostic with less complexity; changed exposure changes authorization; wrong scope passes; missing events appear complete; adapter introduces unsupported claims or exceeds an explicitly agreed budget.

Admissibility: G1/G2 domain and boundary fixed by this card; G3–G6 require actual matched opportunity, observation, measurement and correspondence evidence; G7 human/accessibility comparison not performed in this synthetic technical slice. Complete FCI gate qualification remains #1307. No scientific or product benefit claim from authored fixtures. Compare against frozen baseline and independent expected outcomes; preserve differences and negative results.

## Execution

`node --test scripts/fixtures/headless-workflow/policy.test.mjs` and `node scripts/fixtures/headless-workflow/scenario.mjs`. Reports are synthetic traces; completeness checking against an expected trace cannot establish external log authenticity. The candidate must be reviewed and pinned before adapter comparison.
