// OctoTEK: which of the Knowledge documents a turn touched its reply came from. Pure, so the rule
// for "a source" sits in one place: opened or named in the reply counts, merely found does not.
import type {
  KbSourceDocument,
  KbSourcePassage,
  KnowledgeSourcesNote
} from '../../../shared/octotek/knowledge-sources'

export type KnowledgeUsedPassage = KbSourcePassage & {
  /** The best score a search gave it; null when it was only read. */
  score: number | null
  /** Read, rather than only listed by a search. */
  read: boolean
  /** The passage a read was aimed at, not one around it. */
  aimed: boolean
}

export type KnowledgeUsedDocument = Omit<KbSourceDocument, 'passages'> & {
  /** Read or downloaded, rather than only listed by a search. */
  opened: boolean
  passages: KnowledgeUsedPassage[]
  usedAt: number
}

const MAX_CITED = 24
const MAX_FOUND = 5
const MAX_PASSAGES = 4
/** How far past a document's name its page is looked for. */
const PAGE_REACH = 160
const PAGE =
  /(?:\bpages?|\bslides?|\bsheets?|\bfolien?|\bpp?\.|\bseiten?|\bp[aá]g(?:ina)?s?\.?|第)\s*(\d{1,5})(?:\s*(?:-|–|to)\s*(\d{1,5}))?/giu

type Mention = { name: string; start: number; end: number }
type PageRange = { from: number; to: number }

const plain = (text: string): string =>
  text
    .normalize('NFKC')
    .replace(/[\\*`]/g, '')
    .replace(/\s+/g, ' ')
    .toLowerCase()

const stemOf = (name: string): string => name.replace(/\.[a-z0-9]{1,8}$/, '')

/** A title as a reply may write it. One plain word ("Plan") needs its extension: as a word it names nothing. */
function namesOf(title: string): string[] {
  const full = plain(title).trim()
  const stem = stemOf(full).trim()
  return [full, ...(stem !== full && /[\s_-]|\p{L}\d|\d\p{L}/u.test(stem) ? [stem] : [])].filter(
    Boolean
  )
}

const isWord = (char: string | undefined): boolean =>
  char !== undefined && /[\p{L}\p{N}_]/u.test(char)

function endsName(text: string, end: number): boolean {
  // "Leave policy" in "Leave policy.docx" names the other file.
  return !isWord(text[end]) && !/^\.[a-z][a-z0-9]{1,7}(?![\p{L}\p{N}])/u.test(text.slice(end))
}

/** Where each name stands in the reply, longest names first so a shorter one inside is not counted. */
function mentionsIn(text: string, names: readonly string[]): Mention[] {
  const found: Mention[] = []
  for (const name of [...new Set(names)].sort((a, b) => b.length - a.length)) {
    for (let start = text.indexOf(name); start !== -1; start = text.indexOf(name, start + 1)) {
      const end = start + name.length
      if (
        !isWord(text[start - 1]) &&
        endsName(text, end) &&
        !found.some((other) => start < other.end && other.start < end)
      ) {
        found.push({ name, start, end })
      }
    }
  }
  return found.sort((a, b) => a.start - b.start)
}

const pagesIn = (text: string): PageRange[] =>
  [...text.matchAll(PAGE)].map(([, from, to]) => ({
    from: Number(from),
    to: Number(to ?? from)
  }))

const onPages = (passage: KbSourcePassage, pages: readonly PageRange[]): boolean =>
  passage.pageFrom !== null &&
  pages.some(
    ({ from, to }) => passage.pageFrom! <= to && (passage.pageTo ?? passage.pageFrom!) >= from
  )

const isUsed = ({ read, aimed, score }: KnowledgeUsedPassage): boolean =>
  read && (aimed || score !== null)

/** A whole sheet is one page, so among a page's passages the ones that were read say more than the found ones. */
function onNamedPages(
  passages: readonly KnowledgeUsedPassage[],
  pages: readonly PageRange[]
): KnowledgeUsedPassage[] {
  const named = passages.filter((passage) => onPages(passage, pages))
  const usedPages = new Set(named.filter(isUsed).map(({ pageFrom }) => pageFrom))
  return named.filter((passage) => isUsed(passage) || !usedPages.has(passage.pageFrom))
}

function choosePassages(
  { opened, passages }: KnowledgeUsedDocument,
  pages: readonly PageRange[]
): KbSourcePassage[] {
  const byScore = [...passages].sort((a, b) => (b.score ?? -1) - (a.score ?? -1))
  const tiers = [
    onNamedPages(byScore, pages),
    byScore.filter(isUsed),
    // Opened whole, so its place in a search says nothing about what was used.
    opened ? [] : byScore
  ]
  return (tiers.find((tier) => tier.length > 0) ?? [])
    .slice(0, MAX_PASSAGES)
    .sort((a, b) => a.chunkIndex - b.chunkIndex)
    .map(({ chunkIndex, heading, pageFrom, pageTo }) => ({ chunkIndex, heading, pageFrom, pageTo }))
}

const bestScore = (document: KnowledgeUsedDocument): number =>
  Math.max(-1, ...document.passages.map(({ score }) => score ?? -1))

/** Same-named files in different folders: the reply's folder decides, when it names one. */
function withNamedFolder(
  documents: readonly KnowledgeUsedDocument[],
  text: string
): readonly KnowledgeUsedDocument[] {
  const placed = documents.filter(({ path }) => {
    const folder = path.at(-1)
    return folder !== undefined && mentionsIn(text, [plain(folder).trim()]).length > 0
  })
  return placed.length > 0 ? placed : documents
}

export function chooseKnowledgeSources(
  used: readonly KnowledgeUsedDocument[],
  reply: string
): KnowledgeSourcesNote | null {
  const text = plain(reply)
  if (used.length === 0 || !text.trim()) {
    return null
  }
  const mentions = mentionsIn(
    text,
    used.flatMap(({ title }) => namesOf(title))
  )
  const byTitle = Map.groupBy(used, ({ title }) => plain(title))
  const firstNamed = new Map<KnowledgeUsedDocument, number>()
  const namedPages = new Map<KnowledgeUsedDocument, PageRange[]>()
  for (const documents of byTitle.values()) {
    const names = new Set(namesOf(documents[0]!.title))
    const own = mentions.flatMap((mention, index) =>
      names.has(mention.name)
        ? [{ start: mention.start, end: mention.end, next: mentions[index + 1]?.start }]
        : []
    )
    if (own.length === 0) {
      continue
    }
    const pages = own.flatMap(({ end, next }) =>
      pagesIn(text.slice(end, Math.min(next ?? text.length, end + PAGE_REACH)))
    )
    for (const document of withNamedFolder(documents, text)) {
      firstNamed.set(document, own[0]!.start)
      namedPages.set(document, pages)
    }
  }
  const cited = used.filter((document) => document.opened || firstNamed.has(document))
  const chosen =
    cited.length > 0
      ? // In the order the reply names them, then the opened ones it does not name.
        cited
          .sort((a, b) => (firstNamed.get(a) ?? Infinity) - (firstNamed.get(b) ?? Infinity) || 0)
          .slice(0, MAX_CITED)
      : [...used].sort((a, b) => bestScore(b) - bestScore(a)).slice(0, MAX_FOUND)
  // With one source, a page named anywhere in the reply is its page.
  const allPages = cited.length === 1 ? pagesIn(text) : []
  return {
    cited: cited.length > 0,
    usedAt: Math.max(...chosen.map(({ usedAt }) => usedAt)),
    documents: chosen.map((document) => ({
      orgId: document.orgId,
      scope: document.scope,
      itemId: document.itemId,
      title: document.title,
      path: document.path,
      passages: choosePassages(document, namedPages.get(document) ?? allPages)
    }))
  }
}
