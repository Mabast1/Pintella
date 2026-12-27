import { describe, expect, it } from 'vitest'
import { chooseKnowledgeSources, type KnowledgeUsedDocument } from './knowledge-source-choice'

type Place = Partial<KnowledgeUsedDocument['passages'][number]>

const used = (
  title: string,
  options: { opened?: boolean; path?: string[]; places?: Place[] } = {}
): KnowledgeUsedDocument => ({
  orgId: 'org',
  scope: 'organization',
  itemId: `${options.path?.join('/') ?? ''}/${title}`,
  title,
  path: options.path ?? [],
  opened: options.opened ?? false,
  usedAt: 1,
  passages: (options.places ?? []).map((place, chunkIndex) => ({
    chunkIndex,
    heading: null,
    pageFrom: chunkIndex + 1,
    pageTo: chunkIndex + 1,
    score: 0.5,
    read: false,
    aimed: false,
    ...place
  }))
})

const chosen = (documents: KnowledgeUsedDocument[], reply: string) => {
  const note = chooseKnowledgeSources(documents, reply)
  return note && { cited: note.cited, titles: note.documents.map(({ title }) => title) }
}

describe('chooseKnowledgeSources', () => {
  it('counts documents that were opened or named, in the order the reply names them', () => {
    const documents = [
      used('Notes.pdf', { opened: true }),
      used('Leave policy.pdf'),
      used('B 2.md')
    ]
    expect(chosen(documents, 'See **leave Policy** for the rule.')).toEqual({
      cited: true,
      titles: ['Leave policy.pdf', 'Notes.pdf']
    })
  })

  it('never calls a document a source when a search only listed it', () => {
    const documents = [
      used('Low.pdf', { places: [{ score: 0.1 }] }),
      used('High.pdf', { places: [{ score: 0.9 }] })
    ]
    expect(chosen(documents, 'I found nothing about that.')).toEqual({
      cited: false,
      titles: ['High.pdf', 'Low.pdf']
    })
  })

  it('says nothing without a reply or without documents', () => {
    expect(chosen([used('A b.pdf', { opened: true })], '  ')).toBeNull()
    expect(chosen([], 'Hello')).toBeNull()
  })

  it('does not mistake other words or files for a name', () => {
    const one = (title: string, reply: string) => chosen([used(title)], reply)?.cited
    expect(one('Plan.docx', 'The plan is to wait.')).toBe(false)
    expect(one('Plan.docx', 'From Plan.docx, page 2.')).toBe(true)
    expect(one('Leave policy.docx', 'From Leave policy.pdf.')).toBe(false)
    expect(one('Leave policy.docx', 'From the Leave policy. It says so.')).toBe(true)
    expect(
      chosen([used('Leave policy.pdf'), used('Leave policy UK.pdf')], 'Leave policy UK')
    ).toEqual({ cited: true, titles: ['Leave policy UK.pdf'] })
  })

  it('takes the folder the reply names when two files share a name', () => {
    const documents = [
      used('Rates.xlsx', { path: ['Sales'] }),
      used('Rates.xlsx', { path: ['HR'] })
    ]
    const note = chooseKnowledgeSources(documents, 'HR / Rates.xlsx has it.')
    expect(note?.documents.map(({ path }) => path)).toEqual([['HR']])
  })

  it('points at the page named beside a document, else at what was read', () => {
    const places = [{ score: 0.9 }, { read: true, aimed: true, score: null }, {}, {}]
    const pages = (reply: string, more: KnowledgeUsedDocument[] = []) =>
      chooseKnowledgeSources(
        [used('Leave policy.pdf', { opened: true, places }), ...more],
        reply
      )?.documents[0]!.passages.map(({ pageFrom }) => pageFrom)
    expect(pages('Leave policy.pdf, page 4')).toEqual([4])
    expect(pages('Leave policy.pdf, pages 3-4')).toEqual([3, 4])
    expect(pages('Leave policy.pdf says so')).toEqual([2])
    expect(pages('Leave policy.pdf and Rates.xlsx, page 4', [used('Rates.xlsx')])).toEqual([2])
  })

  it('points at the rows that were read when a whole sheet is one page', () => {
    const sheet = { pageFrom: 1, pageTo: 1 }
    const places = [{ ...sheet, score: 0.9 }, { ...sheet, read: true, aimed: true }, sheet]
    const note = chooseKnowledgeSources(
      [used('Rates.xlsx', { opened: true, places })],
      'Rates.xlsx, sheet 1 has it.'
    )
    expect(note?.documents[0]?.passages.map(({ chunkIndex }) => chunkIndex)).toEqual([1])
  })
})
