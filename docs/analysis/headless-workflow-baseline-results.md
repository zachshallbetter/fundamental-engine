# D2 baseline execution record

Protocol: [evaluation card v1](headless-workflow-protocol.md), committed before implementation at 8543f866fd8272f7ee9714271f28e3f204c2c93d. Scope: independent baseline slice of #1313, not closure of #1311 or #1313.

## Executed evidence

On Node v22.16.0, isolated files in a temporary directory: `node --test policy.test.mjs` exited zero (6 tests, 6 passed, 0 failed, 0 skipped); `node scenario.mjs > trace.json` exited zero. Committed Git blob hashes were independently checked against those tested files:

- policy.mjs: fc8e5268a8841298d173a7b2d788a70352747381
- scenario.mjs: f6391f2e04fea4eb05ee12cca48bbdb7e9de935e
- policy.test.mjs: b6f4b3d0a96d5a73f34f1fe95d6459a6137c7f3c

Primary fixture: 11 attempted operations, 7 state-changing effects, 4 denials (wrong scope, forbidden actor, expired review, revoked permission), no publish. Separate five-attempt fixture permits simulated publish and denies subsequent recovery. Negative fixtures cover stale revision, invalid actor/action/clock, missing review, escalation without grant, constrained view, and missing sequence entries.

## Limits and next step

This is a synthetic, single-process reference reducer, not production authorization, authenticated identity, durable audit storage, cryptographic replay, concurrency, general-purpose numerical overflow handling, or human research. Caller identity, state and request shape are trusted fixture inputs. Denials with valid clocks can advance time without an authorized domain effect. Completeness requires an independently known expected count; it does not authenticate history. No actual release, credential, DOM or network operation occurred. No full monorepo gate was executed. FE adapter, cross-projection comparison, cost measurements and FCI admissibility remain unverified; #1302/#1303/#1307 remain open. The opportunity evaluator's scope check is unresolved under #1302: do not delegate effect authority to it.

Next: review/freeze baseline, resolve or explicitly scope dependency semantics, then compare the same frozen trace using FE's existing internal opportunity and projection machinery. Preserve backend policy as the source of authority; record disagreements instead of normalizing them away.
