import { acquirePhysicalDraws, cardFamily } from '../acquisition.ts';
import { settleContinuation } from '../continuation.ts';
import type { CanonicalGameState, CanonicalPendingEffect, CardInstanceId, PlayerId } from '../state.ts';
import { beginSocialFlow, startNextForcedSocial } from './social.ts';

export function runtimeFamily(state: CanonicalGameState, cardInstanceId: CardInstanceId): string | undefined {
  if (state.runtimeCards?.[cardInstanceId]) return state.runtimeCards[cardInstanceId].family;
  const family = cardFamily(cardInstanceId);
  if (family === 'skip' && state.convertedSkipToDraw) return 'draw';
  return family;
}

function otherPlayers(state: CanonicalGameState, actorPlayerId: PlayerId): readonly PlayerId[] {
  return state.players.map((player) => player.playerId).filter((playerId) => playerId !== actorPlayerId);
}

function holdCard(state: CanonicalGameState, actorPlayerId: PlayerId, cardInstanceId: CardInstanceId, entry: 'play' | 'forced-draw'): CanonicalGameState {
  if (entry === 'forced-draw') return state;
  return {
    ...state,
    zones: {
      ...state.zones,
      hands: {
        ...state.zones.hands,
        [actorPlayerId]: (state.zones.hands[actorPlayerId] ?? []).filter((cardId) => cardId !== cardInstanceId)
      },
      pendingForced: [...(state.zones.pendingForced ?? []), cardInstanceId]
    },
    forcedQueue: [
      ...(state.forcedQueue ?? []),
      { cardInstanceId, playerId: actorPlayerId, acquisition: 'voluntary-draw' }
    ]
  };
}

function openEffect(
  state: CanonicalGameState,
  effect: CanonicalPendingEffect,
  stageOptions: {
    readonly eligibleParticipantIds?: readonly PlayerId[];
    readonly pendingParticipantIds?: readonly PlayerId[];
    readonly acceptedSubmissions?: readonly { readonly submissionId: string; readonly participantId: PlayerId; readonly payload: unknown }[];
    readonly deadlineId?: string | null;
    readonly completionPolicyRef?: string;
  } = {}
): CanonicalGameState {
  const eligible = stageOptions.eligibleParticipantIds ?? [effect.actorPlayerId];
  const pending = stageOptions.pendingParticipantIds ?? eligible;
  return {
    ...state,
    pendingEffect: effect,
    rootFlow: {
      rootFlowId: `${effect.family}:${effect.cardInstanceId}`,
      stage: {
        stageId: `${effect.family}:${effect.stage}:${effect.cardInstanceId}`,
        eligibleParticipantIds: eligible,
        acceptedSubmissions: stageOptions.acceptedSubmissions ?? [],
        pendingParticipantIds: pending,
        deadlineId: stageOptions.deadlineId ?? null,
        completionPolicyRef: stageOptions.completionPolicyRef ?? `RULE-${effect.family.toUpperCase().replaceAll('_', '-')}`
      },
      continuationIds: []
    },
    winnerBoundary: { status: 'blocked', blockerRefs: ['RULE-CONTINUATION-004'] }
  };
}

function mixUint32(value: number): number {
  let h = value | 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

function deterministicFallbackEntropy(state: CanonicalGameState, cardInstanceId: CardInstanceId): number {
  let hash = 2166136261;
  const seed = `${state.gameId}:${state.revision}:${cardInstanceId}`;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function selectChaosEffectKind(entropy: number): 'blind_swap' | 'reverse_order' {
  return (mixUint32(entropy) & 1) === 0 ? 'blind_swap' : 'reverse_order';
}

function pickRandomCards(
  hand: readonly CardInstanceId[],
  count: number,
  seed: number
): { readonly outgoing: readonly CardInstanceId[]; readonly retained: readonly CardInstanceId[] } {
  if (hand.length <= count) {
    return { outgoing: [...hand], retained: [] };
  }
  const indices = hand.map((_, index) => index);
  let state = mixUint32(seed) || 1;
  for (let i = 0; i < count; i += 1) {
    state = mixUint32(state + i + 0x9e3779b9);
    const j = i + (state % (indices.length - i));
    const tmp = indices[i];
    indices[i] = indices[j];
    indices[j] = tmp;
  }
  const picked = new Set(indices.slice(0, count));
  const outgoing: CardInstanceId[] = [];
  const retained: CardInstanceId[] = [];
  hand.forEach((cardId, index) => {
    if (picked.has(index)) outgoing.push(cardId);
    else retained.push(cardId);
  });
  return { outgoing, retained };
}

export function beginForcedFamily(input: {
  readonly state: CanonicalGameState;
  readonly family: string;
  readonly actorPlayerId: PlayerId;
  readonly cardInstanceId: CardInstanceId;
  readonly entry: 'play' | 'forced-draw';
  readonly entropy?: number;
}): CanonicalGameState {
  if (input.family === 'truth' || input.family === 'dare') {
    return beginSocialFlow({
      state: input.state,
      family: input.family,
      actorPlayerId: input.actorPlayerId,
      cardInstanceId: input.cardInstanceId,
      entry: input.entry
    });
  }
  const held = holdCard(input.state, input.actorPlayerId, input.cardInstanceId, input.entry);
  if (input.family === 'chaos') {
    const clearedDirection = held.chaosReverseActive
      ? (held.turn?.direction === 'counterclockwise' ? 'clockwise' : 'counterclockwise')
      : held.turn?.direction;
    const cleared: CanonicalGameState = {
      ...held,
      chaosReverseActive: false,
      turn: held.turn && clearedDirection ? { ...held.turn, direction: clearedDirection } : held.turn,
      persistentEffects: held.persistentEffects.filter((effect) => effect.effectKind !== 'chaos-reverse-order')
    };
    const opened = openEffect(cleared, {
      family: 'chaos',
      actorPlayerId: input.actorPlayerId,
      cardInstanceId: input.cardInstanceId,
      entry: input.entry,
      stage: 'resolving',
      targetPlayerId: null,
      secondaryPlayerId: null,
      promptText: null,
      mode: null,
      votes: {},
      answers: {},
      chaosEffect: null,
      blockedReason: null
    });
    const resolvedEntropy = input.entropy ?? deterministicFallbackEntropy(cleared, input.cardInstanceId);
    const applied = applyChaosEffect(opened, resolvedEntropy);
    return applied.status === 'accepted' ? applied.state : opened;
  }
  const stage = input.family === 'paranoia' || input.family === 'duel' || input.family === 'truth_or_chaos' ? 'select-source'
    : input.family === 'machiavelli' ? 'select-effect'
    : 'select-target';
  return openEffect(held, {
    family: input.family,
    actorPlayerId: input.actorPlayerId,
    cardInstanceId: input.cardInstanceId,
    entry: input.entry,
    stage,
    targetPlayerId: null,
    secondaryPlayerId: null,
    promptText: null,
    mode: null,
    votes: {},
    answers: {},
    chaosEffect: null,
    blockedReason: null
  });
}

export function startNextForcedInteraction(state: CanonicalGameState, entropy?: number): CanonicalGameState {
  if (state.pendingSocial || state.pendingEffect) return state;
  const head = (state.forcedQueue ?? []).find((item) => item.cardInstanceId !== state.pendingEffect?.cardInstanceId);
  if (!head) return state;
  const family = runtimeFamily(state, head.cardInstanceId);
  if (!family) return state;
  if (family === 'truth' || family === 'dare') return startNextForcedSocial(state);
  return beginForcedFamily({
    state,
    family,
    actorPlayerId: head.playerId,
    cardInstanceId: head.cardInstanceId,
    entry: 'forced-draw',
    entropy
  });
}

function resolveHeldCard(state: CanonicalGameState, cardInstanceId: CardInstanceId): CanonicalGameState {
  return {
    ...state,
    zones: {
      ...state.zones,
      pendingForced: (state.zones.pendingForced ?? []).filter((cardId) => cardId !== cardInstanceId),
      discardPile: [...state.zones.discardPile, cardInstanceId]
    },
    forcedQueue: (state.forcedQueue ?? []).filter((item) => item.cardInstanceId !== cardInstanceId),
    pendingEffect: null,
    rootFlow: null,
    continuations: [],
    winnerBoundary: { status: 'ready' }
  };
}

export function finishPendingEffect(
  state: CanonicalGameState,
  actorPlayerId: PlayerId,
  options: { readonly advanceTurn?: boolean; readonly nextTurnPlayerId?: PlayerId; readonly entropy?: number } = {}
): CanonicalGameState {
  const effect = state.pendingEffect;
  if (!effect) return state;
  const resolved = resolveHeldCard(state, effect.cardInstanceId);
  const next = startNextForcedInteraction(resolved, options.entropy);
  if (next.pendingSocial || next.pendingEffect || (next.forcedQueue ?? []).some((item) => item.cardInstanceId !== next.pendingEffect?.cardInstanceId)) {
    return { ...next, winnerBoundary: { status: 'blocked', blockerRefs: ['RULE-CONTINUATION-004'] } };
  }
  const handEmpty = (next.zones.hands[actorPlayerId] ?? []).length === 0;
  return settleContinuation({
    state: next,
    actorPlayerId,
    advanceTurn: options.advanceTurn ?? !handEmpty,
    nextTurnPlayerId: options.nextTurnPlayerId,
    checkAllPlayers: true
  });
}

function requireEffect(state: CanonicalGameState, family: string, stage: string, actorPlayerId: PlayerId): CanonicalPendingEffect | { reason: string } {
  const effect = state.pendingEffect;
  if (!effect || effect.family !== family) return { reason: 'EFFECT_NOT_ACTIVE' };
  if (effect.stage !== stage) return { reason: 'EFFECT_STAGE_MISMATCH' };
  if (effect.actorPlayerId !== actorPlayerId) return { reason: 'NOT_EFFECT_ACTOR' };
  return effect;
}

export function selectEffectTarget(state: CanonicalGameState, actorPlayerId: PlayerId, targetPlayerId: PlayerId) {
  const effect = state.pendingEffect;
  if (!effect || effect.stage !== 'select-target') return { status: 'rejected' as const, reason: 'TARGET_NOT_OPEN' };
  if (effect.actorPlayerId !== actorPlayerId) return { status: 'rejected' as const, reason: 'NOT_EFFECT_ACTOR' };
  if (targetPlayerId === actorPlayerId || !otherPlayers(state, actorPlayerId).includes(targetPlayerId)) {
    return { status: 'rejected' as const, reason: 'INVALID_TARGET' };
  }
  if (effect.family === 'tag') {
    const acquired = acquirePhysicalDraws({ state, playerId: targetPlayerId, count: 1, acquisition: 'penalty-draw' });
    if (acquired.status === 'rejected') return acquired;
    const tagged = { ...acquired.result.state, pendingEffect: { ...effect, targetPlayerId, stage: 'resolving' } };
    return { status: 'accepted' as const, state: finishPendingEffect(tagged, actorPlayerId) };
  }
  if (effect.family === 'hijack') {
    const swappedPlayers = state.players.map((player) => {
      if (player.playerId === actorPlayerId) return { ...player, seat: state.players.find((entry) => entry.playerId === targetPlayerId)?.seat ?? player.seat };
      if (player.playerId === targetPlayerId) return { ...player, seat: state.players.find((entry) => entry.playerId === actorPlayerId)?.seat ?? player.seat };
      return player;
    });
    const acquired = acquirePhysicalDraws({
      state: { ...state, players: swappedPlayers },
      playerId: targetPlayerId,
      count: 1,
      acquisition: 'penalty-draw'
    });
    if (acquired.status === 'rejected') return acquired;
    const hijacked = {
      ...acquired.result.state,
      pendingEffect: { ...effect, targetPlayerId, stage: 'takeover' },
      turn: acquired.result.state.turn ? { ...acquired.result.state.turn, currentPlayerId: targetPlayerId } : acquired.result.state.turn
    };
    const next = startNextForcedInteraction({ ...hijacked, pendingEffect: hijacked.pendingEffect, rootFlow: null });
    if (next.pendingSocial || (next.pendingEffect && next.pendingEffect.family !== 'hijack')) {
      return { status: 'accepted' as const, state: { ...next, winnerBoundary: { status: 'blocked' as const, blockerRefs: ['RULE-HIJACK-010'] } } };
    }
    return {
      status: 'accepted' as const,
      state: {
        ...hijacked,
        rootFlow: null,
        winnerBoundary: { status: 'blocked' as const, blockerRefs: ['RULE-HIJACK-010'] }
      }
    };
  }
  const nextStage = effect.family === 'taboo' || effect.family === 'dig_me' || effect.family === 'reverse_confession'
    ? 'prompt'
    : effect.family === 'paranoia'
      ? 'select-mode'
      : effect.family === 'duel'
        ? 'select-timer'
        : 'respond';
  return {
    status: 'accepted' as const,
    state: openEffect(state, { ...effect, targetPlayerId, stage: nextStage })
  };
}

export function submitEffectPrompt(state: CanonicalGameState, actorPlayerId: PlayerId, text: string) {
  const effect = state.pendingEffect;
  if (!effect || effect.stage !== 'prompt') return { status: 'rejected' as const, reason: 'PROMPT_NOT_OPEN' };
  if (effect.actorPlayerId !== actorPlayerId) return { status: 'rejected' as const, reason: 'NOT_EFFECT_ACTOR' };
  if (text.trim().length < 10) return { status: 'rejected' as const, reason: 'MANUAL_PROMPT_LENGTH_INVALID' };
  if (effect.family === 'reverse_confession') {
    return { status: 'accepted' as const, state: openEffect(state, { ...effect, promptText: text.trim(), stage: 'respond' }) };
  }
  return { status: 'accepted' as const, state: openEffect(state, { ...effect, promptText: text.trim(), stage: 'respond' }) };
}

export function answerTaboo(state: CanonicalGameState, actorPlayerId: PlayerId, yes: boolean) {
  const effect = state.pendingEffect;
  if (!effect || effect.family !== 'taboo' || effect.stage !== 'respond') return { status: 'rejected' as const, reason: 'TABOO_RESPONSE_NOT_OPEN' };
  if (effect.targetPlayerId !== actorPlayerId) return { status: 'rejected' as const, reason: 'NOT_EFFECT_TARGET' };
  if (yes) return { status: 'accepted' as const, state: finishPendingEffect(state, effect.actorPlayerId) };
  const acquired = acquirePhysicalDraws({ state, playerId: actorPlayerId, count: 2, acquisition: 'penalty-draw' });
  if (acquired.status === 'rejected') return acquired;
  return { status: 'accepted' as const, state: finishPendingEffect(acquired.result.state, effect.actorPlayerId) };
}

export function answerDigMe(state: CanonicalGameState, actorPlayerId: PlayerId, text: string) {
  const effect = state.pendingEffect;
  if (!effect || effect.family !== 'dig_me' || effect.stage !== 'respond') return { status: 'rejected' as const, reason: 'DIG_ME_RESPONSE_NOT_OPEN' };
  if (effect.targetPlayerId !== actorPlayerId) return { status: 'rejected' as const, reason: 'NOT_EFFECT_TARGET' };
  if (!text.trim()) return { status: 'rejected' as const, reason: 'ANSWER_TEXT_REQUIRED' };
  return { status: 'accepted' as const, state: finishPendingEffect(state, effect.actorPlayerId) };
}

export function submitReverseConfession(state: CanonicalGameState, actorPlayerId: PlayerId, text: string, entropy?: number) {
  const effect = state.pendingEffect;
  if (!effect || effect.family !== 'reverse_confession' || effect.stage !== 'respond') {
    return { status: 'rejected' as const, reason: 'REVERSE_CONFESSION_NOT_OPEN' };
  }
  if (effect.targetPlayerId !== actorPlayerId) return { status: 'rejected' as const, reason: 'NOT_EFFECT_TARGET' };
  const trimmed = text.trim();
  if (!trimmed) return { status: 'rejected' as const, reason: 'ANSWER_TEXT_REQUIRED' };
  const completed: CanonicalGameState = {
    ...state,
    sealedAnswers: [
      ...(state.sealedAnswers ?? []),
      {
        family: 'reverse_confession',
        playerId: actorPlayerId,
        mode: 'type',
        text: trimmed
      }
    ],
    lastReverseConfessionResult: {
      actorPlayerId: effect.actorPlayerId,
      targetPlayerId: actorPlayerId,
      cardInstanceId: effect.cardInstanceId,
      publicResult: 'confessed'
    },
    pendingEffect: { ...effect, blockedReason: null }
  };
  return {
    status: 'accepted' as const,
    state: finishPendingEffect(completed, effect.actorPlayerId, { entropy })
  };
}

export function selectParanoiaSource(state: CanonicalGameState, actorPlayerId: PlayerId, source: string, promptText: string) {
  const effect = requireEffect(state, 'paranoia', 'select-source', actorPlayerId);
  if ('reason' in effect) return { status: 'rejected' as const, reason: effect.reason };
  return { status: 'accepted' as const, state: openEffect(state, { ...effect, mode: source, promptText, stage: 'select-target' }) };
}

export function selectParanoiaMode(state: CanonicalGameState, actorPlayerId: PlayerId, mode: 'classic' | 'stranger') {
  const effect = state.pendingEffect;
  if (!effect || effect.family !== 'paranoia' || effect.stage !== 'select-mode') return { status: 'rejected' as const, reason: 'PARANOIA_MODE_NOT_OPEN' };
  if (effect.actorPlayerId !== actorPlayerId) return { status: 'rejected' as const, reason: 'NOT_EFFECT_ACTOR' };
  return { status: 'accepted' as const, state: openEffect(state, { ...effect, mode, stage: mode === 'classic' ? 'name-answer-player' : 'respond' }) };
}

export function nameParanoiaAnswerPlayer(state: CanonicalGameState, actorPlayerId: PlayerId, namedPlayerId: PlayerId) {
  const effect = state.pendingEffect;
  if (!effect || effect.family !== 'paranoia' || effect.stage !== 'name-answer-player') return { status: 'rejected' as const, reason: 'PARANOIA_NAME_NOT_OPEN' };
  if (effect.targetPlayerId !== actorPlayerId) return { status: 'rejected' as const, reason: 'NOT_EFFECT_TARGET' };
  if (namedPlayerId === actorPlayerId || !state.players.some((player) => player.playerId === namedPlayerId)) {
    return { status: 'rejected' as const, reason: 'INVALID_ANSWER_PLAYER' };
  }
  return { status: 'accepted' as const, state: openEffect(state, { ...effect, secondaryPlayerId: namedPlayerId, stage: 'classic-decision' }) };
}

export function decideParanoiaReveal(state: CanonicalGameState, actorPlayerId: PlayerId, reveal: boolean) {
  const effect = state.pendingEffect;
  if (!effect || effect.family !== 'paranoia' || effect.stage !== 'classic-decision') return { status: 'rejected' as const, reason: 'PARANOIA_DECISION_NOT_OPEN' };
  if (effect.secondaryPlayerId !== actorPlayerId) return { status: 'rejected' as const, reason: 'NOT_ANSWER_PLAYER' };
  if (reveal) return { status: 'accepted' as const, state: finishPendingEffect(state, effect.actorPlayerId) };
  const acquired = acquirePhysicalDraws({ state, playerId: actorPlayerId, count: 1, acquisition: 'penalty-draw' });
  if (acquired.status === 'rejected') return acquired;
  return { status: 'accepted' as const, state: finishPendingEffect(acquired.result.state, effect.actorPlayerId) };
}

export function answerParanoiaStranger(state: CanonicalGameState, actorPlayerId: PlayerId, text: string) {
  const effect = state.pendingEffect;
  if (!effect || effect.family !== 'paranoia' || effect.stage !== 'respond' || effect.mode !== 'stranger') {
    return { status: 'rejected' as const, reason: 'PARANOIA_RESPONSE_NOT_OPEN' };
  }
  if (effect.targetPlayerId !== actorPlayerId) return { status: 'rejected' as const, reason: 'NOT_EFFECT_TARGET' };
  if (!text.trim()) return { status: 'rejected' as const, reason: 'ANSWER_TEXT_REQUIRED' };
  return { status: 'accepted' as const, state: openEffect(state, { ...effect, answers: { [actorPlayerId]: text.trim() }, stage: 'vote' }) };
}

export function voteParanoia(state: CanonicalGameState, actorPlayerId: PlayerId, vote: 'believe' | 'lying') {
  const effect = state.pendingEffect;
  if (!effect || effect.family !== 'paranoia' || effect.stage !== 'vote') return { status: 'rejected' as const, reason: 'PARANOIA_VOTE_NOT_OPEN' };
  if (actorPlayerId === effect.targetPlayerId) return { status: 'rejected' as const, reason: 'TARGET_CANNOT_VOTE' };
  if (effect.votes[actorPlayerId]) return { status: 'rejected' as const, reason: 'DUPLICATE_VOTE' };
  const votes = { ...effect.votes, [actorPlayerId]: vote };
  const eligible = state.players.map((player) => player.playerId).filter((playerId) => playerId !== effect.targetPlayerId);
  if (eligible.some((playerId) => !votes[playerId])) {
    return { status: 'accepted' as const, state: { ...state, pendingEffect: { ...effect, votes } } };
  }
  const lying = Object.values(votes).filter((value) => value === 'lying').length;
  const believe = Object.values(votes).filter((value) => value === 'believe').length;
  if (lying > believe && effect.targetPlayerId) {
    const acquired = acquirePhysicalDraws({ state: { ...state, pendingEffect: { ...effect, votes } }, playerId: effect.targetPlayerId, count: 2, acquisition: 'penalty-draw' });
    if (acquired.status === 'rejected') return acquired;
    return { status: 'accepted' as const, state: finishPendingEffect(acquired.result.state, effect.actorPlayerId) };
  }
  return { status: 'accepted' as const, state: finishPendingEffect({ ...state, pendingEffect: { ...effect, votes } }, effect.actorPlayerId) };
}

export function selectDuelSource(state: CanonicalGameState, actorPlayerId: PlayerId, promptText: string) {
  const effect = requireEffect(state, 'duel', 'select-source', actorPlayerId);
  if ('reason' in effect) return { status: 'rejected' as const, reason: effect.reason };
  return { status: 'accepted' as const, state: openEffect(state, { ...effect, promptText, stage: 'select-target' }) };
}

export const APPROVED_DUEL_TIMER_SECONDS = [15, 30, 60] as const;

function parseDuelTimerSeconds(timerChoice: unknown): 15 | 30 | 60 | null {
  const normalized = typeof timerChoice === 'number' ? String(timerChoice) : typeof timerChoice === 'string' ? timerChoice.trim() : '';
  if (normalized === '15') return 15;
  if (normalized === '30') return 30;
  if (normalized === '60') return 60;
  return null;
}

function withoutStageDeadlines(state: CanonicalGameState) {
  return state.deadlines.filter((deadline) => deadline.owner.kind !== 'stage');
}

export function selectDuelTimer(
  state: CanonicalGameState,
  actorPlayerId: PlayerId,
  timerChoice: string | number,
  nowEpochMs: number
) {
  const effect = state.pendingEffect;
  if (!effect || effect.family !== 'duel' || effect.stage !== 'select-timer') return { status: 'rejected' as const, reason: 'DUEL_TIMER_NOT_OPEN' };
  if (effect.actorPlayerId !== actorPlayerId) return { status: 'rejected' as const, reason: 'NOT_EFFECT_ACTOR' };
  const seconds = parseDuelTimerSeconds(timerChoice);
  if (seconds === null) return { status: 'rejected' as const, reason: 'INVALID_DUEL_TIMER' };
  const stageId = `duel:challenger-answer:${effect.cardInstanceId}`;
  const deadlineId = `duel-challenger:${effect.cardInstanceId}:${state.revision}`;
  const dueAtEpochMs = nowEpochMs + seconds * 1000;
  const withDeadline: CanonicalGameState = {
    ...state,
    deadlines: [
      ...withoutStageDeadlines(state),
      {
        deadlineId,
        dueAtEpochMs,
        owner: { kind: 'stage', refId: stageId },
        audience: { kind: 'public' }
      }
    ]
  };
  return {
    status: 'accepted' as const,
    state: openEffect(
      withDeadline,
      { ...effect, mode: String(seconds), stage: 'challenger-answer', blockedReason: null },
      {
        eligibleParticipantIds: [effect.actorPlayerId],
        pendingParticipantIds: [effect.actorPlayerId],
        acceptedSubmissions: [],
        deadlineId,
        completionPolicyRef: 'RULE-DUEL-003'
      }
    )
  };
}

function openDuelOpponentAnswer(
  state: CanonicalGameState,
  effect: CanonicalPendingEffect,
  answers: Readonly<Record<PlayerId, string>>,
  nowEpochMs: number
) {
  const seconds = parseDuelTimerSeconds(effect.mode) ?? 30;
  const targetPlayerId = effect.targetPlayerId;
  const stageId = `duel:opponent-answer:${effect.cardInstanceId}`;
  const deadlineId = `duel-opponent:${effect.cardInstanceId}:${state.revision}`;
  const dueAtEpochMs = nowEpochMs + seconds * 1000;
  const withDeadline: CanonicalGameState = {
    ...state,
    deadlines: [
      ...withoutStageDeadlines(state),
      {
        deadlineId,
        dueAtEpochMs,
        owner: { kind: 'stage', refId: stageId },
        audience: { kind: 'public' }
      }
    ]
  };
  return {
    status: 'accepted' as const,
    state: openEffect(
      withDeadline,
      { ...effect, answers, stage: 'opponent-answer', blockedReason: null },
      {
        eligibleParticipantIds: targetPlayerId ? [targetPlayerId] : [],
        pendingParticipantIds: targetPlayerId ? [targetPlayerId] : [],
        acceptedSubmissions: [],
        deadlineId,
        completionPolicyRef: 'RULE-DUEL-003'
      }
    )
  };
}

export function answerDuel(
  state: CanonicalGameState,
  actorPlayerId: PlayerId,
  text: string,
  nowEpochMs: number,
  entropy?: number
) {
  const effect = state.pendingEffect;
  if (!effect || effect.family !== 'duel') return { status: 'rejected' as const, reason: 'DUEL_NOT_ACTIVE' };
  if (!text.trim()) return { status: 'rejected' as const, reason: 'ANSWER_TEXT_REQUIRED' };
  if (effect.stage === 'challenger-answer' && effect.actorPlayerId === actorPlayerId) {
    return openDuelOpponentAnswer(state, effect, { ...effect.answers, [actorPlayerId]: text.trim() }, nowEpochMs);
  }
  if (effect.stage === 'opponent-answer' && effect.targetPlayerId === actorPlayerId) {
    return finishDuelAnswers(state, effect, { ...effect.answers, [actorPlayerId]: text.trim() }, entropy);
  }
  return { status: 'rejected' as const, reason: 'DUEL_ANSWER_NOT_OPEN' };
}

export function markDuelAnsweredLive(
  state: CanonicalGameState,
  actorPlayerId: PlayerId,
  nowEpochMs: number,
  entropy?: number
) {
  const effect = state.pendingEffect;
  if (!effect || effect.family !== 'duel') return { status: 'rejected' as const, reason: 'DUEL_NOT_ACTIVE' };
  if (effect.stage === 'challenger-answer' && effect.actorPlayerId === actorPlayerId) {
    return openDuelOpponentAnswer(state, effect, { ...effect.answers, [actorPlayerId]: 'answered-live' }, nowEpochMs);
  }
  if (effect.stage === 'opponent-answer' && effect.targetPlayerId === actorPlayerId) {
    return finishDuelAnswers(state, effect, { ...effect.answers, [actorPlayerId]: 'answered-live' }, entropy);
  }
  return { status: 'rejected' as const, reason: 'DUEL_ANSWER_NOT_OPEN' };
}

function finishDuelAnswers(
  state: CanonicalGameState,
  effect: CanonicalPendingEffect,
  answers: Readonly<Record<PlayerId, string>>,
  entropy?: number
) {
  const voters = state.players.map((player) => player.playerId).filter((playerId) => playerId !== effect.actorPlayerId && playerId !== effect.targetPlayerId);
  const answered: CanonicalGameState = {
    ...state,
    deadlines: withoutStageDeadlines(state),
    pendingEffect: { ...effect, answers }
  };
  if (voters.length === 0) {
    return {
      status: 'accepted' as const,
      state: finishPendingEffect({
        ...answered,
        lastDuelResult: {
          challengerPlayerId: effect.actorPlayerId,
          opponentPlayerId: effect.targetPlayerId,
          winnerPlayerId: null,
          outcome: state.players.length === 2 ? 'two-player' : 'no-voters'
        }
      }, effect.actorPlayerId, { entropy })
    };
  }
  return {
    status: 'accepted' as const,
    state: openEffect(
      answered,
      { ...effect, answers, stage: 'vote', blockedReason: null },
      {
        eligibleParticipantIds: voters,
        pendingParticipantIds: voters,
        acceptedSubmissions: [],
        deadlineId: null,
        completionPolicyRef: 'RULE-DUEL'
      }
    )
  };
}

export function voteDuel(state: CanonicalGameState, actorPlayerId: PlayerId, candidatePlayerId: PlayerId, entropy?: number) {
  const effect = state.pendingEffect;
  if (!effect || effect.family !== 'duel' || effect.stage !== 'vote') return { status: 'rejected' as const, reason: 'DUEL_VOTE_NOT_OPEN' };
  if (actorPlayerId === effect.actorPlayerId || actorPlayerId === effect.targetPlayerId) return { status: 'rejected' as const, reason: 'DUELIST_CANNOT_VOTE' };
  if (!state.players.some((player) => player.playerId === actorPlayerId)) return { status: 'rejected' as const, reason: 'NOT_ELIGIBLE_VOTER' };
  if (candidatePlayerId !== effect.actorPlayerId && candidatePlayerId !== effect.targetPlayerId) {
    return { status: 'rejected' as const, reason: 'INVALID_DUEL_CANDIDATE' };
  }
  if (effect.votes[actorPlayerId]) return { status: 'rejected' as const, reason: 'DUPLICATE_VOTE' };
  const votes = { ...effect.votes, [actorPlayerId]: candidatePlayerId };
  const voters = state.players.map((player) => player.playerId).filter((playerId) => playerId !== effect.actorPlayerId && playerId !== effect.targetPlayerId);
  const pending = voters.filter((playerId) => !votes[playerId]);
  if (pending.length > 0) {
    return {
      status: 'accepted' as const,
      state: openEffect(
        state,
        { ...effect, votes },
        {
          eligibleParticipantIds: voters,
          pendingParticipantIds: pending,
          acceptedSubmissions: voters
            .filter((playerId) => Boolean(votes[playerId]))
            .map((playerId) => ({
              submissionId: `duel-vote:${effect.cardInstanceId}:${playerId}`,
              participantId: playerId,
              payload: { candidatePlayerId: votes[playerId] }
            })),
          deadlineId: null,
          completionPolicyRef: 'RULE-DUEL'
        }
      )
    };
  }
  const tallies = new Map<string, number>();
  for (const candidate of Object.values(votes)) tallies.set(candidate, (tallies.get(candidate) ?? 0) + 1);
  const ranked = [...tallies.entries()].sort((left, right) => right[1] - left[1]);
  const uniqueTop = ranked.length > 0 && (ranked.length === 1 || ranked[0][1] > ranked[1][1]);
  const duelWinnerId = uniqueTop ? ranked[0][0] : null;
  const duelRecapWins = duelWinnerId
    ? { ...(state.duelRecapWins ?? {}), [duelWinnerId]: (state.duelRecapWins?.[duelWinnerId] ?? 0) + 1 }
    : state.duelRecapWins;
  return {
    status: 'accepted' as const,
    state: finishPendingEffect({
      ...state,
      deadlines: withoutStageDeadlines(state),
      pendingEffect: { ...effect, votes },
      lastDuelResult: {
        challengerPlayerId: effect.actorPlayerId,
        opponentPlayerId: effect.targetPlayerId,
        winnerPlayerId: duelWinnerId,
        outcome: uniqueTop ? 'unique-top' : 'tie'
      },
      ...(duelRecapWins ? { duelRecapWins } : {})
    }, effect.actorPlayerId, { entropy })
  };
}

export function applyDuelTimeout(
  state: CanonicalGameState,
  deadlineId: string,
  nowEpochMs: number,
  entropy?: number
) {
  const deadline = state.deadlines.find((entry) => entry.deadlineId === deadlineId);
  if (!deadline) return { status: 'rejected' as const, reason: 'NO_LEGITIMATE_DEADLINE' };
  const effect = state.pendingEffect;
  const isDuelAnswerDeadline = Boolean(
    effect
    && effect.family === 'duel'
    && (effect.stage === 'challenger-answer' || effect.stage === 'opponent-answer')
    && deadline.owner.kind === 'stage'
    && deadline.owner.refId === state.rootFlow?.stage.stageId
  );
  if (!isDuelAnswerDeadline) {
    return { status: 'rejected' as const, reason: 'FAMILY_TIMEOUT_CONSEQUENCE_UNRESOLVED' };
  }
  if (nowEpochMs < deadline.dueAtEpochMs) {
    return { status: 'rejected' as const, reason: 'DEADLINE_NOT_DUE' };
  }
  const timedOut: CanonicalGameState = {
    ...state,
    deadlines: state.deadlines.filter((entry) => entry.deadlineId !== deadlineId),
    lastDuelResult: {
      challengerPlayerId: effect!.actorPlayerId,
      opponentPlayerId: effect!.targetPlayerId,
      winnerPlayerId: null,
      outcome: 'timeout'
    },
    pendingEffect: { ...effect!, blockedReason: null }
  };
  return {
    status: 'accepted' as const,
    state: finishPendingEffect(timedOut, effect!.actorPlayerId, { entropy })
  };
}

export function selectMachiavelliEffect(state: CanonicalGameState, actorPlayerId: PlayerId, choice: string, entropy: number) {
  const effect = requireEffect(state, 'machiavelli', 'select-effect', actorPlayerId);
  if ('reason' in effect) return { status: 'rejected' as const, reason: effect.reason };
  if (choice === 'paranoia_spreads') return { status: 'rejected' as const, reason: 'MACHIAVELLI_PARANOIA_SPLIT_UNRESOLVED' };
  let next = state;
  if (choice === 'convert_the_weak') next = { ...next, convertedSkipToDraw: true };
  if (choice === 'no_mercy') {
    const removed = [
      ...next.zones.drawPile.filter((cardId) => runtimeFamily(next, cardId) === 'nope'),
      ...next.zones.discardPile.filter((cardId) => runtimeFamily(next, cardId) === 'nope'),
      ...Object.values(next.zones.hands).flat().filter((cardId) => runtimeFamily(next, cardId) === 'nope')
    ];
    next = {
      ...next,
      removedCardIds: [...(next.removedCardIds ?? []), ...removed],
      zones: {
        ...next.zones,
        drawPile: next.zones.drawPile.filter((cardId) => runtimeFamily(next, cardId) !== 'nope'),
        discardPile: next.zones.discardPile.filter((cardId) => runtimeFamily(next, cardId) !== 'nope'),
        hands: Object.fromEntries(Object.entries(next.zones.hands).map(([playerId, hand]) => [playerId, hand.filter((cardId) => runtimeFamily(next, cardId) !== 'nope')]))
      }
    };
  }
  if (choice === 'taboo_for_all' || choice === 'reverse_confession') {
    const family = choice === 'taboo_for_all' ? 'taboo' : 'reverse_confession';
    const runtimeCards = { ...(next.runtimeCards ?? {}) };
    const hands = { ...next.zones.hands };
    next.players.forEach((player, index) => {
      const cardId = `generated_${family}_${next.revision}_${index}_${Math.abs(entropy)}`;
      runtimeCards[cardId] = { family };
      hands[player.playerId] = [...(hands[player.playerId] ?? []), cardId];
    });
    next = { ...next, runtimeCards, zones: { ...next.zones, hands } };
  }
  if (choice === 'double_the_pressure') {
    const runtimeCards = { ...(next.runtimeCards ?? {}) };
    const extras: string[] = [];
    next.zones.drawPile.forEach((cardId, index) => {
      const family = runtimeFamily(next, cardId);
      if (family === 'truth' || family === 'dare') {
        const generated = `generated_${family}_${next.revision}_${index}_${Math.abs(entropy)}`;
        runtimeCards[generated] = { family, sourceCardInstanceId: cardId };
        extras.push(generated);
      }
    });
    next = { ...next, runtimeCards, zones: { ...next.zones, drawPile: [...next.zones.drawPile, ...extras] } };
  }
  if (!['convert_the_weak', 'taboo_for_all', 'no_mercy', 'double_the_pressure', 'reverse_confession'].includes(choice)) {
    return { status: 'rejected' as const, reason: 'INVALID_MACHIAVELLI_CHOICE' };
  }
  return { status: 'accepted' as const, state: finishPendingEffect({ ...next, pendingEffect: effect }, actorPlayerId) };
}

export function selectTruthOrChaosQuestion(state: CanonicalGameState, actorPlayerId: PlayerId, promptText: string) {
  const effect = requireEffect(state, 'truth_or_chaos', 'select-source', actorPlayerId);
  if ('reason' in effect) return { status: 'rejected' as const, reason: effect.reason };
  const cleaned = promptText.trim();
  if (cleaned.length < 10) return { status: 'rejected' as const, reason: 'MANUAL_PROMPT_LENGTH_INVALID' };
  const eligible = otherPlayers(state, effect.actorPlayerId);
  return {
    status: 'accepted' as const,
    state: openEffect(
      state,
      {
        ...effect,
        promptText: cleaned,
        stage: 'consensus',
        answers: {},
        votes: {},
        blockedReason: null
      },
      {
        eligibleParticipantIds: eligible,
        pendingParticipantIds: eligible,
        acceptedSubmissions: [],
        completionPolicyRef: 'RULE-TRUTH-OR-CHAOS-016'
      }
    )
  };
}

export function submitTruthOrChaosChoice(
  state: CanonicalGameState,
  actorPlayerId: PlayerId,
  choice: string,
  entropy?: number
) {
  const effect = state.pendingEffect;
  if (!effect || effect.family !== 'truth_or_chaos' || effect.stage !== 'consensus') {
    return { status: 'rejected' as const, reason: 'TRUTH_OR_CHAOS_CONSENSUS_NOT_OPEN' };
  }
  if (actorPlayerId === effect.actorPlayerId) {
    return { status: 'rejected' as const, reason: 'INSTIGATOR_CANNOT_ANSWER' };
  }
  const eligible = otherPlayers(state, effect.actorPlayerId);
  if (!eligible.includes(actorPlayerId)) {
    return { status: 'rejected' as const, reason: 'NOT_ELIGIBLE_PARTICIPANT' };
  }
  if (effect.answers[actorPlayerId]) {
    return { status: 'rejected' as const, reason: 'DUPLICATE_SUBMISSION' };
  }
  const normalized = choice.trim().toLowerCase();
  if (normalized !== 'yes' && normalized !== 'no') {
    return { status: 'rejected' as const, reason: 'INVALID_TRUTH_OR_CHAOS_CHOICE' };
  }
  const answers = { ...effect.answers, [actorPlayerId]: normalized };
  const pending = eligible.filter((playerId) => !answers[playerId]);
  const acceptedSubmissions = eligible
    .filter((playerId) => Boolean(answers[playerId]))
    .map((playerId) => ({
      submissionId: `toc-choice:${effect.cardInstanceId}:${playerId}`,
      participantId: playerId,
      payload: { choice: answers[playerId] }
    }));

  if (pending.length > 0) {
    return {
      status: 'accepted' as const,
      state: openEffect(
        state,
        { ...effect, answers, stage: 'consensus', blockedReason: null },
        {
          eligibleParticipantIds: eligible,
          pendingParticipantIds: pending,
          acceptedSubmissions,
          completionPolicyRef: 'RULE-TRUTH-OR-CHAOS-016'
        }
      )
    };
  }

  const distinct = new Set(eligible.map((playerId) => answers[playerId]));
  if (distinct.size <= 1) {
    const resolvedState: CanonicalGameState = {
      ...state,
      pendingEffect: { ...effect, answers, blockedReason: null },
      lastTruthOrChaosResult: {
        actorPlayerId: effect.actorPlayerId,
        cardInstanceId: effect.cardInstanceId,
        outcome: 'unanimous'
      }
    };
    return {
      status: 'accepted' as const,
      state: finishPendingEffect(resolvedState, effect.actorPlayerId, { entropy })
    };
  }

  return {
    status: 'accepted' as const,
    state: openEffect(
      state,
      {
        ...effect,
        answers,
        votes: {},
        stage: 'group-dare-prompt',
        blockedReason: null
      },
      {
        eligibleParticipantIds: [effect.actorPlayerId],
        pendingParticipantIds: [effect.actorPlayerId],
        acceptedSubmissions: [],
        completionPolicyRef: 'RULE-TRUTH-OR-CHAOS-015'
      }
    )
  };
}

export function submitTruthOrChaosGroupDare(
  state: CanonicalGameState,
  actorPlayerId: PlayerId,
  text: string
) {
  const effect = requireEffect(state, 'truth_or_chaos', 'group-dare-prompt', actorPlayerId);
  if ('reason' in effect) return { status: 'rejected' as const, reason: effect.reason };
  const cleaned = text.trim();
  if (cleaned.length < 10) return { status: 'rejected' as const, reason: 'MANUAL_PROMPT_LENGTH_INVALID' };
  const eligible = otherPlayers(state, effect.actorPlayerId);
  return {
    status: 'accepted' as const,
    state: openEffect(
      state,
      {
        ...effect,
        promptText: cleaned,
        votes: {},
        stage: 'group-dare-respond',
        blockedReason: null
      },
      {
        eligibleParticipantIds: eligible,
        pendingParticipantIds: eligible,
        acceptedSubmissions: [],
        completionPolicyRef: 'RULE-TRUTH-OR-CHAOS-015'
      }
    )
  };
}

export function respondTruthOrChaosGroupDare(
  state: CanonicalGameState,
  actorPlayerId: PlayerId,
  response:
    | { readonly kind: 'complete'; readonly mode: 'type' | 'speak' | 'answered-live'; readonly text?: string }
    | { readonly kind: 'refuse' },
  entropy?: number
) {
  const effect = state.pendingEffect;
  if (!effect || effect.family !== 'truth_or_chaos' || effect.stage !== 'group-dare-respond') {
    return { status: 'rejected' as const, reason: 'TRUTH_OR_CHAOS_GROUP_DARE_NOT_OPEN' };
  }
  if (actorPlayerId === effect.actorPlayerId) {
    return { status: 'rejected' as const, reason: 'INSTIGATOR_CANNOT_RESPOND' };
  }
  const eligible = otherPlayers(state, effect.actorPlayerId);
  if (!eligible.includes(actorPlayerId)) {
    return { status: 'rejected' as const, reason: 'NOT_ELIGIBLE_PARTICIPANT' };
  }
  if (effect.votes[actorPlayerId]) {
    return { status: 'rejected' as const, reason: 'DUPLICATE_SUBMISSION' };
  }

  let workingState = state;
  let outcomeValue: 'completed' | 'refused';
  if (response.kind === 'complete') {
    const trimmed = response.text?.trim() ?? '';
    if ((response.mode === 'type' || response.mode === 'speak') && !trimmed) {
      return { status: 'rejected' as const, reason: 'ANSWER_TEXT_REQUIRED' };
    }
    outcomeValue = 'completed';
    workingState = {
      ...workingState,
      sealedAnswers: [
        ...(workingState.sealedAnswers ?? []),
        {
          family: 'truth_or_chaos',
          playerId: actorPlayerId,
          mode: response.mode,
          text: response.mode === 'answered-live' ? null : trimmed
        }
      ]
    };
  } else {
    const acquired = acquirePhysicalDraws({
      state: workingState,
      playerId: actorPlayerId,
      count: 2,
      acquisition: 'penalty-draw'
    });
    if (acquired.status === 'rejected') return acquired;
    workingState = acquired.result.state;
    outcomeValue = 'refused';
  }

  const votes = { ...effect.votes, [actorPlayerId]: outcomeValue };
  const pending = eligible.filter((playerId) => !votes[playerId]);
  const acceptedSubmissions = eligible
    .filter((playerId) => Boolean(votes[playerId]))
    .map((playerId) => ({
      submissionId: `toc-group-dare:${effect.cardInstanceId}:${playerId}`,
      participantId: playerId,
      payload: { outcome: votes[playerId] }
    }));

  if (pending.length > 0) {
    return {
      status: 'accepted' as const,
      state: openEffect(
        workingState,
        { ...effect, votes, stage: 'group-dare-respond', blockedReason: null },
        {
          eligibleParticipantIds: eligible,
          pendingParticipantIds: pending,
          acceptedSubmissions,
          completionPolicyRef: 'RULE-TRUTH-OR-CHAOS-015'
        }
      )
    };
  }

  const completedState: CanonicalGameState = {
    ...workingState,
    pendingEffect: { ...effect, votes, blockedReason: null },
    lastTruthOrChaosResult: {
      actorPlayerId: effect.actorPlayerId,
      cardInstanceId: effect.cardInstanceId,
      outcome: 'group-dare-resolved'
    }
  };
  return {
    status: 'accepted' as const,
    state: finishPendingEffect(completedState, effect.actorPlayerId, { entropy })
  };
}

export function applyChaosReverseOrder(state: CanonicalGameState, entropy?: number) {
  const effect = state.pendingEffect;
  if (!effect || effect.family !== 'chaos') return { status: 'rejected' as const, reason: 'CHAOS_NOT_ACTIVE' };
  const nextDirection = state.turn?.direction === 'counterclockwise' ? 'clockwise' : 'counterclockwise';
  const reversed: CanonicalGameState = {
    ...state,
    chaosReverseActive: true,
    lastChaosResult: {
      actorPlayerId: effect.actorPlayerId,
      chaosEffect: 'reverse_order',
      cardInstanceId: effect.cardInstanceId
    },
    persistentEffects: [
      ...state.persistentEffects.filter((entry) => entry.effectKind !== 'chaos-reverse-order'),
      {
        effectId: `chaos-reverse:${effect.cardInstanceId}`,
        effectKind: 'chaos-reverse-order',
        sourceCardInstanceId: effect.cardInstanceId,
        subjectPlayerIds: state.players.map((player) => player.playerId),
        deadlineId: null,
        audience: { kind: 'public' }
      }
    ],
    turn: state.turn ? { ...state.turn, direction: nextDirection } : state.turn,
    pendingEffect: { ...effect, chaosEffect: 'reverse_order', blockedReason: null }
  };
  return { status: 'accepted' as const, state: finishPendingEffect(reversed, effect.actorPlayerId, { entropy }) };
}

export function applyBlindSwap(state: CanonicalGameState, entropy: number) {
  const effect = state.pendingEffect;
  if (!effect || effect.family !== 'chaos') return { status: 'rejected' as const, reason: 'CHAOS_NOT_ACTIVE' };
  const ordered = [...state.players].sort((a, b) => a.seat - b.seat);
  if (ordered.length < 2) {
    return { status: 'accepted' as const, state: finishPendingEffect({ ...state, pendingEffect: { ...effect, chaosEffect: 'blind_swap', blockedReason: null } }, effect.actorPlayerId, { entropy }) };
  }
  const outgoing = new Map<PlayerId, readonly CardInstanceId[]>();
  const retained = new Map<PlayerId, readonly CardInstanceId[]>();
  ordered.forEach((player, index) => {
    const hand = state.zones.hands[player.playerId] ?? [];
    const split = pickRandomCards(hand, 3, entropy ^ Math.imul(index + 1, 2654435761) ^ state.revision);
    outgoing.set(player.playerId, split.outgoing);
    retained.set(player.playerId, split.retained);
  });
  const nextHands: Record<PlayerId, CardInstanceId[]> = {};
  ordered.forEach((player, index) => {
    const sender = ordered[(index - 1 + ordered.length) % ordered.length];
    nextHands[player.playerId] = [
      ...(retained.get(player.playerId) ?? []),
      ...(outgoing.get(sender.playerId) ?? [])
    ];
  });
  const swapped: CanonicalGameState = {
    ...state,
    zones: {
      ...state.zones,
      hands: nextHands
    },
    lastChaosResult: {
      actorPlayerId: effect.actorPlayerId,
      chaosEffect: 'blind_swap',
      cardInstanceId: effect.cardInstanceId
    },
    pendingEffect: { ...effect, chaosEffect: 'blind_swap', blockedReason: null }
  };
  return { status: 'accepted' as const, state: finishPendingEffect(swapped, effect.actorPlayerId, { entropy }) };
}

export function applyChaosEffect(state: CanonicalGameState, entropy: number) {
  const effect = state.pendingEffect;
  if (!effect || effect.family !== 'chaos') return { status: 'rejected' as const, reason: 'CHAOS_NOT_ACTIVE' };
  const selected = selectChaosEffectKind(entropy);
  return selected === 'blind_swap'
    ? applyBlindSwap(state, entropy)
    : applyChaosReverseOrder(state, entropy);
}
