// What an Always on review is told changed: gathered by the app, because a review's own shell
// only reads its home folder. Git folders by commit and status; plain folders by newest files.
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { gitExecFileAsync } from '../git/command-runner/git-exec-file'
import type { ChangeSize } from '../../shared/bots/bot-always-on-tier'
import type { AlwaysOnFolder } from './bot-always-on-prompt'

const MAX_CHANGE_CHARS = 6000
const MAX_FOLDER_ENTRIES = 4000
const SKIPPED_DIRS: ReadonlySet<string> = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'out',
  '.next',
  '.venv',
  'target'
])

/** Only the project folder, where it sits inside a larger repository. */
const HERE = ['--', '.']
const COMMIT = /^[0-9a-f]{40,64}$/

export type ProjectChanges = {
  /** Changes whenever the project's content does. */
  fingerprint: string
  /** For the prompt; empty when there is no earlier review to compare with. */
  summary: string
  /** The project's files by path, capped: a review cannot list a folder itself. */
  files: string
  /** How much changed since the last review, to choose between a quick check and a full review. */
  size: ChangeSize
}

async function git(cwd: string, args: string[]): Promise<string | null> {
  try {
    // Unattended, so nothing the folder's own git config names is run for these reads; and names
    // as they are on disk, since git's quoted form of a non-English name cannot be opened.
    const { stdout } = await gitExecFileAsync(
      ['-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', ...args],
      {
        cwd,
        timeout: 15_000
      }
    )
    return stdout.trim()
  } catch {
    return null
  }
}

type FolderState = {
  mark: string
  lines: string[]
  files: string[]
  size: ChangeSize
}

/** Files and changed lines from `git diff --numstat`; a binary file counts as a file only. */
function numstatSize(numstat: string, untracked: number): ChangeSize {
  const rows = numstat.split('\n').filter(Boolean)
  const lines = rows.reduce((sum, row) => {
    const [added, removed] = row.split('\t')
    return sum + (Number(added) || 0) + (Number(removed) || 0)
  }, 0)
  return { files: rows.length + untracked, lines }
}

const MAX_LISTED_FILES = 300

async function gitState(
  folder: AlwaysOnFolder,
  since: string | undefined
): Promise<FolderState | null> {
  const head = await git(folder.path, ['rev-parse', 'HEAD'])
  if (head === null) {
    return null
  }
  const status = (await git(folder.path, ['status', '--porcelain', ...HERE])) ?? ''
  // Uncommitted edits move no commit, so their content counts too.
  const dirty = status ? ((await git(folder.path, ['diff', 'HEAD', '--stat', ...HERE])) ?? '') : ''
  const from = since && since !== head ? since : null
  const log = from
    ? await git(folder.path, ['log', '--oneline', '-n', '20', `${from}..HEAD`, ...HERE])
    : null
  const stat = from ? await git(folder.path, ['diff', '--stat', `${from}..HEAD`, ...HERE]) : null
  // New files nobody added yet are part of the project too; ignored ones are not.
  const listed =
    (await git(folder.path, ['ls-files', '--cached', '--others', '--exclude-standard', ...HERE])) ??
    ''
  // From the last reviewed commit to the files as they are now, committed or not.
  const numstat = (await git(folder.path, ['diff', '--numstat', from ?? 'HEAD', ...HERE])) ?? ''
  const untracked = status.split('\n').filter((row) => row.startsWith('??')).length
  return {
    files: listed.split('\n').filter(Boolean).slice(0, MAX_LISTED_FILES),
    size: numstatSize(numstat, untracked),
    mark: `${head}\n${status}\n${dirty}`,
    lines: [
      ...(log ? ['New commits:', log] : []),
      ...(stat ? ['Files those commits changed:', stat] : []),
      ...(status ? ['Not committed yet:', status] : [])
    ]
  }
}

async function plainState(folder: AlwaysOnFolder, lastAt: number): Promise<FolderState> {
  const files: { file: string; mtime: number; bytes: number }[] = []
  const pending = [folder.path]
  let seen = 0
  while (pending.length > 0 && seen < MAX_FOLDER_ENTRIES) {
    const dir = pending.shift()!
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (seen >= MAX_FOLDER_ENTRIES) {
        break
      }
      seen += 1
      // Dot files and folders (.DS_Store, .git) change without the project's work changing.
      if (entry.name.startsWith('.')) {
        continue
      }
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry.name)) {
          pending.push(full)
        }
      } else if (entry.isFile()) {
        const stat = await fs.stat(full).catch(() => null)
        if (stat) {
          files.push({
            file: path.relative(folder.path, full),
            mtime: Math.floor(stat.mtimeMs),
            bytes: stat.size
          })
        }
      }
    }
  }
  files.sort((a, b) => b.mtime - a.mtime)
  const touched = files.filter((entry) => entry.mtime > lastAt)
  return {
    files: files.slice(0, MAX_LISTED_FILES).map((entry) => entry.file),
    // A plain folder has no diff, so a touched file counts whole, at about 40 characters a line:
    // a large edit then gets a full review instead of a quick check.
    size: {
      files: touched.length,
      lines: touched.reduce((sum, entry) => sum + Math.ceil(entry.bytes / 40), 0)
    },
    mark: files.map((entry) => `${entry.file}:${entry.mtime}`).join('\n'),
    lines: ['Most recently changed files:', ...files.slice(0, 20).map((entry) => entry.file)]
  }
}

const FingerprintSchema = lazyZodSchema(() => z.object({ heads: z.record(z.string(), z.string()) }))

/** The commit a folder was at in the last review, kept in the fingerprint so the next can diff from it. */
function sinceOf(fingerprint: string | undefined, folderPath: string): string | undefined {
  try {
    const head = FingerprintSchema.parse(JSON.parse(fingerprint ?? '')).heads[folderPath]
    return head !== undefined && COMMIT.test(head) ? head : undefined
  } catch {
    return undefined
  }
}

export async function projectChanges(
  folders: readonly AlwaysOnFolder[],
  /** The fingerprint the last finished review saw. */
  last?: string,
  /** When that review started; a plain folder's files changed since then are what is new. */
  lastAt = 0
): Promise<ProjectChanges> {
  const heads: Record<string, string> = {}
  const hash = createHash('sha256')
  const sections: string[] = []
  const files: string[] = []
  const size = { files: 0, lines: 0 }
  for (const folder of folders) {
    const state =
      (await gitState(folder, sinceOf(last, folder.path))) ?? (await plainState(folder, lastAt))
    const [head] = state.mark.split('\n', 1)
    // Only a git folder's first line is a commit; a plain folder has nothing to diff from.
    if (COMMIT.test(head ?? '')) {
      heads[folder.path] = head
    }
    hash.update(`${folder.path}\n${state.mark}\n`)
    files.push(...state.files.map((file) => path.join(folder.path, file)))
    size.files += state.size.files
    size.lines += state.size.lines
    if (state.lines.length > 0) {
      sections.push(`${folder.name} (${folder.path})`, ...state.lines, '')
    }
  }
  const summary = last ? sections.join('\n').trim().slice(0, MAX_CHANGE_CHARS) : ''
  return {
    fingerprint: JSON.stringify({ digest: hash.digest('hex'), heads }),
    summary,
    size,
    files: files.slice(0, MAX_LISTED_FILES).join('\n').slice(0, MAX_CHANGE_CHARS)
  }
}
