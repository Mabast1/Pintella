import type { ArtifactMetadata } from './artifacts'

type NamedArtifact = Pick<ArtifactMetadata, 'title' | 'originalFileName' | 'slug'>

/** Titles a tool or a page template leaves behind; the file name says more. */
const PLACEHOLDER_TITLES = new Set(['untitled', 'untitled document', 'document', 'index', 'title'])
const FILE_EXTENSION = /\.[a-z][a-z0-9]{0,8}$/i
const SHARED_EXTENSION = /\.(?:html?|md|markdown)$/i

/** A readable name from a file name: `q4-sales_report.html` becomes "Q4 sales report". */
export function readableFileName(fileName: string): string {
  const base = fileName.trim().split(/[\\/]/).at(-1) ?? ''
  const words = base
    .replace(SHARED_EXTENSION, '')
    // Dates and versions keep their punctuation: 2026-12-25, 1.4.2.
    .replace(/(\d{4})[-_](\d{2})[-_](\d{2})(?!\d)/g, '$1\u0000$2\u0000$3')
    .replace(/[-_\s]+/g, ' ')
    .replaceAll('\u0000', '-')
    .trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** What people see as the artifact's name: its own title, else its file name made readable. */
export function artifactDisplayName({ title, originalFileName, slug }: NamedArtifact): string {
  const ownTitle = title?.trim() ?? ''
  if (ownTitle && !PLACEHOLDER_TITLES.has(ownTitle.toLowerCase())) {
    // A title that is only a file name reads as well as the file name does.
    const name =
      FILE_EXTENSION.test(ownTitle) && !ownTitle.includes(' ')
        ? readableFileName(ownTitle)
        : ownTitle
    if (name) {
      return name
    }
  }
  return (originalFileName && readableFileName(originalFileName)) || ownTitle || slug
}

/** The original file name, when the display name does not already say it. */
export function artifactFileName(artifact: NamedArtifact): string | null {
  const fileName = artifact.originalFileName?.trim()
  return fileName && fileName !== artifactDisplayName(artifact) ? fileName : null
}
