import { useEffect, useMemo, useRef } from 'react'
import { useVirtualizer, type VirtualItem } from '@tanstack/react-virtual'
import { cn } from '@/lib/class-names'
import { focusViewer } from '../focus-viewer'
import { SheetCell, type ColumnEdges } from './SheetCell'
import type { Merge, SheetData, SheetRow } from './sheet-model'

const HEADER = 24

function columnLetters(index: number): string {
  let letters = ''
  for (let left = index + 1; left > 0; left = Math.floor((left - 1) / 26)) {
    letters = String.fromCharCode(65 + ((left - 1) % 26)) + letters
  }
  return letters
}

type Line = { index: number; row: SheetRow; top: number }

/** Merged cells by the row they start in, and which cells they cover. */
function indexMerges(merges: readonly Merge[]): {
  starts: ReadonlyMap<string, Merge>
  covered: (row: number, column: number) => boolean
} {
  const starts = new Map(merges.map((merge) => [`${merge.top}:${merge.left}`, merge]))
  const byRow = new Map<number, Merge[]>()
  for (const merge of merges) {
    for (let row = merge.top; row <= Math.min(merge.bottom, merge.top + 2000); row += 1) {
      byRow.set(row, [...(byRow.get(row) ?? []), merge])
    }
  }
  return {
    starts,
    covered: (row, column) =>
      byRow.get(row)?.some(({ left, right }) => column >= left && column <= right) ?? false
  }
}

/** The rows with their place in the grid; a hidden row is there only when a passage cites it. */
function layOut(data: SheetData, cited: ReadonlySet<number>): { frozen: Line[]; body: Line[] } {
  const frozen: Line[] = []
  const body: Line[] = []
  let top = 0
  for (let index = 0; index < data.rows.length; index += 1) {
    if (index === data.frozenRows) {
      top = 0
    }
    const row = data.rows[index] ?? {
      number: index + 1,
      height: data.rowHeight,
      hidden: false,
      cells: []
    }
    if (row.hidden && !cited.has(index)) {
      continue
    }
    ;(index < data.frozenRows ? frozen : body).push({ index, row, top })
    top += row.height
  }
  return { frozen, body }
}

const endOf = (lines: readonly Line[]): number => {
  const last = lines.at(-1)
  return last ? last.top + last.row.height : 0
}

/** Copies whole cells as a table other apps can paste, whatever order the page holds them in. */
function copyCells(event: React.ClipboardEvent<HTMLDivElement>): void {
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed) {
    return
  }
  const cells = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[data-cell]')).filter(
    (cell) => selection.containsNode(cell, true)
  )
  if (cells.length < 2) {
    return
  }
  const rows = new Map<number, Map<number, string>>()
  for (const cell of cells) {
    const [row, column] = (cell.dataset.cell ?? '').split(':').map(Number)
    const text = (cell.textContent ?? '').replace(/[\t\n]+/g, ' ')
    rows.set(row, (rows.get(row) ?? new Map<number, string>()).set(column, text))
  }
  const columns = [...rows.values()].flatMap((row) => [...row.keys()])
  const first = Math.min(...columns)
  const width = Math.max(...columns) - first + 1
  const lines = [...rows.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, row]) =>
      Array.from({ length: width }, (_, at) => row.get(first + at) ?? '').join('\t')
    )
  event.clipboardData.setData('text/plain', lines.join('\n'))
  event.preventDefault()
}

export function SheetGrid({
  data,
  cited,
  label,
  jump
}: {
  data: SheetData
  cited: ReadonlySet<number>
  label: string
  /** Changes when the cited rows should come into view again. */
  jump: unknown
}): React.JSX.Element {
  const scrollRef = useRef<HTMLDivElement>(null)
  const gutter = Math.max(40, String(data.rows.length).length * 8 + 16)
  const edges = useMemo((): ColumnEdges => {
    const starts = [gutter]
    for (const width of data.widths) {
      starts.push(starts.at(-1)! + width)
    }
    return starts
  }, [data, gutter])
  const { frozen, body } = useMemo(() => layOut(data, cited), [data, cited])
  const merges = useMemo(() => indexMerges(data.merges), [data])
  const top = HEADER + endOf(frozen)
  const rows = useVirtualizer({
    count: body.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => body[index].row.height,
    getItemKey: (index) => body[index].index,
    overscan: 12,
    scrollMargin: top,
    scrollPaddingStart: top
  })
  const columns = useVirtualizer({
    horizontal: true,
    count: data.widths.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => data.widths[index],
    overscan: 4,
    scrollMargin: gutter
  })

  useEffect(() => focusViewer(scrollRef.current), [])

  useEffect(() => {
    // Rows can change height between sheets, and sizes are kept until asked for again.
    rows.measure()
    columns.measure()
    const first = body.findIndex(({ index }) => cited.has(index))
    if (first !== -1) {
      rows.scrollToIndex(Math.max(0, first - 2), { align: 'start' })
    }
  }, [rows, columns, body, cited, jump])

  const shownColumns = columns.getVirtualItems()
  const shownRows = rows.getVirtualItems().map((item) => body[item.index])
  const width = edges.at(-1)!
  const height = endOf(body)

  return (
    <div
      ref={scrollRef}
      role="table"
      aria-label={label}
      aria-rowcount={data.rows.length}
      aria-colcount={data.widths.length}
      tabIndex={0}
      onCopy={copyCells}
      className="scrollbar-editor relative min-h-0 flex-1 overflow-auto bg-background text-xs outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <div className="sticky top-0 z-20 bg-background" style={{ width, height: top }}>
        <div
          role="row"
          className="absolute left-0 top-0 w-full bg-muted"
          style={{ height: HEADER }}
        >
          <div
            aria-hidden
            className="sticky left-0 z-10 border-b border-r border-border bg-muted"
            style={{ width: gutter, height: HEADER }}
          />
          {shownColumns.map(({ index }) =>
            data.widths[index] > 0 ? (
              <div
                key={index}
                role="columnheader"
                className="absolute top-0 flex select-none items-center justify-center border-b border-r border-border text-[11px] text-muted-foreground"
                style={{ left: edges[index], width: data.widths[index], height: HEADER }}
              >
                {columnLetters(index)}
              </div>
            ) : null
          )}
        </div>
        {frozen.length > 0 ? (
          <div className="absolute left-0 w-full" style={{ top: HEADER, height: top - HEADER }}>
            <Lines
              lines={frozen}
              all={frozen}
              columns={shownColumns}
              {...{ data, edges, gutter, merges, cited }}
            />
            <div aria-hidden className="absolute inset-x-0 bottom-0 z-10 border-b border-border" />
          </div>
        ) : null}
      </div>
      <div role="rowgroup" className="relative" style={{ width, height }}>
        <Lines
          lines={shownRows}
          all={body}
          columns={shownColumns}
          {...{ data, edges, gutter, merges, cited }}
        />
      </div>
    </div>
  )
}

function Lines({
  lines,
  all,
  columns,
  data,
  edges,
  gutter,
  merges,
  cited
}: {
  lines: readonly Line[]
  all: readonly Line[]
  columns: readonly VirtualItem[]
  data: SheetData
  edges: ColumnEdges
  gutter: number
  merges: ReturnType<typeof indexMerges>
  cited: ReadonlySet<number>
}): React.JSX.Element {
  const first = lines[0]?.index ?? 0
  const last = lines.at(-1)?.index ?? -1
  const from = Math.max(0, (columns[0]?.index ?? 0) - 12)
  const to = columns.at(-1)?.index ?? -1
  // Text spills in from cells left of the view, so a few of those are drawn as well.
  const drawn = Array.from({ length: to - from + 1 }, (_, at) => from + at)
  const joined = data.merges.filter((merge) => merge.bottom >= first && merge.top <= last)
  return (
    <>
      {columns.map(({ index }) => (
        <div
          key={index}
          aria-hidden
          className="absolute inset-y-0 border-r border-border/50"
          style={{ left: edges[index], width: data.widths[index] }}
        />
      ))}
      {lines.map(({ index, row, top }) => (
        <div
          key={index}
          role="row"
          aria-rowindex={row.number}
          className="absolute left-0 w-full border-b border-border/50"
          style={{ top, height: row.height }}
        >
          <div
            role="rowheader"
            className={cn(
              'sticky left-0 z-10 flex select-none items-center justify-center border-b border-r border-border bg-muted text-[11px] tabular-nums text-muted-foreground',
              cited.has(index) &&
                'bg-[color-mix(in_oklab,var(--annotation-highlight)_35%,var(--muted))] font-medium text-foreground'
            )}
            style={{ width: gutter, height: row.height }}
          >
            {row.number}
          </div>
          {drawn.map((column) =>
            merges.covered(index, column) ? null : (
              <SheetCell key={column} row={row} column={column} edges={edges} />
            )
          )}
          {cited.has(index) ? (
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0 z-[2] bg-annotation-highlight/20"
            />
          ) : null}
        </div>
      ))}
      {joined.map((merge) => {
        const inside = all.filter(({ index }) => index >= merge.top && index <= merge.bottom)
        const start = inside[0]
        const row = data.rows[merge.top]
        if (!start || !row) {
          return null
        }
        return (
          <div
            key={`${merge.top}:${merge.left}`}
            role="row"
            aria-rowindex={row.number}
            className="absolute left-0 z-[1]"
            style={{ top: start.top }}
          >
            <SheetCell
              row={row}
              column={merge.left}
              edges={edges}
              span={{
                width: edges[merge.right + 1] - edges[merge.left],
                height: endOf(inside) - start.top
              }}
            />
          </div>
        )
      })}
    </>
  )
}
