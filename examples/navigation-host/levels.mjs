// Flat NavGrid floors joined by directed links. The host declares every link; two floors that
// overlap in XY are never adjacent on their own. NavGrid sweeps the floors, this file searches the
// small graph between link endpoints, and the host still owns occupancy and movement.
import { navCellAt, navFlowField, navGrid } from '@fundamental-engine/core';

const positive = (n) => Number.isFinite(n) && n > 0;

/** Order two candidates by cost, then fewer links, then link ids, so ties never depend on input order. */
function before(a, b) {
  if (a.cost !== b.cost) return a.cost < b.cost;
  if (a.ids.length !== b.ids.length) return a.ids.length < b.ids.length;
  for (let i = 0; i < a.ids.length; i++) if (a.ids[i] !== b.ids[i]) return a.ids[i] < b.ids[i];
  return false;
}

/**
 * @param floors `{ id, width, height, cell, obstacles }`
 * @param links  `{ id, from: {floor,x,y}, to: {floor,x,y}, cost, clearance, open }`, one direction each.
 *               `cost` is in cell steps; `clearance` is the widest agent the link admits, in cells.
 */
export function createLevels({ floors, links }) {
  const floorMap = new Map();
  const linkMap = new Map();
  const fields = new Map(); // `floor|floorRevision|goalCell` -> NavGrid with a filled distance field
  const routes = new Map(); // `floor|cell|floor|x|y|width` -> route, cleared on any topology change
  const stats = { sweeps: 0, fieldHits: 0, routeHits: 0, searches: 0 };
  let revision = 1;

  const floorOf = (id) => {
    const f = floorMap.get(id);
    if (!f) throw new Error(`unknown floor: ${id}`);
    return f;
  };

  const build = ({ width, height, cell, obstacles = [] }) => navGrid(width, height, obstacles, cell);

  function checkLink(l) {
    floorOf(l.from.floor);
    floorOf(l.to.floor);
    for (const end of [l.from, l.to])
      if (navCellAt(floorOf(end.floor).grid, end.x, end.y) < 0) throw new Error(`link ${l.id}: endpoint off floor ${end.floor}`);
    if (!Number.isInteger(l.cost) || l.cost < 1) throw new Error(`link ${l.id}: cost must be a positive integer of steps`);
    if (!positive(l.clearance)) throw new Error(`link ${l.id}: clearance must be positive`);
    if (typeof l.open !== 'boolean') throw new Error(`link ${l.id}: open must be a boolean`);
    return l;
  }

  for (const f of floors) {
    if (floorMap.has(f.id)) throw new Error(`duplicate floor: ${f.id}`);
    floorMap.set(f.id, { ...f, grid: build(f), revision: 1 });
  }
  for (const l of links) {
    if (linkMap.has(l.id)) throw new Error(`duplicate link: ${l.id}`);
    linkMap.set(l.id, checkLink({ open: true, ...l, revision: 1 }));
  }

  function changed() {
    revision++;
    routes.clear();
  }

  /** The goal field for one floor and one local goal. Only a change to that floor's obstacles drops it. */
  function field(floorId, point) {
    const f = floorOf(floorId);
    const goalCell = navCellAt(f.grid, point.x, point.y);
    const key = `${floorId}|${f.revision}|${goalCell}`;
    let g = fields.get(key);
    if (g) stats.fieldHits++;
    else {
      // Share the occupancy mask; each goal needs its own distances.
      g = navFlowField({ ...f.grid, dist: new Int32Array(f.grid.dist.length), goal: -1 }, point.x, point.y);
      stats.sweeps++;
      fields.set(key, g);
    }
    return g;
  }

  /** Steps between two points of one floor, or -1. */
  function walk(a, b) {
    const g = field(a.floor, b);
    const at = navCellAt(g, a.x, a.y);
    return at < 0 ? -1 : g.dist[at];
  }

  /** Dijkstra over "arrived through link L" states. Link counts are small, so a linear scan is enough. */
  function search(from, to, usable) {
    stats.searches++;
    const open = [{ cost: 0, ids: [], at: from }];
    const done = new Set();
    while (open.length) {
      let best = 0;
      for (let i = 1; i < open.length; i++) if (before(open[i], open[best])) best = i;
      const node = open.splice(best, 1)[0];
      if (node.goal) return node;
      const state = node.ids.at(-1) ?? null;
      if (done.has(state)) continue;
      done.add(state);
      if (node.at.floor === to.floor) {
        const d = walk(node.at, to);
        if (d >= 0) open.push({ cost: node.cost + d, ids: node.ids, goal: true });
      }
      for (const l of linkMap.values()) {
        if (done.has(l.id) || l.from.floor !== node.at.floor || !usable(l)) continue;
        // A link that lands inside geometry is unusable.
        const landing = floorOf(l.to.floor).grid;
        if (landing.blocked[navCellAt(landing, l.to.x, l.to.y)]) continue;
        const d = walk(node.at, l.from);
        if (d >= 0) open.push({ cost: node.cost + d + l.cost, ids: [...node.ids, l.id], at: l.to });
      }
    }
    return null;
  }

  /**
   * Route an agent `width` cells wide. `ok` returns the link ids in order and one local goal per leg;
   * `blocked` means only closed links stand in the way; `unreachable` means opening every link would
   * not help (direction, clearance, geometry or an endpoint inside an obstacle).
   */
  function route({ from, to, width = 1 }) {
    if (!positive(width)) throw new Error('width must be positive');
    const a = navCellAt(floorOf(from.floor).grid, from.x, from.y);
    const b = navCellAt(floorOf(to.floor).grid, to.x, to.y);
    // The goal is keyed by point, not cell: the route hands `to` back as its last local goal.
    const key = `${from.floor}|${a}|${to.floor}|${to.x}|${to.y}|${width}`;
    const cached = routes.get(key);
    if (cached) {
      stats.routeHits++;
      return cached;
    }
    let result;
    const solid = (floorId, at) => at < 0 || floorOf(floorId).grid.blocked[at] === 1;
    if (solid(from.floor, a) || solid(to.floor, b)) {
      result = { status: 'unreachable', reason: 'endpoint', revision };
    } else {
      const found = search(from, to, (l) => l.open && l.clearance >= width);
      if (found) {
        const used = found.ids.map((id) => linkMap.get(id));
        result = {
          status: 'ok',
          revision,
          cost: found.cost,
          linkIds: found.ids,
          linkRevisions: used.map((l) => l.revision),
          localGoals: [...used.map((l) => ({ ...l.from, link: l.id })), { ...to, link: null }],
        };
      } else {
        const ifOpen = search(from, to, (l) => l.clearance >= width);
        result = ifOpen
          ? { status: 'blocked', revision, closedLinkIds: ifOpen.ids.filter((id) => !linkMap.get(id).open) }
          : { status: 'unreachable', reason: 'no-path', revision };
      }
    }
    routes.set(key, Object.freeze(result));
    return result;
  }

  /** A route is current only while nothing in the topology has changed since it was planned. */
  const isCurrent = (r) => r.revision === revision;

  return {
    get revision() {
      return revision;
    },
    stats,
    route,
    isCurrent,
    /** The NavGrid to steer by on leg `leg` of a route. Throws rather than steer by a stale path. */
    legField(r, leg) {
      if (!isCurrent(r)) throw new Error(`stale route: planned at revision ${r.revision}, now ${revision}`);
      if (r.status !== 'ok' || !r.localGoals[leg]) throw new Error('route has no such leg');
      return field(r.localGoals[leg].floor, r.localGoals[leg]);
    },
    setOpen(id, open) {
      this.reviseLink(id, { open });
    },
    reviseLink(id, patch) {
      const l = linkMap.get(id);
      if (!l) throw new Error(`unknown link: ${id}`);
      const next = checkLink({ ...l, ...patch, id, revision: l.revision + 1 });
      if (JSON.stringify({ ...next, revision: 0 }) === JSON.stringify({ ...l, revision: 0 })) return;
      linkMap.set(id, next);
      changed();
    },
    setObstacles(floorId, obstacles) {
      const f = floorOf(floorId);
      f.obstacles = obstacles;
      f.grid = build(f);
      f.revision++;
      for (const key of fields.keys()) if (key.startsWith(`${floorId}|`)) fields.delete(key);
      changed();
    },
  };
}
