// Per-agent recomputation against shared goal fields at 12, 60, 150 and 300 agents.
// Run with --expose-gc. Times are wall clock on whatever else this machine is doing, so read them
// with the recorded load and compare the two strategies within one run.
import { writeFileSync } from 'node:fs';
import { COLS, ROWS, createScenario } from './scale.mjs';
import { environment } from './environment.mjs';

const TICKS = 120;
const TRIALS = 7;
const AGENTS = [12, 60, 150, 300];
const SOURCES = ['scale.mjs', 'goal-fields.mjs', 'levels-fixture.mjs', 'measure-scale.mjs'];
const before = environment(SOURCES);

const q = (xs, p) => [...xs].sort((a, b) => a - b)[Math.round(p * (xs.length - 1))];
const round = (n) => Math.round(n * 1000) / 1000;
const settle = () => {
  globalThis.gc();
  globalThis.gc();
  return process.memoryUsage();
};

function once(config) {
  const s = createScenario({ ...config, ticks: TICKS });
  const routing = [];
  const collision = [];
  for (let t = 0; t < TICKS; t++) {
    const r = s.step();
    routing.push(r.routing);
    collision.push(r.collision);
  }
  const held = settle().arrayBuffers;
  const stats = s.cache ? { ...s.cache.stats, entries: s.cache.size } : null;
  s.cache?.clear();
  const retained = held - settle().arrayBuffers;
  const sweeps = s.sweeps;
  s.dispose();
  return { routing, collision, stats, sweeps, retained };
}

/** Both strategies, alternating which goes first; the first trial of each is warm-up and dropped. */
function compare(config) {
  const runs = { 'per-agent': [], shared: [] };
  for (let trial = 0; trial < TRIALS; trial++) {
    const order = trial % 2 ? ['shared', 'per-agent'] : ['per-agent', 'shared'];
    for (const strategy of order) {
      const run = once({ ...config, strategy });
      if (trial) runs[strategy].push(run);
    }
  }
  const summary = (strategy) => {
    const list = runs[strategy];
    const routing = list.flatMap((r) => r.routing);
    const medians = list.map((r) => q(r.routing, 0.5));
    const { sweeps, stats, retained } = list[0];
    const cells = COLS * ROWS;
    return {
      routingMedianMs: round(q(routing, 0.5)),
      routingP95Ms: round(q(routing, 0.95)),
      trialMedianRangeMs: [round(Math.min(...medians)), round(Math.max(...medians))],
      routingTotalMs: round(q(list.map((r) => r.routing.reduce((a, b) => a + b, 0)), 0.5)),
      collisionMedianMs: round(q(list.flatMap((r) => r.collision), 0.5)),
      sweeps,
      // Counted, not sampled: navFlowField takes one Int32Array queue per sweep, and each cached
      // field takes one Int32Array of distances.
      typedArrayBytesAllocated: (sweeps + (stats ? stats.misses : 0)) * cells * 4,
      retainedCacheBytes: retained,
      cache: stats,
    };
  };
  const perAgent = summary('per-agent');
  const shared = summary('shared');
  return { ...config, perAgent, shared, totalSpeedup: round(perAgent.routingTotalMs / shared.routingTotalMs) };
}

const matrix = [];
for (const agents of AGENTS)
  for (const mode of ['one', 'several', 'changing', 'unique'])
    for (const placement of ['clustered', 'dispersed']) matrix.push(compare({ agents, mode, placement }));

const crossover = [];
for (const agents of AGENTS)
  for (const distinct of [...new Set([1, 4, 12, 60, 150, 300].filter((k) => k <= agents))])
    crossover.push(compare({ agents, mode: 'churn', distinct, placement: 'dispersed' }));

const cycles = [];
for (let i = 0; i < 30; i++) {
  const s = createScenario({ agents: 300, mode: 'unique', placement: 'dispersed', strategy: 'shared' });
  for (let t = 0; t < 10; t++) s.step();
  s.dispose();
  const m = settle();
  cycles.push({ arrayBuffers: m.arrayBuffers, heapUsed: m.heapUsed });
}

const report = {
  environment: { ...before, loadavgAfter: environment().loadavg },
  surface: { cols: COLS, rows: ROWS },
  ticksPerTrial: TICKS,
  trialsMeasured: TRIALS - 1,
  matrix,
  crossover,
  setupTeardown: { cycles: cycles.length, first: cycles[0], last: cycles.at(-1), maxArrayBuffers: Math.max(...cycles.map((c) => c.arrayBuffers)) },
};
writeFileSync(new URL('./results/scale.json', import.meta.url), `${JSON.stringify(report, null, 1)}\n`);

const line = (r) =>
  [r.agents, r.mode, r.distinct ?? '', r.placement, r.perAgent.routingMedianMs, r.perAgent.routingP95Ms, r.shared.routingMedianMs, r.shared.routingP95Ms, r.totalSpeedup, r.shared.collisionMedianMs, r.shared.sweeps, r.shared.cache.hits, r.shared.cache.invalidations, r.shared.cache.evictions, r.shared.retainedCacheBytes].join(' | ');
console.log(report.environment);
console.log('agents | mode | distinct | placement | per med | per p95 | shared med | shared p95 | speedup | collide med | sweeps | hits | inval | evict | retained');
for (const r of [...matrix, ...crossover]) console.log(line(r));
console.log(report.setupTeardown);
