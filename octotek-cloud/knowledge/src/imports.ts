import { KbError } from './errors'
import { id, json, need, readJson, text, type Body, type Call } from './request'

/** Files one plan or begin call may name. A larger folder is imported in several imports. */
export const MAX_IMPORT_ENTRIES = 2000
export const MAX_IMPORT_PATH = 1000
const MAX_SOURCE_NAME = 800
/** Room for 2,000 entries with full-length paths, and the files the app skipped itself. */
export const MAX_IMPORT_JSON_BYTES = 4 * 1024 * 1024
const SOURCE_KINDS = ['folder', 'zip']
/** Why the app can leave a file out before this service sees it. */
export const LOCAL_SKIP_REASONS = [
  'unsafe_path',
  'link',
  'name_invalid',
  'unreadable',
  'too_many_files'
]

type Entry = { path: string; bytes: number }

/** The files of an import as the database expects them: `{ path, bytes }` and nothing else. */
function entries(value: unknown): Entry[] {
  if (!Array.isArray(value) || value.length < 1) {
    throw new KbError('invalid_request')
  }
  if (value.length > MAX_IMPORT_ENTRIES) {
    throw new KbError('too_many_entries')
  }
  return value.map((entry: unknown) => {
    const { path, bytes } = (entry && typeof entry === 'object' ? entry : {}) as Body
    if (
      typeof path !== 'string' ||
      path.length < 1 ||
      typeof bytes !== 'number' ||
      !Number.isSafeInteger(bytes) ||
      bytes < 0
    ) {
      throw new KbError('invalid_request')
    }
    // One character over the limit is enough for the database to report it as name_invalid.
    return { path: path.slice(0, MAX_IMPORT_PATH + 1), bytes }
  })
}

/** Files the app skipped on the computer, saved with the import: `{ path, reason }` and nothing else. */
function localSkips(value: unknown): { path: string; reason: string }[] | null {
  if (value === undefined || value === null) {
    return null
  }
  if (!Array.isArray(value)) {
    throw new KbError('invalid_request')
  }
  if (value.length > MAX_IMPORT_ENTRIES) {
    throw new KbError('too_many_entries')
  }
  return value.map((entry: unknown) => {
    const { path, reason } = (entry && typeof entry === 'object' ? entry : {}) as Body
    if (
      typeof path !== 'string' ||
      path.length < 1 ||
      typeof reason !== 'string' ||
      !LOCAL_SKIP_REASONS.includes(reason)
    ) {
      throw new KbError('invalid_request')
    }
    return { path: path.slice(0, MAX_IMPORT_PATH), reason }
  })
}

function source(body: Body): Body {
  const kind = need(text(body.sourceKind))
  const name = need(text(body.sourceName))
  if (!SOURCE_KINDS.includes(kind) || name.length > MAX_SOURCE_NAME) {
    throw new KbError('invalid_request')
  }
  return {
    p_target: need(id(body.targetId)),
    p_source_kind: kind,
    p_source_name: name,
    p_entries: entries(body.entries)
  }
}

/** Bulk imports of a folder or ZIP file: /imports under an organization. Null when no route matches. */
export async function importRoute(
  request: Request,
  rest: string,
  call: Call,
  p_context: Body
): Promise<Response | null> {
  const method = request.method
  if (rest === '/imports' && method === 'GET') {
    return json(200, await call('import_list'))
  }
  if (rest === '/imports/plan' && method === 'POST') {
    return json(
      200,
      await call('import_plan', source(await readJson(request, MAX_IMPORT_JSON_BYTES)))
    )
  }
  if (rest === '/imports' && method === 'POST') {
    const body = await readJson(request, MAX_IMPORT_JSON_BYTES)
    return json(
      201,
      await call('import_begin', {
        ...source(body),
        p_context,
        p_local_skips: localSkips(body.localSkips)
      })
    )
  }
  const one = /^\/imports\/([^/]+)(\/finish)?$/.exec(rest)
  if (!one || rest === '/imports/plan') {
    return null
  }
  const p_import = need(id(one[1]))
  if (!one[2] && method === 'GET') {
    return json(200, await call('import_get', { p_import }))
  }
  if (one[2] && method === 'POST') {
    const body = await readJson(request)
    if (body.canceled !== undefined && typeof body.canceled !== 'boolean') {
      throw new KbError('invalid_request')
    }
    return json(200, await call('import_finish', { p_import, p_canceled: body.canceled === true }))
  }
  return null
}
