import { describe, expect, it } from 'vitest';
import {
  addPlayer,
  answerRematch,
  proposeRematch,
  settleRematch,
  armLobby,
  EXTEND_MS,
  extendLobby,
  LOBBY_MS,
  advance,
  PLACE_MS,
  botTurn,
  configFor,
  createGame,
  fire,
  type Game,
  modeFromRoomId,
  newRoomId,
  randomFleet,
  resetForRematch,
  setFleet,
  shipCells,
  shouldAutoStart,
  start,
  timeout,
  validateFleet,
  viewFor,
} from '../src';

function seeded(seed: number) {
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

describe('fleet', () => {
  it('random fleets are always valid', () => {
    const rng = seeded(42);
    for (const mode of ['duel', 'ffa'] as const) {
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
    expect(g.turn).toBe('a');
    const b = g.players[1];
    // Miss first.
    const occupied = new Set(b.ships!.flatMap((s) => shipCells(s).map(([x, y]) => `${x},${y}`)));
    let miss: [number, number] | null = null;
    for (let x = 0; x < 10 && !miss; x++) for (let y = 0; y < 10 && !miss; y++) if (!occupied.has(`${x},${y}`)) miss = [x, y];
    expect(fire(g, 'a', { target: 'b', x: miss![0], y: miss![1] }, 1)).toBeNull();
    expect(g.turn).toBe('b');
    expect(fire(g, 'a', { target: 'b', x: 0, y: 0 }, 1)).toBe('Not your turn');
    g.turn = 'a';
    for (const s of b.ships!)
      for (const [x, y] of shipCells(s)) {
        if (b.marks[`${x},${y}`]) continue;
        expect(fire(g, 'a', { target: 'b', x, y }, 2)).toBeNull();
      }
    expect(g.phase).toBe('finished');
    expect(g.winnerTeam).toBe(g.players[0].team);
    expect(g.players[0].place).toBe(1);
  });

  it('bot plays a full game against itself', () => {
    const rng = seeded(7);
    const g = createGame('duel');
    addPlayer(g, 'a', 'A', true);
    addPlayer(g, 'b', 'B', true);
    for (const p of g.players) setFleet(g, p.id, randomFleet(g.cfg, rng));
    start(g, 0, rng);
    let n = 0;
    while (g.phase === 'playing' && n++ < 500) botTurn(g, n, rng);
    expect(g.phase).toBe('finished');
    // Hunt/target AI should beat 100 random shots comfortably.
    const winner = g.players.find((p) => p.place === 1)!;
    expect(winner.shots).toBeLessThan(80);
  });

  it('timeout auto-fires and forfeits after three idle turns', () => {
    const g = createGame('duel');
    ready(g, ['a', 'b']);
    start(g, 0, () => 0);
    const rng = seeded(9);
    let guard = 0;
    while (g.phase === 'playing' && guard++ < 50) {
      // b always acts, a never does
      if (g.turn === 'a') timeout(g, guard, rng);
      else g.turn = 'a';
    }
    expect(g.phase).toBe('finished');
  });
});

describe('placement timer', () => {
  it('waits for fleets, then auto-places for anyone not ready', () => {
    const g = createGame('duel');
    addPlayer(g, 'a', 'A');
    addPlayer(g, 'b', 'B');
    setFleet(g, 'a', randomFleet(g.cfg, seeded(2)));
    expect(shouldAutoStart(g)).toBe(true);
    start(g, 1000);
    expect(g.phase).toBe('placing');
    expect(g.deadline).toBe(1000 + PLACE_MS);
    timeout(g, 1000 + PLACE_MS, seeded(3));
    expect(g.phase).toBe('playing');
    expect(validateFleet(g.cfg, g.players[1].ships)).toBeNull();
  });

  it('starts as soon as the last fleet is ready', () => {
    const g = createGame('ffa');
    for (const id of ['a', 'b', 'c']) addPlayer(g, id, id);
    expect(start(g, 0)).toBeNull();
    expect(addPlayer(g, 'd', 'd')).toBe('Game already started');
    for (const p of g.players) setFleet(g, p.id, randomFleet(g.cfg, seeded(p.id.charCodeAt(0))));
    advance(g, 5);
    expect(g.phase).toBe('playing');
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
    timeout(g, g.deadline, seeded(4));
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

describe('free-for-all', () => {
  it('resolves simultaneous rounds and awards bonus shots for kills', () => {
    const rng = seeded(11);
    const g = createGame('ffa');
    ready(g, ['a', 'b', 'c'], rng);
    expect(start(g, 0, rng)).toBeNull();
    expect(g.turn).toBeNull();
    expect(fire(g, 'a', { target: 'a', x: 0, y: 0 }, 1)).toMatch(/own side/);
    expect(fire(g, 'a', { target: 'b', x: 0, y: 0 }, 1)).toBeNull();
    expect(fire(g, 'a', { target: 'b', x: 1, y: 0 }, 1)).toBe('No shots left this round');
    expect(g.round).toBe(1);
    fire(g, 'b', { target: 'c', x: 0, y: 0 }, 1);
    fire(g, 'c', { target: 'a', x: 0, y: 0 }, 1);
    expect(g.round).toBe(2);
    expect(g.events).toHaveLength(3);

    // a sinks all of c's ships within one big round to earn a bonus.
    const c = g.players[2];
    const [lastShip, ...others] = c.ships!;
    for (const [x, y] of others.flatMap(shipCells)) c.marks[`${x},${y}`] = 'sunk';
    const cells = shipCells(lastShip);
    const last = cells.pop()!;
    for (const [x, y] of cells) c.marks[`${x},${y}`] = 'hit';
    delete c.marks[`${last[0]},${last[1]}`];
    fire(g, 'a', { target: 'c', x: last[0], y: last[1] }, 2);
    timeout(g, 3, rng);
    expect(c.alive).toBe(false);
    expect(g.players[0].bonus).toBe(1);
    expect(g.players[0].kills).toBe(1);
  });

  it('views hide enemy ships until sunk', () => {
    const g = createGame('ffa');
    ready(g, ['a', 'b', 'c']);
    const v = viewFor(g, 'a');
    expect(v.players[0].ships).toHaveLength(4);
    expect(v.players[1].ships).toHaveLength(0);
  });

  it('a game with bots ends', () => {
    const rng = seeded(5);
    const g = createGame('ffa');
    addPlayer(g, 'h', 'Human');
    setFleet(g, 'h', randomFleet(g.cfg, rng));
    for (const id of ['b1', 'b2', 'b3']) {
      addPlayer(g, id, id, true);
      setFleet(g, id, randomFleet(g.cfg, rng));
    }
    start(g, 0, rng);
    let n = 0;
    while (g.phase === 'playing' && n++ < 300) timeout(g, n, rng);
    expect(g.phase).toBe('finished');
  });
});

describe('teams', () => {
  it('alternates teams and protects teammates', () => {
    const g = createGame('teams');
    ready(g, ['a', 'b', 'c', 'd']);
    expect(g.players.map((p) => p.team)).toEqual([0, 1, 0, 1]);
    start(g, 0);
    expect(fire(g, 'a', { target: 'c', x: 0, y: 0 }, 1)).toMatch(/own side/);
    const v = viewFor(g, 'a');
    expect(v.players[2].ships).toHaveLength(4); // ally visible
    expect(v.players[1].ships).toHaveLength(0);
  });

  it('rematch resets boards and keeps players', () => {
    const g = createGame('teams');
    ready(g, ['a', 'b', 'c', 'd']);
    start(g, 0);
    g.phase = 'finished';
    resetForRematch(g);
    expect(g.phase).toBe('lobby');
    expect(g.players).toHaveLength(4);
    expect(g.players.every((p) => !p.ready && !p.ships)).toBe(true);
  });
});

describe('rematch invites', () => {
  const finished = () => {
    const g = createGame('ffa');
    ready(g, ['a', 'b', 'c']);
    addPlayer(g, 'bot-1', 'Bot', true);
    g.players[3].ships = randomFleet(g.cfg, seeded(8));
    g.players[3].ready = true;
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
    settleRematch(g, true);
    expect(g.players.map((p) => p.id)).toEqual(['b', 'bot-1']);
    expect(g.host).toBe('b');
  });
});
