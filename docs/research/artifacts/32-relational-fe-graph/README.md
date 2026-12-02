# Paper 32 artefacts: the relational FE graph

Supporting files for [Paper 32](../../32-relational-fe-graph.md). Everything here is fictional or
generated. Nothing comes from a real household.

| File | What it is |
|---|---|
| [`household.json`](household.json) | The fictional evaluation household: people, world claims, items, hooks, links, places, place events, proposals, obligations, scenarios, fences, and the expected nodes per viewer and expected edges. Every name, phone number (555-01xx), domain (`.example`) and address is invented. |
| [`5w.json`](5w.json) | The 42 tuned who/what/where/when/why cases. |
| [`5w_holdout.json`](5w_holdout.json) | The 17 held-out cases, written without seeing the resolver's rules. Now public, so no longer blind (Paper 32, §7.1). |
| [`fe_reading.py`](fe_reading.py) | A Python port of Fundamental's reading kernels: imminence, freshness, retention, phase, relationship dynamics, attention transfer, coherence, entropy, pressure, conserved attention and a deterministic top-*k*. |
| [`test_fe_reading.py`](test_fe_reading.py) | Holds the port to the golden vectors to 1e-12, plus property tests. Standard library only. |
| [`fe_golden/generate.mjs`](fe_golden/generate.mjs) | Writes `fe_golden/vectors.json` from this repository's built core. |
| [`fe_golden/vectors.json`](fe_golden/vectors.json) | 163 golden vectors, generated from `packages/core` at the commit recorded in `fe_commit`. |

The resolver, the projection and the stores they read are not published, so the 5W results in the paper
cannot be reproduced from here. The fixture is in the row shape that implementation loads.

## Run

From the repository root:

```bash
pnpm --filter @fundamental-engine/core build
FE_DIST=packages/core/dist node docs/research/artifacts/32-relational-fe-graph/fe_golden/generate.mjs
python3 docs/research/artifacts/32-relational-fe-graph/test_fe_reading.py
```

No CI job runs these files.
