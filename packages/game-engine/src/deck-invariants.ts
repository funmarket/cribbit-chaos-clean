import { CANONICAL_CARD_INSTANCES, CANONICAL_DECK_SIZE } from '@cribbit/cards/server';
import type { CanonicalGameState, CardInstanceId } from './state.ts';

const CANONICAL_IDS: ReadonlySet<CardInstanceId> = new Set(
  CANONICAL_CARD_INSTANCES.map((card) => card.instanceId)
);

export function physicalCardIds(state: CanonicalGameState): readonly CardInstanceId[] {
  return [
    ...state.zones.drawPile,
    ...state.zones.discardPile,
    ...Object.values(state.zones.hands).flat(),
    ...(state.zones.pendingForced ?? [])
  ];
}

export function isExactCanonicalDeckOrder(deck: readonly CardInstanceId[]): boolean {
  if (deck.length !== CANONICAL_DECK_SIZE) return false;
  if (new Set(deck).size !== CANONICAL_DECK_SIZE) return false;
  return deck.every((cardId) => CANONICAL_IDS.has(cardId));
}

export function assertCanonicalPhysicalConservation(state: CanonicalGameState): void {
  const ids = [...physicalCardIds(state), ...(state.removedCardIds ?? [])];
  const generated = new Set(Object.keys(state.runtimeCards ?? {}));
  const canonicalPresent = ids.filter((cardId) => !generated.has(cardId));
  if (canonicalPresent.length !== CANONICAL_DECK_SIZE) {
    throw new Error(`CHAOS-133-V1 conservation failed: expected ${CANONICAL_DECK_SIZE} cards, found ${canonicalPresent.length}`);
  }
  if (new Set(ids).size !== ids.length) {
    throw new Error('CHAOS-133-V1 conservation failed: duplicate physical card instance');
  }
  for (const cardId of canonicalPresent) {
    if (!CANONICAL_IDS.has(cardId)) {
      throw new Error(`CHAOS-133-V1 conservation failed: unknown card ${cardId}`);
    }
  }
}

export function gameHasStarted(state: CanonicalGameState): boolean {
  return state.lifecycle?.phase === 'active' || state.lifecycle?.phase === 'resolved' || state.turn != null;
}
