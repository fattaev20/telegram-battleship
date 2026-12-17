import { skinById, type Key } from '@battleship/shared';
import { T } from './lang';

/** Small ship badge shown next to a player's name. Renders nothing when there is none. */
export function Badge({ id }: { id?: string | null }) {
  const s = skinById(id);
  if (!s) return null;
  const name = T(`skin_${s.id}` as Key);
  return <img class="badge" src={`/badges/${s.id}.webp`} alt={name} title={name} width={20} height={20} loading="lazy" />;
}
