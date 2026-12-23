// Where an Always on review may read: its project's folders and the bot's own home. A review runs
// unattended on files that can carry instructions, so a read outside them is refused by path.
// Paths are compared as written (no symlink is followed), as the app's other path guards do.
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

/** Claude's file tools in a review: every path they name must be inside the review's folders. */
export function readToolRefusal(
  input: unknown,
  roots: readonly string[],
  cwd: string
): string | null {
  if (typeof input !== 'object' || input === null) {
    return null
  }
  const named = [
    'file_path' in input ? input.file_path : undefined,
    'path' in input ? input.path : undefined,
    // A glob that starts at a full path searches there, whatever `path` says.
    'pattern' in input && typeof input.pattern === 'string' && path.isAbsolute(input.pattern)
      ? input.pattern.replace(/[*?[{].*$/, '')
      : undefined
  ].filter((value): value is string => typeof value === 'string' && value !== '')
  return (
    named.map((value) => readablePathRefusal(value, roots, process.platform, cwd)).find(Boolean) ??
    null
  )
}
