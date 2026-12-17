import {
  type Config,
  type Game,
  type Mark,
  type Mode,
  type Phase,
  type Rematch,
  type Ship,
  type ShotEvent,
  fleetHolder,
  key,
  shipCells,
  shipsAfloat,
} from './rules';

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
  /** Ships still afloat. */
  afloat: number;
  /** Own/allied ships are visible; enemy ships only once sunk (or after the game). */
  ships: Ship[];
  /** Shots received (duel/teams board holder only). */
  marks: Record<string, Mark>;
  /** Ship design of whoever holds this board's fleet. */
  skin?: string;
  /** This player's own design (its hit effect plays when they hit). */
  fx?: string;
  /** Badge shown next to the name. */
  badge?: string;
}

export interface GameView {
  mode: Mode;
  cfg: Config;
  phase: Phase;
  host: string | null;
  turn: string | null;
  deadline: number;
  winnerTeam: number | null;
  events: ShotEvent[];
  players: PlayerView[];
  rematch: Rematch | null;
}

export function viewFor(g: Game, viewerId: string, now = Date.now()): GameView {
  const me = g.players.find((p) => p.id === viewerId);
  return {
    mode: g.mode,
    cfg: g.cfg,
    phase: g.phase,
    host: g.host,
    turn: g.turn,
    deadline: g.deadline,
    winnerTeam: g.winnerTeam,
    events: g.events,
    rematch: g.rematch ?? null,
    players: g.players.map((p) => {
      const friendly = !!me && (p.id === me.id || (g.mode === 'teams' && p.team === me.team));
      const marks = p.marks;
      const ships = (p.ships ?? []).filter(
        (s) => friendly || g.phase === 'finished' || shipCells(s).every(([x, y]) => marks[key(x, y)] === 'sunk'),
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
        afloat: fleetHolder(g, p).ships ? shipsAfloat(g, p) : 0,
        ships,
        marks: p.marks,
        skin: fleetHolder(g, p).skin,
        fx: p.skin,
        badge: p.badge,
      };
    }),
  };
}
