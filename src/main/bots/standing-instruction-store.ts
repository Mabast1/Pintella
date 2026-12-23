// Every standing instruction on this host, in one file beside the profile. An instruction is a
// permission, so a file this app can't read gives none, and is left as it is for one that can.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { isDefinitiveAbsence } from '../../shared/errors/definitive-filesystem-absence'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import {
  STANDING_LIMITS,
  type StandingInstruction,
  StandingInstructionSchema
} from '../../shared/bots/standing-instruction'
import { writeFileAtomically } from '../filesystem/atomic-file-publication'

export function standingInstructionStoreFile(userDataPath: string): string {
  return join(userDataPath, 'bot-standing-instructions.json')
}

const FileSchema = lazyZodSchema(() =>
  z.object({
    /** The owner's one switch that stops every instruction at once. */
    paused: z.boolean().default(false),
    instructions: z.array(StandingInstructionSchema)
  })
)
type StandingFile = z.infer<typeof FileSchema>

export const STANDING_UNREADABLE =
  "The standing instructions on this computer can't be read, so none of them run. Update the app."

export class StandingInstructionStore {
  private loaded: StandingFile | 'unreadable' | null = null

  /** The path resolves on first use: the runtime is built before the profile directory is known. */
  constructor(
    private readonly path: () => string,
    private readonly onChange: () => void
  ) {}

  private file(): StandingFile | 'unreadable' {
    if (!this.loaded) {
      try {
        this.loaded = FileSchema.parse(JSON.parse(readFileSync(this.path(), 'utf8')))
      } catch (error) {
        if (isDefinitiveAbsence(error)) {
          this.loaded = { paused: false, instructions: [] }
        } else {
          console.warn('[bots] standing instructions unreadable; none will run', error)
          this.loaded = 'unreadable'
        }
      }
    }
    return this.loaded
  }

  private save(next: StandingFile): void {
    // Checked before it is written, so a bad change never makes the whole file unreadable.
    const checked = FileSchema.parse(next)
    writeFileAtomically(this.path(), JSON.stringify(checked), { mode: 0o600 })
    this.loaded = checked
    this.onChange()
  }

  private writable(): StandingFile {
    const file = this.file()
    if (file === 'unreadable') {
      throw new Error(STANDING_UNREADABLE)
    }
    return file
  }

  readable(): boolean {
    return this.file() !== 'unreadable'
  }

  paused(): boolean {
    const file = this.file()
    return file === 'unreadable' || file.paused
  }

  setPaused(paused: boolean): void {
    this.save({ ...this.writable(), paused })
  }

  all(): readonly StandingInstruction[] {
    const file = this.file()
    return file === 'unreadable' ? [] : file.instructions
  }

  list(botId: string): StandingInstruction[] {
    return this.all().filter((entry) => entry.botId === botId)
  }

  get(id: string): StandingInstruction | null {
    return this.all().find((entry) => entry.id === id) ?? null
  }

  add(instruction: StandingInstruction): void {
    const file = this.writable()
    if (file.instructions.some((entry) => entry.id === instruction.id)) {
      throw new Error('That standing instruction exists already.')
    }
    if (this.list(instruction.botId).length >= STANDING_LIMITS.perBot) {
      throw new Error(`A colleague can have ${STANDING_LIMITS.perBot} standing instructions.`)
    }
    this.save({ ...file, instructions: [...file.instructions, instruction] })
  }

  /** Null when it is gone or changed since `revision`; the caller reads it again. */
  update(
    id: string,
    revision: number,
    change: (instruction: StandingInstruction) => StandingInstruction
  ): StandingInstruction | null {
    return this.replace(id, revision, (entry) => ({
      ...change(entry),
      id: entry.id,
      botId: entry.botId,
      revision: entry.revision + 1
    }))
  }

  /** One of the first actions went well. The terms are the same, so running work goes on. */
  trialActionDone(id: string, revision: number): void {
    this.replace(id, revision, (entry) => ({
      ...entry,
      trialLeft: Math.max(0, entry.trialLeft - 1)
    }))
  }

  /** The automation that watches for it, kept outside the owner's terms. */
  linkAutomation(id: string, automationId: string | null): void {
    const entry = this.get(id)
    if (entry) {
      this.replace(id, entry.revision, (current) => ({ ...current, automationId }))
    }
  }

  private replace(
    id: string,
    revision: number,
    change: (instruction: StandingInstruction) => StandingInstruction
  ): StandingInstruction | null {
    const current = this.get(id)
    if (!current || current.revision !== revision) {
      return null
    }
    const next = change(current)
    const file = this.writable()
    this.save({
      ...file,
      instructions: file.instructions.map((entry) => (entry.id === id ? next : entry))
    })
    return this.get(id)
  }

  remove(id: string): void {
    const file = this.writable()
    this.save({ ...file, instructions: file.instructions.filter((entry) => entry.id !== id) })
  }
}
