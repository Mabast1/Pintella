import { strToU8, zipSync } from 'fflate'

const escape = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export type DocxPart = { heading: number; text: string } | { text: string } | { table: string[][] }

/** A small real .docx: styles by id (as Word in another language writes them), text and tables. */
export function docx(parts: DocxPart[]): Uint8Array {
  const paragraph = (text: string, style?: string) =>
    `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}<w:r><w:t xml:space="preserve">${escape(text)}</w:t></w:r></w:p>`
  const body = parts
    .map((part) => {
      if ('table' in part) {
        const rows = part.table
          .map(
            (row) => `<w:tr>${row.map((cell) => `<w:tc>${paragraph(cell)}</w:tc>`).join('')}</w:tr>`
          )
          .join('')
        return `<w:tbl><w:tblPr/>${rows}</w:tbl>`
      }
      return paragraph(part.text, 'heading' in part ? `Titre${part.heading}` : undefined)
    })
    .join('')
  const styles = [1, 2, 3]
    .map(
      (level) =>
        `<w:style w:type="paragraph" w:styleId="Titre${level}"><w:name w:val="heading ${level}"/></w:style>`
    )
    .join('')
  return zipSync({
    '[Content_Types].xml': strToU8('<?xml version="1.0"?><Types/>'),
    'word/document.xml': strToU8(
      `<?xml version="1.0"?><w:document xmlns:w="w"><w:body>${body}<w:sectPr/></w:body></w:document>`
    ),
    'word/styles.xml': strToU8(`<?xml version="1.0"?><w:styles xmlns:w="w">${styles}</w:styles>`)
  })
}

export type Slide = { title: string; body: string[]; notes?: string }

/** A small real .pptx whose slide files are deliberately out of presentation order. */
export function pptx(slides: Slide[]): Uint8Array {
  const shape = (type: string | null, lines: string[]) =>
    `<p:sp><p:nvSpPr><p:nvPr>${type ? `<p:ph type="${type}"/>` : '<p:ph idx="1"/>'}</p:nvPr></p:nvSpPr><p:txBody>${lines
      .map((line) => `<a:p><a:r><a:t>${escape(line)}</a:t></a:r></a:p>`)
      .join('')}</p:txBody></p:sp>`
  const files: Record<string, Uint8Array> = {}
  const count = slides.length
  // Slide i of the presentation is stored as slide(count - i).xml.
  const fileNumber = (index: number) => count - index
  slides.forEach((slide, index) => {
    const number = fileNumber(index)
    files[`ppt/slides/slide${number}.xml`] = strToU8(
      `<?xml version="1.0"?><p:sld><p:cSld><p:spTree>${shape('title', [slide.title])}${shape(null, slide.body)}</p:spTree></p:cSld></p:sld>`
    )
    if (slide.notes) {
      files[`ppt/slides/_rels/slide${number}.xml.rels`] = strToU8(
        `<?xml version="1.0"?><Relationships><Relationship Id="rId1" Type="notesSlide" Target="../notesSlides/notesSlide${number}.xml"/></Relationships>`
      )
      files[`ppt/notesSlides/notesSlide${number}.xml`] = strToU8(
        `<?xml version="1.0"?><p:notes><p:cSld><p:spTree>${shape('sldImg', [])}${shape('body', [slide.notes])}${shape('sldNum', ['3'])}</p:spTree></p:cSld></p:notes>`
      )
    }
  })
  files['ppt/presentation.xml'] = strToU8(
    `<?xml version="1.0"?><p:presentation><p:sldIdLst>${slides
      .map((_, index) => `<p:sldId id="${256 + index}" r:id="rId${index + 1}"/>`)
      .join('')}</p:sldIdLst></p:presentation>`
  )
  files['ppt/_rels/presentation.xml.rels'] = strToU8(
    `<?xml version="1.0"?><Relationships>${slides
      .map(
        (_, index) =>
          `<Relationship Id="rId${index + 1}" Type="slide" Target="slides/slide${fileNumber(index)}.xml"/>`
      )
      .join('')}</Relationships>`
  )
  return zipSync(files)
}

type Cell = string | number | { date: number }

/** A small real .xlsx: shared strings, numbers, a date-styled cell and a gap in a row. */
export function xlsx(sheets: Array<{ name: string; rows: Cell[][] }>): Uint8Array {
  const strings: string[] = []
  const column = (index: number) => String.fromCharCode(65 + index)
  const files: Record<string, Uint8Array> = {}
  sheets.forEach((sheet, sheetIndex) => {
    const rows = sheet.rows
      .map((row, rowIndex) => {
        const cells = row
          .map((cell, cellIndex) => {
            const ref = `${column(cellIndex)}${rowIndex + 1}`
            if (cell === '') {
              return ''
            }
            if (typeof cell === 'string') {
              strings.push(cell)
              return `<c r="${ref}" t="s"><v>${strings.length - 1}</v></c>`
            }
            if (typeof cell === 'number') {
              return `<c r="${ref}"><v>${cell}</v></c>`
            }
            return `<c r="${ref}" s="1"><v>${cell.date}</v></c>`
          })
          .join('')
        return `<row r="${rowIndex + 1}">${cells}</row>`
      })
      .join('')
    files[`xl/worksheets/sheet${sheetIndex + 1}.xml`] = strToU8(
      `<?xml version="1.0"?><worksheet><sheetData>${rows}</sheetData></worksheet>`
    )
  })
  files['xl/workbook.xml'] = strToU8(
    `<?xml version="1.0"?><workbook><sheets>${sheets
      .map(
        (sheet, index) =>
          `<sheet name="${escape(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`
      )
      .join('')}</sheets></workbook>`
  )
  files['xl/_rels/workbook.xml.rels'] = strToU8(
    `<?xml version="1.0"?><Relationships>${sheets
      .map(
        (_, index) =>
          `<Relationship Id="rId${index + 1}" Type="worksheet" Target="worksheets/sheet${index + 1}.xml"/>`
      )
      .join('')}</Relationships>`
  )
  files['xl/sharedStrings.xml'] = strToU8(
    `<?xml version="1.0"?><sst>${strings.map((value) => `<si><t>${escape(value)}</t></si>`).join('')}</sst>`
  )
  files['xl/styles.xml'] = strToU8(
    '<?xml version="1.0"?><styleSheet><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>'
  )
  return zipSync(files)
}

export type PdfLine = { text: string; size?: number }

/** A small real PDF with one text stream per page; `size` sets the font size of a line. */
export function pdf(pages: PdfLine[][]): Uint8Array {
  const objects: string[] = []
  const add = (body: string): number => objects.push(body)
  const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  const pagesId = pages.length * 2 + 2
  const kids = pages.map((lines) => {
    let y = 740
    const stream = lines
      .map((line) => {
        const size = line.size ?? 11
        y -= size + 8
        const text = line.text.replace(/([\\()])/g, '\\$1')
        return `BT /F1 ${size} Tf 72 ${y} Td (${text}) Tj ET`
      })
      .join('\n')
    const content = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`)
    return add(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Contents ${content} 0 R /Resources << /Font << /F1 ${font} 0 R >> >> >>`
    )
  })
  add(
    `<< /Type /Pages /Kids [${kids.map((kid) => `${kid} 0 R`).join(' ')}] /Count ${kids.length} >>`
  )
  const catalog = add(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`)
  let out = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((body, index) => {
    offsets.push(out.length)
    out += `${index + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  out += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF`
  return strToU8(out)
}
