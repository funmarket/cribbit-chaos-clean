import test from 'node:test';
import assert from 'node:assert/strict';
import {
  acquirePhysicalDraws,
  canonicalDeckInstanceIds,
  createWaitingGameState,
  isCanonicalHandPlayEligible,
  isExecutableCardPlay,
  projectGameView,
  resolvePlayableEngineCommand,
  runEngineTransition,
  startPlayableGame
} from '../packages/game-engine/src/index.ts';

function activeState(overrides = {}) {
  return {
    gameId: 'eng002-game',
    revision: 4,
    players: [
      { playerId: 'p1', seat: 0, displayName: 'Ada' },
      { playerId: 'p2', seat: 1, displayName: 'Ben' }
    ],
    zones: {
      drawPile: ['number_cyan_5_01'],
      discardPile: ['number_lime_1_01'],
      hands: { p1: ['number_lime_2_01', 'skip_01'], p2: [] },
      ...(overrides.zones ?? {})
    },
    rootFlow: null,
    continuations: [],
    persistentEffects: [],
    deadlines: [],
    winnerBoundary: { status: 'ready' },
    lifecycle: { phase: 'active', hostPlayerId: 'p1' },
    turn: { currentPlayerId: 'p1', direction: 'clockwise', activeColor: 'lime', round: 1 },
    ...overrides
  };
}

test('ENG-002 opening setup may deal a Special and never auto-triggers it', () => {
  const waiting = createWaitingGameState({ sessionId: 'opening-special', hostPlayerId: 'p1', hostDisplayName: 'Ada' });
  const joined = {
    ...waiting,
    players: [...waiting.players, { playerId: 'p2', seat: 1, displayName: 'Ben' }],
    zones: { ...waiting.zones, hands: { ...waiting.zones.hands, p2: [] } }
  };
  const deck = canonicalDeckInstanceIds().filter((id) => id !== 'skip_01');
  deck.unshift('skip_01');
  const started = startPlayableGame({ state: joined, shuffledDeck: deck });
  assert.equal(started.status, 'accepted');
  assert.equal(started.state.zones.hands.p1.includes('skip_01'), true);
  assert.equal(started.state.rootFlow, null);
  assert.equal(started.state.lifecycle?.phase, 'active');
});

test('ENG-002 permits a canonical Special over a regular Play pile top', () => {
  const state = activeState();
  assert.equal(isCanonicalHandPlayEligible(state, 'p1', 'skip_01'), true);
  const projection = projectGameView(state, 'p1');
  assert.equal(isExecutableCardPlay(state, 'p1', 'skip_01'), true);
  assert.equal(projection.availableActions.playableCardIds.includes('skip_01'), true);
});

test('ENG-002 blocks direct Special stacking after a preceding Special', () => {
  const state = activeState({
    zones: {
      drawPile: ['number_cyan_5_01'],
      discardPile: ['number_lime_1_01', 'skip_01'],
      hands: { p1: ['reverse_01'], p2: [] }
    }
  });
  assert.equal(isCanonicalHandPlayEligible(state, 'p1', 'reverse_01'), false);
});

test('ENG-002 arms face-down, activates separately and consumes 2 personal Ghost turns with no normal draw and rejects unknown card IDs without mutating state', () => {
  const ghostState = activeState({
    zones: {
      drawPile: ['number_cyan_5_01', 'number_orange_9_01'],
      discardPile: ['number_lime_1_01'],
      hands: { p1: ['ghost', 'number_orange_3_01'], p2: ['number_lime_2_01', 'number_purple_4_01'] }
    }
  });
  const playGhost = { kind: 'PLAY_CARD', cardInstanceId: 'ghost' };
  const ghosted = runEngineTransition({
    state: ghostState,
    command: playGhost,
    ...resolvePlayableEngineCommand({ actorPlayerId: 'p1', command: playGhost })
  });
  assert.equal(ghosted.status, 'accepted');
  assert.equal(ghosted.state.ghostTurnsRemaining?.p1, undefined);
  assert.equal(projectGameView(ghosted.state, 'p1').availableActions.canActivateGhost, true);
  assert.equal(projectGameView(ghosted.state, 'p2').availableActions.canActivateGhost, false);
  assert.equal(projectGameView(ghosted.state, 'p2').discardCard.family, 'face-down');
  assert.equal(projectGameView(ghosted.state, 'p2').resolvedDiscard.some(card => card.instanceId === 'ghost'), false);
  const activate = { kind: 'ACTIVATE_GHOST' };
  const unauthorized = runEngineTransition({ state: ghosted.state, command: activate, ...resolvePlayableEngineCommand({ actorPlayerId: 'p2', command: activate }) });
  assert.equal(unauthorized.status, 'rejected');
  assert.deepEqual(unauthorized.state, ghosted.state);
  assert.equal(ghosted.state.turn?.currentPlayerId, 'p2');

  const p2Play = { kind: 'PLAY_CARD', cardInstanceId: 'number_lime_2_01' };
  const backToP1 = runEngineTransition({
    state: ghosted.state,
    command: p2Play,
    ...resolvePlayableEngineCommand({ actorPlayerId: 'p2', command: p2Play })
  });
  assert.equal(backToP1.status, 'accepted');
  assert.equal(backToP1.state.turn?.currentPlayerId, 'p1');
  assert.equal(projectGameView(backToP1.state, 'p1').availableActions.canDraw, true);
  const activated = runEngineTransition({ state: backToP1.state, command: activate, ...resolvePlayableEngineCommand({ actorPlayerId: 'p1', command: activate }) });
  assert.equal(activated.status, 'accepted');
  assert.equal(activated.state.ghostTurnsRemaining.p1, 2);
  assert.equal(activated.state.turn.currentPlayerId, 'p1');
  assert.equal(projectGameView(activated.state, 'p2').resolvedDiscard.some(card => card.instanceId === 'ghost'), true);
  const duplicate = runEngineTransition({ state: activated.state, command: activate, ...resolvePlayableEngineCommand({ actorPlayerId: 'p1', command: activate }) });
  assert.equal(duplicate.status, 'rejected');
  const p1View = projectGameView(activated.state, 'p1');
  assert.equal(p1View.availableActions.canDraw, false);
  assert.equal(p1View.availableActions.canEndGhostTurn, true);

  const illegalDraw = runEngineTransition({
    state: activated.state,
    command: { kind: 'DRAW_CARD' },
    ...resolvePlayableEngineCommand({ actorPlayerId: 'p1', command: { kind: 'DRAW_CARD' } })
  });
  assert.equal(illegalDraw.status, 'rejected');
  assert.equal(illegalDraw.reason, 'GHOST_NO_NORMAL_DRAW');

  const ghostPass = runEngineTransition({
    state: activated.state,
    command: { kind: 'PASS_GHOST_TURN' },
    ...resolvePlayableEngineCommand({ actorPlayerId: 'p1', command: { kind: 'PASS_GHOST_TURN' } })
  });
  assert.equal(ghostPass.status, 'accepted');
  assert.equal(ghostPass.state.ghostTurnsRemaining?.p1, 1);
  assert.equal(ghostPass.state.turn?.currentPlayerId, 'p2');

  const otherDraw = runEngineTransition({
    state: ghostPass.state,
    command: { kind: 'DRAW_CARD' },
    ...resolvePlayableEngineCommand({ actorPlayerId: 'p2', command: { kind: 'DRAW_CARD' } })
  });
  assert.equal(otherDraw.status, 'accepted');
  assert.equal(otherDraw.state.turn.currentPlayerId, 'p1');
  assert.equal(otherDraw.state.ghostTurnsRemaining.p1, 1);
  const secondTurn = otherDraw.state;
  const secondPass = runEngineTransition({
    state: secondTurn,
    command: { kind: 'PASS_GHOST_TURN' },
    ...resolvePlayableEngineCommand({ actorPlayerId: 'p1', command: { kind: 'PASS_GHOST_TURN' } })
  });
  assert.equal(secondPass.status, 'accepted');
  assert.equal(secondPass.state.ghostTurnsRemaining?.p1, undefined);
  assert.equal(secondPass.state.persistentEffects.some(effect => effect.effectKind === 'ghost-active'), false);

  const unknownState = activeState({ zones: { drawPile: ['number_cyan_5_01'], discardPile: ['number_lime_1_01'], hands: { p1: ['nope_01'], p2: [] } } });
  const command = { kind: 'PLAY_CARD', cardInstanceId: 'nope_01' };
  const transition = runEngineTransition({
    state: unknownState,
    command,
    ...resolvePlayableEngineCommand({ actorPlayerId: 'p1', command })
  });
  assert.equal(transition.status, 'rejected');
  assert.deepEqual(transition.state.zones.hands.p1, ['nope_01']);
  assert.deepEqual(transition.state.zones.discardPile, ['number_lime_1_01']);
  assert.equal(transition.state.rootFlow, null);
  assert.equal(transition.state.turn?.currentPlayerId, 'p1');
});

test('ENG-002 never projects internal completion-policy identifiers as public challenge text', () => {
  const state = activeState({
    rootFlow: {
      rootFlowId: 'flow-1',
      stage: {
        stageId: 'stage-1',
        eligibleParticipantIds: ['p1'],
        acceptedSubmissions: [],
        pendingParticipantIds: ['p1'],
        deadlineId: null,
        completionPolicyRef: 'INTERNAL_POLICY_SHOULD_NOT_RENDER'
      },
      continuationIds: []
    }
  });
  const projection = projectGameView(state, 'p1');
  assert.equal(projection.activeEffect, null);
});

test('ENG-002 keeps Nope out of generic normal-turn eligibility', () => {
  const state = activeState({ zones: { drawPile: ['number_cyan_5_01'], discardPile: ['number_lime_1_01'], hands: { p1: ['nope_01'], p2: [] } } });
  assert.equal(isCanonicalHandPlayEligible(state, 'p1', 'nope_01'), false);
  assert.equal(projectGameView(state, 'p1').availableActions.playableCardIds.includes('nope_01'), false);
});

test('ENG-002 does not treat the Number beneath a preceding Special as transparent', () => {
  const state = activeState({
    zones: {
      drawPile: ['number_purple_5_01'],
      discardPile: ['number_lime_1_01', 'skip_01'],
      hands: { p1: ['number_cyan_1_01', 'number_lime_2_01'], p2: [] }
    }
  });
  assert.equal(isCanonicalHandPlayEligible(state, 'p1', 'number_cyan_1_01'), false);
  assert.equal(isCanonicalHandPlayEligible(state, 'p1', 'number_lime_2_01'), true);
});

test('ENG-002 keeps voluntary Draw available despite a legal hand play and ends the turn', () => {
  const state = activeState();
  const projection = projectGameView(state, 'p1');
  assert.equal(projection.availableActions.canDraw, true);
  const command = { kind: 'DRAW_CARD' };
  const transition = runEngineTransition({
    state,
    command,
    ...resolvePlayableEngineCommand({ actorPlayerId: 'p1', command })
  });
  assert.equal(transition.status, 'accepted');
  assert.deepEqual(transition.state.zones.hands.p1, ['number_lime_2_01', 'skip_01', 'number_cyan_5_01']);
  assert.equal(transition.state.turn?.currentPlayerId, 'p2');
  assert.equal(projectGameView(transition.state, 'p1').availableActions.playableCardIds.includes('number_cyan_5_01'), false);
});

test('armed and active Ghost stay in discard when the draw pile recycles', () => {
  let state = activeState({
    zones: { drawPile: [], discardPile: ['number_lime_1_01'], hands: { p1: ['ghost', 'number_orange_3_01'], p2: ['number_lime_2_01', 'number_purple_4_01'] } }
  });
  const apply = (state, actorPlayerId, command) => runEngineTransition({ state, command, ...resolvePlayableEngineCommand({ actorPlayerId, command }) });
  const armed = apply(state, 'p1', { kind: 'PLAY_CARD', cardInstanceId: 'ghost' });
  assert.equal(armed.status, 'accepted');
  const next = apply(armed.state, 'p2', { kind: 'PLAY_CARD', cardInstanceId: 'number_lime_2_01' });
  assert.equal(next.status, 'accepted');
  for (const phase of [next.state, apply(next.state, 'p1', { kind: 'ACTIVATE_GHOST' }).state]) {
    const draw = acquirePhysicalDraws({ state: phase, playerId: 'p2', count: 1, acquisition: 'penalty-draw' });
    assert.equal(draw.status, 'accepted');
    assert.deepEqual(draw.result.drawnCardIds, ['number_lime_1_01']);
    assert.deepEqual(draw.result.state.zones.discardPile, ['ghost', 'number_lime_2_01']);
  }
});
