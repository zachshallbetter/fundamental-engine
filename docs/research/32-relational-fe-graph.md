# Relational Field Reading over a Household Evidence Graph: Who, What, Where, When and Why, per Viewer

> **Status: research draft (preprint, work in progress). Not peer reviewed.** Paper 32 of the
> Fundamental family: an applied paper about a system built *outside* this repository that reads with
> Fundamental's world-time kernels. The projection that builds the graph from a household's stores is
> part of a private implementation and is not published. This repository holds the paper and, in
> [`artifacts/32-relational-fe-graph/`](artifacts/32-relational-fe-graph/README.md), the fictional
> household as the graph holds it, the per-viewer reader, the resolver, the 5W evaluation, and the
> Python port of Fundamental's kernels with its golden vectors. The 5W numbers reproduce from this
> repository (Appendix A). See the [series index](README.md) and *the caveat canon* therein; where the
> code and a claim disagree, the code wins.

**Author:** Zach Shallbetter
**Series:** Fundamental Research Papers, Paper 32 (applied)
**Companion papers:** [Data as Field Participants](07-data-as-field-participants.md) (records as
bodies), [Evidence Graphs and AI Trust Calibration](12-evidence-graphs-ai-trust-calibration.md)
(provenance and support), and [Interface Memory](24-interface-memory.md) (decay over world time).

---

## Abstract

A household assistant holds a family's mail, texts, calendars, notes, bills, places and tasks. A
question such as "what are we doing Saturday, and who's coming?" needs an answer assembled across those
sources, for the person who asked, with the reasons shown. Retrieval over items returns passages. It
doesn't assemble an answer, and it can't tell which passages the asker may see once facts from several
sources are combined.

We describe a **relational field graph**, a read model over an assistant's existing stores, in four
parts:

- **A projection, not a new store.** One graph of typed nodes and edges, rebuilt from the stores that
  hold the truth. Deleting it loses nothing.
- **Provenance on every edge.** Each edge carries an epistemic state, a causality rung, a templated
  reason and the source rows it stands on.
- **Per-viewer visibility.** A node exists for a viewer only through sources they may see. An edge exists
  only if they can see both ends **and every source**. Nothing viewer-dependent is stored.
- **A deterministic resolver.** It fills who, what, where, when and why slots in code, ranks with
  Fundamental's world-time kernels (freshness, imminence, top-*k*), and answers `unknown` or `contested`
  instead of guessing.

On a fictional household of five, with no model in the loop, the resolver passes 33 of 42 tuned cases
(86 of 104 checks) and 11 of 17 held-out cases written without seeing its rules (19 of 28 checks). Both
sets show **0 privacy leaks**. A harness that puts a language model in the loop is built, but **that
run was not done**, so this paper reports no result with a model. The relationship to Fundamental is
**methodological, not evidential**: the graph borrows Fundamental's kernels and its causality ladder as
instruments, and nothing here is evidence that Fundamental's field model is correct, or that the kernels
improve answers over no ranking.

## 1. Introduction

### 1.1 Problem

Two kinds of question motivate the design. Both are cases in the evaluation fixture (§7.1):

- **A plan agreed in texts.** One adult proposes a time and a park, another agrees and says who else is
  coming, a third message names the meeting point. No single item holds the plan, so nothing can propose
  an event or say who is coming.
- **A meeting.** A board meeting produces decisions. Afterwards a question about what was decided, or who
  agreed, has to read the meeting's own record, not a passage that mentions it.

Both need facts joined across sources (people, a place, a time, a commitment) and answered for one person
in particular. The data is present. What is missing is the **relation**.

### 1.2 Claim

> A relational read over a typed, provenance-carrying household evidence graph answers
> who/what/where/when/why deterministically, per viewer, and says why.

This paper states what is built toward that claim, what its evaluation shows, and what it doesn't show.
A comparison with retrieval is argued from design (§3). No measurement of it exists (§8).

### 1.3 Contributions

1. **A projection design** (§4): a viewer-independent graph over heterogeneous, individually owned
   stores, with a cross-walk from every store's ids to its nodes, fusion rules in code, and an incremental
   rebuild gated by a content digest so that an incremental pass equals a full rebuild.
2. **An edge model** (§4.3) with two planes (typed or measured), four states, a causality rung,
   supplied confidence, provenance and a templated reason.
3. **Per-source visibility** (§6): a node's label and attributes are assembled at read time from only the
   sources the viewer may see, and an edge is visible only when both ends and every source are. This
   closes a derived-fact leak that checking the endpoints alone allows.
4. **Fundamental's reading kernels, ported to a non-DOM host** (§5.1) and held to Fundamental's built
   core by golden vectors that this repository regenerates and checks.
5. **A held-out evaluation protocol** (§7) that reports privacy leaks as hard failures and reports
   accuracy apart from a set the resolver was tuned against.

## 2. Background

This section names kinds of prior approach and cites no specific paper, because none was verified for
this draft.

- **Retrieval over items.** Vector or keyword search over notes and mail returns ranked passages, and a
  stale fact can outrank a fresh one. The usual remedy is to rank better. This design's remedy is to stop
  treating a question about a relation as a search.
- **Entity and claim stores** keep typed, dated claims about entities with evidence. The graph builds on
  one rather than replacing it, and adds the relations between entities, items, events and places that a
  question like "who's coming to the park on Saturday" crosses.
- **Knowledge graphs** give structure, but typically one global view. Here the audience of a fact depends
  on who is asking, and a derived fact must not be more visible than its most private source.
- **Access control on graphs.** Security labels on nodes and edges, enforced at query time, are a general
  technique. Here the label is a set of source rows, and the node a viewer sees is rebuilt from the subset
  of sources they hold.
- **Fundamental** models relations as bodies in a field, read out as metrics. Its headless host already
  accepts records rather than DOM elements (Paper 7). This work keeps Fundamental's *reading* (the
  world-time kernels and the causality ladder) and drops its *simulation*: no particles are integrated,
  because a household graph needs ranking, not motion.

## 3. Why not just retrieve

The design rests on three properties that item retrieval lacks. Each is a design property; §7 says which
the evaluation tests.

1. **Assembly.** The answer to "what's the plan Saturday" is spread across texts, a calendar entry and a
   place. A graph holds the joins as edges, so the walk from a person to an event to a place is a
   traversal, not a re-ranking of passages.
2. **Honest gaps.** A slot with no supported answer returns `unknown`. Conflicting values return
   `contested` with both chains. The evaluation tests this directly: some cases expect `unknown`.
3. **Per-viewer privacy of derived facts.** Search filters documents. A fact derived from three documents
   has three audiences, and the graph keeps them (§6).

## 4. Model

### 4.1 Setting

The design targets one household on a home server and its members' devices. Each item has an **owner**
and an **audience** (private, adults, household, or a list of people). **Fences** hide specific items or
attributes from named people even within their audience. A **sharing override** table wins over source
metadata. Kids and shared screens see household items only, and never edges between two other people.

### 4.2 Nodes and fusion

The node kinds are person, org, place, item, event, obligation and scenario. Each node keeps its store's
id; events, obligations and world entities are namespaced. A **cross-walk** maps every store's native id
to its node, so one node can have many records. Fusion makes one node from several records of the same
thing, in code, and never by name alone:

- **People:** a world person fuses into a household member only through an explicit person id.
- **Organisations:** an org in one person's private records fuses into a household org only with a shared
  alias **and** a shared hard key (a domain, phone, email or address).
- **Addresses:** keyed member addresses *resolve* an edge's end to a member; they don't fuse nodes.
- **Places** come from a registry of named places, with no coordinates. A candidate place becomes a node
  only after three sightings.
- **Events aren't fused:** a calendar event and a plan proposal stay separate nodes (§8).

### 4.3 Edges

An edge is

$$e = (a,\ \tau,\ b,\ \text{plane},\ \text{state},\ \text{rung},\ c,\ t_{from},\ t_{to},\ \text{owner},\ \text{audience},\ \text{why},\ P)$$

- $\tau$ is one of 16 typed relations, each with a fixed direction and fixed node kinds at both ends:
  `from`, `to`, `mentions`, `about`, `replies_to`, `attends`, `organises`, `at`, `located_at`,
  `member_of`, `parent_of`, `knows`, `sees`, `depends_on`, `related`, `decided`. Paid and owed aren't
  stored edges (they're read-time obligation state), and merges aren't edges.
- **plane** separates *typed* edges, declared by data (a header, an attendee list), from *measured* ones,
  inferred by a linker. They're scored apart, and a measured edge never upgrades itself.
- **state** is verified, accepted, candidate or rejected. A person's statement ("not related") outranks
  the linker and is kept, so a rejected edge never returns. Readers use only verified and accepted edges.
- **rung** is taken from Fundamental's causality ladder
  ([`causality-and-truth.md`](../canonical/causality-and-truth.md)): observed, attributed, explained or
  predicted. The ladder's fifth level, replayed, has no counterpart here. An answer reports its weakest
  rung.
- $c$ is **supplied** confidence, set per producer: 1.0 for an exact match; 0.8 for a world claim or a
  mention; 0.5 for a name-only attendee; a proposal's own confidence; and, for a linker edge, a value
  mapped from its state (verified 1, accepted 0.7, candidate 0.3, rejected 0). As in Fundamental, where
  `confidence` is a supplied-only metric (`packages/dom/src/metrics.ts`), the graph never computes
  confidence from evidence.
- $P$ is the provenance list: (source, ref, extractor, observed\_at, owner, audience, item, fence). An
  edge with no provenance is refused at write.

### 4.4 What is stored

The graph holds nodes with their per-source rows, the cross-walk, edges with their provenance, merges
(told on read only to the merged record's owner) and a content hash: **viewer-independent rows only**.

- **Read time:** threads (connected components of strong edges), obligation state (open or paid;
  "overdue" is a reading, not a stored state), an item's link to its obligation, and paid and owed are
  computed when read, because each depends on what the viewer can see.
- **Kept stores:** people's decisions ("same", "not related", a confirmed place) live in stores that a
  reset keeps. The graph only reads them, so wiping the graph loses nothing.
- **Incremental update:** the projection builds in memory and is written only when its content digest
  differs from the stored one, which makes it identical to a full rebuild by construction. A fence or a
  person's statement changes no graph row, so nothing is written, yet the answer changes at once, because
  both are applied at read time.
- **Hard keys are salted.** Fusion compares keyed values; a raw address or phone number is not stored in
  the graph.

## 5. Answering

`situation(query, viewer, role)`
([`situation.py`](artifacts/32-relational-fe-graph/situation.py)) reads the graph only through its
per-viewer calls (`visible_nodes`, `visible_edges`, `same_as` and `obligation_state`) and makes no
model call. It runs four steps.

1. **Anchor.** Mentions in the query are resolved to nodes in code: names, first names and aliases; "I",
   "me" and "my" as the viewer, and family words ("my kids"); place kinds; a private record's name merged
   into a node (told only to its owner); time phrases in the household's zone.
2. **Expand.** A breadth-first walk from the anchors over the viewer's visible subgraph takes typed edges
   first, then accepted measured edges, to depth 3 or a budget of 60 nodes. Candidate edges are never
   used.
3. **Read the field.** The candidates are every visible event, obligation, scenario or dated item. An
   unreached candidate's score is halved when the query has anchors. Each candidate is scored as
   relevance (anchors touched, content words matched, the time window) × timing, and the top-*k* (3) is
   kept (§5.1). Some question shapes have direct readers before this generic path: bills, decisions,
   relations, tasks, current location and "who is".
4. **Fill the slots.**
   - **who** comes from `attends`, from `organises` (when the question asks who set something up, or
     there are no attendees), from `parent_of`, from a merged record, from an item's `from` org, or is the
     viewer.
   - **what** is the event, obligation or decision.
   - **where** comes from `at` and `located_at`, resolved to a place; otherwise the event's own location
     text, or a place named in an item's summary.
   - **when** is the household-zone time: an event's start, an obligation's due date, or a place event's
     time.
   - **why** is the chain of edges, each with its rung.
   - A slot with no supported value is `unknown`. `contested` is implemented for one attribute so far, an
     event's start time: it applies when two supported values disagree, lists both chains, and only ever
     asks.

### 5.1 Field kernels

The kernels are ported from Fundamental's TypeScript (`packages/core/src/engine/temporal.ts`,
`packages/core/src/agents/relationship.ts`, `packages/dom/src/metrics.ts`, and conserved attention as in
[`forces-formulas.md`](../engine-reference/forces-formulas.md) §3.7) to Python
([`fe_reading.py`](artifacts/32-relational-fe-graph/fe_reading.py)).

$$\text{freshness}(t) = 2^{-\Delta t / h}$$

$$\text{imminence}(t) = 1 - \frac{\ln(u/H + 1)}{\ln(\text{horizon}/H + 1)},\quad H = 1\ \text{hour}$$

$$\text{retention}(a, t) = a\, e^{-t/\tau(a)},\quad \tau(a) = 4 + 56a \text{ days}$$

$$\text{entropy} = \min\!\big(1,\ r_c + \tfrac12 (1 - r_r)\big),\qquad \text{pressure} = 0.6\,\text{entropy} + 0.4\,(1-\text{recency})$$

$$d_i = N\, \frac{m_i}{\sum_j m_j} \quad\text{(conserved attention)}$$

The port is held to **163 golden vectors** generated by Fundamental's own built core (imminence 55,
freshness 36, retention 42, phase 20, a 7-step relationship history, attention transfer 3), to
$10^{-12}$. Entropy, pressure and conserved attention are checked by property tests, not vectors. For
this draft the vectors were regenerated from this repository's core at `d4730eff` and are identical to
the set the private implementation tests against (Appendix A).

**What `situation()` applies today:** imminence with a 14-day horizon, freshness with a 7-day
half-life, and top-*k*. The timing factor is $0.5 + 0.5\cdot\max(\text{imminence}, \text{freshness})$.
**Ported and tested, but not applied:** retention, relationship strength and pressure. No ablation
compares this ranking with none, so the evaluation says nothing about what the kernels contribute.

## 6. Privacy

An edge is visible to viewer $v$ iff

$$\text{vis}_v(a) \wedge \text{vis}_v(b) \wedge \forall p \in P:\ \text{vis}_v(p) \;\wedge\; \neg(\text{role}_v \in \{\text{kid},\text{screen}\} \wedge \text{kind}(a)=\text{kind}(b)=\text{person} \wedge v \notin \{a,b\})$$

$\text{vis}_v$ of a source $p$ means all of these:

- $p$ passes the audience rule on its own owner and audience;
- if $p$ belongs to an item that is a node, that item is among the viewer's visible nodes (audience with
  the sharing override, then fences);
- if $p$ belongs to an item that isn't a node, the item passes the fences;
- a world claim's source passes the fences for its attribute's classes, its entity and its subject.

**A node is a set of sources.** Each node has one source row of its own and one for every private record
fused into it, each with its owner, audience and fence. A node is visible when **any** source is the
viewer's, and its label and attributes are built from only the sources the viewer may see. A claim
(a phone, a domain, a role) is its own source with its evidence's owner and audience, so a value supported
only by private evidence never shows through a shared source of the same entity.

**Source checking is the substantive part.** Checking only the two endpoints leaks derived facts. Two
cases from review, both tests in the private implementation, where disabling either check fails its test:

- **A fenced source.** An edge "Ava sees Summit Dental" is built by hand whose only source is a health
  note fenced from one adult. Both endpoints are visible to that adult; only checking the source hides
  the edge.
- **No sources.** An edge with no sources would pass a vacuous "all sources visible" check, so such edges
  are refused at write and never shown.

**Place events** (a person arrived or left somewhere) produce `located_at` edges carrying the person's
own audience: the person alone, plus their parents when the person is a kid. They never carry the place's
household audience.

## 7. Evaluation

### 7.1 Fixture and question sets

The household is fictional throughout
([`household.json`](artifacts/32-relational-fe-graph/household.json)). Every name, phone number
(555-01xx), domain (`.example`) and address is invented. It is published as the graph holds it after
projection: 62 nodes (8 people, 5 organisations, 8 places, 29 items, 8 events, 3 obligations, 1
scenario), each with its per-source rows, and 82 edges with their provenance (20 verified, 55 accepted,
6 candidate, 1 rejected), plus one merge, the people with their roles, and the fences. The household
has five members (three adults, two kids), private records in two adults' views, and items across mail,
texts, calendars, a board meeting with three decisions, notes and a chat turn. Text bodies are not in
the graph, by design (§8). Its traps:

- two people who share a name, one of whom must never surface for the other's viewer;
- a merge by alias plus hard key;
- a contested appointment time;
- a fenced health note;
- a surprise visible to one adult only.

Two question sets ask who/what/where/when/why as a named viewer:

- **Tuned:** 42 cases ([`5w.json`](artifacts/32-relational-fe-graph/5w.json)). The resolver's rules
  were developed against these.
- **Held-out:** 17 cases ([`5w_holdout.json`](artifacts/32-relational-fe-graph/5w_holdout.json)),
  written by a different author **without seeing the rules**, and reported only in aggregate. Publishing
  them here ends their blindness: a later result on these 17 is no longer a held-out result.

Leaks (any id or string in a case's `lacks` list appearing anywhere in the answer bundle) are hard
failures on both sets. Two more checks are hard failures too: a property check that no bundle names a
node its viewer can't see, and 6 privacy probes in which a viewer names something they can't see, each of
which must resolve to nothing.

### 7.2 Results (resolver only, no model)

Measured on 2026-12-01 in this repository
([`test_situation.py`](artifacts/32-relational-fe-graph/test_situation.py), `TZ=UTC`, exit code 0), over
[`graph.py`](artifacts/32-relational-fe-graph/graph.py)'s per-viewer reading of the fixture. The private
implementation, projecting the same household from its own stores, gives the same result case by case,
and its reader returns the same nodes, edges, merges and obligation states as `graph.py` for all six
viewers (42 comparisons, 0 differences):

| Set | Cases | Checks | Leaks |
|---|---|---|---|
| Tuned | 33 / 42 | 86 / 104 | **0** |
| Held-out | 11 / 17 | 19 / 28 | **0** |

Privacy probes 6 / 6; the visibility property holds for every bundle.

The held-out results by check: lacks (privacy) 6/6, via 4/5, what 4/6, when 3/5, where 2/4, who 0/2.

The evaluation's own accounting lists 9 tuned cases as blocked by data the graph does not hold, and of
the remaining 33, 33 pass. The reasons it records: text bodies stay on the owner's device by design;
a note's words are read only at answer time; and a meeting's dated plans are not yet stored as
structured rows. This paper repeats that classification and does not re-derive it.

An earlier draft reported 32 / 41 tuned cases (84 / 102 checks); the tuned set has since gained one case,
which passes. The held-out figures and the leak count are unchanged.

Derived from the counts above (arithmetic only): 33/42 is 79% of tuned cases and 11/17 is 65% of
held-out cases.

### 7.3 The model-in-the-loop run: built, not done

The private implementation includes a harness that asks each case through a real assistant turn in a
sandbox, as its own viewer, scores the reply against the case's expectations in code (not against the
resolver, so the graph does not grade itself), and adds two judges as a secondary signal, with the
held-out set reported apart. Its offline tests pass. **The run itself was not done**: it needs a live
model host and a clock near the fixture's own time, and no result from it exists. This paper therefore
reports no accuracy with a model in the loop and no comparison of turns with the graph on and off.

### 7.4 What can and cannot be reproduced here

- **Reproducible from this repository:** every number in §7.2 (the resolver over the per-viewer reader
  and the fixture), and the kernel port against vectors regenerated from Fundamental's core
  (Appendix A).
- **Not reproducible from this repository:** the projection that builds the graph from a household's
  stores (fusion, extraction, linking), and the bill lens that computes an obligation's state. The
  fixture is the projection's output, and it carries the bill lens's readings per viewer
  (`obligation_readings`); `graph.py` returns a reading only for an obligation the viewer can see. The
  §6 tests of the projection's write-time rules (an edge with no source refused, a fenced source) run
  in the private implementation.

### 7.5 What the evidence supports

1. **Privacy generalises on this fixture.** Zero leaks on the 17 held-out questions, because visibility
   is decided by the subgraph, not by the resolver's phrasing rules. This is a property of one fixture
   and its six viewers (five people and a shared screen).
2. **Anchoring doesn't, yet.** Accuracy falls from 33/42 to 11/17 on questions written without the rules,
   and *who* questions (0 of 2 held-out) are the weakest.
3. **Unknown is an answer.** The suite includes cases that expect `unknown` (for example, where a person
   is now when there's no place event), and they are scored by code.
4. **No model is in these numbers.** Every figure in §7.2 comes from code alone.

The evidence doesn't support: that the design beats retrieval, that it improves live conversations, that
Fundamental's kernels improve the ranking, or that it generalises beyond the one fixture.

## 8. Limitations

1. **One fictional household of five.** All results are on one fixture. Real households differ in size,
   language and sources.
2. **The projection and the bill lens are not published.** The fixture is the projection's output,
   and obligation states are stored readings, not computed here (§7.4).
3. **Rule-based anchoring.** The held-out drop is its measure. Synonyms, possessives and pronouns are
   partly handled.
4. **Data held elsewhere by design.** Text bodies stay on the member's device, so text-derived facts
   reach the graph only as hooks and claims. Nine tuned cases are blocked on data the graph doesn't hold.
5. **Names without coordinates.** Places are names and aliases. "Near" isn't answerable.
6. **Heuristic extractors.** Edges are only as good as the hooks and linkers that produce them.
7. **No event fusion yet.** A calendar event and the plan proposal it came from are separate nodes;
   fusing them is designed, not built.
8. **The kernel port** is held to Fundamental's TypeScript by golden vectors, not by formal equivalence,
   and three of its kernels by property tests only.
9. **No model-in-the-loop result and no user study** (§7.3; caveat canon item 6).
10. **No retrieval baseline and no kernel ablation.** Both comparisons are argued, not measured.
11. **The held-out set is now public** (§7.1).
12. **Property tests cover a fixture.** No live deployment is evaluated by this paper.

## 9. Future work

- Run the model-in-the-loop harness, judge it, and publish the readout.
- Close the nine data-blocked tuned cases and write a fresh held-out set to replace the published one.
- Add a ranking ablation (kernels on and off) and a retrieval baseline over the same fixture.
- Fuse a calendar event with the proposal it came from.
- Publish the projection from raw records, and the bill lens, so the fixture can be rebuilt from items.

## 10. Conclusion

A provenance-carrying relational graph, read per viewer, answers household questions in code and says
why. On a fictional household it did not show any viewer something they couldn't see, including on 17
questions written without its rules. Its accuracy on those questions (11 of 17) is the open problem, and
so is the measurement with a model in the loop. Fundamental's part is methodological: it supplies the
present tense the ranking reads with and the ladder the answers are labelled by, and this work is not
evidence for or against its field model.

## Appendix A: Reproducibility

From the repository root, with no network and no model:

```bash
pnpm install --frozen-lockfile
pnpm --filter @fundamental-engine/core build
FE_DIST=packages/core/dist node docs/research/artifacts/32-relational-fe-graph/fe_golden/generate.mjs
python3 docs/research/artifacts/32-relational-fe-graph/test_fe_reading.py   # 17 passed
git diff --exit-code -I fe_commit docs/research/artifacts/32-relational-fe-graph/fe_golden/vectors.json
```

The last line confirms that the regenerated vectors equal the committed ones except for the recorded
core commit.

The 5W evaluation (§7.2), standard library only:

```bash
TZ=UTC python3 docs/research/artifacts/32-relational-fe-graph/test_situation.py
# 33/42 cases, 86/104 checks; privacy leaks: 0
# held-out: 11/17 cases, 19/28 checks, privacy leaks 0
```

## Conversion notes

Math is LaTeX-compatible. The paper has no figures; a figure of the visibility rule (an edge, its two
endpoints and its source rows, each checked per viewer) would be drawn at conversion time.
