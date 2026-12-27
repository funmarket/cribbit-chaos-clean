import assert from 'node:assert/strict';
import test from 'node:test';

import {
  canonicalDeckInstanceIds,
  projectGameView,
  resolvePlayableEngineCommand,
  runEngineTransition
} from '../packages/game-engine/src/index.ts';
import { renderEffectControls } from '../packages/ui/src/effect-controls.ts';
import { GameTable } from '../packages/ui/src/game-table.ts';

function confessionState(overrides = {}) {
  const all = canonicalDeckInstanceIds();
  const reserved = new Set([
    'reverse_confession_01',
    'number_lime_1_01',
    'number_lime_2_01',
    'number_orange_1_01',
    'number_purple_1_01'
  ]);
  const rest = all.filter((id) => !reserved.has(id));
  return {
    gameId: 'rc-gate-c',
    revision: 0,
    players: [
      { playerId: 'p1', seat: 0, displayName: 'Ada' },
      { playerId: 'p2', seat: 1, displayName: 'Ben' },
      { playerId: 'p3', seat: 2, displayName: 'Cara' }
    ],
    zones: {
      drawPile: rest,
      discardPile: ['number_lime_1_01'],
      hands: {
        p1: ['reverse_confession_01', 'number_lime_2_01'],
        p2: ['number_orange_1_01'],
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
    pendingSocial: null,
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

function assertConserved(state) {
  const ids = [
    ...state.zones.drawPile,
    ...state.zones.discardPile,
    ...Object.values(state.zones.hands).flat(),
    ...(state.zones.pendingForced ?? []),
    ...(state.removedCardIds ?? [])
  ];
  assert.equal(ids.length, 133);
  assert.equal(new Set(ids).size, 133);
}

test('RULE-REVERSE-CONFESSION-004 target submits confession without revealing authenticity, completing immediately through single continuation', () => {
  const played = apply(confessionState(), 'p1', { kind: 'PLAY_CARD', cardInstanceId: 'reverse_confession_01' });
  assert.equal(played.status, 'accepted');
  const targeted = apply(played.state, 'p1', { kind: 'SELECT_EFFECT_TARGET', targetPlayerId: 'p2' });
  assert.equal(targeted.status, 'accepted');
  const prompted = apply(targeted.state, 'p1', {
    kind: 'SUBMIT_EFFECT_PROMPT',
    text: 'Confess something about yourself, real or invented.'
  });
  assert.equal(prompted.status, 'accepted');

  // Target sees prompt and answer form in both Web and Telegram; non-target cannot submit
  const targetView = projectGameView(prompted.state, 'p2');
  const actorView = projectGameView(prompted.state, 'p1');
  assert.equal(targetView.effect?.publicPrompt, 'Confess something about yourself, real or invented.');
  assert.equal(targetView.availableActions.canAnswerEffect, true);
  assert.equal(actorView.availableActions.canAnswerEffect, false);
  assert.match(renderEffectControls(targetView, 'web'), /data-effect-form="answer"/);
  assert.match(GameTable(targetView, { selectedCardId: null, openEffect: null, colorChooserOpen: false }, 'telegram'), /data-effect-form="answer"/);

  const actorAttempt = apply(prompted.state, 'p1', { kind: 'SUBMIT_REVERSE_CONFESSION', text: 'Not my turn.' });
  assert.equal(actorAttempt.status, 'rejected');
  assert.equal(actorAttempt.reason, 'NOT_EFFECT_TARGET');

  const submitted = apply(prompted.state, 'p2', {
    kind: 'SUBMIT_REVERSE_CONFESSION',
    text: 'I once ate an entire cake before breakfast.'
  });
  assert.equal(submitted.status, 'accepted');
  // Completes immediately with no truth/lie vote, no penalty draws, and no extra group phase
  assert.equal(submitted.state.pendingEffect, null);
  assert.equal(submitted.state.rootFlow, null);
  assert.equal(submitted.state.zones.hands.p2.length, 1);
  assert.equal(submitted.state.zones.hands.p3.length, 1);
  assert.equal(submitted.state.turn.currentPlayerId, 'p2');
  assert.equal(submitted.state.lastReverseConfessionResult?.publicResult, 'confessed');
  // Private confession text stays sealed and no authenticity flag exists
  const postView = projectGameView(submitted.state, 'p1');
  assert.equal(postView.activeEffect, null);
  assert.equal(postView.effect?.family, 'reverse_confession');
  assert.equal(postView.effect?.stage, 'resolved');
  assert.equal(JSON.stringify(postView).includes('entire cake'), false);
  assert.equal('isReal' in (submitted.state.lastReverseConfessionResult ?? {}), false);
  assertConserved(submitted.state);
});

test('RULE-REVERSE-CONFESSION-004 last-card Reverse Confession wins only after target submission completes', () => {
  const base = confessionState();
  const lastCard = {
    ...base,
    zones: {
      ...base.zones,
      hands: {
        p1: ['reverse_confession_01'],
        p2: ['number_orange_1_01', 'number_lime_2_01'],
        p3: ['number_purple_1_01']
      }
    }
  };
  const played = apply(lastCard, 'p1', { kind: 'PLAY_CARD', cardInstanceId: 'reverse_confession_01' });
  assert.equal(played.state.winnerBoundary.status, 'blocked');
  const targeted = apply(played.state, 'p1', { kind: 'SELECT_EFFECT_TARGET', targetPlayerId: 'p2' });
  const prompted = apply(targeted.state, 'p1', { kind: 'SUBMIT_EFFECT_PROMPT', text: 'Share one bold confession about yourself.' });
  assert.equal(prompted.state.winnerBoundary.status, 'blocked');
  const submitted = apply(prompted.state, 'p2', { kind: 'SUBMIT_REVERSE_CONFESSION', text: 'I secretly love pineapple on pizza.' });
  assert.equal(submitted.status, 'accepted');
  assert.equal(submitted.state.winnerBoundary.status, 'declared');
  assert.equal(submitted.state.winnerBoundary.winnerPlayerId, 'p1');
  assertConserved(submitted.state);
});
