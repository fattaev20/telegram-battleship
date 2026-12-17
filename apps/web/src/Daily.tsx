import { useEffect, useState } from 'preact/hooks';
import { DAILY_SIZE, type Mark, dailyGrid } from '@battleship/shared';
import { Board } from './Board';
import { Badge } from './Badge';
import { T } from './lang';
import { getJson, haptic, postJson, shareDaily } from './tg';
import { sfx } from './sound';

export interface DailyState {
  n: number;
  marks: Record<string, Mark>;
  seq: string;
  shots: number;
  done: boolean;
  shipsLeft: number;
  nextIn: number;
  top?: Array<{ name: string; badge?: string; shots: number; me: boolean }>;
  rank?: number;
  finished?: number;
}

const hm = (ms: number) => {
  const m = Math.max(1, Math.ceil(ms / 60_000));
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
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
              <pre class="daily-grid">{dailyGrid(d.seq)}</pre>
              <button
                class="btn primary wide"
                onClick={() => shareDaily(`${T('daily_share_head', { n: d.n, s: d.shots })}\n\n${dailyGrid(d.seq)}\n\n${T('daily_share_tail')}`)}
              >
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
