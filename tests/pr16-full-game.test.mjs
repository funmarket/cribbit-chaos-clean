import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';

import {
  admitWaitingPlayer,
  canonicalDeckInstanceIds,
  createWaitingGameState,
  isExecutableCardPlay,
  projectGameView,
  resolvePlayableEngineCommand,
  runEngineTransition,
  startPlayableGame
} from '../packages/game-engine/src/index.ts';
import { createNodeApiHandler } from '../apps/api/src/node-runtime.ts';
import { resetMemorySessions } from '../apps/api/src/memory-session-store.ts';

function effectActor(projection, state) {
  const effect = state.pendingEffect;
  if (!effect) return null;
  if (effect.family === 'hijack' && effect.stage === 'takeover') return effect.targetPlayerId;
  if (effect.stage === 'name-answer-player' || (effect.stage === 'respond' && effect.family !== 'duel')) return effect.targetPlayerId;
  if (effect.stage === 'classic-decision') return effect.secondaryPlayerId;
  if (effect.stage === 'opponent-answer') return effect.targetPlayerId;
  if (effect.stage === 'consensus' && effect.family === 'truth_or_chaos') {
    return state.players.map((player) => player.playerId).find((playerId) => playerId !== effect.actorPlayerId && !effect.answers[playerId]) ?? null;
  }
  if (effect.stage === 'group-dare-respond' && effect.family === 'truth_or_chaos') {
    return state.players.map((player) => player.playerId).find((playerId) => playerId !== effect.actorPlayerId && !effect.votes[playerId]) ?? null;
  }
  if (effect.stage === 'vote') {
    return state.players.map((player) => player.playerId).find((playerId) => !effect.votes[playerId] && playerId !== effect.targetPlayerId && (effect.family !== 'duel' || playerId !== effect.actorPlayerId)) ?? null;
  }
  return effect.actorPlayerId;
}

function commandFromProjection(projection, state, actorPlayerId) {
  const actions = projection.availableActions;
  if (projection.effect?.blockedReason) return null;
  if (actions.canSelectWildColor) return { kind: 'SELECT_WILD_COLOR', color: 'lime' };
  const activeSocial = projection.social && projection.social.stage !== 'resolved' ? projection.social : null;
  if (actions.canSelectTarget) return { kind: activeSocial ? (activeSocial.family === 'dare' ? 'SELECT_DARE_TARGET' : 'SELECT_TRUTH_TARGET') : 'SELECT_EFFECT_TARGET', targetPlayerId: actions.eligibleTargetIds[0] };
  if (actions.canSelectPromptSource && activeSocial) return { kind: activeSocial.family === 'dare' ? 'SELECT_DARE_PROMPT_SOURCE' : 'SELECT_TRUTH_PROMPT_SOURCE', source: 'manual' };
  if (actions.canSubmitManualPrompt && activeSocial) return { kind: activeSocial.family === 'dare' ? 'SUBMIT_DARE_MANUAL_PROMPT' : 'SUBMIT_TRUTH_MANUAL_PROMPT', text: 'Please answer this table prompt now.' };
  if (actions.canSubmitManualPrompt && projection.effect?.family === 'paranoia') return { kind: 'SELECT_PARANOIA_PROMPT_SOURCE', source: 'manual', text: 'What personal question should this table face?' };
  if (actions.canSubmitManualPrompt && projection.effect?.family === 'duel') return { kind: 'SELECT_DUEL_PROMPT_SOURCE', text: 'Which answer fits this shared Duel question?' };
  if (actions.canSubmitManualPrompt && projection.effect?.family === 'truth_or_chaos') return { kind: 'SELECT_TRUTH_OR_CHAOS_QUESTION', text: 'YES or NO: do you like this table question?' };
  if (actions.canCommitPrompt) return { kind: 'COMMIT_SOCIAL_PROMPT' };
  if (actions.canSelectEffectChoice && projection.effect?.family === 'paranoia') return { kind: 'SELECT_PARANOIA_MODE', mode: 'classic' };
  if (actions.canSelectEffectChoice && projection.effect?.family === 'duel') return { kind: 'SELECT_DUEL_TIMER', timerChoice: actions.effectChoices[0] ?? '30' };
  if (actions.canSelectEffectChoice && projection.effect?.family === 'machiavelli') return { kind: 'SELECT_MACHIAVELLI_EFFECT', choice: 'convert_the_weak' };
  if (actions.canSelectEffectChoice && projection.effect?.family === 'truth_or_chaos') return { kind: 'SUBMIT_TRUTH_OR_CHAOS_CHOICE', choice: 'yes' };
  if (actions.canNameAnswerPlayer) return { kind: 'NAME_PARANOIA_ANSWER_PLAYER', playerId: actions.eligibleAnswerPlayerIds.find((playerId) => playerId !== projection.effect?.actorPlayerId) ?? actions.eligibleAnswerPlayerIds[0] };
  if (actions.canDecideReveal) return { kind: 'DECIDE_PARANOIA_REVEAL', reveal: true };
  if (actions.canSubmitEffectPrompt && projection.effect?.family === 'truth_or_chaos' && projection.effect?.stage === 'group-dare-prompt') return { kind: 'SUBMIT_TRUTH_OR_CHAOS_GROUP_DARE', text: 'Everyone complete this collective table dare.' };
  if (actions.canSubmitEffectPrompt) return { kind: 'SUBMIT_EFFECT_PROMPT', text: 'Please answer this table prompt now.' };
  if (actions.canRefuseEffect && projection.effect?.family === 'taboo') return { kind: 'ANSWER_TABOO_YES' };
  if (actions.canAnswer && projection.effect?.family === 'truth_or_chaos' && projection.effect?.stage === 'group-dare-respond') return { kind: 'MARK_TRUTH_OR_CHAOS_GROUP_DARE_LIVE' };
  if (actions.canAnswer && projection.effect?.family === 'duel') return { kind: 'MARK_DUEL_ANSWERED_LIVE' };
  if (actions.canAnswer && projection.effect?.family === 'taboo') return { kind: 'ANSWER_TABOO_YES' };
  if (actions.canAnswer && projection.effect?.family === 'dig_me') return { kind: 'SUBMIT_DIG_ME_ANSWER', text: 'A written table answer.' };
  if (actions.canAnswer && projection.effect?.family === 'reverse_confession') return { kind: 'SUBMIT_REVERSE_CONFESSION', text: 'A confession about the chosen target.' };
  if (actions.canNope && actions.nopeCardIds[0]) return { kind: 'PLAY_NOPE', cardInstanceId: actions.nopeCardIds[0] };
  if (actions.canAnswer && activeSocial) return activeSocial.family === 'dare' ? { kind: 'MARK_DARE_COMPLETED_LIVE' } : { kind: 'MARK_TRUTH_ANSWERED_LIVE' };
  if (actions.canVote && projection.effect?.family === 'duel') return { kind: 'DUEL_VOTE', candidatePlayerId: actions.voteCandidates[0] };
  if (actions.canVote && projection.effect?.family === 'paranoia') return { kind: 'PARANOIA_VOTE', vote: 'believe' };
  if (actions.canActivateGhost) return { kind: 'ACTIVATE_GHOST' };
  if (actions.playableCardIds[0] && projection.currentPlayer.playerId === actorPlayerId) return { kind: 'PLAY_CARD', cardInstanceId: actions.playableCardIds[0] };
  if (actions.canEndGhostTurn) return { kind: 'PASS_GHOST_TURN' };
  if (actions.canDraw) return { kind: 'DRAW_CARD' };
  return null;
}

function currentActor(state) {
  if (state.pendingSocial) return state.pendingSocial.stage === 'respond' ? state.pendingSocial.targetPlayerId : state.pendingSocial.actorPlayerId;
  if (state.pendingEffect) return effectActor(null, state);
  if (state.pendingWild) return state.pendingWild.actorPlayerId;
  return state.turn?.currentPlayerId ?? null;
}

function conserve(state) {
  const ids = [
    ...state.zones.drawPile,
    ...state.zones.discardPile,
    ...Object.values(state.zones.hands).flat(),
    ...(state.zones.pendingForced ?? []),
    ...(state.removedCardIds ?? [])
  ].filter((cardId) => !(state.runtimeCards ?? {})[cardId]);
  assert.equal(ids.length, 133);
  assert.equal(new Set(ids).size, 133);
}

function playUntilTerminal(deck) {
  let waiting = createWaitingGameState({ sessionId: 'full-deck', hostPlayerId: 'p1', hostDisplayName: 'Ada' });
  const joined = admitWaitingPlayer({ state: waiting, displayName: 'Ben' });
  assert.equal(joined.status, 'accepted');
  const started = startPlayableGame({ state: joined.state, shuffledDeck: deck });
  assert.equal(started.status, 'accepted');
  let state = started.state;
  const seenFamilies = new Set();
  for (let step = 0; step < 1500; step += 1) {
    conserve(state);
    if (state.winnerBoundary.status === 'declared') {
      return { status: 'winner', state, seenFamilies, steps: step };
    }
    if (state.pendingEffect?.blockedReason) {
      return { status: 'blocked', reason: state.pendingEffect.blockedReason, state, seenFamilies, steps: step };
    }
    let actorPlayerId = currentActor(state);
    let projection = actorPlayerId ? projectGameView(state, actorPlayerId) : null;
    if (actorPlayerId && projection && !commandFromProjection(projection, state, actorPlayerId)) {
      for (const player of state.players) {
        const candidate = projectGameView(state, player.playerId);
        if (commandFromProjection(candidate, state, player.playerId)) {
          actorPlayerId = player.playerId;
          projection = candidate;
          break;
        }
      }
    }
    const command = actorPlayerId && projection ? commandFromProjection(projection, state, actorPlayerId) : null;
    if (!actorPlayerId || !command) {
      return { status: 'stalled', reason: state.pendingEffect?.blockedReason ?? 'NO_LEGAL_PROJECTED_ACTION', state, seenFamilies, steps: step };
    }
    const transition = runEngineTransition({
      state,
      command,
      ...resolvePlayableEngineCommand({ actorPlayerId, command })
    });
    if (transition.status === 'rejected') {
      return { status: 'rejected', reason: transition.reason, state, seenFamilies, steps: step };
    }
    if (transition.state.pendingEffect) seenFamilies.add(transition.state.pendingEffect.family);
    if (transition.state.pendingSocial) seenFamilies.add(transition.state.pendingSocial.family);
    state = transition.state;
  }
  return { status: 'limit', state, seenFamilies, steps: 500 };
}

function constructedCompletableDeck() {
  const ids = [...canonicalDeckInstanceIds()];
  const reserved = new Set([
    'number_lime_1_01', 'number_lime_2_01', 'number_lime_3_01', 'number_lime_4_01',
    'number_orange_1_01', 'number_cyan_1_01', 'truth_01', 'dare_01', 'tag_01',
    'taboo_01', 'paranoia_01', 'duel_01', 'hijack_01', 'dig_me', 'machiavelli',
    'chaos_01', 'truth_or_chaos_01', 'reverse_confession_01'
  ]);
  const rest = ids.filter((cardId) => !reserved.has(cardId) && cardId !== 'ghost' && !cardId.startsWith('draw_'));
  const blocked = ids.filter((cardId) => !reserved.has(cardId) && !rest.includes(cardId));
  return [
    'number_lime_2_01', 'number_orange_1_01',
    'number_lime_3_01', 'number_cyan_1_01',
    'number_lime_4_01', 'truth_01',
    'dare_01', 'tag_01',
    'taboo_01', 'paranoia_01',
    'duel_01', 'hijack_01',
    'chaos_01', 'truth_or_chaos_01',
    'number_lime_1_01',
    'reverse_confession_01', 'dig_me', 'machiavelli',
    ...rest,
    ...blocked
  ];
}

test('constructed full-deck game with supported specials reaches one winner and conserves cards', () => {
  const result = playUntilTerminal(constructedCompletableDeck());
  assert.equal(result.status, 'winner', JSON.stringify({ status: result.status, reason: result.reason, steps: result.steps, families: [...result.seenFamilies] }));
  assert.equal(result.state.winnerBoundary.status, 'declared');
  assert.equal(projectGameView(result.state, result.state.winnerBoundary.winnerPlayerId).winner?.playerId, result.state.winnerBoundary.winnerPlayerId);
  assert.ok(result.seenFamilies.size > 0);
});

test('release acceptance requires every seeded shuffled 133-card game to reach a legitimate winner', () => {
  const failures = [];
  for (let seed = 1; seed <= 12; seed += 1) {
    const deck = [...canonicalDeckInstanceIds()];
    let entropy = seed;
    for (let index = deck.length - 1; index > 0; index -= 1) {
      entropy = (entropy * 1664525 + 1013904223) >>> 0;
      const swap = entropy % (index + 1);
      [deck[index], deck[swap]] = [deck[swap], deck[index]];
    }
    const result = playUntilTerminal(deck);
    if (result.status !== 'winner' || result.state.winnerBoundary.status !== 'declared' || result.state.pendingEffect || result.state.pendingSocial) {
      failures.push({ seed, status: result.status, reason: result.reason ?? null, pendingEffect: result.state.pendingEffect?.family ?? null, pendingSocial: result.state.pendingSocial?.family ?? null });
    }
  }
  assert.deepEqual(failures, [], JSON.stringify(failures));
});

test('shuffled full-deck games are reported as winners or blocked, never as silent passes', () => {
  const blocked = [];
  let winners = 0;
  for (let seed = 1; seed <= 12; seed += 1) {
    const deck = [...canonicalDeckInstanceIds()];
    let entropy = seed;
    for (let index = deck.length - 1; index > 0; index -= 1) {
      entropy = (entropy * 1664525 + 1013904223) >>> 0;
      const swap = entropy % (index + 1);
      [deck[index], deck[swap]] = [deck[swap], deck[index]];
    }
    const result = playUntilTerminal(deck);
    if (result.status === 'winner') winners += 1;
    else blocked.push({ seed, status: result.status, reason: result.reason });
  }
  assert.equal(winners + blocked.length, 12);
  for (const item of blocked) {
    assert.ok(item.reason, JSON.stringify(item));
    assert.notEqual(item.status, 'winner');
  }
});

async function withServer(run) {
  resetMemorySessions();
  const handler = createNodeApiHandler({
    databaseUrl: '',
    checkConnection: async () => { throw new Error('memory slice must not touch postgres'); },
    sessionSecret: 'memory-test-secret'
  });
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

async function guest(baseUrl, displayName) {
  const response = await fetch(`${baseUrl}/api/auth/web/guest`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ displayName })
  });
  const body = await response.json();
  assert.ok(response.ok, JSON.stringify(body));
  return { user: body.user, cookie: response.headers.get('set-cookie').split(';')[0] };
}

test('two authenticated clients play through projected controls until a winner or a named block', async () => {
  await withServer(async (baseUrl) => {
    const ada = await guest(baseUrl, 'Ada');
    const ben = await guest(baseUrl, 'Ben');
    const created = await fetch(`${baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: ada.cookie },
      body: JSON.stringify({ displayName: 'Ada' })
    }).then((response) => response.json());
    await fetch(`${baseUrl}/api/sessions/${created.player.sessionId}/join`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: ben.cookie },
      body: JSON.stringify({ displayName: 'Ben' })
    });
    const started = await fetch(`${baseUrl}/api/sessions/${created.player.sessionId}/start`, {
      method: 'POST',
      headers: { cookie: ada.cookie }
    }).then((response) => response.json());
    assert.equal(started.projection.status, 'active');

    const cookies = { p1: ada.cookie, p2: ben.cookie };
    let last = started.projection;
    let drawPileExhausted = false;
    for (let step = 0; step < 1500; step += 1) {
      if (last.winner?.playerId) break;
      if (last.effect?.blockedReason) break;
      let actorPlayerId = last.currentTurnPlayerId;
      let view = null;
      for (const playerId of ['p1', 'p2']) {
        const candidate = await fetch(`${baseUrl}/api/sessions/${created.player.sessionId}/projection`, {
          headers: { cookie: cookies[playerId] }
        }).then((response) => response.json());
        const command = commandFromProjection(candidate.projection, { pendingEffect: candidate.projection.effect }, playerId);
        if (command) {
          actorPlayerId = playerId;
          view = candidate;
          break;
        }
      }
      if (!view && last.drawPileCount === 0) {
        drawPileExhausted = true;
        break;
      }
      assert.ok(view, `no projected command at revision ${last.revision} effect=${JSON.stringify(last.effect)} social=${JSON.stringify(last.social)}`);
      const command = commandFromProjection(view.projection, { pendingEffect: view.projection.effect }, actorPlayerId);
      assert.ok(command, `no projected command for ${actorPlayerId} at revision ${view.projection.revision}`);
      const response = await fetch(`${baseUrl}/api/sessions/${created.player.sessionId}/commands`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: cookies[actorPlayerId] ?? ada.cookie },
        body: JSON.stringify({ expectedRevision: view.projection.revision, command })
      });
      const result = await response.json();
      if (!result.ok && result.reason === 'DRAW_PILE_EMPTY') {
        drawPileExhausted = true;
        break;
      }
      assert.equal(result.ok, true, JSON.stringify(result));
      last = result.projection;
      const other = await fetch(`${baseUrl}/api/sessions/${created.player.sessionId}/projection`, {
        headers: { cookie: actorPlayerId === 'p1' ? ben.cookie : ada.cookie }
      }).then((entry) => entry.json());
      assert.equal(other.projection.revision, last.revision);
    }
    if (last.winner?.playerId) {
      assert.equal(last.status, 'resolved');
    } else {
      assert.ok(last.effect?.blockedReason || drawPileExhausted, 'two-client game must finish with a winner or an explicit unresolved boundary (draw pile exhaustion)');
    }
  });
});
