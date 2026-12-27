import assert from 'node:assert/strict';
import test from 'node:test';

import { projectGameView, resolvePlayableEngineCommand, runEngineTransition } from '../packages/game-engine/src/index.ts';
import { renderEffectControls } from '../packages/ui/src/effect-controls.ts';
import { GameTable } from '../packages/ui/src/game-table.ts';

function table() {
  return {
    gameId: 'tg-proj',
    revision: 0,
    players: [
      { playerId: 'p1', seat: 0, displayName: 'Ada' },
      { playerId: 'p2', seat: 1, displayName: 'Ben' }
    ],
    zones: {
      drawPile: ['tag_01', 'number_cyan_5_01'],
      discardPile: ['number_lime_1_01'],
      hands: { p1: ['number_purple_8_01'], p2: ['number_lime_2_01'] },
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

test('Telegram shared projection renders TAG target controls for the authorized actor only', () => {
  const command = { kind: 'DRAW_CARD' };
  const drawn = runEngineTransition({
    state: table(),
    command,
    ...resolvePlayableEngineCommand({ actorPlayerId: 'p1', command })
  });
  assert.equal(drawn.status, 'accepted');
  const actor = projectGameView(drawn.state, 'p1');
  const other = projectGameView(drawn.state, 'p2');
  const actorHtml = GameTable(actor, { selectedCardId: null, openEffect: null, colorChooserOpen: false }, 'telegram');
  const otherHtml = GameTable(other, { selectedCardId: null, openEffect: null, colorChooserOpen: false }, 'telegram');
  assert.match(actorHtml, /data-action="select-social-target"/);
  assert.match(renderEffectControls(actor, 'telegram'), /Ben/);
  assert.equal(other.availableActions.canSelectEffectTarget, false);
  assert.equal(otherHtml.includes('data-action="select-social-target"'), false);
  assert.equal(actor.currentPlayer.hand.some((card) => other.currentPlayer.hand.some((otherCard) => otherCard.instanceId === card.instanceId)), false);
});

test('Telegram shared projection renders approved Chaos, Truth or Chaos, Reverse Confession, and Duel 15/30/60s controls with actor isolation', () => {
  const makeState = (drawCard) => ({
    ...table(),
    players: [
      { playerId: 'p1', seat: 0, displayName: 'Ada' },
      { playerId: 'p2', seat: 1, displayName: 'Ben' },
      { playerId: 'p3', seat: 2, displayName: 'Cara' }
    ],
    zones: {
      drawPile: [drawCard, 'number_cyan_5_01', 'number_orange_9_01'],
      discardPile: ['number_lime_1_01'],
      hands: {
        p1: ['number_purple_8_01'],
        p2: ['number_lime_2_01'],
        p3: ['number_orange_4_01']
      },
      pendingForced: []
    }
  });
  const apply = (state, actorPlayerId, command, nowEpochMs = Date.now()) =>
    runEngineTransition({ state, command, ...resolvePlayableEngineCommand({ actorPlayerId, command, nowEpochMs }) });

  // Chaos recap in Telegram
  const chaos = apply(makeState('chaos_01'), 'p1', { kind: 'DRAW_CARD' });
  assert.equal(chaos.status, 'accepted');
  const chaosTg = GameTable(projectGameView(chaos.state, 'p1'), { selectedCardId: null, openEffect: null, colorChooserOpen: false }, 'telegram');
  assert.match(chaosTg, /data-chaos-recap/);

  // Truth or Chaos consensus in Telegram: non-instigators get yes/no, instigator does not
  const toc = apply(makeState('truth_or_chaos_01'), 'p1', { kind: 'DRAW_CARD' });
  const tocAsked = apply(toc.state, 'p1', { kind: 'SELECT_TRUTH_OR_CHAOS_QUESTION', text: 'YES or NO: would you sing right now?' });
  const instigatorTg = GameTable(projectGameView(tocAsked.state, 'p1'), { selectedCardId: null, openEffect: null, colorChooserOpen: false }, 'telegram');
  const voterTg = GameTable(projectGameView(tocAsked.state, 'p2'), { selectedCardId: null, openEffect: null, colorChooserOpen: false }, 'telegram');
  assert.equal(instigatorTg.includes('data-effect-choice="yes"'), false);
  assert.match(voterTg, /data-effect-choice="yes"/);
  assert.match(voterTg, /data-effect-choice="no"/);

  // Reverse Confession in Telegram: target gets answer form, actor does not
  const rc = apply(makeState('reverse_confession_01'), 'p1', { kind: 'DRAW_CARD' });
  const rcTarget = apply(rc.state, 'p1', { kind: 'SELECT_EFFECT_TARGET', targetPlayerId: 'p2' });
  const rcPrompt = apply(rcTarget.state, 'p1', { kind: 'SUBMIT_EFFECT_PROMPT', text: 'Give one confession about yourself.' });
  const rcTargetTg = GameTable(projectGameView(rcPrompt.state, 'p2'), { selectedCardId: null, openEffect: null, colorChooserOpen: false }, 'telegram');
  const rcActorTg = GameTable(projectGameView(rcPrompt.state, 'p1'), { selectedCardId: null, openEffect: null, colorChooserOpen: false }, 'telegram');
  assert.match(rcTargetTg, /data-effect-form="answer"/);
  assert.equal(rcActorTg.includes('data-effect-form="answer"'), false);

  // Duel 15/30/60s timer + server deadline in Telegram
  const duel = apply(makeState('duel_01'), 'p1', { kind: 'DRAW_CARD' });
  const duelPrompt = apply(duel.state, 'p1', { kind: 'SELECT_DUEL_PROMPT_SOURCE', text: 'Best movie sequel of all time?' });
  const duelTarget = apply(duelPrompt.state, 'p1', { kind: 'SELECT_EFFECT_TARGET', targetPlayerId: 'p2' });
  const duelTimerTg = GameTable(projectGameView(duelTarget.state, 'p1'), { selectedCardId: null, openEffect: null, colorChooserOpen: false }, 'telegram');
  const duelOtherTg = GameTable(projectGameView(duelTarget.state, 'p2'), { selectedCardId: null, openEffect: null, colorChooserOpen: false }, 'telegram');
  assert.match(duelTimerTg, /data-effect-choice="15"/);
  assert.match(duelTimerTg, /data-effect-choice="30"/);
  assert.match(duelTimerTg, /data-effect-choice="60"/);
  assert.equal(duelOtherTg.includes('data-effect-choice="15"'), false);
});

test('armed Ghost is face-down in both table renderers and only its owner can flip', () => {
  const start = table();
  const state = { ...start, zones: { ...start.zones, hands: { ...start.zones.hands, p1: ['ghost', 'number_purple_8_01'] } } };
  const apply = (state, actorPlayerId, command) => runEngineTransition({ state, command, ...resolvePlayableEngineCommand({ actorPlayerId, command }) });
  const armed = apply(state, 'p1', { kind: 'PLAY_CARD', cardInstanceId: 'ghost' });
  assert.equal(armed.status, 'accepted');
  const presentation = { selectedCardId: null, openEffect: null, colorChooserOpen: false };
  for (const surface of ['web', 'telegram']) {
    const owner = GameTable(projectGameView(armed.state, 'p1'), presentation, surface);
    const other = GameTable(projectGameView(armed.state, 'p2'), presentation, surface);
    assert.match(owner, /data-action="activate-ghost"/);
    assert.doesNotMatch(other, /data-action="activate-ghost"/);
    assert.doesNotMatch(other, /data-card-id="ghost"/);
  }
  const activated = apply(armed.state, 'p1', { kind: 'ACTIVATE_GHOST' });
  assert.equal(activated.status, 'accepted');
  assert.equal(activated.state.turn.currentPlayerId, 'p2');
  assert.equal(projectGameView(activated.state, 'p2').discardCard.instanceId, 'ghost');
  assert.equal(projectGameView(activated.state, 'p1').availableActions.canActivateGhost, false);
});
