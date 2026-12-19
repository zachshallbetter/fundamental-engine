import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { readFileSync } from 'node:fs';
import { run } from './policy.mjs';
import { primary, success } from './scenario.mjs';
import { runAnnotated } from './fe-adapter.mjs';

const fixtures = [primary, success];
const comparisons = fixtures.map(requests => {
  const baseline = run(requests);
  const annotated = runAnnotated(requests);
  assert.deepEqual(annotated.trace, baseline);
  assert.ok(annotated.diagnostics.every(d => d.policyAgreement));
  return { baseline, annotated };
});

const iterations = 1000;
const baseline = () => { for (const requests of fixtures) run(requests); };
const adapter = () => { for (const requests of fixtures) runAnnotated(requests); };
for (let i = 0; i < 100; i++) { baseline(); adapter(); }
function time(fn) {
  const start = performance.now();
  for (let i = 0; i < iterations; i++) fn();
  return performance.now() - start;
}
const samples = Array.from({ length: 7 }, (_, i) => {
  if (i % 2 === 0) return { baselineMs: time(baseline), annotatedMs: time(adapter) };
  const annotatedMs = time(adapter), baselineMs = time(baseline);
  return { baselineMs, annotatedMs };
});
const median = xs => [...xs].sort((a,b) => a-b)[Math.floor(xs.length / 2)];
const report = {
  origin: 'synthetic', node: process.version, platform: process.platform, arch: process.arch,
  scope: 'shared policy reducer plus diagnostic annotation, not independent execution equivalence',
  samples, iterationsPerSample: iterations, attemptsPerIteration: primary.length + success.length,
  baselineMedianMs: median(samples.map(s => s.baselineMs)),
  annotatedMedianMs: median(samples.map(s => s.annotatedMs)),
  baselineSourceBytes: readFileSync(new URL('./policy.mjs', import.meta.url)).length,
  adapterSourceBytes: readFileSync(new URL('./fe-adapter.mjs', import.meta.url)).length,
  memory: 'not measured',
  humanOutcomes: 'not measured',
  comparativeAdmissibility: 'unresolved (#1307)',
  comparisons,
};
console.log(JSON.stringify(report, null, 2));
