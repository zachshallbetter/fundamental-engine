// Rebuild work per kind of change on the two-floor fixture, and the comparison with the reference.
import { writeFileSync } from 'node:fs';
import { createLevels } from './levels.mjs';
import { at, box, fixture } from './levels-fixture.mjs';
import { referenceCost } from './levels-reference.mjs';
import { environment } from './environment.mjs';

const down = { from: at('upper', 0, 0), to: at('lower', 0, 0) };
const up = { from: at('lower', 0, 0), to: at('upper', 0, 0) };
const changes = {
  'cold plan': () => {},
  'no change': () => {},
  'close drop': (w) => w.setOpen('drop', false),
  'reopen drop': (w) => w.setOpen('drop', true),
  'revise drop cost': (w) => w.reviseLink('drop', { cost: 2 }),
  'move drop entrance': (w) => w.reviseLink('drop', { from: at('upper', 2, 2) }),
  'change lower obstacles': (w) => w.setObstacles('lower', [box(5, 1, 1, 3)]),
  'change both floors': (w) => {
    w.setObstacles('lower', [box(5, 1, 1, 4)]);
    w.setObstacles('upper', [box(4, 0, 1, 3)]);
  },
};
const RUNS = 200;
const samples = Object.fromEntries(Object.keys(changes).map((k) => [k, []]));
const work = {};
for (let run = 0; run < RUNS; run++) {
  const w = createLevels(fixture());
  for (const [name, change] of Object.entries(changes)) {
    change(w);
    const sweeps = w.stats.sweeps;
    const t = performance.now();
    w.route(down);
    w.route(up);
    samples[name].push(performance.now() - t);
    work[name] = w.stats.sweeps - sweeps;
  }
}
const q = (xs, p) => Math.round([...xs].sort((a, b) => a - b)[Math.floor(p * (xs.length - 1))] * 1e4) / 1e4;
const comparison = [];
for (const [name, width] of [['down', 1], ['down', 2], ['down', 3], ['up', 1], ['up', 3]]) {
  const query = { ...(name === 'down' ? down : up), width };
  const r = createLevels(fixture()).route(query);
  comparison.push({ query: name, width, status: r.status, links: r.linkIds ?? [], cost: r.cost ?? -1, reference: referenceCost(fixture(), query) });
}
const report = {
  environment: environment(['levels.mjs', 'levels-fixture.mjs', 'levels-reference.mjs', 'measure-levels.mjs']),
  runs: RUNS,
  replanBothDirections: Object.fromEntries(
    Object.keys(changes).map((k) => [k, { sweeps: work[k], cellsPerSweep: 50, medianMs: q(samples[k], 0.5), p95Ms: q(samples[k], 0.95) }]),
  ),
  comparison,
};
writeFileSync(new URL('./results/levels.json', import.meta.url), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
