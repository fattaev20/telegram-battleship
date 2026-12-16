// Gold coins: earned by winning and inviting friends, spent on ship designs.

export const START_COINS = 5;
/** Paid to the inviter once their friend finishes a first game with real players. */
export const INVITE_COINS = 3;
export const DESIGN_PRICE = 10;

/**
 * Coin change for one player after a game with real players.
 * Duel win +1; Battle Royale / Team duel win +(players − 1), from 2 to 5; any loss −1 (never below 0).
 */
export function coinDelta(mode: 'duel' | 'ffa' | 'teams', players: number, won: boolean): number {
  if (!won) return -1;
  if (mode === 'duel') return 1;
  return Math.max(2, Math.min(5, players - 1));
}
