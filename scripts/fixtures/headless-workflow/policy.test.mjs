import { test } from 'node:test';
import assert from 'node:assert/strict';
import { advance, complete, initial, run, view } from './policy.mjs';
import { primary, req, success } from './scenario.mjs';

test('primary trace matches frozen denial and transition expectations', () => {
  const trace = run(primary);
  assert.deepEqual(trace.events.map(e => e.reason), ['allowed', 'allowed', 'allowed', 'wrong-scope', 'forbidden-actor', 'review-expired', 'allowed', 'allowed', 'allowed', 'allowed', 'revoked']);
  assert.deepEqual(trace.events.map(e => e.effect), [true, true, true, false, false, false, true, true, true, true, false]);
  assert.equal(trace.state.status, 'reviewed');
  assert.equal(trace.state.publisherGranted, false);
  assert.equal(trace.events.filter(e => e.state.status === 'published').length, 0);
  assert.deepEqual(run(primary), trace);
});
test('simulated publish is irreversible; recovery does not change published state', () => {
  const trace = run(success);
  assert.equal(trace.events[3].effect, true);
  assert.equal(trace.events[4].reason, 'irreversible');
  assert.equal(trace.events[4].effect, false);
  assert.equal(trace.state.status, 'published');
});
test('bad actor, stale revision, clock and precondition fail closed', () => {
  const state = initial();
  for (const [request, reason] of [[req('toString', 'edit', 1, 0), 'forbidden-actor'], [req('author', 'edit', 1, 1), 'stale-revision'], [req('author', 'edit', -1, 0), 'invalid-clock'], [req('publisher', 'publish', 1, 0), 'review-required'], [req('author', 'unknown', 1, 0), 'unknown-action']]) {
    const result = advance(state, request);
    assert.equal(result.reason, reason);
    assert.equal(result.effect, false);
    assert.equal(result.state.status, 'draft');
    assert.equal(result.state.revision, 0);
  }
});
test('recovery clears review; escalation grants nothing', () => {
  const reviewed = run(primary.slice(0, 3)).state;
  const recovered = advance(reviewed, req('author', 'recover', 4));
  assert.equal(recovered.state.review, null);
  assert.equal(recovered.state.status, 'draft');
  const escalated = advance(recovered.state, req('author', 'escalate', 5));
  assert.equal(escalated.effect, false);
  assert.equal(escalated.state.publisherGranted, recovered.state.publisherGranted);
  assert.equal(advance(escalated.state, req('agent', 'publish', 6)).reason, 'forbidden-actor');
});
test('agent view withholds private details and cannot modify source', () => {
  const reviewed = run(primary.slice(0, 3)).state;
  const projected = view(reviewed, 'agent');
  assert.deepEqual(projected, { scope: 'docs', revision: 1, status: 'reviewed' });
  projected.status = 'published';
  assert.equal(reviewed.status, 'reviewed');
  assert.equal(advance(reviewed, req('agent', 'publish', 4)).effect, false);
});
test('known trace count detects missing middle or trailing events', () => {
  const { events } = run(primary);
  assert.equal(complete(events, primary.length), true);
  assert.equal(complete(events.slice(0, -1), primary.length), false);
  assert.equal(complete(events.filter(e => e.sequence !== 3), primary.length), false);
});
