import { CANONICAL_CARD_INSTANCES } from '@cribbit/cards/server';
import type { CanonicalForcedQueueItem, CanonicalGameState, CardInstanceId, ForcedAcquisitionKind, PlayerId } from './state.ts';

import { isReservedGhostCard } from './families/ghost.ts';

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

function mixRecycleSeed(value: number): number {
  let x = value >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d);
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b);
  x ^= x >>> 16;
  return x >>> 0;
}

function recycleDiscardIntoDrawPile(state: CanonicalGameState): CanonicalGameState {
  if (state.zones.discardPile.length <= 1) return state;
  const topDiscard = state.zones.discardPile[state.zones.discardPile.length - 1];
  const beforeTop = state.zones.discardPile.slice(0, -1);
  const retained = beforeTop.filter(id => isReservedGhostCard(state, id));
  const recyclable = beforeTop.filter(id => !isReservedGhostCard(state, id));
  let seed = mixRecycleSeed((state.revision + 1) ^ (recyclable.length * 0x9e3779b9) ^ (state.zones.drawPile.length * 0x85ebca6b)) || 1;
  for (let i = recyclable.length - 1; i > 0; i -= 1) {
    seed = mixRecycleSeed(seed + i + 0x9e3779b9);
    const j = seed % (i + 1);
    const tmp = recyclable[i];
    recyclable[i] = recyclable[j];
    recyclable[j] = tmp;
  }
  return {
    ...state,
    zones: {
      ...state.zones,
      drawPile: [...state.zones.drawPile, ...recyclable],
      discardPile: [...retained, topDiscard]
    }
  };
}

export function drawBatchIsAvailable(state: CanonicalGameState, count: number): boolean {
  const recyclableCount = state.zones.discardPile.slice(0, -1).filter(id => !isReservedGhostCard(state, id)).length;
  return state.zones.drawPile.length + recyclableCount >= count;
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
  const sourceState = input.state.zones.drawPile.length >= input.count
    ? input.state
    : recycleDiscardIntoDrawPile(input.state);
  if (sourceState.zones.drawPile.length < input.count) return { status: 'rejected', reason: 'DRAW_PILE_EMPTY' };

  const drawnCardIds = sourceState.zones.drawPile.slice(0, input.count);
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
    ...sourceState.zones.hands,
    [input.playerId]: [...(sourceState.zones.hands[input.playerId] ?? []), ...ordinaryCardIds]
  };
  const pendingForced = [...(sourceState.zones.pendingForced ?? []), ...forcedItems.map((item) => item.cardInstanceId)];
  const forcedQueue = [...(sourceState.forcedQueue ?? []), ...forcedItems];

  return {
    status: 'accepted',
    result: {
      state: {
        ...sourceState,
        zones: {
          ...sourceState.zones,
          drawPile: sourceState.zones.drawPile.slice(input.count),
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
