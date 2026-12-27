import { CANONICAL_CARD_INSTANCES } from '@cribbit/cards/server';
import type { CardColor, PhysicalCardInstance } from '@cribbit/cards/server';
import type {
  DrawCardCommandPayload,
  GameCommandPayload,
  GameViewCard,
  GameViewProjection,
  PlayCardCommandPayload,
  SelectWildColorCommandPayload
} from '@cribbit/contracts';

import type {
  CanonicalGameState,
  CanonicalPlayerState,
  CardInstanceId,
  PlayerId
} from './state.ts';
import type {
  EngineEffect,
  EngineTransitionDefinition
} from './kernel.ts';
import { MIN_GAME_PLAYERS, nextWaitingSeat } from './admission.ts';
import { settleContinuation } from './continuation.ts';
import {
  assertCanonicalPhysicalConservation,
  isExactCanonicalDeckOrder
} from './deck-invariants.ts';
import {
  applyDrawCard,
  applyReverse,
  applySkip,
  applyWildColor,
  beginWildColorSelection,
  WILD_COLORS
} from './families/simple-effects.ts';
import { acquirePhysicalDraws, drawBatchIsAvailable } from './acquisition.ts';
import { activateGhost, armGhost, canActivateGhost, consumeGhostTurn, isArmedGhostCard } from './families/ghost.ts';
import {
  answerDigMe,
  answerDuel,
  applyDuelTimeout,
  markDuelAnsweredLive,
  answerParanoiaStranger,
  answerTaboo,
  beginForcedFamily,
  decideParanoiaReveal,
  nameParanoiaAnswerPlayer,
  runtimeFamily,
  selectDuelSource,
  selectDuelTimer,
  selectEffectTarget,
  selectMachiavelliEffect,
  selectParanoiaMode,
  selectParanoiaSource,
  selectTruthOrChaosQuestion,
  submitTruthOrChaosChoice,
  submitTruthOrChaosGroupDare,
  respondTruthOrChaosGroupDare,
  finishPendingEffect,
  startNextForcedInteraction,
  submitEffectPrompt,
  submitReverseConfession,
  voteDuel,
  voteParanoia
} from './flows/table-effects.ts';
import {
  beginSocialFlow,
  commitSocialPrompt,
  completeSocialResponse,
  flagSocialPrompt,
  passSocialChallenge,
  playNopeOnSocial,
  rewindSocialPrompt,
  selectSocialSource,
  selectSocialTarget,
  startNextForcedSocial,
  submitManualSocialPrompt,
  type SocialAuthoritativeInputs
} from './flows/social.ts';
import type { EstablishedPrompt } from '@cribbit/prompts/server';

const OPENING_HAND_SIZE = 7;
const DEFAULT_MODE_LABEL = 'Clean Web Slice';

const cardsById: ReadonlyMap<CardInstanceId, PhysicalCardInstance> = new Map(
  CANONICAL_CARD_INSTANCES.map((card) => [card.instanceId, card])
);

export function canonicalDeckInstanceIds(): readonly CardInstanceId[] {
  return CANONICAL_CARD_INSTANCES.map((card) => card.instanceId);
}

function displayName(player: CanonicalPlayerState): string {
  return player.displayName ?? player.playerId;
}

function avatarLabel(name: string): string {
  return name.trim().slice(0, 2).toUpperCase() || 'CR';
}

function cardToView(cardId: CardInstanceId): GameViewCard {
  const card = cardsById.get(cardId);
  if (!card) return { instanceId: cardId, family: 'generated', label: cardId, copy: 1 };
  return {
    instanceId: card.instanceId,
    family: card.family,
    label: card.family === 'number' ? String(card.value) : card.family.replaceAll('_', ' ').toUpperCase(),
    copy: card.copy,
    ...(card.color === undefined ? {} : { color: card.color }),
    ...(card.value === undefined ? {} : { value: card.value })
  };
}

function discardToView(state: CanonicalGameState, index: number): GameViewCard {
  const id = state.zones.discardPile[index];
  return isArmedGhostCard(state, id)
    ? { instanceId: `face-down-${index}`, family: 'face-down', label: 'Face-down card', copy: 1 }
    : cardToView(id);
}

function requireTurn(state: CanonicalGameState): NonNullable<CanonicalGameState['turn']> | null {
  return state.turn ?? null;
}

function handFor(state: CanonicalGameState, playerId: PlayerId): readonly CardInstanceId[] {
  return state.zones.hands[playerId] ?? [];
}

function phaseOf(state: CanonicalGameState): 'waiting' | 'active' | 'resolved' {
  if (state.winnerBoundary.status === 'declared') return 'resolved';
  return state.lifecycle?.phase ?? (state.turn ? 'active' : 'waiting');
}

export function createWaitingGameState(input: {
  readonly sessionId: string;
  readonly hostPlayerId: PlayerId;
  readonly hostDisplayName: string;
}): CanonicalGameState {
  return {
    gameId: input.sessionId,
    revision: 0,
    players: [{ playerId: input.hostPlayerId, seat: 0, displayName: input.hostDisplayName }],
    zones: { drawPile: [], discardPile: [], hands: { [input.hostPlayerId]: [] }, pendingForced: [] },
    rootFlow: null,
    continuations: [],
    persistentEffects: [],
    deadlines: [],
    winnerBoundary: { status: 'ready' },
    lifecycle: { phase: 'waiting', hostPlayerId: input.hostPlayerId },
    turn: null,
    forcedQueue: [],
    pendingWild: null
  };
}

export function addWaitingPlayer(input: {
  readonly state: CanonicalGameState;
  readonly playerId: PlayerId;
  readonly displayName: string;
}): { readonly status: 'accepted'; readonly state: CanonicalGameState } | { readonly status: 'rejected'; readonly reason: string } {
  if (phaseOf(input.state) !== 'waiting') return { status: 'rejected', reason: 'SESSION_ALREADY_STARTED' };
  if (input.state.players.some((player) => player.playerId === input.playerId)) return { status: 'rejected', reason: 'PLAYER_ALREADY_JOINED' };
  const allocated = nextWaitingSeat(input.state);
  if (allocated.playerId !== input.playerId) return { status: 'rejected', reason: 'PLAYER_ID_ALLOCATION_MISMATCH' };
  const nextPlayers = [...input.state.players, { playerId: input.playerId, seat: allocated.seat, displayName: input.displayName }];
  return {
    status: 'accepted',
    state: {
      ...input.state,
      revision: input.state.revision + 1,
      players: nextPlayers,
      zones: {
        ...input.state.zones,
        hands: { ...input.state.zones.hands, [input.playerId]: [] }
      }
    }
  };
}

export function startPlayableGame(input: {
  readonly state: CanonicalGameState;
  readonly shuffledDeck: readonly CardInstanceId[];
}): { readonly status: 'accepted'; readonly state: CanonicalGameState } | { readonly status: 'rejected'; readonly reason: string } {
  if (phaseOf(input.state) !== 'waiting') return { status: 'rejected', reason: 'SESSION_ALREADY_STARTED' };
  if (input.state.players.length < MIN_GAME_PLAYERS) return { status: 'rejected', reason: 'START_REQUIRES_TWO_PLAYERS' };
  if (!isExactCanonicalDeckOrder(input.shuffledDeck)) return { status: 'rejected', reason: 'INVALID_DECK_ORDER' };

  const hands: Record<PlayerId, CardInstanceId[]> = Object.fromEntries(input.state.players.map((player) => [player.playerId, []]));
  let cursor = 0;
  for (let round = 0; round < OPENING_HAND_SIZE; round += 1) {
    for (const player of input.state.players) {
      const cardId = input.shuffledDeck[cursor++];
      if (!cardId) return { status: 'rejected', reason: 'DECK_TOO_SMALL' };
      hands[player.playerId].push(cardId);
    }
  }

  const remaining = input.shuffledDeck.slice(cursor);
  const discardIndex = remaining.findIndex((cardId) => cardsById.get(cardId)?.family === 'number');
  if (discardIndex < 0) return { status: 'rejected', reason: 'OPENING_DISCARD_NUMBER_CARD_UNAVAILABLE' };
  const discardCard = remaining[discardIndex];
  const drawPile = remaining.filter((_, index) => index !== discardIndex);
  const card = cardsById.get(discardCard);

  const started: CanonicalGameState = {
    ...input.state,
    revision: input.state.revision + 1,
    zones: { drawPile, discardPile: [discardCard], hands, pendingForced: [] },
    lifecycle: { phase: 'active', hostPlayerId: input.state.lifecycle?.hostPlayerId ?? input.state.players[0].playerId },
    turn: {
      currentPlayerId: input.state.players[0].playerId,
      direction: 'clockwise',
      activeColor: card?.color ?? null,
      round: 1
    },
    winnerBoundary: { status: 'ready' },
    forcedQueue: [],
    pendingWild: null,
    rootFlow: null,
    continuations: []
  };
  assertCanonicalPhysicalConservation(started);
  return { status: 'accepted', state: started };
}

function withAdvancedTurn(state: CanonicalGameState, actorPlayerId: PlayerId): CanonicalGameState {
  return settleContinuation({ state, actorPlayerId, advanceTurn: true });
}

export function admitWaitingPlayer(input: {
  readonly state: CanonicalGameState;
  readonly displayName: string;
}): { readonly status: 'accepted'; readonly state: CanonicalGameState; readonly playerId: PlayerId; readonly seat: number } | { readonly status: 'rejected'; readonly reason: string } {
  const allocated = nextWaitingSeat(input.state);
  const added = addWaitingPlayer({ state: input.state, playerId: allocated.playerId, displayName: input.displayName });
  if (added.status === 'rejected') return added;
  return { status: 'accepted', state: added.state, playerId: allocated.playerId, seat: allocated.seat };
}

function isActorTurn(state: CanonicalGameState, actorPlayerId: PlayerId): boolean {
  if (phaseOf(state) !== 'active' || state.winnerBoundary.status === 'declared') return false;
  if (state.pendingSocial) return false;
  if (state.pendingEffect?.family === 'hijack' && state.pendingEffect.stage === 'takeover') {
    return state.pendingEffect.targetPlayerId === actorPlayerId && state.turn?.currentPlayerId === actorPlayerId;
  }
  if (state.pendingEffect && state.pendingEffect.stage !== 'takeover') return false;
  return state.rootFlow === null && state.turn?.currentPlayerId === actorPlayerId;
}
export function isCanonicalHandPlayEligible(state: CanonicalGameState, playerId: PlayerId, cardInstanceId: CardInstanceId): boolean {
  if (!isActorTurn(state, playerId)) return false;
  if (!handFor(state, playerId).includes(cardInstanceId)) return false;
  const card = cardsById.get(cardInstanceId);
  const family = runtimeFamily(state, cardInstanceId) ?? card?.family;
  if (!family) return false;
  const topDiscardId = state.zones.discardPile.at(-1);
  if (!topDiscardId) return false;
  const topDiscard = cardsById.get(topDiscardId);
  if (!topDiscard) return false;
  // RULE-NOPE is more specific than the broad owner Special definition:
  // Nope remains reaction-only until a typed PLAY_NOPE path exists.
  if (family === 'nope') return false;
  if (family !== 'number') return (runtimeFamily(state, topDiscardId) ?? topDiscard.family) === 'number';
  if ((runtimeFamily(state, topDiscardId) ?? topDiscard.family) !== 'number') {
    // The registry does not authorize treating an active Special as
    // transparent. Fail closed until a family rule explicitly preserves a
    // value through that Special; the persistent active color remains the
    // only current legal constraint.
    return card?.color === state.turn?.activeColor;
  }
  return card?.color === state.turn?.activeColor || card?.value === topDiscard.value;
}
const EXECUTABLE_PLAY_FAMILIES = new Set(['number', 'skip', 'reverse', 'draw', 'ghost', 'wild', 'truth', 'dare', 'paranoia', 'chaos', 'duel', 'tag', 'truth_or_chaos', 'hijack', 'taboo', 'machiavelli', 'reverse_confession', 'dig_me']);

export function isExecutableCardPlay(state: CanonicalGameState, playerId: PlayerId, cardInstanceId: CardInstanceId): boolean {
  const family = runtimeFamily(state, cardInstanceId) ?? cardsById.get(cardInstanceId)?.family;
  return family !== undefined && EXECUTABLE_PLAY_FAMILIES.has(family) && isCanonicalHandPlayEligible(state, playerId, cardInstanceId);
}

function releaseHijackTakeover(state: CanonicalGameState): CanonicalGameState {
  const effect = state.pendingEffect;
  if (!effect || effect.family !== 'hijack' || effect.stage !== 'takeover') return state;
  return {
    ...state,
    zones: {
      ...state.zones,
      pendingForced: (state.zones.pendingForced ?? []).filter((cardId) => cardId !== effect.cardInstanceId),
      discardPile: [...state.zones.discardPile, effect.cardInstanceId]
    },
    forcedQueue: (state.forcedQueue ?? []).filter((item) => item.cardInstanceId !== effect.cardInstanceId),
    pendingEffect: null,
    rootFlow: null,
    winnerBoundary: { status: 'ready' }
  };
}

function activateGhostDefinition(): EngineTransitionDefinition<GameCommandPayload, SocialAuthoritativeInputs, EngineEffect> {
  return {
    ruleRefs: ['RULE-GHOST-004', 'RULE-GHOST-005', 'RULE-GHOST-007'],
    cardConservation: 'preserve',
    apply({ state, authoritativeInputs }) {
      const owner = authoritativeInputs.actorPlayerId;
      const activated = activateGhost(state, owner);
      if (!activated) return { status: 'rejected', reason: 'GHOST_NOT_ARMED_BY_ACTOR' };
      return { status: 'accepted', state: activated, effects: [{ kind: 'GHOST_ACTIVATED', playerId: owner }] };
    }
  };
}

function passGhostTurnDefinition(): EngineTransitionDefinition<GameCommandPayload, SocialAuthoritativeInputs, EngineEffect> {
  return {
    ruleRefs: ['RULE-GHOST-003', 'RULE-GHOST-009', 'RULE-CONTINUATION'],
    cardConservation: 'preserve',
    apply({ state, authoritativeInputs }) {
      const actorPlayerId = authoritativeInputs.actorPlayerId;
      if (!isActorTurn(state, actorPlayerId)) return { status: 'rejected', reason: 'NOT_CURRENT_TURN' };
      if ((state.ghostTurnsRemaining?.[actorPlayerId] ?? 0) <= 0) {
        return { status: 'rejected', reason: 'GHOST_STATE_NOT_ACTIVE' };
      }
      if (handFor(state, actorPlayerId).some(id => isExecutableCardPlay(state, actorPlayerId, id))) {
        return { status: 'rejected', reason: 'GHOST_LEGAL_CARD_AVAILABLE' };
      }
      const baseState = consumeGhostTurn(releaseHijackTakeover(state), actorPlayerId);
      return {
        status: 'accepted',
        state: withAdvancedTurn(baseState, actorPlayerId),
        effects: [{ kind: 'GHOST_TURN_ENDED', playerId: actorPlayerId }]
      };
    }
  };
}

function drawCardDefinition(): EngineTransitionDefinition<DrawCardCommandPayload, SocialAuthoritativeInputs, EngineEffect> {
  return {
    ruleRefs: ['RULE-ACQUISITION', 'RULE-TURN', 'RULE-CONTINUATION'],
    cardConservation: 'preserve',
    apply({ state, authoritativeInputs }) {
      const actorPlayerId = authoritativeInputs.actorPlayerId;
      if (!isActorTurn(state, actorPlayerId)) return { status: 'rejected', reason: 'NOT_CURRENT_TURN' };
      if ((state.ghostTurnsRemaining?.[actorPlayerId] ?? 0) > 0) {
        return { status: 'rejected', reason: 'GHOST_NO_NORMAL_DRAW' };
      }
      const baseState = releaseHijackTakeover(state);
      const acquired = acquirePhysicalDraws({
        state: baseState,
        playerId: actorPlayerId,
        count: 1,
        acquisition: 'voluntary-draw'
      });
      if (acquired.status === 'rejected') return acquired;
      const drawnCard = acquired.result.drawnCardIds[0];
      if (acquired.result.forcedCardIds.length > 0) {
        const started = startNextForcedInteraction(acquired.result.state, authoritativeInputs.entropy);
        return {
          status: 'accepted',
          state: started,
          effects: [{ kind: 'FORCED_CARD_DRAWN', playerId: actorPlayerId, cardInstanceId: drawnCard }]
        };
      }
      const drawnState = withAdvancedTurn(acquired.result.state, actorPlayerId);
      return {
        status: 'accepted',
        state: drawnState,
        effects: [{ kind: 'CARD_DRAWN', playerId: actorPlayerId, cardInstanceId: drawnCard }]
      };
    }
  };
}

function playCardDefinition(): EngineTransitionDefinition<PlayCardCommandPayload, SocialAuthoritativeInputs, EngineEffect> {
  return {
    ruleRefs: ['RULE-NUMBER', 'RULE-SKIP', 'RULE-REVERSE', 'RULE-WILD', 'RULE-TURN', 'RULE-CONTINUATION'],
    cardConservation: 'preserve',
    apply({ state, command, authoritativeInputs }) {
      const actorPlayerId = authoritativeInputs.actorPlayerId;
      if (!isActorTurn(state, actorPlayerId)) return { status: 'rejected', reason: 'NOT_CURRENT_TURN' };
      const card = cardsById.get(command.cardInstanceId);
      const family = runtimeFamily(state, command.cardInstanceId) ?? card?.family;
      if (!family) return { status: 'rejected', reason: 'UNKNOWN_CARD_INSTANCE' };
      if (!EXECUTABLE_PLAY_FAMILIES.has(family)) return { status: 'rejected', reason: 'SPECIAL_FAMILY_NOT_IMPLEMENTED' };
      if (!isExecutableCardPlay(state, actorPlayerId, command.cardInstanceId)) return { status: 'rejected', reason: 'ILLEGAL_ORDINARY_PLAY' };
      const baseState = family === 'ghost'
        ? releaseHijackTakeover(state)
        : consumeGhostTurn(releaseHijackTakeover(state), actorPlayerId);
      if (family === 'draw') {
        const applied = applyDrawCard(baseState, actorPlayerId, command.cardInstanceId);
        if (applied.status === 'rejected') return applied;
        const nextState = (applied.state.forcedQueue?.length ?? 0) > 0
          ? startNextForcedInteraction(applied.state, authoritativeInputs.entropy)
          : applied.state;
        return {
          status: 'accepted',
          state: nextState,
          effects: [{ kind: 'CARD_PLAYED', playerId: actorPlayerId, cardInstanceId: command.cardInstanceId }]
        };
      }
      if (family === 'ghost') {
        return {
          status: 'accepted',
          state: armGhost(baseState, actorPlayerId, command.cardInstanceId),
          effects: [{ kind: 'GHOST_ARMED', playerId: actorPlayerId }]
        };
      }
      if (family === 'skip') {
        return {
          status: 'accepted',
          state: applySkip(baseState, actorPlayerId, command.cardInstanceId),
          effects: [{ kind: 'CARD_PLAYED', playerId: actorPlayerId, cardInstanceId: command.cardInstanceId }]
        };
      }
      if (family === 'reverse') {
        return {
          status: 'accepted',
          state: applyReverse(baseState, actorPlayerId, command.cardInstanceId),
          effects: [{ kind: 'CARD_PLAYED', playerId: actorPlayerId, cardInstanceId: command.cardInstanceId }]
        };
      }
      if (family === 'wild') {
        return {
          status: 'accepted',
          state: beginWildColorSelection(baseState, actorPlayerId, command.cardInstanceId),
          effects: [{ kind: 'CARD_PLAYED', playerId: actorPlayerId, cardInstanceId: command.cardInstanceId }]
        };
      }
      if (family === 'truth' || family === 'dare' || EXECUTABLE_PLAY_FAMILIES.has(family) && family !== 'number' && family !== 'skip' && family !== 'reverse' && family !== 'wild') {
        return {
          status: 'accepted',
          state: beginForcedFamily({
            state: baseState,
            family,
            actorPlayerId,
            cardInstanceId: command.cardInstanceId,
            entry: 'play',
            entropy: authoritativeInputs.entropy
          }),
          effects: [{ kind: 'CARD_PLAYED', playerId: actorPlayerId, cardInstanceId: command.cardInstanceId }]
        };
      }
      const nextHand = handFor(baseState, actorPlayerId).filter((cardId) => cardId !== command.cardInstanceId);
      const nextBase: CanonicalGameState = {
        ...baseState,
        zones: {
          ...baseState.zones,
          hands: { ...baseState.zones.hands, [actorPlayerId]: nextHand },
          discardPile: [...baseState.zones.discardPile, command.cardInstanceId]
        },
        turn: baseState.turn ? { ...baseState.turn, ...(family === 'number' && card?.color ? { activeColor: card.color as CardColor } : {}) } : baseState.turn,
        winnerBoundary: { status: 'ready' }
      };
      const played = settleContinuation({
        state: nextBase,
        actorPlayerId,
        advanceTurn: nextHand.length !== 0
      });
      return {
        status: 'accepted',
        state: played,
        effects: [{ kind: 'CARD_PLAYED', playerId: actorPlayerId, cardInstanceId: command.cardInstanceId }]
      };
    }
  };
}

function selectWildColorDefinition(): EngineTransitionDefinition<SelectWildColorCommandPayload, { readonly actorPlayerId: PlayerId }, EngineEffect> {
  return {
    ruleRefs: ['RULE-WILD', 'RULE-CONTINUATION'],
    cardConservation: 'preserve',
    apply({ state, command, authoritativeInputs }) {
      const applied = applyWildColor(state, authoritativeInputs.actorPlayerId, command.color);
      if (applied.status === 'rejected') return applied;
      return {
        status: 'accepted',
        state: applied.state,
        effects: [{ kind: 'WILD_COLOR_SELECTED', playerId: authoritativeInputs.actorPlayerId, color: command.color }]
      };
    }
  };
}

function socialDefinition(): EngineTransitionDefinition<GameCommandPayload, SocialAuthoritativeInputs, EngineEffect> {
  return {
    ruleRefs: ['RULE-TRUTH', 'RULE-DARE', 'RULE-PROMPTS', 'RULE-PASS', 'RULE-NOPE', 'RULE-REWIND', 'RULE-FLAG', 'RULE-ANSWER-PRIVACY', 'RULE-CONTINUATION'],
    cardConservation: 'preserve',
    apply({ state, command, authoritativeInputs }) {
      const actorPlayerId = authoritativeInputs.actorPlayerId;
      const family = command.kind.includes('DARE') ? 'dare' : 'truth';
      let applied: { status: 'accepted'; state: CanonicalGameState } | { status: 'rejected'; reason: string };
      if (command.kind === 'SELECT_TRUTH_TARGET' || command.kind === 'SELECT_DARE_TARGET') {
        applied = selectSocialTarget(state, family, actorPlayerId, String(command.targetPlayerId ?? ''));
      } else if (command.kind === 'SELECT_TRUTH_PROMPT_SOURCE' || command.kind === 'SELECT_DARE_PROMPT_SOURCE') {
        applied = selectSocialSource(state, family, actorPlayerId, command.source === 'manual' ? 'manual' : 'roulette', authoritativeInputs.roulettePrompt);
      } else if (command.kind === 'SUBMIT_TRUTH_MANUAL_PROMPT' || command.kind === 'SUBMIT_DARE_MANUAL_PROMPT') {
        applied = submitManualSocialPrompt(state, family, actorPlayerId, command.text);
      } else if (command.kind === 'COMMIT_SOCIAL_PROMPT') {
        applied = commitSocialPrompt(state, actorPlayerId);
      } else if (command.kind === 'SUBMIT_TRUTH_ANSWER') {
        applied = completeSocialResponse(state, 'truth', actorPlayerId, command.mode === 'speak' ? 'speak' : 'type', command.text);
      } else if (command.kind === 'MARK_TRUTH_ANSWERED_LIVE') {
        applied = completeSocialResponse(state, 'truth', actorPlayerId, 'answered-live');
      } else if (command.kind === 'PASS_TRUTH') {
        applied = passSocialChallenge(state, 'truth', actorPlayerId);
      } else if (command.kind === 'SUBMIT_DARE_RESPONSE') {
        applied = completeSocialResponse(state, 'dare', actorPlayerId, command.mode === 'speak' ? 'speak' : 'type', command.text);
      } else if (command.kind === 'MARK_DARE_COMPLETED_LIVE') {
        applied = completeSocialResponse(state, 'dare', actorPlayerId, 'answered-live');
      } else if (command.kind === 'PASS_DARE') {
        applied = passSocialChallenge(state, 'dare', actorPlayerId);
      } else if (command.kind === 'PLAY_NOPE') {
        applied = playNopeOnSocial(state, actorPlayerId, String(command.cardInstanceId ?? ''));
      } else if (command.kind === 'REWIND_PROMPT') {
        applied = rewindSocialPrompt(state, actorPlayerId, authoritativeInputs.roulettePrompt);
      } else if (command.kind === 'FLAG_PROMPT') {
        applied = flagSocialPrompt(state, actorPlayerId);
      } else if (command.kind === 'APPLY_DEADLINE_TIMEOUT') {
        applied = applyDuelTimeout(
          state,
          String(command.deadlineId ?? ''),
          authoritativeInputs.nowEpochMs ?? 0,
          authoritativeInputs.entropy
        );
      } else {
        return { status: 'rejected', reason: 'UNSUPPORTED_COMMAND_FOR_P7A_SLICE' };
      }
      if (applied.status === 'rejected') return applied;
      let continued = applied.state.pendingSocial || applied.state.pendingEffect
        ? applied.state
        : startNextForcedInteraction(applied.state, authoritativeInputs.entropy);
      if (!continued.pendingSocial && continued.pendingEffect?.family === 'hijack' && continued.pendingEffect.stage === 'takeover-resolving') {
        continued = finishPendingEffect({ ...continued, pendingEffect: { ...continued.pendingEffect, stage: 'takeover' } }, continued.pendingEffect.actorPlayerId, { nextTurnPlayerId: continued.pendingEffect.targetPlayerId ?? continued.pendingEffect.actorPlayerId, advanceTurn: true, entropy: authoritativeInputs.entropy });
      }
      return { status: 'accepted', state: continued, effects: [{ kind: command.kind, playerId: actorPlayerId }] };
    }
  };
}

function effectDefinition(): EngineTransitionDefinition<GameCommandPayload, SocialAuthoritativeInputs, EngineEffect> {
  return {
    ruleRefs: ['RULE-TAG', 'RULE-HIJACK', 'RULE-TABOO', 'RULE-DIG-ME', 'RULE-PARANOIA-ENTRY', 'RULE-DUEL', 'RULE-MACHIAVELLI', 'RULE-REVERSE-CONFESSION', 'RULE-TRUTH-OR-CHAOS', 'RULE-CHAOS', 'RULE-CONTINUATION'],
    cardConservation: 'preserve',
    apply({ state, command, authoritativeInputs }) {
      const actorPlayerId = authoritativeInputs.actorPlayerId;
      let applied: { status: 'accepted'; state: CanonicalGameState } | { status: 'rejected'; reason: string };
      if (command.kind === 'SELECT_EFFECT_TARGET') applied = selectEffectTarget(state, actorPlayerId, String(command.targetPlayerId ?? ''));
      else if (command.kind === 'SUBMIT_EFFECT_PROMPT') applied = submitEffectPrompt(state, actorPlayerId, String(command.text ?? ''));
      else if (command.kind === 'ANSWER_TABOO_YES') applied = answerTaboo(state, actorPlayerId, true);
      else if (command.kind === 'REFUSE_TABOO') applied = answerTaboo(state, actorPlayerId, false);
      else if (command.kind === 'SUBMIT_DIG_ME_ANSWER') applied = answerDigMe(state, actorPlayerId, String(command.text ?? ''));
      else if (command.kind === 'SUBMIT_REVERSE_CONFESSION') applied = submitReverseConfession(state, actorPlayerId, String(command.text ?? ''), authoritativeInputs.entropy);
      else if (command.kind === 'SELECT_PARANOIA_PROMPT_SOURCE') applied = selectParanoiaSource(state, actorPlayerId, String(command.source ?? 'manual'), String(command.text ?? authoritativeInputs.roulettePrompt?.text ?? 'What personal question should this table face?'));
      else if (command.kind === 'SELECT_PARANOIA_MODE') applied = selectParanoiaMode(state, actorPlayerId, command.mode === 'stranger' ? 'stranger' : 'classic');
      else if (command.kind === 'NAME_PARANOIA_ANSWER_PLAYER') applied = nameParanoiaAnswerPlayer(state, actorPlayerId, String(command.playerId ?? ''));
      else if (command.kind === 'DECIDE_PARANOIA_REVEAL') applied = decideParanoiaReveal(state, actorPlayerId, command.reveal === true);
      else if (command.kind === 'SUBMIT_PARANOIA_RESPONSE') applied = answerParanoiaStranger(state, actorPlayerId, String(command.text ?? ''));
      else if (command.kind === 'PARANOIA_VOTE') applied = voteParanoia(state, actorPlayerId, command.vote === 'lying' ? 'lying' : 'believe');
      else if (command.kind === 'SELECT_DUEL_PROMPT_SOURCE') applied = selectDuelSource(state, actorPlayerId, String(command.text ?? authoritativeInputs.roulettePrompt?.text ?? 'Which answer fits this shared Duel question?'));
      else if (command.kind === 'SELECT_DUEL_TIMER') applied = selectDuelTimer(state, actorPlayerId, String(command.timerChoice ?? ''), authoritativeInputs.nowEpochMs ?? 0);
      else if (command.kind === 'SUBMIT_DUEL_RESPONSE') applied = answerDuel(state, actorPlayerId, String(command.text ?? ''), authoritativeInputs.nowEpochMs ?? 0, authoritativeInputs.entropy);
      else if (command.kind === 'MARK_DUEL_ANSWERED_LIVE') applied = markDuelAnsweredLive(state, actorPlayerId, authoritativeInputs.nowEpochMs ?? 0, authoritativeInputs.entropy);
      else if (command.kind === 'DUEL_VOTE') applied = voteDuel(state, actorPlayerId, String(command.candidatePlayerId ?? ''), authoritativeInputs.entropy);
      else if (command.kind === 'SELECT_MACHIAVELLI_EFFECT') applied = selectMachiavelliEffect(state, actorPlayerId, String(command.choice ?? ''), state.revision + 1);
      else if (command.kind === 'SELECT_TRUTH_OR_CHAOS_QUESTION') applied = selectTruthOrChaosQuestion(state, actorPlayerId, String(command.text ?? ''));
      else if (command.kind === 'SUBMIT_TRUTH_OR_CHAOS_CHOICE') applied = submitTruthOrChaosChoice(state, actorPlayerId, String(command.choice ?? ''), authoritativeInputs.entropy);
      else if (command.kind === 'SUBMIT_TRUTH_OR_CHAOS_GROUP_DARE') applied = submitTruthOrChaosGroupDare(state, actorPlayerId, String(command.text ?? ''));
      else if (command.kind === 'SUBMIT_TRUTH_OR_CHAOS_GROUP_DARE_RESPONSE') applied = respondTruthOrChaosGroupDare(state, actorPlayerId, { kind: 'complete', mode: command.mode === 'speak' ? 'speak' : 'type', text: String(command.text ?? '') }, authoritativeInputs.entropy);
      else if (command.kind === 'MARK_TRUTH_OR_CHAOS_GROUP_DARE_LIVE') applied = respondTruthOrChaosGroupDare(state, actorPlayerId, { kind: 'complete', mode: 'answered-live' }, authoritativeInputs.entropy);
      else if (command.kind === 'REFUSE_TRUTH_OR_CHAOS_GROUP_DARE') applied = respondTruthOrChaosGroupDare(state, actorPlayerId, { kind: 'refuse' }, authoritativeInputs.entropy);
      else return { status: 'rejected', reason: 'UNSUPPORTED_COMMAND_FOR_P7A_SLICE' };
      if (applied.status === 'rejected') return applied;
      return { status: 'accepted', state: applied.state, effects: [{ kind: command.kind, playerId: actorPlayerId }] };
    }
  };
}

function unsupportedDefinition(): EngineTransitionDefinition<GameCommandPayload, { readonly actorPlayerId: PlayerId }, EngineEffect> {
  return {
    ruleRefs: ['RULE-PROVENANCE'],
    cardConservation: 'preserve',
    apply() {
      return { status: 'rejected', reason: 'UNSUPPORTED_COMMAND_FOR_P7A_SLICE' };
    }
  };
}

const SOCIAL_COMMANDS = new Set([
  'SELECT_TRUTH_TARGET',
  'SELECT_DARE_TARGET',
  'SELECT_TRUTH_PROMPT_SOURCE',
  'SELECT_DARE_PROMPT_SOURCE',
  'SUBMIT_TRUTH_MANUAL_PROMPT',
  'SUBMIT_DARE_MANUAL_PROMPT',
  'COMMIT_SOCIAL_PROMPT',
  'SUBMIT_TRUTH_ANSWER',
  'MARK_TRUTH_ANSWERED_LIVE',
  'PASS_TRUTH',
  'SUBMIT_DARE_RESPONSE',
  'MARK_DARE_COMPLETED_LIVE',
  'PASS_DARE',
  'PLAY_NOPE',
  'REWIND_PROMPT',
  'FLAG_PROMPT',
  'APPLY_DEADLINE_TIMEOUT'
]);

const EFFECT_COMMANDS = new Set([
  'SELECT_EFFECT_TARGET',
  'SUBMIT_EFFECT_PROMPT',
  'ANSWER_TABOO_YES',
  'REFUSE_TABOO',
  'SUBMIT_DIG_ME_ANSWER',
  'SUBMIT_REVERSE_CONFESSION',
  'SELECT_PARANOIA_PROMPT_SOURCE',
  'SELECT_PARANOIA_MODE',
  'NAME_PARANOIA_ANSWER_PLAYER',
  'DECIDE_PARANOIA_REVEAL',
  'SUBMIT_PARANOIA_RESPONSE',
  'PARANOIA_VOTE',
  'SELECT_DUEL_PROMPT_SOURCE',
  'SELECT_DUEL_TIMER',
  'SUBMIT_DUEL_RESPONSE',
  'MARK_DUEL_ANSWERED_LIVE',
  'DUEL_VOTE',
  'SELECT_MACHIAVELLI_EFFECT',
  'SELECT_TRUTH_OR_CHAOS_QUESTION',
  'SUBMIT_TRUTH_OR_CHAOS_CHOICE',
  'SUBMIT_TRUTH_OR_CHAOS_GROUP_DARE',
  'SUBMIT_TRUTH_OR_CHAOS_GROUP_DARE_RESPONSE',
  'MARK_TRUTH_OR_CHAOS_GROUP_DARE_LIVE',
  'REFUSE_TRUTH_OR_CHAOS_GROUP_DARE'
]);

export function resolvePlayableEngineCommand(input: {
  readonly actorPlayerId: PlayerId;
  readonly command: GameCommandPayload;
  readonly roulettePrompt?: EstablishedPrompt | null;
  readonly entropy?: number;
  readonly nowEpochMs?: number;
}): {
  readonly authoritativeInputs: SocialAuthoritativeInputs;
  readonly definition: EngineTransitionDefinition<GameCommandPayload, SocialAuthoritativeInputs, EngineEffect>;
} {
  const authoritativeInputs: SocialAuthoritativeInputs = {
    actorPlayerId: input.actorPlayerId,
    roulettePrompt: input.roulettePrompt ?? null,
    ...(input.entropy === undefined ? {} : { entropy: input.entropy }),
    nowEpochMs: input.nowEpochMs ?? 0
  };
  if (input.command.kind === 'DRAW_CARD') return { authoritativeInputs, definition: drawCardDefinition() as EngineTransitionDefinition<GameCommandPayload, SocialAuthoritativeInputs, EngineEffect> };
  if (input.command.kind === 'ACTIVATE_GHOST') return { authoritativeInputs, definition: activateGhostDefinition() };
  if (input.command.kind === 'PASS_GHOST_TURN') return { authoritativeInputs, definition: passGhostTurnDefinition() };
  if (input.command.kind === 'PLAY_CARD') return { authoritativeInputs, definition: playCardDefinition() as EngineTransitionDefinition<GameCommandPayload, SocialAuthoritativeInputs, EngineEffect> };
  if (input.command.kind === 'SELECT_WILD_COLOR') return { authoritativeInputs, definition: selectWildColorDefinition() as EngineTransitionDefinition<GameCommandPayload, SocialAuthoritativeInputs, EngineEffect> };
  if (SOCIAL_COMMANDS.has(input.command.kind)) return { authoritativeInputs, definition: socialDefinition() };
  if (EFFECT_COMMANDS.has(input.command.kind)) return { authoritativeInputs, definition: effectDefinition() };
  return { authoritativeInputs, definition: unsupportedDefinition() as EngineTransitionDefinition<GameCommandPayload, SocialAuthoritativeInputs, EngineEffect> };
}

export function projectGameView(state: CanonicalGameState, playerId: PlayerId): GameViewProjection {
  const phase = phaseOf(state);
  const player = state.players.find((candidate) => candidate.playerId === playerId);
  if (!player) throw new Error(`Cannot project unknown player ${playerId}`);
  const turn = requireTurn(state);
  const currentTurnPlayer = turn ? state.players.find((candidate) => candidate.playerId === turn.currentPlayerId) : null;
  const winnerBoundary = state.winnerBoundary;
  const winner = winnerBoundary.status === 'declared'
    ? state.players.find((candidate) => candidate.playerId === winnerBoundary.winnerPlayerId) ?? null
    : null;
  const playableCardIds = handFor(state, playerId).filter((cardId) => isExecutableCardPlay(state, playerId, cardId));
  const social = state.pendingSocial ?? null;
  const effect = state.pendingEffect ?? null;
  const nopeCardIds = handFor(state, playerId).filter((cardId) => cardId.startsWith('nope_'));
  const otherPlayerIds = state.players.map((entry) => entry.playerId).filter((id) => id !== playerId);
  const eligibleTargetIds = social?.stage === 'select-target' && social.actorPlayerId === playerId
    ? otherPlayerIds
    : effect?.stage === 'select-target' && effect.actorPlayerId === playerId
      ? otherPlayerIds
      : [];
  const effectChoices = effect?.actorPlayerId === playerId && effect.stage === 'select-mode'
    ? ['classic', 'stranger']
    : effect?.actorPlayerId === playerId && effect.stage === 'select-effect' && effect.family === 'machiavelli'
      ? ['convert_the_weak', 'taboo_for_all', 'no_mercy', 'double_the_pressure', 'reverse_confession']
      : effect?.actorPlayerId === playerId && effect.stage === 'select-timer'
        ? ['15', '30', '60']
        : effect?.family === 'truth_or_chaos' && effect.stage === 'consensus' && effect.actorPlayerId !== playerId && !effect.answers[playerId]
          ? ['yes', 'no']
          : [];
  const tocGroupDarePending = Boolean(
    effect?.family === 'truth_or_chaos'
    && effect.stage === 'group-dare-respond'
    && effect.actorPlayerId !== playerId
    && !effect.votes[playerId]
  );
  const voteCandidates = effect?.stage === 'vote' && effect.family === 'duel' && playerId !== effect.actorPlayerId && playerId !== effect.targetPlayerId && !effect.votes[playerId]
    ? [effect.actorPlayerId, effect.targetPlayerId].filter((id): id is string => Boolean(id))
    : effect?.stage === 'vote' && effect.family === 'paranoia' && playerId !== effect.targetPlayerId && !effect.votes[playerId]
      ? ['believe', 'lying']
      : [];
  const eligibleAnswerPlayerIds = effect?.family === 'paranoia' && effect.stage === 'name-answer-player' && effect.targetPlayerId === playerId
    ? state.players.map((entry) => entry.playerId).filter((id) => id !== playerId)
    : [];
  const effectPromptVisibleToActor = Boolean(effect?.promptText) && effect?.actorPlayerId === playerId;
  const effectPromptPublic = Boolean(effect?.promptText) && (
    effect?.family === 'taboo' || effect?.family === 'dig_me' || effect?.family === 'duel' || effect?.family === 'truth_or_chaos' || effect?.family === 'reverse_confession'
    || (effect?.family === 'paranoia' && (effect.stage === 'vote' || effect.mode === 'stranger' && effect.stage === 'respond'))
  );
  return {
    source: 'server',
    sessionId: state.gameId,
    roomName: `Cribbit Room ${state.gameId.slice(0, 6).toUpperCase()}`,
    modeLabel: DEFAULT_MODE_LABEL,
    round: turn?.round ?? 0,
    revision: state.revision,
    status: phase,
    connection: 'connected',
    players: [...state.players]
      .sort((a, b) => a.seat - b.seat)
      .map((entry) => ({
        playerId: entry.playerId,
        displayName: displayName(entry),
        avatarLabel: avatarLabel(displayName(entry)),
        cardCount: handFor(state, entry.playerId).length,
        seat: entry.seat,
        isCurrentTurn: turn?.currentPlayerId === entry.playerId,
        isCurrentPlayer: entry.playerId === playerId,
        isHost: state.lifecycle?.hostPlayerId === entry.playerId,
        connection: 'connected'
      })),
    currentPlayer: {
      playerId,
      hand: handFor(state, playerId).map(cardToView)
    },
    drawPileCount: state.zones.drawPile.length,
    discardCard: state.zones.discardPile.length ? discardToView(state, state.zones.discardPile.length - 1) : null,
    discardPileCount: state.zones.discardPile.length,
    resolvedDiscard: state.zones.discardPile.map((_, index) => discardToView(state, index)),
    activeColor: turn?.activeColor ?? null,
    direction: turn?.direction ?? 'clockwise',
    currentTurnPlayerId: turn?.currentPlayerId ?? null,
    activeEffect: state.pendingWild ? 'WILD' : social ? social.family.toUpperCase() : state.pendingEffect ? state.pendingEffect.family.toUpperCase() : null,
    turnLabel: phase === 'waiting'
      ? 'Waiting for players'
      : winner
        ? `${displayName(winner)} wins`
        : currentTurnPlayer
          ? `${displayName(currentTurnPlayer)} turn`
          : 'Turn pending',
    winner: winner ? { playerId: winner.playerId, displayName: displayName(winner) } : null,
    canStartGame: phase === 'waiting' && state.lifecycle?.hostPlayerId === playerId && state.players.length >= 2,
    availableActions: {
      canDraw: isActorTurn(state, playerId) && (state.ghostTurnsRemaining?.[playerId] ?? 0) === 0 && drawBatchIsAvailable(state, 1),
      playableCardIds,
      canSelectWildColor: state.pendingWild?.actorPlayerId === playerId,
      wildColors: state.pendingWild?.actorPlayerId === playerId ? [...WILD_COLORS] : [],
      canSelectTarget: eligibleTargetIds.length > 0,
      eligibleTargetIds,
      canSelectPromptSource: (social?.stage === 'select-source' && social.actorPlayerId === playerId) || (effect?.stage === 'select-source' && effect.actorPlayerId === playerId && (effect.family === 'paranoia' || effect.family === 'duel')),
      canSubmitManualPrompt: (social?.stage === 'manual-prompt' && social.actorPlayerId === playerId) || (effect?.stage === 'select-source' && effect.actorPlayerId === playerId && (effect.family === 'paranoia' || effect.family === 'duel' || effect.family === 'truth_or_chaos')),
      canCommitPrompt: social?.stage === 'prompt-preview' && social.actorPlayerId === playerId,
      canAnswer: (social?.stage === 'respond' && social.targetPlayerId === playerId)
        || (effect?.stage === 'respond' && effect.targetPlayerId === playerId)
        || (effect?.family === 'duel' && ((effect.stage === 'challenger-answer' && effect.actorPlayerId === playerId) || (effect.stage === 'opponent-answer' && effect.targetPlayerId === playerId)))
        || (effect?.family === 'paranoia' && effect.stage === 'respond' && effect.mode === 'stranger' && effect.targetPlayerId === playerId)
        || tocGroupDarePending,
      canPass: social?.stage === 'respond' && social.targetPlayerId === playerId && drawBatchIsAvailable(state, 2),
      canNope: social?.stage === 'respond' && social.targetPlayerId === playerId && nopeCardIds.length > 0,
      nopeCardIds: social?.stage === 'respond' && social.targetPlayerId === playerId ? nopeCardIds : [],
      canRewind: social?.stage === 'prompt-preview' && social.actorPlayerId === playerId && social.prompt?.source === 'roulette' && !(state.rewindUsedPlayerIds ?? []).includes(playerId),
      canFlag: Boolean(social?.prompt) && (social?.actorPlayerId === playerId || social?.targetPlayerId === playerId),
      canSelectEffectTarget: Boolean(effect?.stage === 'select-target' && effect.actorPlayerId === playerId),
      canSubmitEffectPrompt: Boolean((effect?.stage === 'prompt' || (effect?.family === 'truth_or_chaos' && effect.stage === 'group-dare-prompt')) && effect.actorPlayerId === playerId),
      canSelectEffectChoice: effectChoices.length > 0,
      effectChoices,
      canAnswerEffect: Boolean(
        (effect?.stage === 'respond' && effect.targetPlayerId === playerId)
        || (effect?.family === 'duel' && ((effect.stage === 'challenger-answer' && effect.actorPlayerId === playerId) || (effect.stage === 'opponent-answer' && effect.targetPlayerId === playerId)))
        || tocGroupDarePending
      ),
      canRefuseEffect: Boolean(
        (effect?.family === 'taboo' && effect.stage === 'respond' && effect.targetPlayerId === playerId)
        || (tocGroupDarePending && drawBatchIsAvailable(state, 2))
      ),
      canVote: voteCandidates.length > 0,
      voteCandidates,
      canNameAnswerPlayer: eligibleAnswerPlayerIds.length > 0,
      eligibleAnswerPlayerIds,
      canDecideReveal: Boolean(effect?.family === 'paranoia' && effect.stage === 'classic-decision' && effect.secondaryPlayerId === playerId),
      canActivateGhost: canActivateGhost(state, playerId),
      canEndGhostTurn: isActorTurn(state, playerId) && (state.ghostTurnsRemaining?.[playerId] ?? 0) > 0 && playableCardIds.length === 0
    },
    effect: effect ? {
      family: effect.family,
      stage: effect.stage,
      actorPlayerId: effect.actorPlayerId,
      targetPlayerId: effect.targetPlayerId,
      secondaryPlayerId: effect.secondaryPlayerId,
      publicPrompt: effectPromptPublic ? effect.promptText : null,
      privatePrompt: effectPromptVisibleToActor && !effectPromptPublic ? effect.promptText : null,
      publicResult: state.lastDuelResult && effect.family === 'duel' ? state.lastDuelResult.outcome : null,
      blockedReason: effect.blockedReason,
      duelWinnerPlayerId: state.lastDuelResult?.winnerPlayerId ?? null
    } : !social && state.lastChaosResult && state.zones.discardPile.at(-1) === state.lastChaosResult.cardInstanceId ? {
      family: 'chaos',
      stage: 'resolved',
      actorPlayerId: state.lastChaosResult.actorPlayerId,
      targetPlayerId: null,
      secondaryPlayerId: null,
      publicPrompt: null,
      privatePrompt: null,
      publicResult: state.lastChaosResult.chaosEffect,
      blockedReason: null,
      duelWinnerPlayerId: null
    } : !social && state.lastTruthOrChaosResult && state.zones.discardPile.at(-1) === state.lastTruthOrChaosResult.cardInstanceId ? {
      family: 'truth_or_chaos',
      stage: 'resolved',
      actorPlayerId: state.lastTruthOrChaosResult.actorPlayerId,
      targetPlayerId: null,
      secondaryPlayerId: null,
      publicPrompt: null,
      privatePrompt: null,
      publicResult: state.lastTruthOrChaosResult.outcome,
      blockedReason: null,
      duelWinnerPlayerId: null
    } : !social && state.lastReverseConfessionResult && state.zones.discardPile.at(-1) === state.lastReverseConfessionResult.cardInstanceId ? {
      family: 'reverse_confession',
      stage: 'resolved',
      actorPlayerId: state.lastReverseConfessionResult.actorPlayerId,
      targetPlayerId: state.lastReverseConfessionResult.targetPlayerId,
      secondaryPlayerId: null,
      publicPrompt: null,
      privatePrompt: null,
      publicResult: state.lastReverseConfessionResult.publicResult,
      blockedReason: null,
      duelWinnerPlayerId: null
    } : !social && state.lastDuelResult ? {
      family: 'duel',
      stage: 'resolved',
      actorPlayerId: state.lastDuelResult.challengerPlayerId,
      targetPlayerId: state.lastDuelResult.opponentPlayerId,
      secondaryPlayerId: null,
      publicPrompt: null,
      privatePrompt: null,
      publicResult: state.lastDuelResult.outcome,
      blockedReason: null,
      duelWinnerPlayerId: state.lastDuelResult.winnerPlayerId
    } : null,
    dueAtEpochMs: state.deadlines[0]?.dueAtEpochMs ?? null,
    duelRecapWins: state.duelRecapWins ? { ...state.duelRecapWins } : {},
    social: social ? {
      family: social.family,
      actorPlayerId: social.actorPlayerId,
      targetPlayerId: social.targetPlayerId,
      stage: social.stage,
      publicPrompt: social.promptPublic ? social.prompt?.text ?? null : null,
      privatePrompt: !social.promptPublic && social.prompt && (social.actorPlayerId === playerId) ? social.prompt.text : null,
      publicResult: social.publicResult
    } : state.lastSocialResult ? {
      family: state.lastSocialResult.family,
      actorPlayerId: state.lastSocialResult.actorPlayerId,
      targetPlayerId: state.lastSocialResult.targetPlayerId,
      stage: 'resolved',
      publicPrompt: null,
      privatePrompt: null,
      publicResult: state.lastSocialResult.publicResult
    } : null
  };
}
