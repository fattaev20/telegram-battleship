import type { Mark, Ship } from '@battleship/shared';
import { key, shipCells, skinOf } from '@battleship/shared';

/** Hit effect of the latest shot: the shooter's design emoji pops on these cells. */
export interface Fx {
  cells: Set<string>;
  emoji: string;
  /** Changes with every new shot so the animation replays. */
  id: string;
}

interface Props {
  size: number;
  ships?: Ship[];
  marks?: Record<string, Mark>;
  /** Cells to outline: the selected ship while placing, or the latest shots. */
  focus?: Set<string>;
  /** Per-cell accent colour (Battle Royale: whose ship was hit). */
  colors?: Record<string, string>;
  /** If given, exactly these cells can be tapped (Battle Royale target grid). */
  open?: Set<string>;
  onCell?: (x: number, y: number) => void;
  small?: boolean;
  dim?: boolean;
  /** Ship design of whoever owns these ships. */
  skin?: string;
  fx?: Fx;
}

/** Which part of a ship each cell is, so cells join into one hull: bow, mid, stern or a 1-cell boat. */
function segments(ships: Ship[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const s of ships) {
    const cells = shipCells(s);
    cells.forEach(([x, y], i) => {
      const part = cells.length === 1 ? 'solo' : i === 0 ? 'stern' : i === cells.length - 1 ? 'bow' : 'mid';
      m.set(key(x, y), `seg-${part}${s.vertical ? ' v' : ''}`);
    });
  }
  return m;
}

export function Board({ size, ships = [], marks = {}, focus, colors, open, onCell, small, dim, skin, fx }: Props) {
  const seg = segments(ships);
  const d = skinOf(skin);
  const cells = [];
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const k = key(x, y);
      const m = marks[k];
      const part = seg.get(k);
      const tappable = !!onCell && (open ? open.has(k) : !m);
      const cls = ['cell', part && `ship ${part}`, m, focus?.has(k) && 'focus', tappable && !part && 'live']
        .filter(Boolean)
        .join(' ');
      const c = colors?.[k];
      const struck = m === 'hit' || m === 'sunk';
      cells.push(
        <button
          key={k}
          class={cls}
          style={c ? { '--c': c } : undefined}
          disabled={!tappable}
          onClick={() => onCell?.(x, y)}
          aria-label={`${String.fromCharCode(65 + x)}${y + 1}`}
        >
          {struck && <span class="x">✕</span>}
          {struck && fx?.cells.has(k) && (
            <span class="fx" key={fx.id}>
              {fx.emoji}
            </span>
          )}
        </button>,
      );
    }
  return (
    <div
      class={`board${small ? ' small' : ''}${dim ? ' dim' : ''}`}
      style={{ '--n': size, '--hull': d.hull, '--deck': d.deck, '--sail': d.sail }}
    >
      {cells}
    </div>
  );
}
