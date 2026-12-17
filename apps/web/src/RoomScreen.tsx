import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  type GameView,
  modeName,
  type PlayerView,
  type Ship,
  canStartView,
  key,
  newRoomId,
  randomFleet,
  shipCells,
  validateFleet,
} from './game';
import { Board, type Fx } from './Board';
import { type Key, skinOf } from '@battleship/shared';
import { useNow, useRoom } from './net';
import { askWriteAccess, haptic, share } from './tg';
import { T, TE, lang } from './lang';
import { Badge } from './Badge';
import { canStory, shareInstagram, shareStory } from './story';
import { sfx } from './sound';

const TEAM = [
  { name: T('team_blue'), cls: 'team-blue' },
  { name: T('team_red'), cls: 'team-red' },
];
/** Battle Royale player colours, by seat. */
const COLORS = ['#ff9f0a', '#bf5af2', '#30d158', '#ff375f', '#64d2ff', '#ffd60a'];

type Send = ReturnType<typeof useRoom>['send'];

interface Props {
  room: string;
  refId?: string;
  quick?: boolean;
  practice?: boolean;
  onHome: () => void;
  onNewRoom: (room: string) => void;
}

export function RoomScreen({ room, refId, quick, practice, onHome, onNewRoom }: Props) {
  const { game, you, error, info, online, send } = useRoom(room, refId);
  const botAdded = useRef(false);
  useEffect(askWriteAccess, []);

  // Practice: add a bot right away. Quick match: fall back to a bot after 10 s alone.
  useEffect(() => {
    if (!game || game.phase !== 'lobby' || botAdded.current) return;
    if (practice && game.players.length === 1) {
      botAdded.current = true;
      send({ t: 'addBot' });
    } else if (quick && game.players.length === 1) {
      const t = setTimeout(() => {
        botAdded.current = true;
        send({ t: 'addBot' });
      }, 10_000);
      return () => clearTimeout(t);
    }
  }, [game?.players.length, game?.phase]);

  if (!game) {
    return (
      <div class="screen center">
        <div class="spinner" />
        <p class="muted">{online ? T('joining') : T('connecting')}</p>
      </div>
    );
  }
  const me = game.players.find((p) => p.id === you);
  const royale = game.mode === 'ffa';
  return (
    <div class="screen">
      <header class="bar">
        {me && (game.phase === 'lobby' || game.phase === 'placing') ? (
          <button
            class="link danger"
            onClick={() => {
              send({ t: 'leave' });
              onHome();
            }}
          >
            {T('leave')}
          </button>
        ) : (
          <button class="link" onClick={onHome}>
            {T('home')}
          </button>
        )}
        <b>{modeName(lang, game.mode)}</b>
        <span class={`dot ${online ? 'on' : ''}`} />
      </header>
      {error && <div class="toast">{TE(error)}</div>}
      {info && !error && <div class="toast info">{info}</div>}
      {game.phase === 'lobby' && <Lobby game={game} me={me} room={room} send={send} quick={quick} onLeave={onHome} />}
      {game.phase === 'placing' &&
        <Placing game={game} me={me} send={send} onLeave={onHome} />}
      {game.phase === 'playing' &&
        (royale ? <RoyaleBattle game={game} me={me} send={send} /> : <TurnBattle game={game} me={me} send={send} />)}
      {game.phase === 'finished' && (
        <Results game={game} me={me} send={send} room={room} onNewRoom={onNewRoom} onHome={onHome} />
      )}
    </div>
  );
}

// ---------- helpers ----------

const captain = (g: GameView, team: number) => g.players.find((p) => p.team === team);
/** The player view that holds my fleet (team captain in team duels). */
const holderOf = (g: GameView, me?: PlayerView) => (me && g.mode === 'teams' ? captain(g, me.team) : me);
const nameOf = (g: GameView, id: string) => g.players.find((p) => p.id === id)?.name ?? '?';

function Countdown({ deadline, label, warnAt = 5 }: { deadline: number; label: string; warnAt?: number }) {
  const now = useNow(250);
  const secs = Math.max(0, Math.ceil((deadline - now) / 1000));
  return (
    <div class={`banner ${secs <= warnAt ? 'warn' : ''}`}>
      <span>{label}</span>
      <span class="timer">{secs}s</span>
    </div>
  );
}

function Roster({ game, me, send }: { game: GameView; me?: PlayerView; send: Send }) {
  const isHost = game.host === me?.id;
  const lobby = game.phase === 'lobby';
  // Bots can be dropped by any player until the battle starts; people only by the host in the lobby.
  const canRemove = (p: PlayerView) =>
    !!me && p.id !== me.id && (p.bot ? lobby || game.phase === 'placing' : isHost && lobby);
  const show = (p: PlayerView) => (
    <li key={p.id}>
      <span class="who">
        <ShipThumb skin={p.fx} />
        {p.ready ? '✅ ' : '⏳ '}
        <Badge id={p.badge} />
        {p.name}
        {p.id === game.host && <span class="tag">{T('host')}</span>}
      </span>
      {canRemove(p) && (
        <button class="icon-btn" aria-label={T('remove')} title={T('remove')} onClick={() => send({ t: 'kick', id: p.id })}>
          ✕
        </button>
      )}
    </li>
  );
  if (game.mode === 'teams') {
    return (
      <div class="teams-grid">
        {[0, 1].map((t) => (
          <ul class="roster" key={t}>
            <li class={TEAM[t].cls}>
              <b>{TEAM[t].name}</b>
            </li>
            {game.players.filter((p) => p.team === t).map(show)}
          </ul>
        ))}
      </div>
    );
  }
  return <ul class="roster">{game.players.map(show)}</ul>;
}

// ---------- lobby & placement ----------

function Lobby({
  game,
  me,
  room,
  send,
  quick,
  onLeave,
}: {
  game: GameView;
  me?: PlayerView;
  room: string;
  send: Send;
  quick?: boolean;
  onLeave: () => void;
}) {
  const isHost = game.host === me?.id;
  const startErr = canStartView(game);
  const full = game.players.length >= game.cfg.maxPlayers;
  const now = useNow(500);
  const secs = Math.max(0, Math.ceil((game.deadline - now) / 1000));

  return (
    <div class="stack">
      {game.mode !== 'duel' && game.deadline > 0 && (
        <div class={`banner ${secs <= 10 ? 'warn' : ''}`}>
          <span>{T('starts_in')}</span>
          <span class="end">
            {me && (
              <button class="btn small tint" onClick={() => (haptic.tap(), send({ t: 'extend' }))}>
                +30s
              </button>
            )}
            <span class="timer">{secs}s</span>
          </span>
        </div>
      )}
      <section class="card">
        <div class="row between">
          <span class="card-title">{T('players_count', { n: game.players.length, m: game.cfg.maxPlayers })}</span>
          {!full && (
            <button class="btn small tint" onClick={() => send({ t: 'addBot' })}>
              {T('add_bot')}
            </button>
          )}
        </div>
        <Roster game={game} me={me} send={send} />
        {!full && !quick && (
          <button class="btn tint wide" onClick={() => share(room)}>
            {T('invite')}
          </button>
        )}
        {quick && game.players.length === 1 && <p class="muted">{T('looking')}</p>}
      </section>

      {me && <FleetEditor game={game} me={me} send={send} />}

      {game.mode !== 'duel' && isHost && (
        <button class="btn primary wide big" disabled={!!startErr} onClick={() => send({ t: 'start' })}>
          {startErr ?? T('start_now')}
        </button>
      )}
      <p class="muted center-text lines-2">{game.mode === 'duel' ? T('wait_opp') : T('bots_fill')}</p>

      <section class="card">
        <span class="card-title">{T('how')}</span>
        <p class="muted lines-5">{T(`how_${game.mode}`)}</p>
      </section>
      {me && <LeaveButton send={send} onLeave={onLeave} />}
    </div>
  );
}

function Placing({ game, me, send, onLeave }: { game: GameView; me?: PlayerView; send: Send; onLeave: () => void }) {
  return (
    <div class="stack">
      <Countdown deadline={game.deadline} label={me?.ready ? T('wait_others') : T('place_ships')} warnAt={10} />
      <section class="card">
        <Roster game={game} me={me} send={send} />
      </section>
      {me && <FleetEditor game={game} me={me} send={send} />}
      {me && <LeaveButton send={send} onLeave={onLeave} />}
    </div>
  );
}

function LeaveButton({ send, onLeave }: { send: Send; onLeave: () => void }) {
  return (
    <button
      class="btn ghost danger wide"
      onClick={() => {
        send({ t: 'leave' });
        onLeave();
      }}
    >
      {T('leave_no_loss')}
    </button>
  );
}

/** Tap a ship to pick it up, tap a cell to move it, tap it again to rotate. */
function FleetEditor({ game, me, send }: { game: GameView; me: PlayerView; send: Send }) {
  const holder = holderOf(game, me);
  const teamFleet = holder?.ships?.length ? holder.ships : null;
  const [fleet, setFleet] = useState<Ship[]>(() => teamFleet ?? randomFleet(game.cfg));
  const [sel, setSel] = useState<number | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const ready = me.ready;
  const placing = game.phase === 'placing';

  // A teammate changed the team fleet: show it.
  const sig = JSON.stringify(teamFleet);
  useEffect(() => {
    if (teamFleet && !ready) setFleet(teamFleet);
  }, [sig]);

  // Out of time: lock in whatever is on screen so the server doesn't pick a random layout.
  const fleetRef = useRef(fleet);
  fleetRef.current = fleet;
  useEffect(() => {
    if (!placing || ready) return;
    const t = setTimeout(() => send({ t: 'fleet', ships: fleetRef.current }), Math.max(0, game.deadline - Date.now() - 1500));
    return () => clearTimeout(t);
  }, [placing, ready, game.deadline]);

  const flash = (msg: string) => {
    haptic.lose();
    setHint(msg);
    setTimeout(() => setHint(null), 1500);
  };
  const tryFleet = (next: Ship[]) => {
    if (validateFleet(game.cfg, next)) {
      flash(T('no_fit'));
      return false;
    }
    setFleet(next);
    return true;
  };
  const shipAt = (x: number, y: number) => fleet.findIndex((s) => shipCells(s).some(([a, b]) => a === x && b === y));
  const onCell = (x: number, y: number) => {
    haptic.tap();
    const hit = shipAt(x, y);
    if (sel === null) {
      if (hit >= 0) setSel(hit);
      return;
    }
    if (hit === sel) {
      const s = fleet[sel];
      // Rotate in place, nudged back inside the board near the edges.
      const v = !s.vertical;
      const r = {
        ...s,
        vertical: v,
        x: Math.min(s.x, v ? game.cfg.size - 1 : game.cfg.size - s.len),
        y: Math.min(s.y, v ? game.cfg.size - s.len : game.cfg.size - 1),
      };
      if (tryFleet(fleet.map((f, i) => (i === sel ? r : f)))) setSel(null);
      return;
    }
    if (hit >= 0) {
      setSel(hit);
      return;
    }
    const s = fleet[sel];
    const nx = Math.min(x, s.vertical ? game.cfg.size - 1 : game.cfg.size - s.len);
    const ny = Math.min(y, s.vertical ? game.cfg.size - s.len : game.cfg.size - 1);
    if (tryFleet(fleet.map((f, i) => (i === sel ? { ...s, x: nx, y: ny } : f)))) setSel(null);
  };
  const focus = sel === null ? undefined : new Set(shipCells(fleet[sel]).map(([x, y]) => key(x, y)));

  return (
    <section class="card">
      <div class="row between">
        <span class="card-title">{game.mode === 'teams' ? T('team_fleet') : T('your_fleet')}</span>
        {!ready && (
          <button
            class="btn small tint"
            onClick={() => {
              haptic.tap();
              setSel(null);
              setFleet(randomFleet(game.cfg));
            }}
          >
            {T('shuffle')}
          </button>
        )}
      </div>
      {!ready && (
        <p class={`muted lines-2 ${hint ? 'error' : ''}`}>
          {hint ??
            (sel === null
              ? `${T('tap_ship')}${game.mode === 'teams' ? ` ${T('any_teammate')}` : ''}`
              : T('tap_cell'))}
        </p>
      )}
      <Board
        size={game.cfg.size}
        ships={ready ? (holder?.ships ?? fleet) : fleet}
        focus={focus}
        onCell={ready ? undefined : onCell}
      />
      {ready ? (
        <button class="btn tint wide" onClick={() => send({ t: 'unready' })}>
          {T('change_fleet')}
        </button>
      ) : (
        <button
          class="btn primary wide"
          onClick={() => {
            haptic.tap();
            setSel(null);
            send({ t: 'fleet', ships: fleet });
          }}
        >
          {T('ready')}
        </button>
      )}
    </section>
  );
}

// ---------- battles ----------

/** Haptics and sounds for shots, your turn and the last seconds of it. */
function useBattleFeedback(game: GameView, me: PlayerView | undefined, myTurn: boolean, secs: number) {
  const evKey = (e?: (typeof game.events)[number]) => (e ? `${game.events.length}:${e.by}:${e.target}:${e.x}:${e.y}:${e.at ?? ''}` : '');
  const last = useRef(evKey(game.events[0]));
  useEffect(() => {
    const ev = game.events[0];
    const k = evKey(ev);
    if (!ev || k === last.current) return;
    last.current = k;
    const hurt = ev.target === me?.id || (game.mode === 'teams' && game.players.find((p) => p.id === ev.target)?.team === me?.team);
    if (hurt && ev.result !== 'miss') haptic.hit();
    const land = () => (ev.result === 'sunk' || ev.eliminated ? sfx.sunk() : ev.result === 'hit' ? sfx.hit() : sfx.miss());
    // Your own cannon already fired on tap; others' shots fire first, then land.
    if (ev.by === me?.id) land();
    else {
      sfx.fire();
      setTimeout(land, 180);
    }
  }, [game.events]);
  const wasMine = useRef(myTurn);
  useEffect(() => {
    if (myTurn && !wasMine.current) sfx.turn();
    wasMine.current = myTurn;
  }, [myTurn]);
  useEffect(() => {
    if (myTurn && secs > 0 && secs <= 5) sfx.tick();
  }, [secs, myTurn]);
}

/** Latest shot's hit effect, for the board it landed on (shooter's design emoji). */
function fxFor(game: GameView, boardId?: string): Fx | undefined {
  const ev = game.events[0];
  if (!ev || !boardId || ev.target !== boardId || ev.result === 'miss') return undefined;
  const by = game.players.find((p) => p.id === ev.by);
  return { cells: new Set([key(ev.x, ev.y)]), emoji: skinOf(by?.fx).fx, id: `${ev.by}:${ev.x}:${ev.y}:${game.events.length}:${ev.at ?? ''}` };
}

function TurnBattle({ game, me, send }: { game: GameView; me?: PlayerView; send: Send }) {
  const now = useNow();
  const mine = holderOf(game, me);
  const myTeam = me?.team ?? 0;
  const enemy = game.mode === 'teams' ? captain(game, 1 - myTeam) : game.players.find((p) => p.id !== me?.id);
  const secs = Math.max(0, Math.ceil((game.deadline - now) / 1000));
  const myTurn = !!me && game.turn === me.id;
  useBattleFeedback(game, me, myTurn, secs);
  const shooter = game.players.find((p) => p.id === game.turn);

  const lastShots = useMemo(
    () => new Set(game.events.filter((e) => e.target === enemy?.id).map((e) => key(e.x, e.y))),
    [game.events, enemy?.id],
  );
  const incoming = useMemo(
    () => new Set(game.events.filter((e) => e.target === mine?.id).map((e) => key(e.x, e.y))),
    [game.events, mine?.id],
  );

  let status: string;
  if (!me) status = T('watching');
  else if (myTurn) status = T('your_turn');
  else if (game.mode === 'teams' && shooter?.team === myTeam) status = T('teammate_aiming', { name: shooter.name });
  else status = T('aiming', { name: shooter?.name ?? T('enemy') });

  const ev = game.events[0];
  return (
    <div class="stack">
      <div class={`banner ${myTurn ? 'go' : ''} ${myTurn && secs <= 5 ? 'warn' : ''}`}>
        <span>{status}</span>
        <span class="timer">{secs}s</span>
      </div>
      {game.mode === 'teams' && <TeamOrder game={game} />}
      {enemy && (
        <section class="card">
          <div class="enemy-head">
            <ShipThumb skin={enemy.skin} big />
            <div class="enemy-text">
              <span class={`card-title one-line ${game.mode === 'teams' ? TEAM[enemy.team].cls : ''}`}>
                {game.mode === 'teams' ? (
                  T('team_name', { team: TEAM[enemy.team].name })
                ) : (
                  <>
                    <Badge id={enemy.badge} />
                    {enemy.name}
                  </>
                )}
              </span>
              <DesignTag skin={enemy.skin} />
            </div>
            <span class="muted">{T('ships_left', { n: enemy.afloat })}</span>
          </div>
          <Board
            size={game.cfg.size}
            ships={enemy.ships}
            fx={fxFor(game, enemy.id)}
            marks={enemy.marks}
            focus={lastShots}
            onCell={myTurn ? (x, y) => (haptic.tap(), sfx.fire(), send({ t: 'fire', shot: { target: enemy.id, x, y } })) : undefined}
            dim={!myTurn}
          />
        </section>
      )}
      <p class="feed">
        {ev &&
          `${nameOf(game, ev.by)}: ${
            ev.eliminated ? T('ev_destroyed') : ev.result === 'sunk' ? T('ev_sunk') : ev.result === 'hit' ? T('ev_hit') : T('ev_miss')
          }`}
      </p>
      {mine && (
        <section class="card">
          <div class="row between">
            <span class="card-title">{game.mode === 'teams' ? T('team_fleet') : T('your_fleet')}</span>
            <span class="muted">{T('ships_left', { n: mine.afloat })}</span>
          </div>
          <Board size={game.cfg.size} ships={mine.ships} fx={fxFor(game, mine.id)} marks={mine.marks} focus={incoming} small />
        </section>
      )}
    </div>
  );
}

function TeamOrder({ game }: { game: GameView }) {
  return (
    <div class="chips">
      {game.players.map((p) => (
        <span key={p.id} class={`chip ${TEAM[p.team].cls} ${p.id === game.turn ? 'me' : ''}`}>
          {p.id === game.turn ? '🎯 ' : ''}
          <Badge id={p.badge} />
          {p.name}
        </span>
      ))}
    </div>
  );
}

/** Battle Royale: one map split into a zone per player. */
function RoyaleBattle({ game, me, send }: { game: GameView; me?: PlayerView; send: Send }) {
  const now = useNow();
  const myTurn = !!me && me.alive && game.turn === me.id;
  const secs = Math.max(0, Math.ceil((game.deadline - now) / 1000));
  useBattleFeedback(game, me, myTurn, secs);
  const shooter = game.players.find((p) => p.id === game.turn);
  const ev = game.events[0];

  return (
    <div class="stack">
      <div class={`banner ${myTurn ? 'go' : ''} ${myTurn && secs <= 5 ? 'warn' : ''}`}>
        <span>
          {!me
            ? T('watching')
            : !me.alive
              ? T('you_out')
              : myTurn
                ? T('your_turn_zone')
                : T('aiming', { name: shooter?.name ?? '…' })}
        </span>
        <span class="timer">{secs}s</span>
      </div>
      <p class="feed">
        {ev &&
          `${nameOf(game, ev.by)} → ${nameOf(game, ev.target)}: ${
            ev.eliminated ? T('ev_destroyed') : ev.result === 'sunk' ? T('ev_sunk') : ev.result === 'hit' ? T('ev_hit') : T('ev_miss')
          }`}
      </p>
      <div class="zones">
        {game.players.map((p, i) => {
          const mine = p.id === me?.id;
          const canFire = myTurn && !mine && p.alive;
          const focus = new Set(game.events.filter((e) => e.target === p.id).map((e) => key(e.x, e.y)));
          return (
            <section
              key={p.id}
              class={`zone ${mine ? 'mine' : ''} ${p.alive ? '' : 'out'} ${p.id === game.turn ? 'turn' : ''}`}
              style={{ '--c': COLORS[i % COLORS.length] }}
            >
              <div class="zone-head">
                <ShipThumb skin={p.skin} />
                <b class="name-badge">
                  <Badge id={p.badge} />
                  {mine ? T('you') : p.name}
                </b>
                <span class="muted">{p.alive ? `🚢 ${p.afloat}` : '💀'}</span>
              </div>
              <Board
                size={game.cfg.size}
                ships={p.ships}
                fx={fxFor(game, p.id)}
                marks={p.marks}
                focus={focus}
                onCell={canFire ? (x, y) => (haptic.tap(), sfx.fire(), send({ t: 'fire', shot: { target: p.id, x, y } })) : undefined}
                dim={!canFire && !mine}
              />
            </section>
          );
        })}
      </div>
    </div>
  );
}

// ---------- results ----------

function Results({
  game,
  me,
  send,
  room,
  onNewRoom,
  onHome,
}: {
  game: GameView;
  me?: PlayerView;
  send: Send;
  room: string;
  onNewRoom: (r: string) => void;
  onHome: () => void;
}) {
  const now = useNow(500);
  const won = !!me && me.team === game.winnerTeam;
  useEffect(() => {
    if (me) {
      (won ? haptic.win : haptic.lose)();
      (won ? sfx.win : sfx.lose)();
    }
  }, []);
  const ranked = [...game.players].sort((a, b) => (a.place ?? 99) - (b.place ?? 99));
  const medals = ['🥇', '🥈', '🥉'];
  const champ = ranked[0]?.place === 1 ? ranked[0] : undefined;

  const brag = async () => {
    if (!me) return;
    // Result card links to a fresh duel room that we wait in.
    const next = newRoomId('duel');
    await share(next, `${me.shots}:${me.hits}:${won ? 1 : 0}`);
    onNewRoom(next);
  };

  const [storyBusy, setStoryBusy] = useState(false);
  const [igNote, setIgNote] = useState('');
  const [pickStory, setPickStory] = useState(false);
  const insta = async () => {
    if (!me) return;
    setStoryBusy(true);
    setIgNote('');
    try {
      if ((await shareInstagram(game, me, won)) === 'saved') setIgNote(T('ig_saved'));
    } catch (e) {
      console.error('instagram', e);
    } finally {
      setStoryBusy(false);
    }
  };
  const story = async () => {
    if (!me) return;
    setStoryBusy(true);
    try {
      await shareStory(game, me, won);
    } catch (e) {
      console.error('story', e);
    } finally {
      setStoryBusy(false);
    }
  };

  return (
    <div class="stack">
      <h2 class="result-title">
        {!me ? '🏁 ' : won ? '🏆 ' : '⚓ '}
        {!me
          ? T('battle_over')
          : won
            ? T('victory')
            : game.mode === 'teams'
              ? T('team_wins', { team: TEAM[game.winnerTeam ?? 0].name })
              : T('defeated')}
      </h2>
      {champ && <WinnerShip skin={champ.fx} name={champ.name} />}
      <section class="card">
        <ul class="roster">
          {ranked.map((p, i) => (
            <li key={p.id}>
              <span class="who">
                {medals[i] ?? `${i + 1}.`} <ShipThumb skin={p.fx} />
                {game.mode === 'teams' && <span class={TEAM[p.team].cls}>● </span>}
                <Badge id={p.badge} />
                {p.name}
              </span>
              <span class="muted">
                {T('hits_of', { h: p.hits, s: p.shots })}{p.kills ? ` · 💀${p.kills}` : ''}
              </span>
            </li>
          ))}
        </ul>
      </section>
      <RematchBox game={game} me={me} send={send} now={now} onHome={onHome} />
      {me &&
        (pickStory ? (
          <div class="row">
            <button class="btn tint" style={{ flex: 1 }} disabled={storyBusy} onClick={() => (setPickStory(false), story())}>
              {T('story_tg')}
            </button>
            <button class="btn tint" style={{ flex: 1 }} disabled={storyBusy} onClick={() => (setPickStory(false), insta())}>
              {T('story_ig')}
            </button>
          </div>
        ) : (
          <button class="btn tint wide" disabled={storyBusy} onClick={() => (canStory() ? setPickStory(true) : insta())}>
            {T('btn_story')}
          </button>
        ))}
      {igNote && <p class="muted center-text lines-2">{igNote}</p>}
      {me && (
        <button class="btn tint wide" onClick={brag}>
          {T('share_result')}
        </button>
      )}
      <button class="btn ghost wide" onClick={() => share(room)}>
        {T('invite_more')}
      </button>
    </div>
  );
}

function RematchBox({
  game,
  me,
  send,
  now,
  onHome,
}: {
  game: GameView;
  me?: PlayerView;
  send: Send;
  now: number;
  onHome: () => void;
}) {
  const r = game.rematch;
  if (!me) return null;
  if (!r) {
    return (
      <button class="btn primary wide big" onClick={() => (haptic.tap(), send({ t: 'rematch' }))}>
        {T('rematch')}
      </button>
    );
  }
  const secs = Math.max(0, Math.ceil((r.deadline - now) / 1000));
  const humans = game.players.filter((p) => !p.bot);
  const yes = humans.filter((p) => r.yes.includes(p.id)).length;
  if (r.yes.includes(me.id)) {
    return (
      <div class="banner solo">
        {T('rematch_wait', { yes, n: humans.length })} · <b>{secs}s</b>
      </div>
    );
  }
  if (r.no.includes(me.id)) return <div class="banner solo">{T('rematch_declined')}</div>;
  return (
    <section class="card center">
      <b>{T('rematch_wants', { name: nameOf(game, r.by) })}</b>
      <p class="muted lines-2">{T('rematch_hint', { s: secs })}</p>
      <div class="row" style={{ width: '100%' }}>
        <button class="btn primary wide" onClick={() => (haptic.tap(), send({ t: 'rematchAnswer', yes: true }))}>
          {T('accept')}
        </button>
        <button
          class="btn wide"
          onClick={() => {
            send({ t: 'rematchAnswer', yes: false });
            onHome();
          }}
        >
          {T('decline')}
        </button>
      </div>
    </section>
  );
}

/** Opponent's ship design name. */
function DesignTag({ skin }: { skin?: string }) {
  const s = skinOf(skin);
  return (
    <span class="design-tag">
      {s.fx} {T(`skin_${s.id}` as Key)}
    </span>
  );
}

/** Small round picture of a player's ship design. */
function ShipThumb({ skin, big }: { skin?: string; big?: boolean }) {
  const s = skinOf(skin);
  return (
    <span
      class={`ship-thumb${big ? ' big' : ''}`}
      role="img"
      aria-label={T(`skin_${s.id}` as Key)}
      style={{ backgroundImage: `url(/ships/${s.id}.jpg)` }}
    />
  );
}

/** The winner's ship picture on the left, who won and with which ship on the right. */
function WinnerShip({ skin, name }: { skin?: string; name: string }) {
  const s = skinOf(skin);
  return (
    <div class="winner-ship">
      <img src={`/ships/${s.id}.jpg`} alt="" />
      <dl>
        <dt>🏆 {T('res_winner')}</dt>
        <dd class="one-line">{name}</dd>
        <dt>🚢 {T('res_ship')}</dt>
        <dd>
          <span class={`ship-chip one-line chip-${s.id}`}>{T(`skin_${s.id}` as Key)}</span>
        </dd>
      </dl>
    </div>
  );
}
