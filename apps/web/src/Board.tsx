import type { Mark, Ship } from '@battleship/shared';
import { key, shipCells } from '@battleship/shared';

interface Props {
  size: number;
  ships?: Ship[];
  marks?: Record<string, Mark>;
  pending?: Set<string>;
  pings?: Set<string>;
  /** Cells to outline: the selected ship while placing, or the latest shots. */
  focus?: Set<string>;
  onCell?: (x: number, y: number) => void;
  small?: boolean;
  dim?: boolean;
}

export function Board({ size, ships = [], marks = {}, pending, pings, focus, onCell, small, dim }: Props) {
  const shipAt = new Set(ships.flatMap((s) => shipCells(s).map(([x, y]) => key(x, y))));
  const cells = [];
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const k = key(x, y);
      const m = marks[k];
      const cls = [
        'cell',
        shipAt.has(k) && 'ship',
        m,
        pending?.has(k) && 'pending',
        pings?.has(k) && 'ping',
        focus?.has(k) && 'focus',
        onCell && !m && 'live',
      ]
        .filter(Boolean)
        .join(' ');
      cells.push(
        <button
          key={k}
          class={cls}
          disabled={!onCell || !!m}
          onClick={() => onCell?.(x, y)}
          aria-label={`${String.fromCharCode(65 + x)}${y + 1}`}
        >
          {m === 'hit' || m === 'sunk' ? '✕' : ''}
        </button>,
      );
    }
  return (
    <div class={`board${small ? ' small' : ''}${dim ? ' dim' : ''}`} style={{ '--n': size }}>
      {cells}
    </div>
  );
}
