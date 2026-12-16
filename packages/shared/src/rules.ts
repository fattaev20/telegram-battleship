// Pure game engine shared by server and client.
//
// Modes
//  - duel:  classic 1v1. One shot per turn; a hit shoots again, a miss passes the turn.
//  - teams: "team duel". Same as a duel, but each side is a team sharing one fleet
//           (stored on the team captain) and teammates take turns firing.
//  - ffa:   "Battle Royale". Everyone's ships hide on one shared ocean. No turns:
//           fire any time, 2 s reload after a miss. Radar sudden death after 2 min,
//           hard stop at 3 min.

export type Mode = 'duel' | 'ffa' | 'teams';
export type Mark = 'miss' | 'hit' | 'sunk';
export type Phase = 'lobby' | 'placing' | 'playing' | 'finished';

/** Time everyone gets to arrange their fleet once the battle is called. */
export const PLACE_MS = 30_000;
/** Battle Royale fleets are placed for you; this is just a "get ready" window. */
export const ROYALE_PLACE_MS = 10_000;
/** Group lobbies (3+ players) wait this long for people to join, extendable. */
export const LOBBY_MS = 60_000;
export const EXTEND_MS = 30_000;
export const MAX_LOBBY_MS = 5 * 60_000;
export const REMATCH_MS = 30_000;
/** Delay before a bot takes its turn, so humans can follow. */
export const BOT_DELAY_MS = 900;

export const RELOAD_MS = 2_000;
export const SUDDEN_DEATH_MS = 120_000;
export const RADAR_EVERY_MS = 10_000;
export const ROYALE_MS = 180_000;
const BOT_RELOAD_MS = 2_600;

const BOT_NAMES = ['Admiral Byte', 'Captain Pixel', 'Sea Wolf', 'Iron Anchor', 'Storm Petrel', 'Old Kraken'];

export interface Ship {
  x: number;
  y: number;
  len: number;
  vertical: boolean;
}

export interface Config {
  size: number;
  fleet: number[];
  /** A fleet's own ships may not touch each other, not even diagonally. */
  noTouch: boolean;
  turnMs: number;
  minPlayers: number;
  maxPlayers: number;
}

export interface Player {
  id: string;
  name: string;
  team: number;
  bot: boolean;
  /** Duel: own fleet. Teams: only the captain holds the team fleet. Royale: own fleet on the shared ocean. */
  ships: Ship[] | null;
  ready: boolean;
  /** Shots received on this player's board (duel/teams captain). */
  marks: Record<string, Mark>;
  alive: boolean;
  shots: number;
  hits: number;
  kills: number;
  /** Consecutive turns timed out without acting. */
  idle: number;
  place?: number;
  /** Royale: can fire again at this time. */
  readyAt?: number;
  /** Royale: when the fleet went down (for ranking). */
  outAt?: number;
}

export interface Shot {
  /** Board owner (duel/teams). Ignored in Battle Royale. */
  target: string;
  x: number;
  y: number;
}

export interface ShotEvent extends Shot {
  by: string;
  result: Mark;
  eliminated: boolean;
  at?: number;
}

export interface Ocean {
  marks: Record<string, Mark>;
  /** Owner of every revealed cell (hit, sunk or radar). */
  owners: Record<string, string>;
  /** Cells revealed by sudden-death radar and not yet hit. */
  radar: string[];
  startedAt: number;
  nextRadar: number;
  endAt: number;
}

export interface Rematch {
  by: string;
  yes: string[];
  no: string[];
  deadline: number;
}

export interface Game {
  mode: Mode;
  cfg: Config;
  phase: Phase;
  host: string | null;
  players: Player[];
  /** Turn-based modes: who fires next. */
  turn: string | null;
  /** Teams: index (within the team) of the next shooter, per team. */
  nextShooter?: Record<number, number>;
  deadline: number;
  winnerTeam: number | null;
  events: ShotEvent[];
  ocean?: Ocean | null;
  rematch?: Rematch | null;
}

export type Rng = () => number;

export const MODE_LETTER: Record<Mode, string> = { duel: 'd', ffa: 'f', teams: 't' };
export const MODE_NAME: Record<Mode, string> = { duel: '⚔️ Duel', ffa: '💥 Battle Royale', teams: '🤝 Team duel' };

export function modeFromRoomId(id: string): Mode | null {
  const m = /^([dft])[A-Za-z0-9]{8}$/.exec(id);
  if (!m) return null;
  return m[1] === 'd' ? 'duel' : m[1] === 'f' ? 'ffa' : 'teams';
}

export function newRoomId(mode: Mode, rng: Rng = Math.random): string {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  let s = MODE_LETTER[mode];
  for (let i = 0; i < 8; i++) s += abc[Math.floor(rng() * abc.length)];
  return s;
}

const CLASSIC_FLEET = [5, 4, 3, 3, 2];

export function configFor(mode: Mode): Config {
  if (mode === 'duel') return { size: 10, fleet: CLASSIC_FLEET, noTouch: true, turnMs: 30_000, minPlayers: 2, maxPlayers: 2 };
  if (mode === 'teams') return { size: 10, fleet: CLASSIC_FLEET, noTouch: true, turnMs: 20_000, minPlayers: 4, maxPlayers: 6 };
  return { size: 10, fleet: [3, 2, 2], noTouch: true, turnMs: 0, minPlayers: 3, maxPlayers: 6 };
}

/** Battle Royale ocean grows with the number of fleets. */
export const royaleSize = (n: number) => (n <= 3 ? 10 : n === 4 ? 11 : 12);

export const key = (x: number, y: number) => `${x},${y}`;
const unkey = (k: string) => k.split(',').map(Number) as [number, number];

export function shipCells(s: Ship): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let i = 0; i < s.len; i++) out.push(s.vertical ? [s.x, s.y + i] : [s.x + i, s.y]);
  return out;
}

export function validateFleet(cfg: Config, ships: unknown, blocked?: Set<string>): string | null {
  if (!Array.isArray(ships)) return 'Fleet must be a list';
  if (ships.length !== cfg.fleet.length) return 'Wrong number of ships';
  const want = [...cfg.fleet].sort();
  const got = ships.map((s: Ship) => s?.len).sort();
  if (want.some((l, i) => l !== got[i])) return 'Wrong ship sizes';
  const occ = new Map<string, number>();
  for (let i = 0; i < ships.length; i++) {
    const s = ships[i] as Ship;
    if (![s.x, s.y, s.len].every(Number.isInteger) || typeof s.vertical !== 'boolean') return 'Bad ship';
    for (const [x, y] of shipCells(s)) {
      if (x < 0 || y < 0 || x >= cfg.size || y >= cfg.size) return 'Ship out of bounds';
      if (occ.has(key(x, y))) return 'Ships overlap';
      if (blocked?.has(key(x, y))) return 'Spot taken';
      occ.set(key(x, y), i);
    }
  }
  if (cfg.noTouch) {
    for (const [k, i] of occ) {
      const [x, y] = unkey(k);
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++) {
          const j = occ.get(key(x + dx, y + dy));
          if (j !== undefined && j !== i) return 'Ships touch';
        }
    }
  }
  return null;
}

/** Random valid fleet, optionally avoiding cells already used by other fleets. */
export function randomFleet(cfg: Config, rng: Rng = Math.random, blocked?: Set<string>): Ship[] {
  for (let attempt = 0; attempt < 2000; attempt++) {
    const ships: Ship[] = [];
    let ok = true;
    for (const len of [...cfg.fleet].sort((a, b) => b - a)) {
      let placed = false;
      for (let t = 0; t < 200 && !placed; t++) {
        const vertical = rng() < 0.5;
        const x = Math.floor(rng() * (vertical ? cfg.size : cfg.size - len + 1));
        const y = Math.floor(rng() * (vertical ? cfg.size - len + 1 : cfg.size));
        const cand = [...ships, { x, y, len, vertical }];
        if (validateFleet({ ...cfg, fleet: cand.map((s) => s.len) }, cand, blocked) === null) {
          ships.push({ x, y, len, vertical });
          placed = true;
        }
      }
      if (!placed) {
        ok = false;
        break;
      }
    }
    if (ok) return ships;
  }
  throw new Error('Could not place fleet');
}

// ---------- players & lobby ----------

export function createGame(mode: Mode): Game {
  return {
    mode,
    cfg: configFor(mode),
    phase: 'lobby',
    host: null,
    players: [],
    turn: null,
    deadline: 0,
    winnerTeam: null,
    events: [],
    ocean: null,
    rematch: null,
  };
}

export function getPlayer(g: Game, id: string): Player | undefined {
  return g.players.find((p) => p.id === id);
}

const teamFor = (g: Game, i: number) => (g.mode === 'teams' ? i % 2 : i);

export function addPlayer(g: Game, id: string, name: string, bot = false): string | null {
  if (getPlayer(g, id)) return null; // already in, reconnect
  if (g.phase !== 'lobby') return 'Game already started';
  if (g.players.length >= g.cfg.maxPlayers) return 'Room is full';
  g.players.push({
    id,
    name: name.slice(0, 32) || 'Player',
    team: teamFor(g, g.players.length),
    bot,
    ships: null,
    ready: false,
    marks: {},
    alive: true,
    shots: 0,
    hits: 0,
    kills: 0,
    idle: 0,
  });
  if (!g.host && !bot) g.host = id;
  if (bot) markBotReady(g, getPlayer(g, id)!);
  return null;
}

function markBotReady(g: Game, p: Player, rng: Rng = Math.random): void {
  if (g.mode === 'ffa') {
    p.ready = true; // fleet placed at battle start
    return;
  }
  if (g.mode === 'teams') {
    const cap = captainOf(g, p.team);
    if (cap === p && !p.ships) p.ships = randomFleet(g.cfg, rng);
    // A bot never holds up its team: it readies itself; the team fleet may still be edited by humans.
    p.ready = true;
    return;
  }
  p.ships = randomFleet(g.cfg, rng);
  p.ready = true;
}

export function addBot(g: Game, rng: Rng = Math.random): string | null {
  const n = g.players.filter((p) => p.bot).length;
  return addPlayer(g, `bot-${n + 1}`, `🤖 ${BOT_NAMES[n % BOT_NAMES.length]}`, true);
}

export const hasJoinTimer = (g: Game) => g.mode !== 'duel';

/** Starts the join countdown for group lobbies once the first player is in (or right away for chat lobby cards). */
export function armLobby(g: Game, now: number, force = false): void {
  if (g.phase === 'lobby' && hasJoinTimer(g) && !g.deadline && (force || g.players.length)) g.deadline = now + LOBBY_MS;
}

export function extendLobby(g: Game, now: number): string | null {
  if (g.phase !== 'lobby' || !hasJoinTimer(g)) return 'Nothing to extend';
  const next = Math.max(g.deadline, now) + EXTEND_MS;
  if (next - now > MAX_LOBBY_MS) return 'Join time is already at the maximum';
  g.deadline = next;
  return null;
}

/** Leaving before shots are fired never counts as a loss. */
export function removePlayer(g: Game, id: string): void {
  if (g.phase !== 'lobby') return;
  g.players = g.players.filter((p) => p.id !== id);
  g.players.forEach((p, i) => (p.team = teamFor(g, i)));
  if (g.mode === 'teams') {
    // Teams were reshuffled: start the fleets over.
    for (const p of g.players) {
      p.ships = null;
      p.ready = false;
    }
    for (const p of g.players) if (p.bot) markBotReady(g, p);
  }
  if (g.host === id) g.host = g.players.find((p) => !p.bot)?.id ?? null;
}

// ---------- teams ----------

export function teamMembers(g: Game, team: number): Player[] {
  return g.players.filter((p) => p.team === team);
}

/** The team fleet lives on the first member of each team. */
export function captainOf(g: Game, team: number): Player | undefined {
  return g.players.find((p) => p.team === team);
}

/** The player whose board holds this player's fleet. */
export function fleetHolder(g: Game, p: Player): Player {
  return g.mode === 'teams' ? (captainOf(g, p.team) ?? p) : p;
}

// ---------- placement ----------

export function setFleet(g: Game, id: string, ships: Ship[]): string | null {
  const p = getPlayer(g, id);
  if (!p) return 'Not in this game';
  if (g.mode === 'ffa') return 'Ships are placed for you in Battle Royale';
  if (g.phase !== 'lobby' && g.phase !== 'placing') return 'Game already started';
  const err = validateFleet(g.cfg, ships);
  if (err) return err;
  const clean = ships.map(({ x, y, len, vertical }) => ({ x, y, len, vertical }));
  if (g.mode === 'teams') {
    fleetHolder(g, p).ships = clean;
    for (const m of teamMembers(g, p.team)) m.ready = true;
  } else {
    p.ships = clean;
    p.ready = true;
  }
  return null;
}

export function setReady(g: Game, id: string, ready: boolean): string | null {
  const p = getPlayer(g, id);
  if (!p) return 'Not in this game';
  if (g.phase !== 'lobby' && g.phase !== 'placing') return 'Game already started';
  if (ready && !fleetHolder(g, p).ships && g.mode !== 'ffa') return 'Place your ships first';
  if (g.mode === 'teams') for (const m of teamMembers(g, p.team)) m.ready = ready || m.bot;
  else p.ready = ready;
  return null;
}

/** Battle Royale: move my fleet to a new random free spot on the ocean. */
export function shuffleRoyale(g: Game, id: string, rng: Rng = Math.random): string | null {
  const p = getPlayer(g, id);
  if (!p || g.mode !== 'ffa') return 'Not available';
  if (g.phase !== 'placing') return 'Ships can only be moved before the battle';
  p.ships = randomFleet(g.cfg, rng, occupied(g, p.id));
  return null;
}

function occupied(g: Game, except?: string): Set<string> {
  const s = new Set<string>();
  for (const p of g.players) if (p.id !== except) for (const sh of p.ships ?? []) for (const [x, y] of shipCells(sh)) s.add(key(x, y));
  return s;
}

export function canStart(g: Game): string | null {
  if (g.phase !== 'lobby') return 'Game already started';
  if (g.players.length < g.cfg.minPlayers) return `Need at least ${g.cfg.minPlayers} players`;
  if (g.mode === 'teams' && g.players.length % 2) return 'Teams need an even number of players';
  return null;
}

/** Duel calls the battle as soon as two players are in; group modes when the room is full. */
export function shouldAutoStart(g: Game): boolean {
  return canStart(g) === null && (g.mode === 'duel' || g.players.length === g.cfg.maxPlayers);
}

export const allReady = (g: Game) => g.players.every((p) => p.ready);

/** Calls the battle: placement window, then the fight. */
export function start(g: Game, now: number, rng: Rng = Math.random): string | null {
  const err = canStart(g);
  if (err) return err;
  g.phase = 'placing';
  if (g.mode === 'ffa') {
    const size = royaleSize(g.players.length);
    g.cfg = { ...g.cfg, size };
    for (const p of g.players) {
      p.ships = null;
      p.ready = p.bot;
    }
    for (const p of g.players) p.ships = randomFleet(g.cfg, rng, occupied(g, p.id));
    g.deadline = now + ROYALE_PLACE_MS;
  } else {
    if (g.mode === 'teams') {
      // Make sure a team that is all bots (or whose fleet left) still has a fleet.
      for (const t of [0, 1]) {
        const cap = captainOf(g, t);
        if (cap && !cap.ships && teamMembers(g, t).every((m) => m.bot)) cap.ships = randomFleet(g.cfg, rng);
      }
    }
    g.deadline = now + PLACE_MS;
  }
  advance(g, now, rng);
  return null;
}

/** Moves from placing to playing once every fleet is ready. */
export function advance(g: Game, now: number, rng: Rng = Math.random): void {
  if (g.phase === 'placing' && allReady(g)) beginBattle(g, now, rng);
}

function beginBattle(g: Game, now: number, rng: Rng): void {
  g.phase = 'playing';
  g.events = [];
  if (g.mode === 'ffa') {
    g.turn = null;
    g.ocean = {
      marks: {},
      owners: {},
      radar: [],
      startedAt: now,
      nextRadar: now + SUDDEN_DEATH_MS,
      endAt: now + ROYALE_MS,
    };
    for (const p of g.players) p.readyAt = p.bot ? now + BOT_RELOAD_MS * (0.5 + rng()) : now;
    g.deadline = g.ocean.endAt;
    return;
  }
  if (g.mode === 'teams') {
    g.nextShooter = { 0: 0, 1: 0 };
    const team = rng() < 0.5 ? 0 : 1;
    g.turn = teamMembers(g, team)[0].id;
    g.nextShooter[team] = 1;
  } else {
    g.turn = g.players[Math.floor(rng() * g.players.length)].id;
  }
  g.deadline = now + g.cfg.turnMs;
}

// ---------- turn-based firing (duel, teams) ----------

/** Boards this player may shoot at in turn-based modes. */
export function targetsOf(g: Game, p: Player): Player[] {
  if (g.mode === 'teams') {
    const cap = captainOf(g, 1 - p.team);
    return cap && cap.alive ? [cap] : [];
  }
  return g.players.filter((q) => q.alive && q.team !== p.team);
}

function sinkAround(g: Game, marks: Record<string, Mark>, cells: Array<[number, number]>): void {
  for (const [x, y] of cells) marks[key(x, y)] = 'sunk';
  if (!g.cfg.noTouch || g.mode === 'ffa') return; // on the shared ocean, neighbours may hold other fleets
  for (const [x, y] of cells)
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++) {
        const nx = x + dx,
          ny = y + dy;
        if (nx >= 0 && ny >= 0 && nx < g.cfg.size && ny < g.cfg.size && !marks[key(nx, ny)]) marks[key(nx, ny)] = 'miss';
      }
}

function nextOnTeam(g: Game, team: number): string {
  const members = teamMembers(g, team);
  const i = (g.nextShooter?.[team] ?? 0) % members.length;
  g.nextShooter = { ...(g.nextShooter ?? {}), [team]: i + 1 };
  return members[i].id;
}

function fireTurn(g: Game, by: Player, shot: Shot, now: number): string | null {
  if (g.turn !== by.id) return 'Not your turn';
  const target = targetsOf(g, by).find((t) => t.id === shot.target) ?? targetsOf(g, by)[0];
  if (!target) return 'Nothing to shoot at';
  if (!inBounds(g, shot)) return 'Off the board';
  const k = key(shot.x, shot.y);
  if (target.marks[k]) return 'Already shot there';
  by.idle = 0;
  by.shots++;
  const ship = target.ships!.find((s) => shipCells(s).some(([x, y]) => x === shot.x && y === shot.y));
  let ev: ShotEvent;
  if (!ship) {
    target.marks[k] = 'miss';
    ev = { target: target.id, x: shot.x, y: shot.y, by: by.id, result: 'miss', eliminated: false, at: now };
  } else {
    by.hits++;
    target.marks[k] = 'hit';
    const cells = shipCells(ship);
    let result: Mark = 'hit';
    let eliminated = false;
    if (cells.every(([x, y]) => target.marks[key(x, y)])) {
      sinkAround(g, target.marks, cells);
      result = 'sunk';
      eliminated = target.ships!.every((s) => shipCells(s).every(([x, y]) => target.marks[key(x, y)] === 'sunk'));
      if (eliminated) {
        by.kills++;
        for (const m of g.mode === 'teams' ? teamMembers(g, target.team) : [target]) m.alive = false;
      }
    }
    ev = { target: target.id, x: shot.x, y: shot.y, by: by.id, result, eliminated, at: now };
  }
  g.events = [ev];
  checkWinner(g, now);
  if (g.phase === 'playing') {
    if (ev.result === 'miss') {
      g.turn = g.mode === 'teams' ? nextOnTeam(g, 1 - by.team) : targetsOf(g, by)[0].id;
    }
    g.deadline = now + g.cfg.turnMs;
  }
  return null;
}

const inBounds = (g: Game, s: { x: number; y: number }) =>
  Number.isInteger(s.x) && Number.isInteger(s.y) && s.x >= 0 && s.y >= 0 && s.x < g.cfg.size && s.y < g.cfg.size;

// ---------- Battle Royale ----------

function shipOwnerAt(g: Game, x: number, y: number): { p: Player; ship: Ship } | null {
  for (const p of g.players)
    for (const ship of p.ships ?? []) if (shipCells(ship).some(([a, b]) => a === x && b === y)) return { p, ship };
  return null;
}

function fireRoyale(g: Game, by: Player, shot: Shot, now: number): string | null {
  const o = g.ocean!;
  if ((by.readyAt ?? 0) > now + 50) return 'Reloading…';
  if (!inBounds(g, shot)) return 'Off the board';
  const k = key(shot.x, shot.y);
  if (o.marks[k]) return 'Already shot there';
  const hit = shipOwnerAt(g, shot.x, shot.y);
  if (hit?.p.id === by.id) return "That's your own ship!";
  by.idle = 0;
  by.shots++;
  let ev: ShotEvent;
  if (!hit) {
    o.marks[k] = 'miss';
    by.readyAt = now + (by.bot ? BOT_RELOAD_MS : RELOAD_MS);
    ev = { target: '', x: shot.x, y: shot.y, by: by.id, result: 'miss', eliminated: false, at: now };
  } else {
    by.hits++;
    by.readyAt = by.bot ? now + BOT_RELOAD_MS / 2 : now; // a hit reloads instantly
    o.marks[k] = 'hit';
    o.owners[k] = hit.p.id;
    o.radar = o.radar.filter((r) => r !== k);
    const cells = shipCells(hit.ship);
    let result: Mark = 'hit';
    let eliminated = false;
    if (cells.every(([x, y]) => o.marks[key(x, y)])) {
      for (const [x, y] of cells) {
        o.marks[key(x, y)] = 'sunk';
        o.owners[key(x, y)] = hit.p.id;
      }
      result = 'sunk';
      eliminated = hit.p.ships!.every((s) => shipCells(s).every(([x, y]) => o.marks[key(x, y)] === 'sunk'));
      if (eliminated && hit.p.alive) {
        hit.p.alive = false;
        hit.p.outAt = now;
        by.kills++;
      }
    }
    ev = { target: hit.p.id, x: shot.x, y: shot.y, by: by.id, result, eliminated, at: now };
  }
  g.events = [...g.events, ev].slice(-8);
  checkWinner(g, now);
  return null;
}

/** Ship cells of this player not yet hit. */
export function cellsAfloat(g: Game, p: Player): Array<[number, number]> {
  const marks = g.mode === 'ffa' ? (g.ocean?.marks ?? {}) : fleetHolder(g, p).marks;
  return (fleetHolder(g, p).ships ?? []).flatMap(shipCells).filter(([x, y]) => !marks[key(x, y)]);
}

export function shipsAfloat(g: Game, p: Player): number {
  const holder = fleetHolder(g, p);
  const marks = g.mode === 'ffa' ? (g.ocean?.marks ?? {}) : holder.marks;
  return (holder.ships ?? []).filter((s) => !shipCells(s).every(([x, y]) => marks[key(x, y)] === 'sunk')).length;
}

function radarSweep(g: Game, rng: Rng): void {
  const o = g.ocean!;
  for (const p of g.players) {
    if (!p.alive) continue;
    const hidden = cellsAfloat(g, p).filter(([x, y]) => !o.radar.includes(key(x, y)));
    if (!hidden.length) continue;
    const [x, y] = hidden[Math.floor(rng() * hidden.length)];
    o.radar.push(key(x, y));
    o.owners[key(x, y)] = p.id;
  }
}

function endRoyale(g: Game, now: number): void {
  const best = [...g.players]
    .filter((p) => p.alive)
    .sort((a, b) => cellsAfloat(g, b).length - cellsAfloat(g, a).length || b.hits - a.hits)[0];
  for (const p of g.players) {
    if (p !== best && p.alive) {
      p.alive = false;
      p.outAt = now;
    }
  }
  checkWinner(g, now);
}

// ---------- shared ----------

function checkWinner(g: Game, now: number): void {
  const teams = new Set(g.players.filter((p) => p.alive).map((p) => p.team));
  if (teams.size > 1) return;
  g.phase = 'finished';
  g.winnerTeam = teams.size === 1 ? [...teams][0] : null;
  g.turn = null;
  g.deadline = 0;
  const sorted = [...g.players].sort(
    (a, b) =>
      Number(b.team === g.winnerTeam) - Number(a.team === g.winnerTeam) ||
      (b.outAt ?? now) - (a.outAt ?? now) ||
      b.kills - a.kills ||
      b.hits - a.hits,
  );
  sorted.forEach((p, i) => (p.place = i + 1));
}

/** Fire a shot. Returns an error string or null. */
export function fire(g: Game, byId: string, shot: Shot, now: number): string | null {
  if (g.phase !== 'playing') return 'Game is not running';
  const by = getPlayer(g, byId);
  if (!by || !by.alive) return 'You are out';
  return g.mode === 'ffa' ? fireRoyale(g, by, shot, now) : fireTurn(g, by, shot, now);
}

/**
 * Runs everything that happens by itself as time passes: join and placement timers,
 * bot moves, turn timeouts, radar, the Battle Royale clock and rematch expiry.
 * Returns true if anything changed.
 */
export function tick(g: Game, now: number, rng: Rng = Math.random): boolean {
  const due = g.deadline > 0 && now >= g.deadline - 250;
  switch (g.phase) {
    case 'lobby': {
      if (!due || !hasJoinTimer(g) || !g.players.some((p) => !p.bot)) return false;
      // Join time is up: fill empty seats up to the minimum (and an even count for teams) with bots, then go.
      while (g.players.length < g.cfg.minPlayers || (g.mode === 'teams' && g.players.length % 2)) {
        if (addBot(g, rng)) break;
      }
      start(g, now, rng);
      return true;
    }
    case 'placing': {
      if (!due) return false;
      // Time's up: anyone still arranging gets a random fleet.
      for (const p of g.players) {
        const holder = fleetHolder(g, p);
        if (!holder.ships) holder.ships = randomFleet(g.cfg, rng, g.mode === 'ffa' ? occupied(g, p.id) : undefined);
        p.ready = true;
      }
      advance(g, now, rng);
      return true;
    }
    case 'playing':
      return g.mode === 'ffa' ? tickRoyale(g, now, rng) : tickTurn(g, now, rng, due);
    case 'finished':
      if (g.rematch && now >= g.rematch.deadline - 250) return settleRematch(g, true);
      return false;
  }
}

function tickTurn(g: Game, now: number, rng: Rng, due: boolean): boolean {
  const p = getPlayer(g, g.turn!)!;
  if (p.bot) {
    const s = aiPickShot(g, p, rng);
    if (s) fireTurn(g, p, s, now);
    return true;
  }
  if (!due) return false;
  p.idle++;
  if (g.mode === 'duel' && p.idle >= 3) {
    // AFK three turns in a row: forfeit.
    p.alive = false;
    p.outAt = now;
    checkWinner(g, now);
    return true;
  }
  const s = aiPickShot(g, p, rng, true);
  if (s) {
    const idle = p.idle;
    fireTurn(g, p, s, now);
    p.idle = idle;
  }
  return true;
}

function tickRoyale(g: Game, now: number, rng: Rng): boolean {
  const o = g.ocean!;
  let changed = false;
  for (const p of g.players) {
    if (g.phase !== 'playing') break;
    if (!p.bot || !p.alive || (p.readyAt ?? 0) > now) continue;
    const s = aiPickShot(g, p, rng);
    if (s) fireRoyale(g, p, s, now);
    p.readyAt = Math.max(p.readyAt ?? 0, now + BOT_RELOAD_MS * (0.4 + rng() * 0.6));
    changed = true;
  }
  if (g.phase === 'playing' && now >= o.nextRadar - 50) {
    radarSweep(g, rng);
    o.nextRadar = now + RADAR_EVERY_MS;
    changed = true;
  }
  if (g.phase === 'playing' && now >= o.endAt - 50) {
    endRoyale(g, now);
    changed = true;
  }
  return changed;
}

/** When the room should next call tick(), or null if nothing is pending. */
export function nextWake(g: Game, now: number): number | null {
  switch (g.phase) {
    case 'lobby':
      return hasJoinTimer(g) && g.deadline ? g.deadline : null;
    case 'placing':
      return g.deadline;
    case 'playing': {
      if (g.mode !== 'ffa') return getPlayer(g, g.turn!)?.bot ? now + BOT_DELAY_MS : g.deadline;
      const o = g.ocean!;
      const bots = g.players.filter((p) => p.bot && p.alive).map((p) => Math.max(p.readyAt ?? now, now + 300));
      return Math.min(o.nextRadar, o.endAt, ...bots);
    }
    case 'finished':
      return g.rematch?.deadline ?? null;
  }
}

// ---------- AI ----------

export function aiPickShot(g: Game, me: Player, rng: Rng, dumb = false): Shot | null {
  if (g.mode === 'ffa') return aiRoyale(g, me, rng);
  const targets = targetsOf(g, me);
  if (!targets.length) return null;
  const t = targets[Math.floor(rng() * targets.length)];
  const free = (x: number, y: number) => x >= 0 && y >= 0 && x < g.cfg.size && y < g.cfg.size && !t.marks[key(x, y)];

  if (!dumb) {
    // Target mode: finish wounded ships first.
    const hits = Object.entries(t.marks)
      .filter(([, m]) => m === 'hit')
      .map(([k]) => unkey(k));
    const cands = huntAround(hits, free);
    if (cands.length) {
      const [x, y] = cands[Math.floor(rng() * cands.length)];
      return { target: t.id, x, y };
    }
  }
  const cells: Array<[number, number]> = [];
  const loose: Array<[number, number]> = [];
  for (let x = 0; x < g.cfg.size; x++)
    for (let y = 0; y < g.cfg.size; y++)
      if (free(x, y)) {
        loose.push([x, y]);
        if ((x + y) % 2 === 0) cells.push([x, y]);
      }
  const pool = !dumb && cells.length ? cells : loose;
  if (!pool.length) return null;
  const [x, y] = pool[Math.floor(rng() * pool.length)];
  return { target: t.id, x, y };
}

function huntAround(hits: Array<[number, number]>, free: (x: number, y: number) => boolean): Array<[number, number]> {
  const cands: Array<[number, number]> = [];
  for (const [x, y] of hits) {
    const horiz = hits.some(([a, b]) => b === y && Math.abs(a - x) === 1);
    const vert = hits.some(([a, b]) => a === x && Math.abs(b - y) === 1);
    const dirs: Array<[number, number]> = [];
    if (!vert) dirs.push([1, 0], [-1, 0]);
    if (!horiz) dirs.push([0, 1], [0, -1]);
    for (const [dx, dy] of dirs) if (free(x + dx, y + dy)) cands.push([x + dx, y + dy]);
  }
  return cands;
}

function aiRoyale(g: Game, me: Player, rng: Rng): Shot | null {
  const o = g.ocean!;
  const mine = new Set((me.ships ?? []).flatMap(shipCells).map(([x, y]) => key(x, y)));
  const free = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < g.cfg.size && y < g.cfg.size && !o.marks[key(x, y)] && !mine.has(key(x, y));
  // Radar contacts first, then wounded ships, then random water.
  const radar = o.radar.map(unkey).filter(([x, y]) => free(x, y));
  if (radar.length && rng() < 0.7) {
    const [x, y] = radar[Math.floor(rng() * radar.length)];
    return { target: '', x, y };
  }
  const hits = Object.entries(o.marks)
    .filter(([, m]) => m === 'hit')
    .map(([k]) => unkey(k));
  const near = huntAround(hits, free);
  if (near.length && rng() < 0.8) {
    const [x, y] = near[Math.floor(rng() * near.length)];
    return { target: '', x, y };
  }
  const pool: Array<[number, number]> = [];
  for (let x = 0; x < g.cfg.size; x++) for (let y = 0; y < g.cfg.size; y++) if (free(x, y)) pool.push([x, y]);
  if (!pool.length) return null;
  const [x, y] = pool[Math.floor(rng() * pool.length)];
  return { target: '', x, y };
}

// ---------- rematch ----------

export function resetForRematch(g: Game, keep?: string[]): void {
  const fresh = createGame(g.mode);
  const players = g.players.filter((p) => !keep || keep.includes(p.id));
  fresh.players = players.map((p, i) => ({
    ...p,
    team: teamFor(g, i),
    ships: null,
    ready: false,
    marks: {},
    alive: true,
    shots: 0,
    hits: 0,
    kills: 0,
    idle: 0,
    place: undefined,
    readyAt: undefined,
    outAt: undefined,
  }));
  fresh.host = players.some((p) => p.id === g.host) ? g.host : (players.find((p) => !p.bot)?.id ?? null);
  Object.assign(g, fresh);
  for (const p of g.players) if (p.bot) markBotReady(g, p);
}

const humans = (g: Game) => g.players.filter((p) => !p.bot);

/** Proposing (or accepting) a rematch. Bots always accept. */
export function proposeRematch(g: Game, id: string, now: number): string | null {
  if (g.phase !== 'finished') return 'The game is not over yet';
  if (!getPlayer(g, id)) return 'You were not in this game';
  if (g.rematch) return answerRematch(g, id, true);
  g.rematch = { by: id, yes: [id, ...g.players.filter((p) => p.bot).map((p) => p.id)], no: [], deadline: now + REMATCH_MS };
  settleRematch(g);
  return null;
}

export function answerRematch(g: Game, id: string, yes: boolean): string | null {
  const r = g.rematch;
  if (g.phase !== 'finished' || !r) return 'No rematch to answer';
  if (!getPlayer(g, id)) return 'You were not in this game';
  r.yes = r.yes.filter((x) => x !== id);
  r.no = r.no.filter((x) => x !== id);
  (yes ? r.yes : r.no).push(id);
  settleRematch(g);
  return null;
}

/** Once every human has answered (or time is up), start a fresh lobby with only those who said yes. */
export function settleRematch(g: Game, force = false): boolean {
  const r = g.rematch;
  if (!r) return false;
  const answered = humans(g).every((p) => r.yes.includes(p.id) || r.no.includes(p.id));
  if (!answered && !force) return false;
  const keep = r.yes;
  g.rematch = null;
  if (!humans(g).some((p) => keep.includes(p.id))) return true; // everyone declined
  resetForRematch(g, keep);
  return true;
}
