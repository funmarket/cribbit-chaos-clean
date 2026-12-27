import test from 'node:test';
import assert from 'node:assert/strict';

import {
  isExecutableCardPlay,
  projectGameView,
  resolvePlayableEngineCommand,
  runEngineTransition
} from '../packages/game-engine/src/index.ts';

function table(overrides = {}) {
  return {
    gameId: 'gate2',
    revision: 4,
    players: [
      { playerId: 'p1', seat: 0, displayName: 'Ada' },
      { playerId: 'p2', seat: 1, displayName: 'Ben' },
      { playerId: 'p3', seat: 2, displayName: 'Cy' }
    ],
    zones: {
      drawPile: ['number_cyan_5_01'],
      discardPile: ['number_lime_1_01'],
      hands: {
        p1: ['skip_01', 'reverse_01', 'wild_01', 'draw_01', 'number_lime_2_01'],
        p2: ['number_orange_9_01'],
        p3: ['number_purple_3_01']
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
    ...overrides
  };
}

function apply(state, actorPlayerId, command) {
  return runEngineTransition({
    state,
    command,
    ...resolvePlayableEngineCommand({ actorPlayerId, command })
  });
}

test('RULE-SKIP-001 / RULE-SKIP-002 Skip removes the next eligible player turn and continues rotation', () => {
  const state = table();
  assert.equal(isExecutableCardPlay(state, 'p1', 'skip_01'), true);
  assert.equal(projectGameView(state, 'p1').availableActions.playableCardIds.includes('skip_01'), true);
  const transition = apply(state, 'p1', { kind: 'PLAY_CARD', cardInstanceId: 'skip_01' });
  assert.equal(transition.status, 'accepted');
  assert.equal(transition.state.turn.currentPlayerId, 'p3');
  assert.equal(transition.state.zones.discardPile.at(-1), 'skip_01');
  assert.equal(transition.state.zones.hands.p1.includes('skip_01'), false);
});

test('RULE-REVERSE-001 / RULE-REVERSE-002 Reverse flips direction and advances in the new direction', () => {
  const transition = apply(table(), 'p1', { kind: 'PLAY_CARD', cardInstanceId: 'reverse_01' });
  assert.equal(transition.status, 'accepted');
  assert.equal(transition.state.turn.direction, 'counterclockwise');
  assert.equal(transition.state.turn.currentPlayerId, 'p3');
});

test('RULE-REVERSE-003 two-player Reverse returns the turn to the actor', () => {
  const state = table({
    players: [
      { playerId: 'p1', seat: 0, displayName: 'Ada' },
      { playerId: 'p2', seat: 1, displayName: 'Ben' }
    ],
    zones: {
      drawPile: ['number_cyan_5_01'],
      discardPile: ['number_lime_1_01'],
      hands: { p1: ['reverse_01', 'number_lime_2_01'], p2: ['number_orange_9_01'] },
      pendingForced: []
    }
  });
  const transition = apply(state, 'p1', { kind: 'PLAY_CARD', cardInstanceId: 'reverse_01' });
  assert.equal(transition.status, 'accepted');
  assert.equal(transition.state.turn.direction, 'counterclockwise');
  assert.equal(transition.state.turn.currentPlayerId, 'p1');
});

test('RULE-WILD-001 / RULE-WILD-002 Wild requires SELECT_WILD_COLOR before turn resolution', () => {
  const played = apply(table(), 'p1', { kind: 'PLAY_CARD', cardInstanceId: 'wild_01' });
  assert.equal(played.status, 'accepted');
  assert.equal(played.state.pendingWild.actorPlayerId, 'p1');
  assert.equal(played.state.rootFlow !== null, true);
  assert.equal(played.state.turn.currentPlayerId, 'p1');
  assert.equal(played.state.winnerBoundary.status, 'blocked');
  const actorView = projectGameView(played.state, 'p1');
  const otherView = projectGameView(played.state, 'p2');
  assert.equal(actorView.availableActions.canSelectWildColor, true);
  assert.deepEqual(actorView.availableActions.wildColors, ['lime', 'orange', 'cyan', 'purple']);
  assert.equal(otherView.availableActions.canSelectWildColor, false);
  assert.equal(actorView.activeEffect, 'WILD');
  const chosen = apply(played.state, 'p1', { kind: 'SELECT_WILD_COLOR', color: 'purple' });
  assert.equal(chosen.status, 'accepted');
  assert.equal(chosen.state.turn.activeColor, 'purple');
  assert.equal(chosen.state.pendingWild, null);
  assert.equal(chosen.state.rootFlow, null);
  assert.equal(chosen.state.turn.currentPlayerId, 'p2');
});

test('RULE-OBJECTIVE-004 / RULE-CONTINUATION-004 last-card Wild cannot win before color selection', () => {
  const state = table({
    zones: {
      drawPile: ['number_cyan_5_01'],
      discardPile: ['number_lime_1_01'],
      hands: { p1: ['wild_01'], p2: ['number_orange_9_01'], p3: ['number_purple_3_01'] },
      pendingForced: []
    }
  });
  const played = apply(state, 'p1', { kind: 'PLAY_CARD', cardInstanceId: 'wild_01' });
  assert.equal(played.status, 'accepted');
  assert.equal(played.state.winnerBoundary.status, 'blocked');
  assert.equal(played.state.lifecycle.phase, 'active');
  const chosen = apply(played.state, 'p1', { kind: 'SELECT_WILD_COLOR', color: 'cyan' });
  assert.equal(chosen.status, 'accepted');
  assert.equal(chosen.state.winnerBoundary.status, 'declared');
  assert.equal(chosen.state.winnerBoundary.winnerPlayerId, 'p1');
});

test('illegal Skip stacking and Draw-family play stay fail-closed', () => {
  const stacked = table({
    zones: {
      drawPile: ['number_cyan_5_01'],
      discardPile: ['number_lime_1_01', 'reverse_01'],
      hands: { p1: ['skip_01', 'draw_01'], p2: [], p3: [] },
      pendingForced: []
    }
  });
  const skip = apply(stacked, 'p1', { kind: 'PLAY_CARD', cardInstanceId: 'skip_01' });
  assert.equal(skip.status, 'rejected');
  const drawTable = {
    ...table(),
    zones: {
      drawPile: ['number_cyan_5_01', 'number_orange_9_01'],
      discardPile: ['number_lime_1_01'],
      hands: { p1: ['draw_01', 'number_lime_2_01'], p2: ['number_purple_3_01'], p3: ['number_orange_4_01'] },
      pendingForced: []
    }
  };
  assert.equal(projectGameView(drawTable, 'p1').availableActions.playableCardIds.includes('draw_01'), true);
  const draw = apply(drawTable, 'p1', { kind: 'PLAY_CARD', cardInstanceId: 'draw_01' });
  assert.equal(draw.status, 'accepted');
  assert.equal(draw.state.zones.hands.p2.length, 3);
  assert.equal(draw.state.turn?.currentPlayerId, 'p2');
});

test('SELECT_WILD_COLOR is rejected for a non-actor and for an illegal color', () => {
  const played = apply(table(), 'p1', { kind: 'PLAY_CARD', cardInstanceId: 'wild_01' });
  const other = apply(played.state, 'p2', { kind: 'SELECT_WILD_COLOR', color: 'lime' });
  assert.equal(other.status, 'rejected');
  const illegal = apply(played.state, 'p1', { kind: 'SELECT_WILD_COLOR', color: 'magenta' });
  assert.equal(illegal.status, 'rejected');
});
