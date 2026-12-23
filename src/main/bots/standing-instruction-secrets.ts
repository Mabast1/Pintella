// API keys the owner typed on a standing instruction's card, sealed by the computer's own key store.
// The instruction keeps only a reference, and no run, chat or log ever sees the key.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import {
  sealProjectSecretString,
  unsealProjectSecretString,
  writePrivateSecretStoreFile
} from '../credentials/project-secrets/project-secret-sealing'

const Sealed = lazyZodSchema(() => z.record(z.string(), z.string()))

export const standingInstructionSecretsFile = (userDataPath: string): string =>
  join(userDataPath, 'bot-standing-instruction-keys.json')

export class StandingInstructionSecrets {
  private writing: Promise<unknown> = Promise.resolve()

  constructor(private readonly path: () => string) {}

  /** Saves a key under the reference its instruction names it by. */
  async save(ref: string, value: string): Promise<void> {
    const sealed = await sealProjectSecretString(value)
    await this.change((keys) => ({ ...keys, [ref]: sealed }))
  }

  async read(ref: string): Promise<string | null> {
    const keys = await this.all()
    return Object.hasOwn(keys, ref) ? unsealProjectSecretString(keys[ref]) : null
  }

  /** Which of these have a key. */
  async has(refs: readonly string[]): Promise<ReadonlySet<string>> {
    const keys = await this.all()
    return new Set(refs.filter((ref) => Object.hasOwn(keys, ref)))
  }

  /** Lets go of every key no instruction names any more. */
  async keepOnly(refs: ReadonlySet<string>): Promise<void> {
    const extra = Object.keys(await this.all()).some((ref) => !refs.has(ref))
    if (extra) {
      await this.change((keys) =>
        Object.fromEntries(Object.entries(keys).filter(([ref]) => refs.has(ref)))
      )
    }
  }

  private async all(): Promise<Record<string, string>> {
    try {
      return Sealed.parse(JSON.parse(await readFile(this.path(), 'utf8')))
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
        return {}
      }
      throw error
    }
  }

  private change(next: (keys: Record<string, string>) => Record<string, string>): Promise<void> {
    const change = this.writing
      .catch(() => {})
      .then(async () =>
        writePrivateSecretStoreFile(this.path(), JSON.stringify(next(await this.all())))
      )
    this.writing = change
    return change
  }
}
