import { type Key, type Lang, SKINS, langOf, nextSkin, t } from '@battleship/shared';
import type { TgUser } from './auth';
import { displayName } from './auth';
import { type Credit, ensureUser } from './db';
import { appLink, type Env } from './env';
import { esc, tg } from './tg';

/** Creates the user if new; if they came through a friend's link, credits and thanks that friend. */
export async function welcome(env: Env, u: TgUser, ref?: number): Promise<void> {
  const credit = await ensureUser(env.DB, u, ref);
  if (credit) await thankInviter(env, credit, displayName(u), langOf(u.language_code));
}

/** Tells the inviter a friend joined, and whether that unlocked a new ship design. */
async function thankInviter(env: Env, c: Credit, friend: string, L: Lang): Promise<void> {
  const unlocked = SKINS.find((s) => s.need === c.referrals);
  const next = nextSkin(c.referrals);
  const text =
    t(L, 'friend_played', { name: esc(friend), n: c.referrals }) +
    '\n' +
    (unlocked
      ? t(L, 'reward_unlocked', { skin: t(L, `skin_${unlocked.id}` as Key) })
      : next
        ? t(L, 'next_reward', { n: next.need - c.referrals, skin: t(L, `skin_${next.id}` as Key) })
        : '');
  await tg(env.BOT_TOKEN, 'sendMessage', {
    chat_id: c.inviter,
    parse_mode: 'HTML',
    text,
    reply_markup: { inline_keyboard: [[{ text: t(L, 'btn_play'), url: appLink(env) }]] },
  }).catch(() => {});
}
