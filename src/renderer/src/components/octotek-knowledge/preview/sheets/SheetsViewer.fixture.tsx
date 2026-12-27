import { strToU8, zipSync } from 'fflate'
import { defineFixture } from '../../../../component-fixtures/component-fixture'
import type { KnowledgePreviewPassage } from '../knowledge-preview-state'
import SheetsViewer from './SheetsViewer'

const MAIN = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const rels = (items: [string, string, string][]): string =>
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items
    .map(
      ([id, type, target]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`
    )
    .join('')}</Relationships>`

type Value = string | number | null
/** One row of cells; `styles` are places in the style list below, column by column. */
const row = (at: number, values: Value[], styles: number[] = []): string =>
  `<row r="${at}">${values
    .map((value, column) => {
      const open = `<c r="${String.fromCharCode(65 + column)}${at}" s="${styles[column] ?? 0}"`
      return value === null
        ? `${open}/>`
        : typeof value === 'number'
          ? `${open}><v>${value}</v></c>`
          : `${open} t="inlineStr"><is><t>${value}</t></is></c>`
    })
    .join('')}</row>`

const STYLES = `<styleSheet ${MAIN}><numFmts><numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0.00;[Red]\\(&quot;$&quot;#,##0.00\\)"/><numFmt numFmtId="165" formatCode="d mmm yyyy"/></numFmts><fonts><font><sz val="11"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/></font><font><b/><sz val="15"/></font><font><b/><sz val="11"/></font></fonts><fills><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1F4E78"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDDEBF7"/></patternFill></fill></fills><cellXfs><xf/><xf fontId="1" fillId="2"/><xf fontId="2"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="164"/><xf numFmtId="10"/><xf numFmtId="165"/><xf fontId="3" fillId="3"/><xf fontId="3" fillId="3" numFmtId="164"/><xf><alignment wrapText="1" vertical="top"/></xf></cellXfs></styleSheet>`

const ORDERS = Array.from({ length: 5000 }, (_, at) =>
  row(at + 2, [1001 + at, 45658 + (at % 700), `Customer ${at + 1}`, 20.5 + at * 3], [0, 5, 0, 3])
).join('')

const SHEETS: [string, string, string][] = [
  [
    'Budget',
    '',
    `<cols><col min="1" max="1" width="18"/><col min="5" max="5" width="30"/></cols><sheetData>${[
      row(1, ['Warehouse budget 2026'], [2]),
      row(3, ['Item', 'January', 'February', 'Share', 'Notes'], [1, 1, 1, 1, 1]),
      row(
        4,
        [
          'Rent',
          4200,
          4200,
          0.18,
          'Paid on the first of the month, by bank transfer to the landlord'
        ],
        [0, 3, 3, 4, 8]
      ),
      row(5, ['Staff', 18900, 19400, 0.79, 'Two people start in February'], [0, 3, 3, 4]),
      row(6, ['Refund', -320.4, 0, 0.004], [0, 3, 3, 4]),
      row(7, ['Total', 22779.6, 23600, null, null], [6, 7, 7, 6, 6]),
      row(9, ['Prices leave out tax, and are the ones the suppliers sent in December'])
    ].join('')}</sheetData><mergeCells><mergeCell ref="A1:E1"/></mergeCells>`
  ],
  ['Rates', 'state="hidden"', `<sheetData>${row(1, ['Not for reading'])}</sheetData>`],
  [
    'Orders',
    '',
    `<sheetViews><sheetView><pane ySplit="1" state="frozen"/></sheetView></sheetViews><cols><col min="3" max="3" width="20"/></cols><sheetData>${row(1, ['Order', 'Date', 'Customer', 'Amount'], [6, 6, 6, 6])}${ORDERS}</sheetData>`
  ]
]

const BOOK = zipSync(
  Object.fromEntries(
    Object.entries({
      '_rels/.rels': rels([['r1', 'officeDocument', 'xl/workbook.xml']]),
      'xl/workbook.xml': `<workbook ${MAIN} xmlns:r="${REL}"><sheets>${SHEETS.map(([name, state], at) => `<sheet name="${name}" sheetId="${at + 1}" ${state} r:id="s${at + 1}"/>`).join('')}</sheets></workbook>`,
      'xl/_rels/workbook.xml.rels': rels([
        ...SHEETS.map((_, at): [string, string, string] => [
          `s${at + 1}`,
          'worksheet',
          `worksheets/sheet${at + 1}.xml`
        ]),
        ['r9', 'styles', 'styles.xml']
      ]),
      'xl/styles.xml': STYLES,
      ...Object.fromEntries(
        SHEETS.map(([, , body], at) => [
          `xl/worksheets/sheet${at + 1}.xml`,
          `<worksheet ${MAIN}>${body}</worksheet>`
        ])
      )
    }).map(([name, xml]) => [name, strToU8(xml)])
  )
)

const CSV = strToU8(
  '\ufeffName;City;Amount;Note\n"Smith; Ana";Utrecht;1200;"She said ""yes"""\nLee;Malmö;85,5;"Two\nlines"\n\nKim;Oslo;-40;\n'
)

const CITED: KnowledgePreviewPassage = {
  chunkIndex: 20,
  heading: 'Orders',
  pageFrom: 3,
  pageTo: 3,
  content:
    '| Order | Date | Customer | Amount |\n| 1520 | 2026-06-04 | Customer 520 | 1577.5 |\n| 1521 | 2026-06-05 | Customer 521 | 1580.5 |'
}

const show = (bytes: Uint8Array, extension: string, passage: KnowledgePreviewPassage | null) => (
  <div className="h-[440px] border border-border">
    <SheetsViewer bytes={bytes} extension={extension} passage={passage} onError={() => {}} />
  </div>
)

export const workbook = defineFixture({ width: 760, render: () => show(BOOK, 'xlsx', null) })
export const citedRows = defineFixture({ width: 760, render: () => show(BOOK, 'xlsx', CITED) })
export const csv = defineFixture({ width: 760, render: () => show(CSV, 'csv', null) })
