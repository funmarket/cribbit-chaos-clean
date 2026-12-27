import assert from 'node:assert/strict';
import test from 'node:test';

import { createGameCommandService } from '../apps/api/src/command-service.ts';
import {
  canonicalDeckInstanceIds,
  projectGameView,
  resolvePlayableEngineCommand,
  runEngineTransition
} from '../packages/game-engine/src/index.ts';
import { renderEffectControls } from '../packages/ui/src/effect-controls.ts';
import { GameTable } from '../packages/ui/src/game-table.ts';

function duelTable(playerCount = 4) {
  const all = canonicalDeckInstanceIds();
  const players = Array.from({ length: playerCount }, (_, index) => ({
    playerId: `p${index + 1}`,
    seat: index,
    displayName: ['Ada', 'Ben', 'Cara', 'Dan'][index]
  }));
  const reserved = new Set(['duel_01', 'number_lime_1_01', 'number_lime_2_01', 'number_orange_1_01', 'number_purple_1_01', 'number_cyan_1_01']);
  const rest = all.filter((id) => !reserved.has(id));
  const hands = Object.fromEntries(players.map((player, index) => [
    player.playerId,
    index === 0 ? ['duel_01', 'number_lime_2_01']
      : index === 1 ? ['number_orange_1_01']
      : index === 2 ? ['number_purple_1_01']
      : ['number_cyan_1_01']
  ]));
  const extraUnused = playerCount < 4 ? ['number_cyan_1_01'] : [];
  const extraUnused2 = playerCount < 3 ? ['number_purple_1_01'] : [];
  return {
    gameId: `duel-gate-d-${playerCount}`,
    revision: 0,
    players,
    zones: {
      drawPile: [...rest, ...extraUnused, ...extraUnused2],
      discardPile: ['number_lime_1_01'],
      hands,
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

function apply(state, actorPlayerId, command, nowEpochMs = 1_000_000) {
  return runEngineTransition({
    state,
    command,
    ...resolvePlayableEngineCommand({ actorPlayerId, command, nowEpochMs })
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

function openDuelTimerStage(playerCount = 4) {
  const played = apply(duelTable(playerCount), 'p1', { kind: 'PLAY_CARD', cardInstanceId: 'duel_01' });
  assert.equal(played.status, 'accepted');
  const sourced = apply(played.state, 'p1', { kind: 'SELECT_DUEL_PROMPT_SOURCE', text: 'Name the best movie sequel ever made.' });
  assert.equal(sourced.status, 'accepted');
  const targeted = apply(sourced.state, 'p1', { kind: 'SELECT_EFFECT_TARGET', targetPlayerId: 'p2' });
  assert.equal(targeted.status, 'accepted');
  return targeted.state;
}

test('RULE-DUEL-003 accepts only 15, 30, or 60 seconds and sets per-duelist server deadlines', () => {
  const timerOpen = openDuelTimerStage(4);
  const challengerView = projectGameView(timerOpen, 'p1');
  const opponentView = projectGameView(timerOpen, 'p2');
  assert.deepEqual(challengerView.availableActions.effectChoices, ['15', '30', '60']);
  assert.deepEqual(opponentView.availableActions.effectChoices, []);
  const webControls = renderEffectControls(challengerView, 'web');
  const tgHtml = GameTable(challengerView, { selectedCardId: null, openEffect: null, colorChooserOpen: false }, 'telegram');
  assert.match(webControls, /15s/);
  assert.match(webControls, /30s/);
  assert.match(webControls, /60s/);
  assert.match(tgHtml, /data-effect-choice="15"/);
  assert.match(tgHtml, /data-effect-choice="30"/);
  assert.match(tgHtml, /data-effect-choice="60"/);

  // Reject unapproved durations and non-challenger
  assert.equal(apply(timerOpen, 'p1', { kind: 'SELECT_DUEL_TIMER', timerChoice: '45' }).reason, 'INVALID_DUEL_TIMER');
  assert.equal(apply(timerOpen, 'p1', { kind: 'SELECT_DUEL_TIMER', timerChoice: 'challenger-selected' }).reason, 'INVALID_DUEL_TIMER');
  assert.equal(apply(timerOpen, 'p2', { kind: 'SELECT_DUEL_TIMER', timerChoice: '30' }).reason, 'NOT_EFFECT_ACTOR');

  for (const seconds of [15, 30, 60]) {
    const t0 = 5_000_000;
    const picked = apply(timerOpen, 'p1', { kind: 'SELECT_DUEL_TIMER', timerChoice: String(seconds) }, t0);
    assert.equal(picked.status, 'accepted');
    assert.equal(picked.state.deadlines.length, 1);
    assert.equal(picked.state.deadlines[0].dueAtEpochMs, t0 + seconds * 1000);
    assert.equal(projectGameView(picked.state, 'p1').dueAtEpochMs, t0 + seconds * 1000);

    // Challenger answers -> opponent receives a fresh server deadline of the exact same selected duration
    const t1 = t0 + 4_000;
    const answered = apply(picked.state, 'p1', { kind: 'SUBMIT_DUEL_RESPONSE', text: 'Terminator 2' }, t1);
    assert.equal(answered.status, 'accepted');
    assert.equal(answered.state.pendingEffect?.stage, 'opponent-answer');
    assert.equal(answered.state.deadlines.length, 1);
    assert.equal(answered.state.deadlines[0].dueAtEpochMs, t1 + seconds * 1000);
    assert.equal(projectGameView(answered.state, 'p2').dueAtEpochMs, t1 + seconds * 1000);
  }
});

test('RULE-TIMEOUT Duel answer timeout rejects early, then resolves without a Duel winner, fabricated answer, or card penalty', () => {
  const timerOpen = openDuelTimerStage(3);
  const t0 = 2_000_000;
  const picked = apply(timerOpen, 'p1', { kind: 'SELECT_DUEL_TIMER', timerChoice: '15' }, t0);
  const deadlineId = picked.state.deadlines[0].deadlineId;

  // Reject premature timeout before server deadline elapses
  const early = apply(picked.state, 'p1', { kind: 'APPLY_DEADLINE_TIMEOUT', deadlineId }, t0 + 14_999);
  assert.equal(early.status, 'rejected');
  assert.equal(early.reason, 'DEADLINE_NOT_DUE');

  // Challenger timeout at dueAtEpochMs resolves cleanly without Duel winner, fabricated answer, or penalty
  const timedOutChallenger = apply(picked.state, 'p1', { kind: 'APPLY_DEADLINE_TIMEOUT', deadlineId }, t0 + 15_000);
  assert.equal(timedOutChallenger.status, 'accepted');
  assert.equal(timedOutChallenger.state.pendingEffect, null);
  assert.deepEqual(timedOutChallenger.state.deadlines, []);
  assert.equal(timedOutChallenger.state.lastDuelResult?.outcome, 'timeout');
  assert.equal(timedOutChallenger.state.lastDuelResult?.winnerPlayerId, null);
  assert.deepEqual(timedOutChallenger.state.duelRecapWins ?? {}, {});
  assert.equal(timedOutChallenger.state.zones.hands.p1.length, 1);
  assert.equal(timedOutChallenger.state.zones.hands.p2.length, 1);
  assert.equal(timedOutChallenger.state.turn.currentPlayerId, 'p2');
  assertConserved(timedOutChallenger.state);

  // Opponent timeout also resolves cleanly without Duel winner, fabricated answer, or penalty
  const challengerAnswered = apply(picked.state, 'p1', { kind: 'SUBMIT_DUEL_RESPONSE', text: 'Empire Strikes Back' }, t0 + 3_000);
  const oppDeadlineId = challengerAnswered.state.deadlines[0].deadlineId;
  const timedOutOpp = apply(challengerAnswered.state, 'p2', { kind: 'APPLY_DEADLINE_TIMEOUT', deadlineId: oppDeadlineId }, t0 + 18_000);
  assert.equal(timedOutOpp.status, 'accepted');
  assert.equal(timedOutOpp.state.pendingEffect, null);
  assert.deepEqual(timedOutOpp.state.deadlines, []);
  assert.equal(timedOutOpp.state.lastDuelResult?.outcome, 'timeout');
  assert.equal(timedOutOpp.state.lastDuelResult?.winnerPlayerId, null);
  assert.equal(timedOutOpp.state.zones.hands.p2.length, 1);
  assert.match(renderEffectControls(projectGameView(timedOutOpp.state, 'p1'), 'web'), /timed out/);
  assertConserved(timedOutOpp.state);
});

test('RULE-DUEL preserves group-vote unique-top, tie, two-player rules and scores recap separately from actual game victory', () => {
  // 4-player tie: p3 votes p1, p4 votes p2 -> tie, no Duel winner, no recap score
  const tieOpen = openDuelTimerStage(4);
  const tiePicked = apply(tieOpen, 'p1', { kind: 'SELECT_DUEL_TIMER', timerChoice: '30' }, 10_000);
  const tieA = apply(tiePicked.state, 'p1', { kind: 'MARK_DUEL_ANSWERED_LIVE' }, 15_000);
  const tieB = apply(tieA.state, 'p2', { kind: 'MARK_DUEL_ANSWERED_LIVE' }, 20_000);
  assert.deepEqual(tieB.state.deadlines, []);
  const vote1 = apply(tieB.state, 'p3', { kind: 'DUEL_VOTE', candidatePlayerId: 'p1' }, 25_000);
  const vote2 = apply(vote1.state, 'p4', { kind: 'DUEL_VOTE', candidatePlayerId: 'p2' }, 26_000);
  assert.equal(vote2.status, 'accepted');
  assert.equal(vote2.state.lastDuelResult?.outcome, 'tie');
  assert.equal(vote2.state.lastDuelResult?.winnerPlayerId, null);
  assert.deepEqual(vote2.state.duelRecapWins ?? {}, {});
  assert.equal(vote2.state.winnerBoundary.status, 'ready');

  // 4-player unique-top: p3 and p4 vote p2 -> p2 wins Duel recap, game does NOT end!
  const winVote1 = apply(tieB.state, 'p3', { kind: 'DUEL_VOTE', candidatePlayerId: 'p2' }, 25_000);
  const winVote2 = apply(winVote1.state, 'p4', { kind: 'DUEL_VOTE', candidatePlayerId: 'p2' }, 26_000);
  assert.equal(winVote2.status, 'accepted');
  assert.equal(winVote2.state.lastDuelResult?.outcome, 'unique-top');
  assert.equal(winVote2.state.lastDuelResult?.winnerPlayerId, 'p2');
  assert.deepEqual(winVote2.state.duelRecapWins, { p2: 1 });
  assert.equal(winVote2.state.winnerBoundary.status, 'ready');
  assert.equal(projectGameView(winVote2.state, 'p1').winner, null);
  assert.deepEqual(projectGameView(winVote2.state, 'p1').duelRecapWins, { p2: 1 });

  // 2-player Duel: no voters -> outcome two-player, no Duel winner, clears deadline
  const twoOpen = openDuelTimerStage(2);
  const twoPicked = apply(twoOpen, 'p1', { kind: 'SELECT_DUEL_TIMER', timerChoice: '60' }, 10_000);
  const twoA = apply(twoPicked.state, 'p1', { kind: 'MARK_DUEL_ANSWERED_LIVE' }, 15_000);
  const twoB = apply(twoA.state, 'p2', { kind: 'MARK_DUEL_ANSWERED_LIVE' }, 20_000);
  assert.equal(twoB.status, 'accepted');
  assert.equal(twoB.state.pendingEffect, null);
  assert.deepEqual(twoB.state.deadlines, []);
  assert.equal(twoB.state.lastDuelResult?.outcome, 'two-player');
  assert.equal(twoB.state.lastDuelResult?.winnerPlayerId, null);
  assertConserved(twoB.state);
});

test('Duel server-owned deadline survives reconnect, rejects stale revision, and enforces timeout through command service', async () => {
  let storedState = { ...openDuelTimerStage(3), revision: 10 };
  const receipts = new Map();
  let fakeNow = 500_000;
  const service = createGameCommandService({
    auth: {
      async authenticate(authInput) {
        return { principalId: String(authInput), kind: 'guest' };
      }
    },
    resolver: {
      async resolve({ actorPlayerId, command }) {
        return resolvePlayableEngineCommand({ actorPlayerId, command, nowEpochMs: fakeNow });
      }
    },
    transactions: {
      async withSession(_sessionId, callback) {
        return callback({
          async loadMembership(principalId) {
            return { playerId: principalId, seat: principalId === 'p1' ? 0 : 1 };
          },
          async findAcceptedReceipt(commandId) {
            return receipts.get(commandId) ?? null;
          },
          async loadCanonicalState() {
            return structuredClone(storedState);
          },
          async commitAccepted(input) {
            storedState = input.nextState;
            receipts.set(input.receipt.commandId, input.receipt);
          }
        });
      }
    }
  });

  // Select 15s timer at t=500_000 -> dueAtEpochMs=515_000
  const picked = await service.execute({
    authInput: 'p1',
    envelope: {
      sessionId: 'duel-reconnect',
      commandId: 'cmd-1',
      commandFingerprint: 'fp-1',
      expectedRevision: 10,
      command: { kind: 'SELECT_DUEL_TIMER', timerChoice: '15' }
    }
  });
  assert.equal(picked.status, 'accepted');
  assert.equal(storedState.revision, 11);
  assert.equal(storedState.deadlines[0]?.dueAtEpochMs, 515_000);

  // Reconnect projection preserves exact server deadline and revision for both players
  assert.equal(projectGameView(storedState, 'p1').dueAtEpochMs, 515_000);
  assert.equal(projectGameView(storedState, 'p2').dueAtEpochMs, 515_000);

  // Stale revision rejected
  const stale = await service.execute({
    authInput: 'p1',
    envelope: {
      sessionId: 'duel-reconnect',
      commandId: 'cmd-stale',
      commandFingerprint: 'fp-stale',
      expectedRevision: 10,
      command: { kind: 'MARK_DUEL_ANSWERED_LIVE' }
    }
  });
  assert.equal(stale.status, 'rejected');
  assert.equal(stale.code, 'STALE_REVISION');

  // Early timeout attempt rejected with DEADLINE_NOT_DUE
  fakeNow = 514_999;
  const early = await service.execute({
    authInput: 'p1',
    envelope: {
      sessionId: 'duel-reconnect',
      commandId: 'cmd-early',
      commandFingerprint: 'fp-early',
      expectedRevision: 11,
      command: { kind: 'APPLY_DEADLINE_TIMEOUT', deadlineId: storedState.deadlines[0].deadlineId }
    }
  });
  assert.equal(early.status, 'rejected');
  assert.equal(early.code, 'ENGINE_REJECTED');
  assert.equal(early.reason, 'DEADLINE_NOT_DUE');

  // At t=515_000, server enforces timeout cleanly -> no winner, no fabricated answer, no penalty
  fakeNow = 515_000;
  const timedOut = await service.execute({
    authInput: 'p1',
    envelope: {
      sessionId: 'duel-reconnect',
      commandId: 'cmd-timeout',
      commandFingerprint: 'fp-timeout',
      expectedRevision: 11,
      command: { kind: 'APPLY_DEADLINE_TIMEOUT', deadlineId: storedState.deadlines[0].deadlineId }
    }
  });
  assert.equal(timedOut.status, 'accepted');
  assert.equal(storedState.pendingEffect, null);
  assert.deepEqual(storedState.deadlines, []);
  assert.equal(storedState.lastDuelResult?.outcome, 'timeout');
  assert.equal(storedState.lastDuelResult?.winnerPlayerId, null);
  assertConserved(storedState);
});
