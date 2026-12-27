import { memo } from 'react'
import { cn } from '@/lib/class-names'
import { isLightColor } from '../office-color'
import { LINE, textWidth, type Cell, type SheetRow } from './sheet-model'

/** Where each column starts, with the end of the last one after them. */
export type ColumnEdges = readonly number[]

type InkStyle = React.CSSProperties & { '--cell-ink': string }
type LinesStyle = React.CSSProperties & { '--lines': number }

/** Black and gray text is the reader's own text color; other colors stay, softened on dark. */
function inkOf(cell: Cell): { className?: string; style?: React.CSSProperties } {
  const { style } = cell
  const color = cell.red ? 'rgb(220 38 38)' : (style?.color ?? null)
  if (style?.fill) {
    return { style: { color: color ?? (isLightColor(style.fill) ? '#1a1a1a' : '#ffffff') } }
  }
  const [r = 0, g = 0, b = 0] = (color?.match(/\d+/g) ?? []).map(Number)
  if (!color || Math.max(r, g, b) < 60 || Math.min(r, g, b) > 235) {
    return {}
  }
  const ink: InkStyle = { '--cell-ink': color }
  return {
    className:
      'text-(--cell-ink) dark:text-[color-mix(in_oklab,var(--cell-ink)_55%,var(--foreground))]',
    style: ink
  }
}

/** How far text runs over the empty cells beside it, to a column's edge, as a sheet shows it. */
function spillEnd(row: SheetRow, column: number, edges: ColumnEdges, needed: number): number {
  let end = column + 1
  while (end < edges.length - 1 && edges[end] - edges[column] < needed && !row.cells[end]) {
    end += 1
  }
  return end
}

type Span = { width: number; height: number }

/** How wide a cell shows and whether its text wraps, spills over or is cut. */
function cellBox(
  row: SheetRow,
  column: number,
  edges: ColumnEdges,
  span: Span | undefined
): { width: number; height: number; lines: LinesStyle | undefined; spills: boolean; cut: boolean } {
  const cell = row.cells[column]
  const width = span?.width ?? edges[column + 1] - edges[column]
  const height = span?.height ?? row.height
  const size = cell?.style?.size ?? 1
  const needed = cell ? textWidth(cell.text, size) + 14 : 0
  const wraps = Boolean(cell?.style?.wrap) || Boolean(span && needed > width)
  const spills = !span && !wraps && cell?.align === 'left' && !cell.style?.fill && needed > width
  const shown = spills ? edges[spillEnd(row, column, edges, needed)] - edges[column] : width
  const lines = wraps ? Math.max(1, Math.floor((height - 6) / (LINE * size))) : 1
  return {
    width: shown,
    height,
    lines: wraps ? { '--lines': lines } : undefined,
    spills,
    cut: needed > shown * lines
  }
}

function boxClass(cell: Cell | undefined, over: boolean): string {
  const style = cell?.style
  const upright = style?.valign ?? 'center'
  return cn(
    'absolute top-0 flex overflow-hidden border-b border-r border-border/50 px-1.5',
    over && !style?.fill && 'bg-background',
    upright === 'top'
      ? 'items-start pt-1'
      : upright === 'center'
        ? 'items-center'
        : 'items-end pb-1',
    cell?.align === 'right' && 'justify-end text-right tabular-nums',
    cell?.align === 'center' && 'justify-center text-center',
    style?.bold && 'font-semibold',
    style?.italic && 'italic'
  )
}

function boxStyle(style: Cell['style'] | undefined): React.CSSProperties {
  const size = style?.size ?? 1
  const drawn = [style?.underline && 'underline', style?.strike && 'line-through'].filter(Boolean)
  return {
    background: style?.fill ?? undefined,
    fontSize: size === 1 ? undefined : `${size}em`,
    lineHeight: `${LINE * size}px`,
    paddingLeft: style?.indent ? 6 + style.indent * 9 : undefined,
    textDecoration: drawn.join(' ') || undefined
  }
}

export const SheetCell = memo(function SheetCell({
  row,
  column,
  edges,
  span
}: {
  row: SheetRow
  column: number
  edges: ColumnEdges
  /** The box of a merged cell, which stands over the cells it joins. */
  span?: Span
}): React.JSX.Element | null {
  const cell = row.cells[column]
  const box = cellBox(row, column, edges, span)
  if (box.width <= 0 || (!cell && !span)) {
    return null
  }
  const ink = cell ? inkOf(cell) : {}
  return (
    <div
      role="cell"
      aria-colindex={column + 1}
      data-cell={`${row.number}:${column}`}
      title={cell && box.cut ? cell.text : undefined}
      className={cn(boxClass(cell, Boolean(span) || box.spills), ink.className)}
      style={{
        left: edges[column],
        width: box.width,
        height: box.height,
        ...boxStyle(cell?.style),
        ...ink.style
      }}
    >
      <span
        className={cn(
          'min-w-0 select-text',
          // Slanted letters lean past their own width, which clipping would cut.
          cell?.style?.italic && 'pr-0.5',
          box.lines
            ? 'line-clamp-(--lines) whitespace-pre-wrap break-words'
            : 'truncate whitespace-pre'
        )}
        style={box.lines}
      >
        {box.lines ? cell?.text : cell?.text.replace(/\n/g, ' ')}
      </span>
    </div>
  )
})
