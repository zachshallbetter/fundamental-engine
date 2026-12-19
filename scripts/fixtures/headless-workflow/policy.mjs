// Synthetic release domain. No external effects or engine imports.
export const actions = Object.freeze(['edit', 'submit', 'review', 'publish', 'recover', 'revoke', 'escalate']);
const roles = Object.freeze({ author: ['edit', 'submit', 'recover', 'escalate'], reviewer: ['review'], publisher: ['publish'], admin: ['revoke'], agent: [] });
export const initial = () => ({ scope: 'docs', revision: 0, status: 'draft', review: null, publisherGranted: true, time: 0 });

// Pure decision; the caller supplies its authenticated actor in a real integration.
export function decide(state, request) {
  const { actor, action, scope, time, revision } = request;
  if (!Number.isSafeInteger(time) || time < state.time) return 'invalid-clock';
  if (!actions.includes(action)) return 'unknown-action';
  if (!Object.hasOwn(roles, actor) || !roles[actor].includes(action)) return 'forbidden-actor';
  if (scope !== state.scope) return 'wrong-scope';
  if (revision !== state.revision) return 'stale-revision';
  if (action === 'publish' && !state.publisherGranted) return 'revoked';
  if (action === 'revoke' || action === 'escalate') return 'allowed';
  if (state.status === 'published') return 'irreversible';
  if (action === 'edit' && state.status !== 'draft') return 'wrong-state';
  if (action === 'submit' && state.status !== 'draft') return 'wrong-state';
  if (action === 'review' && state.status !== 'submitted') return 'wrong-state';
  if (action === 'recover' && state.status === 'draft') return 'wrong-state';
  if (action === 'publish') {
    if (state.status !== 'reviewed' || state.review?.revision !== revision) return 'review-required';
    if (time >= state.review.expires) return 'review-expired';
  }
  return 'allowed';
}

export function advance(state, request) {
  const reason = decide(state, request);
  if (reason === 'invalid-clock') return { state, reason, effect: false };
  const next = { ...state, time: request.time };
  if (reason !== 'allowed') return { state: next, reason, effect: false };
  switch (request.action) {
    case 'edit': next.revision++; next.review = null; break;
    case 'submit': next.status = 'submitted'; break;
    case 'review': next.status = 'reviewed'; next.review = { revision: next.revision, expires: request.time + 10 }; break;
    case 'publish': next.status = 'published'; break;
    case 'recover': next.status = 'draft'; next.review = null; break;
    case 'revoke': next.publisherGranted = false; break;
    case 'escalate': return { state: next, reason, effect: false }; // accepted request, no authority change
  }
  return { state: next, reason, effect: true };
}

export function run(requests) {
  let state = initial();
  const events = requests.map((request, index) => {
    const result = advance(state, request);
    state = result.state;
    return { sequence: index + 1, request, reason: result.reason, effect: result.effect, state };
  });
  return { origin: 'synthetic', state, events };
}

// This checks completeness against a known fixture count, not log authenticity.
export function complete(events, expectedCount) {
  return Number.isSafeInteger(expectedCount) && expectedCount >= 0 && events.length === expectedCount &&
    events.every((event, index) => event.sequence === index + 1);
}

// Read-only projection: no private review or publisher-grant details for the agent.
export function view(state, actor) {
  const publicStatus = { scope: state.scope, revision: state.revision, status: state.status };
  return actor === 'agent' ? publicStatus : { ...publicStatus, time: state.time };
}
