// OctoTEK: the Knowledge documents an agent's answer came from, as its chat keeps and shows them.
// Names and places only: the passages themselves stay in Knowledge, behind the reader's own access.
import * as z from 'zod'
import type {
  AgentJournalItemBody,
  AgentJournalPlainStatusItem
} from '../agent-session/journal/agent-session-journal-types'
import { englishTranslate, type CopyTranslate } from '../i18n/english-translate'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { kbFileExtension } from './knowledge'

export const KbSourcePassageSchema = lazyZodSchema(() =>
  z.object({
    chunkIndex: z.number().int().nonnegative(),
    heading: z.string().nullable(),
    pageFrom: z.number().nullable(),
    pageTo: z.number().nullable()
  })
)
export type KbSourcePassage = z.infer<typeof KbSourcePassageSchema>

export const KbSourceDocumentSchema = lazyZodSchema(() =>
  z.object({
    /** The library it was read from, kept so it opens after the person switches organizations. */
    orgId: z.string().min(1),
    scope: z.enum(['organization', 'private']),
    itemId: z.string().min(1),
    title: z.string(),
    /** The folders above the file, outermost first. */
    path: z.array(z.string()),
    /** In document order; empty when the whole file was used. */
    passages: z.array(KbSourcePassageSchema)
  })
)
export type KbSourceDocument = z.infer<typeof KbSourceDocumentSchema>

export const KnowledgeSourcesNoteSchema = lazyZodSchema(() =>
  z.object({
    /** False: only found by a search and never named in the reply, so it is no source of it. */
    cited: z.boolean(),
    usedAt: z.number(),
    documents: z.array(KbSourceDocumentSchema).min(1)
  })
)
export type KnowledgeSourcesNote = z.infer<typeof KnowledgeSourcesNoteSchema>

const PRESENTATION = 'knowledge-sources'

/** The distinct places of a document's passages, in order: "4", "6-8". Empty for a file without pages. */
export function kbSourcePages(passages: readonly KbSourcePassage[]): string[] {
  const pages = passages.flatMap(({ pageFrom, pageTo }) =>
    pageFrom === null
      ? []
      : [pageTo === null || pageTo === pageFrom ? `${pageFrom}` : `${pageFrom}-${pageTo}`]
  )
  return [...new Set(pages)]
}

/** In the file's own words: "page 4", "slide 4" or "sheet 4". */
export function kbSourcePagesLabel(
  { title, passages }: Pick<KbSourceDocument, 'title' | 'passages'>,
  t: CopyTranslate = englishTranslate
): string | null {
  const pages = kbSourcePages(passages)
  if (pages.length === 0) {
    return null
  }
  const one = pages.length === 1 && !pages[0]!.includes('-')
  const list = { pages: pages.join(', ') }
  switch (kbFileExtension(title) ?? '') {
    case 'pptx':
      return one
        ? t('components.native-chat.knowledgeSources.slide', 'slide {{pages}}', list)
        : t('components.native-chat.knowledgeSources.slides', 'slides {{pages}}', list)
    case 'xlsx':
      return one
        ? t('components.native-chat.knowledgeSources.sheet', 'sheet {{pages}}', list)
        : t('components.native-chat.knowledgeSources.sheets', 'sheets {{pages}}', list)
    default:
      return one
        ? t('components.native-chat.knowledgeSources.page', 'page {{pages}}', list)
        : t('components.native-chat.knowledgeSources.pages', 'pages {{pages}}', list)
  }
}

export function knowledgeSourcesTitle(
  note: Pick<KnowledgeSourcesNote, 'cited'>,
  t: CopyTranslate = englishTranslate
): string {
  return note.cited
    ? t('components.native-chat.knowledgeSources.sources', 'Sources')
    : t('components.native-chat.knowledgeSources.found', 'Found in Knowledge')
}

export function knowledgeSourcesNoteBody(
  note: KnowledgeSourcesNote
): AgentJournalPlainStatusItem & { knowledgeSources: KnowledgeSourcesNote } {
  const documents = note.documents.map((document) => {
    const pages = kbSourcePagesLabel(document)
    return pages ? `${document.title} (${pages})` : document.title
  })
  return {
    kind: 'status',
    text: `${knowledgeSourcesTitle(note)}: ${documents.join(', ')}`,
    presentation: PRESENTATION,
    knowledgeSources: note
  }
}

export function knowledgeSourcesNoteOf(body: AgentJournalItemBody): KnowledgeSourcesNote | null {
  const parsed = KnowledgeSourcesNoteSchema.safeParse(
    'knowledgeSources' in body ? body.knowledgeSources : null
  )
  return parsed.success ? parsed.data : null
}

/** Tells an app window to show a document, from the CLI's `knowledge open`. */
export const KNOWLEDGE_OPEN_PREVIEW_EVENT = 'octotekKnowledge:openPreview'

/** What a chat did with a document: `source` of an answer, or `opened` or `found` in the turn it runs. */
export type KnowledgeChatSource = KbSourceDocument & {
  use: 'source' | 'opened' | 'found'
  usedAt: number
}
