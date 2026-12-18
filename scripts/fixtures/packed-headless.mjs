// Executed in an isolated npm consumer, importing only the installed package.
import assert from 'node:assert/strict';
import { createField, headlessHost, seededRng } from '@fundamental-engine/core';
import pkg from '@fundamental-engine/core/package.json' with { type: 'json' };

assert.equal(typeof globalThis.document, 'undefined');
assert.equal(typeof globalThis.window, 'undefined');
const host = headlessHost({ width: 1000, height: 700 });
const field = createField(undefined, { host, render: 'none', density: 0.2, rng: seededRng(17) });
let reports = 0;
let position = { x: 120, y: 120 };
const distance = () => Math.hypot(position.x - 500, position.y - 350);
try {
  const channel = field.addField('moisture', x => 1 - x / 1000);
  assert.equal(field.sampleField('moisture', 250, 300), 0.75);
  assert.equal(field.sampleField('missing', 250, 300), 0);
  channel.set(() => 0.5);
  assert.equal(field.sampleField('moisture', 250, 300), 0.5);
  channel.remove();
  assert.equal(field.sampleField('moisture', 250, 300), 0);

  field.addBody({
    tokens: ['attract'], strength: 6, range: 900,
    rect: () => ({ left: 460, top: 310, width: 80, height: 80 }),
  });
  const agent = field.addAgent({
    x: 120, y: 120, mass: 1, maxSpeed: 6,
    report: p => { reports++; position = { x: p.x, y: p.y }; },
  });
  const before = distance();
  for (let i = 0; i < 120; i++) host.tick();
  assert.ok(reports > 0, 'agent callback must execute');
  assert.ok(Number.isFinite(distance()) && distance() < before, 'agent must move toward attraction');
  agent.remove();
  const removedAt = reports;
  host.tick();
  assert.equal(reports, removedAt, 'removed agent must not report');
  // Leave another active agent attached so the destroy assertion is non-vacuous.
  field.addAgent({ x: 120, y: 120, mass: 1, maxSpeed: 6, report: () => { reports++; } });
  host.tick();
  assert.ok(reports > removedAt, 'second agent must report before destruction');
} finally {
  field.destroy();
}
const destroyedAt = reports;
host.tick();
assert.equal(reports, destroyedAt, 'destroyed field must not report');
console.log(JSON.stringify({ package: pkg.name, version: pkg.version, checks: ['channel', 'missing-channel', 'changed-input', 'removed-channel', 'agent-motion', 'agent-removal', 'destroy'], verdict: 'passed' }));
