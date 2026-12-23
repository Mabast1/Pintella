// Where an Always on review may read: its project's folders and the bot's own home. A review runs
// unattended on files that can carry instructions, so a read outside them is refused by path.
// Claude's file tools are also checked on where a path really leads; a shell `cat` is compared as written.
import fs from 'node:fs/promises'
import path from 'node:path'

/** A review is stopped at ten minutes; its reads are held to its folders a little past that. */
const REVIEW_FOR_MS = 12 * 60 * 1000

type Review = { roots: readonly string[]; until: number }

/** By the bot's home folder, which is the cwd its tools report. */
const reviews = new Map<string, Review>()

function pathsOf(platform: NodeJS.Platform): path.PlatformPath {
  return platform === 'win32' ? path.win32 : path.posix
}

export function allowReviewReads(home: string, folders: readonly string[], now: number): void {
  reviews.set(path.resolve(home), { roots: [home, ...folders], until: now + REVIEW_FOR_MS })
}

/** The folders a review running in this home may read; null when no review runs there. */
export function reviewRootsOf(cwd: string, now: number): readonly string[] | null {
  const review = reviews.get(path.resolve(cwd))
  return review && now <= review.until ? review.roots : null
}

function everyRoot(now: number): string[] {
  return [...reviews.values()].filter((review) => now <= review.until).flatMap((r) => r.roots)
}

const REFUSAL = 'A review reads only its project folders, by full path.'

/** Why a path is not one a review may read, or null when it is inside one of the folders. */
export function readablePathRefusal(
  target: string,
  roots: readonly string[],
  platform: NodeJS.Platform = process.platform,
  base?: string
): string | null {
  const paths = pathsOf(platform)
  // No wildcards, no network share, no PowerShell drive such as Env:.
  if (/[*?[\]]/.test(target) || /^(\/\/|\\\\)/.test(target)) {
    return REFUSAL
  }
  if (!paths.isAbsolute(target) && base === undefined) {
    return REFUSAL
  }
  const resolved = base === undefined ? paths.resolve(target) : paths.resolve(base, target)
  const inside = roots.some((root) => {
    const relative = paths.relative(paths.resolve(root), resolved)
    return relative === '' || (!relative.startsWith('..') && !paths.isAbsolute(relative))
  })
  return inside ? null : REFUSAL
}

/** `cat` in a background run: full paths inside a running review's folders, and at least one. */
export function catRefusal(
  args: readonly string[],
  now: number,
  platform: NodeJS.Platform = process.platform
): string | null {
  const roots = everyRoot(now)
  if (args.length === 0) {
    return REFUSAL
  }
  return args.map((arg) => readablePathRefusal(arg, roots, platform)).find(Boolean) ?? null
}

/** The folder a glob starts in: its leading segments that hold no wildcard. */
function globStart(pattern: string, base: unknown): string {
  const plain = pattern.replace(/[*?[{].*$/, '')
  const start = plain === pattern ? plain : plain.replace(/[^\\/]*$/, '')
  // A glob that starts at a full path searches there, whatever `path` says.
  return path.isAbsolute(start) || typeof base !== 'string' ? start : path.join(base, start)
}

function namedPaths(tool: string, input: unknown): string[] {
  if (typeof input !== 'object' || input === null) {
    return []
  }
  const base = 'path' in input ? input.path : undefined
  return [
    'file_path' in input ? input.file_path : undefined,
    base,
    // Grep's pattern is a regular expression, not a path.
    tool === 'Glob' && 'pattern' in input && typeof input.pattern === 'string'
      ? globStart(input.pattern, base)
      : undefined
  ].filter((value): value is string => typeof value === 'string' && value !== '')
}

/** Claude's file tools in a review: every path they name must be inside the review's folders. */
export function readToolRefusal(
  tool: string,
  input: unknown,
  roots: readonly string[],
  cwd: string
): string | null {
  if (searchLeaves(tool, input)) {
    return REFUSAL
  }
  return (
    namedPaths(tool, input)
      .map((value) => readablePathRefusal(value, roots, process.platform, cwd))
      .find(Boolean) ?? null
  )
}

// `..` as a segment, a `.` hidden in a character class, or a full path inside braces.
const LEAVING_GLOB = /(^|[\\/{,])\.\.([\\/},]|$)|\[[^\]]*\.|[{,]\s*([\\/~]|[A-Za-z]:)/

/** A search pattern that can climb out of its folder, wherever in the pattern that sits. */
function searchLeaves(tool: string, input: unknown): boolean {
  if (typeof input !== 'object' || input === null) {
    return false
  }
  return [
    // Grep's pattern is a regular expression, where `..` is two characters; Glob's is a path.
    tool === 'Glob' && 'pattern' in input ? input.pattern : '',
    'glob' in input ? input.glob : ''
  ].some((value) => typeof value === 'string' && LEAVING_GLOB.test(value))
}

/** A link's real target, or the path itself where nothing exists yet. */
async function real(target: string): Promise<string> {
  return fs.realpath(target).catch(() => target)
}

/** A file tool's paths as written, then the same check on where each path really leads, so a link inside the project that points
 *  outside it is refused. Null when no review runs in this folder. */
export async function realReadRefusal(
  tool: string,
  input: unknown,
  cwd: string | undefined,
  now: number
): Promise<string | null> {
  const roots = cwd ? reviewRootsOf(cwd, now) : null
  if (!roots || !cwd) {
    return null
  }
  const named = writtenReadRefusal(tool, input, cwd, now)
  if (named) {
    return named
  }
  const realRoots = await Promise.all(roots.map(real))
  for (const value of namedPaths(tool, input)) {
    const refusal = readablePathRefusal(await real(path.resolve(cwd, value)), realRoots)
    if (refusal) {
      return refusal
    }
  }
  return null
}

/** The look's read commands plus what a review adds: its own notes back to the app, and `cat`,
 *  which an agent with no file tool of its own (Codex) reads files with, as Claude does with Read. */
export function reviewCommands(
  table: Record<string, readonly (readonly string[])[]>
): Record<string, readonly (readonly string[])[]> {
  return {
    ...table,
    orca: [
      ...(table.orca ?? []),
      ['bot', 'brief'],
      ['bot', 'insight', 'close'],
      ['bot', 'review', 'full']
    ],
    cat: [[]]
  }
}

/** `cat` takes only plain paths: no flags. */
export function reviewRefusedArguments(
  table: Record<string, (word: string) => boolean>
): Record<string, (word: string) => boolean> {
  return { ...table, cat: (word) => word.startsWith('-') }
}

/** The shell policy's last word on a command: `cat` reads only inside a running review's folders. */
export function catAnswer<T>(
  program: string,
  args: readonly string[],
  refuse: (reason: string) => T
): T | null {
  const refusal = program === 'cat' ? catRefusal(args, Date.now()) : null
  return refusal === null ? null : refuse(refusal)
}

/** A file tool's paths as written, against the folders of the review running in `cwd`, if any. */
export function writtenReadRefusal(
  tool: string,
  input: unknown,
  cwd: string,
  now: number
): string | null {
  const roots = reviewRootsOf(cwd, now)
  return roots ? readToolRefusal(tool, input, roots, cwd) : null
}
