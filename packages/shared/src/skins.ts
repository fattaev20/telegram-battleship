// Ship designs, unlocked by inviting friends. A friend counts once they finish a battle with real players.
// Designs only change looks: ship art on the board and the effect shown when you hit. Rules are the same for all.

export interface Skin {
  id: string;
  /** Friends needed to unlock (0 = free for everyone). */
  need: number;
  /** Top-down board colours. */
  hull: string;
  deck: string;
  sail: string;
  /** Emoji that pops on a cell when this player hits. */
  fx: string;
}

export const SKINS: Skin[] = [
  { id: 'iron', need: 0, hull: '#3b3f46', deck: '#7a6650', sail: '#b3202a', fx: '💥' },
  { id: 'crimson', need: 3, hull: '#5c2a1d', deck: '#9a6a44', sail: '#c8372d', fx: '🔥' },
  { id: 'kraken', need: 5, hull: '#aebdba', deck: '#7f8f8c', sail: '#3b5ba5', fx: '🐙' },
  { id: 'emerald', need: 10, hull: '#6e4529', deck: '#94683d', sail: '#2e9e57', fx: '🐍' },
  { id: 'storm', need: 15, hull: '#2a2930', deck: '#4d4757', sail: '#7a55a0', fx: '⚡' },
  { id: 'golden', need: 20, hull: '#c9a24a', deck: '#efe0b4', sail: '#f7d774', fx: '✨' },
];

export const DEFAULT_SKIN = SKINS[0];

export const skinById = (id?: string | null): Skin | undefined => SKINS.find((s) => s.id === id);

/** Design for an id, falling back to the default. */
export const skinOf = (id?: string | null): Skin => skinById(id) ?? DEFAULT_SKIN;

/** Next design still locked for this many friends, if any. */
export const nextSkin = (friends: number): Skin | undefined => SKINS.find((s) => s.need > friends);
