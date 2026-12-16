// "Share to Story": draws a 1080×1920 result picture, uploads it, and opens Telegram's story editor.
import { type GameView, type PlayerView, key, shipCells, skinOf } from '@battleship/shared';
import { T } from './lang';
import { WebApp, api, myId } from './tg';

export const canStory = () => !!WebApp?.shareToStory && !!WebApp.isVersionAtLeast?.('7.8');

const W = 1080;
const H = 1920;

/** The board worth showing: the enemy fleet you fought (duel/teams), or your own zone (Battle Royale). */
function shownBoard(game: GameView, me: PlayerView): PlayerView {
  if (game.mode === 'ffa') return me;
  const enemies = game.players.filter((p) => p.team !== me.team && p.ships.length);
  return enemies[0] ?? me;
}

function draw(game: GameView, me: PlayerView, won: boolean): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  const font = (px: number, weight = 700) => `${weight} ${px}px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif`;

  const bg = g.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, won ? '#1b3a6b' : '#2a1f3d');
  bg.addColorStop(1, '#0b1424');
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);

  g.textAlign = 'center';
  g.fillStyle = '#e8eef7';
  g.font = font(64, 600);
  g.fillText(`⚓ ${T('title')}`, W / 2, 190);
  g.font = font(150, 800);
  g.fillStyle = won ? '#ffd60a' : '#e8eef7';
  g.fillText(won ? `🏆 ${T('victory')}` : T('defeated'), W / 2, 390);

  // Board
  const b = shownBoard(game, me);
  const n = game.cfg.size;
  const size = 840;
  const gap = 8;
  const cell = (size - gap * (n - 1)) / n;
  const x0 = (W - size) / 2;
  const y0 = 500;
  const ships = new Set(b.ships.flatMap((s) => shipCells(s).map(([x, y]) => key(x, y))));
  const ship = skinOf(b.skin).deck;
  const sail = skinOf(b.skin).sail;
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const k = key(x, y);
      const m = b.marks[k];
      g.fillStyle = m === 'sunk' ? '#c62828' : m === 'hit' ? '#ff7a1a' : ships.has(k) ? ship : m === 'miss' ? '#16233a' : '#1e3354';
      const px = x0 + x * (cell + gap);
      const py = y0 + y * (cell + gap);
      g.beginPath();
      g.roundRect(px, py, cell, cell, cell * 0.18);
      g.fill();
      if (ships.has(k) && !m) {
        g.fillStyle = sail;
        g.beginPath();
        g.roundRect(px + cell * 0.32, py + cell * 0.32, cell * 0.36, cell * 0.36, cell * 0.08);
        g.fill();
      }
      if (m === 'miss') {
        g.fillStyle = 'rgba(232,238,247,0.6)';
        g.beginPath();
        g.arc(px + cell / 2, py + cell / 2, cell * 0.16, 0, Math.PI * 2);
        g.fill();
      } else if (m === 'hit' || m === 'sunk') {
        g.fillStyle = '#fff';
        g.font = font(cell * 0.6);
        g.textBaseline = 'middle';
        g.fillText('✕', px + cell / 2, py + cell / 2 + 2);
        g.textBaseline = 'alphabetic';
      }
    }

  // Stats
  const acc = me.shots ? Math.round((100 * me.hits) / me.shots) : 0;
  const stats: Array<[string, string]> = [
    [`🎯 ${acc}%`, T('t_accuracy')],
    [`💥 ${me.hits}`, T('story_hits')],
    [`💣 ${me.shots}`, T('story_shots')],
  ];
  const sy = y0 + size + 170;
  stats.forEach(([v, l], i) => {
    const cx = W / 6 + (i * W) / 3;
    g.fillStyle = '#e8eef7';
    g.font = font(76, 800);
    g.fillText(v, cx, sy);
    g.fillStyle = '#8aa0bb';
    g.font = font(38, 500);
    g.fillText(l, cx, sy + 60);
  });

  g.fillStyle = '#e8eef7';
  g.font = font(54, 700);
  g.fillText(T('story_cta'), W / 2, H - 230);
  g.fillStyle = '#8aa0bb';
  g.font = font(44, 500);
  g.fillText(`@${import.meta.env.VITE_BOT_USERNAME || 'ShipArenaBot'}`, W / 2, H - 160);
  return c;
}

/** Draws, uploads and opens the story editor. Throws if anything fails. */
export async function shareStory(game: GameView, me: PlayerView, won: boolean): Promise<void> {
  const canvas = draw(game, me, won);
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.85));
  if (!blob) throw new Error('canvas');
  const res = await fetch(api('/api/story'), { method: 'POST', body: blob, headers: { 'content-type': 'image/jpeg' } });
  if (!res.ok) throw new Error(`${res.status}`);
  const { url } = (await res.json()) as { url: string };
  const bot = import.meta.env.VITE_BOT_USERNAME || 'ShipArenaBot';
  const app = import.meta.env.VITE_APP_SHORT_NAME || '';
  const acc = me.shots ? Math.round((100 * me.hits) / me.shots) : 0;
  WebApp!.shareToStory!(url, {
    text: won ? T('story_text_win', { a: acc }) : T('story_text', { h: me.hits }),
    // Story link goes through the sharer's invite, so new players count toward their fleet colours.
    widget_link: { url: `https://t.me/${bot}${app ? `/${app}` : ''}?startapp=r_${myId}`, name: T('story_link') },
  });
}
