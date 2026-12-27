import test from 'node:test';
import assert from 'node:assert/strict';

import {
  projectGameView,
  resolvePlayableEngineCommand,
  runEngineTransition
} from '../packages/game-engine/src/index.ts';

function table() {
  return {
    gameId: 'gate6',
    revision: 9,
    players: [
      { playerId: 'p1', seat: 0, displayName: 'Ada' },
      { playerId: 'p2', seat: 1, displayName: 'Ben' }
    ],
    zones: {
      drawPile: ['number_cyan_5_01'],
      discardPile: ['number_lime_1_01', 'skip_01', 'number_lime_2_01'],
      hands: { p1: ['wild_01'], p2: ['number_orange_9_01'] },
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
    pendingSocial: null
  };
}

test('RULE-DISCARD-001..004 projection distinguishes current player, active effect, and resolved top discard', () => {
  const played = runEngineTransition({
    state: table(),
    command: { kind: 'PLAY_CARD', cardInstanceId: 'wild_01' },
    ...resolvePlayableEngineCommand({ actorPlayerId: 'p1', command: { kind: 'PLAY_CARD', cardInstanceId: 'wild_01' } })
  });
  assert.equal(played.status, 'accepted');
  const view = projectGameView(played.state, 'p1');
  assert.equal(view.currentTurnPlayerId, 'p1');
  assert.equal(view.activeEffect, 'WILD');
  assert.equal(view.discardCard.instanceId, 'wild_01');
  assert.equal(view.discardPileCount, 4);
  assert.deepEqual(view.resolvedDiscard.map((card) => card.instanceId), ['number_lime_1_01', 'skip_01', 'number_lime_2_01', 'wild_01']);
  assert.equal(JSON.stringify(view).includes('number_orange_9_01'), false);
});

test('RULE-DISCARD-002 a resolved Skip on top is not projected as an active effect', () => {
  const state = {
    ...table(),
    zones: {
      drawPile: ['number_cyan_5_01'],
      discardPile: ['number_lime_1_01', 'skip_01'],
      hands: { p1: ['number_lime_2_01'], p2: ['number_orange_9_01'] },
      pendingForced: []
    },
    turn: { currentPlayerId: 'p2', direction: 'clockwise', activeColor: 'lime', round: 1 }
  };
  const view = projectGameView(state, 'p2');
  assert.equal(view.discardCard.instanceId, 'skip_01');
  assert.equal(view.activeEffect, null);
  assert.equal(view.currentTurnPlayerId, 'p2');
});
