// Pure, deterministic-given-rng game engine shared by server and client.

export type Mode = 'duel' | 'ffa' | 'teams';
export type Mark = 'miss' | 'hit' | 'sunk';
export type Phase = 'lobby' | 'placing' | 'playing' | 'finished';

/** Time everyone gets to arrange their fleet once the battle is called. */
export const PLACE_MS = 30_000;
/** Group lobbies (3+ players) wait this long for people to join, extendable. */
export const LOBBY_MS = 60_000;
export const EXTEND_MS = 30_000;
export const MAX_LOBBY_MS = 5 * 60_000;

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
  /** Ships may not touch each other, not even diagonally. */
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
  ships: Ship[] | null;
  ready: boolean;
  marks: Record<string, Mark>;
  alive: boolean;
  shots: number;
  hits: number;
  kills: number;
  /** Extra shots for the next round (simultaneous modes). */
  bonus: number;
  /** Consecutive turns timed out without acting. */
  idle: number;
  place?: number;
}

export interface Shot {
  target: string;
  x: number;
  y: number;
}

export interface ShotEvent extends Shot {
  by: string;
  result: Mark;
  eliminated: boolean;
}

export interface Game {
  mode: Mode;
  cfg: Config;
  phase: Phase;
  host: string | null;
  players: Player[];
  /** Duel: whose turn it is. */
  turn: string | null;
  round: number;
  /** Simultaneous modes: shots queued for the current round. */
  pending: Record<string, Shot[]>;
  deadline: number;
  winnerTeam: number | null;
  events: ShotEvent[];
  /** Open rematch invite after a finished game. */
  rematch?: Rematch | null;
}

export interface Rematch {
  by: string;
  yes: string[];
  no: string[];
  deadline: number;
}

export const REMATCH_MS = 30_000;

export type Rng = () => number;

export const MODE_LETTER: Record<Mode, string> = { duel: 'd', ffa: 'f', teams: 't' };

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

export function configFor(mode: Mode): Config {
  if (mode === 'duel') {
    return { size: 10, fleet: [5, 4, 3, 3, 2], noTouch: true, turnMs: 30_000, minPlayers: 2, maxPlayers: 2 };
  }
  return {
    size: 8,
    fleet: [4, 3, 3, 2],
    noTouch: true,
    turnMs: 15_000,
    minPlayers: mode === 'ffa' ? 3 : 4,
    maxPlayers: 6,
  };
}

export const key = (x: number, y: number) => `${x},${y}`;

export function shipCells(s: Ship): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let i = 0; i < s.len; i++) out.push(s.vertical ? [s.x, s.y + i] : [s.x + i, s.y]);
  return out;
}

export function validateFleet(cfg: Config, ships: unknown): string | null {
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
      occ.set(key(x, y), i);
    }
  }
  if (cfg.noTouch) {
    for (const [k, i] of occ) {
      const [x, y] = k.split(',').map(Number);
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++) {
          const j = occ.get(key(x + dx, y + dy));
          if (j !== undefined && j !== i) return 'Ships touch';
        }
    }
  }
  return null;
}

export function randomFleet(cfg: Config, rng: Rng = Math.random): Ship[] {
  for (let attempt = 0; attempt < 1000; attempt++) {
    const ships: Ship[] = [];
    let ok = true;
    for (const len of [...cfg.fleet].sort((a, b) => b - a)) {
      let placed = false;
      for (let t = 0; t < 200 && !placed; t++) {
        const vertical = rng() < 0.5;
        const x = Math.floor(rng() * (vertical ? cfg.size : cfg.size - len + 1));
        const y = Math.floor(rng() * (vertical ? cfg.size - len + 1 : cfg.size));
        const cand = [...ships, { x, y, len, vertical }];
        if (fleetPartialOk(cfg, cand)) {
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

function fleetPartialOk(cfg: Config, ships: Ship[]): boolean {
  return validateFleet({ ...cfg, fleet: ships.map((s) => s.len) }, ships) === null;
}

// ---------- game lifecycle ----------

export function createGame(mode: Mode): Game {
  return {
    mode,
    cfg: configFor(mode),
    phase: 'lobby',
    host: null,
    players: [],
    turn: null,
    round: 0,
    pending: {},
    deadline: 0,
    winnerTeam: null,
    events: [],
  };
}

export const simultaneous = (g: Game) => g.mode !== 'duel';

export function getPlayer(g: Game, id: string): Player | undefined {
  return g.players.find((p) => p.id === id);
}

export function addPlayer(g: Game, id: string, name: string, bot = false): string | null {
  if (getPlayer(g, id)) return null; // already in, reconnect
  if (g.phase !== 'lobby') return 'Game already started';
  if (g.players.length >= g.cfg.maxPlayers) return 'Room is full';
  const n = g.players.length;
  g.players.push({
    id,
    name: name.slice(0, 32) || 'Player',
    team: g.mode === 'teams' ? n % 2 : n,
    bot,
    ships: null,
    ready: false,
    marks: {},
    alive: true,
    shots: 0,
    hits: 0,
    kills: 0,
    bonus: 0,
    idle: 0,
  });
  if (!g.host && !bot) g.host = id;
  return null;
}

export function addBot(g: Game, rng: Rng = Math.random): string | null {
  const n = g.players.filter((p) => p.bot).length;
  const id = `bot-${n + 1}`;
  const err = addPlayer(g, id, `🤖 ${BOT_NAMES[n % BOT_NAMES.length]}`, true);
  if (!err) setFleet(g, id, randomFleet(g.cfg, rng));
  return err;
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
  g.players.forEach((p, i) => (p.team = g.mode === 'teams' ? i % 2 : i));
  if (g.host === id) g.host = g.players.find((p) => !p.bot)?.id ?? null;
}

export function setFleet(g: Game, id: string, ships: Ship[]): string | null {
  const p = getPlayer(g, id);
  if (!p) return 'Not in this game';
  if (g.phase !== 'lobby' && g.phase !== 'placing') return 'Game already started';
  const err = validateFleet(g.cfg, ships);
  if (err) return err;
  p.ships = ships.map(({ x, y, len, vertical }) => ({ x, y, len, vertical }));
  p.ready = true;
  return null;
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

/** Calls the battle: everyone gets PLACE_MS to finish their fleet. Starts at once if all are ready. */
export function start(g: Game, now: number, rng: Rng = Math.random): string | null {
  const err = canStart(g);
  if (err) return err;
  g.phase = 'placing';
  g.deadline = now + PLACE_MS;
  advance(g, now, rng);
  return null;
}

/** Moves from placing to playing once every fleet is ready. */
export function advance(g: Game, now: number, rng: Rng = Math.random): void {
  if (g.phase === 'placing' && allReady(g)) beginBattle(g, now, rng);
}

function beginBattle(g: Game, now: number, rng: Rng): void {
  g.phase = 'playing';
  g.round = 1;
  g.pending = {};
  g.events = [];
  g.turn = simultaneous(g) ? null : g.players[Math.floor(rng() * g.players.length)].id;
  g.deadline = now + g.cfg.turnMs;
}

export function enemiesOf(g: Game, p: Player): Player[] {
  return g.players.filter((q) => q.alive && q.team !== p.team);
}

function applyShot(g: Game, by: Player, shot: Shot): ShotEvent {
  const target = getPlayer(g, shot.target)!;
  const k = key(shot.x, shot.y);
  const existing = target.marks[k];
  by.shots++;
  if (existing) {
    // Same cell hit twice in one simultaneous round: share the credit, no double damage.
    if (existing !== 'miss') by.hits++;
    return { ...shot, by: by.id, result: existing, eliminated: false };
  }
  const ship = target.ships!.find((s) => shipCells(s).some(([x, y]) => x === shot.x && y === shot.y));
  if (!ship) {
    target.marks[k] = 'miss';
    return { ...shot, by: by.id, result: 'miss', eliminated: false };
  }
  by.hits++;
  target.marks[k] = 'hit';
  const cells = shipCells(ship);
  if (!cells.every(([x, y]) => target.marks[key(x, y)])) {
    return { ...shot, by: by.id, result: 'hit', eliminated: false };
  }
  for (const [x, y] of cells) target.marks[key(x, y)] = 'sunk';
  if (g.cfg.noTouch) {
    for (const [x, y] of cells)
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++) {
          const nx = x + dx,
            ny = y + dy;
          if (nx >= 0 && ny >= 0 && nx < g.cfg.size && ny < g.cfg.size && !target.marks[key(nx, ny)])
            target.marks[key(nx, ny)] = 'miss';
        }
  }
  const dead = target.ships!.every((s) => shipCells(s).every(([x, y]) => target.marks[key(x, y)] === 'sunk'));
  if (dead && target.alive) {
    target.alive = false;
    by.kills++;
    by.bonus++;
  }
  return { ...shot, by: by.id, result: 'sunk', eliminated: dead };
}

function validShot(g: Game, by: Player, s: Shot): string | null {
  const t = getPlayer(g, s.target);
  if (!t || !t.alive) return 'Pick a living opponent';
  if (t.team === by.team) return "Can't shoot your own side";
  if (!Number.isInteger(s.x) || !Number.isInteger(s.y) || s.x < 0 || s.y < 0 || s.x >= g.cfg.size || s.y >= g.cfg.size)
    return 'Off the board';
  if (t.marks[key(s.x, s.y)]) return 'Already shot there';
  return null;
}

function checkWinner(g: Game): void {
  const teams = new Set(g.players.filter((p) => p.alive).map((p) => p.team));
  if (teams.size <= 1) {
    g.phase = 'finished';
    g.winnerTeam = teams.size === 1 ? [...teams][0] : null;
    g.turn = null;
    rankPlayers(g);
  }
}

function rankPlayers(g: Game): void {
  // Winners first, then by kills and accuracy.
  const sorted = [...g.players].sort(
    (a, b) =>
      Number(b.team === g.winnerTeam) - Number(a.team === g.winnerTeam) ||
      Number(b.alive) - Number(a.alive) ||
      b.kills - a.kills ||
      b.hits - a.hits,
  );
  sorted.forEach((p, i) => (p.place = i + 1));
}

export function shotsAllowed(p: Player): number {
  return 1 + p.bonus;
}

/** Fire (duel) or queue a shot (simultaneous). Returns an error string or null. */
export function fire(g: Game, byId: string, shot: Shot, now: number, rng: Rng = Math.random): string | null {
  if (g.phase !== 'playing') return 'Game is not running';
  const by = getPlayer(g, byId);
  if (!by || !by.alive) return 'You are out';
  if (!simultaneous(g) && g.turn !== byId) return 'Not your turn';
  const err = validShot(g, by, shot);
  if (err) return err;
  by.idle = 0;
  if (!simultaneous(g)) {
    const ev = applyShot(g, by, shot);
    g.events = [ev];
    checkWinner(g);
    if (g.phase === 'playing') {
      if (ev.result === 'miss') g.turn = enemiesOf(g, by)[0].id;
      g.deadline = now + g.cfg.turnMs;
    }
    return null;
  }
  const queue = (g.pending[byId] ??= []);
  if (queue.length >= shotsAllowed(by)) return 'No shots left this round';
  if (queue.some((s) => s.target === shot.target && s.x === shot.x && s.y === shot.y)) return 'Already queued';
  queue.push({ target: shot.target, x: shot.x, y: shot.y });
  if (roundComplete(g)) resolveRound(g, now, rng);
  return null;
}

function roundComplete(g: Game): boolean {
  return g.players
    .filter((p) => p.alive && !p.bot)
    .every((p) => (g.pending[p.id]?.length ?? 0) >= shotsAllowed(p));
}

export function resolveRound(g: Game, now: number, rng: Rng = Math.random): void {
  const shooters = g.players.filter((p) => p.alive);
  // Bots decide on the board as it stood at the start of the round.
  for (const p of shooters) {
    if (!p.bot) continue;
    const q: Shot[] = [];
    for (let i = 0; i < shotsAllowed(p); i++) {
      const s = aiPickShot(g, p, rng, q);
      if (s) q.push(s);
    }
    g.pending[p.id] = q;
  }
  const events: ShotEvent[] = [];
  for (const p of shooters) {
    const q = g.pending[p.id] ?? [];
    if (!q.length && !p.bot) p.idle++;
    p.bonus = 0;
    for (const s of q) events.push(applyShot(g, p, s));
  }
  // Three silent rounds in a row: forfeit.
  for (const p of shooters) if (p.idle >= 3) p.alive = false;
  g.events = events;
  g.pending = {};
  g.round++;
  checkWinner(g);
  if (g.phase === 'playing') g.deadline = now + g.cfg.turnMs;
}

/** Called when the turn timer runs out. */
export function timeout(g: Game, now: number, rng: Rng = Math.random): void {
  if (g.phase === 'lobby') {
    // Join time is up: fill empty seats up to the minimum (and an even count for teams) with bots, then go.
    if (!hasJoinTimer(g) || !g.players.some((p) => !p.bot)) return;
    while (g.players.length < g.cfg.minPlayers || (g.mode === 'teams' && g.players.length % 2)) {
      if (addBot(g, rng)) break;
    }
    start(g, now, rng);
    return;
  }
  if (g.phase === 'placing') {
    // Time's up: anyone still arranging gets a random fleet.
    for (const p of g.players) {
      if (p.ready) continue;
      p.ships = randomFleet(g.cfg, rng);
      p.ready = true;
    }
    advance(g, now, rng);
    return;
  }
  if (g.phase !== 'playing') return;
  if (simultaneous(g)) {
    resolveRound(g, now, rng);
    return;
  }
  const p = getPlayer(g, g.turn!)!;
  p.idle++;
  if (p.idle >= 3) {
    // AFK three turns in a row: forfeit.
    p.alive = false;
    checkWinner(g);
    return;
  }
  const s = aiPickShot(g, p, rng, [], true);
  if (s) {
    const idle = p.idle;
    fire(g, p.id, s, now, rng);
    p.idle = idle;
  }
}

/** Bot move for a duel when it's the bot's turn. */
export function botTurn(g: Game, now: number, rng: Rng = Math.random): boolean {
  if (g.phase !== 'playing' || simultaneous(g)) return false;
  const p = getPlayer(g, g.turn!);
  if (!p?.bot) return false;
  const s = aiPickShot(g, p, rng, []);
  if (!s) return false;
  fire(g, p.id, s, now, rng);
  return true;
}

// ---------- AI ----------

export function aiPickShot(g: Game, me: Player, rng: Rng, already: Shot[], dumb = false): Shot | null {
  const enemies = enemiesOf(g, me);
  if (!enemies.length) return null;
  const taken = (t: Player, x: number, y: number) =>
    !!t.marks[key(x, y)] || already.some((s) => s.target === t.id && s.x === x && s.y === y);
  const free = (t: Player, x: number, y: number) =>
    x >= 0 && y >= 0 && x < g.cfg.size && y < g.cfg.size && !taken(t, x, y);

  if (!dumb) {
    // Target mode: finish wounded ships first.
    for (const t of enemies) {
      const hits = Object.entries(t.marks)
        .filter(([, m]) => m === 'hit')
        .map(([k]) => k.split(',').map(Number) as [number, number]);
      if (!hits.length) continue;
      const cands: Array<[number, number]> = [];
      for (const [x, y] of hits) {
        const horiz = hits.some(([a, b]) => b === y && Math.abs(a - x) === 1);
        const vert = hits.some(([a, b]) => a === x && Math.abs(b - y) === 1);
        const dirs: Array<[number, number]> = [];
        if (!vert) dirs.push([1, 0], [-1, 0]);
        if (!horiz) dirs.push([0, 1], [0, -1]);
        for (const [dx, dy] of dirs) if (free(t, x + dx, y + dy)) cands.push([x + dx, y + dy]);
      }
      if (cands.length) {
        const [x, y] = cands[Math.floor(rng() * cands.length)];
        return { target: t.id, x, y };
      }
    }
  }
  // Hunt mode: prefer the weakest enemy, checkerboard parity.
  const t = dumb
    ? enemies[Math.floor(rng() * enemies.length)]
    : [...enemies].sort((a, b) => Object.keys(b.marks).length - Object.keys(a.marks).length)[0];
  const cells: Array<[number, number]> = [];
  const loose: Array<[number, number]> = [];
  for (let x = 0; x < g.cfg.size; x++)
    for (let y = 0; y < g.cfg.size; y++)
      if (free(t, x, y)) {
        loose.push([x, y]);
        if ((x + y) % 2 === 0) cells.push([x, y]);
      }
  const pool = !dumb && cells.length ? cells : loose;
  if (!pool.length) return null;
  const [x, y] = pool[Math.floor(rng() * pool.length)];
  return { target: t.id, x, y };
}

// ---------- rematch ----------

export function resetForRematch(g: Game, keep?: string[]): void {
  const fresh = createGame(g.mode);
  const players = g.players.filter((p) => !keep || keep.includes(p.id));
  fresh.players = players.map((p, i) => ({
    ...p,
    team: g.mode === 'teams' ? i % 2 : i,
    ships: null,
    ready: false,
    marks: {},
    alive: true,
    shots: 0,
    hits: 0,
    kills: 0,
    bonus: 0,
    idle: 0,
    place: undefined,
  }));
  fresh.host = players.some((p) => p.id === g.host) ? g.host : (players.find((p) => !p.bot)?.id ?? null);
  Object.assign(g, fresh);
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
