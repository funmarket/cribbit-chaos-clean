import type { CanonicalGameState, PlayerId } from './state.ts';

export function hasUnresolvedObligations(state: CanonicalGameState): boolean {
  if (state.rootFlow !== null) return true;
  if (state.continuations.length > 0) return true;
  if ((state.forcedQueue?.length ?? 0) > 0) return true;
  if ((state.zones.pendingForced?.length ?? 0) > 0) return true;
  return false;
}

export function nextPlayerId(state: CanonicalGameState, currentPlayerId: PlayerId): PlayerId {
  const ordered = [...state.players].sort((a, b) => a.seat - b.seat);
  const index = ordered.findIndex((player) => player.playerId === currentPlayerId);
  if (index < 0 || ordered.length === 0) return currentPlayerId;
  const step = state.turn?.direction === 'counterclockwise' ? -1 : 1;
  return ordered[(index + step + ordered.length) % ordered.length].playerId;
}

export function playerAfterSkip(state: CanonicalGameState, actorPlayerId: PlayerId): PlayerId {
  return nextPlayerId(state, nextPlayerId(state, actorPlayerId));
}

/**
 * Propose the single post-obligation settlement. The kernel remains the only
 * winner checker: it rejects a declared winner while any obligation remains.
 */
export function settleContinuation(input: {
  readonly state: CanonicalGameState;
  readonly actorPlayerId: PlayerId;
  readonly advanceTurn: boolean;
  readonly nextTurnPlayerId?: PlayerId;
  readonly checkAllPlayers?: boolean;
}): CanonicalGameState {
  const { state, actorPlayerId } = input;
  if (state.winnerBoundary.status === 'declared') return state;
  if (hasUnresolvedObligations(state)) {
    return {
      ...state,
      winnerBoundary: { status: 'blocked', blockerRefs: ['RULE-CONTINUATION-004'] }
    };
  }

  const actorHand = state.zones.hands[actorPlayerId] ?? [];
  if (actorHand.length === 0) {
    return {
      ...state,
      winnerBoundary: { status: 'declared', winnerPlayerId: actorPlayerId },
      lifecycle: { phase: 'resolved', hostPlayerId: state.lifecycle?.hostPlayerId ?? null }
    };
  }
  if (input.checkAllPlayers) {
    const otherWinner = [...state.players]
      .sort((a, b) => a.seat - b.seat)
      .find((player) => (state.zones.hands[player.playerId] ?? []).length === 0);
    if (otherWinner) {
      return {
        ...state,
        winnerBoundary: { status: 'declared', winnerPlayerId: otherWinner.playerId },
        lifecycle: { phase: 'resolved', hostPlayerId: state.lifecycle?.hostPlayerId ?? null }
      };
    }
  }

  const ready: CanonicalGameState = {
    ...state,
    winnerBoundary: { status: 'ready' }
  };
  if (!input.advanceTurn || !ready.turn) return ready;
  const nextId = input.nextTurnPlayerId ?? nextPlayerId(ready, actorPlayerId);
  return {
    ...ready,
    turn: { ...ready.turn, currentPlayerId: nextId }
  };
}
