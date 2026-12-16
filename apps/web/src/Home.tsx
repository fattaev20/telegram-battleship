import { useEffect, useState } from 'preact/hooks';
import { type Mode, newRoomId } from './game';
import { SKINS, type Key, nextSkin, skinColor } from '@battleship/shared';
import { getJson, invite, postJson } from './tg';
import { LANGS, LANG_LABEL } from './game';
import { T, lang, setLang } from './lang';

interface Stats {
  games: number;
  wins: number;
  shots: number;
  hits: number;
  streak: number;
  best_streak: number;
  referrals: number;
  skin: string | null;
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
        <b>{T('welcome')}</b>
        <p class="muted lines-2">{T('first_win')}</p>
      </section>
    );
  }
  const tiles: Array<[string, string | number, string]> = [
    ['🏆', me.wins, T('t_wins')],
    ['⚔️', me.games, T('t_battles')],
    ['📈', `${pct(me.wins, me.games)}%`, T('t_win_rate')],
    ['🎯', `${pct(me.hits, me.shots)}%`, T('t_accuracy')],
    ['🔥', me.streak, T('t_streak', { n: me.best_streak })],
    ['🌍', p.rank ? `#${p.rank}` : '–', T('t_rank')],
  ];
  return (
    <section class="card">
      <div class="row between">
        <span class="card-title">{T('your_stats')}</span>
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

/** Referral rewards: fleet colours unlocked by friends who played, plus the invite button. */
function Rewards({ p, onPick }: { p: Profile; onPick: (skin: string) => void }) {
  const friends = p.me?.referrals ?? 0;
  const current = p.me?.skin ?? '';
  const next = nextSkin(friends);
  const options = [{ id: '', need: 0, color: 'var(--ship)' }, ...SKINS];
  return (
    <section class="card">
      <div class="row between">
        <span class="card-title">{T('fleet_colors')}</span>
        <span class="muted">{T('friends_played', { n: friends })}</span>
      </div>
      <div class="skins">
        {options.map((s) => {
          const locked = friends < s.need;
          return (
            <button
              key={s.id}
              class={`skin ${s.id === current ? 'on' : ''} ${locked ? 'locked' : ''}`}
              style={{ '--c': s.id ? skinColor(s.id) : s.color }}
              disabled={locked}
              onClick={() => s.id !== current && onPick(s.id)}
            >
              <span class="dot">{locked ? '🔒' : ''}</span>
              {locked ? `👥 ${s.need}` : T(`skin_${s.id || 'default'}` as Key)}
            </button>
          );
        })}
      </div>
      {next ? (
        <>
          <div class="progress">
            <span style={{ width: `${(100 * friends) / next.need}%` }} />
          </div>
          <p class="muted lines-2">
            {T('next_reward', { n: next.need - friends, skin: T(`skin_${next.id}` as Key) })}. {T('rewards_how')}
          </p>
        </>
      ) : (
        <p class="muted">{T('all_rewards')}</p>
      )}
      <button class="btn primary wide" onClick={invite}>
        {T('btn_invite')}
      </button>
    </section>
  );
}

interface Props {
  refId?: string;
  open: (room: string, opts?: { quick?: boolean; practice?: boolean }) => void;
  onTop: () => void;
}

/** Big list row: emoji icon, title and subtitle, chevron. The label's leading emoji becomes the icon. */
function Option({ label, sub, onClick }: { label: string; sub: string; onClick: () => void }) {
  const [icon, ...rest] = label.split(' ');
  return (
    <button class="option" onClick={onClick}>
      <span class="opt-icon">{icon}</span>
      <span class="opt-text">
        <b>{rest.join(' ')}</b>
        <small>{sub}</small>
      </span>
      <span class="chev">›</span>
    </button>
  );
}

export function Home({ open, onTop, refId }: Props) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    getJson<Profile>('/api/me', refId ? { ref: refId } : {}).then(setProfile, () => {});
  }, []);
  const pick = (skin: string) => {
    if (!profile?.me) return;
    const before = profile;
    setProfile({ ...profile, me: { ...profile.me, skin } });
    postJson('/api/skin', { skin }).catch(() => setProfile(before));
  };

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
        <h1>{T('title')}</h1>
        {profile && (
          <p class="muted one-line">
            {T('community', { p: profile.community.players, b: profile.community.battlesTotal })}
          </p>
        )}
      </header>
      <div class="stack">
        {profile && <StatsCard p={profile} />}
        <button class="btn primary big wide" disabled={busy} onClick={quick}>
          {T('quick')}
        </button>
        <div class="section-label">{T('play_with_friends')}</div>
        <Option label={T('duel_friend')} sub={T('duel_sub')} onClick={() => create('duel')} />
        <Option label={T('mode_ffa')} sub={T('ffa_sub')} onClick={() => create('ffa')} />
        <Option label={T('mode_teams')} sub={T('teams_sub')} onClick={() => create('teams')} />
        <div class="row">
          <button class="btn tint wide" onClick={() => open(newRoomId('duel'), { practice: true })}>
            {T('practice')}
          </button>
          <button class="btn tint wide" onClick={onTop}>
            {T('leaderboard')}
          </button>
        </div>
        {profile && <Rewards p={profile} onPick={pick} />}
        <p class="muted center-text lines-2">{T('tip')}</p>
        <div class="row center-row">
          {LANGS.map((l) => (
            <button key={l} class={`btn small ${l === lang ? 'primary' : ''}`} onClick={() => l !== lang && setLang(l)}>
              {LANG_LABEL[l]}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export function Top({ onBack }: { onBack: () => void }) {
  const [data, setData] = useState<{
    players: Array<{ name: string; wins: number; games: number; me: boolean }>;
    groups: Array<{ title: string | null; games: number }>;
  } | null>(null);
  const [tab, setTab] = useState<'players' | 'groups'>('players');
  useEffect(() => {
    getJson<typeof data>('/api/top').then(setData, () => {});
  }, []);
  const medals = ['🥇', '🥈', '🥉'];
  const rows =
    data &&
    (tab === 'players'
      ? data.players.map((r, i) => ({ key: `p${i}`, name: r.name, value: r.wins, me: r.me }))
      : data.groups.map((r, i) => ({ key: `g${i}`, name: r.title ?? T('private_group'), value: r.games, me: false })));
  return (
    <div class="screen">
      <header class="bar">
        <button class="link" onClick={onBack}>
          {T('home')}
        </button>
        <b>{T('leaderboard')}</b>
        <span />
      </header>
      <div class="stack">
        <div class="tabs">
          <button class={`tab ${tab === 'players' ? 'active' : ''}`} onClick={() => setTab('players')}>
            {T('tab_players')}
          </button>
          <button class={`tab ${tab === 'groups' ? 'active' : ''}`} onClick={() => setTab('groups')}>
            {T('tab_groups')}
          </button>
        </div>
        <section class="card lb">
          {!rows ? (
            <div class="spinner" />
          ) : (
            <>
              <div class="lb-head">
                <span class="lb-rank">#</span>
                <span class="lb-name">{tab === 'players' ? T('col_player') : T('col_group')}</span>
                <span class="lb-value">{tab === 'players' ? T('col_wins') : T('col_battles')}</span>
              </div>
              {rows.length === 0 && <p class="muted center-text">{T('lb_empty')}</p>}
              {rows.map((r, i) => (
                <div key={r.key} class={`lb-row ${i < 3 ? 'podium' : ''} ${r.me ? 'me' : ''}`}>
                  <span class="lb-rank">{medals[i] ?? i + 1}</span>
                  <span class="lb-name">{r.name}</span>
                  <span class="lb-value">{r.value}</span>
                </div>
              ))}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
