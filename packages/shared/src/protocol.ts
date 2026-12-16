import type { Ship, Shot } from './rules';
import type { GameView } from './view';

export type ClientMsg =
  | { t: 'fleet'; ships: Ship[] }
  | { t: 'unready' }
  | { t: 'start' }
  | { t: 'fire'; shot: Shot }
  | { t: 'addBot' }
  | { t: 'extend' }
  | { t: 'kick'; id: string }
  | { t: 'ping'; shot: Shot }
  | { t: 'rematch' }
  | { t: 'rematchAnswer'; yes: boolean }
  | { t: 'leave' };

export type ServerMsg =
  | { t: 'state'; you: string; game: GameView }
  | { t: 'error'; msg: string }
  | { t: 'info'; msg: string }
  | { t: 'ping'; from: string; shot: Shot };
