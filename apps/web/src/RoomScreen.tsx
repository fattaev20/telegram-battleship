import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  type GameView,
  MODE_NAME,
  type PlayerView,
  RELOAD_MS,
  type Ship,
  canStartView,
  key,
  newRoomId,
  randomFleet,
  shipCells,
  validateFleet,
} from './game';
import { Board } from './Board';
import { useNow, useRoom } from './net';
import { askWriteAccess, haptic, share } from './tg';

const TEAM = [
  { name: '🔵 Blue', cls: 'team-blue' },
  { name: '🔴 Red', cls: 'team-red' },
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
        <p class="muted">{online ? 'Joining…' : 'Connecting…'}</p>
      </div>
    );
  }
  const me = game.players.find((p) => p.id === you);
  const royale = game.mode === 'ffa';
  return (
    <div class="screen">
      <header class="bar">
        <button class="link" onClick={onHome}>
          ← Home
        </button>
        <b>{MODE_NAME[game.mode]}</b>
        <span class={`dot ${online ? 'on' : ''}`} />
      </header>
      {error && <div class="toast">{error}</div>}
      {info && !error && <div class="toast info">{info}</div>}
      {game.phase === 'lobby' && <Lobby game={game} me={me} room={room} send={send} quick={quick} onLeave={onHome} />}
      {game.phase === 'placing' &&
        (royale ? <RoyalePlacing game={game} me={me} send={send} /> : <Placing game={game} me={me} send={send} />)}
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
      ⏱ {label}: <b>{secs}s</b>
    </div>
  );
}

function Roster({ game, me, send }: { game: GameView; me?: PlayerView; send: Send }) {
  const isHost = game.host === me?.id;
  const lobby = game.phase === 'lobby';
  const show = (p: PlayerView) => (
    <li key={p.id}>
      <span>
        {game.mode !== 'ffa' && (p.ready ? '✅ ' : '⏳ ')}
        {p.name}
        {p.id === game.host && <span class="tag">host</span>}
      </span>
      {isHost && lobby && p.id !== me?.id && (
        <button class="link danger" onClick={() => send({ t: 'kick', id: p.id })}>
          remove
        </button>
      )}
    </li>
  );
  if (game.mode === 'teams') {
    return (
      <div class="row" style={{ alignItems: 'flex-start' }}>
        {[0, 1].map((t) => (
          <ul class="roster" style={{ flex: 1 }} key={t}>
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
        <div class={`banner row between ${secs <= 10 ? 'warn' : ''}`}>
          <span>
            ⏱ Battle starts in <b>{secs}s</b>
          </span>
          {me && (
            <button class="btn small" onClick={() => (haptic.tap(), send({ t: 'extend' }))}>
              +30s
            </button>
          )}
        </div>
      )}
      <section class="card">
        <div class="row between">
          <b>
            Players {game.players.length}/{game.cfg.maxPlayers}
          </b>
          {!full && (
            <button class="btn small" onClick={() => send({ t: 'addBot' })}>
              + Bot
            </button>
          )}
        </div>
        <Roster game={game} me={me} send={send} />
        {!full && !quick && (
          <button class="btn primary wide" onClick={() => share(room)}>
            📨 Invite friends
          </button>
        )}
        {quick && game.players.length === 1 && <p class="muted">Looking for an opponent…</p>}
      </section>

      <section class="card">
        <b>How it works</b>
        <p class="muted">
          {game.mode === 'duel' && 'Take turns firing. A hit lets you shoot again. Sink all 5 enemy ships to win.'}
          {game.mode === 'teams' &&
            'Each team shares one fleet. Teammates take turns firing at the enemy fleet. A hit lets you shoot again.'}
          {game.mode === 'ffa' &&
            "Everyone's ships hide on one ocean. No turns: tap any cell to fire, 2 s reload after a miss, none after a hit. Last fleet afloat wins."}
        </p>
      </section>

      {me && game.mode !== 'ffa' && <FleetEditor game={game} me={me} send={send} />}

      {game.mode !== 'duel' && isHost && (
        <button class="btn primary wide big" disabled={!!startErr} onClick={() => send({ t: 'start' })}>
          {startErr ?? '🚀 Start now'}
        </button>
      )}
      {game.mode !== 'duel' && <p class="muted center-text">When time runs out, empty seats are filled with bots.</p>}
      {game.mode === 'duel' && <p class="muted center-text">Waiting for your opponent to join.</p>}
      {me && (
        <button
          class="btn wide"
          onClick={() => {
            send({ t: 'leave' });
            onLeave();
          }}
        >
          🚪 Leave (no loss)
        </button>
      )}
    </div>
  );
}

function Placing({ game, me, send }: { game: GameView; me?: PlayerView; send: Send }) {
  return (
    <div class="stack">
      <Countdown deadline={game.deadline} label={me?.ready ? 'Waiting for the others' : 'Place your ships'} warnAt={10} />
      <section class="card">
        <Roster game={game} me={me} send={send} />
      </section>
      {me && <FleetEditor game={game} me={me} send={send} />}
    </div>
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
      flash("Doesn't fit there. Ships can't touch.");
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
      if (tryFleet(fleet.map((f, i) => (i === sel ? { ...s, vertical: !s.vertical } : f)))) setSel(null);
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
        <b>{game.mode === 'teams' ? "Your team's fleet" : 'Your fleet'}</b>
        {!ready && (
          <button
            class="btn small"
            onClick={() => {
              haptic.tap();
              setSel(null);
              setFleet(randomFleet(game.cfg));
            }}
          >
            🔀 Shuffle
          </button>
        )}
      </div>
      {!ready && (
        <p class={`muted ${hint ? 'error' : ''}`}>
          {hint ??
            (sel === null
              ? `Tap a ship to move it.${game.mode === 'teams' ? ' Any teammate can arrange the fleet.' : ''}`
              : 'Tap an empty cell to move it there, or tap the ship again to rotate.')}
        </p>
      )}
      <Board
        size={game.cfg.size}
        ships={ready ? (holder?.ships ?? fleet) : fleet}
        focus={focus}
        onCell={ready ? undefined : onCell}
      />
      {ready ? (
        <button class="btn wide" onClick={() => send({ t: 'unready' })}>
          Change fleet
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
          ✅ Ready
        </button>
      )}
    </section>
  );
}

function RoyalePlacing({ game, me, send }: { game: GameView; me?: PlayerView; send: Send }) {
  return (
    <div class="stack">
      <Countdown deadline={game.deadline} label="Battle starts" />
      <section class="card">
        <b>Your 3 ships are on the shared ocean</b>
        <p class="muted">Everyone else's ships are hidden here too. Shuffle to move yours to a new spot.</p>
        <Board size={game.cfg.size} ships={me?.ships ?? []} />
        {me && !me.ready && (
          <div class="row">
            <button class="btn wide" onClick={() => (haptic.tap(), send({ t: 'shuffle' }))}>
              🔀 Shuffle
            </button>
            <button class="btn primary wide" onClick={() => (haptic.tap(), send({ t: 'ready' }))}>
              ✅ Ready
            </button>
          </div>
        )}
        {me?.ready && <p class="muted center-text">Ready! Waiting for the others…</p>}
      </section>
    </div>
  );
}

// ---------- battles ----------

function useHitFeedback(game: GameView, boardId?: string) {
  const last = useRef('');
  useEffect(() => {
    const sig = JSON.stringify(game.events);
    if (sig === last.current) return;
    last.current = sig;
    if (game.events.some((e) => e.target === boardId && e.result !== 'miss')) haptic.hit();
  }, [game.events]);
}

function TurnBattle({ game, me, send }: { game: GameView; me?: PlayerView; send: Send }) {
  const now = useNow();
  const mine = holderOf(game, me);
  useHitFeedback(game, mine?.id);
  const myTeam = me?.team ?? 0;
  const enemy = game.mode === 'teams' ? captain(game, 1 - myTeam) : game.players.find((p) => p.id !== me?.id);
  const secs = Math.max(0, Math.ceil((game.deadline - now) / 1000));
  const myTurn = !!me && game.turn === me.id;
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
  if (!me) status = '👀 Watching';
  else if (myTurn) status = '🎯 Your turn';
  else if (game.mode === 'teams' && shooter?.team === myTeam) status = `⏳ ${shooter.name} (your team) is aiming…`;
  else status = `⏳ ${shooter?.name ?? 'Enemy'} is aiming…`;

  const ev = game.events[0];
  return (
    <div class="stack">
      <div class="row between">
        <b>{status}</b>
        <span class={`timer ${secs <= 5 ? 'warn' : ''}`}>{secs}s</span>
      </div>
      {game.mode === 'teams' && <TeamOrder game={game} />}
      {enemy && (
        <section class="card">
          <b class={game.mode === 'teams' ? TEAM[enemy.team].cls : ''}>
            {game.mode === 'teams' ? `${TEAM[enemy.team].name} team` : enemy.name} · 🚢 {enemy.afloat} left
          </b>
          <Board
            size={game.cfg.size}
            ships={enemy.ships}
            marks={enemy.marks}
            focus={lastShots}
            onCell={myTurn ? (x, y) => (haptic.tap(), send({ t: 'fire', shot: { target: enemy.id, x, y } })) : undefined}
            dim={!myTurn}
          />
        </section>
      )}
      {ev && (
        <p class="muted center-text">
          {nameOf(game, ev.by)}:{' '}
          {ev.eliminated
            ? '💀 fleet destroyed!'
            : ev.result === 'sunk'
              ? '🔥 sunk a ship!'
              : ev.result === 'hit'
                ? '💥 hit, shoots again'
                : '🌊 miss'}
        </p>
      )}
      {mine && (
        <section class="card">
          <b>
            {game.mode === 'teams' ? "Your team's fleet" : 'Your fleet'} · 🚢 {mine.afloat} left
          </b>
          <Board size={game.cfg.size} ships={mine.ships} marks={mine.marks} focus={incoming} small />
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
          {p.name}
        </span>
      ))}
    </div>
  );
}

function RoyaleBattle({ game, me, send }: { game: GameView; me?: PlayerView; send: Send }) {
  const now = useNow(100);
  useHitFeedback(game, me?.id);
  const o = game.ocean!;
  const colors = useMemo(() => {
    const c: Record<string, string> = {};
    for (const [k, owner] of Object.entries(o.owners)) {
      const seat = game.players.findIndex((p) => p.id === owner);
      c[k] = COLORS[Math.max(0, seat) % COLORS.length];
    }
    return c;
  }, [o.owners]);
  const radar = useMemo(() => new Set(o.radar), [o.radar]);
  const tick = Math.floor(now / 500);
  const recent = useMemo(
    () => new Set(game.events.filter((e) => now - (e.at ?? 0) < 1500).map((e) => key(e.x, e.y))),
    [game.events, tick],
  );
  const reloadLeft = Math.max(0, (me?.reloadAt ?? 0) - now);
  const canFire = !!me?.alive && reloadLeft === 0;
  const sudden = o.radar.length > 0;
  const clock = Math.max(0, Math.ceil(((sudden ? o.endAt : o.nextRadar) - now) / 1000));
  const fmt = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

  const onCell = (x: number, y: number) => {
    if (!canFire) {
      haptic.lose();
      return;
    }
    haptic.tap();
    send({ t: 'fire', shot: { target: '', x, y } });
  };

  const feed = game.events.filter((e) => e.result !== 'miss').slice(-3).reverse();
  return (
    <div class="stack">
      <div class="row between">
        <b>{!me ? '👀 Watching' : !me.alive ? '☠️ You are out. Watching…' : canFire ? '🎯 Fire!' : '🔄 Reloading…'}</b>
        <span class={`timer ${sudden ? 'warn' : ''}`}>{sudden ? `⏱ ${fmt(clock)}` : `📡 ${fmt(clock)}`}</span>
      </div>
      {me?.alive && (
        <div class={`reload ${canFire ? 'ready' : ''}`}>
          <div style={{ width: `${100 - (100 * Math.min(reloadLeft, RELOAD_MS)) / RELOAD_MS}%` }} />
        </div>
      )}
      <p class="muted">
        {sudden
          ? '📡 Sudden death: radar reveals one cell of every fleet every 10 s. Most ships afloat at 0:00 wins.'
          : '📡 = time until sudden death. Your ships are grey; hits show the owner’s colour.'}
      </p>
      <Board
        size={game.cfg.size}
        ships={me?.ships ?? []}
        marks={o.marks}
        colors={colors}
        radar={radar}
        focus={recent}
        onCell={me?.alive ? onCell : undefined}
      />
      <div class="chips">
        {game.players.map((p, i) => (
          <span
            key={p.id}
            class={`chip ${p.alive ? '' : 'out'} ${p.id === me?.id ? 'me' : ''}`}
            style={{ '--c': COLORS[i % COLORS.length] }}
          >
            <span class="swatch" />
            {p.name} · 🚢{p.afloat}
          </span>
        ))}
      </div>
      {feed.length > 0 && (
        <ul class="log">
          {feed.map((e, i) => (
            <li key={i}>
              {e.eliminated
                ? `💀 ${nameOf(game, e.by)} knocked out ${nameOf(game, e.target)}!`
                : e.result === 'sunk'
                  ? `🔥 ${nameOf(game, e.by)} sank a ship of ${nameOf(game, e.target)}`
                  : `💥 ${nameOf(game, e.by)} hit ${nameOf(game, e.target)}`}
            </li>
          ))}
        </ul>
      )}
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
    if (me) (won ? haptic.win : haptic.lose)();
  }, []);
  const ranked = [...game.players].sort((a, b) => (a.place ?? 99) - (b.place ?? 99));
  const medals = ['🥇', '🥈', '🥉'];

  const brag = async () => {
    if (!me) return;
    // Result card links to a fresh duel room that we wait in.
    const next = newRoomId('duel');
    await share(next, `${me.shots}:${me.hits}:${won ? 1 : 0}`);
    onNewRoom(next);
  };

  return (
    <div class="stack">
      <section class="card center">
        <div class="huge">{!me ? '🏁' : won ? '🏆' : '⚓'}</div>
        <h2>
          {!me
            ? 'Battle over'
            : won
              ? 'Victory!'
              : game.mode === 'teams'
                ? `${TEAM[game.winnerTeam ?? 0].name} team wins`
                : 'Defeated'}
        </h2>
      </section>
      <section class="card">
        <ul class="roster">
          {ranked.map((p, i) => (
            <li key={p.id}>
              <span>
                {medals[i] ?? `${i + 1}.`} {game.mode === 'teams' && <span class={TEAM[p.team].cls}>● </span>}
                {p.name}
              </span>
              <span class="muted">
                {p.hits}/{p.shots} hits{p.kills ? ` · 💀${p.kills}` : ''}
              </span>
            </li>
          ))}
        </ul>
      </section>
      <RematchBox game={game} me={me} send={send} now={now} onHome={onHome} />
      {me && (
        <button class="btn wide" onClick={brag}>
          📣 Share result & challenge friends
        </button>
      )}
      <button class="btn wide" onClick={() => share(room)}>
        📨 Invite more players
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
        🔁 Rematch
      </button>
    );
  }
  const secs = Math.max(0, Math.ceil((r.deadline - now) / 1000));
  const humans = game.players.filter((p) => !p.bot);
  const yes = humans.filter((p) => r.yes.includes(p.id)).length;
  if (r.yes.includes(me.id)) {
    return (
      <div class="banner">
        🔁 Rematch: waiting for answers ({yes}/{humans.length} in) · <b>{secs}s</b>
      </div>
    );
  }
  if (r.no.includes(me.id)) return <div class="banner">You declined the rematch.</div>;
  return (
    <section class="card center">
      <b>🔁 {nameOf(game, r.by)} wants a rematch!</b>
      <p class="muted">{secs}s to answer. Declining or not answering doesn't count as a loss.</p>
      <div class="row" style={{ width: '100%' }}>
        <button class="btn primary wide" onClick={() => (haptic.tap(), send({ t: 'rematchAnswer', yes: true }))}>
          ✅ Accept
        </button>
        <button
          class="btn wide"
          onClick={() => {
            send({ t: 'rematchAnswer', yes: false });
            onHome();
          }}
        >
          🚪 Decline
        </button>
      </div>
    </section>
  );
}
