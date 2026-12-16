import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { type GameView, type PlayerView, type Ship, canStartView, key, newRoomId, randomFleet, shipCells, validateFleet } from './game';
import { Board } from './Board';
import { useNow, useRoom } from './net';
import { askWriteAccess, haptic, share } from './tg';

const MODE_TITLE = { duel: '⚔️ Duel', ffa: '💥 Free-for-all', teams: '🤝 Team battle' } as const;
const TEAM_NAME = ['🔵 Blue', '🔴 Red'];

interface Props {
  room: string;
  refId?: string;
  quick?: boolean;
  practice?: boolean;
  onHome: () => void;
  onNewRoom: (room: string) => void;
}

export function RoomScreen({ room, refId, quick, practice, onHome, onNewRoom }: Props) {
  const { game, you, error, info, online, pings, send } = useRoom(room, refId);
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
  return (
    <div class="screen">
      <header class="bar">
        <button class="link" onClick={onHome}>
          ← Home
        </button>
        <b>{MODE_TITLE[game.mode]}</b>
        <span class={`dot ${online ? 'on' : ''}`} />
      </header>
      {error && <div class="toast">{error}</div>}
      {info && !error && <div class="toast info">{info}</div>}
      {(game.phase === 'lobby' || game.phase === 'placing') && (
        <Lobby game={game} me={me} room={room} send={send} quick={quick} onLeave={onHome} />
      )}
      {game.phase === 'playing' && <Battle game={game} me={me} send={send} pings={pings} />}
      {game.phase === 'finished' && (
        <Results game={game} me={me} send={send} room={room} onNewRoom={onNewRoom} onHome={onHome} />
      )}
    </div>
  );
}

type Send = ReturnType<typeof useRoom>['send'];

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
  const now = useNow(500);
  const [fleet, setFleet] = useState<Ship[]>(() => randomFleet(game.cfg));
  const [sel, setSel] = useState<number | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const isHost = game.host === me?.id;
  const ready = !!me?.ready;
  const placing = game.phase === 'placing';
  const startErr = canStartView(game);
  const full = game.players.length >= game.cfg.maxPlayers;
  const secs = Math.max(0, Math.ceil((game.deadline - now) / 1000));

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

  // Tap a ship to pick it up, tap it again to rotate, tap an empty cell to move it there.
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
    <div class="stack">
      {placing && (
        <div class={`banner ${secs <= 10 ? 'warn' : ''}`}>
          ⏱ {ready ? 'Waiting for the others' : 'Place your ships'}: <b>{secs}s</b>
        </div>
      )}
      {!placing && game.mode !== 'duel' && game.deadline > 0 && (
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
          {!full && !placing && (
            <button class="btn small" onClick={() => send({ t: 'addBot' })}>
              + Bot
            </button>
          )}
        </div>
        <ul class="roster">
          {game.players.map((p) => (
            <li key={p.id}>
              <span>
                {game.mode === 'teams' && <span class="team">{TEAM_NAME[p.team]}</span>}
                {p.ready ? '✅' : '⏳'} {p.name}
                {p.id === game.host && <span class="tag">host</span>}
              </span>
              {isHost && !placing && p.id !== me?.id && (
                <button class="link danger" onClick={() => send({ t: 'kick', id: p.id })}>
                  remove
                </button>
              )}
            </li>
          ))}
        </ul>
        {!full && !quick && !placing && (
          <button class="btn primary wide" onClick={() => share(room)}>
            📨 Invite friends
          </button>
        )}
        {quick && game.players.length === 1 && <p class="muted">Looking for an opponent…</p>}
      </section>

      {me && (
        <section class="card">
          <div class="row between">
            <b>Your fleet</b>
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
              {hint ?? (sel === null ? 'Tap a ship to move it.' : 'Tap an empty cell to move it there, or tap the ship again to rotate.')}
            </p>
          )}
          <Board size={game.cfg.size} ships={ready ? me.ships : fleet} focus={focus} onCell={ready ? undefined : onCell} />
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
      )}

      {!placing && game.mode !== 'duel' && isHost && (
        <button class="btn primary wide big" disabled={!!startErr} onClick={() => send({ t: 'start' })}>
          {startErr ?? '🚀 Start now'}
        </button>
      )}
      {!placing && game.mode !== 'duel' && (
        <p class="muted center-text">When time runs out, empty seats are filled with bots.</p>
      )}
      {!placing && game.mode === 'duel' && <p class="muted center-text">Waiting for your opponent to join.</p>}
      {!placing && me && (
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

function Battle({ game, me, send, pings }: { game: GameView; me?: PlayerView; send: Send; pings: ReturnType<typeof useRoom>['pings'] }) {
  const now = useNow();
  const enemies = game.players.filter((p) => !me || p.team !== me.team);
  const [targetId, setTargetId] = useState<string | null>(null);
  const [pingMode, setPingMode] = useState(false);
  const target =
    enemies.find((p) => p.id === targetId && p.alive) ?? enemies.find((p) => p.alive) ?? enemies[0];
  const secs = Math.max(0, Math.ceil((game.deadline - now) / 1000));
  const sim = game.mode !== 'duel';
  const myTurn = !!me?.alive && (sim ? me.submitted < me.allowed : game.turn === me.id);

  // Feedback on what just happened to me.
  const lastEvents = useRef('');
  useEffect(() => {
    const sig = JSON.stringify(game.events);
    if (sig === lastEvents.current) return;
    lastEvents.current = sig;
    if (game.events.some((e) => e.target === me?.id && e.result !== 'miss')) haptic.hit();
  }, [game.events]);

  const pending = useMemo(
    () => new Set(game.myPending.filter((s) => s.target === target?.id).map((s) => key(s.x, s.y))),
    [game.myPending, target?.id],
  );
  const lastShots = useMemo(
    () => new Set(game.events.filter((e) => e.target === target?.id).map((e) => key(e.x, e.y))),
    [game.events, target?.id],
  );
  const myLastHits = useMemo(
    () => new Set(game.events.filter((e) => e.target === me?.id).map((e) => key(e.x, e.y))),
    [game.events, me?.id],
  );
  const pingCells = useMemo(
    () => new Set(pings.filter((p) => p.shot.target === target?.id && now - p.at < 4000).map((p) => key(p.shot.x, p.shot.y))),
    [pings, target?.id, now],
  );

  const onCell = (x: number, y: number) => {
    if (!target) return;
    haptic.tap();
    if (pingMode) send({ t: 'ping', shot: { target: target.id, x, y } });
    else send({ t: 'fire', shot: { target: target.id, x, y } });
  };

  const name = (id: string) => game.players.find((p) => p.id === id)?.name ?? '?';
  const waitingFor = game.players.filter((p) => p.alive && !p.bot && p.submitted < p.allowed).length;
  let status: string;
  if (!me) status = '👀 Watching';
  else if (!me.alive) status = '☠️ Your fleet is sunk. Watching…';
  else if (!sim) status = myTurn ? '🎯 Your turn' : `⏳ ${name(game.turn!)} is aiming…`;
  else if (myTurn) status = me.allowed > 1 ? `🎯 Fire ${me.allowed - me.submitted} shots (kill bonus!)` : '🎯 Pick your shot';
  else status = `⏳ Waiting for ${waitingFor} player${waitingFor === 1 ? '' : 's'}`;

  return (
    <div class="stack">
      <div class="row between">
        <b>{status}</b>
        <span class={`timer ${secs <= 5 ? 'warn' : ''}`}>{secs}s</span>
      </div>
      {sim && <p class="muted">Round {game.round}</p>}

      {enemies.length > 1 && (
        <div class="tabs">
          {enemies.map((p) => (
            <button
              key={p.id}
              class={`tab ${p.id === target?.id ? 'active' : ''} ${p.alive ? '' : 'dead'}`}
              onClick={() => setTargetId(p.id)}
            >
              {p.alive ? '' : '☠️ '}
              {p.name}
            </button>
          ))}
        </div>
      )}
      {target && (
        <section class="card">
          <div class="row between">
            <b>{target.name}</b>
            <span class="muted">
              {target.kills > 0 && `💀×${target.kills} `}
              {target.alive ? '' : 'sunk'}
            </span>
          </div>
          <Board
            size={game.cfg.size}
            ships={target.ships}
            marks={target.marks}
            pending={pending}
            pings={pingCells}
            focus={lastShots}
            onCell={myTurn && target.alive ? onCell : undefined}
            dim={!myTurn}
          />
          {game.mode === 'teams' && me?.alive && (
            <button class={`btn small ${pingMode ? 'primary' : ''}`} onClick={() => setPingMode(!pingMode)}>
              📍 {pingMode ? 'Ping mode on: tap a cell for your team' : 'Suggest a target to your team'}
            </button>
          )}
        </section>
      )}

      {game.events.length > 0 && (
        <ul class="log">
          {game.events.slice(-6).map((e, i) => (
            <li key={i}>
              {name(e.by)} → {name(e.target)}:{' '}
              {e.eliminated ? '💀 fleet destroyed!' : e.result === 'sunk' ? '🔥 sunk a ship' : e.result === 'hit' ? '💥 hit' : '🌊 miss'}
            </li>
          ))}
        </ul>
      )}

      {me && (
        <section class="card">
          <b>Your fleet</b>
          <Board size={game.cfg.size} ships={me.ships} marks={me.marks} focus={myLastHits} small />
        </section>
      )}
      {game.mode === 'teams' &&
        game.players
          .filter((p) => me && p.team === me.team && p.id !== me.id)
          .map((p) => (
            <section class="card" key={p.id}>
              <b>Ally: {p.name}</b>
              <Board size={game.cfg.size} ships={p.ships} marks={p.marks} small />
            </section>
          ))}
    </div>
  );
}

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
                ? `${TEAM_NAME[game.winnerTeam ?? 0]} team wins`
                : 'Defeated'}
        </h2>
      </section>
      <section class="card">
        <ul class="roster">
          {ranked.map((p, i) => (
            <li key={p.id}>
              <span>
                {medals[i] ?? `${i + 1}.`} {p.name}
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

function RematchBox({ game, me, send, now, onHome }: { game: GameView; me?: PlayerView; send: Send; now: number; onHome: () => void }) {
  const r = game.rematch;
  if (!me) return null;
  if (!r) {
    return (
      <button class="btn primary wide big" onClick={() => (haptic.tap(), send({ t: 'rematch' }))}>
        🔁 Rematch
      </button>
    );
  }
  const name = (id: string) => game.players.find((p) => p.id === id)?.name ?? '?';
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
      <b>🔁 {name(r.by)} wants a rematch!</b>
      <p class="muted">
        {secs}s to answer. Declining or not answering doesn't count as a loss.
      </p>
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
