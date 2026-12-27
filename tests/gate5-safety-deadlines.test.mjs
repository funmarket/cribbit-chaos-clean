import test from 'node:test';
import assert from 'node:assert/strict';

import {
  projectGameView,
  resolvePlayableEngineCommand,
  runEngineTransition,
  startPlayableGame,
  createWaitingGameState,
  admitWaitingPlayer,
  canonicalDeckInstanceIds
} from '../packages/game-engine/src/index.ts';

function started() {
  let state = createWaitingGameState({ sessionId: 'gate5', hostPlayerId: 'p1', hostDisplayName: 'Ada' });
  state = admitWaitingPlayer({ state, displayName: 'Ben' }).state;
  const begun = startPlayableGame({ state, shuffledDeck: canonicalDeckInstanceIds() });
  assert.equal(begun.status, 'accepted');
  return begun.state;
}

test('RULE-TIMEOUT normal turns do not invent a clock or dueAt', () => {
  const state = started();
  assert.deepEqual(state.deadlines, []);
  assert.equal(projectGameView(state, 'p1').dueAtEpochMs, null);
});

test('APPLY_DEADLINE_TIMEOUT stays fail-closed without a legitimate server deadline', () => {
  const state = started();
  const command = { kind: 'APPLY_DEADLINE_TIMEOUT', deadlineId: 'missing' };
  const transition = runEngineTransition({
    state,
    command,
    ...resolvePlayableEngineCommand({ actorPlayerId: 'p1', command })
  });
  assert.equal(transition.status, 'rejected');
  assert.equal(transition.reason, 'NO_LEGITIMATE_DEADLINE');
  assert.equal(transition.state.revision, state.revision);
});

test('RULE-TIMEOUT-007 Truth timeout consequence remains unresolved and does not invent Pass or an answer', () => {
  const state = {
    ...started(),
    deadlines: [{
      deadlineId: 'truth-timeout',
      dueAtEpochMs: 1,
      owner: { kind: 'stage', refId: 'truth-respond:truth_01' },
      audience: { kind: 'public' }
    }],
    rootFlow: {
      rootFlowId: 'truth:truth_01',
      stage: {
        stageId: 'truth-respond:truth_01',
        eligibleParticipantIds: ['p2'],
        acceptedSubmissions: [],
        pendingParticipantIds: ['p2'],
        deadlineId: 'truth-timeout',
        completionPolicyRef: 'RULE-TRUTH-TARGET-005'
      },
      continuationIds: []
    }
  };
  const command = { kind: 'APPLY_DEADLINE_TIMEOUT', deadlineId: 'truth-timeout' };
  const transition = runEngineTransition({
    state,
    command,
    ...resolvePlayableEngineCommand({ actorPlayerId: 'p2', command })
  });
  assert.equal(transition.status, 'rejected');
  assert.equal(transition.reason, 'FAMILY_TIMEOUT_CONSEQUENCE_UNRESOLVED');
  // Open question for Bashir: what are the Truth/Dare response timeout duration and terminal consequence?
});

test('safety capabilities stay hidden until a locked Truth or Dare response is open', () => {
  const state = started();
  const view = projectGameView(state, 'p1');
  assert.equal(view.availableActions.canPass, false);
  assert.equal(view.availableActions.canNope, false);
  assert.equal(view.availableActions.canRewind, false);
  assert.equal(view.availableActions.canFlag, false);
});
