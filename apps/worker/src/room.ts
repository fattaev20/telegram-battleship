import { DurableObject } from 'cloudflare:workers';
import {
  addBot,
  answerRematch,
  proposeRematch,
  settleRematch,
  addPlayer,
  advance,
  armLobby,
  extendLobby,
  hasJoinTimer,
  LOBBY_MS,
  botTurn,
  type ClientMsg,
  createGame,
  fire,
  type Game,
  getPlayer,
  key,
  shipCells,
  modeFromRoomId,
  randomFleet,
  removePlayer,
  type ServerMsg,
  setFleet,
  shouldAutoStart,
  simultaneous,
  start,
  timeout,
  viewFor,
} from '@battleship/shared';
import { recordGame } from './db';
import { refreshBoard, setLive } from './board';
import { appLink, type Env, roomPayload } from './env';
import { esc, tg } from './tg';

interface Card {
  chatId: number;
  messageId: number;
  title?: string;
  inviter?: number;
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
}

interface Attachment {
  id: string;
  name: string;
}

const BOT_DELAY_MS = 900;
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
      const { roomId, inlineMessageId, from } = (await req.json()) as { roomId: string; inlineMessageId: string; from: number };
      if (!this.ensure(roomId)) return new Response('bad room', { status: 400 });
      this.meta.inline = [...(this.meta.inline ?? []).filter((x) => x !== inlineMessageId), inlineMessageId].slice(-20);
      this.meta.inviter ??= from;
      await this.save();
      this.ctx.waitUntil(this.updateCard());
      return new Response('ok');
    }
    if (url.pathname === '/extend') {
      const g = this.game;
      const err = g ? extendLobby(g, Date.now()) : 'This battle is gone';
      if (!err) await this.commit(true);
      const secs = g ? Math.max(0, Math.round((g.deadline - Date.now()) / 1000)) : 0;
      return Response.json(err ? { error: err } : { secs });
    }
    if (url.pathname === '/init') {
      const { roomId, card } = (await req.json()) as { roomId: string; card: Card };
      if (!this.ensure(roomId)) return new Response('bad room', { status: 400 });
      this.meta.card = card;
      await this.commit(true);
      return new Response('ok');
    }

    const roomId = url.searchParams.get('room') ?? '';
    const g = this.ensure(roomId);
    if (!g) return new Response('bad room', { status: 400 });
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });

    const id = req.headers.get('x-user-id')!;
    const name = req.headers.get('x-user-name') ?? 'Player';
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server, [id]);
    server.serializeAttachment({ id, name } satisfies Attachment);

    if (this.meta.expired && g.phase === 'lobby') {
      // Someone tapped an expired card: reopen the lobby with a fresh countdown.
      this.meta.expired = false;
      g.deadline = 0;
    }
    const err = addPlayer(g, id, name);
    if (err) this.send(server, { t: 'error', msg: `${err}. You are watching.` });
    await this.commit(true);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const g = this.game;
    if (!g || typeof raw !== 'string') return;
    const me = ws.deserializeAttachment() as Attachment;
    let msg: ClientMsg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    const now = Date.now();
    const isHost = g.host === me.id;
    let err: string | null = null;
    let cardChanged = false;

    switch (msg.t) {
      case 'fleet':
        err = setFleet(g, me.id, msg.ships);
        cardChanged = true;
        break;
      case 'unready': {
        const p = getPlayer(g, me.id);
        if (p && (g.phase === 'lobby' || g.phase === 'placing')) p.ready = false;
        break;
      }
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
        if (isHost && msg.id !== me.id) removePlayer(g, msg.id);
        cardChanged = true;
        break;
      case 'ping':
        // Team mode: suggest a target to teammates.
        if (g.mode === 'teams') {
          const p = getPlayer(g, me.id);
          for (const ws2 of this.ctx.getWebSockets()) {
            const q = getPlayer(g, (ws2.deserializeAttachment() as Attachment).id);
            if (p && q && q.team === p.team) this.send(ws2, { t: 'ping', from: me.id, shot: msg.shot });
          }
        }
        return;
      case 'rematch': {
        const fresh = !g.rematch;
        err = proposeRematch(g, me.id, now);
        if (!err && fresh && g.rematch) this.ctx.waitUntil(this.inviteRematch(me.name));
        break;
      }
      case 'rematchAnswer':
        err = answerRematch(g, me.id, msg.yes);
        if (!err && !msg.yes) this.info(`${me.name} declined the rematch`, me.id);
        break;
      case 'leave':
        if (g.phase === 'lobby' && getPlayer(g, me.id)) {
          removePlayer(g, me.id);
          this.info(`${me.name} left`, me.id);
          cardChanged = true;
        }
        break;
    }
    if (err) this.send(ws, { t: 'error', msg: err });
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
    if (g.phase === 'finished') {
      if (g.rematch && now >= g.rematch.deadline - 250) {
        settleRematch(g, true);
        await this.commit(true);
      }
      return;
    }
    const due = now >= g.deadline - 250;
    let card = false;
    if (g.phase === 'lobby') {
      if (!g.deadline || this.meta.expired) return;
      if (due) {
        timeout(g, now);
        if (g.phase === 'lobby' && !g.players.some((p) => !p.bot)) this.meta.expired = true;
      }
      card = true; // refresh the countdown on chat cards
    } else if (g.phase === 'placing') {
      if (due) timeout(g, now);
    } else if (g.phase === 'playing') {
      if (!botTurn(g, now) && due) timeout(g, now);
    } else return;
    await this.commit(card);
  }

  /** Auto-start, persist, notify, schedule timers, record results. */
  private async commit(cardChanged: boolean): Promise<void> {
    const g = this.game!;
    const now = Date.now();
    armLobby(g, now, !!this.meta.card && !this.meta.expired);
    if (shouldAutoStart(g)) start(g, now);
    advance(g, now);
    const prevPhase = this.meta.phase ?? 'lobby';
    if (prevPhase === 'finished' && g.phase === 'lobby') {
      // Rematch settled: fresh bot fleets, results get recorded again next time.
      for (const p of g.players) if (p.bot) setFleet(g, p.id, randomFleet(g.cfg));
      this.meta.recorded = false;
      armLobby(g, now);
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
        this.meta.card && { chatId: this.meta.card.chatId, title: this.meta.card.title },
      ).catch((e) => console.error('record', e));
      this.ctx.waitUntil(this.recording);
      this.ctx.waitUntil(this.postResults());
    }

    await this.save();
    this.broadcast();
    await this.schedule();
    if (cardChanged) this.ctx.waitUntil(this.updateCard());
  }

  private async schedule(): Promise<void> {
    const g = this.game!;
    if (g.phase === 'placing') {
      await this.ctx.storage.setAlarm(g.deadline);
      return;
    }
    if (g.phase === 'finished' && g.rematch) {
      await this.ctx.storage.setAlarm(g.rematch.deadline);
      return;
    }
    if (g.phase === 'lobby' && g.deadline && !this.meta.expired) {
      const hasCards = !!this.meta.card || !!this.meta.inline?.length;
      await this.ctx.storage.setAlarm(hasCards ? Math.min(g.deadline, Date.now() + CARD_TICK_MS) : g.deadline);
      return;
    }
    if (g.phase !== 'playing') {
      await this.ctx.storage.deleteAlarm();
      return;
    }
    const botMoves = !simultaneous(g) && getPlayer(g, g.turn!)?.bot;
    await this.ctx.storage.setAlarm(botMoves ? Date.now() + BOT_DELAY_MS : g.deadline);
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
    for (const ws of this.ctx.getWebSockets()) {
      const { id } = ws.deserializeAttachment() as Attachment;
      this.send(ws, { t: 'state', you: id, game: viewFor(g, id) });
    }
  }

  // ---------- group chat lobby card ----------

  private joinLink(): string {
    return appLink(this.env, roomPayload(this.meta.roomId!, this.meta.card?.inviter ?? this.meta.inviter));
  }

  private liveSummary(): string | null {
    const g = this.game!;
    const name = g.mode === 'duel' ? '⚔️ Duel' : g.mode === 'teams' ? '🤝 Teams' : '💥 Free-for-all';
    const link = this.joinLink();
    if (g.phase === 'finished' || !g.players.length) return null;
    if (g.phase === 'lobby') {
      const secs = g.deadline ? ` · ⏱ ${Math.max(0, Math.round((g.deadline - Date.now()) / 1000))}s` : '';
      return `⏳ ${name} · ${g.players.length}/${g.cfg.maxPlayers} joined${secs} · <a href="${link}">join</a>\n    ${g.players.map((p) => esc(p.name)).join(', ')}`;
    }
    if (g.phase === 'placing') return `🛠 ${name} · placing ships\n    ${g.players.map((p) => esc(p.name)).join(', ')}`;
    const ships = (id: string) => {
      const p = g.players.find((q) => q.id === id)!;
      return (p.ships ?? []).filter((s) => !shipCells(s).every(([x, y]) => p.marks[key(x, y)] === 'sunk')).length;
    };
    const roster = g.players
      .map((p) => (p.alive ? `🚢${ships(p.id)} ${esc(p.name)}` : `☠️ <s>${esc(p.name)}</s>`))
      .join(' · ');
    const round = g.mode === 'duel' ? '' : ` · round ${g.round}`;
    return `🔥 ${name}${round} · <a href="${link}">watch</a>\n    ${roster}`;
  }

  private async syncBoard(): Promise<void> {
    const card = this.meta.card!;
    await this.recording; // so the leaderboard includes the game that just ended
    await setLive(this.env.DB, card.chatId, this.meta.roomId!, this.liveSummary());
    await refreshBoard(this.env, card.chatId, card.title);
  }

  private info(msg: string, except?: string): void {
    for (const ws of this.ctx.getWebSockets()) {
      if ((ws.deserializeAttachment() as Attachment).id !== except) this.send(ws, { t: 'info', msg });
    }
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
            text: `🔁 <b>${esc(by)}</b> wants a rematch!\nOpen the game within 30 seconds to accept or decline. No answer counts as a no, with no loss.`,
            reply_markup: { inline_keyboard: [[{ text: '🔁 Open rematch', url: this.joinLink() }]] },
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
              `⚓ <b>Your battle is starting!</b>\nAgainst ${others(p.id).join(', ')}.\n` +
              (g.phase === 'placing' ? 'You have 30 seconds to place your ships.' : 'Shots are already flying, jump in!'),
            reply_markup: { inline_keyboard: [[{ text: '⚔️ Join now', url: this.joinLink() }]] },
          }),
        ),
    );
  }

  private async updateCard(): Promise<void> {
    const card = this.meta.card;
    const inline = this.meta.inline ?? [];
    const g = this.game!;
    if ((!card && !inline.length) || !this.env.BOT_TOKEN) return;
    const modeName = g.mode === 'duel' ? '⚔️ Duel' : g.mode === 'teams' ? '🤝 Team battle' : '💥 Free-for-all';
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
        .join('\n') || '<i>Nobody yet. Be the first!</i>';
    let status: string;
    let button: string;
    if (g.phase === 'lobby') {
      const open = g.cfg.maxPlayers - g.players.length;
      status = `${g.players.length}/${g.cfg.maxPlayers} in · ${open} seat${open === 1 ? '' : 's'} left`;
      if (this.meta.expired) {
        status = 'Nobody joined in time ⌛\nTap Join to reopen it.';
      } else if (hasJoinTimer(g) && g.deadline) {
        const left = g.deadline - Date.now();
        status += `\n⏱ Starts in ${countdown(left, Math.max(LOBBY_MS, left))}`;
        if (g.players.length < g.cfg.minPlayers) status += `\n🤖 Empty seats get bots at 0:00`;
      }
      button = '⚓ Join battle';
    } else if (g.phase === 'placing') {
      status = 'Placing ships ⏱';
      button = '👀 Watch';
    } else if (g.phase === 'playing') {
      status = 'Battle in progress 🔥';
      button = '👀 Watch';
    } else {
      status = 'Battle over 🏁';
      button = '🔁 Rematch';
    }
    const body = {
      parse_mode: 'HTML',
      text: `<b>${modeName}</b> · ${status}\n\n${roster}`,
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
        return `${medals[i] ?? `${i + 1}.`} ${esc(p.name)} · ${p.kills} sunk fleets · ${acc}% accuracy`;
      });
    await tg(this.env.BOT_TOKEN, 'sendMessage', {
      chat_id: card.chatId,
      parse_mode: 'HTML',
      text: `🏁 <b>Battle results</b>\n\n${lines.join('\n')}\n\n/top for the group leaderboard`,
      reply_markup: { inline_keyboard: [[{ text: '🔁 Rematch', url: this.joinLink() }]] },
    });
  }
}
