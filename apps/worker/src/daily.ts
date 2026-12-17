import {
  type Mark,
  SEQ_LETTER,
  dailyFire,
  dailyFleet,
  dailyNumber,
  dailyShipsLeft,
  defaultNick,
  msToNextDaily,
  skinById,
} from '@battleship/shared';
import type { Env } from './env';

/** The day's seed: secret, so nobody can work out the fleet from the public app code. */
async function seedFor(env: Env, n: number): Promise<number> {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.WEBHOOK_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  const sig = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(`daily:${n}`));
  return new DataView(sig).getUint32(0);
}

interface Row {
  marks: string;
  seq: string;
  shots: number;
  done: number;
}

export interface DailyState {
  n: number;
  marks: Record<string, Mark>;
  seq: string;
  shots: number;
  done: boolean;
  shipsLeft: number;
  nextIn: number;
  /** Your ship design, for the Story card. */
  skin?: string;
  /** Only once you finished: today's best, your place and how many finished. */
  top?: Array<{ name: string; badge?: string; shots: number; me: boolean }>;
  rank?: number;
  finished?: number;
}

async function load(env: Env, n: number, uid: number): Promise<Row> {
  const r = await env.DB.prepare('SELECT marks, seq, shots, done FROM daily_plays WHERE day = ?1 AND user_id = ?2')
    .bind(n, uid)
    .first<Row>();
  return r ?? { marks: '{}', seq: '', shots: 0, done: 0 };
}

async function state(env: Env, n: number, uid: number, row: Row, now: number): Promise<DailyState> {
  const ships = dailyFleet(await seedFor(env, n));
  const marks = JSON.parse(row.marks) as Record<string, Mark>;
  const s: DailyState = {
    n,
    marks,
    seq: row.seq,
    shots: row.shots,
    done: !!row.done,
    shipsLeft: dailyShipsLeft(ships, marks),
    nextIn: msToNextDaily(now),
  };
  if (s.done) {
    const look = await env.DB.prepare('SELECT skin, referrals FROM users WHERE id = ?1').bind(uid).first<{ skin: string | null; referrals: number }>();
    const sk = skinById(look?.skin);
    if (sk && (look?.referrals ?? 0) >= sk.need) s.skin = sk.id;
    const [top, rank, total] = await Promise.all([
      dailyTop(env, n, uid, 10),
      env.DB.prepare(
        `SELECT COUNT(*) AS c FROM daily_plays WHERE day = ?1 AND done = 1 AND (shots < ?2 OR (shots = ?2 AND finished <
         (SELECT finished FROM daily_plays WHERE day = ?1 AND user_id = ?3)))`,
      )
        .bind(n, row.shots, uid)
        .first<{ c: number }>(),
      env.DB.prepare('SELECT COUNT(*) AS c FROM daily_plays WHERE day = ?1 AND done = 1').bind(n).first<{ c: number }>(),
    ]);
    s.top = top;
    s.rank = (rank?.c ?? 0) + 1;
    s.finished = total?.c ?? 0;
  }
  return s;
}

/** Today's best: fewest shots, then who finished first. Nicknames only, as on the global leaderboard. */
export async function dailyTop(env: Env, n: number, uid: number, limit = 20) {
  const r = await env.DB.prepare(
    `SELECT d.user_id, d.shots, u.nick, u.badge, u.referrals FROM daily_plays d LEFT JOIN users u ON u.id = d.user_id
     WHERE d.day = ?1 AND d.done = 1 ORDER BY d.shots, d.finished LIMIT ?2`,
  )
    .bind(n, limit)
    .all<{ user_id: number; shots: number; nick: string | null; badge: string | null; referrals: number | null }>();
  return r.results.map((row) => {
    const b = skinById(row.badge);
    return {
      name: row.nick ?? defaultNick(row.user_id),
      badge: b && (row.referrals ?? 0) >= b.need ? b.id : undefined,
      shots: row.shots,
      me: row.user_id === uid,
    };
  });
}

export async function getDaily(env: Env, uid: number, now = Date.now()): Promise<DailyState> {
  const n = dailyNumber(now);
  return state(env, n, uid, await load(env, n, uid), now);
}

/** One shot at today's fleet. Null if the cell was already shot, the battle is over, or a parallel shot won. */
export async function fireDaily(env: Env, uid: number, x: number, y: number, now = Date.now()): Promise<DailyState | null> {
  const n = dailyNumber(now);
  const row = await load(env, n, uid);
  if (row.done) return null;
  const ships = dailyFleet(await seedFor(env, n));
  const marks = JSON.parse(row.marks) as Record<string, Mark>;
  const shot = dailyFire(ships, marks, x, y);
  if (!shot) return null;
  const next: Row = { marks: JSON.stringify(marks), seq: row.seq + SEQ_LETTER[shot.result], shots: row.shots + 1, done: shot.done ? 1 : 0 };
  // Only applies on top of the state we read, so a double tap can't count twice.
  const r = await env.DB.prepare(
    `INSERT INTO daily_plays (day, user_id, marks, seq, shots, done, finished) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
     ON CONFLICT(day, user_id) DO UPDATE SET marks = ?3, seq = ?4, shots = ?5, done = ?6, finished = ?7
     WHERE daily_plays.shots = ?8 AND daily_plays.done = 0`,
  )
    .bind(n, uid, next.marks, next.seq, next.shots, next.done, shot.done ? now : null, row.shots)
    .run();
  if (!r.meta.changes) return null;
  return state(env, n, uid, next, now);
}
