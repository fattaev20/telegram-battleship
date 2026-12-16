import type { Ship, Shot } from './rules';
import type { GameView } from './view';

export type ClientMsg =
  | { t: 'fleet'; ships: Ship[] }
  | { t: 'unready' }
  | { t: 'ready' }
  | { t: 'shuffle' }
  | { t: 'start' }
  | { t: 'fire'; shot: Shot }
  | { t: 'addBot' }
  | { t: 'extend' }
  | { t: 'kick'; id: string }
  | { t: 'rematch' }
  | { t: 'rematchAnswer'; yes: boolean }
  | { t: 'leave' };

export type ServerMsg =
  | { t: 'state'; you: string; game: GameView; now: number }
  | { t: 'error'; msg: string }
  | { t: 'info'; msg: string };
