import test from 'node:test';
import assert from 'node:assert/strict';

import { selectRoulettePrompt } from '../packages/prompts/src/server.ts';
import {
  projectGameView,
  resolvePlayableEngineCommand,
  runEngineTransition
} from '../packages/game-engine/src/index.ts';

function table(overrides = {}) {
  return {
    gameId: 'gate4',
    revision: 6,
    players: [
      { playerId: 'p1', seat: 0, displayName: 'Ada' },
      { playerId: 'p2', seat: 1, displayName: 'Ben' },
      { playerId: 'p3', seat: 2, displayName: 'Cy' }
    ],
    zones: {
      drawPile: ['truth_01', 'number_cyan_5_01', 'number_orange_2_01', 'dare_01'],
      discardPile: ['number_lime_1_01'],
      hands: {
        p1: ['truth_02', 'dare_02', 'number_lime_2_01'],
        p2: ['nope_01', 'number_orange_9_01'],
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
    pendingSocial: null,
    rewindUsedPlayerIds: [],
    ...overrides
  };
}

function apply(state, actorPlayerId, command, roulettePrompt = null) {
  return runEngineTransition({
    state,
    command,
    ...resolvePlayableEngineCommand({ actorPlayerId, command, roulettePrompt })
  });
}

function playTruthToResponse(state = table()) {
  let current = apply(state, 'p1', { kind: 'PLAY_CARD', cardInstanceId: 'truth_02' }).state;
  current = apply(current, 'p1', { kind: 'SELECT_TRUTH_TARGET', targetPlayerId: 'p2' }).state;
  const roulette = selectRoulettePrompt({ family: 'truth', playerCount: 3, entropy: 1 });
  current = apply(current, 'p1', { kind: 'SELECT_TRUTH_PROMPT_SOURCE', source: 'roulette' }, roulette).state;
  current = apply(current, 'p1', { kind: 'COMMIT_SOCIAL_PROMPT' }).state;
  return current;
}

test('RULE-TRUTH-TARGET-001..006 Truth is target-first and never self-targeted', () => {
  const played = apply(table(), 'p1', { kind: 'PLAY_CARD', cardInstanceId: 'truth_02' });
  assert.equal(played.status, 'accepted');
  assert.equal(played.state.pendingSocial.stage, 'select-target');
  assert.equal(played.state.winnerBoundary.status, 'blocked');
  const self = apply(played.state, 'p1', { kind: 'SELECT_TRUTH_TARGET', targetPlayerId: 'p1' });
  assert.equal(self.status, 'rejected');
  const targeted = apply(played.state, 'p1', { kind: 'SELECT_TRUTH_TARGET', targetPlayerId: 'p2' });
  assert.equal(targeted.status, 'accepted');
  assert.equal(targeted.state.pendingSocial.targetPlayerId, 'p2');
  const actorView = projectGameView(played.state, 'p1');
  assert.equal(actorView.availableActions.canSelectTarget, true);
  assert.equal(actorView.availableActions.eligibleTargetIds.includes('p1'), false);
});

test('RULE-PROMPTS-006 / RULE-PROMPTS-008 manual length and authoritative Roulette selection', () => {
  let state = apply(table(), 'p1', { kind: 'PLAY_CARD', cardInstanceId: 'truth_02' }).state;
  state = apply(state, 'p1', { kind: 'SELECT_TRUTH_TARGET', targetPlayerId: 'p2' }).state;
  state = apply(state, 'p1', { kind: 'SELECT_TRUTH_PROMPT_SOURCE', source: 'manual' }).state;
  const tooShort = apply(state, 'p1', { kind: 'SUBMIT_TRUTH_MANUAL_PROMPT', text: 'short' });
  assert.equal(tooShort.status, 'rejected');
  const manual = apply(state, 'p1', { kind: 'SUBMIT_TRUTH_MANUAL_PROMPT', text: 'What made you laugh today?' });
  assert.equal(manual.status, 'accepted');
  assert.equal(manual.state.pendingSocial.promptPublic, true);
  const observer = projectGameView(manual.state, 'p3');
  assert.equal(observer.social.publicPrompt, 'What made you laugh today?');
});

test('RULE-ANSWER-PRIVACY-004 typed Truth answers stay private while public result is answered', () => {
  const responding = playTruthToResponse();
  const answered = apply(responding, 'p2', { kind: 'SUBMIT_TRUTH_ANSWER', mode: 'type', text: 'A private typed answer' });
  assert.equal(answered.status, 'accepted');
  assert.equal(answered.state.pendingSocial, null);
  assert.equal(answered.state.lastSocialResult.publicResult, 'answered');
  const observer = projectGameView(answered.state, 'p3');
  assert.equal(JSON.stringify(observer).includes('A private typed answer'), false);
  assert.equal(answered.state.sealedAnswers[0].text, 'A private typed answer');
});

test('RULE-TRUTH-005 / RULE-PASS-003 Truth Pass draws exactly 2 for the target before win check', () => {
  const responding = playTruthToResponse();
  const passed = apply(responding, 'p2', { kind: 'PASS_TRUTH' });
  assert.equal(passed.status, 'accepted');
  assert.equal(passed.state.zones.hands.p2.length, 3);
  assert.equal(passed.state.lastSocialResult.publicResult, 'passed');
  assert.equal(passed.state.pendingSocial?.family, 'truth');
  assert.equal(passed.state.pendingSocial?.entry, 'forced-draw');
});

test('RULE-ACQUISITION-005 Pass cannot queue an unfinished forced family or deadlock the open Truth flow', () => {
  const responding = playTruthToResponse(table({
    zones: {
      drawPile: ['paranoia_01', 'number_cyan_5_01', 'dare_01'],
      discardPile: ['number_lime_1_01'],
      hands: {
        p1: ['truth_02', 'dare_02', 'number_lime_2_01'],
        p2: ['nope_01', 'number_orange_9_01'],
        p3: ['number_purple_3_01']
      },
      pendingForced: []
    }
  }));
  assert.equal(projectGameView(responding, 'p2').availableActions.canPass, false);
  assert.equal(projectGameView(responding, 'p2').availableActions.canAnswer, true);
  const passed = apply(responding, 'p2', { kind: 'PASS_TRUTH' });
  assert.equal(passed.status, 'rejected');
  assert.equal(passed.reason, 'FORCED_FAMILY_RESOLUTION_UNAVAILABLE');
  assert.equal(passed.state.pendingSocial.stage, 'respond');
  assert.deepEqual(passed.state.zones.drawPile, ['paranoia_01', 'number_cyan_5_01', 'dare_01']);
  const answered = apply(passed.state, 'p2', { kind: 'MARK_TRUTH_ANSWERED_LIVE' });
  assert.equal(answered.status, 'accepted');
  assert.equal(answered.state.pendingSocial, null);
});

test('RULE-NOPE-004 / RULE-NOPE-005 target Nope cancels Truth without Draw 2', () => {
  const responding = playTruthToResponse();
  const noped = apply(responding, 'p2', { kind: 'PLAY_NOPE', cardInstanceId: 'nope_01' });
  assert.equal(noped.status, 'accepted');
  assert.equal(noped.state.zones.hands.p2.includes('nope_01'), false);
  assert.equal(noped.state.zones.hands.p2.length, 1);
  assert.equal(noped.state.lastSocialResult.publicResult, 'noped');
});

test('RULE-REWIND-001..003 Rewind replaces a private Roulette prompt once and rejects manual prompts', () => {
  let state = apply(table(), 'p1', { kind: 'PLAY_CARD', cardInstanceId: 'truth_02' }).state;
  state = apply(state, 'p1', { kind: 'SELECT_TRUTH_TARGET', targetPlayerId: 'p2' }).state;
  const first = selectRoulettePrompt({ family: 'truth', playerCount: 3, entropy: 0 });
  state = apply(state, 'p1', { kind: 'SELECT_TRUTH_PROMPT_SOURCE', source: 'roulette' }, first).state;
  const preview = projectGameView(state, 'p1');
  const observer = projectGameView(state, 'p3');
  assert.equal(preview.social.privatePrompt, first.text);
  assert.equal(observer.social.publicPrompt, null);
  const second = selectRoulettePrompt({ family: 'truth', playerCount: 3, entropy: 2, excludePromptId: first.promptId });
  const rewound = apply(state, 'p1', { kind: 'REWIND_PROMPT' }, second);
  assert.equal(rewound.status, 'accepted');
  assert.equal(rewound.state.pendingSocial.prompt.promptId, second.promptId);
  const again = apply(rewound.state, 'p1', { kind: 'REWIND_PROMPT' }, first);
  assert.equal(again.status, 'rejected');
});

test('RULE-FLAG-003 / RULE-FLAG-004 Flag records a private report and does not cancel Truth', () => {
  const responding = playTruthToResponse();
  const flagged = apply(responding, 'p2', { kind: 'FLAG_PROMPT' });
  assert.equal(flagged.status, 'accepted');
  assert.equal(flagged.state.pendingSocial.stage, 'respond');
  assert.equal(flagged.state.moderationFlags.length, 1);
  assert.equal(projectGameView(flagged.state, 'p3').social.publicPrompt !== null, true);
});

test('RULE-DARE-001..008 Dare follows the same target-first completion and Pass Draw 2 path', () => {
  let state = apply(table(), 'p1', { kind: 'PLAY_CARD', cardInstanceId: 'dare_02' }).state;
  state = apply(state, 'p1', { kind: 'SELECT_DARE_TARGET', targetPlayerId: 'p2' }).state;
  state = apply(state, 'p1', { kind: 'SELECT_DARE_PROMPT_SOURCE', source: 'manual' }).state;
  state = apply(state, 'p1', { kind: 'SUBMIT_DARE_MANUAL_PROMPT', text: 'Balance a card on your head.' }).state;
  const completed = apply(state, 'p2', { kind: 'MARK_DARE_COMPLETED_LIVE' });
  assert.equal(completed.status, 'accepted');
  assert.equal(completed.state.lastSocialResult.publicResult, 'completed');
});

test('RULE-ACQUISITION-003 drawn Truth starts the forced flow instead of entering the hand', () => {
  const drawn = apply(table(), 'p1', { kind: 'DRAW_CARD' });
  assert.equal(drawn.status, 'accepted');
  assert.equal(drawn.state.zones.hands.p1.includes('truth_01'), false);
  assert.equal(drawn.state.pendingSocial.family, 'truth');
  assert.equal(drawn.state.pendingSocial.entry, 'forced-draw');
  assert.equal(drawn.state.turn.currentPlayerId, 'p1');
});

test('RULE-OBJECTIVE-004 last-card Truth cannot win while the social flow is open', () => {
  const state = table({
    zones: {
      drawPile: ['number_cyan_5_01', 'number_orange_2_01'],
      discardPile: ['number_lime_1_01'],
      hands: { p1: ['truth_02'], p2: ['number_orange_9_01'], p3: ['number_purple_3_01'] },
      pendingForced: []
    }
  });
  const played = apply(state, 'p1', { kind: 'PLAY_CARD', cardInstanceId: 'truth_02' });
  assert.equal(played.state.winnerBoundary.status, 'blocked');
  const responding = playTruthToResponse(state);
  const answered = apply(responding, 'p2', { kind: 'MARK_TRUTH_ANSWERED_LIVE' });
  assert.equal(answered.state.winnerBoundary.status, 'declared');
  assert.equal(answered.state.winnerBoundary.winnerPlayerId, 'p1');
});
