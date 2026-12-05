# D2 headless workflow — FE diagnostic adapter, initial technical evidence

## Scope and provenance

First adapter slice of #1313, following the independent baseline in PR #1344 at b860faaf6e0306acc74fcadd9632bd8904c128cf and its preregistered [protocol](headless-workflow-protocol.md). Original baseline files unchanged. FE source baseline baf3c65111e1806316ef37bc0c17a047ff87f36f, core 0.12.0. No public API promotion and no activation of parked #1111.

The adapter imports existing internal opportunity, projection and envelope functions. The conventional reducer is the sole effect authority; the annotation layer does not decide whether to execute. Capability means the synthetic endpoint can accept a known actor's invocation. Scope/role/revocation and state mapping are adapter-owned, not FE's intrinsic grant enforcement. Reachability is the immediate enabled transition only, not independent future-state search. Submit and review have a declared recover path, not an exact inverse; publication has none.

Operator, compact and agent diagnostic projections vary exposure. Full diagnostic traces are operator-only, including metadata about withheld keys. The separate agent-facing allowlist returns public status, not the diagnostic report. This is fixture-level projection, not an authenticated production access boundary.

## Executed checks

Node v22.16.0, Linux x64. Isolated source extraction because GitHub hostname resolution prevented a full checkout. Copied executable source tails from the pinned engine files, excluding type-only declarations/comments at the beginning; included the envelope's FIELD_VERSION import. Matching FNV-1a checksums over UTF-16 code units: opportunity.ts 2665982446, projection.ts 2168317348, envelope.ts 1970489243, version.ts 4077817838. These are local transcription checks, not cryptographic attestations or full-file equivalence. All six fixture file Git blob hashes match the committed branch:
- policy.mjs fc8e5268a8841298d173a7b2d788a70352747381
- policy.test.mjs b6f4b3d0a96d5a73f34f1fe95d6459a6137c7f3c
- scenario.mjs f6391f2e04fea4eb05ee12cca48bbdb7e9de935e
- fe-adapter.mjs 85abe013235e716463e57300d1b689b74b4fc562
- fe-adapter.test.mjs 8441f57c4098595b144c6b709c48e573cf4bffa1
- compare.mjs 4a1b8d7e885896372e642de6f31209a9ea3c7d94

```sh
node --experimental-strip-types --test scripts/fixtures/headless-workflow/{policy,fe-adapter}.test.mjs
node --experimental-strip-types scripts/fixtures/headless-workflow/compare.mjs > comparison.json
```

14/14 tests passed, zero failed/skipped. Both commands exited 0. In the two fixed traces, 16 attempts x three diagnostic projections preserve all baseline decisions, state and effects; 48/48 mapped backend-invocability booleans agree with the shared reducer. This verifies noninterference and mapping agreement, not independent execution equivalence.

Discriminating cases:
- Hidden publish: backend invocable true, FE available false; exposed publish available true. Both retain the same backend outcome.
- Expired review: permitted true, enabled false.
- Wrong scope / revoked grant: capable true, permitted false.
- Fabricated authority display: authority-overstated anomaly; no effective permission.
- Constrained agent view: public fields only; no authority or history returned.
- Stale revision, invalid time and unknown actor/action refused; accepted escalation changes no authority; publish irreversible.

## Initial cost measurements

Two fixed traces per iteration (16 attempts), 100 warmup iterations per path, 1000 iterations per sample, seven paired samples alternating order. Times in milliseconds:

| Sample | Reducer | Reducer + annotation |
|---:|---:|---:|
| 1 | 4.171212 | 157.837351 |
| 2 | 1.794197 | 72.125592 |
| 3 | 2.315143 | 73.174835 |
| 4 | 0.852646 | 70.174038 |
| 5 | 0.849953 | 71.289631 |
| 6 | 0.880279 | 79.213936 |
| 7 | 0.785716 | 70.871350 |

Median 0.880279 ms vs 72.125592 ms per 16000 attempts; difference of medians approximately 4.453 microseconds per attempt. Very small baseline is noisy and this ratio is not a general FE speed claim. Baseline policy source 3568 bytes; added adapter source 5778 bytes, excluding tests and engine implementation. Memory, deployment latency, independent reviewers and human outcomes not measured. No accepted cost threshold was specified.

## Findings and limits

FE adds structured predicate evidence, exposure distinctions, and a reusable authority-overstatement detector. The existing reducer already makes the correct decisions and produces specific denial reasons; FE does not improve authorization correctness in this fixture. The adapter repeats domain mappings and adds runtime and maintenance cost. No demonstrated simplification or superiority. A stronger conventional diagnostic baseline, ablations, independently authored tasks, memory and cost budgets remain #1316 obligations.

Full FE checkout, full CI, artifact distribution, browser/native consumers, independent policy implementation, World/Dynamics execution integration, episode/replay semantics and complete FCI admissibility not established by this slice. #1302, #1303, #1307 remain open. No actual release, credential, production or human-subject operation. G3-G6 comparison admissibility remains unresolved; no scientific rank or human benefit claimed. Keep #1313 and #1311 open; review/pin this candidate before extending it.
