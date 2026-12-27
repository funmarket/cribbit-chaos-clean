import assert from 'node:assert/strict';
import test from 'node:test';

import {
  applyBlindSwap,
  applyChaosEffect,
  applyChaosReverseOrder,
  canonicalDeckInstanceIds,
  projectGameView,
  resolvePlayableEngineCommand,
  runEngineTransition,
  selectChaosEffectKind
} from '../packages/game-engine/src/index.ts';

function baseState(overrides = {}) {
  return {
    gameId: 'chaos-gate-a',
    revision: 0,
    players: [
      { playerId: 'p1', seat: 0, displayName: 'Ada' },
      { playerId: 'p2', seat: 1, displayName: 'Ben' },
      { playerId: 'p3', seat: 2, displayName: 'Cara' }
    ],
    zones: {
      drawPile: ['chaos_01', 'number_cyan_5_01', 'number_cyan_6_01'],
      discardPile: ['number_lime_1_01'],
      hands: {
        p1: ['number_lime_2_01', 'number_lime_3_01', 'number_lime_4_01', 'number_lime_5_01'],
        p2: ['number_orange_1_01', 'number_orange_2_01'],
        p3: ['truth_01']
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

function findEntropyFor(kind) {
  for (let entropy = 0; entropy < 1000; entropy += 1) {
    if (selectChaosEffectKind(entropy) === kind) return entropy;
  }
  throw new Error(`No entropy found for ${kind}`);
}

test('RULE-CHAOS-005 selects Blind Swap and Reverse Order with equal 50/50 probability', () => {
  let blindSwapCount = 0;
  let reverseOrderCount = 0;
  for (let entropy = 0; entropy < 10000; entropy += 1) {
    const picked = selectChaosEffectKind(entropy);
    if (picked === 'blind_swap') blindSwapCount += 1;
    else if (picked === 'reverse_order') reverseOrderCount += 1;
    else assert.fail(`Unexpected Chaos effect ${picked}`);
  }
  assert.ok(Math.abs(blindSwapCount - reverseOrderCount) < 300, `Expected near 50/50 split, got blind_swap=${blindSwapCount} reverse_order=${reverseOrderCount}`);
  assert.equal(selectChaosEffectKind(42), selectChaosEffectKind(42));
});

test('RULE-CHAOS-REVERSE flips direction, persists until next Chaos, and clears on subsequent Chaos entry', () => {
  const reverseEntropy = findEntropyFor('reverse_order');
  const blindSwapEntropy = findEntropyFor('blind_swap');
  const first = runEngineTransition({
    state: baseState(),
    command: { kind: 'DRAW_CARD' },
    ...resolvePlayableEngineCommand({ actorPlayerId: 'p1', command: { kind: 'DRAW_CARD' }, entropy: reverseEntropy })
  });
  assert.equal(first.status, 'accepted');
  assert.equal(first.state.pendingEffect, null);
  assert.equal(first.state.chaosReverseActive, true);
  assert.equal(first.state.turn.direction, 'counterclockwise');
  assert.equal(first.state.lastChaosResult?.chaosEffect, 'reverse_order');
  assert.equal(first.state.persistentEffects.some((effect) => effect.effectKind === 'chaos-reverse-order'), true);
  assert.equal(first.state.turn.currentPlayerId, 'p3');

  const second = runEngineTransition({
    state: {
      ...first.state,
      zones: { ...first.state.zones, drawPile: ['chaos_02', ...first.state.zones.drawPile] },
      turn: { ...first.state.turn, currentPlayerId: 'p1' }
    },
    command: { kind: 'DRAW_CARD' },
    ...resolvePlayableEngineCommand({ actorPlayerId: 'p1', command: { kind: 'DRAW_CARD' }, entropy: blindSwapEntropy })
  });
  assert.equal(second.status, 'accepted');
  assert.equal(second.state.pendingEffect, null);
  assert.equal(second.state.chaosReverseActive, false);
  assert.equal(second.state.turn.direction, 'clockwise');
  assert.equal(second.state.lastChaosResult?.chaosEffect, 'blind_swap');
  assert.equal(second.state.persistentEffects.some((effect) => effect.effectKind === 'chaos-reverse-order'), false);
});

test('RULE-BLIND-SWAP-006/007 routes to physical seat-left independent of turn direction, transfers <=3 cards simultaneously, and never auto-triggers transferred specials', () => {
  const blindSwapEntropy = findEntropyFor('blind_swap');
  const initial = baseState({
    turn: { currentPlayerId: 'p1', direction: 'counterclockwise', activeColor: 'lime', round: 1 },
    zones: {
      drawPile: ['chaos_01', 'number_cyan_5_01'],
      discardPile: ['number_lime_1_01'],
      hands: {
        p1: ['number_lime_2_01', 'number_lime_3_01', 'number_lime_4_01', 'number_lime_5_01'],
        p2: ['number_orange_1_01', 'paranoia_01'],
        p3: ['truth_01']
      },
      pendingForced: []
    }
  });
  const drawn = runEngineTransition({
    state: initial,
    command: { kind: 'DRAW_CARD' },
    ...resolvePlayableEngineCommand({ actorPlayerId: 'p1', command: { kind: 'DRAW_CARD' }, entropy: blindSwapEntropy })
  });
  assert.equal(drawn.status, 'accepted');
  assert.equal(drawn.state.pendingEffect, null);
  assert.equal(drawn.state.pendingSocial ?? null, null);
  assert.deepEqual(drawn.state.forcedQueue, []);
  assert.equal(drawn.state.winnerBoundary.status, 'ready');

  // Seat 0 (p1) -> Seat 1 (p2): p1 had 4, retains 1, sends 3 to p2.
  // Seat 1 (p2) -> Seat 2 (p3): p2 had 2 (<3), retains 0, sends all 2 to p3.
  // Seat 2 (p3) -> Seat 0 (p1): p3 had 1 (<3), retains 0, sends all 1 (truth_01) to p1.
  const p1Hand = drawn.state.zones.hands.p1;
  const p2Hand = drawn.state.zones.hands.p2;
  const p3Hand = drawn.state.zones.hands.p3;
  assert.equal(p1Hand.length, 2); // 1 retained + 1 from p3
  assert.equal(p2Hand.length, 3); // 0 retained + 3 from p1
  assert.equal(p3Hand.length, 2); // 0 retained + 2 from p2
  assert.equal(p1Hand.includes('truth_01'), true);
  assert.equal(p3Hand.includes('paranoia_01'), true);
  assert.equal(p3Hand.includes('number_orange_1_01'), true);

  // Projections expose Chaos recap without marking Chaos as an active effect
  const view = projectGameView(drawn.state, 'p1');
  assert.equal(view.activeEffect, null);
  assert.equal(view.effect?.family, 'chaos');
  assert.equal(view.effect?.stage, 'resolved');
  assert.equal(view.effect?.publicResult, 'blind_swap');
});

test('RULE-BLIND-SWAP playing Chaos as last card commits simultaneous swap before win check (no mid-transfer win)', () => {
  const blindSwapEntropy = findEntropyFor('blind_swap');
  const initial = baseState({
    zones: {
      drawPile: ['number_cyan_5_01'],
      discardPile: ['number_lime_1_01'],
      hands: {
        p1: ['chaos_01'],
        p2: ['number_orange_1_01', 'number_orange_2_01', 'number_orange_3_01', 'number_orange_4_01'],
        p3: ['number_purple_1_01', 'number_purple_2_01', 'number_purple_3_01', 'number_purple_4_01']
      },
      pendingForced: []
    }
  });
  const played = runEngineTransition({
    state: initial,
    command: { kind: 'PLAY_CARD', cardInstanceId: 'chaos_01' },
    ...resolvePlayableEngineCommand({ actorPlayerId: 'p1', command: { kind: 'PLAY_CARD', cardInstanceId: 'chaos_01' }, entropy: blindSwapEntropy })
  });
  assert.equal(played.status, 'accepted');
  assert.equal(played.state.winnerBoundary.status, 'ready');
  assert.equal(played.state.zones.hands.p1.length, 3);
  assert.equal(played.state.zones.hands.p2.length, 1);
  assert.equal(played.state.zones.hands.p3.length, 4);
  assert.equal(played.state.turn.currentPlayerId, 'p2');
});

test('RULE-CHAOS-005 / RULE-BLIND-SWAP conserves all 133 physical cards across both effects', () => {
  const all = canonicalDeckInstanceIds();
  const initial = baseState({
    zones: {
      drawPile: ['chaos_01', 'chaos_02', ...all.filter((id) => !['chaos_01', 'chaos_02', 'number_lime_1_01', 'number_lime_2_01', 'number_lime_3_01', 'number_lime_4_01', 'number_orange_1_01', 'number_orange_2_01', 'number_purple_1_01'].includes(id))],
      discardPile: ['number_lime_1_01'],
      hands: {
        p1: ['number_lime_2_01', 'number_lime_3_01', 'number_lime_4_01'],
        p2: ['number_orange_1_01', 'number_orange_2_01'],
        p3: ['number_purple_1_01']
      },
      pendingForced: []
    }
  });
  const s1 = runEngineTransition({
    state: initial,
    command: { kind: 'DRAW_CARD' },
    ...resolvePlayableEngineCommand({ actorPlayerId: 'p1', command: { kind: 'DRAW_CARD' }, entropy: findEntropyFor('blind_swap') })
  });
  assert.equal(s1.status, 'accepted');
  const s2 = runEngineTransition({
    state: { ...s1.state, turn: { ...s1.state.turn, currentPlayerId: 'p2' } },
    command: { kind: 'DRAW_CARD' },
    ...resolvePlayableEngineCommand({ actorPlayerId: 'p2', command: { kind: 'DRAW_CARD' }, entropy: findEntropyFor('reverse_order') })
  });
  assert.equal(s2.status, 'accepted');
  const combined = [
    ...s2.state.zones.drawPile,
    ...s2.state.zones.discardPile,
    ...Object.values(s2.state.zones.hands).flat(),
    ...(s2.state.zones.pendingForced ?? [])
  ];
  assert.equal(combined.length, 133);
  assert.equal(new Set(combined).size, 133);
});

test('direct applyChaosEffect, applyBlindSwap, and applyChaosReverseOrder reject when Chaos is not active', () => {
  const idle = baseState();
  assert.equal(applyChaosEffect(idle, 1).status, 'rejected');
  assert.equal(applyBlindSwap(idle, 1).status, 'rejected');
  assert.equal(applyChaosReverseOrder(idle).status, 'rejected');
});
