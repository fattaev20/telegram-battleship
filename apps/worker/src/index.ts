import { webhookCallback } from 'grammy';
import { dailyNumber, langOf, modeFromRoomId } from '@battleship/shared';
import { displayName, verifyInitData } from './auth';
import { bragArticle, challengeArticle, dailyArticle, inviteArticle, makeBot, setupBot, syncProfileTexts } from './bot';
import { tg } from './tg';
import { getLooks, getProfile, getStory, saveStory, setBadge, setNick, setSkin, topGroups, topPlayers } from './db';
import { welcome } from './referral';
import { dailyTop, fireDaily, getDaily } from './daily';
import type { Env } from './env';

export { Room } from './room';
export { Matchmaker } from './matchmaker';

const json = (data: unknown, status = 200) => Response.json(data, { status });

/** Constant-time string comparison for secrets. */
function safeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  if (ea.length !== eb.length) return false;
  return crypto.subtle.timingSafeEqual(ea, eb);
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;

    if (path.startsWith('/tg/')) {
      if (!safeEqual(path, `/tg/${env.WEBHOOK_SECRET}`)) return new Response('forbidden', { status: 403 });
      ctx.waitUntil(syncProfileTexts(env).catch((e) => console.error('profile texts', e)));
      return webhookCallback(makeBot(env), 'cloudflare-mod', { secretToken: env.WEBHOOK_SECRET })(req);
    }

    // One-time setup: open https://<worker>/setup?key=<WEBHOOK_SECRET> after deploying.
    if (path === '/setup') {
      if (req.method !== 'POST' || !safeEqual(url.searchParams.get('key') ?? '', env.WEBHOOK_SECRET))
        return new Response('forbidden', { status: 403 });
      return json(await setupBot(env, url.origin));
    }

    // Story pictures are fetched by Telegram apps without auth: unguessable ids, short-lived.
    const story = /^\/story\/([0-9a-f]{32})\.jpg$/.exec(path)?.[1];
    if (story) {
      const img = await getStory(env.DB, story);
      if (!img) return new Response('not found', { status: 404 });
      return new Response(img, {
        headers: {
          'content-type': 'image/jpeg',
          'cache-control': 'public, max-age=86400',
          'x-content-type-options': 'nosniff',
          // Telegram's downloadFile (Instagram flow) fetches it from its web client too.
          'access-control-allow-origin': '*',
          ...(url.searchParams.has('dl') ? { 'content-disposition': 'attachment; filename="ship-arena.jpg"' } : {}),
        },
      });
    }

    if (path.startsWith('/api/')) {
      const user = await verifyInitData(url.searchParams.get('auth') ?? '', env);
      if (!user) return json({ error: 'unauthorized' }, 401);

      switch (path) {
        case '/api/ws': {
          const room = url.searchParams.get('room') ?? '';
          if (!modeFromRoomId(room)) return json({ error: 'bad room' }, 400);
          const ref = Number(url.searchParams.get('ref')) || undefined;
          ctx.waitUntil(welcome(env, user, ref).catch((e) => console.error('welcome', e)));
          const { skin, badge } = await getLooks(env.DB, user.id).catch(() => ({}) as { skin?: string; badge?: string });
          const headers = new Headers(req.headers);
          // Identity headers come only from the server, never from the client.
          for (const h of [...headers.keys()]) if (h.startsWith('x-user-')) headers.delete(h);
          if (skin) headers.set('x-user-skin', skin);
          if (badge) headers.set('x-user-badge', badge);
          headers.set('x-user-id', String(user.id));
          headers.set('x-user-name', displayName(user));
          headers.set('x-user-lang', url.searchParams.get('lang') || user.language_code || '');
          return env.ROOM.get(env.ROOM.idFromName(room)).fetch(new Request(req.url, { headers }));
        }
        case '/api/quick': {
          const headers = { 'x-user-id': String(user.id) };
          return env.MATCH.get(env.MATCH.idFromName('global')).fetch('https://match/', { headers });
        }
        case '/api/share': {
          // Prepared message for WebApp.shareMessage(): the Mini App stays open while the user picks a chat.
          const room = url.searchParams.get('room') ?? '';
          if (!modeFromRoomId(room) && !url.searchParams.get('invite') && !url.searchParams.get('daily')) return json({ error: 'bad room' }, 400);
          // Clamp the bragging numbers to something a real game can produce.
          const brag = url.searchParams
            .get('brag')
            ?.split(':')
            .map((n) => Math.max(0, Math.min(1000, Math.floor(Number(n)) || 0)));
          if (brag) brag[1] = Math.min(brag[1], brag[0]);
          const L = langOf(url.searchParams.get('lang') || user.language_code);
          if (url.searchParams.get('daily')) {
            // Built from the server's record, so nobody can share a score they didn't get.
            const d = await getDaily(env, user.id);
            if (!d.done) return json({ error: 'not done' }, 400);
            const prepared = (await tg(env.BOT_TOKEN, 'savePreparedInlineMessage', {
              user_id: user.id,
              result: dailyArticle(env, user, d.n, d.shots, L),
              allow_user_chats: true,
              allow_group_chats: true,
              allow_channel_chats: true,
            })) as { id: string } | undefined;
            return json({ id: prepared?.id ?? null });
          }
          if (url.searchParams.get('invite')) {
            const prepared = (await tg(env.BOT_TOKEN, 'savePreparedInlineMessage', {
              user_id: user.id,
              result: inviteArticle(env, user, L),
              allow_user_chats: true,
              allow_group_chats: true,
              allow_channel_chats: true,
            })) as { id: string } | undefined;
            return json({ id: prepared?.id ?? null });
          }
          const result = brag
            ? bragArticle(env, room, user, brag[0] || 0, brag[1] || 0, brag[2] === 1, langOf(url.searchParams.get('lang') || user.language_code))
            : challengeArticle(env, room, user, langOf(url.searchParams.get('lang') || user.language_code));
          const prepared = (await tg(env.BOT_TOKEN, 'savePreparedInlineMessage', {
            user_id: user.id,
            result,
            allow_user_chats: true,
            allow_group_chats: true,
            allow_channel_chats: true,
          })) as { id: string } | undefined;
          return json({ id: prepared?.id ?? null });
        }
        case '/api/me': {
          // Opened from a friend's invite link (startapp=r_<id>): remember who brought them.
          const ref = Number(url.searchParams.get('ref')) || undefined;
          // Everyone who opens the app is counted, played or not.
          await welcome(env, user, ref);
          return json(await getProfile(env.DB, user.id));
        }
        case '/api/story': {
          if (req.method !== 'POST') return json({ error: 'method' }, 405);
          const len = Number(req.headers.get('content-length'));
          if (!len || len > 1_500_000) return json({ error: 'too big' }, 413);
          const body = await req.arrayBuffer();
          if (body.byteLength > 1_500_000) return json({ error: 'too big' }, 413);
          const id = await saveStory(env.DB, user.id, body);
          return id ? json({ url: `${url.origin}/story/${id}.jpg` }) : json({ error: 'bad image' }, 400);
        }
        case '/api/skin': {
          if (req.method !== 'POST') return json({ error: 'method' }, 405);
          const ok = await setSkin(env.DB, user.id, url.searchParams.get('skin') ?? '');
          return ok ? json({ ok }) : json({ error: 'locked' }, 403);
        }
        case '/api/nick': {
          if (req.method !== 'POST') return json({ error: 'method' }, 405);
          await welcome(env, user);
          const r = await setNick(env.DB, user.id, url.searchParams.get('nick') ?? '');
          return r === 'ok' ? json({ ok: true }) : json({ error: r }, r === 'taken' ? 409 : 400);
        }
        case '/api/badge': {
          if (req.method !== 'POST') return json({ error: 'method' }, 405);
          const ok = await setBadge(env.DB, user.id, url.searchParams.get('badge') ?? '');
          return ok ? json({ ok }) : json({ error: 'locked' }, 403);
        }
        case '/api/daily': {
          const ref = Number(url.searchParams.get('ref')) || undefined;
          await welcome(env, user, ref);
          return json(await getDaily(env, user.id));
        }
        case '/api/daily/shot': {
          if (req.method !== 'POST') return json({ error: 'method' }, 405);
          const d = await fireDaily(env, user.id, Number(url.searchParams.get('x')), Number(url.searchParams.get('y')));
          return d ? json(d) : json(await getDaily(env, user.id), 409);
        }
        case '/api/top': {
          // No Telegram ids leave the server: only names, counts and whether a row is you.
          const [players, groups, daily] = await Promise.all([
            topPlayers(env.DB),
            topGroups(env.DB),
            dailyTop(env, dailyNumber(Date.now()), user.id),
          ]);
          return json({
            daily,
            players: players.map((p) => ({ name: p.name, badge: p.badge, wins: p.wins, games: p.games, me: p.id === user.id })),
            groups,
          });
        }
      }
      return json({ error: 'not found' }, 404);
    }

    return env.ASSETS.fetch(req);
  },
} satisfies ExportedHandler<Env>;
