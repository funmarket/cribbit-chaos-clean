import test from 'node:test';
import assert from 'node:assert/strict';

import {
  acquirePhysicalDraws,
  canonicalDeckInstanceIds,
  createWaitingGameState,
  grantCardsDirectly,
  isForcedOnDrawFamily,
  admitWaitingPlayer,
  resolvePlayableEngineCommand,
  runEngineTransition,
  startPlayableGame
} from '../packages/game-engine/src/index.ts';

function activeState(overrides = {}) {
  return {
    gameId: 'gate3',
    revision: 5,
    players: [
      { playerId: 'p1', seat: 0, displayName: 'Ada' },
      { playerId: 'p2', seat: 1, displayName: 'Ben' }
    ],
    zones: {
      drawPile: ['paranoia_01', 'number_cyan_5_01', 'dare_01'],
      discardPile: ['number_lime_1_01'],
      hands: { p1: ['number_lime_2_01'], p2: ['number_orange_9_01'] },
      pendingForced: []
    },
    rootFlow: null,
    continuations: [],
    persistentEffects: [],
    deadlines: [],
    winnerBoundary: { status: 'ready' },
    lifecycle: { phase: 'active', hostPlayerId: 'p1' },
    turn: { currentPlayerId: 'p1', direction: 'clockwise', activeColor: 'lime', round: 1 },
    forcedQueue: [],
    pendingWild: null,
    ...overrides
  };
}

test('RULE-ACQUISITION-003 / RULE-ACQUISITION-004 / RULE-ACQUISITION-006 classify forced and ordinary families', () => {
  assert.equal(isForcedOnDrawFamily('truth_01'), true);
  assert.equal(isForcedOnDrawFamily('dare_01'), true);
  assert.equal(isForcedOnDrawFamily('skip_01'), false);
  assert.equal(isForcedOnDrawFamily('wild_01'), false);
  assert.equal(isForcedOnDrawFamily('number_lime_2_01'), false);
  assert.equal(isForcedOnDrawFamily('ghost_01'), false);
});

test('RULE-OPENING-006 / RULE-ACQUISITION-001 opening Truth stays dormant in hand', () => {
  let state = createWaitingGameState({ sessionId: 'gate3-open', hostPlayerId: 'p1', hostDisplayName: 'Ada' });
  state = admitWaitingPlayer({ state, displayName: 'Ben' }).state;
  const deck = canonicalDeckInstanceIds().filter((id) => id !== 'truth_01');
  deck.unshift('truth_01');
  const started = startPlayableGame({ state, shuffledDeck: deck });
  assert.equal(started.status, 'accepted');
  assert.equal(started.state.zones.hands.p1.includes('truth_01'), true);
  assert.deepEqual(started.state.forcedQueue ?? [], []);
  assert.equal(started.state.rootFlow, null);
});

test('RULE-ACQUISITION-005 / incomplete forced families fail closed and do not enter the hand', () => {
  const command = { kind: 'DRAW_CARD' };
  const transition = runEngineTransition({
    state: activeState(),
    command,
    ...resolvePlayableEngineCommand({ actorPlayerId: 'p1', command })
  });
  assert.equal(transition.status, 'rejected');
  assert.equal(transition.reason, 'FORCED_FAMILY_RESOLUTION_UNAVAILABLE');
  assert.equal(transition.state.zones.hands.p1.includes('paranoia_01'), false);
  assert.deepEqual(transition.state.zones.drawPile, ['paranoia_01', 'number_cyan_5_01', 'dare_01']);
  assert.equal(transition.state.turn.currentPlayerId, 'p1');
});

test('RULE-ACQUISITION-010 / RULE-ACQUISITION-011 FIFO queues forced cards in draw order and keeps ordinary cards in hand', () => {
  const acquired = acquirePhysicalDraws({
    state: activeState({
      zones: {
        drawPile: ['truth_01', 'number_cyan_5_01', 'dare_01'],
        discardPile: ['number_lime_1_01'],
        hands: { p1: ['number_lime_2_01'], p2: [] },
        pendingForced: []
      }
    }),
    playerId: 'p1',
    count: 3,
    acquisition: 'penalty-draw'
  });
  assert.equal(acquired.status, 'accepted');
  assert.deepEqual(acquired.result.ordinaryCardIds, ['number_cyan_5_01']);
  assert.deepEqual(acquired.result.forcedCardIds, ['truth_01', 'dare_01']);
  assert.deepEqual(acquired.result.state.forcedQueue.map((item) => item.cardInstanceId), ['truth_01', 'dare_01']);
  assert.deepEqual(acquired.result.state.zones.pendingForced, ['truth_01', 'dare_01']);
  assert.equal(acquired.result.state.zones.hands.p1.includes('truth_01'), false);
  assert.equal(acquired.result.state.zones.hands.p1.includes('number_cyan_5_01'), true);
});

test('RULE-ACQUISITION-005 penalty acquisition rejects unfinished forced families before queueing them', () => {
  const acquired = acquirePhysicalDraws({
    state: activeState({
      zones: {
        drawPile: ['paranoia_01', 'number_cyan_5_01'],
        discardPile: ['number_lime_1_01'],
        hands: { p1: ['number_lime_2_01'], p2: [] },
        pendingForced: []
      }
    }),
    playerId: 'p1',
    count: 2,
    acquisition: 'penalty-draw'
  });
  assert.equal(acquired.status, 'rejected');
  assert.equal(acquired.reason, 'FORCED_FAMILY_RESOLUTION_UNAVAILABLE');
});

test('RULE-ACQUISITION-008 / RULE-ACQUISITION-009 direct grants are not treated as draws', () => {
  const granted = grantCardsDirectly({
    state: activeState(),
    playerId: 'p1',
    cardInstanceIds: ['truth_02']
  });
  assert.equal(granted.zones.hands.p1.includes('truth_02'), true);
  assert.deepEqual(granted.forcedQueue ?? [], []);
  assert.equal(granted.rootFlow, null);
});

test('ordinary voluntary Number draw still ends the turn', () => {
  const state = activeState({
    zones: {
      drawPile: ['number_cyan_5_01'],
      discardPile: ['number_lime_1_01'],
      hands: { p1: ['number_lime_2_01'], p2: [] },
      pendingForced: []
    }
  });
  const command = { kind: 'DRAW_CARD' };
  const transition = runEngineTransition({
    state,
    command,
    ...resolvePlayableEngineCommand({ actorPlayerId: 'p1', command })
  });
  assert.equal(transition.status, 'accepted');
  assert.equal(transition.state.zones.hands.p1.includes('number_cyan_5_01'), true);
  assert.equal(transition.state.turn.currentPlayerId, 'p2');
});
