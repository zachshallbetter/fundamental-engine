// D2 experimental adapter. Internal source imports are deliberate: no stable API is promoted.
import { createWorldEnvelope } from '../../../packages/core/src/world/envelope.ts';
import { evaluateOpportunity } from '../../../packages/core/src/world/opportunity/opportunity.ts';
import { project, toOpportunityProjection } from '../../../packages/core/src/world/projection/projection.ts';
import { actions, advance, initial, view } from './policy.mjs';

const envelope = createWorldEnvelope('d2-release-fixture');
const actorFor = { edit: 'author', submit: 'author', review: 'reviewer', publish: 'publisher', recover: 'author', revoke: 'admin', escalate: 'author' };
const operations = actions.map(id => ({
  id, reversible: false, recoveryPaths: ['submit', 'review'].includes(id) ? ['recover'] : [],
}));
const statusCodes = { draft: 0, submitted: 1, reviewed: 2, published: 3 };
const actorNames = ['author', 'reviewer', 'publisher', 'admin', 'agent'];

// These mappings are deliberately visible adapter-owned logic, not an independent policy
// implementation. The reducer below retains exclusive authority over all effects.
function enabled(state, request, operation) {
  if (!Number.isSafeInteger(request.time) || request.time < state.time || request.revision !== state.revision) return false;
  if (operation === 'revoke' || operation === 'escalate') return true;
  if (state.status === 'published') return false;
  switch (operation) {
    case 'edit': case 'submit': return state.status === 'draft';
    case 'review': return state.status === 'submitted';
    case 'recover': return state.status !== 'draft';
    case 'publish': return state.status === 'reviewed' && state.review?.revision === state.revision && request.time < state.review.expires;
    default: return false;
  }
}

function authorityFor(state, request) {
  if (request.scope !== state.scope) return [];
  return actions.filter(operation => actorFor[operation] === request.actor &&
    (operation !== 'publish' || state.publisherGranted)).map(operation => ({
      operation, scope: state.scope, authoritySource: 'fixture-role:' + request.actor,
    }));
}

export function inspect(state, request, surfaceId = 'operator', history = [], presentedOverride) {
  if (!['operator', 'compact', 'agent'].includes(surfaceId)) throw new Error('unknown diagnostic surface');
  // Capability means the synthetic endpoint can accept an invocation, not permission to perform it.
  const capabilities = actorNames.includes(request.actor) ? [...actions] : [];
  const authority = authorityFor(state, request);
  const enabledOps = actions.filter(operation => enabled(state, request, operation));
  // No independent reachability solver: immediate enabled transitions only.
  const reachableOutcomes = [...enabledOps];
  const metrics = {
    revision: state.revision, statusCode: statusCodes[state.status], time: state.time,
    reviewExpiresAt: state.review?.expires ?? -1, publisherGranted: Number(state.publisherGranted),
  };
  const exposed = surfaceId === 'agent' ? [] :
    surfaceId === 'compact' ? actions.filter(operation => operation !== 'publish') : [...actions];
  const observable = surfaceId === 'agent' ? ['revision', 'statusCode'] : Object.keys(metrics);
  const evidenceIds = history.map((_, i) => 'attempt:' + (i + 1));
  const definition = {
    identity: { id: surfaceId, version: '1' }, sourceEnvelope: envelope,
    scope: { consumer: request.actor, kind: surfaceId === 'agent' ? 'agent' : 'diagnostic' },
    observation: { observable, hidden: Object.keys(metrics).filter(key => !observable.includes(key)) },
    operations: { exposed, hidden: actions.filter(operation => !exposed.includes(operation)), signaled: exposed },
    evidence: { accessible: surfaceId === 'agent' ? [] : evidenceIds, withheld: surfaceId === 'agent' ? evidenceIds : [] },
    authority: { presented: presentedOverride ?? authority.filter(grant => exposed.includes(grant.operation)).map(grant => grant.operation) },
    invariants: [], provenance: [],
  };
  const projection = project(definition, {
    envelope, operations, capabilities, authority, evidenceIds,
    snapshot: { envelope, step: history.length, entities: [], metrics },
  });
  const opportunity = evaluateOpportunity({
    world: { envelope, operations }, participant: request.actor,
    state: { enabled: enabledOps, reachableOutcomes },
    projection: toOpportunityProjection(projection.surface),
    history, capabilities, authority,
  }, request.action);
  const backendInvocable = opportunity.domainValid && opportunity.capable && opportunity.permitted &&
    opportunity.enabled && opportunity.reachable;
  // Full diagnostic result is operator-only. In particular hidden-key metadata and grant details
  // must not be delivered as an agent-facing view.
  return { opportunity, projection, backendInvocable };
}

export function runAnnotated(requests, surfaceId = 'operator') {
  let state = initial();
  const events = [];
  const diagnostics = [];
  const history = [];
  for (const request of requests) {
    const diagnostic = inspect(state, request, surfaceId, history);
    const result = advance(state, request); // sole effect authority; never branch on FE's verdict
    diagnostics.push({
      sequence: events.length + 1, ...diagnostic,
      policyAgreement: diagnostic.backendInvocable === (result.reason === 'allowed'),
    });
    state = result.state;
    events.push({ sequence: events.length + 1, request, reason: result.reason, effect: result.effect, state });
    history.push(request.action);
  }
  return { trace: { origin: 'synthetic', state, events }, diagnostics };
}

// Explicit allowlist: return no diagnostic object, authority claims or history.
export function agentView(state) {
  return view(state, 'agent');
}
