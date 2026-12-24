// OctoTEK: what dropping the dragged things would do, as far as a drag tells before the drop.
export type KbDropKind = 'import' | 'upload' | 'add'

const ZIP_TYPES = new Set(['application/zip', 'application/x-zip-compressed'])

/** One ZIP file imports; files of a known type upload; a folder has no type, so that stays open. */
export function kbDropKind(items: readonly { kind: string; type: string }[]): KbDropKind {
  const files = items.filter((item) => item.kind === 'file')
  if (files.length === 1 && ZIP_TYPES.has(files[0].type)) {
    return 'import'
  }
  return files.length > 0 && files.every((item) => item.type !== '' && !ZIP_TYPES.has(item.type))
    ? 'upload'
    : 'add'
}
