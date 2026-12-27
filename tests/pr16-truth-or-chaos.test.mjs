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

function threePlayerState(overrides = {}) {
  const all = canonicalDeckInstanceIds();
  const reserved = new Set([
    'truth_or_chaos_01',
    'number_lime_1_01',
    'number_lime_2_01',
    'number_orange_1_01',
    'number_purple_1_01',
    'number_cyan_5_01',
    'number_cyan_6_01',
    'tag_01',
    'number_orange_9_01'
  ]);
  const rest = all.filter((id) => !reserved.has(id));
  return {
    gameId: 'toc-gate-b',
    revision: 0,
    players: [
      { playerId: 'p1', seat: 0, displayName: 'Ada' },
      { playerId: 'p2', seat: 1, displayName: 'Ben' },
      { playerId: 'p3', seat: 2, displayName: 'Cara' }
    ],
    zones: {
      drawPile: ['number_cyan_5_01', 'number_cyan_6_01', 'tag_01', 'number_orange_9_01', ...rest],
      discardPile: ['number_lime_1_01'],
      hands: {
        p1: ['truth_or_chaos_01', 'number_lime_2_01'],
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

test('RULE-TRUTH-OR-CHAOS-016 instigator asks, non-instigators answer privately in any order, unanimous answers succeed with no punishment', () => {
  const played = apply(threePlayerState(), 'p1', { kind: 'PLAY_CARD', cardInstanceId: 'truth_or_chaos_01' });
  assert.equal(played.status, 'accepted');
  assert.equal(played.state.pendingEffect?.family, 'truth_or_chaos');

  const asked = apply(played.state, 'p1', {
    kind: 'SELECT_TRUTH_OR_CHAOS_QUESTION',
    text: 'YES or NO: would you jump out of an airplane?'
  });
  assert.equal(asked.status, 'accepted');
  assert.equal(asked.state.pendingEffect?.stage, 'consensus');

  // Instigator cannot answer and does not receive choice controls
  const instigatorAttempt = apply(asked.state, 'p1', { kind: 'SUBMIT_TRUTH_OR_CHAOS_CHOICE', choice: 'yes' });
  assert.equal(instigatorAttempt.status, 'rejected');
  assert.equal(instigatorAttempt.reason, 'INSTIGATOR_CANNOT_ANSWER');
  assert.equal(projectGameView(asked.state, 'p1').availableActions.canSelectEffectChoice, false);

  // Non-instigator players receive yes/no choices in both Web and Telegram projections
  const p3View = projectGameView(asked.state, 'p3');
  assert.equal(p3View.availableActions.canSelectEffectChoice, true);
  assert.deepEqual(p3View.availableActions.effectChoices, ['yes', 'no']);
  const tgHtml = GameTable(p3View, { selectedCardId: null, openEffect: null, colorChooserOpen: false }, 'telegram');
  assert.match(tgHtml, /data-effect-choice="yes"/);
  assert.match(tgHtml, /data-effect-choice="no"/);

  // Arbitrary arrival order: p3 submits before p2; partial choice never leaks
  const p3Answered = apply(asked.state, 'p3', { kind: 'SUBMIT_TRUTH_OR_CHAOS_CHOICE', choice: 'yes' });
  assert.equal(p3Answered.status, 'accepted');
  assert.equal(p3Answered.state.pendingEffect?.stage, 'consensus');
  assert.equal(projectGameView(p3Answered.state, 'p3').availableActions.canSelectEffectChoice, false);
  const p2ViewMid = projectGameView(p3Answered.state, 'p2');
  assert.equal(p2ViewMid.availableActions.canSelectEffectChoice, true);
  assert.equal(JSON.stringify(p2ViewMid.effect).includes('"yes"'), false);

  // Duplicate rejected
  const dup = apply(p3Answered.state, 'p3', { kind: 'SUBMIT_TRUTH_OR_CHAOS_CHOICE', choice: 'no' });
  assert.equal(dup.status, 'rejected');
  assert.equal(dup.reason, 'DUPLICATE_SUBMISSION');

  // Unanimous second answer succeeds with no draws and advances turn once
  const p2Answered = apply(p3Answered.state, 'p2', { kind: 'SUBMIT_TRUTH_OR_CHAOS_CHOICE', choice: 'yes' });
  assert.equal(p2Answered.status, 'accepted');
  assert.equal(p2Answered.state.pendingEffect, null);
  assert.equal(p2Answered.state.zones.hands.p2.length, 1);
  assert.equal(p2Answered.state.zones.hands.p3.length, 1);
  assert.equal(p2Answered.state.turn.currentPlayerId, 'p2');
  assert.equal(p2Answered.state.lastTruthOrChaosResult?.outcome, 'unanimous');
  assertConserved(p2Answered.state);
});

test('RULE-TRUTH-OR-CHAOS-015 disagreement triggers one collective group Dare with individual Draw 2 refusal and forced-draw resolution before continuation', () => {
  // Play Truth or Chaos as p1's LAST card to prove win stays blocked until all group-dare responses AND resulting forced draws finish
  const base = threePlayerState();
  const lastCardState = {
    ...base,
    zones: {
      ...base.zones,
      hands: {
        p1: ['truth_or_chaos_01'],
        p2: ['number_orange_1_01'],
        p3: ['number_purple_1_01', 'number_lime_2_01']
      },
      // p2 refuses -> draws [tag_01, number_cyan_5_01] -> tag_01 is forced-on-draw!
      drawPile: ['tag_01', 'number_cyan_5_01', ...base.zones.drawPile.filter((id) => id !== 'tag_01' && id !== 'number_cyan_5_01')]
    }
  };
  const played = apply(lastCardState, 'p1', { kind: 'PLAY_CARD', cardInstanceId: 'truth_or_chaos_01' });
  assert.equal(played.status, 'accepted');
  assert.equal(played.state.winnerBoundary.status, 'blocked');

  const asked = apply(played.state, 'p1', {
    kind: 'SELECT_TRUTH_OR_CHAOS_QUESTION',
    text: 'YES or NO: have you ever stayed awake 48 hours?'
  });
  const p2Yes = apply(asked.state, 'p2', { kind: 'SUBMIT_TRUTH_OR_CHAOS_CHOICE', choice: 'yes' });
  const p3No = apply(p2Yes.state, 'p3', { kind: 'SUBMIT_TRUTH_OR_CHAOS_CHOICE', choice: 'no' });
  assert.equal(p3No.status, 'accepted');
  assert.equal(p3No.state.pendingEffect?.stage, 'group-dare-prompt');
  assert.equal(p3No.state.winnerBoundary.status, 'blocked');

  // Only instigator can submit the collective group Dare
  const nonInstigator = apply(p3No.state, 'p2', { kind: 'SUBMIT_TRUTH_OR_CHAOS_GROUP_DARE', text: 'Do ten jumping jacks on camera now.' });
  assert.equal(nonInstigator.status, 'rejected');

  const darePrompted = apply(p3No.state, 'p1', {
    kind: 'SUBMIT_TRUTH_OR_CHAOS_GROUP_DARE',
    text: 'Do ten jumping jacks or sing one chorus.'
  });
  assert.equal(darePrompted.status, 'accepted');
  assert.equal(darePrompted.state.pendingEffect?.stage, 'group-dare-respond');

  // Check shared Web/Telegram controls for participant
  const p2View = projectGameView(darePrompted.state, 'p2');
  assert.equal(p2View.availableActions.canRefuseEffect, true);
  assert.match(renderEffectControls(p2View, 'web'), /data-action="refuse-group-dare"/);
  assert.match(renderEffectControls(p2View, 'telegram'), /data-action="refuse-group-dare"/);
  assert.equal(projectGameView(darePrompted.state, 'p1').availableActions.canRefuseEffect, false);

  // p2 refuses individually -> draws 2 (tag_01 queued as forced, number_cyan_5_01 enters p2 hand); p3 gets NO penalty!
  const p2Refused = apply(darePrompted.state, 'p2', { kind: 'REFUSE_TRUTH_OR_CHAOS_GROUP_DARE' });
  assert.equal(p2Refused.status, 'accepted');
  assert.equal(p2Refused.state.pendingEffect?.stage, 'group-dare-respond');
  assert.equal(p2Refused.state.zones.hands.p2.length, 2); // 1 initial + 1 ordinary (tag_01 is in pendingForced)
  assert.equal(p2Refused.state.zones.hands.p3.length, 2); // untouched! No collective penalty!
  assert.equal(p2Refused.state.forcedQueue.some((item) => item.cardInstanceId === 'tag_01' && item.playerId === 'p2'), true);

  // p3 completes privately -> typed answer stays sealed and does not leak
  const p3Completed = apply(p2Refused.state, 'p3', {
    kind: 'SUBMIT_TRUTH_OR_CHAOS_GROUP_DARE_RESPONSE',
    mode: 'type',
    text: 'secret-typed-group-dare-proof'
  });
  assert.equal(p3Completed.status, 'accepted');
  assert.equal(JSON.stringify(projectGameView(p3Completed.state, 'p1')).includes('secret-typed-group-dare-proof'), false);
  // Winner STILL blocked because p2's forced TAG draw must resolve before continuation!
  assert.equal(p3Completed.state.winnerBoundary.status, 'blocked');
  assert.equal(p3Completed.state.pendingEffect?.family, 'tag');
  assert.equal(p3Completed.state.pendingEffect?.actorPlayerId, 'p2');
  assertConserved(p3Completed.state);

  // Resolve p2's forced TAG -> now all obligations clear -> p1's empty hand legitimately wins!
  const tagResolved = apply(p3Completed.state, 'p2', { kind: 'SELECT_EFFECT_TARGET', targetPlayerId: 'p3' });
  assert.equal(tagResolved.status, 'accepted');
  assert.equal(tagResolved.state.pendingEffect, null);
  assert.equal(tagResolved.state.winnerBoundary.status, 'declared');
  assert.equal(tagResolved.state.winnerBoundary.winnerPlayerId, 'p1');
  assertConserved(tagResolved.state);
});
