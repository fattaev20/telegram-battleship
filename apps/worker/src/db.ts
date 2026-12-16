import type { Game } from '@battleship/shared';
import type { TgUser } from './auth';
import { displayName } from './auth';

const day = (t: number) => new Date(t).toISOString().slice(0, 10);

/** Creates the user on first sight. Credits the inviter once, when a new player arrives via their link. */
export async function ensureUser(db: D1Database, u: TgUser, ref?: number): Promise<void> {
  const referredBy = ref && ref !== u.id ? ref : null;
  const res = await db
    .prepare('INSERT OR IGNORE INTO users (id, name, referred_by) VALUES (?1, ?2, ?3)')
    .bind(u.id, displayName(u), referredBy)
    .run();
  if (res.meta.changes && referredBy) {
    await db.prepare('UPDATE users SET referrals = referrals + 1 WHERE id = ?1').bind(referredBy).run();
  }
}

export async function recordGame(db: D1Database, g: Game, chat?: { chatId: number; title?: string }): Promise<void> {
  const now = Date.now();
  const today = day(now);
  const yesterday = day(now - 86_400_000);
  const stmts: D1PreparedStatement[] = [];
  for (const p of g.players) {
    if (p.bot) continue;
    const id = Number(p.id);
    if (!Number.isSafeInteger(id)) continue;
    const win = p.team === g.winnerTeam ? 1 : 0;
    stmts.push(
      db
        .prepare(
          `INSERT INTO users (id, name, games, wins, shots, hits, streak, best_streak, last_day)
           VALUES (?1, ?2, 1, ?3, ?4, ?5, 1, 1, ?6)
           ON CONFLICT(id) DO UPDATE SET
             name = excluded.name,
             games = games + 1,
             wins = wins + excluded.wins,
             shots = shots + excluded.shots,
             hits = hits + excluded.hits,
             streak = CASE WHEN last_day = ?6 THEN streak WHEN last_day = ?7 THEN streak + 1 ELSE 1 END,
             best_streak = MAX(best_streak, CASE WHEN last_day = ?6 THEN streak WHEN last_day = ?7 THEN streak + 1 ELSE 1 END),
             last_day = ?6`,
        )
        .bind(id, p.name, win, p.shots, p.hits, today, yesterday),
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
          `INSERT INTO groups (chat_id, title, games) VALUES (?1, ?2, 1)
           ON CONFLICT(chat_id) DO UPDATE SET games = games + 1, title = excluded.title`,
        )
        .bind(chat.chatId, chat.title ?? null),
    );
  }
  if (stmts.length) await db.batch(stmts);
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
}

export async function getStats(db: D1Database, id: number): Promise<Stats | null> {
  return db.prepare('SELECT * FROM users WHERE id = ?1').bind(id).first<Stats>();
}

export async function topPlayers(db: D1Database, limit = 20) {
  const r = await db
    .prepare('SELECT id, name, wins, games, best_streak FROM users WHERE games > 0 ORDER BY wins DESC, games ASC LIMIT ?1')
    .bind(limit)
    .all();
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
  const r = await db.prepare('SELECT chat_id, title, games FROM groups ORDER BY games DESC LIMIT ?1').bind(limit).all();
  return r.results;
}
