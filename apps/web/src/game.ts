export * from '@battleship/shared';
import type { GameView } from '@battleship/shared';
import { T } from './lang';

/** Client-side mirror of canStart() for the host's Start button label. */
export function canStartView(g: GameView): string | null {
  if (g.players.length < g.cfg.minPlayers) return T('need_players', { n: g.cfg.minPlayers });
  if (g.mode === 'teams' && g.players.length % 2) return T('need_even');
  return null;
}
