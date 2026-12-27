import { heldColor } from '../office-color'
import { flag, kid, kids, num } from '../office-zip'
import { px, type SlideContext } from './deck'
import { cssBackground, fillElement, readFill, readStroke } from './slide-paint'
import type { CitedParts } from './SlideShapes'
import { SlideParagraphs } from './SlideText'

type CellLook = {
  fill: React.CSSProperties
  borders: Partial<Record<Side, string>>
  color: string | null
  bold: boolean
}
type Side = 'Left' | 'Right' | 'Top' | 'Bottom'

const NO_STYLE = '{2D5ABB26-0587-4C30-8999-92F81FD0307C}'
const GRID_ONLY = '{5940675A-B579-460E-94D1-54222C63F5DA}'
// PowerPoint leaves its built-in "Medium Style 2" out of the file; these are its accents.
const MEDIUM_STYLES: Record<string, string> = {
  '{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}': 'accent1',
  '{21E4AEA4-8DFA-4A89-87EB-49C32662AFE0}': 'accent2',
  '{F5AB1C69-6EDB-4FF4-983F-18BD219EF322}': 'accent3',
  '{00A15C55-8517-42AA-B614-E9B94910E393}': 'accent4',
  '{7DF18680-E054-41AD-8BC1-D1AEF772440D}': 'accent5',
  '{93296810-A885-4BE3-A3E7-6D5BEEA58F35}': 'accent6'
}

type Position = { row: number; column: number; rows: number; columns: number }

function regions(properties: Element | null, at: Position): string[] {
  const on = (name: string): boolean => flag(properties, name) === true
  const first = on('firstRow') && at.row === 0
  const last = on('lastRow') && at.row === at.rows - 1
  const banded = at.row - (on('firstRow') ? 1 : 0)
  return [
    'wholeTbl',
    ...(on('bandRow') && !first && !last ? [banded % 2 === 0 ? 'band1H' : 'band2H'] : []),
    ...(on('firstCol') && at.column === 0 ? ['firstCol'] : []),
    ...(on('lastCol') && at.column === at.columns - 1 ? ['lastCol'] : []),
    ...(last ? ['lastRow'] : []),
    ...(first ? ['firstRow'] : [])
  ]
}

function fileLook(style: Element, parts: string[], at: Position, context: SlideContext): CellLook {
  const look: CellLook = { fill: {}, borders: {}, color: null, bold: false }
  for (const name of parts) {
    const part = kid(style, name)
    const cell = kid(part, 'tcStyle')
    const words = kid(part, 'tcTxStyle')
    const fill = fillElement(kid(cell, 'fill'))
    if (fill) {
      look.fill = cssBackground(readFill(fill, context))
    }
    look.color = heldColor(words, context.colors) ?? look.color
    look.bold = words?.getAttribute('b') === 'on' ? true : look.bold
    const line = (side: Side, edge: string, inside: string, outer: boolean): void => {
      const own = kid(cell, 'tcBdr', name === 'wholeTbl' && !outer ? inside : edge)
      const stroke = own ? readStroke([kid(own, 'ln')], null, context) : null
      if (stroke) {
        look.borders[side] = `${stroke.width}px solid ${stroke.color}`
      }
    }
    line('Left', 'left', 'insideV', at.column === 0)
    line('Right', 'right', 'insideV', at.column === at.columns - 1)
    line('Top', 'top', 'insideH', at.row === 0)
    line('Bottom', 'bottom', 'insideH', at.row === at.rows - 1)
  }
  return look
}

function builtInLook(accent: string, parts: string[], context: SlideContext): CellLook {
  const theme = (name: string): string =>
    `#${context.colors.theme.get(context.colors.map.get(name) ?? name) ?? '4472C4'}`
  const strong = parts.some((part) => /^(first|last)/.test(part))
  const tint = parts.includes('band1H') ? 40 : 20
  const line = `1px solid ${theme('bg1')}`
  return {
    fill: {
      backgroundColor: strong
        ? theme(accent)
        : `color-mix(in srgb-linear, ${theme(accent)} ${tint}%, ${theme('bg1')})`
    },
    borders: { Left: line, Right: line, Top: line, Bottom: line },
    color: strong ? theme('bg1') : theme('tx1'),
    bold: strong
  }
}

function cellLook(table: Element, at: Position, context: SlideContext): CellLook {
  const properties = kid(table, 'tblPr')
  const id = kid(properties, 'tableStyleId')?.textContent?.trim() ?? NO_STYLE
  const parts = regions(properties, at)
  const style = kids(context.deck.pkg.xml('ppt/tableStyles.xml'), 'tblStyle').find(
    (each) => each.getAttribute('styleId') === id
  )
  if (style) {
    return fileLook(style, parts, at, context)
  }
  if (id === NO_STYLE || id === GRID_ONLY) {
    const line = id === GRID_ONLY ? '1px solid currentColor' : undefined
    return {
      fill: {},
      borders: line ? { Left: line, Right: line, Top: line, Bottom: line } : {},
      color: null,
      bold: false
    }
  }
  return builtInLook(MEDIUM_STYLES[id] ?? 'accent1', parts, context)
}

const ANCHOR: Record<string, React.CSSProperties['verticalAlign']> = {
  ctr: 'middle',
  b: 'bottom'
}

export function SlideTable({
  table,
  width,
  context,
  cited
}: {
  table: Element
  width: number
  context: SlideContext
  cited: CitedParts
}): React.JSX.Element {
  const columns = kids(kid(table, 'tblGrid'), 'gridCol').map((column) => px(num(column, 'w')))
  const rows = kids(table, 'tr')
  const total = columns.reduce((sum, each) => sum + each, 0)
  const defaults = kid(context.deck.pkg.xml('ppt/presentation.xml'), 'defaultTextStyle')
  return (
    <table
      className="cursor-text select-text"
      style={{ width: total || width, tableLayout: 'fixed', borderCollapse: 'collapse' }}
    >
      <colgroup>
        {columns.map((each, index) => (
          <col key={index} style={{ width: each }} />
        ))}
      </colgroup>
      <tbody>
        {rows.map((row, rowIndex) => (
          <tr
            key={rowIndex}
            data-cited={cited.has(row) ? '' : undefined}
            className={
              cited.has(row)
                ? 'outline-2 -outline-offset-1 outline-annotation-highlight'
                : undefined
            }
            style={{ height: px(num(row, 'h')) }}
          >
            {kids(row, 'tc').map((cell, column) => {
              if (flag(cell, 'hMerge') || flag(cell, 'vMerge')) {
                return null
              }
              const properties = kid(cell, 'tcPr')
              const look = cellLook(
                table,
                { row: rowIndex, column, rows: rows.length, columns: columns.length },
                context
              )
              const own = fillElement(properties)
              const border = (side: Side, name: string): string | undefined => {
                const line = kid(properties, name)
                if (!line || !fillElement(line)) {
                  return look.borders[side]
                }
                const stroke = readStroke([line], null, context)
                return stroke ? `${stroke.width}px solid ${stroke.color}` : 'none'
              }
              const inset = (name: string, fallback: number): number =>
                px(num(properties, name) ?? fallback)
              const body = kid(cell, 'txBody')
              return (
                <td
                  key={column}
                  colSpan={num(cell, 'gridSpan') ?? 1}
                  rowSpan={num(cell, 'rowSpan') ?? 1}
                  style={{
                    ...(own ? cssBackground(readFill(own, context)) : look.fill),
                    borderLeft: border('Left', 'lnL'),
                    borderRight: border('Right', 'lnR'),
                    borderTop: border('Top', 'lnT'),
                    borderBottom: border('Bottom', 'lnB'),
                    padding: `${inset('marT', 45_720)}px ${inset('marR', 91_440)}px ${inset('marB', 45_720)}px ${inset('marL', 91_440)}px`,
                    verticalAlign: ANCHOR[properties?.getAttribute('anchor') ?? ''] ?? 'top',
                    whiteSpace: 'pre-wrap',
                    overflowWrap: 'break-word'
                  }}
                >
                  {body ? (
                    <SlideParagraphs
                      body={body}
                      layers={{
                        lists: [kid(body, 'lstStyle'), defaults],
                        styleColor: look.color,
                        bold: look.bold
                      }}
                      context={context}
                    />
                  ) : null}
                </td>
              )
            })}
          </tr>
        ))}
      </tbody>
    </table>
  )
}
