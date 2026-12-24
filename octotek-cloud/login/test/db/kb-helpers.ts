import { createHash, randomBytes } from 'node:crypto'
import { rpc, type Person } from './helpers'

export const MODEL = 'test-model'
const DIMENSIONS = 1024

/** A unit vector pointing mostly along one axis: equal axes are close, different axes are far. */
export function vector(axis: number, wobble = 0): string {
  const values = new Array<number>(DIMENSIONS).fill(0)
  values[axis % DIMENSIONS] = 1
  values[(axis + 1) % DIMENSIONS] = wobble
  return `[${values.join(',')}]`
}

export type Item = { id: string; name: string; level: string; access: string; status: string }

export async function department(
  who: Person,
  org: string,
  name: string,
  open = true
): Promise<Item> {
  return rpc(who, 'octotek_kb_folder_create', {
    p_org: org,
    p_parent: null,
    p_name: name,
    p_open: open
  })
}

export async function folder(who: Person, org: string, parent: string, name: string) {
  return rpc<Item>(who, 'octotek_kb_folder_create', { p_org: org, p_parent: parent, p_name: name })
}

export type Passage = { content: string; axis: number; heading?: string; page?: number }
export type Uploaded = { item: Item; versionId: string; storageKey: string }

export async function beginUpload(
  who: Person,
  org: string,
  target: { parent?: string; item?: string },
  name: string,
  bytes = 1000,
  content: string = randomBytes(8).toString('hex'),
  importId?: string
): Promise<Uploaded> {
  const begun = await rpc(who, 'octotek_kb_upload_begin', {
    p_org: org,
    p_parent: target.parent ?? null,
    p_item: target.item ?? null,
    p_name: name,
    p_bytes: bytes,
    p_mime: 'text/plain',
    p_sha256: createHash('sha256').update(content).digest('hex'),
    ...(importId ? { p_import: importId } : {})
  })
  return { item: begun.item, versionId: begun.version.id, storageKey: begun.storageKey }
}

/** What the knowledge service does with an uploaded file: claim, store passages, finish. */
export async function process(versionId: string, passages: Passage[]): Promise<void> {
  const claim = await rpc('service', 'octotek_kb_worker_claim', { p_version: versionId })
  if (!claim.claimed) {
    throw new Error(`claim refused: ${claim.reason}`)
  }
  await rpc('service', 'octotek_kb_worker_chunks_put', {
    p_version: versionId,
    p_model: MODEL,
    p_chunks: passages.map((passage, index) => ({
      index,
      section: 0,
      pageFrom: passage.page ?? 1,
      pageTo: passage.page ?? 1,
      heading: passage.heading ?? null,
      content: passage.content,
      tokens: 10,
      embedding: vector(passage.axis)
    }))
  })
  await rpc('service', 'octotek_kb_worker_finish', {
    p_version: versionId,
    p_chunk_count: passages.length,
    p_pages: 1,
    p_model: MODEL
  })
}

/** A file uploaded by `who` and fully read, the way it happens in production. */
export async function file(
  who: Person,
  org: string,
  parent: string,
  name: string,
  passages: Passage[]
): Promise<Uploaded> {
  const uploaded = await beginUpload(who, org, { parent }, name)
  await rpc(who, 'octotek_kb_upload_complete', { p_org: org, p_version: uploaded.versionId })
  await process(uploaded.versionId, passages)
  return uploaded
}

export type Hit = { itemId: string; title: string; path: string[]; content: string }

export async function search(
  who: Person,
  org: string,
  query: string,
  axis?: number,
  limit = 8
): Promise<Hit[]> {
  const found = await rpc(who, 'octotek_kb_search', {
    p_org: org,
    p_query: query,
    p_embedding: axis === undefined ? null : vector(axis, 0.01),
    p_model: axis === undefined ? null : MODEL,
    p_limit: limit,
    // Unrelated test vectors are at right angles: keep them out, as the service does.
    p_min_similarity: 0.5
  })
  return found.results
}

export const share = (who: Person, org: string, item: string, to: Person | null, level: string) =>
  rpc(who, 'octotek_kb_access_share', {
    p_org: org,
    p_item: item,
    p_principal_type: to ? 'user' : 'everyone',
    p_principal_id: to?.id ?? null,
    p_level: level
  })

export const unshare = (who: Person, org: string, item: string, from: Person | null) =>
  rpc(who, 'octotek_kb_access_unshare', {
    p_org: org,
    p_item: item,
    p_principal_type: from ? 'user' : 'everyone',
    p_principal_id: from?.id ?? null
  })

export const children = async (who: Person, org: string, parent: string | null) =>
  ((await rpc(who, 'octotek_kb_children', { p_org: org, p_parent: parent })).items as Item[]).map(
    (item) => item.name
  )

export type Group = {
  id: string
  name: string
  description: string
  memberCount: number
  mine: boolean
  members: Array<{ userId: string; email: string }> | null
}

export async function group(
  who: Person,
  org: string,
  name: string,
  people: Person[] = []
): Promise<Group> {
  const made = await rpc<Group>(who, 'octotek_org_group_create', { p_org: org, p_name: name })
  if (people.length === 0) {
    return made
  }
  return rpc<Group>(who, 'octotek_org_group_members_add', {
    p_org: org,
    p_group: made.id,
    p_users: people.map((person) => person.id)
  })
}

export const shareGroup = (
  who: Person,
  org: string,
  item: string,
  groupId: string,
  level: string
) =>
  rpc(who, 'octotek_kb_access_share', {
    p_org: org,
    p_item: item,
    p_principal_type: 'group',
    p_principal_id: groupId,
    p_level: level
  })

export type ImportEntry = { path: string; bytes: number }
export type PlannedFile = {
  path: string
  action: 'upload' | 'skip'
  reason?: string | null
  parentId?: string | null
  name?: string | null
}

export const importArgs = (org: string, target: string | null, entries: ImportEntry[]) => ({
  p_org: org,
  p_target: target,
  p_source_kind: 'folder',
  p_source_name: 'Fixture folder',
  p_entries: entries
})

export const importPlan = (who: Person, org: string, target: string, entries: ImportEntry[]) =>
  rpc<{
    foldersToCreate: string[]
    files: PlannedFile[]
    totals: Record<string, number>
    audience: Array<Record<string, unknown>> | null
    widerThanStarter: boolean
  }>(who, 'octotek_kb_import_plan', importArgs(org, target, entries))

export const importBegin = (who: Person, org: string, target: string, entries: ImportEntry[]) =>
  rpc<{
    importId: string
    folders: Record<string, string>
    files: PlannedFile[]
    totals: Record<string, number>
  }>(who, 'octotek_kb_import_begin', importArgs(org, target, entries))
