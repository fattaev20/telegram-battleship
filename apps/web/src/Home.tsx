import { useEffect, useState } from 'preact/hooks';
import { type Mode, newRoomId } from './game';
import { getJson } from './tg';

interface Stats {
  games: number;
  wins: number;
  shots: number;
  hits: number;
  streak: number;
  best_streak: number;
  referrals: number;
}

interface Props {
  open: (room: string, opts?: { quick?: boolean; practice?: boolean }) => void;
  onTop: () => void;
}

export function Home({ open, onTop }: Props) {
  const [stats, setStats] = useState<Stats | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    getJson<Stats | null>('/api/me').then(setStats, () => {});
  }, []);

  const create = (mode: Mode) => open(newRoomId(mode));
  const quick = async () => {
    setBusy(true);
    try {
      const { room } = await getJson<{ room: string }>('/api/quick');
      open(room, { quick: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div class="screen">
      <header class="hero">
        <div class="logo">⚓</div>
        <h1>Battleship</h1>
        {stats && stats.games > 0 && (
          <div class="stats">
            <span>
              🏆 <b>{stats.wins}</b> wins
            </span>
            <span>
              🎯 <b>{stats.shots ? Math.round((100 * stats.hits) / stats.shots) : 0}%</b>
            </span>
            <span>
              🔥 <b>{stats.streak}</b> day streak
            </span>
            {stats.referrals > 0 && (
              <span>
                👥 <b>{stats.referrals}</b> recruits
              </span>
            )}
          </div>
        )}
      </header>
      <div class="stack">
        <button class="btn primary big wide" disabled={busy} onClick={quick}>
          ⚡ Quick match
        </button>
        <button class="btn big wide" onClick={() => create('duel')}>
          ⚔️ Duel a friend
          <small>1v1 · 10×10</small>
        </button>
        <button class="btn big wide" onClick={() => create('ffa')}>
          💥 Free-for-all
          <small>3–6 players · last fleet wins</small>
        </button>
        <button class="btn big wide" onClick={() => create('teams')}>
          🤝 Team battle
          <small>2v2 or 3v3</small>
        </button>
        <div class="row">
          <button class="btn wide" onClick={() => open(newRoomId('duel'), { practice: true })}>
            🤖 Practice
          </button>
          <button class="btn wide" onClick={onTop}>
            🏆 Leaderboard
          </button>
        </div>
        <p class="muted center-text">Tip: add the bot to a group and send /battle</p>
      </div>
    </div>
  );
}

export function Top({ onBack }: { onBack: () => void }) {
  const [data, setData] = useState<{
    players: Array<{ id: number; name: string; wins: number; games: number }>;
    groups: Array<{ chat_id: number; title: string; games: number }>;
  } | null>(null);
  const [tab, setTab] = useState<'players' | 'groups'>('players');
  useEffect(() => {
    getJson<typeof data>('/api/top').then(setData, () => {});
  }, []);
  const medals = ['🥇', '🥈', '🥉'];
  return (
    <div class="screen">
      <header class="bar">
        <button class="link" onClick={onBack}>
          ← Home
        </button>
        <b>🏆 Leaderboard</b>
        <span />
      </header>
      <div class="tabs">
        <button class={`tab ${tab === 'players' ? 'active' : ''}`} onClick={() => setTab('players')}>
          Players
        </button>
        <button class={`tab ${tab === 'groups' ? 'active' : ''}`} onClick={() => setTab('groups')}>
          Groups
        </button>
      </div>
      <section class="card">
        {!data ? (
          <div class="spinner" />
        ) : (
          <ul class="roster">
            {(tab === 'players' ? data.players : data.groups).map((r, i) => (
              <li key={i}>
                <span>
                  {medals[i] ?? `${i + 1}.`} {'name' in r ? r.name : r.title}
                </span>
                <span class="muted">{'wins' in r ? `${r.wins} wins` : `${r.games} battles`}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
