/** Public nicknames for the global leaderboard, so nobody's Telegram name is shown there. */

export const NICK_MIN = 3;
export const NICK_MAX = 16;

/** Trims and checks a nickname: letters (any script), digits, space, _ . -; 3–16 chars. Null if not allowed. */
export function cleanNick(raw: string): string | null {
  const s = raw.normalize('NFC').trim().replace(/\s+/g, ' ');
  const n = [...s].length;
  if (n < NICK_MIN || n > NICK_MAX) return null;
  if (!/^[\p{L}\p{N}][\p{L}\p{N} _.\-]*$/u.test(s)) return null;
  return s;
}

const ADJ = ['Bold', 'Iron', 'Salty', 'Swift', 'Silent', 'Storm', 'Grim', 'Lucky', 'Red', 'Brave', 'Wild', 'Sly'];
const NOUN = ['Kraken', 'Corsair', 'Admiral', 'Captain', 'Gunner', 'Mariner', 'Raider', 'Shark', 'Buccaneer', 'Helmsman'];

/** Nickname for players who haven't picked one. Stable per player and reveals nothing about the id. */
export function defaultNick(id: number): string {
  let h = (id ^ 0x5bd1e995) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39) >>> 0;
  h = (h ^ (h >>> 15)) >>> 0;
  return `${ADJ[h % ADJ.length]} ${NOUN[(h >>> 8) % NOUN.length]} ${(h >>> 16) % 1000}`;
}
