import { ParseError, type Block, type Parsed } from './types'
import { byNumber, decodeXml, openZip, xmlText } from './zip'

const paragraphs = (xml: string): string[] =>
  (xml.match(/<a:p\b[\s\S]*?<\/a:p>/g) ?? [])
    .map((paragraph) =>
      (paragraph.match(/<a:t>([\s\S]*?)<\/a:t>|<a:br\b[^>]*\/>/g) ?? [])
        .map((run) => (run.startsWith('<a:br') ? '\n' : decodeXml(run.slice(5, -6))))
        .join('')
        .trim()
    )
    .filter(Boolean)

function relTargets(relsXml: string): Map<string, string> {
  const targets = new Map<string, string>()
  for (const rel of relsXml.match(/<Relationship\b[^>]*>/g) ?? []) {
    const id = /\bId="([^"]+)"/.exec(rel)?.[1]
    const target = /\bTarget="([^"]+)"/.exec(rel)?.[1]
    if (id && target) {
      targets.set(id, target)
    }
  }
  return targets
}

/** Slide parts in presentation order (file numbers do not follow it once slides are moved). */
function slideOrder(files: Record<string, Uint8Array>): string[] {
  const names = Object.keys(files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort(byNumber)
  const targets = relTargets(xmlText(files['ppt/_rels/presentation.xml.rels']))
  const ordered = (xmlText(files['ppt/presentation.xml']).match(/<p:sldId\b[^>]*>/g) ?? [])
    .map((entry) => targets.get(/r:id="([^"]+)"/.exec(entry)?.[1] ?? ''))
    .map((target) => (target ? `ppt/${target.replace(/^\/?(ppt\/)?/, '')}` : ''))
    .filter((name) => names.includes(name))
  return ordered.length === names.length ? ordered : names
}

/** PowerPoint: one page per slide, its title as a heading, then text, tables and speaker notes. */
export function readPptx(bytes: Uint8Array): Parsed {
  const files = openZip(bytes, (name) =>
    /^ppt\/(presentation\.xml|_rels\/presentation\.xml\.rels|slides\/(_rels\/)?slide\d+\.xml(\.rels)?|notesSlides\/notesSlide\d+\.xml)$/.test(
      name
    )
  )
  const slides = slideOrder(files)
  if (slides.length === 0) {
    throw new ParseError('unreadable_file')
  }
  const blocks: Block[] = []
  slides.forEach((name, index) => {
    const page = index + 1
    const xml = xmlText(files[name])
    let title = ''
    const body: Block[] = []
    for (const shape of xml.match(/<p:sp\b[\s\S]*?<\/p:sp>/g) ?? []) {
      const lines = paragraphs(shape)
      if (lines.length === 0) {
        continue
      }
      if (!title && /<p:ph\b[^>]*type="(title|ctrTitle)"/.test(shape)) {
        title = lines.join(' ')
      } else if (!/<p:ph\b[^>]*type="(sldNum|dt|ftr)"/.test(shape)) {
        body.push({ kind: 'text', text: lines.join('\n'), page })
      }
    }
    for (const table of xml.match(/<a:tbl>[\s\S]*?<\/a:tbl>/g) ?? []) {
      const rows = (table.match(/<a:tr\b[\s\S]*?<\/a:tr>/g) ?? []).map(
        (row) =>
          `| ${(row.match(/<a:tc\b[\s\S]*?<\/a:tc>/g) ?? [])
            .map((cell) => paragraphs(cell).join(' ').replace(/\|/g, '/'))
            .join(' | ')} |`
      )
      if (rows.length > 0) {
        body.push({ kind: 'table', text: rows.join('\n'), page })
      }
    }
    const rels = xmlText(files[name.replace('slides/', 'slides/_rels/') + '.rels'])
    const notesTarget = /Target="\.\.\/(notesSlides\/notesSlide\d+\.xml)"/.exec(rels)?.[1]
    const notes = notesTarget
      ? (xmlText(files[`ppt/${notesTarget}`]).match(/<p:sp\b[\s\S]*?<\/p:sp>/g) ?? [])
          .filter((shape) => !/<p:ph\b[^>]*type="(sldNum|sldImg|dt|ftr|hdr)"/.test(shape))
          .flatMap(paragraphs)
          .join('\n')
      : ''
    if (notes) {
      body.push({ kind: 'text', text: `Speaker notes: ${notes}`, page })
    }
    blocks.push({ kind: 'heading', level: 1, text: title || `Slide ${page}`, page }, ...body)
  })
  return { blocks, pages: slides.length }
}
