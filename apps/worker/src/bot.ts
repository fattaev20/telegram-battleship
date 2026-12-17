import { Bot, type Context, InlineKeyboard } from 'grammy';
import type { InlineQueryResultArticle } from 'grammy/types';
import { dailyGrid, type Lang, LANGS, langOf, type Mode, modeName, newRoomId, t } from '@battleship/shared';
import { refreshBoard } from './board';
import { getProfile, topInGroup, topPlayers } from './db';
import { appLink, type Env, roomPayload } from './env';
import { welcome } from './referral';
import { esc } from './tg';

const modeInfo = (L: Lang, mode: Mode) => ({ title: modeName(L, mode), blurb: t(L, `blurb_${mode}`) });
const langCtx = (ctx: Context): Lang => langOf(ctx.from?.language_code);

/** Users already saved by this isolate, so busy chats don't write on every update. */
const seen = new Set<number>();

export function makeBot(env: Env): Bot {
  const bot = new Bot(env.BOT_TOKEN);

  // Anyone who talks to the bot in any way (start, group command, inline, button) counts as a player.
  bot.use(async (ctx, next) => {
    const u = ctx.from;
    // /start is left to its handler, which also credits the friend whose link was used.
    const isStart = ctx.message?.text?.startsWith('/start') ?? false;
    if (u && !u.is_bot && !isStart && !seen.has(u.id)) {
      seen.add(u.id);
      await welcome(env, u).catch((e) => console.error('welcome', e));
    }
    await next();
  });

  bot.command('start', async (ctx) => {
    if (ctx.chat.type !== 'private' || !ctx.from) return;
    const L = langCtx(ctx);
    const ref = /^ref_(\d+)$/.exec(ctx.match ?? '')?.[1];
    await welcome(env, ctx.from, ref ? Number(ref) : undefined);
    const p = await getProfile(env.DB, ctx.from.id);
    const me = p.me;
    const mine =
      me && me.games > 0
        ? `<b>${t(L, 'your_stats')}</b>\n` +
          t(L, 'st_line', {
            w: me.wins,
            g: me.games,
            p: Math.round((100 * me.wins) / me.games),
            a: me.shots ? Math.round((100 * me.hits) / me.shots) : 0,
          }) +
          '\n' +
          t(L, 'st_streak', { s: me.streak, b: me.best_streak }) +
          (p.rank ? t(L, 'st_rank', { r: p.rank }) : '') +
          (me.referrals ? t(L, 'st_refs', { n: me.referrals }) : '') +
          '\n\n'
        : '';
    const world = t(L, 'community', { p: p.community.players, b: p.community.battlesTotal }) + '\n\n';
    await ctx.reply(
      `⚓ <b>${t(L, 'title')}</b>\n\n${t(L, 'start_intro')}\n\n` + mine + world + t(L, 'start_howto', { bot: esc(env.BOT_USERNAME) }),
      {
        parse_mode: 'HTML',
        reply_markup: new InlineKeyboard()
          .url(t(L, 'btn_play'), appLink(env))
          .row()
          .switchInline(t(L, 'btn_challenge'), '')
          .row()
          .url(t(L, 'btn_add_group'), `https://t.me/${env.BOT_USERNAME}?startgroup=battle`),
      },
    );
  });

  /** Posts a live lobby card in a group and binds it to a fresh room. */
  const openLobby = async (ctx: Context, mode: Mode) => {
    if (!ctx.chat || !ctx.from) return;
    const L = langCtx(ctx);
    const roomId = newRoomId(mode);
    const link = appLink(env, roomPayload(roomId, ctx.from.id));
    const m = modeInfo(L, mode);
    const msg = await ctx.api.sendMessage(ctx.chat.id, `<b>${m.title}</b> · ${m.blurb}\n\n${t(L, 'tap_to_join')}`, {
      parse_mode: 'HTML',
      reply_markup: new InlineKeyboard().url(t(L, 'btn_join'), link),
    });
    const title = 'title' in ctx.chat ? ctx.chat.title : undefined;
    const isPublic = 'username' in ctx.chat && !!ctx.chat.username;
    const stub = env.ROOM.get(env.ROOM.idFromName(roomId));
    await stub.fetch('https://room/init', {
      method: 'POST',
      body: JSON.stringify({
        roomId,
        lang: L,
        card: { chatId: ctx.chat.id, messageId: msg.message_id, title, inviter: ctx.from.id, public: isPublic },
      }),
    });
  };

  const lobby = (mode: Mode) => async (ctx: Context) => {
    if (!ctx.chat || ctx.chat.type === 'private' || !ctx.from) {
      const L = langCtx(ctx);
      await ctx.reply(t(L, 'use_in_group'), {
        reply_markup: new InlineKeyboard().url(t(L, 'btn_play'), appLink(env)).row().switchInline(t(L, 'btn_challenge'), ''),
      });
      return;
    }
    await openLobby(ctx, mode);
  };

  bot.command('board', async (ctx) => {
    const L = langCtx(ctx);
    if (ctx.chat.type === 'private') return ctx.reply(t(L, 'board_private'));
    // Only group admins may (re)post and pin the scoreboard.
    const member = ctx.from && (await ctx.getChatMember(ctx.from.id).catch(() => null));
    if (!member || (member.status !== 'administrator' && member.status !== 'creator')) return ctx.reply(t(L, 'admins_only'));
    await refreshBoard(env, ctx.chat.id, 'title' in ctx.chat ? ctx.chat.title : undefined, true, L);
  });

  // "+30s" on a lobby card: anyone in the chat can buy more time to join.
  bot.callbackQuery(/^ext:([dft][A-Za-z0-9]{8})$/, async (ctx) => {
    const roomId = ctx.match[1];
    const L = langCtx(ctx);
    const res = await env.ROOM.get(env.ROOM.idFromName(roomId)).fetch(`https://room/extend?lang=${L}`, { method: 'POST' });
    const r = (await res.json()) as { secs?: number; error?: string };
    await ctx.answerCallbackQuery({ text: r.error ?? t(L, 'ext_ok', { s: r.secs ?? 0 }) });
  });

  // Scoreboard buttons: start a new lobby right in the group.
  bot.callbackQuery(/^new:(ffa|duel|teams)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (ctx.chat && ctx.chat.type !== 'private') await openLobby(ctx, ctx.match[1] as Mode);
  });

  bot.command(['battle', 'ffa', 'party'], lobby('ffa'));
  bot.command('duel', lobby('duel'));
  bot.command('teams', lobby('teams'));

  bot.command('top', async (ctx) => {
    const L = langCtx(ctx);
    const group = ctx.chat.type !== 'private';
    const rows = group ? await topInGroup(env.DB, ctx.chat.id) : await topPlayers(env.DB, 10);
    const medals = ['🥇', '🥈', '🥉'];
    const lines = rows.map(
      (r, i) => `${medals[i] ?? `${i + 1}.`} ${t(L, 'lb_row', { name: esc(String(r.name)), w: Number(r.wins), g: Number(r.games) })}`,
    );
    await ctx.reply(
      `🏆 <b>${t(L, group ? 'lb_group' : 'lb_global')}</b>\n\n${lines.join('\n') || t(L, 'lb_empty')}`,
      { parse_mode: 'HTML' },
    );
  });

  bot.command('help', (ctx) => ctx.reply(t(langCtx(ctx), 'help', { bot: env.BOT_USERNAME })));

  bot.on('inline_query', async (ctx) => {
    const q = ctx.inlineQuery.query.trim();
    const L = langCtx(ctx);
    const results: InlineQueryResultArticle[] = [];

    const room = /^room:([dft][A-Za-z0-9]{8})$/.exec(q)?.[1];
    const brag = /^brag:(\d+):(\d+):([01])$/.exec(q);
    if (room) results.push(challengeArticle(env, room, ctx.from, L));
    else if (brag) results.push(bragArticle(env, newRoomId('duel'), ctx.from, +brag[1], +brag[2], brag[3] === '1', L));
    else for (const mode of ['duel', 'ffa', 'teams'] as Mode[]) results.push(challengeArticle(env, newRoomId(mode), ctx.from, L));
    await ctx.answerInlineQuery(results, { cache_time: 0, is_personal: true });
  });

  // An invite card was posted somewhere: let its room keep it updated with who's in.
  bot.on('chosen_inline_result', async (ctx) => {
    const r = ctx.chosenInlineResult;
    const roomId = /^(?:brag-)?([dft][A-Za-z0-9]{8})$/.exec(r.result_id)?.[1];
    if (!roomId || !r.inline_message_id) return;
    await env.ROOM.get(env.ROOM.idFromName(roomId)).fetch('https://room/inline', {
      method: 'POST',
      body: JSON.stringify({ roomId, inlineMessageId: r.inline_message_id, from: r.from.id, lang: r.from.language_code }),
    });
  });

  bot.catch((err) => console.error('bot error', err.error));
  return bot;
}

export async function setupBot(env: Env, origin: string): Promise<unknown> {
  const bot = new Bot(env.BOT_TOKEN);
  await bot.api.setWebhook(`${origin}/tg/${env.WEBHOOK_SECRET}`, {
    secret_token: env.WEBHOOK_SECRET,
    allowed_updates: ['message', 'inline_query', 'chosen_inline_result', 'callback_query'],
  });
  for (const L of LANGS) {
    const language_code = L === 'en' ? undefined : L;
    await bot.api.setMyCommands(
      (['battle', 'duel', 'teams', 'top', 'board', 'help'] as const).map((c) => ({ command: c, description: t(L, `cmd_${c}`) })),
      language_code ? { language_code } : {},
    );
  }
  await syncProfileTexts(env, true);
  // "Play" button next to the message box in private chat.
  await bot.api.setChatMenuButton({ menu_button: { type: 'web_app', text: 'Play', web_app: { url: origin } } });
  return bot.api.getWebhookInfo();
}

interface From {
  id: number;
  first_name: string;
  language_code?: string;
}

const modeOf = (roomId: string): Mode => (roomId[0] === 'd' ? 'duel' : roomId[0] === 'f' ? 'ffa' : 'teams');

/** Invite card that drops the receiver straight into the room. Used by inline mode and in-app sharing. */
export function challengeArticle(env: Env, roomId: string, from: From, L: Lang = langOf(from.language_code)): InlineQueryResultArticle {
  const m = modeInfo(L, modeOf(roomId));
  return {
    type: 'article',
    id: roomId,
    title: m.title,
    description: m.blurb,
    input_message_content: {
      message_text: t(L, 'challenge_text', { name: esc(from.first_name) }),
      parse_mode: 'HTML',
    },
    reply_markup: new InlineKeyboard().url(t(L, 'btn_accept_ch'), appLink(env, roomPayload(roomId, from.id))),
  };
}

/** Result card: bragging rights plus a fresh room the sender waits in. */
export function bragArticle(
  env: Env,
  roomId: string,
  from: From,
  shots: number,
  hits: number,
  won: boolean,
  L: Lang = langOf(from.language_code),
): InlineQueryResultArticle {
  const acc = shots ? Math.round((100 * hits) / shots) : 0;
  const head = won ? t(L, 'brag_win', { a: acc }) : t(L, 'brag_hits', { h: hits, s: shots });
  return {
    type: 'article',
    id: `brag-${roomId}`,
    title: t(L, 'share_title'),
    description: head,
    input_message_content: { message_text: `${head}\n${t(L, 'brag_tail')}`, parse_mode: 'HTML' },
    reply_markup: new InlineKeyboard().url(t(L, 'btn_challenge_me'), appLink(env, roomPayload(roomId, from.id))),
  };
}

/** Daily Battle result: shot order as emoji (no positions) and a button to play today's battle. */
export function dailyArticle(env: Env, from: From, n: number, shots: number, seq: string, L: Lang = langOf(from.language_code)): InlineQueryResultArticle {
  const head = t(L, 'daily_share_head', { n, s: shots });
  return {
    type: 'article',
    id: `daily-${n}-${from.id}`,
    title: t(L, 'daily_share_title'),
    description: head.replace('\n', ' · '),
    input_message_content: { message_text: `${head}\n\n${dailyGrid(seq)}\n\n${t(L, 'daily_share_tail')}` },
    reply_markup: new InlineKeyboard().url(t(L, 'btn_daily'), appLink(env, `daily_${from.id}`)),
  };
}

/** Personal invite: opens the app home and remembers who brought the new player (for fleet colour rewards). */
export function inviteArticle(env: Env, from: From, L: Lang = langOf(from.language_code)): InlineQueryResultArticle {
  return {
    type: 'article',
    id: `inv-${from.id}`,
    title: t(L, 'invite_title'),
    description: t(L, 'invite_desc'),
    input_message_content: { message_text: t(L, 'invite_text', { name: esc(from.first_name) }), parse_mode: 'HTML' },
    reply_markup: new InlineKeyboard().url(t(L, 'btn_play_now'), appLink(env, `r_${from.id}`)),
  };
}

/** Bump when the bot's description texts change; the next webhook call pushes them to Telegram. */
const PROFILE_TEXTS_VERSION = '2026-12-17';
let profileTextsChecked = false;

/**
 * Sets the bot's description ("What can this bot do?") and short description ("About") in every language.
 * English is also the default for other languages. Runs once per text version, tracked in D1.
 */
export async function syncProfileTexts(env: Env, force = false): Promise<void> {
  if (profileTextsChecked && !force) return;
  profileTextsChecked = true;
  const key = 'profile_texts';
  if (!force) {
    const row = await env.DB.prepare('SELECT v FROM settings WHERE k = ?1').bind(key).first<{ v: string }>();
    if (row?.v === PROFILE_TEXTS_VERSION) return;
  }
  const api = new Bot(env.BOT_TOKEN).api;
  const targets: Array<[Lang, Lang | undefined]> = [['en', undefined], ...LANGS.map((L) => [L, L] as [Lang, Lang])];
  for (const [L, language_code] of targets) {
    const opts = language_code ? { language_code } : {};
    await api.setMyDescription(t(L, 'bot_desc'), opts);
    await api.setMyShortDescription(t(L, 'short_desc'), opts);
  }
  await env.DB.prepare('INSERT INTO settings (k, v) VALUES (?1, ?2) ON CONFLICT(k) DO UPDATE SET v = excluded.v')
    .bind(key, PROFILE_TEXTS_VERSION)
    .run();
}
