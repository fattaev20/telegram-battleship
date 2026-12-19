import { describe, expect, it } from 'vitest';
import {
  addBot,
  addPlayer,
  advance,
  answerRematch,
  chooseTeam,
  armLobby,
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
  removePlayer,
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

describe('battle royale (territories)', () => {
  const F: Ship[] = [
    { x: 0, y: 0, len: 3, vertical: false },
    { x: 0, y: 2, len: 2, vertical: false },
    { x: 0, y: 4, len: 2, vertical: false },
  ];
  /** Everyone uses fleet F; p0 shoots first. */
  function royale(n = 3) {
    const g = createGame('ffa');
    for (let i = 0; i < n; i++) {
      addPlayer(g, `p${i}`, `P${i}`);
      expect(setFleet(g, `p${i}`, F)).toBeNull();
    }
    expect(start(g, 0, () => 0)).toBeNull();
    expect(g.phase).toBe('playing');
    expect(g.turn).toBe('p0');
    return g;
  }

  it('each player places 3 ships in a 6x6 zone', () => {
    expect(configFor('ffa')).toMatchObject({ size: 6, fleet: [3, 2, 2] });
    for (let i = 0; i < 50; i++) expect(validateFleet(configFor('ffa'), randomFleet(configFor('ffa')))).toBeNull();
  });

  it('fire at any opponent zone; a hit shoots again, a miss passes to the next player', () => {
    const g = royale();
    expect(fire(g, 'p0', { target: 'p0', x: 5, y: 5 }, 1)).not.toBeNull(); // not my own zone
    expect(fire(g, 'p1', { target: 'p0', x: 5, y: 5 }, 1)).toMatch(/turn/);
    expect(fire(g, 'p0', { target: 'p2', x: 0, y: 0 }, 1)).toBeNull();
    expect(g.players[2].marks[key(0, 0)]).toBe('hit');
    expect(g.turn).toBe('p0');
    expect(fire(g, 'p0', { target: 'p1', x: 5, y: 5 }, 2)).toBeNull();
    expect(g.turn).toBe('p1');
  });

  it('sunk fleets are skipped; last one standing wins', () => {
    const g = royale();
    let now = 1;
    for (const [x, y] of F.flatMap(shipCells)) expect(fire(g, 'p0', { target: 'p1', x, y }, now++)).toBeNull();
    expect(g.players[1].alive).toBe(false);
    fire(g, 'p0', { target: 'p2', x: 5, y: 5 }, now++); // miss
    expect(g.turn).toBe('p2');
    fire(g, 'p2', { target: 'p0', x: 5, y: 5 }, now++); // miss
    expect(g.turn).toBe('p0');
    for (const [x, y] of F.flatMap(shipCells)) fire(g, 'p0', { target: 'p2', x, y }, now++);
    expect(g.phase).toBe('finished');
    expect(g.players[0].place).toBe(1);
    expect(g.players[0].kills).toBe(2);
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
    const v = viewFor(royale(), 'p0');
    expect(v.players[0].ships).toHaveLength(3);
    expect(v.players[1].ships).toHaveLength(0);
  });
});

describe('leaving before the battle', () => {
  it('a player can leave during placement; too few players sends the room back to the lobby', () => {
    const g = createGame('ffa');
    for (const id of ['a', 'b', 'c']) addPlayer(g, id, id);
    start(g, 0);
    expect(g.phase).toBe('placing');
    removePlayer(g, 'c', 10);
    expect(g.phase).toBe('lobby');
    expect(g.players).toHaveLength(2);
    expect(g.deadline).toBe(10 + LOBBY_MS);
  });

  it('a duel goes back to waiting when the opponent leaves during placement', () => {
    const g = createGame('duel');
    addPlayer(g, 'a', 'a');
    addPlayer(g, 'b', 'b');
    start(g, 0);
    removePlayer(g, 'b', 5);
    expect(g.phase).toBe('lobby');
    expect(g.players.map((p) => p.id)).toEqual(['a']);
  });
});

describe('team duel (team battle royale)', () => {
  it('own zone each, fire at any enemy zone, never at a teammate, turns alternate teams', () => {
    const rng = seeded(31);
    const g = createGame('teams');
    expect(g.cfg.size).toBe(6);
    for (const id of ['a', 'b', 'c', 'd']) addPlayer(g, id, id);
    expect(g.players.map((p) => p.team)).toEqual([0, 1, 0, 1]);
    // Everyone places (and readies) their own fleet.
    expect(setFleet(g, 'c', randomFleet(g.cfg, rng))).toBeNull();
    expect(g.players[2].ships).toHaveLength(3);
    expect(g.players[0].ships).toBeNull();
    expect(g.players[0].ready).toBe(false);
    for (const id of ['a', 'b', 'd']) setFleet(g, id, randomFleet(g.cfg, rng));
    start(g, 0, () => 0);
    expect(g.phase).toBe('playing');
    expect(g.turn).toBe('a');
    const v = viewFor(g, 'c');
    expect(v.players[0].ships).toHaveLength(3); // teammate's zone is visible
    expect(v.players[1].ships).toHaveLength(0); // enemy's is not

    const water = (id: string, skip = 0) => {
      const p = g.players.find((q) => q.id === id)!;
      const taken = new Set(p.ships!.flatMap(shipCells).map(([x, y]) => key(x, y)));
      const free: Array<[number, number]> = [];
      for (let x = 0; x < 6; x++) for (let y = 0; y < 6; y++) if (!taken.has(key(x, y)) && !p.marks[key(x, y)]) free.push([x, y]);
      return free[skip];
    };
    expect(fire(g, 'a', { target: 'c', x: 0, y: 0 }, 1)).toBe("You can't shoot there");
    // a misses d's zone: turn goes round the table (b, c, d), alternating teams.
    const [mx, my] = water('d');
    expect(fire(g, 'a', { target: 'd', x: mx, y: my }, 1)).toBeNull();
    expect(g.players[3].marks[key(mx, my)]).toBe('miss');
    expect(g.turn).toBe('b');
    const [nx, ny] = water('c');
    fire(g, 'b', { target: 'c', x: nx, y: ny }, 2);
    expect(g.turn).toBe('c');
    // A hit shoots again.
    const [hx, hy] = shipCells(g.players[1].ships![0])[0];
    fire(g, 'c', { target: 'b', x: hx, y: hy }, 3);
    expect(g.turn).toBe('c');
  });

  it('a sunk player is out but the team fights on; last team afloat wins', () => {
    const rng = seeded(41);
    const g = createGame('teams');
    for (const id of ['a', 'b', 'c', 'd']) addPlayer(g, id, id);
    for (const id of ['a', 'b', 'c', 'd']) setFleet(g, id, randomFleet(g.cfg, rng));
    start(g, 0, () => 0);
    // a sinks all of b's ships (hits keep the turn).
    for (const [x, y] of g.players[1].ships!.flatMap(shipCells)) fire(g, 'a', { target: 'b', x, y }, 1);
    expect(g.players[1].alive).toBe(false);
    expect(g.phase).toBe('playing');
    expect(g.turn).toBe('a');
    for (const [x, y] of g.players[3].ships!.flatMap(shipCells)) fire(g, 'a', { target: 'd', x, y }, 2);
    expect(g.phase).toBe('finished');
    expect(g.winnerTeam).toBe(0);
  });

  it('players pick a team; start needs equal teams; turns still alternate', () => {
    const g = createGame('teams');
    for (const id of ['a', 'b', 'c', 'd']) addPlayer(g, id, id);
    expect(g.players.map((p) => p.team)).toEqual([0, 1, 0, 1]); // newcomers join the smaller team
    expect(chooseTeam(g, 'b', 0)).toBeNull(); // a, b, c blue; d red
    expect(chooseTeam(g, 'd', 0)).toBe('That team is full');
    expect(chooseTeam(g, 'a', 1, 'c')).toBe('You can only move yourself or a bot');
    expect(start(g, 0)).toBe('Teams must be the same size');
    addBot(g);
    expect(g.players[4].team).toBe(1);
    addBot(g);
    expect(g.players[5].team).toBe(1); // 3v3 now
    expect(chooseTeam(g, 'a', 0, 'bot-1')).toBe('That team is full');
    for (const p of g.players) if (!p.bot) setFleet(g, p.id, randomFleet(g.cfg, seeded(p.id.charCodeAt(0))));
    expect(start(g, 0, () => 0)).toBeNull();
    expect(g.phase).toBe('playing');
    expect(g.players.map((p) => p.team)).toEqual([0, 1, 0, 1, 0, 1]);
    expect(g.players.map((p) => p.id)).toEqual(['a', 'd', 'b', 'bot-1', 'c', 'bot-2']);
  });

  it('join timer balances uneven teams with bots', () => {
    const g = createGame('teams');
    for (const id of ['a', 'b', 'c']) addPlayer(g, id, id);
    chooseTeam(g, 'b', 0);
    armLobby(g, 0);
    tick(g, g.deadline, seeded(5));
    expect(g.phase).toBe('placing');
    expect(g.players.filter((p) => p.team === 1)).toHaveLength(3);
  });

  it('bots finish a team game', () => {
    const rng = seeded(41);
    const g = createGame('teams');
    addPlayer(g, 'h', 'Human');
    for (let i = 0; i < 5; i++) addBot(g, rng);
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

