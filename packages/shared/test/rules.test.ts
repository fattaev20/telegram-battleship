import { describe, expect, it } from 'vitest';
import {
  addBot,
  addPlayer,
  advance,
  answerRematch,
  armLobby,
  captainOf,
  configFor,
  createGame,
  EXTEND_MS,
  extendLobby,
  fire,
  type Game,
  type Ship,
  key,
  LOBBY_MS,
  modeFromRoomId,
  newRoomId,
  nextWake,
  PLACE_MS,
  proposeRematch,
  randomFleet,
  resetForRematch,
  setFleet,
  setReady,
  shipCells,
  shouldAutoStart,
  start,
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
    expect(setFleet(g, id, randomFleet(g.cfg, rng))).toBeNull();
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
  /** p0 shoots first. Fleets are set by hand so tests can pick overlapping cells. */
  function royale(fleets: Ship[][]) {
    const g = createGame('ffa');
    fleets.forEach((f, i) => {
      addPlayer(g, `p${i}`, `P${i}`);
      expect(setFleet(g, `p${i}`, f)).toBeNull();
    });
    expect(start(g, 0, () => 0)).toBeNull();
    expect(g.phase).toBe('playing');
    expect(g.turn).toBe('p0');
    return g;
  }
  const A: Ship[] = [
    { x: 0, y: 0, len: 3, vertical: false },
    { x: 0, y: 2, len: 2, vertical: false },
    { x: 0, y: 4, len: 2, vertical: false },
  ];
  const B: Ship[] = [
    { x: 0, y: 0, len: 3, vertical: false },
    { x: 5, y: 5, len: 2, vertical: false },
    { x: 5, y: 7, len: 2, vertical: false },
  ];
  const C: Ship[] = [
    { x: 9, y: 0, len: 3, vertical: true },
    { x: 5, y: 5, len: 2, vertical: false },
    { x: 0, y: 9, len: 2, vertical: false },
  ];

  it('everyone places their own fleet; ships may share cells across boards', () => {
    const g = royale([A, B, C]);
    expect(g.players.every((p) => p.ships!.length === 3)).toBe(true);
  });

  it('one shot hits every opponent at that cell; a hit shoots again, a miss passes the turn', () => {
    const g = royale([A, B, C]);
    expect(fire(g, 'p1', { target: '', x: 9, y: 9 }, 1)).toMatch(/turn/);
    expect(fire(g, 'p0', { target: '', x: 5, y: 5 }, 1)).toBeNull(); // B and C both have a ship here
    expect(g.events.map((e) => e.target).sort()).toEqual(['p1', 'p2']);
    expect(g.ocean!.owners[key(5, 5)].sort()).toEqual(['p1', 'p2']);
    expect(g.turn).toBe('p0');
    expect(fire(g, 'p0', { target: '', x: 5, y: 5 }, 2)).toMatch(/Already/);
    expect(fire(g, 'p0', { target: '', x: 6, y: 5 }, 2)).toBeNull();
    expect(g.events.every((e) => e.result === 'sunk')).toBe(true);
    expect(fire(g, 'p0', { target: '', x: 3, y: 3 }, 3)).toBeNull(); // miss
    expect(g.turn).toBe('p1');
  });

  it('a shot also hits my own ship at that cell, so the grid never lies', () => {
    const g = royale([A, B, C]);
    expect(fire(g, 'p0', { target: '', x: 1, y: 0 }, 1)).toBeNull(); // A and B both have a ship here
    expect(g.events.map((e) => e.target).sort()).toEqual(['p0', 'p1']);
    expect(g.turn).toBe('p0'); // hit an opponent: shoot again
    expect(g.players[0].hits).toBe(1);
    expect(fire(g, 'p0', { target: '', x: 0, y: 2 }, 2)).toBeNull(); // only my own ship
    expect(g.turn).toBe('p1'); // hitting only yourself counts as a miss
  });

  it('sinking the last enemy and yourself with one shot wins', () => {
    const g = royale([A, B, C]);
    g.players[2].alive = false;
    const a = g.players[0], b = g.players[1];
    // Leave A and B with one ship cell each at the same spot.
    for (const [x, y] of a.ships!.flatMap(shipCells)) if (key(x, y) !== key(0, 0)) a.marks[key(x, y)] = 'sunk';
    for (const [x, y] of b.ships!.flatMap(shipCells)) if (key(x, y) !== key(0, 0)) b.marks[key(x, y)] = 'sunk';
    a.marks[key(1, 0)] = a.marks[key(2, 0)] = 'hit';
    b.marks[key(1, 0)] = b.marks[key(2, 0)] = 'hit';
    expect(fire(g, 'p0', { target: '', x: 0, y: 0 }, 1)).toBeNull();
    expect(g.phase).toBe('finished');
    expect(a.place).toBe(1);
  });

  it('sinking a whole fleet knocks the player out; the turn skips them; last one standing wins', () => {
    const g = royale([A, B, C]);
    let now = 1;
    for (const [x, y] of B.flatMap(shipCells)) expect(fire(g, 'p0', { target: '', x, y }, now++)).toBeNull();
    expect(g.players[1].alive).toBe(false);
    fire(g, 'p0', { target: '', x: 3, y: 3 }, now++); // miss
    expect(g.turn).toBe('p2');
    expect(fire(g, 'p2', { target: '', x: 9, y: 9 }, now++)).toBeNull(); // miss
    expect(g.turn).toBe('p0');
    for (const [x, y] of C.flatMap(shipCells)) fire(g, 'p0', { target: '', x, y }, now++);
    expect(g.phase).toBe('finished');
    expect(g.players[0].place).toBe(1);
  });

  it('bots finish a game by themselves', () => {
    const rng = seeded(21);
    const g = createGame('ffa');
    addPlayer(g, 'h', 'Human');
    for (let i = 0; i < 4; i++) addBot(g, rng);
    start(g, 0, rng);
    runToEnd(g, rng);
    expect(g.phase).toBe('finished');
  });

  it('views hide other fleets until sunk', () => {
    const g = royale([A, B, C]);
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
