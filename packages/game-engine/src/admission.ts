import type { CanonicalGameState, PlayerId } from './state.ts';

/** Existing start rule: a game cannot begin with fewer than two seated players. */
export const MIN_GAME_PLAYERS = 2;

export interface AllocatedWaitingSeat {
  readonly playerId: PlayerId;
  readonly seat: number;
}

export function nextWaitingSeat(state: CanonicalGameState): AllocatedWaitingSeat {
  const usedSeats = new Set(state.players.map((player) => player.seat));
  const usedIds = new Set(state.players.map((player) => player.playerId));
  let seat = 0;
  while (usedSeats.has(seat)) seat += 1;
  let ordinal = seat + 1;
  let playerId = `p${ordinal}`;
  while (usedIds.has(playerId)) {
    ordinal += 1;
    playerId = `p${ordinal}`;
  }
  return { playerId, seat };
}
