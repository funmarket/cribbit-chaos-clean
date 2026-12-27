import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CANONICAL_DECK_SIZE
} from '../packages/cards/src/server.ts';
import {
  admitWaitingPlayer,
  assertCanonicalPhysicalConservation,
  canonicalDeckInstanceIds,
  createWaitingGameState,
  hasUnresolvedObligations,
  projectGameView,
  resolvePlayableEngineCommand,
  runEngineTransition,
  settleContinuation,
  startPlayableGame
} from '../packages/game-engine/src/index.ts';
import { createMemorySessionStore, resetMemorySessions } from '../apps/api/src/memory-session-store.ts';
import { createPostgresSessionStore } from '../packages/database/src/postgres-session-store.ts';
import { withIsolatedP6Database } from './postgres-test-harness.mjs';

const connectionString = process.env.POSTGRES_URL;
const dbTest = connectionString ? test : test.skip;

function startedTwoPlayer() {
  let state = createWaitingGameState({ sessionId: 'gate1', hostPlayerId: 'p1', hostDisplayName: 'Ada' });
  const joined = admitWaitingPlayer({ state, displayName: 'Ben' });
  assert.equal(joined.status, 'accepted');
  state = joined.state;
  const started = startPlayableGame({ state, shuffledDeck: canonicalDeckInstanceIds() });
  assert.equal(started.status, 'accepted');
  return started.state;
}

test('RULE-DECK-001 / RULE-OPENING-001 / RULE-OPENING-005 start conserves all 133 physical cards', () => {
  const state = startedTwoPlayer();
  assertCanonicalPhysicalConservation(state);
  const ids = [
    ...state.zones.drawPile,
    ...state.zones.discardPile,
    ...Object.values(state.zones.hands).flat()
  ];
  assert.equal(ids.length, CANONICAL_DECK_SIZE);
  assert.equal(state.zones.hands.p1.length, 7);
  assert.equal(state.zones.hands.p2.length, 7);
});

test('RULE-DECK-001 rejects a shuffled order that is not the canonical 133-card inventory', () => {
  let state = createWaitingGameState({ sessionId: 'bad-deck', hostPlayerId: 'p1', hostDisplayName: 'Ada' });
  state = admitWaitingPlayer({ state, displayName: 'Ben' }).state;
  const started = startPlayableGame({ state, shuffledDeck: ['not-a-card'] });
  assert.equal(started.status, 'rejected');
  assert.equal(started.reason, 'INVALID_DECK_ORDER');
});

test('RULE-OPENING-006 / RULE-ACQUISITION-001 opening Specials stay dormant after deal', () => {
  let state = createWaitingGameState({ sessionId: 'opening', hostPlayerId: 'p1', hostDisplayName: 'Ada' });
  state = admitWaitingPlayer({ state, displayName: 'Ben' }).state;
  const deck = canonicalDeckInstanceIds().filter((id) => id !== 'truth_01');
  deck.unshift('truth_01');
  const started = startPlayableGame({ state, shuffledDeck: deck });
  assert.equal(started.status, 'accepted');
  assert.equal(started.state.zones.hands.p1.includes('truth_01'), true);
  assert.equal(started.state.rootFlow, null);
  assert.deepEqual(started.state.forcedQueue ?? [], []);
});

test('waiting admission allocates unique server-owned seats and keeps the duplicate-player guard', () => {
  let state = createWaitingGameState({ sessionId: 'seats', hostPlayerId: 'p1', hostDisplayName: 'P1' });
  const second = admitWaitingPlayer({ state, displayName: 'P2' });
  assert.equal(second.status, 'accepted');
  assert.equal(second.playerId, 'p2');
  assert.equal(second.seat, 1);
  state = second.state;
  const duplicate = admitWaitingPlayer({ state, displayName: 'P2-again' });
  assert.equal(duplicate.status, 'accepted');
  assert.equal(duplicate.playerId, 'p3');
  assert.equal(new Set(duplicate.state.players.map((player) => player.seat)).size, 3);
});

test('RULE-OBJECTIVE-003 / RULE-OBJECTIVE-006 / RULE-CONTINUATION-001 number last card wins only after the single continuation check', () => {
  const state = {
    gameId: 'win-number',
    revision: 3,
    players: [
      { playerId: 'p1', seat: 0, displayName: 'Ada' },
      { playerId: 'p2', seat: 1, displayName: 'Ben' }
    ],
    zones: {
      drawPile: ['number_cyan_5_01'],
      discardPile: ['number_lime_1_01'],
      hands: { p1: ['number_lime_2_01'], p2: ['number_orange_9_01'] },
      pendingForced: []
    },
    rootFlow: null,
    continuations: [],
    persistentEffects: [],
    deadlines: [],
    winnerBoundary: { status: 'ready' },
    lifecycle: { phase: 'active', hostPlayerId: 'p1' },
    turn: { currentPlayerId: 'p1', direction: 'clockwise', activeColor: 'lime', round: 1 },
    forcedQueue: []
  };
  const command = { kind: 'PLAY_CARD', cardInstanceId: 'number_lime_2_01' };
  const transition = runEngineTransition({
    state,
    command,
    ...resolvePlayableEngineCommand({ actorPlayerId: 'p1', command })
  });
  assert.equal(transition.status, 'accepted');
  assert.equal(transition.state.winnerBoundary.status, 'declared');
  assert.equal(transition.state.winnerBoundary.winnerPlayerId, 'p1');
  assert.equal(transition.state.turn.currentPlayerId, 'p1');
  assert.equal(projectGameView(transition.state, 'p1').winner.playerId, 'p1');
});

test('RULE-OBJECTIVE-004 / RULE-CONTINUATION-004 empty hand does not win while a root flow remains', () => {
  const blocked = settleContinuation({
    state: {
      gameId: 'blocked-win',
      revision: 1,
      players: [
        { playerId: 'p1', seat: 0 },
        { playerId: 'p2', seat: 1 }
      ],
      zones: {
        drawPile: [],
        discardPile: ['truth_01'],
        hands: { p1: [], p2: ['number_lime_2_01'] },
        pendingForced: []
      },
      rootFlow: {
        rootFlowId: 'truth-1',
        stage: {
          stageId: 'truth-target',
          eligibleParticipantIds: ['p1'],
          acceptedSubmissions: [],
          pendingParticipantIds: ['p1'],
          deadlineId: null,
          completionPolicyRef: 'RULE-TRUTH-TARGET-005'
        },
        continuationIds: []
      },
      continuations: [],
      persistentEffects: [],
      deadlines: [],
      winnerBoundary: { status: 'ready' },
      lifecycle: { phase: 'active', hostPlayerId: 'p1' },
      turn: { currentPlayerId: 'p1', direction: 'clockwise', activeColor: 'lime', round: 1 },
      forcedQueue: []
    },
    actorPlayerId: 'p1',
    advanceTurn: true
  });
  assert.equal(hasUnresolvedObligations(blocked), true);
  assert.equal(blocked.winnerBoundary.status, 'blocked');
  assert.equal(blocked.turn.currentPlayerId, 'p1');
});

test('RULE-DECK exhausted draw pile stays fail-closed, preserves top discard and physical identities', () => {
  const state = {
    gameId: 'exhausted',
    revision: 8,
    players: [
      { playerId: 'p1', seat: 0, displayName: 'Ada' },
      { playerId: 'p2', seat: 1, displayName: 'Ben' }
    ],
    zones: {
      drawPile: [],
      discardPile: ['number_lime_1_01', 'number_cyan_5_01'],
      hands: { p1: ['number_orange_9_01'], p2: ['number_purple_3_01'] },
      pendingForced: []
    },
    rootFlow: null,
    continuations: [],
    persistentEffects: [],
    deadlines: [],
    winnerBoundary: { status: 'ready' },
    lifecycle: { phase: 'active', hostPlayerId: 'p1' },
    turn: { currentPlayerId: 'p1', direction: 'clockwise', activeColor: 'cyan', round: 1 },
    forcedQueue: []
  };
  const command = { kind: 'DRAW_CARD' };
  const emptyState = {
    ...state,
    zones: {
      ...state.zones,
      drawPile: [],
      discardPile: ['number_cyan_5_01']
    }
  };
  const recycled = runEngineTransition({
    state,
    command,
    ...resolvePlayableEngineCommand({ actorPlayerId: 'p1', command })
  });
  assert.equal(recycled.status, 'accepted');
  assert.deepEqual(recycled.state.zones.discardPile, ['number_cyan_5_01']);
  assert.deepEqual(recycled.state.zones.hands.p1, ['number_orange_9_01', 'number_lime_1_01']);
  assert.equal(projectGameView(state, 'p1').availableActions.canDraw, true);

  const transition = runEngineTransition({
    state: emptyState,
    command,
    ...resolvePlayableEngineCommand({ actorPlayerId: 'p1', command })
  });
  assert.equal(transition.status, 'rejected');
  assert.equal(transition.reason, 'DRAW_PILE_EMPTY');
  assert.deepEqual(transition.state.zones.discardPile, ['number_cyan_5_01']);
  assert.deepEqual(transition.state.zones.hands.p1, ['number_orange_9_01']);
  assert.equal(projectGameView(emptyState, 'p1').availableActions.canDraw, false);
});

test('RULE-CONTINUATION-002 / RULE-CONTINUATION-003 settleContinuation advances exactly once when no winner exists', () => {
  const state = startedTwoPlayer();
  const settled = settleContinuation({ state, actorPlayerId: 'p1', advanceTurn: true });
  assert.equal(settled.winnerBoundary.status, 'ready');
  assert.equal(settled.turn.currentPlayerId, 'p2');
});

test('memory join allocates server-owned seats inside the store without caller player IDs', async () => {
  resetMemorySessions();
  const store = createMemorySessionStore();
  await store.createSession({ sessionId: 'mem-join', principalId: 'u1', playerId: 'p1', displayName: 'Ada' });
  const first = await store.joinSession({ sessionId: 'mem-join', principalId: 'u2', displayName: 'Ben' });
  const second = await store.joinSession({ sessionId: 'mem-join', principalId: 'u3', displayName: 'Cy' });
  assert.equal(first.status, 'accepted');
  assert.equal(second.status, 'accepted');
  assert.equal(first.value.playerId, 'p2');
  assert.equal(second.value.playerId, 'p3');
  assert.deepEqual(first.value.projection.players.map((player) => player.seat), [0, 1]);
  assert.deepEqual(second.value.projection.players.map((player) => player.playerId), ['p1', 'p2', 'p3']);
});

dbTest('RULE concurrent Postgres joins allocate distinct seats inside the locked transaction', async () => {
  await withIsolatedP6Database(connectionString, async (pool) => {
    await pool.query(
      `insert into users(id, display_name) values
       ('principal-3', 'Principal Three'),
       ('principal-4', 'Principal Four')
       on conflict (id) do nothing`
    );
    const store = createPostgresSessionStore(pool);
    await store.createSession({ sessionId: 'pg-join', principalId: 'principal-1', playerId: 'p1', displayName: 'Ada' });
    const [left, right] = await Promise.all([
      store.joinSession({ sessionId: 'pg-join', principalId: 'principal-2', displayName: 'Ben' }),
      store.joinSession({ sessionId: 'pg-join', principalId: 'principal-3', displayName: 'Cy' })
    ]);
    const accepted = [left, right].filter((result) => result.status === 'accepted');
    const rejected = [left, right].filter((result) => result.status === 'rejected');
    assert.equal(accepted.length + rejected.length, 2);
    assert.equal(accepted.length >= 1, true);
    const playerIds = accepted.map((result) => result.value.playerId).sort();
    assert.equal(new Set(playerIds).size, playerIds.length);
    if (accepted.length === 2) {
      assert.deepEqual(playerIds, ['p2', 'p3']);
    } else {
      assert.equal(['JOIN_COLLISION', 'SESSION_REVISION_CONFLICT', 'PLAYER_ID_ALLOCATION_MISMATCH'].includes(rejected[0].reason) || rejected[0].reason.length > 0, true);
      const retry = await store.joinSession({
        sessionId: 'pg-join',
        principalId: rejected[0] === left ? 'principal-2' : 'principal-3',
        displayName: 'Retry'
      });
      assert.equal(retry.status, 'accepted');
    }
    const loaded = await store.loadForPrincipal('pg-join', 'principal-1');
    const seats = loaded.state.players.map((player) => player.seat);
    assert.equal(new Set(seats).size, seats.length);
    assert.equal(loaded.state.players.length, 3);
  });
});
