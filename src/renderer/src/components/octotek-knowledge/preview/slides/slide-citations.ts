import type { KnowledgePreviewPassage } from '../knowledge-preview-state'
import { kid, kids } from '../office-zip'
import { paragraphText, slideNotes, type Deck, type SlideContext, type SlideRef } from './deck'
import { drawables, type CitedParts } from './SlideShapes'

const plain = (text: string): string =>
  text
    .replace(/[\s|/]+/g, ' ')
    .trim()
    .toLowerCase()

export const citesSlide = (passage: KnowledgePreviewPassage | null, number: number): boolean =>
  passage?.pageFrom != null &&
  number >= passage.pageFrom &&
  number <= (passage.pageTo ?? passage.pageFrom)

type SlideWords = { element: Element; lines: string[]; header?: Element | null }

function slideWords(tree: Element | null): SlideWords[] {
  return drawables(tree).flatMap((shape): SlideWords[] => {
    if (shape.localName === 'grpSp') {
      return slideWords(shape)
    }
    const table = kid(shape, 'graphic', 'graphicData', 'tbl')
    if (table) {
      return kids(table, 'tr').map((row, index, rows) => ({
        element: row,
        header: index > 0 ? rows[0] : null,
        lines: [
          kids(row, 'tc')
            .map((cell) => kids(kid(cell, 'txBody'), 'p').map(paragraphText).join(' '))
            .join(' ')
        ]
      }))
    }
    return [{ element: shape, lines: kids(kid(shape, 'txBody'), 'p').map(paragraphText) }]
  })
}

const NONE: { parts: CitedParts; notes: boolean } = { parts: new Set(), notes: false }

/** The shapes, table rows and notes a passage was taken from. None when it is the whole slide,
 *  which the slide's own frame already says. */
export function citedParts(
  passage: KnowledgePreviewPassage | null,
  context: SlideContext,
  deck: Deck,
  ref: SlideRef
): { parts: CitedParts; notes: boolean } {
  const source = passage?.content ? plain(passage.content) : ''
  if (!source || !citesSlide(passage, ref.number)) {
    return NONE
  }
  const words = slideWords(kid(context.slide.root, 'cSld', 'spTree'))
    .map((each) => ({ ...each, lines: each.lines.map(plain).filter(Boolean) }))
    .filter(({ lines }) => lines.length > 0)
  const found = words.filter(
    ({ lines }) => lines.filter((line) => source.includes(line)).length * 2 >= lines.length
  )
  const notes = plain(slideNotes(deck, ref).join(' '))
  const inNotes = notes !== '' && source.includes(notes.slice(0, 80))
  // The title is kept in the passage's heading, so a passage never repeats it.
  // A table's header row repeats in every passage from it, so its other rows say more.
  const headers = new Set(found.map(({ header }) => header))
  return found.length >= words.length - 1 && (notes === '' || inNotes)
    ? NONE
    : {
        parts: new Set(
          found.map(({ element }) => element).filter((element) => !headers.has(element))
        ),
        notes: inNotes
      }
}
