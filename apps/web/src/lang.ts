import { type Key, type Lang, LANGS, langOf, t, tErr } from '@battleship/shared';

const saved = localStorage.getItem('lang') as Lang | null;
const tgCode = (window.Telegram?.WebApp?.initDataUnsafe?.user as { language_code?: string } | undefined)?.language_code;

/** Chosen language, else Telegram's, else the browser's. */
export const lang: Lang = saved && LANGS.includes(saved) ? saved : langOf(tgCode ?? navigator.language);

export const T = (k: Key, vars?: Record<string, string | number>) => t(lang, k, vars);
export const TE = (msg: string) => tErr(lang, msg);

export function setLang(l: Lang) {
  localStorage.setItem('lang', l);
  location.reload();
}
