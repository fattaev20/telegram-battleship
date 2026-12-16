// Fleet colours unlocked by inviting friends. A friend counts once they finish a game with real players.

export interface Skin {
  id: string;
  /** Friends needed to unlock. */
  need: number;
  color: string;
}

export const SKINS: Skin[] = [
  { id: 'gold', need: 1, color: '#f5b700' },
  { id: 'ruby', need: 3, color: '#e0115f' },
  { id: 'emerald', need: 5, color: '#10b981' },
  { id: 'neon', need: 10, color: '#00e5ff' },
];

export const skinById = (id?: string | null): Skin | undefined => SKINS.find((s) => s.id === id);

/** Colour for a skin id, if the player has it. */
export const skinColor = (id?: string | null): string | undefined => skinById(id)?.color;

/** Next skin still locked for this many friends, if any. */
export const nextSkin = (friends: number): Skin | undefined => SKINS.find((s) => s.need > friends);
