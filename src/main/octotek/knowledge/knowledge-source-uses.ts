// OctoTEK: the Knowledge documents each chat touched since its last turn ended, kept in memory until
// that turn's sources are written. Names and places only, never the text of a passage.
import type {
  KbItem,
  KbSearchAnswer,
  KbSection,
  KbSearchResult
} from '../../../shared/octotek/knowledge'
import type { KbSourceDocument } from '../../../shared/octotek/knowledge-sources'
import type { KnowledgeUsedDocument, KnowledgeUsedPassage } from './knowledge-source-choice'

export type KnowledgeUses = Map<string, KnowledgeUsedDocument>
type Library = Pick<KbSourceDocument, 'orgId' | 'scope'>
type Named = Pick<KbSourceDocument, 'itemId' | 'title' | 'path'>

const MAX_CHATS = 200
const MAX_DOCUMENTS = 200
const MAX_PASSAGES = 80

const chats = new Map<string, KnowledgeUses>()

function usesOf(sessionId: string): KnowledgeUses {
  const uses = chats.get(sessionId) ?? new Map<string, KnowledgeUsedDocument>()
  chats.delete(sessionId)
  chats.set(sessionId, uses)
  if (chats.size > MAX_CHATS) {
    chats.delete(chats.keys().next().value!)
  }
  return uses
}

function documentIn(
  uses: KnowledgeUses,
  library: Library,
  { itemId, title, path }: Named
): KnowledgeUsedDocument | null {
  const key = `${library.orgId}:${itemId}`
  const known = uses.get(key)
  if (known) {
    return Object.assign(known, { title, path, usedAt: Date.now() })
  }
  if (uses.size >= MAX_DOCUMENTS) {
    return null
  }
  const { orgId, scope } = library
  const place = { orgId, scope, itemId, title, path }
  const document = { ...place, opened: false, passages: [], usedAt: Date.now() }
  uses.set(key, document)
  return document
}

function addPassage(
  document: KnowledgeUsedDocument,
  place: Pick<KbSearchResult, 'chunkIndex' | 'heading' | 'pageFrom' | 'pageTo'>,
  use: Partial<Pick<KnowledgeUsedPassage, 'score' | 'read' | 'aimed'>>
): void {
  const known = document.passages.find(({ chunkIndex }) => chunkIndex === place.chunkIndex)
  if (known) {
    known.score = Math.max(known.score ?? 0, use.score ?? 0) || null
    known.read ||= use.read === true
    known.aimed ||= use.aimed === true
  } else if (document.passages.length < MAX_PASSAGES) {
    const { chunkIndex, heading, pageFrom, pageTo } = place
    document.passages.push({
      chunkIndex,
      heading,
      pageFrom,
      pageTo,
      score: use.score ?? null,
      read: use.read === true,
      aimed: use.aimed === true
    })
  }
}

export function noteKnowledgeSearch(
  sessionId: string,
  library: Library,
  answer: KbSearchAnswer
): void {
  const uses = usesOf(sessionId)
  for (const result of answer.results) {
    const document = documentIn(uses, library, result)
    if (document) {
      addPassage(document, result, { score: result.score })
    }
  }
}

export function noteKnowledgeRead(
  sessionId: string,
  library: Library,
  section: KbSection,
  aimedAt: number
): void {
  const document =
    section.passages.length > 0 ? documentIn(usesOf(sessionId), library, section) : null
  if (document) {
    document.opened = true
    for (const passage of section.passages) {
      addPassage(document, passage, { read: true, aimed: passage.chunkIndex === aimedAt })
    }
  }
}

export function noteKnowledgeDownload(sessionId: string, library: Library, item: KbItem): void {
  const document = documentIn(usesOf(sessionId), library, {
    itemId: item.id,
    title: item.name,
    path: item.path ?? []
  })
  if (document) {
    document.opened = true
  }
}

export const pendingKnowledgeUses = (sessionId: string): readonly KnowledgeUsedDocument[] => [
  ...(chats.get(sessionId)?.values() ?? [])
]

/** The uses since the last take, which are then the ended turn's to keep, after its `earlier` ones. */
export function takeKnowledgeUses(
  sessionId: string,
  earlier: readonly KnowledgeUsedDocument[] = []
): readonly KnowledgeUsedDocument[] {
  const taken: KnowledgeUses = new Map()
  for (const use of [...earlier, ...pendingKnowledgeUses(sessionId)]) {
    const document = documentIn(taken, use, use)
    if (document) {
      document.opened ||= use.opened
      document.usedAt = use.usedAt
      for (const passage of use.passages) {
        addPassage(document, passage, passage)
      }
    }
  }
  chats.delete(sessionId)
  return [...taken.values()]
}
