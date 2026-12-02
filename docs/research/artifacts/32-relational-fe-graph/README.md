# Paper 32 artefacts: the relational FE graph

Supporting files for [Paper 32](../../32-relational-fe-graph.md). Everything here is fictional or
generated. Nothing comes from a real household.

| File | What it is |
|---|---|
| [`household.json`](household.json) | The fictional household as the graph holds it: 62 nodes with their per-source rows, 82 edges with their provenance, one merge, the people and their roles, the fences, and the bill lens's obligation readings per viewer. Every name, phone number (555-01xx), domain (`.example`) and address is invented. |
| [`5w.json`](5w.json) | The 42 tuned who/what/where/when/why cases. |
| [`5w_holdout.json`](5w_holdout.json) | The 17 held-out cases, written without seeing the resolver's rules. Now public, so no longer blind (Paper 32, §7.1). |
| [`graph.py`](graph.py) | The per-viewer reading (Paper 32, §6): audience, fences, source-checked edges, merges. |
| [`situation.py`](situation.py) | The deterministic who/what/where/when/why resolver (Paper 32, §5). |
| [`test_situation.py`](test_situation.py) | The 5W evaluation: tuned cases, a visibility property, privacy probes, and the held-out set in aggregate. |
| [`fe_reading.py`](fe_reading.py) | A Python port of Fundamental's reading kernels: imminence, freshness, retention, phase, relationship dynamics, attention transfer, coherence, entropy, pressure, conserved attention and a deterministic top-*k*. |
| [`test_fe_reading.py`](test_fe_reading.py) | Holds the port to the golden vectors to 1e-12, plus property tests. |
| [`fe_golden/generate.mjs`](fe_golden/generate.mjs) | Writes `fe_golden/vectors.json` from this repository's built core. |
| [`fe_golden/vectors.json`](fe_golden/vectors.json) | 163 golden vectors, generated from `packages/core` at the commit recorded in `fe_commit`. |

Not here: the projection that builds the graph from a household's stores, and the bill lens that computes
an obligation's state. `household.json` is the projection's output and carries the lens's readings.

## Run

From the repository root (Python 3.10 or later, standard library only):

```bash
TZ=UTC python3 docs/research/artifacts/32-relational-fe-graph/test_situation.py
pnpm --filter @fundamental-engine/core build
FE_DIST=packages/core/dist node docs/research/artifacts/32-relational-fe-graph/fe_golden/generate.mjs
python3 docs/research/artifacts/32-relational-fe-graph/test_fe_reading.py
```

No CI job runs these files.
