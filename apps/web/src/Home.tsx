import { useEffect, useRef, useState } from 'preact/hooks';
import { type Mode, newRoomId } from './game';
import { SKINS, START_COINS, type Key, type Skin, owns, skinOf } from '@battleship/shared';
import { getJson, haptic, invite, postJson } from './tg';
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
  coins: number;
  owned: string;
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

/** Ship designs bought with gold coins, plus how to earn more. A swipeable carousel, one design at a time. */
function Shipyard({ p, onUse, onBuy }: { p: Profile; onUse: (skin: string) => void; onBuy: (skin: string) => Promise<void> }) {
  const coins = p.me?.coins ?? START_COINS;
  const current = skinOf(p.me?.skin).id;
  const [note, setNote] = useState('');
  const [idx, setIdx] = useState(() => Math.max(0, SKINS.findIndex((s) => s.id === current)));
  const track = useRef<HTMLDivElement>(null);

  // Open on the design in use.
  useEffect(() => {
    const el = track.current;
    const slide = el?.children[idx] as HTMLElement | undefined;
    if (el && slide) el.scrollLeft = slide.offsetLeft - (el.clientWidth - slide.clientWidth) / 2;
  }, []);

  const onScroll = () => {
    const el = track.current;
    if (!el) return;
    const w = (el.children[0] as HTMLElement).offsetWidth;
    setIdx(Math.round(el.scrollLeft / (w + 12)));
  };
  const goTo = (i: number) => {
    const el = track.current;
    const slide = el?.children[i] as HTMLElement | undefined;
    if (el && slide) el.scrollTo({ left: slide.offsetLeft - (el.clientWidth - slide.clientWidth) / 2, behavior: 'smooth' });
  };

  const act = async (s: Skin) => {
    setNote('');
    haptic.tap();
    if (s.id === current) return;
    if (owns(p.me?.owned, s.id)) return onUse(s.id);
    if (coins < s.price) return setNote(T('need_more', { n: s.price - coins }));
    await onBuy(s.id);
  };

  const earn: Array<[Key, string]> = [
    ['earn_duel', '+1'],
    ['earn_group', '+2…5'],
    ['earn_friend', '+3'],
  ];

  return (
    <section class="card">
      <div class="row between">
        <span class="card-title">{T('fleet_colors')}</span>
        <span class="coin-pill">🪙 {coins}</span>
      </div>
      <p class="muted one-line">{T('design_hint')}</p>

      <div class="carousel" ref={track} onScroll={onScroll}>
        {SKINS.map((s) => {
          const mine = owns(p.me?.owned, s.id);
          const on = s.id === current;
          return (
            <div key={s.id} class={`slide ${on ? 'on' : ''}`}>
              <div class="slide-img">
                <img src={`/ships/${s.id}.jpg`} alt={T(`skin_${s.id}` as Key)} loading="lazy" />
                {on && <span class="slide-badge">{T('in_use')}</span>}
              </div>
              <div class="slide-foot">
                <span class="slide-name">
                  {s.fx} {T(`skin_${s.id}` as Key)}
                </span>
                {on ? null : mine ? (
                  <button class="btn small tint" onClick={() => act(s)}>
                    {T('btn_use')}
                  </button>
                ) : (
                  <button class="btn small gold" onClick={() => act(s)}>
                    🪙 {s.price}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <div class="dots">
        {SKINS.map((s, i) => (
          <button key={s.id} class={`dot-btn ${i === idx ? 'on' : ''}`} aria-label={T(`skin_${s.id}` as Key)} onClick={() => goTo(i)} />
        ))}
      </div>
      {note && <p class="muted error center-text">{note}</p>}

      <div class="earn">
        <span class="section-label">{T('earn_title')}</span>
        {earn.map(([k, v]) => (
          <div class="earn-row" key={k}>
            <span>{T(k)}</span>
            <b>{v} 🪙</b>
          </div>
        ))}
      </div>
      <button class="btn tint wide" onClick={invite}>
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
  const use = (skin: string) => {
    if (!profile?.me) return;
    const before = profile;
    setProfile({ ...profile, me: { ...profile.me, skin } });
    postJson('/api/skin', { skin }).catch(() => setProfile(before));
  };
  const buy = async (skin: string) => {
    if (!profile?.me) return;
    try {
      const { coins } = await postJson<{ coins: number }>('/api/buy', { skin });
      haptic.win();
      setProfile({ ...profile, me: { ...profile.me, coins, skin, owned: `${profile.me.owned}${skin},` } });
    } catch {
      /* balance changed elsewhere: reload */
      getJson<Profile>('/api/me').then(setProfile, () => {});
    }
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
        {profile && <Shipyard p={profile} onUse={use} onBuy={buy} />}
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
