// OctoTEK: what this computer remembers about its watched folders. The list is one file; what each
// folder held is a file of its own, so a big folder is not rewritten with every small change.
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../../../shared/schema/lazy-zod-schema'

const RecordSchema = lazyZodSchema(() =>
  z.object({
    id: z.string().regex(/^[0-9a-f-]{36}$/),
    path: z.string().min(1),
    /** Set for a folder in Google Drive; `path` is then only for reading. */
    drive: z
      .object({
        folderId: z.string().min(1),
        account: z.string().min(1),
        /** The folders above it, top first, to notice one watched folder inside another. */
        trail: z.array(z.string())
      })
      .optional(),
    /** Stopped, and its files still have to leave Knowledge. */
    ending: z.boolean().optional(),
    name: z.string().min(1),
    scope: z.enum(['organization', 'private']),
    orgId: z.string().min(1),
    orgName: z.string().nullable(),
    userId: z.string().min(1),
    targetId: z.string().min(1),
    targetName: z.string(),
    paused: z.boolean(),
    lastCheckedAt: z.number().nullable(),
    lastChangedAt: z.number().nullable()
  })
)
const FileSchema = lazyZodSchema(() =>
  z.object({
    itemId: z.string().nullable(),
    size: z.number(),
    mtimeMs: z.number(),
    sha256: z.string(),
    /** The file's own id where it has one, so it is known again under another name. */
    sourceId: z.string().optional(),
    /** Why these bytes are not in Knowledge; tried again only when the file changes. */
    leftOut: z.string().optional(),
    /** When a check first found the file gone. */
    goneAt: z.number().optional()
  })
)
const IndexSchema = lazyZodSchema(() =>
  z.object({
    /** Items in Knowledge by relative path; the watched folder itself is ''. */
    folders: z.record(z.string(), z.string()),
    files: z.record(z.string(), FileSchema)
  })
)

export type WatchRecord = z.infer<typeof RecordSchema>
export type WatchedFileRecord = z.infer<typeof FileSchema>
export type WatchIndex = z.infer<typeof IndexSchema>

export const emptyWatchIndex = (): WatchIndex => ({ folders: {}, files: {} })

const isMissing = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && error.code === 'ENOENT'

export class WatchStore {
  constructor(private readonly dir: string) {}

  private listPath = (): string => join(this.dir, 'folders.json')
  private indexPath = (id: string): string => join(this.dir, `${id}.json`)

  private last: Promise<unknown> = Promise.resolve()

  /** One write at a time, each with the value as it was when asked. */
  private write(path: string, value: unknown): Promise<void> {
    const text = JSON.stringify(value)
    const next = this.last
      .catch(() => {})
      .then(async () => {
        await mkdir(this.dir, { recursive: true })
        await writeFile(`${path}.tmp`, text, { mode: 0o600 })
        await rename(`${path}.tmp`, path)
      })
    this.last = next
    return next
  }

  async readFolders(): Promise<WatchRecord[]> {
    try {
      const raw: unknown = JSON.parse(await readFile(this.listPath(), 'utf8'))
      return (Array.isArray(raw) ? raw : []).flatMap((entry) => {
        const parsed = RecordSchema.safeParse(entry)
        return parsed.success ? [parsed.data] : []
      })
    } catch (error) {
      if (!isMissing(error)) {
        console.warn('[octotek-knowledge] watched folders could not be read', error)
      }
      return []
    }
  }

  writeFolders = (folders: readonly WatchRecord[]): Promise<void> =>
    this.write(this.listPath(), folders)

  /** A lost index is safe: files are matched again by name, and nothing counts as gone. */
  async readIndex(id: string): Promise<WatchIndex> {
    try {
      return IndexSchema.parse(JSON.parse(await readFile(this.indexPath(id), 'utf8')))
    } catch (error) {
      if (!isMissing(error)) {
        console.warn('[octotek-knowledge] a watched folder starts over', error)
      }
      return emptyWatchIndex()
    }
  }

  writeIndex = (id: string, index: WatchIndex): Promise<void> =>
    this.write(this.indexPath(id), index)

  removeIndex = (id: string): Promise<void> => rm(this.indexPath(id), { force: true })
}
