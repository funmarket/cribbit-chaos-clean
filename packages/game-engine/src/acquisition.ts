import { CANONICAL_CARD_INSTANCES } from '@cribbit/cards/server';
import type { CanonicalForcedQueueItem, CanonicalGameState, CardInstanceId, ForcedAcquisitionKind, PlayerId } from './state.ts';

const cardsById = new Map(CANONICAL_CARD_INSTANCES.map((card) => [card.instanceId, card]));

export const FORCED_ON_DRAW_FAMILIES = new Set([
  'truth',
  'dare',
  'paranoia',
  'chaos',
  'duel',
  'tag',
  'truth_or_chaos',
  'hijack',
  'taboo',
  'machiavelli',
  'reverse_confession',
  'dig_me'
]);

export const COMPLETE_FORCED_FAMILIES = new Set<string>([
  'truth',
  'dare'
]);

export function cardFamily(cardInstanceId: CardInstanceId): string | undefined {
  return cardsById.get(cardInstanceId)?.family;
}

export function isForcedOnDrawFamily(cardInstanceId: CardInstanceId): boolean {
  const family = cardFamily(cardInstanceId);
  return family !== undefined && FORCED_ON_DRAW_FAMILIES.has(family);
}

export function isCompleteForcedFamily(cardInstanceId: CardInstanceId): boolean {
  const family = cardFamily(cardInstanceId);
  return family !== undefined && COMPLETE_FORCED_FAMILIES.has(family);
}

export function drawBatchIsResolvable(state: CanonicalGameState, count: number): boolean {
  if (state.zones.drawPile.length < count) return false;
  return state.zones.drawPile.slice(0, count).every((cardId) =>
    !isForcedOnDrawFamily(cardId) || isCompleteForcedFamily(cardId)
  );
}

export interface AcquisitionResult {
  readonly state: CanonicalGameState;
  readonly drawnCardIds: readonly CardInstanceId[];
  readonly ordinaryCardIds: readonly CardInstanceId[];
  readonly forcedCardIds: readonly CardInstanceId[];
}

export function acquirePhysicalDraws(input: {
  readonly state: CanonicalGameState;
  readonly playerId: PlayerId;
  readonly count: number;
  readonly acquisition: ForcedAcquisitionKind;
}): { readonly status: 'accepted'; readonly result: AcquisitionResult } | { readonly status: 'rejected'; readonly reason: string } {
  if (input.count <= 0) return { status: 'rejected', reason: 'INVALID_DRAW_COUNT' };
  if (input.state.zones.drawPile.length < input.count) return { status: 'rejected', reason: 'DRAW_PILE_EMPTY' };

  const drawnCardIds = input.state.zones.drawPile.slice(0, input.count);
  if (!drawBatchIsResolvable(input.state, input.count)) {
    return { status: 'rejected', reason: 'FORCED_FAMILY_RESOLUTION_UNAVAILABLE' };
  }
  const ordinaryCardIds: CardInstanceId[] = [];
  const forcedItems: CanonicalForcedQueueItem[] = [];
  for (const cardId of drawnCardIds) {
    if (isForcedOnDrawFamily(cardId)) {
      forcedItems.push({ cardInstanceId: cardId, playerId: input.playerId, acquisition: input.acquisition });
    } else {
      ordinaryCardIds.push(cardId);
    }
  }

  const hands = {
    ...input.state.zones.hands,
    [input.playerId]: [...(input.state.zones.hands[input.playerId] ?? []), ...ordinaryCardIds]
  };
  const pendingForced = [...(input.state.zones.pendingForced ?? []), ...forcedItems.map((item) => item.cardInstanceId)];
  const forcedQueue = [...(input.state.forcedQueue ?? []), ...forcedItems];

  return {
    status: 'accepted',
    result: {
      state: {
        ...input.state,
        zones: {
          ...input.state.zones,
          drawPile: input.state.zones.drawPile.slice(input.count),
          hands,
          pendingForced
        },
        forcedQueue
      },
      drawnCardIds,
      ordinaryCardIds,
      forcedCardIds: forcedItems.map((item) => item.cardInstanceId)
    }
  };
}

export function grantCardsDirectly(input: {
  readonly state: CanonicalGameState;
  readonly playerId: PlayerId;
  readonly cardInstanceIds: readonly CardInstanceId[];
}): CanonicalGameState {
  return {
    ...input.state,
    zones: {
      ...input.state.zones,
      hands: {
        ...input.state.zones.hands,
        [input.playerId]: [...(input.state.zones.hands[input.playerId] ?? []), ...input.cardInstanceIds]
      }
    }
  };
}
