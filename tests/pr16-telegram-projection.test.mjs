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
