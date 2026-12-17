// Daily Battle: one hidden fleet per day, the same for everyone. Sink it in as few shots as you can,
// then share a spoiler-free emoji grid (the order of misses and hits, never where they were).
import { type Mark, type Ship, configFor, key, randomFleet, shipCells } from './rules';

/** Days start at midnight in Tashkent (UTC+5), where most players are. */
const DAY_OFFSET_MS = 5 * 3_600_000;
/** Daily Battle #1. */
const EPOCH = Date.UTC(2026, 11, 17);

export const DAILY_SIZE = 10;

/** Number of the day's battle (#1 = 17 Dec 2026). */
export function dailyNumber(now: number): number {
  return Math.floor((now + DAY_OFFSET_MS - EPOCH) / 86_400_000) + 1;
}

/** Milliseconds until the next battle. */
export function msToNextDaily(now: number): number {
  const d = 86_400_000;
  return d - ((((now + DAY_OFFSET_MS - EPOCH) % d) + d) % d);
}

/** Small seeded generator (mulberry32). */
export function seededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The day's fleet: classic 5-4-3-3-2, ships never touch. The seed must stay on the server. */
export function dailyFleet(seed: number): Ship[] {
  return randomFleet(configFor('duel'), seededRng(seed));
}

export interface DailyShot {
  result: Mark;
  /** Every ship is down. */
  done: boolean;
}

/**
 * Fires at (x, y), updating `marks` in place. A sunk ship also marks the water around it as missed,
 * as in the duel. Returns null if the cell was already marked or is off the board.
 */
export function dailyFire(ships: Ship[], marks: Record<string, Mark>, x: number, y: number): DailyShot | null {
  if (![x, y].every(Number.isInteger) || x < 0 || y < 0 || x >= DAILY_SIZE || y >= DAILY_SIZE) return null;
  const k = key(x, y);
  if (marks[k]) return null;
  const ship = ships.find((s) => shipCells(s).some(([sx, sy]) => sx === x && sy === y));
  if (!ship) {
    marks[k] = 'miss';
    return { result: 'miss', done: false };
  }
  marks[k] = 'hit';
  const cells = shipCells(ship);
  if (!cells.every(([sx, sy]) => marks[key(sx, sy)] === 'hit' || marks[key(sx, sy)] === 'sunk')) return { result: 'hit', done: false };
  for (const [sx, sy] of cells) marks[key(sx, sy)] = 'sunk';
  for (const [sx, sy] of cells)
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++) {
        const nx = sx + dx,
          ny = sy + dy;
        if (nx >= 0 && ny >= 0 && nx < DAILY_SIZE && ny < DAILY_SIZE && !marks[key(nx, ny)]) marks[key(nx, ny)] = 'miss';
      }
  const done = ships.every((s) => shipCells(s).every(([sx, sy]) => marks[key(sx, sy)] === 'sunk'));
  return { result: 'sunk', done };
}

/** Ships still afloat. */
export function dailyShipsLeft(ships: Ship[], marks: Record<string, Mark>): number {
  return ships.filter((s) => !shipCells(s).every(([x, y]) => marks[key(x, y)] === 'sunk')).length;
}

/** Shot history as letters: m = miss, h = hit, s = sunk. */
export const SEQ_LETTER: Record<Mark, string> = { miss: 'm', hit: 'h', sunk: 's' };

/** The shareable grid: one emoji per shot in the order fired, 10 per line. Reveals no positions. */
export function dailyGrid(seq: string): string {
  const em: Record<string, string> = { m: '🌊', h: '🟥', s: '💥' };
  const out: string[] = [];
  for (let i = 0; i < seq.length; i += 10) out.push([...seq.slice(i, i + 10)].map((c) => em[c] ?? '').join(''));
  return out.join('\n');
}
