// The standing instructions colleagues proposed and their owners haven't answered, in one file
// beside the profile. Nothing here gives permission; losing it only means asking again.
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  type StandingProposal,
  StandingProposalSchema
} from '../../shared/bots/standing-instruction-proposal'
import { isDefinitiveAbsence } from '../../shared/errors/definitive-filesystem-absence'
import { writeFileAtomically } from '../filesystem/atomic-file-publication'

const KEPT = 200

export const standingProposalsFile = (userDataPath: string): string =>
  join(userDataPath, 'bot-standing-proposals.json')

export class StandingInstructionProposals {
  private loaded: StandingProposal[] | null = null

  constructor(
    private readonly path: () => string,
    private readonly onChange: () => void
  ) {}

  private all(): StandingProposal[] {
    if (!this.loaded) {
      let saved: unknown = []
      try {
        saved = JSON.parse(readFileSync(this.path(), 'utf8'))
      } catch (error) {
        if (!isDefinitiveAbsence(error)) {
          console.warn('[bots] proposed standing instructions unreadable', error)
        }
      }
      this.loaded = (Array.isArray(saved) ? saved : []).flatMap(
        (entry) => StandingProposalSchema.safeParse(entry).data ?? []
      )
    }
    return this.loaded
  }

  private save(next: StandingProposal[]): void {
    const kept = next.slice(-KEPT)
    writeFileAtomically(this.path(), JSON.stringify(kept), { mode: 0o600 })
    this.loaded = kept
    this.onChange()
  }

  get(id: string): StandingProposal | null {
    return this.all().find((entry) => entry.id === id) ?? null
  }

  /** A newer card for the same thing closes the older one, so only one can be confirmed. */
  add(input: Omit<StandingProposal, 'id' | 'status'>): StandingProposal {
    const proposal: StandingProposal = { ...input, id: randomUUID(), status: 'open' }
    const same = (entry: StandingProposal) =>
      entry.status === 'open' &&
      entry.botId === input.botId &&
      (input.changes
        ? entry.changes === input.changes
        : !entry.changes && entry.terms.name === input.terms.name)
    this.save([
      ...this.all().map((entry) =>
        same(entry) ? { ...entry, status: 'replaced' as const } : entry
      ),
      proposal
    ])
    return proposal
  }

  close(id: string, status: 'confirmed' | 'declined', instructionId?: string): void {
    this.save(
      this.all().map((entry) =>
        entry.id === id ? { ...entry, status, ...(instructionId ? { instructionId } : {}) } : entry
      )
    )
  }
}
