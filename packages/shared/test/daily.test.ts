import { describe, expect, it } from 'vitest';
import { configFor, key, shipCells, validateFleet } from '../src/rules';
import { dailyFire, dailyFleet, dailyGrid, dailyNumber, dailyShipsLeft, msToNextDaily } from '../src/daily';
import type { Mark } from '../src/rules';

describe('daily battle', () => {
  it('numbers days from 17 Dec 2026, midnight Tashkent', () => {
    expect(dailyNumber(Date.UTC(2026, 11, 16, 19, 0))).toBe(1); // 00:00 in Tashkent
    expect(dailyNumber(Date.UTC(2026, 11, 16, 18, 59))).toBe(0);
    expect(dailyNumber(Date.UTC(2026, 11, 17, 19, 0))).toBe(2);
    expect(msToNextDaily(Date.UTC(2026, 11, 17, 18, 0))).toBe(3_600_000);
  });

  it('gives the same valid fleet for the same seed', () => {
    const a = dailyFleet(42);
    expect(dailyFleet(42)).toEqual(a);
    expect(dailyFleet(43)).not.toEqual(a);
    expect(validateFleet(configFor('duel'), a)).toBeNull();
  });

  it('marks misses, hits, sinks and finishes', () => {
    const ships = dailyFleet(7);
    const marks: Record<string, Mark> = {};
    let seq = '';
    let done = false;
    for (const s of ships)
      for (const [x, y] of shipCells(s)) {
        const r = dailyFire(ships, marks, x, y)!;
        seq += r.result[0];
        done = r.done;
      }
    expect(done).toBe(true);
    expect(dailyShipsLeft(ships, marks)).toBe(0);
    expect(seq.length).toBe(17);
    expect(seq.split('s').length - 1).toBe(5);
    // Water around a sunk ship is marked, and repeat shots are refused.
    const [x, y] = shipCells(ships[0])[0];
    expect(dailyFire(ships, marks, x, y)).toBeNull();
    expect(Object.values(marks).includes('miss')).toBe(true);
    expect(dailyFire(ships, marks, -1, 0)).toBeNull();
    expect(marks[key(x, y)]).toBe('sunk');
  });

  it('shares the shot order only, 10 per line', () => {
    expect(dailyGrid('mmmmmmmmmmhs')).toBe('🌊🌊🌊🌊🌊🌊🌊🌊🌊🌊\n🟥💥');
  });
});
