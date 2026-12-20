import type { Ship, Shot } from './rules';
import type { GameView } from './view';

export type ClientMsg =
  | { t: 'fleet'; ships: Ship[] }
  | { t: 'unready' }
  | { t: 'ready' }
  | { t: 'start' }
  | { t: 'fire'; shot: Shot }
  | { t: 'addBot' }
  | { t: 'extend' }
  | { t: 'kick'; id: string }
  /** Team duel lobby: move yourself (or a bot, by id) to team 0 or 1. */
  | { t: 'team'; team: number; id?: string }
  | { t: 'rematch' }
  | { t: 'rematchAnswer'; yes: boolean }
  | { t: 'leave' };

export type ServerMsg =
  | { t: 'state'; you: string; game: GameView; now: number }
  | { t: 'error'; msg: string }
  | { t: 'info'; msg: string };
