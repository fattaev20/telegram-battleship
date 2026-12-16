import { Bot, type Context, InlineKeyboard } from 'grammy';
import type { InlineQueryResultArticle } from 'grammy/types';
import { type Mode, newRoomId } from '@battleship/shared';
import { refreshBoard } from './board';
import { ensureUser, getProfile, topInGroup, topPlayers } from './db';
import { appLink, type Env, roomPayload } from './env';
import { esc } from './tg';

const MODES: Record<Mode, { title: string; blurb: string }> = {
  duel: { title: '⚔️ Duel', blurb: 'Classic 1v1 on a 10×10 board' },
  ffa: { title: '💥 Battle Royale', blurb: '3 to 6 players, one shot hits everyone, last fleet wins' },
  teams: { title: '🤝 Team duel', blurb: '2v2 or 3v3, one fleet per team, take turns' },
};

export function makeBot(env: Env): Bot {
  const bot = new Bot(env.BOT_TOKEN);

  bot.command('start', async (ctx) => {
    if (ctx.chat.type !== 'private' || !ctx.from) return;
    const ref = /^ref_(\d+)$/.exec(ctx.match ?? '')?.[1];
    await ensureUser(env.DB, ctx.from, ref ? Number(ref) : undefined);
    const p = await getProfile(env.DB, ctx.from.id);
    const me = p.me;
    const mine =
      me && me.games > 0
        ? `<b>Your stats</b>\n🏆 ${me.wins} wins / ${me.games} games (${Math.round((100 * me.wins) / me.games)}%)` +
          ` · 🎯 ${me.shots ? Math.round((100 * me.hits) / me.shots) : 0}% accuracy\n` +
          `🔥 ${me.streak}-day streak (best ${me.best_streak})` +
          (p.rank ? ` · 🌍 #${p.rank} worldwide` : '') +
          (me.referrals ? ` · 👥 ${me.referrals} recruits` : '') +
          '\n\n'
        : '';
    const world = `🌍 ${p.community.players} captains · ${p.community.battlesToday} battles today\n\n`;
    await ctx.reply(
      '⚓ <b>Battleship</b>\n\nSink your friends’ fleets in 1v1 duels, Battle Royale for up to 6, or team duels.\n\n' +
        mine +
        world +
        '• Tap <b>Play</b> to open the game\n• Add me to a group and send /battle\n• Type @' +
        esc(env.BOT_USERNAME) +
        ' in any chat to challenge someone',
      {
        parse_mode: 'HTML',
        reply_markup: new InlineKeyboard()
          .url('⚓ Play', appLink(env))
          .row()
          .switchInline('⚔️ Challenge a friend', '')
          .row()
          .url('👥 Add to a group', `https://t.me/${env.BOT_USERNAME}?startgroup=battle`),
      },
    );
  });

  /** Posts a live lobby card in a group and binds it to a fresh room. */
  const openLobby = async (ctx: Context, mode: Mode) => {
    if (!ctx.chat || !ctx.from) return;
    const roomId = newRoomId(mode);
    const link = appLink(env, roomPayload(roomId, ctx.from.id));
    const msg = await ctx.api.sendMessage(ctx.chat.id, `<b>${MODES[mode].title}</b> · ${MODES[mode].blurb}\n\nTap to join!`, {
      parse_mode: 'HTML',
      reply_markup: new InlineKeyboard().url('⚓ Join battle', link),
    });
    const title = 'title' in ctx.chat ? ctx.chat.title : undefined;
    const stub = env.ROOM.get(env.ROOM.idFromName(roomId));
    await stub.fetch('https://room/init', {
      method: 'POST',
      body: JSON.stringify({ roomId, card: { chatId: ctx.chat.id, messageId: msg.message_id, title, inviter: ctx.from.id } }),
    });
  };

  const lobby = (mode: Mode) => async (ctx: Context) => {
    if (!ctx.chat || ctx.chat.type === 'private' || !ctx.from) {
      await ctx.reply('Use this in a group. In private chat, tap Play or challenge a friend.', {
        reply_markup: new InlineKeyboard().url('⚓ Play', appLink(env)).row().switchInline('⚔️ Challenge a friend', ''),
      });
      return;
    }
    await openLobby(ctx, mode);
  };

  bot.command('board', async (ctx) => {
    if (ctx.chat.type === 'private') return ctx.reply('Use /board in a group to post its live scoreboard.');
    await refreshBoard(env, ctx.chat.id, 'title' in ctx.chat ? ctx.chat.title : undefined, true);
  });

  // "+30s" on a lobby card: anyone in the chat can buy more time to join.
  bot.callbackQuery(/^ext:([dft][A-Za-z0-9]{8})$/, async (ctx) => {
    const roomId = ctx.match[1];
    const res = await env.ROOM.get(env.ROOM.idFromName(roomId)).fetch('https://room/extend', { method: 'POST' });
    const r = (await res.json()) as { secs?: number; error?: string };
    await ctx.answerCallbackQuery({ text: r.error ?? `⏱ +30s! Starts in ${r.secs}s` });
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
    const group = ctx.chat.type !== 'private';
    const rows = group ? await topInGroup(env.DB, ctx.chat.id) : await topPlayers(env.DB, 10);
    const medals = ['🥇', '🥈', '🥉'];
    const lines = rows.map(
      (r, i) => `${medals[i] ?? `${i + 1}.`} ${esc(String(r.name))} · ${r.wins} wins / ${r.games} games`,
    );
    await ctx.reply(
      `🏆 <b>${group ? 'Group' : 'Global'} leaderboard</b>\n\n${lines.join('\n') || 'No games yet. Start one with /battle!'}`,
      { parse_mode: 'HTML' },
    );
  });

  bot.command('help', (ctx) =>
    ctx.reply(
      '/battle — Battle Royale lobby (3–6)\n/duel — 1v1 lobby\n/teams — team duel lobby (2v2 / 3v3)\n/top — leaderboard\n/board — live group scoreboard\n\nOr type @' +
        env.BOT_USERNAME +
        ' in any chat to send a challenge.',
    ),
  );

  bot.on('inline_query', async (ctx) => {
    const q = ctx.inlineQuery.query.trim();
    const results: InlineQueryResultArticle[] = [];

    const room = /^room:([dft][A-Za-z0-9]{8})$/.exec(q)?.[1];
    const brag = /^brag:(\d+):(\d+):([01])$/.exec(q);
    if (room) results.push(challengeArticle(env, room, ctx.from));
    else if (brag) results.push(bragArticle(env, newRoomId('duel'), ctx.from, +brag[1], +brag[2], brag[3] === '1'));
    else for (const mode of ['duel', 'ffa', 'teams'] as Mode[]) results.push(challengeArticle(env, newRoomId(mode), ctx.from));
    await ctx.answerInlineQuery(results, { cache_time: 0, is_personal: true });
  });

  // An invite card was posted somewhere: let its room keep it updated with who's in.
  bot.on('chosen_inline_result', async (ctx) => {
    const r = ctx.chosenInlineResult;
    const roomId = /^(?:brag-)?([dft][A-Za-z0-9]{8})$/.exec(r.result_id)?.[1];
    if (!roomId || !r.inline_message_id) return;
    await env.ROOM.get(env.ROOM.idFromName(roomId)).fetch('https://room/inline', {
      method: 'POST',
      body: JSON.stringify({ roomId, inlineMessageId: r.inline_message_id, from: r.from.id }),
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
  await bot.api.setMyCommands([
    { command: 'battle', description: 'Battle Royale lobby (3–6 players)' },
    { command: 'duel', description: '1v1 lobby' },
    { command: 'teams', description: 'Team duel lobby (2v2 / 3v3)' },
    { command: 'top', description: 'Leaderboard' },
    { command: 'board', description: 'Post the live group scoreboard' },
    { command: 'help', description: 'How to play' },
  ]);
  // "Play" button next to the message box in private chat.
  await bot.api.setChatMenuButton({ menu_button: { type: 'web_app', text: 'Play', web_app: { url: origin } } });
  await bot.api.setMyShortDescription('Multiplayer Battleship: duels, Battle Royale and team duels with friends.');
  return bot.api.getWebhookInfo();
}

interface From {
  id: number;
  first_name: string;
}

const modeOf = (roomId: string): Mode => (roomId[0] === 'd' ? 'duel' : roomId[0] === 'f' ? 'ffa' : 'teams');

/** Invite card that drops the receiver straight into the room. Used by inline mode and in-app sharing. */
export function challengeArticle(env: Env, roomId: string, from: From): InlineQueryResultArticle {
  const m = MODES[modeOf(roomId)];
  return {
    type: 'article',
    id: roomId,
    title: m.title,
    description: m.blurb,
    input_message_content: {
      message_text: `⚓ <b>${esc(from.first_name)}</b> challenges you to <b>Battleship</b>!\n${m.title} · ${m.blurb}`,
      parse_mode: 'HTML',
    },
    reply_markup: new InlineKeyboard().url(
      modeOf(roomId) === 'duel' ? '⚔️ Accept challenge' : '⚓ Join battle',
      appLink(env, roomPayload(roomId, from.id)),
    ),
  };
}

/** Result card: bragging rights plus a fresh room the sender waits in. */
export function bragArticle(env: Env, roomId: string, from: From, shots: number, hits: number, won: boolean): InlineQueryResultArticle {
  const acc = shots ? Math.round((100 * hits) / shots) : 0;
  const head = won
    ? `🏆 I just won a Battleship match with ${acc}% accuracy!`
    : `💥 I landed ${hits} hits in ${shots} shots at Battleship.`;
  return {
    type: 'article',
    id: `brag-${roomId}`,
    title: 'Share your result',
    description: head,
    input_message_content: { message_text: `${head}\nThink you can beat me? 😏`, parse_mode: 'HTML' },
    reply_markup: new InlineKeyboard().url('⚔️ Challenge me', appLink(env, roomPayload(roomId, from.id))),
  };
}
