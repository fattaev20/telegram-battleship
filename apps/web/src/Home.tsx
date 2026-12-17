import { useEffect, useRef, useState } from "preact/hooks";
import { type Mode, newRoomId } from "./game";
import {
  NICK_MAX,
  SKINS,
  type Key,
  type Skin,
  cleanNick,
  nextSkin,
  skinOf,
} from "@battleship/shared";
import { getJson, haptic, invite, postJson } from "./tg";
import { LANGS, LANG_LABEL } from "./game";
import { T, lang, setLang } from "./lang";
import { Badge } from "./Badge";
import { isMuted, setMuted, sfx } from "./sound";

interface Stats {
  games: number;
  wins: number;
  shots: number;
  hits: number;
  streak: number;
  best_streak: number;
  referrals: number;
  skin: string | null;
  nick: string | null;
  badge: string | null;
}

interface Profile {
  me: Stats | null;
  rank: number | null;
  community: {
    players: number;
    activeToday: number;
    battlesToday: number;
    battlesTotal: number;
  };
}

const pct = (a: number, b: number) => (b ? Math.round((100 * a) / b) : 0);

function StatsCard({ p }: { p: Profile }) {
  const me = p.me;
  if (!me || me.games === 0) {
    return (
      <section class="card center">
        <b>{T("welcome")}</b>
        <p class="muted lines-2">{T("first_win")}</p>
      </section>
    );
  }
  const tiles: Array<[string, string | number, string]> = [
    ["🏆", me.wins, T("t_wins")],
    ["⚔️", me.games, T("t_battles")],
    ["📈", `${pct(me.wins, me.games)}%`, T("t_win_rate")],
    ["🎯", `${pct(me.hits, me.shots)}%`, T("t_accuracy")],
    ["🔥", me.streak, T("t_streak", { n: me.best_streak })],
    ["🌍", p.rank ? `#${p.rank}` : "–", T("t_rank")],
  ];
  return (
    <section class="card">
      <div class="row between">
        <span class="card-title">{T("your_stats")}</span>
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

/** Public nickname shown on the global leaderboard instead of the Telegram name. */
/** Badges come with ship designs: unlock the ship, get its badge. Tap the worn one to take it off. */
function BadgePicker({
  me,
  onPick,
}: {
  me: Stats;
  onPick: (b: string | null) => void;
}) {
  return (
    <div class="field">
      <span class="tile-label">{T("badge_label")}</span>
      <div class="badge-row">
        {SKINS.map((s) => {
          const locked = me.referrals < s.need;
          const on = me.badge === s.id;
          return (
            <button
              key={s.id}
              class={`badge-opt ${on ? "on" : ""} ${locked ? "locked" : ""}`}
              disabled={locked}
              aria-pressed={on}
              title={T(`skin_${s.id}` as Key)}
              onClick={() => (haptic.tap(), onPick(on ? null : s.id))}
            >
              <img
                src={`/badges/${s.id}.webp`}
                alt={T(`skin_${s.id}` as Key)}
              />
              {locked && <span class="badge-lock">🔒 {s.need}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function NickCard({
  me,
  nick,
  onSaved,
  onBadge,
}: {
  me: Stats;
  nick: string;
  onSaved: (n: string) => void;
  onBadge: (b: string | null) => void;
}) {
  const [edit, setEdit] = useState(false);
  const [val, setVal] = useState(nick);
  const [err, setErr] = useState<Key | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const n = cleanNick(val);
    if (!n) return setErr("nick_bad");
    if (n === nick) return setEdit(false);
    setBusy(true);
    try {
      await postJson("/api/nick", { nick: n });
      onSaved(n);
      setEdit(false);
      setErr(null);
      haptic.win();
    } catch (e) {
      setErr(String(e).includes("409") ? "nick_taken" : "nick_bad");
    } finally {
      setBusy(false);
    }
  };
  if (!edit) {
    return (
      <section class="card nick-card">
        <div class="row between">
          <div class="nick-text">
            <span class="tile-label">{T("nick_label")}</span>
            <b class="one-line nick-name">
              <Badge id={me.badge} />
              {nick}
            </b>
          </div>
          <button
            class="btn small"
            onClick={() => (setVal(nick), setErr(null), setEdit(true))}
          >
            ✏️ {T("nick_edit")}
          </button>
        </div>
        <BadgePicker me={me} onPick={onBadge} />
      </section>
    );
  }
  return (
    <section class="card nick-card">
      <div class="field">
        <span class="tile-label">{T("nick_label")}</span>
        <div class="row">
          <input
            class="nick-input"
            value={val}
            maxLength={NICK_MAX}
            autoFocus
            onInput={(e) => setVal((e.target as HTMLInputElement).value)}
            onKeyDown={(e) => e.key === "Enter" && save()}
          />
          <button class="btn small primary" disabled={busy} onClick={save}>
            {T("nick_save")}
          </button>
        </div>
      </div>
      <p class={`muted lines-2 ${err ? "nick-err" : ""}`}>
        {T(err ?? "nick_hint")}
      </p>
    </section>
  );
}

/** Ship designs unlocked by invited friends. A swipeable carousel, one design at a time. */
function Shipyard({ p, onUse }: { p: Profile; onUse: (skin: string) => void }) {
  const friends = p.me?.referrals ?? 0;
  const next = nextSkin(friends);
  const current = skinOf(p.me?.skin).id;
  const [note, setNote] = useState("");
  const [idx, setIdx] = useState(() =>
    Math.max(
      0,
      SKINS.findIndex((s) => s.id === current),
    ),
  );
  const track = useRef<HTMLDivElement>(null);

  // Open on the design in use.
  useEffect(() => {
    const el = track.current;
    const slide = el?.children[idx] as HTMLElement | undefined;
    if (el && slide)
      el.scrollLeft =
        slide.offsetLeft - (el.clientWidth - slide.clientWidth) / 2;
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
    if (el && slide)
      el.scrollTo({
        left: slide.offsetLeft - (el.clientWidth - slide.clientWidth) / 2,
        behavior: "smooth",
      });
  };

  const act = async (s: Skin) => {
    setNote("");
    haptic.tap();
    if (s.id === current) return;
    if (friends >= s.need) return onUse(s.id);
    setNote(T("need_more", { n: s.need - friends }));
  };

  return (
    <section class="card">
      <div class="row between">
        <span class="card-title">{T("fleet_colors")}</span>
        <span class="coin-pill">👥 {friends}</span>
      </div>
      <p class="muted one-line">{T("design_hint")}</p>

      <div class="carousel" ref={track} onScroll={onScroll}>
        {SKINS.map((s) => {
          const mine = friends >= s.need;
          const on = s.id === current;
          return (
            <div key={s.id} class={`slide ${on ? "on" : ""}`}>
              <div class="slide-img">
                <img
                  src={`/ships/${s.id}.jpg`}
                  alt={T(`skin_${s.id}` as Key)}
                  loading="lazy"
                />
                {on && <span class="slide-badge">{T("in_use")}</span>}
              </div>
              <div class="slide-foot">
                <span class="slide-name">
                  {s.fx} {T(`skin_${s.id}` as Key)}
                </span>
                {on ? null : mine ? (
                  <button class="btn small tint" onClick={() => act(s)}>
                    {T("btn_use")}
                  </button>
                ) : (
                  <button class="btn small gold" onClick={() => act(s)}>
                    🔒 👥 {s.need}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <div class="dots">
        {SKINS.map((s, i) => (
          <button
            key={s.id}
            class={`dot-btn ${i === idx ? "on" : ""}`}
            aria-label={T(`skin_${s.id}` as Key)}
            onClick={() => goTo(i)}
          />
        ))}
      </div>
      {note && <p class="muted error center-text">{note}</p>}

      {next ? (
        <>
          <div class="progress">
            <span style={{ width: `${(100 * friends) / next.need}%` }} />
          </div>
          <p class="muted lines-2">
            {T("next_reward", {
              n: next.need - friends,
              skin: T(`skin_${next.id}` as Key),
            })}
            . {T("rewards_how")}
          </p>
        </>
      ) : (
        <p class="muted">{T("all_rewards")}</p>
      )}
      <button class="btn primary wide" onClick={invite}>
        {T("btn_invite")}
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
function Option({
  label,
  sub,
  onClick,
}: {
  label: string;
  sub: string;
  onClick: () => void;
}) {
  const [icon, ...rest] = label.split(" ");
  return (
    <button class="option" onClick={onClick}>
      <span class="opt-icon">{icon}</span>
      <span class="opt-text">
        <b>{rest.join(" ")}</b>
        <small>{sub}</small>
      </span>
      <span class="chev">›</span>
    </button>
  );
}

export function Home({ open, onTop, refId }: Props) {
  const [soundOn, setSoundOn] = useState(!isMuted());
  const [profile, setProfile] = useState<Profile | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    getJson<Profile>("/api/me", refId ? { ref: refId } : {}).then(
      setProfile,
      () => {},
    );
  }, []);
  const use = (skin: string) => {
    if (!profile?.me) return;
    const before = profile;
    setProfile({ ...profile, me: { ...profile.me, skin } });
    postJson("/api/skin", { skin }).catch(() => setProfile(before));
  };
  const pickBadge = (badge: string | null) => {
    if (!profile?.me) return;
    const before = profile;
    setProfile({ ...profile, me: { ...profile.me, badge } });
    postJson("/api/badge", { badge: badge ?? "" }).catch(() =>
      setProfile(before),
    );
  };
  const create = (mode: Mode) => open(newRoomId(mode));
  const quick = async () => {
    setBusy(true);
    try {
      const { room } = await getJson<{ room: string }>("/api/quick");
      open(room, { quick: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div class="screen">
      <header class="hero">
        <div class="logo">⚓</div>
        <h1>{T("title")}</h1>
        {profile && (
          <p class="muted one-line">
            {T("community", {
              p: profile.community.players,
              b: profile.community.battlesTotal,
            })}
          </p>
        )}
      </header>
      <div class="stack">
        {profile?.me?.nick && (
          <NickCard
            me={profile.me}
            nick={profile.me.nick}
            onSaved={(nick) =>
              setProfile({ ...profile, me: { ...profile.me!, nick } })
            }
            onBadge={pickBadge}
          />
        )}
        {profile && <StatsCard p={profile} />}
        <button class="btn primary big wide" disabled={busy} onClick={quick}>
          {T("quick")}
        </button>
        <div class="section-label">{T("play_with_friends")}</div>
        <Option
          label={T("duel_friend")}
          sub={T("duel_sub")}
          onClick={() => create("duel")}
        />
        <Option
          label={T("mode_ffa")}
          sub={T("ffa_sub")}
          onClick={() => create("ffa")}
        />
        <Option
          label={T("mode_teams")}
          sub={T("teams_sub")}
          onClick={() => create("teams")}
        />
        <div class="row">
          <button
            class="btn tint wide"
            onClick={() => open(newRoomId("duel"), { practice: true })}
          >
            {T("practice")}
          </button>
          <button class="btn tint wide" onClick={onTop}>
            {T("leaderboard")}
          </button>
        </div>
        {profile && <Shipyard p={profile} onUse={use} />}
        <p class="muted center-text lines-2">{T("tip")}</p>
        <div class="row center-row">
          {LANGS.map((l) => (
            <button
              key={l}
              class={`btn small ${l === lang ? "primary" : ""}`}
              onClick={() => l !== lang && setLang(l)}
            >
              {LANG_LABEL[l]}
            </button>
          ))}
          <button
            class="btn small"
            aria-label={T(soundOn ? "sound_off" : "sound_on")}
            title={T(soundOn ? "sound_off" : "sound_on")}
            onClick={() => {
              setMuted(soundOn);
              setSoundOn(!soundOn);
              if (!soundOn) setTimeout(() => sfx.hit(), 0);
            }}
          >
            {soundOn ? "🔊" : "🔇"}
          </button>
        </div>
      </div>
    </div>
  );
}

export function Top({ onBack }: { onBack: () => void }) {
  const [data, setData] = useState<{
    players: Array<{
      name: string;
      badge?: string;
      wins: number;
      games: number;
      me: boolean;
    }>;
    groups: Array<{ title: string | null; games: number }>;
  } | null>(null);
  const [tab, setTab] = useState<"players" | "groups">("players");
  useEffect(() => {
    getJson<typeof data>("/api/top").then(setData, () => {});
  }, []);
  const medals = ["🥇", "🥈", "🥉"];
  const rows =
    data &&
    (tab === "players"
      ? data.players.map((r, i) => ({
          key: `p${i}`,
          name: r.name,
          badge: r.badge,
          value: r.wins,
          me: r.me,
        }))
      : data.groups.map((r, i) => ({
          key: `g${i}`,
          name: r.title ?? T("private_group"),
          badge: undefined,
          value: r.games,
          me: false,
        })));
  return (
    <div class="screen">
      <header class="bar">
        <button class="link" onClick={onBack}>
          {T("home")}
        </button>
        <b>{T("leaderboard")}</b>
        <span />
      </header>
      <div class="stack">
        <div class="tabs">
          <button
            class={`tab ${tab === "players" ? "active" : ""}`}
            onClick={() => setTab("players")}
          >
            {T("tab_players")}
          </button>
          <button
            class={`tab ${tab === "groups" ? "active" : ""}`}
            onClick={() => setTab("groups")}
          >
            {T("tab_groups")}
          </button>
        </div>
        <section class="card lb">
          {!rows ? (
            <div class="spinner" />
          ) : (
            <>
              <div class="lb-head">
                <span class="lb-rank">#</span>
                <span class="lb-name">
                  {tab === "players" ? T("col_player") : T("col_group")}
                </span>
                <span class="lb-value">
                  {tab === "players" ? T("col_wins") : T("col_battles")}
                </span>
              </div>
              {rows.length === 0 && (
                <p class="muted center-text">{T("lb_empty")}</p>
              )}
              {rows.map((r, i) => (
                <div
                  key={r.key}
                  class={`lb-row ${i < 3 ? "podium" : ""} ${r.me ? "me" : ""}`}
                >
                  <span class="lb-rank">{medals[i] ?? i + 1}</span>
                  <span class="lb-name">
                    <Badge id={r.badge} />
                    {r.name}
                  </span>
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
