import type { CanonicalGameState, CardInstanceId, PlayerId } from '../state.ts';
import { settleContinuation } from '../continuation.ts';

function armedGhost(state: CanonicalGameState, owner: PlayerId) {
  return state.persistentEffects.find(effect =>
    effect.effectKind === 'ghost-armed' && effect.subjectPlayerIds.includes(owner)
  );
}

export function isArmedGhostCard(state: CanonicalGameState, cardId: CardInstanceId): boolean {
  return state.persistentEffects.some(effect =>
    effect.effectKind === 'ghost-armed' && effect.sourceCardInstanceId === cardId
  );
}

export function isReservedGhostCard(state: CanonicalGameState, cardId: CardInstanceId): boolean {
  return state.persistentEffects.some(effect =>
    (effect.effectKind === 'ghost-armed' || effect.effectKind === 'ghost-active') &&
    effect.sourceCardInstanceId === cardId
  );
}

export function canActivateGhost(state: CanonicalGameState, owner: PlayerId): boolean {
  return state.lifecycle?.phase === 'active' &&
    state.winnerBoundary.status !== 'declared' &&
    Boolean(armedGhost(state, owner));
}

export function armGhost(state: CanonicalGameState, owner: PlayerId, cardId: CardInstanceId): CanonicalGameState {
  const hand = (state.zones.hands[owner] ?? []).filter(id => id !== cardId);
  return settleContinuation({
    state: {
      ...state,
      zones: {
        ...state.zones,
        hands: { ...state.zones.hands, [owner]: hand },
        discardPile: [...state.zones.discardPile, cardId]
      },
      persistentEffects: [...state.persistentEffects, {
        effectId: `ghost:${cardId}`,
        effectKind: 'ghost-armed',
        sourceCardInstanceId: cardId,
        subjectPlayerIds: [owner],
        deadlineId: null,
        audience: { kind: 'players', playerIds: [owner] }
      }],
      winnerBoundary: { status: 'ready' }
    },
    actorPlayerId: owner,
    advanceTurn: hand.length !== 0
  });
}

export function activateGhost(state: CanonicalGameState, owner: PlayerId): CanonicalGameState | null {
  if (!canActivateGhost(state, owner)) return null;
  const armed = armedGhost(state, owner)!;
  return {
    ...state,
    persistentEffects: state.persistentEffects.map(effect => effect.effectId === armed.effectId
      ? { ...effect, effectKind: 'ghost-active', audience: { kind: 'public' } as const }
      : effect),
    ghostTurnsRemaining: { ...(state.ghostTurnsRemaining ?? {}), [owner]: 2 }
  };
}

export function consumeGhostTurn(state: CanonicalGameState, owner: PlayerId): CanonicalGameState {
  const remaining = state.ghostTurnsRemaining?.[owner] ?? 0;
  if (remaining <= 0) return state;
  const nextMap: Record<PlayerId, number> = { ...(state.ghostTurnsRemaining ?? {}) };
  if (remaining === 1) delete nextMap[owner];
  else nextMap[owner] = remaining - 1;
  return {
    ...state,
    ghostTurnsRemaining: nextMap,
    persistentEffects: remaining === 1
      ? state.persistentEffects.filter(effect => effect.effectKind !== 'ghost-active' || !effect.subjectPlayerIds.includes(owner))
      : state.persistentEffects
  };
}
