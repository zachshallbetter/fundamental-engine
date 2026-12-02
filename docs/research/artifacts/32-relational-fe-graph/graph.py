#!/usr/bin/env python3
"""The relational FE graph's per-viewer reading (Paper 32, §6), over the fixture in household.json.

The fixture holds the graph itself: nodes with their per-source rows, edges with their provenance, the merges,
the people, and the fences. This module decides what one viewer may see, at read time, and nothing it returns
is stored:

  visible_nodes   a node is the viewer's when any of its sources is; its label and attrs are merged from only
                  the sources they may see (its own record first).
  visible_edges   both ends visible, every provenance row visible, and on a kid's view or a shared screen no
                  edge between two other people. An edge with no provenance is never shown.
  same_as         the private records merged into a node, told only to the merged record's owner.
  obligation_state  an obligation's state (open or paid) as this viewer's bill records give it. The bill lens
                  that computes it is not part of this release: the fixture carries its readings per viewer,
                  and this returns them only for an obligation the viewer can see.

Standard library only. Pure: no store, no network, no clock.
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Iterable

EDGE_STATES = ("verified", "accepted")
FIXTURE = Path(__file__).resolve().parent / "household.json"


def audience_visible(audience: str | None, person: str | None, role: str | None, *, owner: str | None = None) -> bool:
    """Whether a person with a role may see a row with this audience and owner. No person and no role: an internal
    reader, which sees everything. A shared screen reads with no person and the role "household"."""
    if person is None and role is None:
        return True
    aud = audience or "admins"
    pid = str(person or "").lower()
    if owner and pid and str(owner).lower() == pid:
        return True
    if aud == "household":
        return True
    if aud == "adults":
        return role in ("admin", "adult")
    if aud == "admins":
        return role == "admin"
    if aud == "private":
        return bool(owner) and str(owner).lower() == pid
    try:
        return pid in json.loads(aud)
    except ValueError:
        return False


class Graph:
    def __init__(self, path: Path | str = FIXTURE) -> None:
        d = json.loads(Path(path).read_text())
        self.zone, self.now = d["zone"], d["now"]
        self.people = {p["id"]: p for p in d["people"]}
        self.fences = d["fences"]
        self.carried: dict[str, list[dict[str, Any]]] = {}
        for c in d["carried"]:
            self.carried.setdefault(c["item"], []).append(c)
        self.nodes = d["nodes"]
        self.ids = {n["id"] for n in self.nodes}
        self.edges = d["edges"]
        self.merges = d["merges"]
        self.readings = d["obligation_readings"]

    # ── fences: they only ever narrow what an audience allows ────────────────────────────────────────
    def _fence_admits(self, f: dict[str, Any], viewer: str | None, role: str | None, subject: str | None) -> bool:
        if f["owner"] and viewer and f["owner"] == viewer:
            return True
        if f["audience"] != "subject":
            return audience_visible(f["audience"], viewer, role, owner=f["owner"])
        # health: the person it's about; a child's parents; an adult's fellow adults; nobody named: adults
        if not subject:
            return role in ("admin", "adult")
        if viewer == subject:
            return True
        who = self.people.get(subject) or {}
        if who.get("role") == "kid":
            return viewer in (who.get("parents") or [])
        return role in ("admin", "adult")

    def admits(self, viewer: str | None, role: str | None, owner: str | None = None, *, classes: Iterable[str] = (),
               entities: Iterable[str] = (), subject: str | None = None, item: str | None = None) -> bool:
        """Whether every fence a row touches (by class, by entity, or carried by its item) lets the viewer through.
        The row's owner is always let through."""
        if viewer is None and role is None:
            return True
        if owner and viewer and str(owner).lower() == str(viewer).lower():
            return True
        classes, entities = set(classes), set(entities)
        touched = [f for f in self.fences if (f["kind"] == "class" and f["subject"] in classes)
                   or (f["kind"] == "entity" and f["subject"] in entities)]
        carried_subject = None
        if item:
            have = {f["id"] for f in touched}
            rows = self.carried.get(str(item), [])
            carried_subject = next((r["subject"] for r in rows if r["subject"]), None)
            touched += [f for f in self.fences if f["id"] in {r["fence"] for r in rows} - have]
        if not touched:
            return True
        subj = subject if subject is not None else carried_subject
        return all(self._fence_admits(f, viewer, role, subj) for f in touched)

    # ── nodes ────────────────────────────────────────────────────────────────────────────────────────
    def _source_ok(self, s: dict[str, Any], viewer: str | None, role: str | None) -> bool:
        who = None if role == "household" else viewer
        if not audience_visible(s["audience"], who, role, owner=s["owner"]):
            return False
        if s.get("fence_item"):
            return self.admits(who, role, s["owner"], item=s["fence_item"])
        return True

    @staticmethod
    def _merge_attrs(parts: list[dict[str, Any]]) -> dict[str, Any]:
        """A list is the union of the lists; anything else is its first source's value."""
        out: dict[str, Any] = {}
        for a in parts:
            for k, v in a.items():
                if k not in out:
                    out[k] = v
                elif isinstance(out[k], list) and isinstance(v, list):
                    both = out[k] + [x for x in v if x not in out[k]]
                    out[k] = sorted(both) if all(isinstance(x, str) for x in both) else both
        return out

    def visible_nodes(self, viewer: str | None, role: str | None, path: Any = None) -> dict[str, dict[str, Any]]:
        out = {}
        for n in self.nodes:
            seen = [s for s in n["sources"] if self._source_ok(s, viewer, role)]
            if seen:
                head = seen[0]
                out[n["id"]] = {"id": n["id"], "kind": n["kind"], "owner": head["owner"], "audience": head["audience"],
                                "label": next((s["label"] for s in seen if s["label"]), ""),
                                "attrs": self._merge_attrs([s["attrs"] for s in seen]), "src": head["source"],
                                "fence_item": head["fence_item"]}
        return out

    # ── edges ────────────────────────────────────────────────────────────────────────────────────────
    def _prov_ok(self, p: dict[str, Any], who: str | None, role: str | None, seen: dict[str, Any]) -> bool:
        """One provenance row: its audience; an item's row only when that item's node is visible (or, for an item
        that isn't a node, when its fences admit); a world claim's fences by class, entity and subject."""
        if not audience_visible(p["audience"], who, role, owner=p["owner"]):
            return False
        if p.get("item"):
            if p["item"] in self.ids:
                if p["item"] not in seen:
                    return False
            elif not self.admits(who, role, p["owner"], item=p["item"]):
                return False
        if p.get("fence"):
            f = json.loads(p["fence"])
            if not self.admits(who, role, p["owner"], classes=f.get("classes") or (), entities=f.get("entities") or (),
                               subject=f.get("subject")):
                return False
        return True

    def visible_edges(self, viewer: str | None, role: str | None, path: Any = None, *, a: str | None = None,
                      b: str | None = None, types: Iterable[str] | None = None,
                      states: Iterable[str] = EDGE_STATES) -> list[dict[str, Any]]:
        seen = self.visible_nodes(viewer, role)
        who = None if role == "household" else viewer
        want_t, want_s = set(types or ()), set(states)
        out = []
        for e in self.edges:
            if (a and e["a"] != a) or (b and e["b"] != b):
                continue
            if e["state"] not in want_s or (want_t and e["type"] not in want_t):
                continue
            if e["a"] not in seen or e["b"] not in seen:
                continue
            if role in ("kid", "household") and seen[e["a"]]["kind"] == seen[e["b"]]["kind"] == "person" \
                    and who not in (e["a"], e["b"]):
                continue
            if not e["prov"] or not all(self._prov_ok(p, who, role, seen) for p in e["prov"]):
                continue
            out.append(json.loads(json.dumps(e)))   # a copy: callers may annotate it
        return out

    # ── merges and obligations ───────────────────────────────────────────────────────────────────────
    def same_as(self, viewer: str | None, role: str | None, node_id: str | None = None,
                path: Any = None) -> list[dict[str, Any]]:
        seen = self.visible_nodes(viewer, role)
        who = None if role == "household" else viewer
        return [dict(m) for m in self.merges if (not node_id or m["node_id"] == node_id) and m["node_id"] in seen
                and audience_visible(m["audience"], who, role, owner=m["owner"])]

    def obligation_state(self, viewer: str | None, role: str | None, node_id: str, path: Any = None) -> dict | None:
        if node_id not in self.visible_nodes(viewer, role):
            return None
        return (self.readings.get(str(viewer)) or {}).get(node_id)
