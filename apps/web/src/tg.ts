// Thin wrapper over the Telegram WebApp SDK, with a browser fallback for local development.
import { T, lang } from './lang';

interface WebAppSDK {
  initData: string;
  initDataUnsafe: { start_param?: string; user?: { id: number; first_name: string } };
  ready(): void;
  expand(): void;
  disableVerticalSwipes?(): void;
  shareMessage?(id: string, cb?: (sent: boolean) => void): void;
  shareToStory?(mediaUrl: string, params?: { text?: string; widget_link?: { url: string; name?: string } }): void;
  openTelegramLink(url: string): void;
  HapticFeedback?: {
    impactOccurred(s: 'light' | 'medium' | 'heavy' | 'rigid' | 'soft'): void;
    notificationOccurred(s: 'error' | 'success' | 'warning'): void;
  };
  isVersionAtLeast?(v: string): boolean;
  downloadFile?(params: { url: string; file_name: string }, cb?: (ok: boolean) => void): void;
  openLink?(url: string): void;
  requestWriteAccess?(cb?: (allowed: boolean) => void): void;
}

declare global {
  interface Window {
    Telegram?: { WebApp: WebAppSDK };
  }
}

export const WebApp: WebAppSDK | undefined = window.Telegram?.WebApp?.initData ? window.Telegram.WebApp : undefined;

function devAuth(): string {
  // Outside Telegram: open http://localhost:5173/?dev=123:Alice (worker must run with DEV=1).
  const q = new URLSearchParams(location.search).get('dev');
  if (q) sessionStorage.setItem('dev', q);
  const v = sessionStorage.getItem('dev') ?? `${Math.floor(Math.random() * 1e9)}:Guest`;
  sessionStorage.setItem('dev', v);
  return `dev:${v}`;
}

export const initData = WebApp?.initData || devAuth();
export const myId = String(WebApp?.initDataUnsafe.user?.id ?? initData.split(':')[1]);

/** start_param formats: "<room>", "<room>_<inviterId>", "r_<inviterId>", "daily_<inviterId>". */
export function parseStart(): { room?: string; ref?: string; daily?: boolean } {
  const raw = WebApp?.initDataUnsafe.start_param ?? new URLSearchParams(location.search).get('startapp') ?? '';
  const m = /^(?:([dft][A-Za-z0-9]{8})|r|(daily))(?:_(\d+))?$/.exec(raw);
  return m ? { room: m[1], daily: !!m[2], ref: m[3] } : {};
}

export function init(): void {
  WebApp?.ready();
  WebApp?.expand();
  WebApp?.disableVerticalSwipes?.();
}

export const haptic = {
  tap: () => WebApp?.HapticFeedback?.impactOccurred('light'),
  hit: () => WebApp?.HapticFeedback?.impactOccurred('heavy'),
  win: () => WebApp?.HapticFeedback?.notificationOccurred('success'),
  lose: () => WebApp?.HapticFeedback?.notificationOccurred('error'),
};

export const api = (path: string, params: Record<string, string> = {}) =>
  `${path}?${new URLSearchParams({ ...params, lang, auth: initData })}`;

export async function getJson<T>(path: string, params: Record<string, string> = {}): Promise<T> {
  const r = await fetch(api(path, params));
  if (!r.ok) throw new Error(`${r.status}`);
  return r.json();
}

/**
 * Share a room invite (or a result card) to any chat while the game stays open.
 * Uses Bot API prepared messages; falls back to Telegram's share-link sheet.
 */
export async function share(room: string, brag?: string): Promise<void> {
  try {
    if (WebApp?.shareMessage && WebApp.isVersionAtLeast?.('8.0')) {
      const { id } = await getJson<{ id: string | null }>('/api/share', brag ? { room, brag } : { room });
      if (id) {
        WebApp.shareMessage(id);
        return;
      }
    }
  } catch {
    /* fall through */
  }
  const bot = import.meta.env.VITE_BOT_USERNAME || 'ShipArenaBot';
  const app = import.meta.env.VITE_APP_SHORT_NAME || '';
  const link = `https://t.me/${bot}${app ? `/${app}` : ''}?startapp=${room}_${myId}`;
  const text = brag ? T('share_brag') : T('share_join');
  const url = `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(text)}`;
  if (WebApp) WebApp.openTelegramLink(url);
  else navigator.clipboard?.writeText(link);
}

/** Personal invite link: the friend lands on the home screen and counts toward fleet colours. */
export async function invite(): Promise<void> {
  try {
    if (WebApp?.shareMessage && WebApp.isVersionAtLeast?.('8.0')) {
      const { id } = await getJson<{ id: string | null }>('/api/share', { invite: '1' });
      if (id) {
        WebApp.shareMessage(id);
        return;
      }
    }
  } catch {
    /* fall through */
  }
  const bot = import.meta.env.VITE_BOT_USERNAME || 'ShipArenaBot';
  const app = import.meta.env.VITE_APP_SHORT_NAME || '';
  const link = `https://t.me/${bot}${app ? `/${app}` : ''}?startapp=r_${myId}`;
  const url = `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(T('invite_desc'))}`;
  if (WebApp) WebApp.openTelegramLink(url);
  else navigator.clipboard?.writeText(link);
}

/** Share today's Daily Battle result (built on the server from your real record). */
export async function shareDaily(text: string): Promise<void> {
  try {
    if (WebApp?.shareMessage && WebApp.isVersionAtLeast?.('8.0')) {
      const { id } = await getJson<{ id: string | null }>('/api/share', { daily: '1' });
      if (id) {
        WebApp.shareMessage(id);
        return;
      }
    }
  } catch {
    /* fall through */
  }
  const bot = import.meta.env.VITE_BOT_USERNAME || 'ShipArenaBot';
  const app = import.meta.env.VITE_APP_SHORT_NAME || '';
  const link = `https://t.me/${bot}${app ? `/${app}` : ''}?startapp=daily_${myId}`;
  const url = `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(text)}`;
  if (WebApp) WebApp.openTelegramLink(url);
  else navigator.clipboard?.writeText(`${text}\n${link}`);
}

export async function postJson<T>(path: string, params: Record<string, string> = {}): Promise<T> {
  const r = await fetch(api(path, params), { method: 'POST' });
  if (!r.ok) throw new Error(`${r.status}`);
  return r.json();
}

/** Ask once for permission to message the player (needed for "your battle is starting" pings). */
export function askWriteAccess(): void {
  if (!WebApp?.requestWriteAccess || !WebApp.isVersionAtLeast?.('6.9')) return;
  if (localStorage.getItem('wa')) return;
  localStorage.setItem('wa', '1');
  WebApp.requestWriteAccess();
}
