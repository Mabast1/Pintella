import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const MAX_PICTURES = 300

// Bumped when the account's artifacts leave this computer; `retired` when one artifact is deleted or
// unshared. A picture still being taken for an older state is neither kept nor shown.
let generation = 0
const retired = new Map<string, number>()

// One change at a time, so an old save can never touch what a later save or removal did.
let changes: Promise<void> = Promise.resolve()
function inOrder(change: () => Promise<void>): Promise<void> {
  const done = changes.then(change)
  changes = done.catch(() => {})
  return done
}

const cacheDirectory = (userDataPath: string): string => join(userDataPath, 'artifact-previews')
const digest = (value: string): string =>
  createHash('sha256').update(value).digest('hex').slice(0, 32)
const fileName = (slug: string, updatedAt: string): string =>
  `${digest(slug)}-${digest(updatedAt)}.jpg`

/** Changes whenever pictures of this artifact taken so far must no longer be used. */
export const artifactPreviewState = (slug: string): string =>
  `${generation}.${retired.get(slug) ?? 0}`

export async function readArtifactPreviewPicture(
  userDataPath: string,
  slug: string,
  updatedAt: string
): Promise<Buffer | null> {
  await changes
  try {
    return await readFile(join(cacheDirectory(userDataPath), fileName(slug, updatedAt)))
  } catch {
    return null
  }
}

async function dropVersions(directory: string, slug: string): Promise<void> {
  const names = await readdir(directory).catch(() => [])
  const prefix = `${digest(slug)}-`
  await Promise.all(
    names
      .filter((name) => name.startsWith(prefix))
      .map((name) => rm(join(directory, name), { force: true }).catch(() => {}))
  )
}

/** The artifact was deleted or unshared: drops its pictures, also one still being taken. */
export function removeArtifactPreviewPicture(userDataPath: string, slug: string): Promise<void> {
  retired.set(slug, (retired.get(slug) ?? 0) + 1)
  return inOrder(() => dropVersions(cacheDirectory(userDataPath), slug))
}

export function saveArtifactPreviewPicture(
  userDataPath: string,
  { slug, updatedAt }: { slug: string; updatedAt: string },
  picture: Buffer,
  takenIn: string
): Promise<void> {
  return inOrder(async () => {
    if (takenIn !== artifactPreviewState(slug)) {
      return
    }
    const directory = cacheDirectory(userDataPath)
    await dropVersions(directory, slug)
    await mkdir(directory, { recursive: true, mode: 0o700 })
    // A removal or sign-out during this write waits its turn and then deletes the file.
    await writeFile(join(directory, fileName(slug, updatedAt)), picture, { mode: 0o600 })
    await dropOldest(directory)
  })
}

async function dropOldest(directory: string): Promise<void> {
  const names = await readdir(directory)
  if (names.length <= MAX_PICTURES) {
    return
  }
  const aged = await Promise.all(
    names.map(async (name) => ({
      name,
      at: await stat(join(directory, name)).then(
        (file) => file.mtimeMs,
        () => 0
      )
    }))
  )
  aged.sort((left, right) => left.at - right.at)
  await Promise.all(
    aged
      .slice(0, names.length - MAX_PICTURES)
      .map(({ name }) => rm(join(directory, name), { force: true }))
  )
}

/** Signing out or switching accounts leaves no pictures of the old account's artifacts behind. */
export function clearArtifactPreviewPictures(userDataPath: string): Promise<void> {
  generation += 1
  // Only a cache: a locked file must not stop a sign-out.
  return inOrder(() =>
    rm(cacheDirectory(userDataPath), { recursive: true, force: true }).catch(() => {})
  )
}
