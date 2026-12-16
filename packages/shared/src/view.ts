import { type Game, type Rematch, type Mark, type Mode, type Phase, type Ship, type ShotEvent, type Config, type Shot, shipCells, key } from './rules';

export interface PlayerView {
  id: string;
  name: string;
  team: number;
  bot: boolean;
  ready: boolean;
  alive: boolean;
  shots: number;
  hits: number;
  kills: number;
  place?: number;
  /** Own and allied ships are visible, enemy ships only once sunk (or after the game). */
  ships: Ship[];
  marks: Record<string, Mark>;
  submitted: number;
  allowed: number;
}

export interface GameView {
  mode: Mode;
  cfg: Config;
  phase: Phase;
  host: string | null;
  turn: string | null;
  round: number;
  deadline: number;
  winnerTeam: number | null;
  events: ShotEvent[];
  players: PlayerView[];
  rematch: Rematch | null;
  /** The viewer's queued shots this round. */
  myPending: Shot[];
}

export function viewFor(g: Game, viewerId: string): GameView {
  const me = g.players.find((p) => p.id === viewerId);
  return {
    mode: g.mode,
    cfg: g.cfg,
    phase: g.phase,
    host: g.host,
    turn: g.turn,
    round: g.round,
    deadline: g.deadline,
    winnerTeam: g.winnerTeam,
    events: g.events,
    myPending: g.pending[viewerId] ?? [],
    rematch: g.rematch ?? null,
    players: g.players.map((p) => {
      const friendly = !!me && p.team === me.team;
      const ships = (p.ships ?? []).filter(
        (s) => friendly || g.phase === 'finished' || shipCells(s).every(([x, y]) => p.marks[key(x, y)] === 'sunk'),
      );
      return {
        id: p.id,
        name: p.name,
        team: p.team,
        bot: p.bot,
        ready: p.ready,
        alive: p.alive,
        shots: p.shots,
        hits: p.hits,
        kills: p.kills,
        place: p.place,
        ships,
        marks: p.marks,
        submitted: g.pending[p.id]?.length ?? 0,
        allowed: 1 + p.bonus,
      };
    }),
  };
}
