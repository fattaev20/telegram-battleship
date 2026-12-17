import { useEffect, useState } from 'preact/hooks';
import { DAILY_SIZE, type Mark } from '@battleship/shared';
import { Board } from './Board';
import { Badge } from './Badge';
import { T } from './lang';
import { getJson, haptic, postJson, shareDaily } from './tg';
import { sfx } from './sound';
import { canStory, shareDailyInstagram, shareDailyStory } from './story';

export interface DailyState {
  n: number;
  marks: Record<string, Mark>;
  seq: string;
  shots: number;
  done: boolean;
  shipsLeft: number;
  nextIn: number;
  skin?: string;
  top?: Array<{ name: string; badge?: string; shots: number; me: boolean }>;
  rank?: number;
  finished?: number;
}

/** "9 h 26 min" in the player's language. */
const hm = (ms: number) => {
  const total = Math.max(1, Math.ceil(ms / 60_000));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h ? T('dur_hm', { h, m }) : T('dur_m', { m });
};

export function Daily({ onBack, refId }: { onBack: () => void; refId?: string }) {
  const [d, setD] = useState<DailyState | null>(null);
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<string | null>(null);

  useEffect(() => {
    getJson<DailyState>('/api/daily', refId ? { ref: refId } : {}).then(setD, () => {});
  }, []);

  const fire = async (x: number, y: number) => {
    if (!d || d.done || busy) return;
    setBusy(true);
    haptic.tap();
    sfx.fire();
    try {
      const next = await postJson<DailyState>('/api/daily/shot', { x: String(x), y: String(y) });
      const r = next.seq.at(-1);
      setTimeout(() => (r === 'm' ? sfx.miss() : r === 's' ? sfx.sunk() : sfx.hit()), 250);
      if (r !== 'm') haptic.hit();
      if (next.done) setTimeout(() => (haptic.win(), sfx.win()), 700);
      setLast(`${x},${y}`);
      setD(next);
    } catch {
      // Already shot or out of sync: reload the real state.
      getJson<DailyState>('/api/daily').then(setD, () => {});
    } finally {
      setBusy(false);
    }
  };

  const [storyBusy, setStoryBusy] = useState(false);
  const [pickStory, setPickStory] = useState(false);
  const [igNote, setIgNote] = useState('');
  const toStory = async (where: 'tg' | 'ig') => {
    if (!d) return;
    setPickStory(false);
    setStoryBusy(true);
    setIgNote('');
    try {
      if (where === 'tg') await shareDailyStory(d);
      else if ((await shareDailyInstagram(d)) === 'saved') setIgNote(T('ig_saved'));
    } catch (e) {
      console.error('story', e);
    } finally {
      setStoryBusy(false);
    }
  };

  const medals = ['🥇', '🥈', '🥉'];
  return (
    <div class="screen">
      <header class="bar">
        <button class="link" onClick={onBack}>
          {T('home')}
        </button>
        <b>{d ? T('daily_head', { n: d.n }) : T('daily_title')}</b>
        <span />
      </header>
      {!d ? (
        <div class="spinner" />
      ) : (
        <div class="stack">
          {!d.done && <p class="muted lines-2 center-text">{T('daily_rules')}</p>}
          <div class="tiles daily-tiles">
            <div class="tile">
              <div class="tile-value">🎯 {d.shots}</div>
              <div class="tile-label">{T('daily_shots')}</div>
            </div>
            <div class="tile">
              <div class="tile-value">🚢 {d.shipsLeft}</div>
              <div class="tile-label">{T('daily_left')}</div>
            </div>
          </div>
          <Board
            size={DAILY_SIZE}
            marks={d.marks}
            focus={last ? new Set([last]) : undefined}
            onCell={d.done ? undefined : fire}
            dim={busy}
          />
          {d.done && (
            <section class="card center daily-result">
              <b>{T('daily_done', { s: d.shots })}</b>
              {d.rank && <p class="muted">{T('daily_rank', { r: d.rank, n: d.finished ?? d.rank })}</p>}
              {pickStory ? (
                <div class="row wide-row">
                  <button class="btn primary" style={{ flex: 1 }} disabled={storyBusy} onClick={() => toStory('tg')}>
                    {T('story_tg')}
                  </button>
                  <button class="btn primary" style={{ flex: 1 }} disabled={storyBusy} onClick={() => toStory('ig')}>
                    {T('story_ig')}
                  </button>
                </div>
              ) : (
                <button class="btn primary wide" disabled={storyBusy} onClick={() => (canStory() ? setPickStory(true) : toStory('ig'))}>
                  {T('daily_story')}
                </button>
              )}
              {igNote && <p class="muted lines-2">{igNote}</p>}
              <button class="btn tint wide" onClick={() => shareDaily(T('daily_share_head', { n: d.n, s: d.shots }))}>
                {T('daily_share')}
              </button>
              <p class="muted">{T('daily_next', { t: hm(d.nextIn) })}</p>
            </section>
          )}
          {d.done && d.top && d.top.length > 0 && (
            <section class="card lb">
              <span class="card-title">{T('daily_best')}</span>
              {d.top.map((r, i) => (
                <div key={i} class={`lb-row ${i < 3 ? 'podium' : ''} ${r.me ? 'me' : ''}`}>
                  <span class="lb-rank">{medals[i] ?? i + 1}</span>
                  <span class="lb-name">
                    <Badge id={r.badge} />
                    {r.name}
                  </span>
                  <span class="lb-value">{r.shots}</span>
                </div>
              ))}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
