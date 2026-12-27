import assert from 'node:assert/strict';
import test from 'node:test';

import {
  applyChaosReverseOrder,
  applyBlindSwap,
  resolvePlayableEngineCommand,
  runEngineTransition
} from '../packages/game-engine/src/index.ts';

function chaosState() {
  const command = { kind: 'DRAW_CARD' };
  const drawn = runEngineTransition({
    state: {
      gameId: 'chaos-reverse',
      revision: 0,
      players: [
        { playerId: 'p1', seat: 0, displayName: 'Ada' },
        { playerId: 'p2', seat: 1, displayName: 'Ben' },
        { playerId: 'p3', seat: 2, displayName: 'Cara' }
      ],
      zones: {
        drawPile: ['chaos_01', 'number_cyan_5_01'],
        discardPile: ['number_lime_1_01'],
        hands: {
          p1: ['number_lime_2_01', 'number_lime_3_01', 'number_lime_4_01'],
          p2: ['number_orange_1_01', 'number_orange_2_01', 'number_orange_3_01'],
          p3: ['number_purple_1_01']
        },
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
    },
    command,
    ...resolvePlayableEngineCommand({ actorPlayerId: 'p1', command })
  });
  assert.equal(drawn.status, 'accepted');
  return drawn.state;
}

test('RULE-CHAOS-REVERSE flips direction, persists until the next Chaos, and does not invent a selection weight', () => {
  const started = chaosState();
  assert.equal(started.pendingEffect?.blockedReason, 'RULE-CHAOS-005');
  const reversed = applyChaosReverseOrder(started);
  assert.equal(reversed.status, 'accepted');
  assert.equal(reversed.state.turn.direction, 'counterclockwise');
  assert.equal(reversed.state.chaosReverseActive, true);
  assert.equal(reversed.state.pendingEffect, null);
  assert.equal(reversed.state.persistentEffects.some((effect) => effect.effectKind === 'chaos-reverse-order'), true);
  const nextChaos = runEngineTransition({
    state: {
      ...reversed.state,
      zones: { ...reversed.state.zones, drawPile: ['chaos_02', ...reversed.state.zones.drawPile] },
      turn: reversed.state.turn ? { ...reversed.state.turn, currentPlayerId: 'p1' } : reversed.state.turn,
      rootFlow: null
    },
    command: { kind: 'DRAW_CARD' },
    ...resolvePlayableEngineCommand({ actorPlayerId: 'p1', command: { kind: 'DRAW_CARD' } })
  });
  assert.equal(nextChaos.status, 'accepted');
  assert.equal(nextChaos.state.chaosReverseActive, false);
  assert.equal(nextChaos.state.turn.direction, 'clockwise');
  assert.equal(nextChaos.state.pendingEffect?.blockedReason, 'RULE-CHAOS-005');
});

test('RULE-BLIND-SWAP refuses short-hand and left-routing defaults while those clauses remain unresolved', () => {
  const started = chaosState();
  const shortHand = applyBlindSwap(started, 1);
  assert.equal(shortHand.status, 'rejected');
  assert.equal(shortHand.reason, 'RULE-BLIND-SWAP-006');
});
