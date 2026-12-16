// "Share to Story": draws a 1080×1920 result picture, uploads it, and opens Telegram's story editor.
import { type GameView, type Key, type PlayerView, key, shipCells, skinOf } from '@battleship/shared';
import { T } from './lang';
import { WebApp, api, myId } from './tg';

/** For previews and tests. */
export const drawStory = draw;

export const canStory = () => !!WebApp?.shareToStory && !!WebApp.isVersionAtLeast?.('7.8');

const W = 1080;
const H = 1920;

/** The board worth showing: the enemy fleet you fought (duel/teams), or your own zone (Battle Royale). */
function shownBoard(game: GameView, me: PlayerView): PlayerView {
  if (game.mode === 'ffa') return me;
  const enemies = game.players.filter((p) => p.team !== me.team && p.ships.length);
  return enemies[0] ?? me;
}

function loadImg(src: string): Promise<HTMLImageElement> {
  return new Promise((ok, fail) => {
    const im = new Image();
    im.onload = () => ok(im);
    im.onerror = fail;
    im.src = src;
  });
}

const INK = '#2b2620';
const MUTED = '#6f6558';
const serif = (px: number, w = 700) => `${w} ${px}px Georgia, 'Times New Roman', 'Noto Serif', serif`;
const sans = (px: number, w = 500) => `${w} ${px}px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif`;

/** Letter-spaced caps, like an engraved museum label. */
function caps(g: CanvasRenderingContext2D, text: string, x: number, y: number, spacing: number) {
  const t = text.toLocaleUpperCase();
  (g as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = `${spacing}px`;
  g.fillText(t, x + spacing / 2, y);
  (g as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = '0px';
}

/** Collectible-card style: parchment backdrop, serif caps, your flagship model, battle map and stats. */
async function draw(game: GameView, me: PlayerView, won: boolean): Promise<HTMLCanvasElement> {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  const skin = skinOf(me.fx);

  // Parchment studio backdrop with a soft vignette.
  const bg = g.createRadialGradient(W / 2, H * 0.4, 100, W / 2, H * 0.45, H * 0.8);
  bg.addColorStop(0, '#ebe5dc');
  bg.addColorStop(1, '#c9c0b3');
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);

  g.textAlign = 'center';
  g.fillStyle = MUTED;
  g.font = sans(32, 600);
  caps(g, 'Ship Arena', W / 2, 120, 8);
  g.fillStyle = INK;
  g.font = serif(112);
  const result = (won ? T('victory') : T('defeated')).replace(/[!！]/g, '');
  caps(g, result, W / 2, 240, 4);

  // Flagship model, feathered into the backdrop.
  try {
    const im = await loadImg(`/story/${skin.id}.jpg`);
    const w = 860;
    const h = (im.height / im.width) * w;
    const o = document.createElement('canvas');
    o.width = w;
    o.height = h;
    const og = o.getContext('2d')!;
    og.drawImage(im, 0, 0, w, h);
    og.globalCompositeOperation = 'destination-in';
    // Elliptical fade that reaches zero before the picture's edges, so no box shows.
    og.setTransform(w / h, 0, 0, 1, 0, 0);
    const mask = og.createRadialGradient(h / 2, h / 2, h * 0.34, h / 2, h / 2, h * 0.5);
    mask.addColorStop(0, 'rgba(0,0,0,1)');
    mask.addColorStop(1, 'rgba(0,0,0,0)');
    og.fillStyle = mask;
    og.fillRect(0, 0, h, h);
    g.drawImage(o, (W - w) / 2, 256);
  } catch {
    /* image missing: card still works without it */
  }
  g.fillStyle = INK;
  g.font = serif(48);
  caps(g, T(`skin_${skin.id}` as Key), W / 2, 1096, 4);

  // Battle map (left) and stats (right).
  const b = shownBoard(game, me);
  const n = game.cfg.size;
  const size = 448;
  const gap = n > 8 ? 5 : 8;
  const cell = (size - gap * (n - 1)) / n;
  const x0 = 90;
  const y0 = 1160;
  const ships = new Set(b.ships.flatMap((s) => shipCells(s).map(([x, y]) => key(x, y))));
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const k = key(x, y);
      const m = b.marks[k];
      const px = x0 + x * (cell + gap);
      const py = y0 + y * (cell + gap);
      g.fillStyle = m === 'sunk' ? '#8e2a20' : m === 'hit' ? '#b8522a' : ships.has(k) ? '#7a6650' : m === 'miss' ? '#e6dfd4' : '#cbc1b3';
      g.beginPath();
      g.roundRect(px, py, cell, cell, cell * 0.16);
      g.fill();
      if (m === 'miss') {
        g.fillStyle = '#8c8173';
        g.beginPath();
        g.arc(px + cell / 2, py + cell / 2, cell * 0.14, 0, Math.PI * 2);
        g.fill();
      } else if (m === 'hit' || m === 'sunk') {
        g.fillStyle = '#f3ece2';
        g.font = sans(cell * 0.55, 700);
        g.textBaseline = 'middle';
        g.fillText('✕', px + cell / 2, py + cell / 2 + 2);
        g.textBaseline = 'alphabetic';
      }
    }
  g.fillStyle = INK;
  g.font = sans(28, 600);
  caps(g, T('story_map'), x0 + size / 2, y0 + size + 48, 5);

  const acc = me.shots ? Math.round((100 * me.hits) / me.shots) : 0;
  const stats: Array<[string, string]> = [
    [`${acc}%`, T('t_accuracy')],
    [`${me.hits}`, T('story_hits')],
    [`${me.shots}`, T('story_shots')],
  ];
  const sx = x0 + size + (W - x0 - size) / 2;
  stats.forEach(([v, l], i) => {
    const y = y0 + 95 + i * 160;
    g.fillStyle = INK;
    g.font = serif(96);
    g.fillText(v, sx, y);
    g.fillStyle = MUTED;
    g.font = sans(28, 600);
    caps(g, l, sx, y + 48, 4);
  });

  // Footer
  g.strokeStyle = 'rgba(43,38,32,0.25)';
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(140, H - 208);
  g.lineTo(W - 140, H - 208);
  g.stroke();
  g.fillStyle = INK;
  g.font = serif(46);
  g.fillText(T('story_cta'), W / 2, H - 135);
  g.fillStyle = MUTED;
  g.font = sans(36);
  g.fillText(`@${import.meta.env.VITE_BOT_USERNAME || 'ShipArenaBot'}`, W / 2, H - 75);
  return c;
}

/** Draws, uploads and opens the story editor. Throws if anything fails. */
export async function shareStory(game: GameView, me: PlayerView, won: boolean): Promise<void> {
  const canvas = await draw(game, me, won);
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

/** Uploads the card and returns its public URL. */
async function upload(canvas: HTMLCanvasElement): Promise<{ blob: Blob; url: string }> {
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.9));
  if (!blob) throw new Error('canvas');
  const res = await fetch(api('/api/story'), { method: 'POST', body: blob, headers: { 'content-type': 'image/jpeg' } });
  if (!res.ok) throw new Error(`${res.status}`);
  const { url } = (await res.json()) as { url: string };
  return { blob, url };
}

/**
 * Instagram Stories: there is no web API, so hand the picture to the phone.
 * The share sheet (with Instagram in it) where the app allows it; otherwise Telegram saves it to the phone.
 * Returns 'shared', 'saved' (user then posts it from Instagram) or 'none'.
 */
export async function shareInstagram(game: GameView, me: PlayerView, won: boolean): Promise<'shared' | 'saved' | 'none'> {
  const canvas = await draw(game, me, won);
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.9));
  if (!blob) throw new Error('canvas');
  const file = new File([blob], 'ship-arena.jpg', { type: 'image/jpeg' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return 'shared';
    } catch (e) {
      if ((e as Error).name === 'AbortError') return 'none';
    }
  }
  if (WebApp?.downloadFile && WebApp.isVersionAtLeast?.('8.0')) {
    const { url } = await upload(canvas);
    return new Promise((ok) => WebApp!.downloadFile!({ url: `${url}?dl=1`, file_name: 'ship-arena.jpg' }, (done) => ok(done ? 'saved' : 'none')));
  }
  // Plain browser: download link.
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'ship-arena.jpg';
  a.click();
  return 'saved';
}
