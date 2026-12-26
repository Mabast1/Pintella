import { strToU8 } from 'fflate'
import { defineFixture } from '../../../component-fixtures/component-fixture'
import { OPERATIONS_ROWS, ORG_STATUS } from '../knowledge-fixture-data'
import { never, ok, refuse, SIGNED_IN, stub } from '../knowledge-fixture-stub'
import type { OctotekKnowledgeApi } from '../../../../../shared/octotek/knowledge-bridge'
import type { KbItem } from '../../../../../shared/octotek/knowledge'
import KnowledgePreviewSheet from './KnowledgePreviewSheet'
import { openKnowledgePreview, type KnowledgePreviewTarget } from './knowledge-preview-state'
import {
  handbookDocx,
  handbookHtml,
  handbookMarkdown,
  handbookPdf,
  LEAVE_PASSAGE
} from './preview-fixture-files'

const FILE = OPERATIONS_ROWS.find((row) => row.kind === 'file')!
const ANSWERED_AT = Date.parse('2026-12-20T10:00:00Z')

const itemNamed = (name: string, createdAt: string): KbItem => ({
  ...FILE,
  name,
  path: ['Operations', 'People', name],
  file: FILE.file && { ...FILE.file, status: 'ready', errorCode: null, createdAt }
})

function shot(options: {
  name: string
  bytes?: () => Uint8Array
  target?: Partial<KnowledgePreviewTarget>
  createdAt?: string
  api?: Partial<OctotekKnowledgeApi>
  width?: number
}): ReturnType<typeof defineFixture> {
  const { name, bytes, target, createdAt = '2026-11-02T09:00:00Z', api, width = 1280 } = options
  return defineFixture({
    width,
    store: SIGNED_IN,
    setup: () => {
      stub({
        status: ORG_STATUS,
        overrides: {
          preview: () =>
            ok({ item: itemNamed(name, createdAt), bytes: bytes?.() ?? null, refused: null }),
          passage: () => ok(LEAVE_PASSAGE),
          ...api
        }
      })()
      openKnowledgePreview({
        scope: 'organization',
        orgId: ORG_STATUS.orgId,
        itemId: FILE.id,
        title: name,
        path: ['Operations', 'People'],
        ...target
      })
    },
    interact: () => new Promise((resolve) => setTimeout(resolve, 1800)),
    render: () => (
      <div className="h-[820px]">
        <KnowledgePreviewSheet />
      </div>
    )
  })
}

const cited = (page: number | null): Partial<KnowledgePreviewTarget> => ({
  usedAt: ANSWERED_AT,
  passages: [
    { chunkIndex: 3, heading: 'Team handbook > Leave', pageFrom: page, pageTo: page },
    { chunkIndex: 4, heading: 'Team handbook > Sick days', pageFrom: page, pageTo: page }
  ]
})

export const pdf = shot({ name: 'Team handbook.pdf', bytes: handbookPdf, target: cited(2) })
export const word = shot({ name: 'Team handbook.docx', bytes: handbookDocx, target: cited(null) })
export const markdown = shot({
  name: 'Team handbook.md',
  bytes: handbookMarkdown,
  target: cited(null)
})
export const webPage = shot({
  name: 'Team handbook.html',
  bytes: handbookHtml,
  target: cited(null)
})
export const changedSince = shot({
  name: 'Team handbook.md',
  bytes: handbookMarkdown,
  createdAt: '2026-12-22T09:00:00Z',
  target: cited(null)
})
export const narrow = shot({ name: 'Team handbook.pdf', bytes: handbookPdf, width: 640 })
export const damaged = shot({ name: 'Team handbook.docx', bytes: () => strToU8('not a document') })
export const loading = shot({ name: 'Team handbook.pdf', api: { preview: never } })
export const noAccess = shot({
  name: 'Team handbook.pdf',
  api: { preview: refuse('item_not_found') }
})
