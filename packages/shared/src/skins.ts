// Ship designs, bought for gold coins (Iron Citadel is free).
// Designs only change looks: ship art on the board and the effect shown when you hit. Rules are the same for all.

import { DESIGN_PRICE } from './coins';

export interface Skin {
  id: string;
  /** Price in coins (0 = free for everyone). */
  price: number;
  /** Top-down board colours. */
  hull: string;
  deck: string;
  sail: string;
  /** Emoji that pops on a cell when this player hits. */
  fx: string;
}

export const SKINS: Skin[] = [
  { id: 'iron', price: 0, hull: '#3b3f46', deck: '#7a6650', sail: '#b3202a', fx: '💥' },
  { id: 'crimson', price: DESIGN_PRICE, hull: '#5c2a1d', deck: '#9a6a44', sail: '#c8372d', fx: '🔥' },
  { id: 'kraken', price: DESIGN_PRICE, hull: '#aebdba', deck: '#7f8f8c', sail: '#3b5ba5', fx: '🐙' },
  { id: 'emerald', price: DESIGN_PRICE, hull: '#6e4529', deck: '#94683d', sail: '#2e9e57', fx: '🐍' },
  { id: 'storm', price: DESIGN_PRICE, hull: '#2a2930', deck: '#4d4757', sail: '#7a55a0', fx: '⚡' },
  { id: 'golden', price: DESIGN_PRICE, hull: '#c9a24a', deck: '#efe0b4', sail: '#f7d774', fx: '✨' },
];

export const DEFAULT_SKIN = SKINS[0];

export const skinById = (id?: string | null): Skin | undefined => SKINS.find((s) => s.id === id);

/** Design for an id, falling back to the default. */
export const skinOf = (id?: string | null): Skin => skinById(id) ?? DEFAULT_SKIN;

/** Owned designs are stored as ",crimson,kraken,". */
export const owns = (owned: string | null | undefined, id: string): boolean =>
  skinOf(id).price === 0 || (owned ?? '').includes(`,${id},`);
