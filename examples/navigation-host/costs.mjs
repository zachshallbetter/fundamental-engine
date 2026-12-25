// Weighted routing over a NavGrid's occupancy mask. NavGrid's own sweep counts steps and takes no
// cell costs, so this is host code: it reads `cols`, `rows` and `blocked` and never writes them.
//
// Costs are integers in thousandths of a step, so equal routes compare exactly equal. Entering a
// cell costs STEP + density x agents + exposure x level - attraction x level. The attraction
// discount is capped below STEP, so every step costs something and no sample can open a wall.

export const STEP = 1000;
/** Upper bound of each sample. density: agents in the cell. exposure, attraction: fraction 0..1. */
export const SAMPLE_MAX = Object.freeze({ density: 8, exposure: 1, attraction: 1 });
/** Upper bound of each weight, in thousandths of a step per unit of its sample. */
export const WEIGHT_MAX = Object.freeze({ density: 4000, exposure: 20000, attraction: 900 });
export const MAX_CELLS = 1 << 16;
const INFLUENCES = Object.keys(SAMPLE_MAX);

function validate(grid, goal, samples, weights) {
  const n = grid.cols * grid.rows;
  if (n > MAX_CELLS) throw new RangeError(`grid has ${n} cells; the bound is ${MAX_CELLS}`);
  if (!Number.isInteger(goal) || goal < 0 || goal >= n) throw new RangeError(`goal cell off the grid: ${goal}`);
  for (const [group, known] of [[samples, SAMPLE_MAX], [weights, WEIGHT_MAX]])
    for (const k of Object.keys(group)) if (!(k in known)) throw new TypeError(`unknown influence: ${k}`);
  for (const k of INFLUENCES) {
    const w = weights[k] ?? 0;
    if (!Number.isInteger(w) || w < 0 || w > WEIGHT_MAX[k])
      throw new RangeError(`weight ${k} must be an integer 0..${WEIGHT_MAX[k]}: ${w}`);
    const s = samples[k];
    if (s === undefined) continue;
    if (s.length !== n) throw new RangeError(`${k} needs ${n} samples, got ${s.length}`);
    for (let i = 0; i < n; i++)
      if (!(s[i] >= 0 && s[i] <= SAMPLE_MAX[k])) throw new RangeError(`${k}[${i}] must be 0..${SAMPLE_MAX[k]}: ${s[i]}`);
  }
}

/** What entering `cell` costs, by part. `attraction` is negative. */
function parts(samples, weights, cell) {
  const of = (k) => Math.round((weights[k] ?? 0) * (samples[k]?.[cell] ?? 0));
  return { base: STEP, density: of('density'), exposure: of('exposure'), attraction: 0 - of('attraction') };
}

/**
 * One Dijkstra sweep from the goal cell. Each open cell is settled once, so work is bounded by the
 * grid: at most `cells` expansions and `4 x cells + 1` queue pushes.
 */
export function costField(grid, goal, samples = {}, weights = {}) {
  validate(grid, goal, samples, weights);
  const { cols, rows, blocked } = grid;
  const n = cols * rows;
  const enter = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const p = parts(samples, weights, i);
    enter[i] = p.base + p.density + p.exposure + p.attraction;
  }
  const dist = new Float64Array(n).fill(-1);
  const settled = new Uint8Array(n);
  const work = { expanded: 0, pushed: 0 };
  const heap = []; // [dist, cell], smallest first; ties go to the lower cell index
  const less = (a, b) => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
  const push = (item) => {
    work.pushed++;
    let i = heap.push(item) - 1;
    for (let up = (i - 1) >> 1; i && less(item, heap[up]); i = up, up = (i - 1) >> 1) heap[i] = heap[up];
    heap[i] = item;
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop();
    if (heap.length) {
      let i = 0;
      for (let c = 1; c < heap.length; c = 2 * i + 1) {
        if (c + 1 < heap.length && less(heap[c + 1], heap[c])) c++;
        if (!less(heap[c], last)) break;
        heap[i] = heap[c];
        i = c;
      }
      heap[i] = last;
    }
    return top;
  };

  if (!blocked[goal]) {
    dist[goal] = 0;
    push([0, goal]);
  }
  while (heap.length) {
    const [d, at] = pop();
    if (settled[at]) continue;
    settled[at] = 1;
    work.expanded++;
    const next = d + enter[at];
    for (const nb of neighbours(cols, rows, at)) {
      if (blocked[nb] || settled[nb] || (dist[nb] >= 0 && dist[nb] <= next)) continue;
      dist[nb] = next;
      push([next, nb]);
    }
  }
  return { grid, goal, dist, enter, work };
}

/** West, east, north, south: the sweep order of NavGrid, and this file's route tie-break. */
function neighbours(cols, rows, at) {
  const x = at % cols;
  const y = (at / cols) | 0;
  const out = [];
  if (x > 0) out.push(at - 1);
  if (x < cols - 1) out.push(at + 1);
  if (y > 0) out.push(at - cols);
  if (y < rows - 1) out.push(at + cols);
  return out;
}

/** The cells from `start` to the goal, or null. Among equal next steps the first of W, E, N, S wins. */
export function routeFrom(field, start) {
  const { grid, goal, dist, enter } = field;
  if (!(dist[start] >= 0)) return null;
  const cells = [start];
  for (let at = start; at !== goal; ) {
    at = neighbours(grid.cols, grid.rows, at).find((nb) => dist[nb] >= 0 && dist[nb] + enter[nb] === dist[at]);
    cells.push(at);
  }
  return cells;
}

/** The parts of a route's cost. The start cell is not entered, so it is not charged. */
export function breakdown(cells, samples = {}, weights = {}) {
  const sum = { steps: cells.length - 1, base: 0, density: 0, exposure: 0, attraction: 0, total: 0 };
  for (const cell of cells.slice(1)) {
    for (const [k, v] of Object.entries(parts(samples, weights, cell))) {
      sum[k] += v;
      sum.total += v;
    }
  }
  return sum;
}

/**
 * Plan from `start` to `goal` and explain the choice against the routes forced through each of
 * `vias` (named waypoint cells). `revision` and `seed` are the caller's own and are echoed back.
 */
export function explainRoute(grid, { start, goal, vias = {}, samples = {}, weights = {}, revision = 0, seed = null }) {
  const toGoal = costField(grid, goal, samples, weights);
  const route = (cells) => (cells ? { cells, cost: breakdown(cells, samples, weights) } : null);
  const candidates = {};
  for (const [name, via] of Object.entries(vias)) {
    const first = routeFrom(costField(grid, via, samples, weights), start);
    const second = routeFrom(toGoal, via);
    candidates[name] = route(first && second ? [...first, ...second.slice(1)] : null);
  }
  const chosen = route(routeFrom(toGoal, start));
  return { status: chosen ? 'ok' : 'unreachable', revision, seed, chosen, candidates, work: toGoal.work };
}

/** Deterministic host-side fluctuation: `base` +/- `amount`, clamped to the sample's range. */
export function fluctuate(base, { seed, tick, amount, max }) {
  let a = (seed ^ Math.imul(tick + 1, 0x9e3779b9)) >>> 0;
  return Array.from(base, (v) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    const r = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    return Math.min(max, Math.max(0, v + (r * 2 - 1) * amount));
  });
}
