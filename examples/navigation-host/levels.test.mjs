import { test } from 'node:test';
import assert from 'node:assert/strict';
import { navFlowAt, navCellAt } from '@fundamental-engine/core';
import { createLevels } from './levels.mjs';
import { CELL, at, box, fixture } from './levels-fixture.mjs';
import { referenceCost } from './levels-reference.mjs';

const down = { from: at('upper', 0, 0), to: at('lower', 0, 0) };
const up = { from: at('lower', 0, 0), to: at('upper', 0, 0) };

test('returns the chosen link ids and local goals, one direction at a time', () => {
  const w = createLevels(fixture());
  const r = w.route(down);
  assert.equal(r.status, 'ok');
  assert.deepEqual(r.linkIds, ['drop']);
  assert.deepEqual(r.localGoals, [{ ...at('upper', 1, 1), link: 'drop' }, { ...down.to, link: null }]);
  assert.equal(r.cost, 2 + 1 + 2);
  // The hatch is one way, so the return takes the ramp: up over the lower wall, then round the upper one.
  const back = w.route(up);
  assert.deepEqual(back.linkIds, ['ramp-up']);
  assert.equal(back.cost, referenceCost(fixture(), up));
  assert.ok(back.cost > r.cost);
});

test('two goals in one cell each get their own point back', () => {
  const w = createLevels(fixture());
  const other = { ...down.to, x: down.to.x + 1 };
  w.route(down);
  assert.deepEqual(w.route({ ...down, to: other }).localGoals.at(-1), { ...other, link: null });
});

test('overlap in XY is not adjacency', () => {
  const w = createLevels({ ...fixture(), links: [] });
  const r = w.route({ from: at('upper', 2, 2), to: at('lower', 2, 2) });
  assert.deepEqual([r.status, r.reason], ['unreachable', 'no-path']);
  assert.equal(w.route({ from: at('upper', 2, 2), to: at('upper', 2, 2) }).cost, 0);
});

test('clearance limits pick the detour, then refuse', () => {
  const w = createLevels(fixture());
  assert.deepEqual(w.route({ ...down, width: 1 }).linkIds, ['drop']);
  assert.deepEqual(w.route({ ...down, width: 1.5 }).linkIds, ['ramp-down']);
  assert.deepEqual(w.route({ ...down, width: 2 }).linkIds, ['ramp-down']);
  assert.deepEqual(w.route({ ...down, width: 3 }), { status: 'unreachable', reason: 'no-path', revision: 1 });
  assert.throws(() => w.route({ ...down, width: 0 }), /width/);
});

test('close, reopen and revise: stale paths are rejected', () => {
  const w = createLevels(fixture());
  const first = w.route(down);
  assert.ok(w.legField(first, 0));
  w.setOpen('drop', false);
  assert.equal(w.isCurrent(first), false);
  assert.throws(() => w.legField(first, 0), /stale route/);
  const detour = w.route(down);
  assert.deepEqual(detour.linkIds, ['ramp-down']);
  w.setOpen('drop', true);
  assert.throws(() => w.legField(detour, 0), /stale route/);
  assert.deepEqual(w.route(down).linkIds, ['drop']);
  const revision = w.revision;
  w.setOpen('drop', true); // no change, no new revision
  assert.equal(w.revision, revision);
  w.reviseLink('drop', { cost: 40 });
  const revised = w.route(down);
  assert.deepEqual([revised.linkIds, w.revision], [['ramp-down'], revision + 1]);
  w.reviseLink('drop', { cost: 1 });
  assert.deepEqual(w.route(down).linkRevisions, [5]);
});

test('blocked is not unreachable', () => {
  const w = createLevels(fixture());
  w.setOpen('ramp-up', false);
  assert.deepEqual(w.route(up), { status: 'blocked', revision: 2, closedLinkIds: ['ramp-up'] });
  // Too wide for the only upward link: opening it would not help.
  assert.equal(w.route({ ...up, width: 3 }).status, 'unreachable');
  // Down still works: closing one direction says nothing about the other.
  assert.equal(w.route(down).status, 'ok');
  // A sealed goal is geometry, not a closed link.
  w.setOpen('ramp-up', true);
  w.setObstacles('upper', [box(1, 0, 1, 2), box(0, 1, 1, 1)]);
  assert.deepEqual([w.route(up).status, w.route(up).reason], ['unreachable', 'no-path']);
  assert.equal(w.route({ from: up.from, to: at('upper', 1, 0) }).reason, 'endpoint');
});

test('invalid links and unknown ids are refused', () => {
  const bad = (patch) => () => createLevels({ ...fixture(), links: [{ ...fixture().links[0], ...patch }] });
  assert.throws(bad({ cost: 0 }), /cost/);
  assert.throws(bad({ cost: 1.5 }), /cost/);
  assert.throws(bad({ clearance: NaN }), /clearance/);
  assert.throws(bad({ to: at('lower', 99, 0) }), /off floor/);
  assert.throws(bad({ to: at('roof', 0, 0) }), /unknown floor/);
  assert.throws(() => createLevels(fixture()).setOpen('nope', false), /unknown link/);
});

test('equal routes resolve by link id, not by declaration order', () => {
  const links = fixture().links;
  const twin = { ...links[0], id: 'aaa-hatch' };
  for (const order of [[links[0], twin], [twin, links[0]]])
    assert.deepEqual(createLevels({ ...fixture(), links: order }).route(down).linkIds, ['aaa-hatch']);
});

test('matches the cell-level reference graph for every pair of cells and link state', () => {
  const states = [{}, { drop: false }, { 'ramp-up': false }, { 'ramp-down': false, drop: false }];
  let ok = 0;
  let none = 0;
  for (const state of states) {
    for (const width of [1, 2]) {
      const spec = fixture();
      for (const l of spec.links) l.open = state[l.id] ?? true;
      const w = createLevels(spec);
      const cells = spec.floors.flatMap((f) => Array.from({ length: 50 }, (_, i) => at(f.id, i % 10, (i / 10) | 0)));
      for (const from of cells) {
        for (let i = 0; i < cells.length; i += 3) {
          const to = cells[i];
          const expected = referenceCost(spec, { from, to, width });
          const got = w.route({ from, to, width });
          assert.equal(got.status === 'ok' ? got.cost : -1, expected, `${JSON.stringify({ state, width, from, to })}`);
          expected < 0 ? none++ : ok++;
        }
      }
    }
  }
  assert.ok(ok > 1000 && none > 1000, `both outcomes exercised: ${ok} routed, ${none} refused`);
});

test('a host can walk the returned legs with navFlowAt', () => {
  const w = createLevels(fixture());
  const r = w.route(up);
  let here = up.from;
  r.localGoals.forEach((goal, leg) => {
    const g = w.legField(r, leg);
    let { x, y } = here;
    for (let i = 0; i < 200; i++) {
      const d = navFlowAt(g, x, y);
      if (!d.x && !d.y) break;
      x += d.x * CELL * 0.5;
      y += d.y * CELL * 0.5;
      assert.equal(g.blocked[navCellAt(g, x, y)], 0);
    }
    assert.equal(navCellAt(g, x, y), navCellAt(g, goal.x, goal.y), `arrived at leg ${leg}`);
    here = goal.link ? fixture().links.find((l) => l.id === goal.link).to : goal;
  });
  assert.equal(here.floor, 'upper');
});

test('each change rebuilds only what it invalidates', () => {
  const w = createLevels(fixture());
  w.route(down);
  w.route(up);
  const work = (change) => {
    change();
    const before = w.stats.sweeps;
    w.route(down);
    w.route(up);
    return w.stats.sweeps - before;
  };
  assert.equal(work(() => {}), 0, 'repeat queries come from the route cache');
  assert.equal(w.stats.routeHits, 2);
  assert.equal(work(() => w.setOpen('drop', false)), 0, 'closing a link sweeps nothing new');
  assert.equal(work(() => w.setOpen('drop', true)), 0);
  assert.equal(work(() => w.reviseLink('drop', { cost: 2 })), 0, 'a new link cost sweeps nothing');
  assert.equal(work(() => w.reviseLink('drop', { from: at('upper', 2, 2) })), 1, 'a moved entrance is one new local goal');
  const lowerOnly = work(() => w.setObstacles('lower', [box(5, 1, 1, 3)]));
  const both = work(() => {
    w.setObstacles('lower', [box(5, 1, 1, 4)]);
    w.setObstacles('upper', [box(4, 0, 1, 4)]);
  });
  assert.ok(lowerOnly > 0 && both > lowerOnly, `${lowerOnly} < ${both}`);
});
