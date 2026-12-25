import { DOCS, FOLDERS, type Doc, type Folder, type OrgSlug, type Person } from './library'

/** Folder ids an owner keeps away from outside AI apps. */
export type KeptOut = ReadonlySet<string>

/** The one rule both the source page and outside apps use. `keptOut` applies to outside apps only. */
export function foldersFor(person: Person, org: OrgSlug, keptOut?: KeptOut): Folder[] {
  const groups = person.groups[org] ?? []
  return FOLDERS.filter(
    (folder) => folder.org === org && groups.includes(folder.group) && !keptOut?.has(folder.id)
  )
}

export function docFor(person: Person, org: OrgSlug, id: string, keptOut?: KeptOut) {
  const doc = DOCS.find((entry) => entry.id === id)
  const folder = foldersFor(person, org, keptOut).find((entry) => entry.id === doc?.folder)
  return doc && folder ? { doc, folder } : null
}

export type Hit = { doc: Doc; folder: Folder; page: number; text: string }

/** The first letters of each longer word, so "approve" also finds "approval". */
const stems = (text: string) =>
  new Set((text.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []).map((word) => word.slice(0, 5)))

const matches = (wanted: Set<string>, text: string) => {
  const found = stems(text)
  return [...wanted].filter((stem) => found.has(stem)).length
}

/** Plain word matching. It proves the connection, not the quality of the real search. */
export function search(
  person: Person,
  org: OrgSlug,
  query: string,
  limit: number,
  keptOut: KeptOut
): Hit[] {
  const wanted = stems(query)
  const hits: (Hit & { score: number })[] = []
  for (const folder of foldersFor(person, org, keptOut)) {
    for (const doc of DOCS.filter((entry) => entry.folder === folder.id)) {
      doc.pages.forEach((text, index) => {
        const score = 2 * matches(wanted, text) + matches(wanted, doc.title)
        if (score > 0) {
          hits.push({ doc, folder, page: index + 1, text, score })
        }
      })
    }
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit)
}
