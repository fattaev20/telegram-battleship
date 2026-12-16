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

interface Profile {
  me: Stats | null;
  rank: number | null;
  community: { players: number; activeToday: number; battlesToday: number; battlesTotal: number };
}

const pct = (a: number, b: number) => (b ? Math.round((100 * a) / b) : 0);

function StatsCard({ p }: { p: Profile }) {
  const me = p.me;
  if (!me || me.games === 0) {
    return (
      <section class="card center">
        <b>Welcome aboard, captain!</b>
        <p class="muted">Win your first battle to get on the leaderboard.</p>
      </section>
    );
  }
  const tiles: Array<[string, string | number, string]> = [
    ['🏆', me.wins, 'wins'],
    ['⚔️', me.games, 'battles'],
    ['📈', `${pct(me.wins, me.games)}%`, 'win rate'],
    ['🎯', `${pct(me.hits, me.shots)}%`, 'accuracy'],
    ['🔥', me.streak, `day streak · best ${me.best_streak}`],
    ['🌍', p.rank ? `#${p.rank}` : '–', 'world rank'],
  ];
  return (
    <section class="card">
      <div class="row between">
        <b>Your stats</b>
        {me.referrals > 0 && <span class="muted">👥 {me.referrals} recruited</span>}
      </div>
      <div class="tiles">
        {tiles.map(([icon, value, label]) => (
          <div class="tile" key={label}>
            <div class="tile-value">
              {icon} {value}
            </div>
            <div class="tile-label">{label}</div>
          </div>
        ))}
      </div>
    </section>
  );
}

interface Props {
  open: (room: string, opts?: { quick?: boolean; practice?: boolean }) => void;
  onTop: () => void;
}

export function Home({ open, onTop }: Props) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    getJson<Profile>('/api/me').then(setProfile, () => {});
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
        {profile && (
          <p class="muted">
            🌍 {profile.community.players} captains · {profile.community.activeToday} active today ·{' '}
            {profile.community.battlesToday} battles today
          </p>
        )}
      </header>
      <div class="stack">
        {profile && <StatsCard p={profile} />}
        <button class="btn primary big wide" disabled={busy} onClick={quick}>
          ⚡ Quick match
        </button>
        <button class="btn big wide" onClick={() => create('duel')}>
          ⚔️ Duel a friend
          <small>1v1 · 10×10</small>
        </button>
        <button class="btn big wide" onClick={() => create('ffa')}>
          💥 Battle Royale
          <small>3–6 players · one shot hits everyone</small>
        </button>
        <button class="btn big wide" onClick={() => create('teams')}>
          🤝 Team duel
          <small>2v2 or 3v3 · one fleet per team</small>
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
