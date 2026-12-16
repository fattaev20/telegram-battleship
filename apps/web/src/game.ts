export * from '@battleship/shared';
import type { GameView } from '@battleship/shared';

/** Client-side mirror of canStart() for the host's Start button label. */
export function canStartView(g: GameView): string | null {
  if (g.players.length < g.cfg.minPlayers) return `Need ${g.cfg.minPlayers - g.players.length} more player(s)`;
  if (g.mode === 'teams' && g.players.length % 2) return 'Teams need an even number';
  return null;
}
