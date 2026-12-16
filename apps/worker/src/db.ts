import { DESIGN_PRICE, type Game, INVITE_COINS, START_COINS, coinDelta, skinById } from '@battleship/shared';
import type { TgUser } from './auth';
import { displayName } from './auth';

const day = (t: number) => new Date(t).toISOString().slice(0, 10);

/**
 * Creates the user on first sight and remembers who invited them.
 * The inviter is credited later, in recordGame, once the newcomer finishes a game with real players.
 */
export async function ensureUser(db: D1Database, u: TgUser, ref?: number): Promise<void> {
  const referredBy = ref && ref !== u.id ? ref : null;
  await db
    .prepare('INSERT OR IGNORE INTO users (id, name, referred_by) VALUES (?1, ?2, ?3)')
    .bind(u.id, displayName(u), referredBy)
    .run();
}

/** Puts a design on. Returns false if it is unknown or not owned. */
export async function setSkin(db: D1Database, id: number, skin: string): Promise<boolean> {
  const s = skinById(skin);
  if (!s) return false;
  const r = await db
    .prepare(`UPDATE users SET skin = ?2 WHERE id = ?1 AND (?3 = 0 OR instr(owned, ',' || ?2 || ',') > 0)`)
    .bind(id, s.id, s.price)
    .run();
  return r.meta.changes > 0;
}

/** Buys a design for coins and puts it on. Returns the new balance, or an error. */
export async function buySkin(db: D1Database, id: number, skin: string): Promise<{ coins: number } | { error: string }> {
  const s = skinById(skin);
  if (!s || s.price === 0) return { error: 'unknown' };
  const r = await db
    .prepare(
      `UPDATE users SET coins = coins - ?3, owned = owned || ?2 || ',', skin = ?2
       WHERE id = ?1 AND coins >= ?3 AND instr(owned, ',' || ?2 || ',') = 0`,
    )
    .bind(id, s.id, DESIGN_PRICE)
    .run();
  if (!r.meta.changes) return { error: 'coins' };
  const u = await db.prepare('SELECT coins FROM users WHERE id = ?1').bind(id).first<{ coins: number }>();
  return { coins: u?.coins ?? 0 };
}

export async function getSkin(db: D1Database, id: number): Promise<string | undefined> {
  const r = await db.prepare('SELECT skin FROM users WHERE id = ?1').bind(id).first<{ skin: string | null }>();
  return r?.skin ?? undefined;
}

/** An inviter whose friend just finished their first real game. */
export interface Credit {
  inviter: number;
  friend: number;
  /** Inviter's friend count after this game. */
  referrals: number;
}

/** Records a finished game. Returns inviters credited by it (for "+3 coins" messages). */
export async function recordGame(
  db: D1Database,
  g: Game,
  chat?: { chatId: number; title?: string; public?: boolean },
): Promise<Credit[]> {
  const now = Date.now();
  // Games against bots only (practice, bot-filled lobbies) don't count: no farming wins for the leaderboard.
  const humans = g.players.filter((p) => !p.bot).length;
  if (humans < 2) {
    await db
      .prepare('INSERT INTO daily_stats (day, battles) VALUES (?1, 1) ON CONFLICT(day) DO UPDATE SET battles = battles + 1')
      .bind(day(now))
      .run();
    return [];
  }
  const today = day(now);
  const yesterday = day(now - 86_400_000);
  const stmts: D1PreparedStatement[] = [];
  // First real game of an invited player: credit their inviter. Runs before games are counted below.
  const ids = g.players.filter((p) => !p.bot).map((p) => Number(p.id)).filter(Number.isSafeInteger);
  const fresh = ids.length
    ? (
        await db
          .prepare(
            `SELECT id AS friend, referred_by AS inviter FROM users
             WHERE id IN (SELECT value FROM json_each(?1)) AND games = 0 AND referred_by IS NOT NULL`,
          )
          .bind(JSON.stringify(ids))
          .all<{ friend: number; inviter: number }>()
      ).results
    : [];
  if (fresh.length) {
    stmts.push(
      db
        .prepare(
          `WITH fresh AS (
             SELECT referred_by AS r FROM users
             WHERE id IN (SELECT value FROM json_each(?1)) AND games = 0 AND referred_by IS NOT NULL)
           UPDATE users SET
             referrals = referrals + (SELECT COUNT(*) FROM fresh WHERE r = users.id),
             coins = coins + ?2 * (SELECT COUNT(*) FROM fresh WHERE r = users.id)
           WHERE id IN (SELECT r FROM fresh)`,
        )
        .bind(JSON.stringify(ids), INVITE_COINS),
    );
  }
  for (const p of g.players) {
    if (p.bot) continue;
    const id = Number(p.id);
    if (!Number.isSafeInteger(id)) continue;
    const win = p.team === g.winnerTeam ? 1 : 0;
    const delta = coinDelta(g.mode, g.players.length, !!win);
    stmts.push(
      db
        .prepare(
          `INSERT INTO users (id, name, games, wins, shots, hits, streak, best_streak, last_day, coins)
           VALUES (?1, ?2, 1, ?3, ?4, ?5, 1, 1, ?6, MAX(0, ?9 + ?8))
           ON CONFLICT(id) DO UPDATE SET
             name = excluded.name,
             coins = MAX(0, coins + ?8),
             games = games + 1,
             wins = wins + excluded.wins,
             shots = shots + excluded.shots,
             hits = hits + excluded.hits,
             streak = CASE WHEN last_day = ?6 THEN streak WHEN last_day = ?7 THEN streak + 1 ELSE 1 END,
             best_streak = MAX(best_streak, CASE WHEN last_day = ?6 THEN streak WHEN last_day = ?7 THEN streak + 1 ELSE 1 END),
             last_day = ?6`,
        )
        .bind(id, p.name, win, p.shots, p.hits, today, yesterday, delta, START_COINS),
    );
    if (chat) {
      stmts.push(
        db
          .prepare(
            `INSERT INTO group_players (chat_id, user_id, wins, games) VALUES (?1, ?2, ?3, 1)
             ON CONFLICT(chat_id, user_id) DO UPDATE SET wins = wins + excluded.wins, games = games + 1`,
          )
          .bind(chat.chatId, id, win),
      );
    }
  }
  if (chat) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO groups (chat_id, title, games, public) VALUES (?1, ?2, 1, ?3)
           ON CONFLICT(chat_id) DO UPDATE SET games = games + 1, title = excluded.title, public = excluded.public`,
        )
        .bind(chat.chatId, chat.title ?? null, chat.public ? 1 : 0),
    );
  }
  if (stmts.length) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO daily_stats (day, battles) VALUES (?1, 1)
           ON CONFLICT(day) DO UPDATE SET battles = battles + 1`,
        )
        .bind(today),
    );
    await db.batch(stmts);
  }
  if (!fresh.length) return [];
  const counts = await db
    .prepare('SELECT id, referrals FROM users WHERE id IN (SELECT value FROM json_each(?1))')
    .bind(JSON.stringify(fresh.map((f) => f.inviter)))
    .all<{ id: number; referrals: number }>();
  const by = new Map(counts.results.map((r) => [r.id, r.referrals]));
  return fresh.map((f) => ({ ...f, referrals: by.get(f.inviter) ?? 0 }));
}

export interface Stats {
  id: number;
  name: string;
  games: number;
  wins: number;
  shots: number;
  hits: number;
  streak: number;
  best_streak: number;
  referrals: number;
  skin: string | null;
  coins: number;
  owned: string;
}

export async function getStats(db: D1Database, id: number): Promise<Stats | null> {
  return db.prepare('SELECT * FROM users WHERE id = ?1').bind(id).first<Stats>();
}

export async function topPlayers(db: D1Database, limit = 20) {
  const r = await db
    .prepare('SELECT id, name, wins, games, best_streak FROM users WHERE games > 0 ORDER BY wins DESC, games ASC LIMIT ?1')
    .bind(limit)
    .all<{ id: number; name: string; wins: number; games: number; best_streak: number }>();
  return r.results;
}

export async function topInGroup(db: D1Database, chatId: number, limit = 10) {
  const r = await db
    .prepare(
      `SELECT u.name, gp.wins, gp.games FROM group_players gp JOIN users u ON u.id = gp.user_id
       WHERE gp.chat_id = ?1 ORDER BY gp.wins DESC, gp.games ASC LIMIT ?2`,
    )
    .bind(chatId, limit)
    .all<{ name: string; wins: number; games: number }>();
  return r.results;
}

export async function topGroups(db: D1Database, limit = 20) {
  // Private groups stay anonymous on the global list.
  const r = await db
    .prepare('SELECT title, games, public FROM groups ORDER BY games DESC LIMIT ?1')
    .bind(limit)
    .all<{ title: string | null; games: number; public: number }>();
  return r.results.map((g) => ({ title: g.public ? (g.title ?? '') : null, games: g.games }));
}

export interface Profile {
  me: Stats | null;
  rank: number | null;
  community: { players: number; activeToday: number; battlesToday: number; battlesTotal: number };
}

/** Everything the home screen shows: own stats, global rank and community numbers. */
export async function getProfile(db: D1Database, id: number): Promise<Profile> {
  const today = day(Date.now());
  const [me, players, active, daily] = await db.batch([
    db.prepare('SELECT * FROM users WHERE id = ?1').bind(id),
    db.prepare('SELECT COUNT(*) AS n FROM users WHERE games > 0'),
    db.prepare('SELECT COUNT(*) AS n FROM users WHERE last_day = ?1').bind(today),
    db.prepare('SELECT COALESCE(SUM(CASE WHEN day = ?1 THEN battles END), 0) AS today, COALESCE(SUM(battles), 0) AS total FROM daily_stats').bind(today),
  ]);
  const stats = (me.results[0] as Stats | undefined) ?? null;
  let rank: number | null = null;
  if (stats && stats.games > 0) {
    const r = await db
      .prepare('SELECT COUNT(*) + 1 AS r FROM users WHERE wins > ?1 OR (wins = ?1 AND games < ?2)')
      .bind(stats.wins, stats.games)
      .first<{ r: number }>();
    rank = r?.r ?? null;
  }
  const d = daily.results[0] as { today: number; total: number };
  return {
    me: stats,
    rank,
    community: {
      players: (players.results[0] as { n: number }).n,
      activeToday: (active.results[0] as { n: number }).n,
      battlesToday: d.today,
      battlesTotal: d.total,
    },
  };
}

const STORY_TTL_MS = 2 * 86_400_000;
const STORY_MAX_BYTES = 1_500_000;

/** Stores a story picture; returns its id, or null if it isn't a JPEG of sane size. */
export async function saveStory(db: D1Database, userId: number, img: ArrayBuffer): Promise<string | null> {
  const b = new Uint8Array(img);
  if (b.length < 1000 || b.length > STORY_MAX_BYTES || b[0] !== 0xff || b[1] !== 0xd8 || b[2] !== 0xff) return null;
  const id = crypto.randomUUID().replace(/-/g, '');
  const now = Date.now();
  await db.batch([
    db.prepare('DELETE FROM stories WHERE created < ?1').bind(now - STORY_TTL_MS),
    // Keep each player's 2 newest, plus this one.
    db
      .prepare('DELETE FROM stories WHERE user_id = ?1 AND id NOT IN (SELECT id FROM stories WHERE user_id = ?1 ORDER BY created DESC LIMIT 2)')
      .bind(userId),
    db.prepare('INSERT INTO stories (id, user_id, img, created) VALUES (?1, ?2, ?3, ?4)').bind(id, userId, b, now),
  ]);
  return id;
}

export async function getStory(db: D1Database, id: string): Promise<ArrayBuffer | null> {
  const r = await db
    .prepare('SELECT img FROM stories WHERE id = ?1 AND created >= ?2')
    .bind(id, Date.now() - STORY_TTL_MS)
    .first<{ img: number[] | ArrayBuffer }>();
  if (!r) return null;
  return r.img instanceof ArrayBuffer ? r.img : new Uint8Array(r.img).buffer;
}
