// Small made-up documents for the preview fixtures, written out by hand so no binary file is kept.
import { strToU8, zipSync } from 'fflate'

export const LEAVE_PASSAGE =
  'Everyone gets 25 days of paid leave a year. Ask for leave at least two weeks ahead, in the calendar.\nUp to five unused days move to the next year and end on 31 March.'

const pdfText = (size: number, x: number, y: number, text: string): string =>
  `BT /F${size > 12 ? 2 : 1} ${size} Tf ${x} ${y} Td (${text}) Tj ET`

const PDF_PAGES = [
  [
    pdfText(24, 72, 700, 'Team handbook'),
    pdfText(11, 72, 664, 'How we work together, and what you can count on.'),
    pdfText(16, 72, 610, 'Working hours'),
    pdfText(11, 72, 584, 'The office is open from 8 to 18. Choose your own hours around the daily'),
    pdfText(11, 72, 568, 'meeting at 10.')
  ],
  [
    pdfText(16, 72, 700, 'Leave'),
    pdfText(11, 72, 672, 'Everyone gets 25 days of paid leave a year. Ask for leave at least two'),
    pdfText(11, 72, 656, 'weeks ahead, in the calendar.'),
    pdfText(11, 72, 632, 'Up to five unused days move to the next year and end on 31 March.'),
    pdfText(16, 72, 584, 'Sick days'),
    pdfText(11, 72, 556, 'Tell your lead before 9. A note is needed from the third day.')
  ]
]

export function handbookPdf(): Uint8Array {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${PDF_PAGES.length} /Kids [${PDF_PAGES.map((_, index) => `${5 + index * 2} 0 R`).join(' ')}] >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>',
    ...PDF_PAGES.flatMap((lines, index) => {
      const stream = lines.join('\n')
      return [
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${6 + index * 2} 0 R /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> >>`,
        `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`
      ]
    })
  ]
  let file = '%PDF-1.4\n'
  const offsets = objects.map((body, index) => {
    const at = file.length
    file += `${index + 1} 0 obj\n${body}\nendobj\n`
    return at
  })
  const table = file.length
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets
    .map((at) => `${`${at}`.padStart(10, '0')} 00000 n \n`)
    .join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF`
  return strToU8(file)
}

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006'
const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const run = (text: string, look = ''): string =>
  `<w:r><w:rPr>${look}</w:rPr><w:t xml:space="preserve">${text}</w:t></w:r>`
const line = (text: string): string =>
  `<w:p><w:pPr><w:spacing w:after="160" w:line="276" w:lineRule="auto"/></w:pPr>${run(text, '<w:sz w:val="22"/>')}</w:p>`
const title = (text: string, size: number): string =>
  `<w:p><w:pPr><w:spacing w:before="240" w:after="120"/></w:pPr>${run(text, `<w:b/><w:color w:val="1F3864"/><w:sz w:val="${size}"/>`)}</w:p>`
const edge = (side: string): string => `<w:${side} w:val="single" w:sz="4" w:color="BFBFBF"/>`
const table = (rows: string[][]): string =>
  `<w:tbl><w:tblPr><w:tblW w:w="9000" w:type="dxa"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(edge).join('')}</w:tblBorders></w:tblPr><w:tblGrid>${rows[0].map(() => '<w:gridCol w:w="3000"/>').join('')}</w:tblGrid>${rows
    .map((cells) => `<w:tr>${cells.map((cell) => `<w:tc>${line(cell)}</w:tc>`).join('')}</w:tr>`)
    .join('')}</w:tbl>`

export function handbookDocx(): Uint8Array {
  const body = [
    title('Team handbook', 40),
    line('How we work together, and what you can count on.'),
    title('Leave', 28),
    line(
      'Everyone gets 25 days of paid leave a year. Ask for leave at least two weeks ahead, in the calendar.'
    ),
    line('Up to five unused days move to the next year and end on 31 March.'),
    title('Who to ask', 28),
    table([
      ['Topic', 'Person', 'Answer within'],
      ['Leave', 'Nora Lind', 'Two days'],
      ['Travel', 'Omar Reyes', 'One week']
    ])
  ].join('')
  return zipSync({
    '[Content_Types].xml': strToU8(
      `<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`
    ),
    '_rels/.rels': strToU8(
      `<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="r1" Type="${OFFICE}/officeDocument" Target="word/document.xml"/></Relationships>`
    ),
    'word/document.xml': strToU8(
      `<w:document ${W}><w:body>${body}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1200" w:right="1440" w:bottom="1200" w:left="1440"/></w:sectPr></w:body></w:document>`
    )
  })
}

export const handbookMarkdown = (): Uint8Array =>
  strToU8(`# Team handbook

How we work together, and what you can count on.

## Leave

Everyone gets **25 days** of paid leave a year. Ask for leave at least two weeks ahead, in the calendar.

- Up to five unused days move to the next year and end on 31 March.
- Public holidays come on top.

| Topic | Person |
| --- | --- |
| Leave | Nora Lind |
| Travel | Omar Reyes |
`)

export const handbookHtml = (): Uint8Array =>
  strToU8(`<!doctype html><html><head><title>Handbook</title><style>h1{color:#1f3864}</style><script>document.title='no'</script></head>
<body><h1>Team handbook</h1><h2>Leave</h2><p>Everyone gets <b>25 days</b> of paid leave a year. Ask for leave at least two weeks ahead, in the calendar.</p>
<ul><li>Up to five unused days move to the next year and end on 31 March.</li></ul><p><a href="https://example.com">Calendar</a></p></body></html>`)
