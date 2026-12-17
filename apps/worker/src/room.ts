import { DurableObject } from 'cloudflare:workers';
import {
  addBot,
  answerRematch,
  proposeRematch,
  addPlayer,
  advance,
  armLobby,
  extendLobby,
  hasJoinTimer,
  LOBBY_MS,
  type Key,
  type Lang,
  langOf,
  SKINS,
  nextSkin,
  skinById,
  modeName,
  t,
  tErr,
  nextWake,
  setReady,
  shipsAfloat,
  tick,
  type ClientMsg,
  createGame,
  fire,
  type Game,
  getPlayer,
  modeFromRoomId,
  randomFleet,
  removePlayer,
  type ServerMsg,
  setFleet,
  shouldAutoStart,
  start,
  viewFor,
} from '@battleship/shared';
import { type Credit, recordGame } from './db';
import { refreshBoard, setLive } from './board';
import { appLink, type Env, roomPayload } from './env';
import { esc, tg } from './tg';

interface Card {
  chatId: number;
  messageId: number;
  title?: string;
  inviter?: number;
  /** Public group (has a @username): its title may appear on the global leaderboard. */
  public?: boolean;
}

interface Meta {
  roomId?: string;
  card?: Card;
  /** Invites sent through inline mode / in-app sharing; edited live like the group card. */
  inline?: string[];
  inviter?: number;
  /** Phase at the last commit, to detect transitions. */
  phase?: string;
  boardAt?: number;
  /** Chat lobby whose join time ran out with nobody in it. */
  expired?: boolean;
  recorded?: boolean;
  /** Language of the chat cards (whoever opened the lobby). */
  lang?: Lang;
  /** Each player's language, for direct messages. */
  langs?: Record<string, Lang>;
}

interface Attachment {
  id: string;
  name: string;
  lang?: Lang;
}

const isInt = (v: unknown) => Number.isInteger(v) && (v as number) >= 0 && (v as number) < 64;

/** Rejects malformed client messages before they reach the game rules. */
function validMsg(m: unknown): m is ClientMsg {
  if (!m || typeof m !== 'object') return false;
  const x = m as Record<string, unknown>;
  switch (x.t) {
    case 'fleet':
      return Array.isArray(x.ships) && x.ships.length <= 20;
    case 'fire': {
      const s = x.shot as Record<string, unknown> | undefined;
      return !!s && typeof s === 'object' && isInt(s.x) && isInt(s.y) && (s.target === undefined || typeof s.target === 'string');
    }
    case 'kick':
      return typeof x.id === 'string' && x.id.length < 64;
    case 'rematchAnswer':
      return typeof x.yes === 'boolean';
    case 'unready':
    case 'ready':
    case 'start':
    case 'addBot':
    case 'extend':
    case 'rematch':
    case 'leave':
      return true;
    default:
      return false;
  }
}

/** How often chat cards refresh their countdown (Telegram allows ~20 edits/min per group). */
const CARD_TICK_MS = 10_000;

function countdown(ms: number, total: number): string {
  const secs = Math.max(0, Math.round(ms / 1000));
  const filled = Math.max(0, Math.min(10, Math.round((10 * ms) / total)));
  const clock = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
  return `${'▰'.repeat(filled)}${'▱'.repeat(10 - filled)} ${clock}`;
}

/** One Durable Object per match/lobby. Holds the authoritative game and every player's WebSocket. */
export class Room extends DurableObject<Env> {
  private game: Game | null = null;
  private meta: Meta = {};
  private recording?: Promise<void>;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.game = (await ctx.storage.get<Game>('g')) ?? null;
      this.meta = (await ctx.storage.get<Meta>('meta')) ?? {};
    });
  }

  private ensure(roomId: string): Game | null {
    if (this.game) return this.game;
    const mode = modeFromRoomId(roomId);
    if (!mode) return null;
    this.game = createGame(mode);
    this.meta.roomId = roomId;
    return this.game;
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/inline') {
      const { roomId, inlineMessageId, from, lang } = (await req.json()) as {
        roomId: string;
        inlineMessageId: string;
        from: number;
        lang?: string;
      };
      if (!this.ensure(roomId)) return new Response('bad room', { status: 400 });
      this.meta.inline = [...(this.meta.inline ?? []).filter((x) => x !== inlineMessageId), inlineMessageId].slice(-20);
      this.meta.inviter ??= from;
      this.meta.lang ??= langOf(lang);
      await this.save();
      this.ctx.waitUntil(this.updateCard());
      return new Response('ok');
    }
    if (url.pathname === '/extend') {
      const g = this.game;
      const err = g ? extendLobby(g, Date.now()) : 'This battle is gone';
      if (!err) await this.commit(true);
      const secs = g ? Math.max(0, Math.round((g.deadline - Date.now()) / 1000)) : 0;
      const lang = langOf(url.searchParams.get('lang'));
      return Response.json(err ? { error: tErr(lang, err) } : { secs });
    }
    if (url.pathname === '/init') {
      const { roomId, card, lang } = (await req.json()) as { roomId: string; card: Card; lang?: string };
      if (!this.ensure(roomId)) return new Response('bad room', { status: 400 });
      this.meta.card = card;
      this.meta.lang = langOf(lang);
      await this.commit(true);
      return new Response('ok');
    }

    const roomId = url.searchParams.get('room') ?? '';
    const g = this.ensure(roomId);
    if (!g) return new Response('bad room', { status: 400 });
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });

    const id = req.headers.get('x-user-id')!;
    const name = req.headers.get('x-user-name') ?? 'Player';
    const lang = langOf(req.headers.get('x-user-lang'));
    this.meta.langs = { ...(this.meta.langs ?? {}), [id]: lang };
    this.meta.lang ??= lang;
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server, [id]);
    server.serializeAttachment({ id, name, lang } satisfies Attachment);

    if (this.meta.expired && g.phase === 'lobby') {
      // Someone tapped an expired card: reopen the lobby with a fresh countdown.
      this.meta.expired = false;
      g.deadline = 0;
    }
    const err = addPlayer(g, id, name);
    const p = g.players.find((x) => x.id === id);
    if (p) {
      p.skin = skinById(req.headers.get('x-user-skin'))?.id;
      p.badge = skinById(req.headers.get('x-user-badge'))?.id;
    }
    if (err) this.send(server, { t: 'error', msg: t(lang, 'you_watch', { err: tErr(lang, err) }) });
    await this.commit(true);
    return new Response(null, { status: 101, webSocket: client });
  }

  /** Token bucket per connection (in memory; resets if the room hibernates, which is fine). */
  private buckets = new WeakMap<WebSocket, { tokens: number; at: number }>();
  private allow(ws: WebSocket): boolean {
    const now = Date.now();
    const b = this.buckets.get(ws) ?? { tokens: 20, at: now };
    b.tokens = Math.min(20, b.tokens + ((now - b.at) / 1000) * 10);
    b.at = now;
    this.buckets.set(ws, b);
    if (b.tokens < 1) return false;
    b.tokens -= 1;
    return true;
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const g = this.game;
    if (!g || typeof raw !== 'string') return;
    const me = ws.deserializeAttachment() as Attachment;
    // Basic abuse protection: small messages only, and at most ~10 per second per connection.
    if (raw.length > 4096 || !this.allow(ws)) return;
    let msg: ClientMsg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!validMsg(msg)) return;
    const now = Date.now();
    const isHost = g.host === me.id;
    let err: string | null = null;
    let cardChanged = false;

    switch (msg.t) {
      case 'fleet':
        err = setFleet(g, me.id, msg.ships);
        cardChanged = true;
        break;
      case 'unready':
        err = setReady(g, me.id, false);
        cardChanged = true;
        break;
      case 'ready':
        err = setReady(g, me.id, true);
        cardChanged = true;
        break;
      case 'start':
        err = isHost ? start(g, now) : 'Only the host can start';
        break;
      case 'fire':
        err = fire(g, me.id, msg.shot, now);
        break;
      case 'addBot': {
        if (g.phase !== 'lobby') {
          err = 'Game already started';
          break;
        }
        if (!getPlayer(g, me.id)) {
          err = 'Join first';
          break;
        }
        err = addBot(g);
        cardChanged = true;
        break;
      }
      case 'extend':
        err = getPlayer(g, me.id) ? extendLobby(g, now) : 'Join first';
        cardChanged = true;
        break;
      case 'kick':
        if (isHost && msg.id !== me.id) removePlayer(g, msg.id, now);
        cardChanged = true;
        break;
      case 'rematch': {
        const fresh = !g.rematch;
        err = proposeRematch(g, me.id, now);
        if (!err && fresh && g.rematch) this.ctx.waitUntil(this.inviteRematch(me.name));
        break;
      }
      case 'rematchAnswer':
        err = answerRematch(g, me.id, msg.yes);
        if (!err && !msg.yes) this.info('info_declined', { name: me.name }, me.id);
        break;
      case 'leave':
        if ((g.phase === 'lobby' || g.phase === 'placing') && getPlayer(g, me.id)) {
          removePlayer(g, me.id, now);
          this.info('info_left', { name: me.name }, me.id);
          cardChanged = true;
        }
        break;
    }
    if (err) this.send(ws, { t: 'error', msg: tErr(me.lang ?? 'en', err) });
    await this.commit(cardChanged);
  }

  async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    try {
      ws.close(code, 'bye');
    } catch {
      /* already closed */
    }
  }

  async alarm(): Promise<void> {
    const g = this.game;
    if (!g) return;
    const now = Date.now();
    const wasLobby = g.phase === 'lobby';
    if (wasLobby && this.meta.expired) return;
    tick(g, now);
    if (wasLobby && g.phase === 'lobby' && g.deadline && now >= g.deadline - 250 && !g.players.some((p) => !p.bot)) {
      this.meta.expired = true; // nobody joined the chat lobby in time
    }
    await this.commit(wasLobby); // lobby ticks refresh the countdown on chat cards
  }

  /** Auto-start, persist, notify, schedule timers, record results. */
  private async commit(cardChanged: boolean): Promise<void> {
    const g = this.game!;
    const now = Date.now();
    armLobby(g, now, !!this.meta.card && !this.meta.expired);
    if (shouldAutoStart(g)) start(g, now);
    advance(g, now);
    const prevPhase = this.meta.phase ?? 'lobby';
    if (prevPhase === 'finished' && g.phase !== 'finished') {
      // Rematch settled: the next game gets recorded too. A duel rematch auto-starts in this same
      // commit (finished → placing), so this must not wait for a 'lobby' phase.
      this.meta.recorded = false;
      if (g.phase === 'lobby') armLobby(g, now);
    }
    const phaseChanged = prevPhase !== g.phase;
    if (phaseChanged) cardChanged = true;
    if (prevPhase === 'lobby' && g.phase !== 'lobby' && g.phase !== 'finished') this.ctx.waitUntil(this.notifyStart());
    this.meta.phase = g.phase;
    // Group scoreboard: on every phase change, and at most every 10 s mid-game.
    if (this.meta.card && (phaseChanged || cardChanged || now - (this.meta.boardAt ?? 0) > 10_000)) {
      this.meta.boardAt = now;
      this.ctx.waitUntil(this.syncBoard().catch((e) => console.error('board', e)));
    }

    if (g.phase === 'finished' && !this.meta.recorded) {
      this.meta.recorded = true;
      cardChanged = true;
      this.recording = recordGame(
        this.env.DB,
        g,
        this.meta.card && { chatId: this.meta.card.chatId, title: this.meta.card.title, public: !!this.meta.card.public },
      )
        .then((credits) => this.thankInviters(credits))
        .catch((e) => console.error('record', e));
      this.ctx.waitUntil(this.recording);
      this.ctx.waitUntil(this.postResults());
    }

    await this.save();
    this.broadcast();
    await this.schedule();
    if (cardChanged) this.ctx.waitUntil(this.updateCard());
  }

  /** Tells inviters their friend played, and when that unlocks a new ship design. */
  private async thankInviters(credits: Credit[]): Promise<void> {
    const g = this.game!;
    for (const c of credits) {
      const L = this.langFor(String(c.friend));
      const friend = g.players.find((p) => p.id === String(c.friend))?.name ?? '';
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
      await tg(this.env.BOT_TOKEN, 'sendMessage', {
        chat_id: c.inviter,
        parse_mode: 'HTML',
        text,
        reply_markup: { inline_keyboard: [[{ text: t(L, 'btn_play'), url: appLink(this.env) }]] },
      }).catch(() => {});
    }
  }

  private async schedule(): Promise<void> {
    const g = this.game!;
    const now = Date.now();
    let at = this.meta.expired ? null : nextWake(g, now);
    // Chat cards in a lobby refresh their countdown every CARD_TICK_MS.
    const hasCards = !!this.meta.card || !!this.meta.inline?.length;
    if (at && g.phase === 'lobby' && hasCards) at = Math.min(at, now + CARD_TICK_MS);
    if (at) await this.ctx.storage.setAlarm(Math.max(at, now + 50));
    else await this.ctx.storage.deleteAlarm();
  }

  private async save(): Promise<void> {
    await this.ctx.storage.put({ g: this.game, meta: this.meta });
  }

  private send(ws: WebSocket, msg: ServerMsg): void {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      /* socket gone */
    }
  }

  private broadcast(): void {
    const g = this.game!;
    const now = Date.now();
    for (const ws of this.ctx.getWebSockets()) {
      const { id } = ws.deserializeAttachment() as Attachment;
      this.send(ws, { t: 'state', you: id, game: viewFor(g, id, now), now });
    }
  }

  // ---------- group chat lobby card ----------

  private joinLink(): string {
    return appLink(this.env, roomPayload(this.meta.roomId!, this.meta.card?.inviter ?? this.meta.inviter));
  }

  private liveSummary(): string | null {
    const g = this.game!;
    const L = this.L;
    const name = modeName(L, g.mode);
    const link = this.joinLink();
    if (g.phase === 'finished' || !g.players.length) return null;
    if (g.phase === 'lobby') {
      const secs = g.deadline ? ` · ⏱ ${Math.max(0, Math.round((g.deadline - Date.now()) / 1000))}s` : '';
      return `⏳ ${name} · ${t(L, 'card_joined', { n: g.players.length, m: g.cfg.maxPlayers })}${secs} · <a href="${link}">${t(L, 'card_join')}</a>\n    ${g.players.map((p) => esc(p.name)).join(', ')}`;
    }
    if (g.phase === 'placing') return `🛠 ${name} · ${t(L, 'card_placing_line')}\n    ${g.players.map((p) => esc(p.name)).join(', ')}`;
    const tag = (p: (typeof g.players)[number]) =>
      g.mode === 'teams' ? (p.team === 0 ? '🔵 ' : '🔴 ') : '';
    const roster = g.players
      .map((p) => (p.alive ? `${tag(p)}🚢${shipsAfloat(g, p)} ${esc(p.name)}` : `☠️ <s>${esc(p.name)}</s>`))
      .join(' · ');
    return `🔥 ${name} · <a href="${link}">${t(L, 'card_watch')}</a>\n    ${roster}`;
  }

  private async syncBoard(): Promise<void> {
    const card = this.meta.card!;
    await this.recording; // so the leaderboard includes the game that just ended
    await setLive(this.env.DB, card.chatId, this.meta.roomId!, this.liveSummary());
    await refreshBoard(this.env, card.chatId, card.title, false, this.L);
  }

  private info(key: Key, vars: Record<string, string>, except?: string): void {
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment() as Attachment;
      if (a.id !== except) this.send(ws, { t: 'info', msg: t(a.lang ?? 'en', key, vars) });
    }
  }

  /** Card / group language. */
  private get L(): Lang {
    return this.meta.lang ?? 'en';
  }

  private langFor(id: string): Lang {
    return this.meta.langs?.[id] ?? this.L;
  }

  /** Rematch proposed: invite players who have the game closed. */
  private async inviteRematch(by: string): Promise<void> {
    const g = this.game!;
    if (!this.env.BOT_TOKEN || !g.rematch) return;
    const asked = g.rematch.yes;
    await Promise.all(
      g.players
        .filter((p) => !p.bot && !asked.includes(p.id) && /^\d+$/.test(p.id) && this.ctx.getWebSockets(p.id).length === 0)
        .map((p) =>
          tg(this.env.BOT_TOKEN, 'sendMessage', {
            chat_id: Number(p.id),
            parse_mode: 'HTML',
            text: t(this.langFor(p.id), 'rematch_dm', { name: esc(by) }),
            reply_markup: { inline_keyboard: [[{ text: t(this.langFor(p.id), 'btn_open_rematch'), url: this.joinLink() }]] },
          }),
        ),
    );
  }

  /** Battle called: ping players who have the game closed, so they come back to place their ships. */
  private async notifyStart(): Promise<void> {
    const g = this.game!;
    if (!this.env.BOT_TOKEN) return;
    const others = (id: string) => g.players.filter((p) => p.id !== id).map((p) => esc(p.name));
    await Promise.all(
      g.players
        .filter((p) => !p.bot && /^\d+$/.test(p.id) && this.ctx.getWebSockets(p.id).length === 0)
        .map((p) =>
          tg(this.env.BOT_TOKEN, 'sendMessage', {
            chat_id: Number(p.id),
            parse_mode: 'HTML',
            text:
              t(this.langFor(p.id), 'start_dm', { names: others(p.id).join(', ') }) +
              '\n' +
              t(this.langFor(p.id), g.phase === 'placing' ? 'start_dm_place' : 'start_dm_live'),
            reply_markup: { inline_keyboard: [[{ text: t(this.langFor(p.id), 'btn_join_now'), url: this.joinLink() }]] },
          }),
        ),
    );
  }

  private async updateCard(): Promise<void> {
    const card = this.meta.card;
    const inline = this.meta.inline ?? [];
    const g = this.game!;
    if ((!card && !inline.length) || !this.env.BOT_TOKEN) return;
    const L = this.L;
    const mode = modeName(L, g.mode);
    const medals = ['🥇', '🥈', '🥉'];
    const roster =
      [...g.players]
        .sort((a, b) => (g.phase === 'finished' ? (a.place ?? 99) - (b.place ?? 99) : 0))
        .map((p, i) => {
          const icon =
            g.phase === 'finished'
              ? (medals[i] ?? `${i + 1}.`)
              : g.phase === 'playing'
                ? p.alive
                  ? '🚢'
                  : '☠️'
                : p.ready
                  ? '✅'
                  : '⏳';
          const team = g.mode === 'teams' ? (p.team === 0 ? '🔵 ' : '🔴 ') : '';
          return `${icon} ${team}${esc(p.name)}`;
        })
        .join('\n') || t(L, 'card_nobody');
    let status: string;
    let button: string;
    if (g.phase === 'lobby') {
      const open = g.cfg.maxPlayers - g.players.length;
      status = t(L, 'card_in', { n: g.players.length, m: g.cfg.maxPlayers, o: open });
      if (this.meta.expired) {
        status = t(L, 'card_expired');
      } else if (hasJoinTimer(g) && g.deadline) {
        const left = g.deadline - Date.now();
        status += '\n' + t(L, 'card_starts', { c: countdown(left, Math.max(LOBBY_MS, left)) });
        if (g.players.length < g.cfg.minPlayers) status += '\n' + t(L, 'card_bots');
      }
      button = t(L, 'btn_join');
    } else if (g.phase === 'placing') {
      status = t(L, 'card_placing');
      button = t(L, 'btn_watch');
    } else if (g.phase === 'playing') {
      status = t(L, 'card_progress');
      button = t(L, 'btn_watch');
    } else {
      status = t(L, 'card_over');
      button = t(L, 'rematch');
    }
    const body = {
      parse_mode: 'HTML',
      text: `<b>${mode}</b> · ${status}\n\n${roster}`,
      reply_markup: {
        inline_keyboard: [
          [
            { text: button, url: this.joinLink() },
            ...(g.phase === 'lobby' && hasJoinTimer(g) && g.deadline && !this.meta.expired ? [{ text: '⏱ +30s', callback_data: `ext:${this.meta.roomId}` }] : []),
          ],
        ],
      },
    };
    await Promise.all([
      card && tg(this.env.BOT_TOKEN, 'editMessageText', { ...body, chat_id: card.chatId, message_id: card.messageId }),
      ...inline.map((id) => tg(this.env.BOT_TOKEN, 'editMessageText', { ...body, inline_message_id: id })),
    ]);
  }

  private async postResults(): Promise<void> {
    const card = this.meta.card;
    const g = this.game!;
    if (!card || !this.env.BOT_TOKEN) return;
    const medals = ['🥇', '🥈', '🥉'];
    const lines = [...g.players]
      .sort((a, b) => (a.place ?? 99) - (b.place ?? 99))
      .map((p, i) => {
        const acc = p.shots ? Math.round((100 * p.hits) / p.shots) : 0;
        return `${medals[i] ?? `${i + 1}.`} ${t(this.L, 'results_row', { name: esc(p.name), k: p.kills, a: acc })}`;
      });
    await tg(this.env.BOT_TOKEN, 'sendMessage', {
      chat_id: card.chatId,
      parse_mode: 'HTML',
      text: `${t(this.L, 'results_title')}\n\n${lines.join('\n')}\n\n${t(this.L, 'results_top')}`,
      reply_markup: { inline_keyboard: [[{ text: t(this.L, 'rematch'), url: this.joinLink() }]] },
    });
  }
}
