import { type Lang, modeName, t } from '@battleship/shared';
import { topInGroup } from './db';
import type { Env } from './env';
import { esc, tg } from './tg';

/** Upserts (or clears, with null) a room's line in its group's "live now" list. */
export async function setLive(db: D1Database, chatId: number, room: string, summary: string | null): Promise<void> {
  if (summary === null) {
    await db.prepare('DELETE FROM live_games WHERE room = ?1').bind(room).run();
    return;
  }
  await db
    .prepare(
      `INSERT INTO live_games (room, chat_id, summary, updated) VALUES (?1, ?2, ?3, unixepoch())
       ON CONFLICT(room) DO UPDATE SET summary = excluded.summary, updated = unixepoch()`,
    )
    .bind(room, chatId, summary)
    .run();
}

async function boardText(db: D1Database, chatId: number, title: string | undefined, L: Lang): Promise<string> {
  // Forget games that went quiet (abandoned lobbies etc.).
  await db.prepare('DELETE FROM live_games WHERE updated < unixepoch() - 1800').run();
  const live = await db
    .prepare('SELECT summary FROM live_games WHERE chat_id = ?1 ORDER BY updated DESC LIMIT 8')
    .bind(chatId)
    .all<{ summary: string }>();
  const top = await topInGroup(db, chatId, 10);
  const medals = ['🥇', '🥈', '🥉'];
  const liveText = live.results.length
    ? live.results.map((r) => r.summary).join('\n')
    : t(L, 'board_none');
  const topText = top.length
    ? top.map((r, i) => `${medals[i] ?? `${i + 1}.`} ${t(L, 'lb_row', { name: esc(r.name), w: r.wins, g: r.games })}`).join('\n')
    : t(L, 'board_nofinished');
  return `📊 <b>${esc(title ?? t(L, 'group'))} · Ship Arena</b>\n\n<b>${t(L, 'board_live')}</b>\n${liveText}\n\n<b>${t(L, 'board_lb')}</b>\n${topText}`;
}

const boardButtons = (L: Lang) => ({
  inline_keyboard: [
    [
      { text: modeName(L, 'ffa'), callback_data: 'new:ffa' },
      { text: modeName(L, 'duel'), callback_data: 'new:duel' },
      { text: modeName(L, 'teams'), callback_data: 'new:teams' },
    ],
  ],
});

/**
 * Keeps the group's pinned scoreboard message up to date.
 * With `repost`, always sends a fresh board (and pins it); otherwise edits the existing one, creating it if missing.
 */
export async function refreshBoard(env: Env, chatId: number, title?: string, repost = false, L: Lang = 'en'): Promise<void> {
  const row = await env.DB.prepare('SELECT board_msg FROM groups WHERE chat_id = ?1')
    .bind(chatId)
    .first<{ board_msg: number | null }>();
  const text = await boardText(env.DB, chatId, title, L);
  const body = { chat_id: chatId, text, parse_mode: 'HTML', reply_markup: boardButtons(L), link_preview_options: { is_disabled: true } };
  if (row?.board_msg && !repost) {
    const res = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/editMessageText`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...body, message_id: row.board_msg }),
    });
    const json = (await res.json()) as { ok: boolean; description?: string };
    if (json.ok || /not modified/.test(json.description ?? '')) return;
    if (!/not found|can't be edited/.test(json.description ?? '')) {
      console.warn('board edit', json.description);
      return;
    }
  }
  const sent = (await tg(env.BOT_TOKEN, 'sendMessage', body)) as { message_id: number } | undefined;
  if (!sent) return;
  await env.DB.prepare(
    `INSERT INTO groups (chat_id, title, board_msg) VALUES (?1, ?2, ?3)
     ON CONFLICT(chat_id) DO UPDATE SET board_msg = excluded.board_msg`,
  )
    .bind(chatId, title ?? null, sent.message_id)
    .run();
  // Pinning needs admin rights; silently skipped otherwise.
  await tg(env.BOT_TOKEN, 'pinChatMessage', { chat_id: chatId, message_id: sent.message_id, disable_notification: true });
}
