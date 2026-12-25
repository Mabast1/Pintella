// OctoTEK: what this computer remembers about its watched folders. The list is one file; what each
// folder held is a file of its own, so a big folder is not rewritten with every small change.
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { isFileMissing } from '#shared/errors/errno-code'
import { lazyZodSchema } from '#shared/schema/lazy-zod-schema'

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
    goneAt: z.number().optional(),
    /** The person was asked about removing it, so an answer covers it. */
    asked: z.boolean().optional(),
    /** Gone from Drive, and the person kept it; it still leaves Knowledge when the watch ends. */
    kept: z.boolean().optional()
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

  /** Undefined for a file that is not there or holds no JSON; the broken one is set aside. */
  private async read(path: string): Promise<unknown> {
    let text: string
    try {
      text = await readFile(path, 'utf8')
    } catch (error) {
      if (isFileMissing(error)) {
        return undefined
      }
      throw error
    }
    try {
      const value: unknown = JSON.parse(text)
      return value
    } catch (error) {
      console.warn('[octotek-knowledge] a file about watched folders is damaged', error)
      await rename(path, `${path}.damaged`)
      return undefined
    }
  }

  async readFolders(): Promise<WatchRecord[]> {
    const raw = await this.read(this.listPath())
    return (Array.isArray(raw) ? raw : []).flatMap((entry) => {
      const parsed = RecordSchema.safeParse(entry)
      return parsed.success ? [parsed.data] : []
    })
  }

  writeFolders = (folders: readonly WatchRecord[]): Promise<void> =>
    this.write(this.listPath(), folders)

  /** Null when it is lost. Files are then matched again by name, and nothing counts as gone. */
  async readIndex(id: string): Promise<WatchIndex | null> {
    const parsed = IndexSchema.safeParse(await this.read(this.indexPath(id)))
    return parsed.success ? parsed.data : null
  }

  writeIndex = (id: string, index: WatchIndex): Promise<void> =>
    this.write(this.indexPath(id), index)

  /** Whether one of these watched folders brought an item in. */
  async holds(ids: readonly string[], itemId: string): Promise<boolean> {
    for (const id of ids) {
      const files = Object.values((await this.readIndex(id))?.files ?? {})
      if (files.some((file) => file.itemId === itemId)) {
        return true
      }
    }
    return false
  }

  removeIndex = (id: string): Promise<void> => rm(this.indexPath(id), { force: true })
}
