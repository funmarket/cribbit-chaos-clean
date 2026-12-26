import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';

import { CANONICAL_CARD_INSTANCES } from '../packages/cards/src/inventory.ts';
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

function effectActor(state) {
  const effect = state.pendingEffect;
  if (!effect) return null;
  if (effect.family === 'hijack' && effect.stage === 'takeover') return effect.targetPlayerId;
  if (effect.stage === 'name-answer-player' || (effect.stage === 'respond' && effect.family !== 'duel')) return effect.targetPlayerId;
  if (effect.stage === 'classic-decision') return effect.secondaryPlayerId;
  if (effect.stage === 'opponent-answer') return effect.targetPlayerId;
  if (effect.stage === 'vote') {
    return state.players.map((player) => player.playerId).find((playerId) => !effect.votes[playerId] && playerId !== effect.targetPlayerId && (effect.family !== 'duel' || playerId !== effect.actorPlayerId)) ?? null;
  }
  return effect.actorPlayerId;
}

function botCommand(state, actorPlayerId) {
  if (state.pendingWild?.actorPlayerId === actorPlayerId) return { kind: 'SELECT_WILD_COLOR', color: 'lime' };
  const effect = state.pendingEffect;
  if (effect) {
    const other = state.players.map((player) => player.playerId).find((playerId) => playerId !== actorPlayerId) ?? actorPlayerId;
    if (effect.blockedReason) return null;
    if (effect.family === 'hijack' && effect.stage === 'takeover') {
      const hand = state.zones.hands[actorPlayerId] ?? [];
      const playable = hand.find((cardInstanceId) => isExecutableCardPlay(state, actorPlayerId, cardInstanceId));
      return playable ? { kind: 'PLAY_CARD', cardInstanceId: playable } : { kind: 'DRAW_CARD' };
    }
    if (effect.stage === 'select-target') return { kind: 'SELECT_EFFECT_TARGET', targetPlayerId: other };
    if (effect.stage === 'prompt') return { kind: 'SUBMIT_EFFECT_PROMPT', text: 'Please answer this table prompt now.' };
    if (effect.stage === 'select-source' && effect.family === 'paranoia') return { kind: 'SELECT_PARANOIA_PROMPT_SOURCE', source: 'manual', text: 'What personal question should this table face?' };
    if (effect.stage === 'select-source' && effect.family === 'duel') return { kind: 'SELECT_DUEL_PROMPT_SOURCE', text: 'Which answer fits this shared Duel question?' };
    if (effect.stage === 'select-source' && effect.family === 'truth_or_chaos') return { kind: 'SELECT_TRUTH_OR_CHAOS_QUESTION', text: 'YES or NO: do you like this table question?' };
    if (effect.stage === 'select-mode') return { kind: 'SELECT_PARANOIA_MODE', mode: 'classic' };
    if (effect.stage === 'name-answer-player') return { kind: 'NAME_PARANOIA_ANSWER_PLAYER', playerId: other };
    if (effect.stage === 'classic-decision') return { kind: 'DECIDE_PARANOIA_REVEAL', reveal: true };
    if (effect.stage === 'respond' && effect.family === 'taboo') return { kind: 'ANSWER_TABOO_YES' };
    if (effect.stage === 'respond' && effect.family === 'dig_me') return { kind: 'SUBMIT_DIG_ME_ANSWER', text: 'A written table answer.' };
    if (effect.stage === 'respond' && effect.family === 'reverse_confession') return { kind: 'SUBMIT_REVERSE_CONFESSION', text: 'A confession about the chosen target.' };
    if (effect.stage === 'select-timer') return { kind: 'SELECT_DUEL_TIMER', timerChoice: 'challenger-selected' };
    if (effect.stage === 'challenger-answer' || effect.stage === 'opponent-answer') return { kind: 'SUBMIT_DUEL_RESPONSE', text: 'A shared Duel answer.' };
    if (effect.stage === 'vote' && effect.family === 'duel') return { kind: 'DUEL_VOTE', candidatePlayerId: effect.actorPlayerId };
    if (effect.stage === 'vote' && effect.family === 'paranoia') return { kind: 'PARANOIA_VOTE', vote: 'believe' };
    if (effect.stage === 'select-effect' && effect.family === 'machiavelli') return { kind: 'SELECT_MACHIAVELLI_EFFECT', choice: 'convert_the_weak' };
  }
  const social = state.pendingSocial;
  if (social) {
    if (social.stage === 'select-target') {
      const targetPlayerId = state.players.map((player) => player.playerId).find((playerId) => playerId !== actorPlayerId);
      return { kind: social.family === 'truth' ? 'SELECT_TRUTH_TARGET' : 'SELECT_DARE_TARGET', targetPlayerId };
    }
    if (social.stage === 'select-source') return { kind: social.family === 'truth' ? 'SELECT_TRUTH_PROMPT_SOURCE' : 'SELECT_DARE_PROMPT_SOURCE', source: 'manual' };
    if (social.stage === 'manual-prompt') return { kind: social.family === 'truth' ? 'SUBMIT_TRUTH_MANUAL_PROMPT' : 'SUBMIT_DARE_MANUAL_PROMPT', text: 'Please answer this table prompt now.' };
    if (social.stage === 'prompt-preview') return { kind: 'COMMIT_SOCIAL_PROMPT' };
    if (social.stage === 'respond') return social.family === 'truth' ? { kind: 'MARK_TRUTH_ANSWERED_LIVE' } : { kind: 'MARK_DARE_COMPLETED_LIVE' };
  }
  const hand = state.zones.hands[actorPlayerId] ?? [];
  const playable = hand.find((cardInstanceId) => isExecutableCardPlay(state, actorPlayerId, cardInstanceId));
  return playable ? { kind: 'PLAY_CARD', cardInstanceId: playable } : { kind: 'DRAW_CARD' };
}

function currentActor(state) {
  if (state.pendingEffect) return effectActor(state);
  if (state.pendingSocial) return state.pendingSocial.stage === 'respond' ? state.pendingSocial.targetPlayerId : state.pendingSocial.actorPlayerId;
  if (state.pendingWild) return state.pendingWild.actorPlayerId;
  return state.turn?.currentPlayerId ?? null;
}

function playFullDeck(seedHands) {
  let waiting = createWaitingGameState({ sessionId: 'full-deck', hostPlayerId: 'p1', hostDisplayName: 'Ada' });
  const joined = admitWaitingPlayer({ state: waiting, displayName: 'Ben' });
  assert.equal(joined.status, 'accepted');
  const deck = [...canonicalDeckInstanceIds()];
  let entropy = 7;
  for (let index = deck.length - 1; index > 0; index -= 1) {
    entropy = (entropy * 1664525 + 1013904223) >>> 0;
    const swap = entropy % (index + 1);
    [deck[index], deck[swap]] = [deck[swap], deck[index]];
  }
  const started = startPlayableGame({ state: joined.state, shuffledDeck: deck });
  assert.equal(started.status, 'accepted');
  let state = started.state;
  if (seedHands) state = seedHands(state);
  const seenFamilies = new Set();
  for (let step = 0; step < 400; step += 1) {
    if (state.winnerBoundary.status === 'declared') {
      return { status: 'winner', state, seenFamilies, steps: step };
    }
    if (state.pendingEffect?.blockedReason) {
      return { status: 'unresolved', reason: state.pendingEffect.blockedReason, state, seenFamilies, steps: step };
    }
    const actorPlayerId = currentActor(state);
    const command = actorPlayerId ? botCommand(state, actorPlayerId) : null;
    if (!actorPlayerId || !command) {
      return { status: 'stalled', reason: state.pendingEffect?.blockedReason ?? 'NO_ACTOR', state, seenFamilies, steps: step };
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
  return { status: 'limit', state, seenFamilies, steps: 400 };
}

test('full canonical 133-card simulation uses one engine and preserves every physical card', () => {
  const result = playFullDeck();
  assert.equal(result.state.zones.drawPile.length + result.state.zones.discardPile.length + Object.values(result.state.zones.hands).flat().length + (result.state.zones.pendingForced ?? []).length + (result.state.removedCardIds ?? []).length >= 133, true);
  assert.ok(['winner', 'unresolved'].includes(result.status), JSON.stringify({ status: result.status, reason: result.reason, steps: result.steps, families: [...result.seenFamilies] }));
  if (result.status === 'winner') {
    assert.equal(result.state.winnerBoundary.status, 'declared');
    assert.equal(projectGameView(result.state, result.state.winnerBoundary.winnerPlayerId).winner?.playerId, result.state.winnerBoundary.winnerPlayerId);
  } else {
    assert.match(result.reason, /^RULE-(CHAOS-005|TRUTH-OR-CHAOS-016|REVERSE-CONFESSION-004)$/);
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

async function json(response) {
  const body = await response.json();
  return { ok: response.ok, body };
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

function clientCommand(projection, actorPlayerId) {
  const actions = projection.availableActions;
  if (actions.canSelectWildColor) return { kind: 'SELECT_WILD_COLOR', color: 'lime' };
  if (projection.activeEffect === 'TRUTH' || projection.activeEffect === 'DARE') {
    if (actions.canSelectTarget) {
      const target = projection.players.find((player) => player.playerId !== actorPlayerId);
      return { kind: projection.activeEffect === 'TRUTH' ? 'SELECT_TRUTH_TARGET' : 'SELECT_DARE_TARGET', targetPlayerId: target.playerId };
    }
    if (actions.canSelectPromptSource) return { kind: projection.activeEffect === 'TRUTH' ? 'SELECT_TRUTH_PROMPT_SOURCE' : 'SELECT_DARE_PROMPT_SOURCE', source: 'manual' };
    if (actions.canSubmitManualPrompt) return { kind: projection.activeEffect === 'TRUTH' ? 'SUBMIT_TRUTH_MANUAL_PROMPT' : 'SUBMIT_DARE_MANUAL_PROMPT', text: 'Please answer this table prompt now.' };
    if (actions.canCommitPrompt) return { kind: 'COMMIT_SOCIAL_PROMPT' };
    if (actions.canAnswer) return projection.activeEffect === 'TRUTH' ? { kind: 'MARK_TRUTH_ANSWERED_LIVE' } : { kind: 'MARK_DARE_COMPLETED_LIVE' };
  }
  if (projection.activeEffect && projection.activeEffect !== 'WILD') {
    const other = projection.players.find((player) => player.playerId !== actorPlayerId);
    if (projection.activeEffect === 'PARANOIA') return { kind: 'SELECT_PARANOIA_PROMPT_SOURCE', source: 'manual', text: 'What personal question should this table face?' };
    if (projection.activeEffect === 'DUEL') return { kind: 'SELECT_DUEL_PROMPT_SOURCE', text: 'Which answer fits this shared Duel question?' };
    if (projection.activeEffect === 'TRUTH_OR_CHAOS') return { kind: 'SELECT_TRUTH_OR_CHAOS_QUESTION', text: 'YES or NO: do you like this table question?' };
    if (projection.activeEffect === 'MACHIAVELLI') return { kind: 'SELECT_MACHIAVELLI_EFFECT', choice: 'convert_the_weak' };
    return { kind: 'SELECT_EFFECT_TARGET', targetPlayerId: other.playerId };
  }
  const playable = projection.currentPlayer.hand.find((card) => card.playable);
  if (playable && projection.currentPlayer.playerId === actorPlayerId) return { kind: 'PLAY_CARD', cardInstanceId: playable.instanceId };
  if (actions.canDraw) return { kind: 'DRAW_CARD' };
  return null;
}

test('two real test clients play a started canonical game with revision sync', async () => {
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
    let started = await fetch(`${baseUrl}/api/sessions/${created.player.sessionId}/start`, {
      method: 'POST',
      headers: { cookie: ada.cookie }
    }).then((response) => response.json());
    assert.equal(started.projection.status, 'active');

    const cookies = { p1: ada.cookie, p2: ben.cookie };
    let last = started.projection;
    for (let step = 0; step < 80; step += 1) {
      if (last.status === 'resolved' || last.winnerPlayerId) break;
      const actorPlayerId = last.currentTurnPlayerId;
      const view = await fetch(`${baseUrl}/api/sessions/${created.player.sessionId}/projection`, {
        headers: { cookie: cookies[actorPlayerId] ?? ada.cookie }
      }).then((response) => response.json());
      const command = clientCommand(view.projection, actorPlayerId);
      if (!command) break;
      const result = await json(await fetch(`${baseUrl}/api/sessions/${created.player.sessionId}/commands`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: cookies[actorPlayerId] ?? ada.cookie },
        body: JSON.stringify({ expectedRevision: view.projection.revision, command })
      }));
      if (!result.ok) break;
      last = result.body.projection;
      const other = await fetch(`${baseUrl}/api/sessions/${created.player.sessionId}/projection`, {
        headers: { cookie: actorPlayerId === 'p1' ? ben.cookie : ada.cookie }
      }).then((response) => response.json());
      assert.equal(other.projection.revision, last.revision);
    }
    assert.ok(last.revision > started.projection.revision);
    assert.equal(typeof last.discardPileCount, 'number');
  });
});
