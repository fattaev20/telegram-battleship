import type { Mark, Ship } from '@battleship/shared';
import { key, shipCells, skinColor } from '@battleship/shared';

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
  /** Fleet colour of whoever owns these ships. */
  skin?: string;
}

export function Board({ size, ships = [], marks = {}, focus, colors, open, onCell, small, dim, skin }: Props) {
  const shipAt = new Set(ships.flatMap((s) => shipCells(s).map(([x, y]) => key(x, y))));
  const cells = [];
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const k = key(x, y);
      const m = marks[k];
      const own = shipAt.has(k);
      const tappable = !!onCell && (open ? open.has(k) : !m);
      const cls = [
        'cell',
        own && 'ship',
        m,
        focus?.has(k) && 'focus',
        tappable && !own && 'live',
      ]
        .filter(Boolean)
        .join(' ');
      const c = colors?.[k];
      cells.push(
        <button
          key={k}
          class={cls}
          style={c ? { '--c': c } : undefined}
          disabled={!tappable}
          onClick={() => onCell?.(x, y)}
          aria-label={`${String.fromCharCode(65 + x)}${y + 1}`}
        >
          {m === 'hit' || m === 'sunk' ? '✕' : ''}
        </button>,
      );
    }
  return (
    <div class={`board${small ? ' small' : ''}${dim ? ' dim' : ''}${skin ? ' skinned' : ''}`} style={{ '--n': size, '--skin': skinColor(skin) }}>
      {cells}
    </div>
  );
}
