// OctoTEK: the octopus style sheet, copied into a run's folder: the agent CLI is another process and
// can't read inside app.asar.
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { AvatarImageAgent } from '../../shared/avatar-generation/avatar-generation-contract'

const REFERENCE_FILE = 'octotek-octopi-reference.png'

/** The copy's path, or null when the reference can't be read (the prompt then works from text alone). */
async function copyAvatarStyleReference(source: string, cwd: string): Promise<string | null> {
  try {
    const target = join(cwd, REFERENCE_FILE)
    await writeFile(target, await readFile(source))
    return target
  } catch (error) {
    console.error('[avatar-generation] Style reference unavailable:', error)
    return null
  }
}

export type AvatarRunPromptInput = {
  agent: AvatarImageAgent
  /** A function hears whether the style reference made it into the run. */
  prompt: string | ((hasReference: boolean) => string)
  /** Style reference image; only Codex takes image attachments headlessly. */
  referenceImage?: string | null
}

/** The run's prompt and, for Codex, the reference copied into its folder. */
export async function avatarRunPrompt(
  input: AvatarRunPromptInput,
  cwd: string
): Promise<{ prompt: string; reference: string | null }> {
  const reference =
    input.agent === 'codex' && input.referenceImage
      ? await copyAvatarStyleReference(input.referenceImage, cwd)
      : null
  const prompt = typeof input.prompt === 'string' ? input.prompt : input.prompt(reference !== null)
  return { prompt, reference }
}

export type AvatarRunInput = {
  env: NodeJS.ProcessEnv | undefined
  signal: AbortSignal
} & AvatarRunPromptInput

/** Codex's arguments with the octopus family attached as a style reference for the image tool. */
export function withStyleReference(args: string[], reference: string | null): string[] {
  return reference && args[0] === 'exec' ? ['exec', '--image', reference, ...args.slice(1)] : args
}
