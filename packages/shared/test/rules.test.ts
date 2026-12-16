import { describe, expect, it } from 'vitest';
import {
  addBot,
  addPlayer,
  advance,
  answerRematch,
  armLobby,
  captainOf,
  cellsAfloat,
  configFor,
  createGame,
  EXTEND_MS,
  extendLobby,
  fire,
  type Game,
  key,
  LOBBY_MS,
  modeFromRoomId,
  newRoomId,
  nextWake,
  PLACE_MS,
  proposeRematch,
  RELOAD_MS,
  randomFleet,
  ROYALE_MS,
  resetForRematch,
  setFleet,
  setReady,
  shipCells,
  shouldAutoStart,
  shuffleRoyale,
  start,
  SUDDEN_DEATH_MS,
  tick,
  validateFleet,
  viewFor,
} from '../src';

type Rng = () => number;

function seeded(seed: number): Rng {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 2 ** 32;
    return seed / 2 ** 32;
  };
}

function ready(g: Game, ids: string[], rng = seeded(1)) {
  for (const id of ids) {
    addPlayer(g, id, id);
    if (g.mode !== 'ffa') expect(setFleet(g, id, randomFleet(g.cfg, rng))).toBeNull();
  }
}

/** Runs tick() along the room's own schedule until the game ends. */
function runToEnd(g: Game, rng: Rng, from = 0, limit = 5000) {
  let now = from;
  for (let i = 0; i < limit && g.phase !== 'finished'; i++) {
    now = Math.max(now + 1, nextWake(g, now) ?? now + 1000);
    tick(g, now, rng);
  }
  return now;
}

describe('fleet', () => {
  it('random fleets are always valid', () => {
    const rng = seeded(42);
    for (const mode of ['duel', 'ffa', 'teams'] as const) {
      const cfg = configFor(mode);
      for (let i = 0; i < 200; i++) expect(validateFleet(cfg, randomFleet(cfg, rng))).toBeNull();
    }
  });

  it('rejects touching, overlapping and out of bounds ships', () => {
    const cfg = configFor('duel');
    const base = randomFleet(cfg, seeded(3));
    expect(validateFleet(cfg, [{ ...base[0], x: 9, y: 9, vertical: false }, ...base.slice(1)])).toMatch(/bounds|touch|overlap/);
    expect(validateFleet(cfg, base.slice(1))).toBe('Wrong number of ships');
    const touching = [
      { x: 0, y: 0, len: 5, vertical: false },
      { x: 0, y: 1, len: 4, vertical: false },
      { x: 0, y: 4, len: 3, vertical: false },
      { x: 0, y: 6, len: 3, vertical: false },
      { x: 0, y: 8, len: 2, vertical: false },
    ];
    expect(validateFleet(cfg, touching)).toBe('Ships touch');
  });
});

describe('room ids', () => {
  it('encode the mode', () => {
    expect(modeFromRoomId(newRoomId('ffa'))).toBe('ffa');
    expect(modeFromRoomId(newRoomId('duel'))).toBe('duel');
    expect(modeFromRoomId('x123')).toBeNull();
  });
});

describe('duel', () => {
  it('hit keeps the turn, miss passes it, sinking everything wins', () => {
    const g = createGame('duel');
    ready(g, ['a', 'b']);
    expect(shouldAutoStart(g)).toBe(true);
    start(g, 0, () => 0); // a starts
    expect(g.phase).toBe('playing');
    expect(g.turn).toBe('a');
    const b = g.players[1];
    const occupied = new Set(b.ships!.flatMap((s) => shipCells(s).map(([x, y]) => key(x, y))));
    let miss: [number, number] | null = null;
    for (let x = 0; x < 10 && !miss; x++) for (let y = 0; y < 10 && !miss; y++) if (!occupied.has(key(x, y))) miss = [x, y];
    expect(fire(g, 'a', { target: 'b', x: miss![0], y: miss![1] }, 1)).toBeNull();
    expect(g.turn).toBe('b');
    expect(fire(g, 'a', { target: 'b', x: 0, y: 0 }, 1)).toBe('Not your turn');
    g.turn = 'a';
    for (const s of b.ships!)
      for (const [x, y] of shipCells(s)) {
        if (b.marks[key(x, y)]) continue;
        expect(fire(g, 'a', { target: 'b', x, y }, 2)).toBeNull();
        if (g.phase === 'playing') expect(g.turn).toBe('a');
      }
    expect(g.phase).toBe('finished');
    expect(g.winnerTeam).toBe(g.players[0].team);
    expect(g.players[0].place).toBe(1);
  });

  it('bots play a full game', () => {
    const rng = seeded(7);
    const g = createGame('duel');
    addBot(g, rng);
    addBot(g, rng);
    start(g, 0, rng);
    runToEnd(g, rng);
    expect(g.phase).toBe('finished');
    const winner = g.players.find((p) => p.place === 1)!;
    expect(winner.shots).toBeLessThan(80);
  });

  it('a player who never acts forfeits', () => {
    const rng = seeded(9);
    const g = createGame('duel');
    ready(g, ['a', 'b']);
    start(g, 0, () => 0);
    for (let i = 0; i < 100 && g.phase === 'playing'; i++) {
      if (g.turn === 'b') g.turn = 'a'; // b is "active", a never moves
      tick(g, g.deadline, rng);
    }
    expect(g.phase).toBe('finished');
    expect(g.players[0].alive).toBe(false);
  });
});

describe('placement timer', () => {
  it('waits for fleets, then auto-places for anyone not ready', () => {
    const g = createGame('duel');
    addPlayer(g, 'a', 'A');
    addPlayer(g, 'b', 'B');
    setFleet(g, 'a', randomFleet(g.cfg, seeded(2)));
    start(g, 1000);
    expect(g.phase).toBe('placing');
    expect(g.deadline).toBe(1000 + PLACE_MS);
    tick(g, 1000 + PLACE_MS, seeded(3));
    expect(g.phase).toBe('playing');
    expect(validateFleet(g.cfg, g.players[1].ships)).toBeNull();
  });
});

describe('join timer', () => {
  it('arms on first join, extends, and fills seats with bots when time is up', () => {
    const g = createGame('teams');
    addPlayer(g, 'a', 'A');
    armLobby(g, 0);
    expect(g.deadline).toBe(LOBBY_MS);
    expect(extendLobby(g, 10)).toBeNull();
    expect(g.deadline).toBe(LOBBY_MS + EXTEND_MS);
    addPlayer(g, 'b', 'B');
    addPlayer(g, 'c', 'C');
    tick(g, g.deadline, seeded(4));
    expect(g.players).toHaveLength(4);
    expect(g.players.filter((p) => p.bot)).toHaveLength(1);
    expect(g.phase).toBe('placing');
  });

  it('caps extensions', () => {
    const g = createGame('ffa');
    addPlayer(g, 'a', 'A');
    armLobby(g, 0);
    let n = 0;
    while (extendLobby(g, 0) === null) n++;
    expect(g.deadline).toBeLessThanOrEqual(5 * 60_000);
    expect(n).toBeGreaterThan(5);
  });

  it('duels have no join timer', () => {
    const g = createGame('duel');
    addPlayer(g, 'a', 'A');
    armLobby(g, 0);
    expect(g.deadline).toBe(0);
  });
});

describe('battle royale', () => {
  function royale(n: number, rng = seeded(11)) {
    const g = createGame('ffa');
    for (let i = 0; i < n; i++) addPlayer(g, `p${i}`, `P${i}`);
    expect(start(g, 0, rng)).toBeNull();
    return g;
  }
  function go(g: Game) {
    for (const p of g.players) setReady(g, p.id, true);
    advance(g, 0);
    expect(g.phase).toBe('playing');
  }

  it('places every fleet on one ocean without overlaps', () => {
    for (const n of [3, 4, 5, 6]) {
      const g = royale(n, seeded(n));
      const seen = new Set<string>();
      for (const p of g.players) {
        expect(validateFleet(g.cfg, p.ships)).toBeNull();
        for (const [x, y] of p.ships!.flatMap(shipCells)) {
          expect(seen.has(key(x, y))).toBe(false);
          seen.add(key(x, y));
        }
      }
      expect(g.cfg.size).toBe(n <= 3 ? 10 : n === 4 ? 11 : 12);
    }
  });

  it('shuffle moves only my fleet, and only before the battle', () => {
    const g = royale(3);
    const others = JSON.stringify(g.players.slice(1).map((p) => p.ships));
    expect(shuffleRoyale(g, 'p0', seeded(99))).toBeNull();
    expect(JSON.stringify(g.players.slice(1).map((p) => p.ships))).toBe(others);
    go(g);
    expect(shuffleRoyale(g, 'p0')).toMatch(/before/);
  });

  it('reload after a miss, instant reload after a hit, no shooting own ships', () => {
    const g = royale(3);
    go(g);
    const [me, foe] = g.players;
    const own = me.ships![0];
    expect(fire(g, me.id, { target: '', x: own.x, y: own.y }, 0)).toMatch(/own ship/);
    const taken = new Set(g.players.flatMap((p) => p.ships!.flatMap(shipCells)).map(([x, y]) => key(x, y)));
    let water: [number, number] | null = null;
    for (let x = 0; x < g.cfg.size && !water; x++) for (let y = 0; y < g.cfg.size && !water; y++) if (!taken.has(key(x, y))) water = [x, y];
    expect(fire(g, me.id, { target: '', x: water![0], y: water![1] }, 100)).toBeNull();
    const [fx, fy] = shipCells(foe.ships![0])[0];
    expect(fire(g, me.id, { target: '', x: fx, y: fy }, 200)).toMatch(/Reloading/);
    expect(fire(g, me.id, { target: '', x: fx, y: fy }, 100 + RELOAD_MS)).toBeNull();
    expect(g.ocean!.owners[key(fx, fy)]).toBe(foe.id);
    const [gx, gy] = shipCells(foe.ships![0])[1];
    expect(fire(g, me.id, { target: '', x: gx, y: gy }, 101 + RELOAD_MS)).toBeNull(); // hit = no reload
  });

  it('sinking a whole fleet knocks the player out; last one standing wins', () => {
    const g = royale(3);
    go(g);
    const [me, b, c] = g.players;
    let now = 1;
    for (const victim of [b, c])
      for (const [x, y] of victim.ships!.flatMap(shipCells)) expect(fire(g, me.id, { target: '', x, y }, now++)).toBeNull();
    expect(b.alive || c.alive).toBe(false);
    expect(g.phase).toBe('finished');
    expect(me.place).toBe(1);
    expect(me.kills).toBe(2);
  });

  it('radar reveals one cell per fleet after 2 minutes; time limit picks the biggest fleet', () => {
    const g = royale(3);
    go(g);
    const [me, b] = g.players;
    const [bx, by] = shipCells(b.ships![0])[0];
    fire(g, me.id, { target: '', x: bx, y: by }, 1);
    tick(g, SUDDEN_DEATH_MS, seeded(5));
    expect(g.ocean!.radar).toHaveLength(3);
    tick(g, ROYALE_MS, seeded(5));
    expect(g.phase).toBe('finished');
    expect(g.players.find((p) => p.place === 1)!.id).not.toBe(b.id);
    expect(cellsAfloat(g, b).length).toBe(6);
  });

  it('bots finish a game by themselves', () => {
    const rng = seeded(21);
    const g = createGame('ffa');
    addPlayer(g, 'h', 'Human');
    for (let i = 0; i < 4; i++) addBot(g, rng);
    start(g, 0, rng);
    const end = runToEnd(g, rng);
    expect(g.phase).toBe('finished');
    expect(end).toBeLessThanOrEqual(ROYALE_MS + 15_000);
  });

  it('views hide other fleets until sunk', () => {
    const g = royale(3);
    const v = viewFor(g, 'p0');
    expect(v.players[0].ships).toHaveLength(3);
    expect(v.players[1].ships).toHaveLength(0);
  });
});

describe('team duel', () => {
  it('one fleet per team, teammates take turns, enemy captain is the only target', () => {
    const rng = seeded(31);
    const g = createGame('teams');
    for (const id of ['a', 'b', 'c', 'd']) addPlayer(g, id, id);
    expect(g.players.map((p) => p.team)).toEqual([0, 1, 0, 1]);
    // c (team 0, not captain) sets the team fleet: lands on captain a, readies the team.
    expect(setFleet(g, 'c', randomFleet(g.cfg, rng))).toBeNull();
    expect(captainOf(g, 0)!.id).toBe('a');
    expect(g.players[0].ships).toHaveLength(5);
    expect(g.players[2].ships).toBeNull();
    expect(g.players[0].ready && g.players[2].ready).toBe(true);
    setFleet(g, 'b', randomFleet(g.cfg, rng));
    start(g, 0, () => 0); // team 0 starts with a
    expect(g.phase).toBe('playing');
    expect(g.turn).toBe('a');
    expect(viewFor(g, 'c').players[0].ships).toHaveLength(5); // allies see the team fleet
    expect(viewFor(g, 'c').players[1].ships).toHaveLength(0);

    const enemy = new Set(g.players[1].ships!.flatMap(shipCells).map(([x, y]) => key(x, y)));
    const mine = new Set(g.players[0].ships!.flatMap(shipCells).map(([x, y]) => key(x, y)));
    const water = (taken: Set<string>, skip: number) => {
      const free: Array<[number, number]> = [];
      for (let x = 0; x < 10; x++) for (let y = 0; y < 10; y++) if (!taken.has(key(x, y))) free.push([x, y]);
      return free[skip];
    };
    // Miss passes to team 1's first shooter (b), then back to team 0's next shooter (c), then d.
    const [mx, my] = water(enemy, 0);
    expect(fire(g, 'a', { target: 'd', x: mx, y: my }, 1)).toBeNull(); // target corrected to captain b
    expect(g.players[1].marks[key(mx, my)]).toBe('miss');
    expect(g.turn).toBe('b');
    const [nx, ny] = water(mine, 0);
    fire(g, 'b', { target: 'a', x: nx, y: ny }, 2);
    expect(g.turn).toBe('c');
    const [ox, oy] = water(enemy, 5);
    fire(g, 'c', { target: 'b', x: ox, y: oy }, 3);
    expect(g.turn).toBe('d');
  });

  it('bots finish a team game; sinking the team fleet knocks out the whole team', () => {
    const rng = seeded(41);
    const g = createGame('teams');
    addPlayer(g, 'h', 'Human');
    for (let i = 0; i < 3; i++) addBot(g, rng);
    start(g, 0, rng);
    runToEnd(g, rng, 0, 20000);
    expect(g.phase).toBe('finished');
    const losers = g.players.filter((p) => p.team !== g.winnerTeam);
    expect(losers.every((p) => !p.alive)).toBe(true);
  });
});

describe('rematch invites', () => {
  const finished = () => {
    const g = createGame('ffa');
    ready(g, ['a', 'b', 'c']);
    addBot(g);
    start(g, 0);
    g.phase = 'finished';
    return g;
  };

  it('waits for every human, then keeps only those who accepted', () => {
    const g = finished();
    expect(proposeRematch(g, 'a', 0)).toBeNull();
    expect(g.phase).toBe('finished');
    expect(g.rematch!.yes).toEqual(['a', 'bot-1']);
    answerRematch(g, 'b', false);
    expect(g.phase).toBe('finished');
    proposeRematch(g, 'c', 1); // second "rematch" tap = accept
    expect(g.phase).toBe('lobby');
    expect(g.players.map((p) => p.id)).toEqual(['a', 'c', 'bot-1']);
    expect(g.rematch).toBeNull();
  });

  it('treats silence as no when time runs out', () => {
    const g = finished();
    proposeRematch(g, 'b', 0);
    tick(g, g.rematch!.deadline);
    expect(g.players.map((p) => p.id)).toEqual(['b', 'bot-1']);
    expect(g.host).toBe('b');
  });

  it('rematch reset clears boards', () => {
    const g = createGame('duel');
    ready(g, ['a', 'b']);
    start(g, 0);
    g.phase = 'finished';
    resetForRematch(g);
    expect(g.phase).toBe('lobby');
    expect(g.players.every((p) => !p.ready && !p.ships)).toBe(true);
  });
});
