// OctoTEK: reads one watched file. Opening a file that a sync app keeps online only makes it
// download, which can hang for minutes without a connection, so a read may be given up on.
import { stat } from 'node:fs/promises'
import { readImportFolderFile } from '../import-folder-source'
import type { WatchedFile } from './watch-scan'

const READ_PATIENCE_MS = 2 * 60_000

export type WatchRead =
  | { kind: 'read'; bytes: Buffer; size: number; mtimeMs: number }
  /** Being saved or synced right now; the next check takes it. */
  | { kind: 'changing' }
  | { kind: 'unreadable' }
  /** This file cannot be had; asked again only when it changes. */
  | { kind: 'refused'; reason: string }
  /** The source stopped answering; every later file would fail too. */
  | { kind: 'stopped'; reason: string }
  /** No answer in time. Nothing else is read until this one ends. */
  | { kind: 'stuck' }

/** A given-up read still holds one of the app's few file threads, so there is never a second one. */
let stuck: Promise<unknown> | null = null

export async function readWatchedFile(
  root: string,
  file: Pick<WatchedFile, 'file'>,
  patienceMs: number = READ_PATIENCE_MS
): Promise<WatchRead> {
  if (stuck) {
    return { kind: 'stuck' }
  }
  const reading = (async (): Promise<WatchRead> => {
    const before = await stat(file.file).catch(() => null)
    const bytes = before ? await readImportFolderFile(root, file.file) : null
    const after = bytes ? await stat(file.file).catch(() => null) : null
    if (!before || !bytes || !after) {
      return { kind: 'unreadable' }
    }
    return before.mtimeMs === after.mtimeMs && bytes.byteLength === after.size
      ? { kind: 'read', bytes, size: after.size, mtimeMs: Math.floor(after.mtimeMs) }
      : { kind: 'changing' }
  })()
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<WatchRead>((done) => {
    timer = setTimeout(() => done({ kind: 'stuck' }), patienceMs)
  })
  const answer = await Promise.race([reading, late])
  clearTimeout(timer)
  if (answer.kind === 'stuck') {
    stuck = reading.finally(() => {
      stuck = null
    })
  }
  return answer
}
