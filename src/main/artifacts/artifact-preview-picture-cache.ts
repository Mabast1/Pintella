import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const MAX_PICTURES = 300

// Bumped when the account's artifacts leave this computer, so a picture still being taken is not kept.
let generation = 0
let clearing: Promise<void> = Promise.resolve()

const cacheDirectory = (userDataPath: string): string => join(userDataPath, 'artifact-previews')
const digest = (value: string): string =>
  createHash('sha256').update(value).digest('hex').slice(0, 32)
const fileName = (slug: string, updatedAt: string): string =>
  `${digest(slug)}-${digest(updatedAt)}.jpg`

export const artifactPreviewGeneration = (): number => generation

export async function readArtifactPreviewPicture(
  userDataPath: string,
  slug: string,
  updatedAt: string
): Promise<Buffer | null> {
  await clearing
  try {
    return await readFile(join(cacheDirectory(userDataPath), fileName(slug, updatedAt)))
  } catch {
    return null
  }
}

/** Drops every kept version of one artifact's picture. */
export async function removeArtifactPreviewPicture(
  userDataPath: string,
  slug: string
): Promise<void> {
  const directory = cacheDirectory(userDataPath)
  const names = await readdir(directory).catch(() => [])
  const prefix = `${digest(slug)}-`
  await Promise.all(
    names
      .filter((name) => name.startsWith(prefix))
      .map((name) => rm(join(directory, name), { force: true }).catch(() => {}))
  )
}

export async function saveArtifactPreviewPicture(
  userDataPath: string,
  { slug, updatedAt }: { slug: string; updatedAt: string },
  picture: Buffer,
  startedIn: number
): Promise<void> {
  await clearing
  await removeArtifactPreviewPicture(userDataPath, slug)
  if (startedIn !== generation) {
    return
  }
  const directory = cacheDirectory(userDataPath)
  await mkdir(directory, { recursive: true, mode: 0o700 })
  await writeFile(join(directory, fileName(slug, updatedAt)), picture, { mode: 0o600 })
  if (startedIn !== generation) {
    await clearArtifactPreviewPictures(userDataPath)
    return
  }
  await dropOldest(directory)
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
  clearing = clearing.then(() =>
    // Only a cache: a locked file must not stop a sign-out.
    rm(cacheDirectory(userDataPath), { recursive: true, force: true }).catch(() => {})
  )
  return clearing
}
