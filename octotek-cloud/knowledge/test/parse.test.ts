import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { chunkBlocks, MAX_CHARS } from '../src/chunk'
import { ParseError, parseFile } from '../src/parse'
import { docx, pdf, pptx, xlsx } from './fixtures'

const text = (value: string) => strToU8(value)
const code = async (work: Promise<unknown>) => {
  try {
    await work
    return 'ok'
  } catch (error) {
    return error instanceof ParseError ? error.code : `other: ${String(error)}`
  }
}

describe('file readers', () => {
  it('reads a Word file: headings by style, paragraphs and a table, in order', async () => {
    const parsed = await parseFile(
      'docx',
      docx([
        { heading: 1, text: 'Employee handbook' },
        { text: 'Welcome to the team & enjoy.' },
        { heading: 2, text: 'Leave' },
        {
          table: [
            ['Type', 'Days'],
            ['Annual', '25'],
            ['Sick', '10']
          ]
        }
      ])
    )
    expect(parsed.blocks).toEqual([
      { kind: 'heading', level: 1, text: 'Employee handbook' },
      { kind: 'text', text: 'Welcome to the team & enjoy.' },
      { kind: 'heading', level: 2, text: 'Leave' },
      { kind: 'table', text: '| Type | Days |\n| Annual | 25 |\n| Sick | 10 |' }
    ])
  })

  it('reads PowerPoint slides in presentation order with titles, pages and notes', async () => {
    const parsed = await parseFile(
      'pptx',
      pptx([
        { title: 'Roadmap', body: ['Ship search', 'Ship imports'] },
        { title: 'Risks', body: ['Vendor delay'], notes: 'Mention the backup vendor' },
        { title: 'Budget', body: ['Flat'] }
      ])
    )
    expect(parsed.pages).toBe(3)
    expect(parsed.blocks.filter((block) => block.kind === 'heading')).toEqual([
      { kind: 'heading', level: 1, text: 'Roadmap', page: 1 },
      { kind: 'heading', level: 1, text: 'Risks', page: 2 },
      { kind: 'heading', level: 1, text: 'Budget', page: 3 }
    ])
    expect(parsed.blocks).toContainEqual({
      kind: 'text',
      text: 'Ship search\nShip imports',
      page: 1
    })
    expect(parsed.blocks).toContainEqual({
      kind: 'text',
      text: 'Speaker notes: Mention the backup vendor',
      page: 2
    })
  })

  it('reads Excel sheets as tables: shared strings, gaps kept, dates as dates', async () => {
    const parsed = await parseFile(
      'xlsx',
      xlsx([
        {
          name: 'Prices',
          rows: [
            ['Item', 'Price', 'Since'],
            ['Widget', 9.5, { date: 45292 }],
            ['Gadget', '', 12]
          ]
        }
      ])
    )
    expect(parsed.blocks).toEqual([
      { kind: 'heading', level: 1, text: 'Prices', page: 1 },
      {
        kind: 'table',
        text: '| Item | Price | Since |\n| Widget | 9.5 | 2024-01-01 |\n| Gadget |  | 12 |',
        page: 1
      }
    ])
  })

  it('reads a PDF page by page and takes larger lines as headings', async () => {
    const parsed = await parseFile(
      'pdf',
      pdf([
        [
          { text: 'Travel policy', size: 20 },
          { text: 'Flights under six hours are booked in economy.' },
          { text: 'Trains are preferred for short trips.' }
        ],
        [{ text: 'Hotels', size: 16 }, { text: 'The nightly cap is two hundred dollars.' }]
      ])
    )
    expect(parsed.pages).toBe(2)
    expect(parsed.blocks.filter((block) => block.kind === 'heading')).toEqual([
      { kind: 'heading', level: 1, text: 'Travel policy', page: 1 },
      { kind: 'heading', level: 2, text: 'Hotels', page: 2 }
    ])
    const cap = parsed.blocks.find((block) => block.text.includes('nightly cap'))
    expect(cap?.page).toBe(2)
  })

  it('reads Markdown, HTML and CSV', async () => {
    const md = await parseFile(
      'md',
      text('# Guide\n\nIntro text.\n\n## Setup\n\n```\nnpm install\n\nnpm test\n```\n')
    )
    expect(md.blocks.map((block) => block.kind)).toEqual(['heading', 'text', 'heading', 'text'])
    expect(md.blocks[3].text).toContain('npm install\n\nnpm test')

    const html = await parseFile(
      'html',
      text(
        '<html><head><title>x</title><style>p{}</style></head><body><nav>Menu</nav><h1>FAQ</h1><p>Call &amp; ask.</p><script>alert(1)</script><table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table></body></html>'
      )
    )
    expect(html.blocks).toEqual([
      { kind: 'heading', level: 1, text: 'FAQ' },
      { kind: 'text', text: 'Call & ask.' },
      { kind: 'table', text: '| A | B |\n| 1 | 2 |' }
    ])

    const csv = await parseFile('csv', text('name,note\n"Smith, Jo","said ""hi"""\nLee,ok\n'))
    expect(csv.blocks).toEqual([
      { kind: 'table', text: '| name | note |\n| Smith, Jo | said "hi" |\n| Lee | ok |' }
    ])
  })

  it('says why a file cannot be read instead of storing nothing', async () => {
    expect(await code(parseFile('docx', text('not a zip')))).toBe('unreadable_file')
    expect(await code(parseFile('pdf', text('not a pdf')))).toBe('unreadable_file')
    expect(await code(parseFile('txt', new Uint8Array([104, 0, 105])))).toBe('unreadable_file')
    expect(await code(parseFile('txt', text('   \n  ')))).toBe('no_text')
    expect(await code(parseFile('pdf', pdf([[]])))).toBe('no_text')
    // A password-protected Office file is an OLE container, not a zip.
    expect(await code(parseFile('xlsx', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 1, 2, 3])))).toBe(
      'encrypted_file'
    )
  })

  it('refuses a zip that unpacks far beyond its size', async () => {
    const bomb = zipSync({ 'word/document.xml': new Uint8Array(90 * 1024 * 1024) }, { level: 9 })
    expect(bomb.byteLength).toBeLessThan(1024 * 1024)
    expect(await code(parseFile('docx', bomb))).toBe('too_large_unpacked')
  })
})

describe('splitting into passages', () => {
  it('keeps full sections apart and carries the headings above each passage', () => {
    const body = (topic: string) => `${topic} `.repeat(40).trim()
    const chunks = chunkBlocks([
      { kind: 'heading', level: 1, text: 'Handbook' },
      { kind: 'text', text: body('Welcome to the team.'), page: 1 },
      { kind: 'heading', level: 2, text: 'Leave' },
      { kind: 'text', text: body('Annual leave is 25 days.'), page: 2 },
      { kind: 'text', text: 'Sick leave is 10 days.', page: 3 },
      { kind: 'heading', level: 2, text: 'Travel' },
      { kind: 'text', text: 'Book economy.', page: 4 }
    ])
    expect(
      chunks.map((chunk) => [chunk.heading, chunk.pageFrom, chunk.pageTo, chunk.section])
    ).toEqual([
      ['Handbook', 1, 1, 1],
      ['Handbook > Leave', 2, 3, 2],
      ['Handbook > Travel', 4, 4, 3]
    ])
    expect(chunks[1].content).toContain('Sick leave is 10 days.')
    expect(chunks[1].content).not.toContain('Welcome')
  })

  it('lets a very short section share a passage with the next one, heading included', () => {
    const chunks = chunkBlocks([
      { kind: 'heading', level: 1, text: 'Pricing' },
      { kind: 'text', text: 'All prices are monthly.', page: 1 },
      { kind: 'heading', level: 2, text: 'Starter' },
      { kind: 'text', text: 'Five seats.', page: 1 },
      { kind: 'heading', level: 2, text: 'Growth' },
      { kind: 'text', text: 'Twenty seats.', page: 1 },
      { kind: 'heading', level: 2, text: 'Terms', page: 2 },
      { kind: 'text', text: 'Billed yearly.', page: 2 }
    ])
    expect(
      chunks.map((chunk) => [chunk.heading, chunk.content, chunk.pageFrom, chunk.pageTo])
    ).toEqual([
      [
        'Pricing',
        'All prices are monthly.\n\nStarter\n\nFive seats.\n\nGrowth\n\nTwenty seats.',
        1,
        1
      ],
      ['Pricing > Terms', 'Billed yearly.', 2, 2]
    ])
  })

  it('keeps every passage within the size limit and loses no words', () => {
    const sentence = (n: number) => `Sentence number ${n} explains one more detail of the policy.`
    const long = Array.from({ length: 400 }, (_, n) => sentence(n)).join(' ')
    const chunks = chunkBlocks([{ kind: 'text', text: long }])
    expect(chunks.length).toBeGreaterThan(5)
    for (const chunk of chunks) {
      expect(chunk.content.length).toBeLessThanOrEqual(MAX_CHARS + 200)
      expect(chunk.content).toMatch(/^Sentence number \d+ /)
    }
    const joined = chunks.map((chunk) => chunk.content).join(' ')
    for (let n = 0; n < 400; n += 1) {
      expect(joined).toContain(sentence(n))
    }
    expect(chunks.map((chunk) => chunk.index)).toEqual(chunks.map((_, index) => index))
  })

  it('cuts a long table between rows and repeats its header', () => {
    const rows = Array.from(
      { length: 200 },
      (_, n) => `| item ${n} | ${n * 3} | in stock at the main warehouse |`
    )
    const chunks = chunkBlocks([
      { kind: 'table', text: ['| Item | Count | Note |', ...rows].join('\n') }
    ])
    expect(chunks.length).toBeGreaterThan(2)
    for (const chunk of chunks) {
      expect(chunk.content.startsWith('| Item | Count | Note |')).toBe(true)
    }
    expect(chunks.map((chunk) => chunk.content).join('\n')).toContain('| item 199 | 597 |')
  })
})
