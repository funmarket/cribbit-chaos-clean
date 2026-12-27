import { CARD_COLORS } from '@cribbit/cards/server';
import type { CardColor } from '@cribbit/cards/server';
import type { CanonicalGameState, CardInstanceId, PlayerId } from '../state.ts';
import { acquirePhysicalDraws } from '../acquisition.ts';
import { nextPlayerId, playerAfterSkip, settleContinuation } from '../continuation.ts';

export const WILD_COLORS: readonly CardColor[] = CARD_COLORS;

export function isWildColor(value: unknown): value is CardColor {
  return typeof value === 'string' && (WILD_COLORS as readonly string[]).includes(value);
}

function withDiscardedCard(
  state: CanonicalGameState,
  actorPlayerId: PlayerId,
  cardInstanceId: CardInstanceId
): CanonicalGameState {
  const hand = state.zones.hands[actorPlayerId] ?? [];
  return {
    ...state,
    zones: {
      ...state.zones,
      hands: {
        ...state.zones.hands,
        [actorPlayerId]: hand.filter((cardId) => cardId !== cardInstanceId)
      },
      discardPile: [...state.zones.discardPile, cardInstanceId]
    },
    winnerBoundary: { status: 'ready' }
  };
}

export function applyDrawCard(
  state: CanonicalGameState,
  actorPlayerId: PlayerId,
  cardInstanceId: CardInstanceId
): { readonly status: 'accepted'; readonly state: CanonicalGameState } | { readonly status: 'rejected'; readonly reason: string } {
  const discarded = withDiscardedCard(state, actorPlayerId, cardInstanceId);
  const targetPlayerId = nextPlayerId(discarded, actorPlayerId);
  const acquired = acquirePhysicalDraws({
    state: discarded,
    playerId: targetPlayerId,
    count: 2,
    acquisition: 'penalty-draw'
  });
  if (acquired.status === 'rejected') return acquired;
  if (acquired.result.forcedCardIds.length > 0) {
    return {
      status: 'accepted',
      state: {
        ...acquired.result.state,
        turn: acquired.result.state.turn
          ? { ...acquired.result.state.turn, currentPlayerId: targetPlayerId }
          : acquired.result.state.turn,
        winnerBoundary: { status: 'blocked', blockerRefs: ['RULE-CONTINUATION-004'] }
      }
    };
  }
  const actorHandEmpty = (acquired.result.state.zones.hands[actorPlayerId] ?? []).length === 0;
  return {
    status: 'accepted',
    state: settleContinuation({
      state: acquired.result.state,
      actorPlayerId,
      advanceTurn: !actorHandEmpty,
      nextTurnPlayerId: actorHandEmpty ? undefined : targetPlayerId
    })
  };
}

export function applyGhost(
  state: CanonicalGameState,
  actorPlayerId: PlayerId,
  cardInstanceId: CardInstanceId
): CanonicalGameState {
  const discarded = withDiscardedCard(state, actorPlayerId, cardInstanceId);
  const ghostState: CanonicalGameState = {
    ...discarded,
    ghostTurnsRemaining: {
      ...(discarded.ghostTurnsRemaining ?? {}),
      [actorPlayerId]: 2
    }
  };
  const actorHandEmpty = (ghostState.zones.hands[actorPlayerId] ?? []).length === 0;
  return settleContinuation({
    state: ghostState,
    actorPlayerId,
    advanceTurn: !actorHandEmpty
  });
}

export function applySkip(state: CanonicalGameState, actorPlayerId: PlayerId, cardInstanceId: CardInstanceId): CanonicalGameState {
  const discarded = withDiscardedCard(state, actorPlayerId, cardInstanceId);
  const actorHandEmpty = (discarded.zones.hands[actorPlayerId] ?? []).length === 0;
  return settleContinuation({
    state: discarded,
    actorPlayerId,
    advanceTurn: !actorHandEmpty,
    nextTurnPlayerId: actorHandEmpty ? undefined : playerAfterSkip(discarded, actorPlayerId)
  });
}

export function applyReverse(state: CanonicalGameState, actorPlayerId: PlayerId, cardInstanceId: CardInstanceId): CanonicalGameState {
  const discarded = withDiscardedCard(state, actorPlayerId, cardInstanceId);
  const nextDirection = discarded.turn?.direction === 'counterclockwise' ? 'clockwise' : 'counterclockwise';
  const reversed: CanonicalGameState = {
    ...discarded,
    turn: discarded.turn ? { ...discarded.turn, direction: nextDirection } : discarded.turn
  };
  const actorHandEmpty = (reversed.zones.hands[actorPlayerId] ?? []).length === 0;
  const twoPlayerReturn = reversed.players.length === 2;
  return settleContinuation({
    state: reversed,
    actorPlayerId,
    advanceTurn: !actorHandEmpty && !twoPlayerReturn,
    nextTurnPlayerId: twoPlayerReturn ? actorPlayerId : undefined
  });
}

export function beginWildColorSelection(
  state: CanonicalGameState,
  actorPlayerId: PlayerId,
  cardInstanceId: CardInstanceId
): CanonicalGameState {
  const discarded = withDiscardedCard(state, actorPlayerId, cardInstanceId);
  return {
    ...discarded,
    pendingWild: { actorPlayerId, cardInstanceId },
    rootFlow: {
      rootFlowId: `wild:${cardInstanceId}`,
      stage: {
        stageId: `wild-color:${cardInstanceId}`,
        eligibleParticipantIds: [actorPlayerId],
        acceptedSubmissions: [],
        pendingParticipantIds: [actorPlayerId],
        deadlineId: null,
        completionPolicyRef: 'RULE-WILD-002'
      },
      continuationIds: []
    },
    winnerBoundary: { status: 'blocked', blockerRefs: ['RULE-WILD-002', 'RULE-CONTINUATION-004'] }
  };
}

export function applyWildColor(
  state: CanonicalGameState,
  actorPlayerId: PlayerId,
  color: CardColor
): { readonly status: 'accepted'; readonly state: CanonicalGameState } | { readonly status: 'rejected'; readonly reason: string } {
  if (!state.pendingWild || state.rootFlow === null) return { status: 'rejected', reason: 'WILD_COLOR_NOT_PENDING' };
  if (state.pendingWild.actorPlayerId !== actorPlayerId) return { status: 'rejected', reason: 'NOT_WILD_ACTOR' };
  if (!isWildColor(color)) return { status: 'rejected', reason: 'INVALID_WILD_COLOR' };
  const cleared: CanonicalGameState = {
    ...state,
    pendingWild: null,
    rootFlow: null,
    continuations: [],
    turn: state.turn ? { ...state.turn, activeColor: color } : state.turn,
    winnerBoundary: { status: 'ready' }
  };
  const actorHandEmpty = (cleared.zones.hands[actorPlayerId] ?? []).length === 0;
  return {
    status: 'accepted',
    state: settleContinuation({
      state: cleared,
      actorPlayerId,
      advanceTurn: !actorHandEmpty
    })
  };
}
