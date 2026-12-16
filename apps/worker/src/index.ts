import { webhookCallback } from 'grammy';
import { langOf, modeFromRoomId } from '@battleship/shared';
import { displayName, verifyInitData } from './auth';
import { bragArticle, challengeArticle, makeBot, setupBot } from './bot';
import { tg } from './tg';
import { ensureUser, getProfile, topGroups, topPlayers } from './db';
import type { Env } from './env';

export { Room } from './room';
export { Matchmaker } from './matchmaker';

const json = (data: unknown, status = 200) => Response.json(data, { status });

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;

    if (path.startsWith('/tg/')) {
      if (path !== `/tg/${env.WEBHOOK_SECRET}`) return new Response('forbidden', { status: 403 });
      return webhookCallback(makeBot(env), 'cloudflare-mod', { secretToken: env.WEBHOOK_SECRET })(req);
    }

    // One-time setup: open https://<worker>/setup?key=<WEBHOOK_SECRET> after deploying.
    if (path === '/setup') {
      if (url.searchParams.get('key') !== env.WEBHOOK_SECRET) return new Response('forbidden', { status: 403 });
      return json(await setupBot(env, url.origin));
    }

    if (path.startsWith('/api/')) {
      const user = await verifyInitData(url.searchParams.get('auth') ?? '', env);
      if (!user) return json({ error: 'unauthorized' }, 401);

      switch (path) {
        case '/api/ws': {
          const room = url.searchParams.get('room') ?? '';
          if (!modeFromRoomId(room)) return json({ error: 'bad room' }, 400);
          const ref = Number(url.searchParams.get('ref')) || undefined;
          ctx.waitUntil(ensureUser(env.DB, user, ref).catch((e) => console.error('ensureUser', e)));
          const headers = new Headers(req.headers);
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
          if (!modeFromRoomId(room)) return json({ error: 'bad room' }, 400);
          const brag = url.searchParams.get('brag')?.split(':').map(Number);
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
        case '/api/me':
          return json(await getProfile(env.DB, user.id));
        case '/api/top': {
          const [players, groups] = await Promise.all([topPlayers(env.DB), topGroups(env.DB)]);
          return json({ players, groups });
        }
      }
      return json({ error: 'not found' }, 404);
    }

    return env.ASSETS.fetch(req);
  },
} satisfies ExportedHandler<Env>;
