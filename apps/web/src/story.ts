// "Share to Story": draws a 1080×1920 result picture, uploads it, and opens Telegram's story editor.
import { type GameView, type Key, type PlayerView, key, shipCells, skinOf } from '@battleship/shared';
import { T } from './lang';
import { WebApp, api, myId } from './tg';

/** For previews and tests. */
export const drawStory = draw;

export const canStory = () => !!WebApp?.shareToStory && !!WebApp.isVersionAtLeast?.('7.8');

const W = 1080;
const H = 1920;

/** The board worth showing: the enemy fleet you fought (duel), or your own zone (Battle Royale, team duel). */
function shownBoard(game: GameView, me: PlayerView): PlayerView {
  if (game.mode !== 'duel') return me;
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

const INK = '#efe6d6';
const MUTED = '#a3998b';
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

  // Studio backdrop with the player's ship model (prebaked 1080×1920 base, name plate included).
  g.fillStyle = '#141311';
  g.fillRect(0, 0, W, H);
  try {
    g.drawImage(await loadImg(`/story/${skin.id}.jpg`), 0, 0, W, H);
  } catch {
    /* image missing: plain backdrop */
  }

  g.textAlign = 'center';
  g.fillStyle = MUTED;
  g.font = sans(32, 600);
  caps(g, 'Ship Arena', W / 2, 104, 8);
  g.fillStyle = INK;
  g.font = serif(112);
  const result = (won ? T('victory') : T('defeated')).replace(/[!！]/g, '');
  caps(g, result, W / 2, 216, 4);

  // Battle map (left) and stats (right).
  const b = shownBoard(game, me);
  const n = game.cfg.size;
  const size = 448;
  const gap = n > 8 ? 5 : 8;
  const cell = (size - gap * (n - 1)) / n;
  const x0 = 90;
  const y0 = 1176;
  const ships = new Set(b.ships.flatMap((s) => shipCells(s).map(([x, y]) => key(x, y))));
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const k = key(x, y);
      const m = b.marks[k];
      const px = x0 + x * (cell + gap);
      const py = y0 + y * (cell + gap);
      g.fillStyle = m === 'sunk' ? '#8e2a20' : m === 'hit' ? '#b8522a' : ships.has(k) ? '#7a6650' : m === 'miss' ? '#2a2724' : '#47413b';
      g.beginPath();
      g.roundRect(px, py, cell, cell, cell * 0.16);
      g.fill();
      if (m === 'miss') {
        g.fillStyle = '#8f8678';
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
  g.strokeStyle = 'rgba(239,230,214,0.2)';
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

/** Daily Battle card: same backdrop, the full board you shot at, and the day's numbers. */
export interface DailyCard {
  n: number;
  seq: string;
  marks: Record<string, 'miss' | 'hit' | 'sunk'>;
  shots: number;
  rank?: number;
  skin?: string;
}

async function drawDaily(d: DailyCard): Promise<HTMLCanvasElement> {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  const skin = skinOf(d.skin);
  g.fillStyle = '#141311';
  g.fillRect(0, 0, W, H);
  try {
    g.drawImage(await loadImg(`/story/${skin.id}.jpg`), 0, 0, W, H);
  } catch {
    /* image missing: plain backdrop */
  }

  g.textAlign = 'center';
  g.fillStyle = MUTED;
  g.font = sans(32, 600);
  caps(g, 'Ship Arena', W / 2, 104, 8);
  g.fillStyle = INK;
  const title = T('daily_head', { n: d.n });
  let px = 112;
  do {
    g.font = serif(px);
    px -= 4;
  } while (g.measureText(title.toLocaleUpperCase()).width + title.length * 4 > W - 120 && px > 48);
  caps(g, title, W / 2, 216, 4);

  // The full 10×10 board as you left it.
  const size = 448;
  const gap = 5;
  const cell = (size - gap * 9) / 10;
  const x0 = 90;
  const y0 = 1176;
  for (let y = 0; y < 10; y++)
    for (let x = 0; x < 10; x++) {
      const m = d.marks[key(x, y)];
      const px2 = x0 + x * (cell + gap);
      const py = y0 + y * (cell + gap);
      g.fillStyle = m === 'sunk' ? '#8e2a20' : m === 'hit' ? '#b8522a' : m === 'miss' ? '#2a2724' : '#47413b';
      g.beginPath();
      g.roundRect(px2, py, cell, cell, cell * 0.16);
      g.fill();
      if (m === 'miss') {
        g.fillStyle = '#8f8678';
        g.beginPath();
        g.arc(px2 + cell / 2, py + cell / 2, cell * 0.14, 0, Math.PI * 2);
        g.fill();
      } else if (m) {
        g.fillStyle = '#f3ece2';
        g.font = sans(cell * 0.55, 700);
        g.textBaseline = 'middle';
        g.fillText('✕', px2 + cell / 2, py + cell / 2 + 2);
        g.textBaseline = 'alphabetic';
      }
    }
  g.fillStyle = INK;
  g.font = sans(28, 600);
  caps(g, T('story_map'), x0 + size / 2, y0 + size + 48, 5);

  const hits = [...d.seq].filter((ch) => ch !== 'm').length;
  const acc = d.shots ? Math.round((100 * hits) / d.shots) : 0;
  const stats: Array<[string, string]> = [
    [`${d.shots}`, T('story_shots')],
    [`${acc}%`, T('t_accuracy')],
    [d.rank ? `#${d.rank}` : '–', T('daily_story_rank')],
  ];
  const sx = x0 + size + (W - x0 - size) / 2;
  stats.forEach(([v, l], i) => {
    const y = 1176 + 95 + i * 160;
    g.fillStyle = INK;
    g.font = serif(96);
    g.fillText(v, sx, y);
    g.fillStyle = MUTED;
    g.font = sans(28, 600);
    caps(g, l, sx, y + 48, 4);
  });

  g.strokeStyle = 'rgba(239,230,214,0.2)';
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

export const drawDailyStory = drawDaily;

/** Daily Battle to Telegram Stories; the link opens today's battle and credits the sharer. */
export async function shareDailyStory(d: DailyCard): Promise<void> {
  const { url } = await upload(await drawDaily(d));
  const bot = import.meta.env.VITE_BOT_USERNAME || 'ShipArenaBot';
  const app = import.meta.env.VITE_APP_SHORT_NAME || '';
  WebApp!.shareToStory!(url, {
    text: T('daily_story_text', { s: d.shots }),
    widget_link: { url: `https://t.me/${bot}${app ? `/${app}` : ''}?startapp=daily_${myId}`, name: T('story_link') },
  });
}

/** Daily Battle card for Instagram (share sheet or saved to the phone). */
export const shareDailyInstagram = async (d: DailyCard) => toPhone(await drawDaily(d));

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
  return toPhone(await draw(game, me, won));
}

async function toPhone(canvas: HTMLCanvasElement): Promise<'shared' | 'saved' | 'none'> {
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
