// Goal fields shared between agents, keyed by surface, topology revision, costs and goal cell.
// A new topology revision drops every field of that surface; the least recently used field goes when
// the cache is full.
import { navFlowField } from '@fundamental-engine/core';

/** The unit-cost field for one goal cell, sharing the surface's occupancy mask. */
export function stepField(grid, goalCell, dist = new Int32Array(grid.dist.length)) {
  const x = ((goalCell % grid.cols) + 0.5) * grid.cell;
  const y = (((goalCell / grid.cols) | 0) + 0.5) * grid.cell;
  return navFlowField({ ...grid, dist, goal: -1 }, x, y);
}

export function createGoalFields({ capacity = 512 } = {}) {
  if (!Number.isInteger(capacity) || capacity < 1) throw new RangeError('capacity must be a positive integer');
  const entries = new Map(); // key -> { surface, field }
  const revisions = new Map(); // surface -> the topology revision its fields were built on
  const stats = { hits: 0, misses: 0, invalidations: 0, evictions: 0 };
  return {
    stats,
    get size() {
      return entries.size;
    },
    /** `costs` names the cost input ('steps' for unit cost); `build` makes the field on a miss. */
    get({ surface, revision, costs, goal }, build) {
      if (revisions.get(surface) !== revision) {
        for (const [key, e] of entries) {
          if (e.surface !== surface) continue;
          entries.delete(key);
          stats.invalidations++;
        }
        revisions.set(surface, revision);
      }
      const key = `${surface}|${revision}|${costs}|${goal}`;
      const hit = entries.get(key);
      if (hit) {
        stats.hits++;
        entries.delete(key); // re-insert so iteration order stays oldest first
        entries.set(key, hit);
        return hit.field;
      }
      stats.misses++;
      const field = build();
      entries.set(key, { surface, field });
      if (entries.size > capacity) {
        entries.delete(entries.keys().next().value);
        stats.evictions++;
      }
      return field;
    },
    clear() {
      entries.clear();
      revisions.clear();
    },
  };
}
