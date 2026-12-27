import assert from 'node:assert/strict';
import test from 'node:test';

import {
  projectGameView,
  resolvePlayableEngineCommand,
  runEngineTransition
} from '../packages/game-engine/src/index.ts';

function table(drawCard) {
  return {
    gameId: 'pr16-forced',
    revision: 0,
    players: [
      { playerId: 'p1', seat: 0, displayName: 'Ada' },
      { playerId: 'p2', seat: 1, displayName: 'Ben' },
      { playerId: 'p3', seat: 2, displayName: 'Cara' }
    ],
    zones: {
      drawPile: [drawCard, 'number_cyan_5_01', 'number_orange_9_01'],
      discardPile: ['number_lime_1_01'],
      hands: { p1: ['number_purple_8_01'], p2: ['number_lime_2_01'], p3: ['number_orange_4_01'] },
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

function apply(state, actorPlayerId, command) {
  return runEngineTransition({
    state,
    command,
    ...resolvePlayableEngineCommand({ actorPlayerId, command })
  });
}

function draw(state) {
  return apply(state, 'p1', { kind: 'DRAW_CARD' });
}

test('a player with no legal hand play can draw and resolve TAG, Hijack, Taboo, DIG ME, Duel, Paranoia and Machiavelli', () => {
  const tag = draw(table('tag_01'));
  assert.equal(tag.status, 'accepted');
  assert.equal(tag.state.pendingEffect?.family, 'tag');
  const tagged = apply(tag.state, 'p1', { kind: 'SELECT_EFFECT_TARGET', targetPlayerId: 'p2' });
  assert.equal(tagged.status, 'accepted');
  assert.equal(tagged.state.pendingEffect, null);
  assert.equal(tagged.state.zones.hands.p2.includes('number_cyan_5_01'), true);

  const hijack = draw(table('hijack_01'));
  const swapped = apply(hijack.state, 'p1', { kind: 'SELECT_EFFECT_TARGET', targetPlayerId: 'p3' });
  assert.equal(swapped.status, 'accepted');
  assert.equal(swapped.state.players.find((player) => player.playerId === 'p1').seat, 2);
  assert.equal(swapped.state.turn.currentPlayerId, 'p3');

  const taboo = draw(table('taboo_01'));
  const tabooTarget = apply(taboo.state, 'p1', { kind: 'SELECT_EFFECT_TARGET', targetPlayerId: 'p2' });
  const tabooPrompt = apply(tabooTarget.state, 'p1', { kind: 'SUBMIT_EFFECT_PROMPT', text: 'Will you answer yes to this Taboo?' });
  const tabooYes = apply(tabooPrompt.state, 'p2', { kind: 'ANSWER_TABOO_YES' });
  assert.equal(tabooYes.status, 'accepted');
  assert.equal(tabooYes.state.pendingEffect, null);

  const dig = draw(table('dig_me'));
  const digTarget = apply(dig.state, 'p1', { kind: 'SELECT_EFFECT_TARGET', targetPlayerId: 'p2' });
  const digPrompt = apply(digTarget.state, 'p1', { kind: 'SUBMIT_EFFECT_PROMPT', text: 'What do you think about me?' });
  const digAnswer = apply(digPrompt.state, 'p2', { kind: 'SUBMIT_DIG_ME_ANSWER', text: 'You are competitive.' });
  assert.equal(digAnswer.status, 'accepted');

  const duel = draw(table('duel_01'));
  const duelSource = apply(duel.state, 'p1', { kind: 'SELECT_DUEL_PROMPT_SOURCE', text: 'Which answer fits this shared Duel question?' });
  const duelTarget = apply(duelSource.state, 'p1', { kind: 'SELECT_EFFECT_TARGET', targetPlayerId: 'p2' });
  const duelTimer = apply(duelTarget.state, 'p1', { kind: 'SELECT_DUEL_TIMER', timerChoice: '30' });
  const duelA = apply(duelTimer.state, 'p1', { kind: 'MARK_DUEL_ANSWERED_LIVE' });
  const duelB = apply(duelA.state, 'p2', { kind: 'MARK_DUEL_ANSWERED_LIVE' });
  const badVote = apply(duelB.state, 'p3', { kind: 'DUEL_VOTE', candidatePlayerId: 'p3' });
  assert.equal(badVote.status, 'rejected');
  assert.equal(badVote.reason, 'INVALID_DUEL_CANDIDATE');
  const duelVote = apply(duelB.state, 'p3', { kind: 'DUEL_VOTE', candidatePlayerId: 'p1' });
  assert.equal(duelVote.status, 'accepted');
  assert.equal(duelVote.state.pendingEffect, null);
  assert.equal(duelVote.state.lastDuelResult?.winnerPlayerId, 'p1');
  assert.equal(duelVote.state.winnerBoundary.status === 'declared', false);

  const paranoia = draw(table('paranoia_01'));
  const paranoiaSource = apply(paranoia.state, 'p1', { kind: 'SELECT_PARANOIA_PROMPT_SOURCE', source: 'manual', text: 'What personal question should this table face?' });
  const paranoiaTarget = apply(paranoiaSource.state, 'p1', { kind: 'SELECT_EFFECT_TARGET', targetPlayerId: 'p2' });
  const paranoiaMode = apply(paranoiaTarget.state, 'p1', { kind: 'SELECT_PARANOIA_MODE', mode: 'classic' });
  const named = apply(paranoiaMode.state, 'p2', { kind: 'NAME_PARANOIA_ANSWER_PLAYER', playerId: 'p3' });
  const revealed = apply(named.state, 'p3', { kind: 'DECIDE_PARANOIA_REVEAL', reveal: true });
  assert.equal(revealed.status, 'accepted');
  assert.equal(revealed.state.pendingEffect, null);

  const mach = draw(table('machiavelli'));
  const chosen = apply(mach.state, 'p1', { kind: 'SELECT_MACHIAVELLI_EFFECT', choice: 'convert_the_weak' });
  assert.equal(chosen.status, 'accepted');
  assert.equal(chosen.state.convertedSkipToDraw, true);
});

test('Chaos, Truth or Chaos and Reverse Confession all resolve cleanly under owner-approved rules', () => {
  const chaos = draw(table('chaos_01'));
  assert.equal(chaos.status, 'accepted');
  assert.equal(chaos.state.pendingEffect, null);
  assert.ok(chaos.state.lastChaosResult?.chaosEffect === 'blind_swap' || chaos.state.lastChaosResult?.chaosEffect === 'reverse_order');
  const toc = draw(table('truth_or_chaos_01'));
  const asked = apply(toc.state, 'p1', { kind: 'SELECT_TRUTH_OR_CHAOS_QUESTION', text: 'YES or NO: do you like this table question?' });
  assert.equal(asked.status, 'accepted');
  assert.equal(asked.state.pendingEffect?.stage, 'consensus');
  const p2Choice = apply(asked.state, 'p2', { kind: 'SUBMIT_TRUTH_OR_CHAOS_CHOICE', choice: 'yes' });
  const p3Choice = apply(p2Choice.state, 'p3', { kind: 'SUBMIT_TRUTH_OR_CHAOS_CHOICE', choice: 'yes' });
  assert.equal(p3Choice.status, 'accepted');
  assert.equal(p3Choice.state.pendingEffect, null);
  const confession = draw(table('reverse_confession_01'));
  const target = apply(confession.state, 'p1', { kind: 'SELECT_EFFECT_TARGET', targetPlayerId: 'p2' });
  const prompt = apply(target.state, 'p1', { kind: 'SUBMIT_EFFECT_PROMPT', text: 'Give one confession about yourself.' });
  const given = apply(prompt.state, 'p2', { kind: 'SUBMIT_REVERSE_CONFESSION', text: 'A confession about the chosen target.' });
  assert.equal(given.status, 'accepted');
  assert.equal(given.state.pendingEffect, null);
  assert.equal(given.state.lastReverseConfessionResult?.publicResult, 'confessed');
});

test('TAG and Duel projections expose authorized controls only to the acting player', () => {
  const tag = draw(table('tag_01'));
  const actor = projectGameView(tag.state, 'p1');
  const other = projectGameView(tag.state, 'p2');
  assert.equal(actor.activeEffect, 'TAG');
  assert.equal(actor.availableActions.canSelectTarget, true);
  assert.equal(actor.availableActions.canSelectEffectTarget, true);
  assert.equal(other.availableActions.canSelectTarget, false);
  assert.equal(other.availableActions.canSelectEffectTarget, false);
  const duel = draw(table('duel_01'));
  assert.equal(projectGameView(duel.state, 'p1').availableActions.canSelectPromptSource, true);
  assert.equal(projectGameView(duel.state, 'p2').availableActions.canSelectPromptSource, false);
});

test('Web and Telegram projections keep Pass available when the penalty draw starts with Paranoia', () => {
  const drawn = draw(table('truth_01'));
  const targeted = apply(drawn.state, 'p1', { kind: 'SELECT_TRUTH_TARGET', targetPlayerId: 'p2' });
  const sourced = apply(targeted.state, 'p1', { kind: 'SELECT_TRUTH_PROMPT_SOURCE', source: 'manual' });
  const prompted = apply(sourced.state, 'p1', { kind: 'SUBMIT_TRUTH_MANUAL_PROMPT', text: 'What harmless talent would surprise this group?' });
  const committed = apply(prompted.state, 'p1', { kind: 'COMMIT_SOCIAL_PROMPT' });
  const view = projectGameView({
    ...committed.state,
    zones: { ...committed.state.zones, drawPile: ['paranoia_01', 'number_cyan_5_01'] }
  }, 'p2');
  assert.equal(view.availableActions.canPass, true);
});

test('Hijack takeover clears pendingEffect and moves hijack to discardPile on both play and draw', () => {
  const afterPlay = (() => {
    const drawn = draw(table('hijack_01'));
    const targeted = apply(drawn.state, 'p1', { kind: 'SELECT_EFFECT_TARGET', targetPlayerId: 'p2' });
    assert.equal(targeted.status, 'accepted');
    assert.equal(targeted.state.pendingEffect?.family, 'hijack');
    assert.equal(targeted.state.pendingEffect?.stage, 'takeover');
    assert.equal(targeted.state.turn?.currentPlayerId, 'p2');
    const played = apply(targeted.state, 'p2', { kind: 'PLAY_CARD', cardInstanceId: 'number_lime_2_01' });
    assert.equal(played.status, 'accepted');
    return played.state;
  })();
  assert.equal(afterPlay.pendingEffect, null);
  assert.deepEqual(afterPlay.zones.pendingForced, []);
  assert.equal(afterPlay.zones.discardPile.includes('hijack_01'), true);
  assert.equal(afterPlay.zones.discardPile.at(-1), 'number_lime_2_01');
  assert.equal(afterPlay.turn?.currentPlayerId, 'p1');
  const allAfterPlay = [
    ...afterPlay.zones.drawPile,
    ...afterPlay.zones.discardPile,
    ...afterPlay.zones.pendingForced,
    ...Object.values(afterPlay.zones.hands).flat()
  ];
  assert.equal(allAfterPlay.length, 7);
  assert.equal(new Set(allAfterPlay).size, 7);

  const afterDraw = (() => {
    const drawn = draw(table('hijack_01'));
    const targeted = apply(drawn.state, 'p1', { kind: 'SELECT_EFFECT_TARGET', targetPlayerId: 'p2' });
    const drew = apply(targeted.state, 'p2', { kind: 'DRAW_CARD' });
    assert.equal(drew.status, 'accepted');
    return drew.state;
  })();
  assert.equal(afterDraw.pendingEffect, null);
  assert.deepEqual(afterDraw.zones.pendingForced, []);
  assert.equal(afterDraw.zones.discardPile.includes('hijack_01'), true);
  assert.equal(afterDraw.turn?.currentPlayerId, 'p1');
  const allAfterDraw = [
    ...afterDraw.zones.drawPile,
    ...afterDraw.zones.discardPile,
    ...afterDraw.zones.pendingForced,
    ...Object.values(afterDraw.zones.hands).flat()
  ];
  assert.equal(allAfterDraw.length, 7);
  assert.equal(new Set(allAfterDraw).size, 7);
});
