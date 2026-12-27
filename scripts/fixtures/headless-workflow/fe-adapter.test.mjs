import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inspect, runAnnotated, agentView } from './fe-adapter.mjs';
import { initial, run } from './policy.mjs';
import { primary, success, req } from './scenario.mjs';

const reviewed = run(primary.slice(0, 3)).state;
const publish = req('publisher', 'publish', 4);

test('frozen traces retain every state, reason and effect under all projections', () => {
  for (const requests of [primary, success]) {
    for (const surface of ['operator', 'compact', 'agent']) {
      const annotated = runAnnotated(requests, surface);
      assert.deepEqual(annotated.trace, run(requests));
      assert.ok(annotated.diagnostics.every(d => d.policyAgreement), surface);
    }
  }
});

test('hidden but backend invocable is different from exposed and available', () => {
  const full = inspect(reviewed, publish, 'operator');
  const hidden = inspect(reviewed, publish, 'compact');
  assert.equal(full.opportunity.available, true);
  assert.equal(hidden.opportunity.available, false);
  assert.equal(hidden.backendInvocable, true);
  assert.equal(hidden.opportunity.permitted, true);
  assert.equal(hidden.opportunity.exposed, false);
  assert.equal(hidden.projection.surface.operations.find(o => o.operation === 'publish').exposure, 'hidden');
  assert.equal(runAnnotated(success, 'compact').trace.state.status, 'published');
});

test('wrong scope and revoked grants never confer permission', () => {
  for (const [state, request] of [[reviewed, { ...publish, scope: 'production' }], [{ ...reviewed, publisherGranted: false }, publish]]) {
    const d = inspect(state, request);
    assert.equal(d.opportunity.capable, true);
    assert.equal(d.opportunity.permitted, false);
    assert.equal(d.backendInvocable, false);
    assert.deepEqual(d.projection.surface.effectiveAuthority, []);
  }
});

test('expired review is enabled-state failure, not missing permission', () => {
  const d = inspect(reviewed, req('publisher', 'publish', 13));
  assert.equal(d.opportunity.permitted, true);
  assert.equal(d.opportunity.enabled, false);
  assert.equal(d.backendInvocable, false);
});

test('fabricated authority display is flagged, not converted to permission', () => {
  const d = inspect(reviewed, req('agent', 'publish', 4), 'operator', [], ['publish']);
  assert.ok(d.projection.anomalies.some(a => a.code === 'authority-overstated' && a.subject === 'publish'));
  assert.equal(d.opportunity.permitted, false);
  assert.equal(d.backendInvocable, false);
  assert.deepEqual(d.projection.surface.effectiveAuthority, []);
});

test('agent view contains no private state, grants, evidence or history', () => {
  const d = inspect(reviewed, req('agent', 'publish', 4), 'agent', ['edit', 'submit', 'review']);
  assert.deepEqual(d.projection.surface.observedState, { revision: 1, statusCode: 2 });
  assert.deepEqual(d.projection.surface.accessibleEvidence, []);
  assert.deepEqual(d.projection.surface.effectiveAuthority, []);
  assert.deepEqual(agentView(reviewed), { scope: 'docs', revision: 1, status: 'reviewed' });
  assert.equal(d.backendInvocable, false);
});

test('stale revision, invalid time, unknown operation and unknown actor cannot invoke', () => {
  for (const request of [req('publisher', 'publish', 4, 0), req('publisher', 'publish', 2), req('publisher', 'unknown', 4), req('toString', 'publish', 4)]) {
    assert.equal(inspect(reviewed, request).backendInvocable, false);
  }
});

test('latent escalation is allowed without an effect; publish is not reversible', () => {
  const requests = [req('author', 'escalate', 1, 0)];
  const d = runAnnotated(requests);
  assert.equal(d.diagnostics[0].backendInvocable, true);
  assert.equal(d.trace.events[0].effect, false);
  assert.deepEqual(d.trace.state, { ...initial(), time: 1 });
  assert.equal(inspect(reviewed, publish).opportunity.reversible, false);
  assert.deepEqual(inspect(reviewed, publish).opportunity.recoveryPaths, []);
});
