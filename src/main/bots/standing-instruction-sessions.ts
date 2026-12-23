// The sessions that are standing instruction runs. They hold text strangers wrote, so they get no
// tools, now or when a restart or the owner opens them again; the list is only ever added to.
import { appendFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDefinitiveAbsence } from '../../shared/errors/definitive-filesystem-absence'

export function standingInstructionSessionsFile(userDataPath: string): string {
  return join(userDataPath, 'bot-standing-instructions-sessions.txt')
}

export class StandingInstructionSessions {
  private bots: Map<string, string> | null = null

  constructor(private readonly path: () => string) {}

  private all(): Map<string, string> {
    if (!this.bots) {
      let text = ''
      try {
        text = readFileSync(this.path(), 'utf8')
      } catch (error) {
        if (!isDefinitiveAbsence(error)) {
          throw error
        }
      }
      this.bots = new Map(
        text
          .split('\n')
          .map((line) => line.split(' '))
          .flatMap(([sessionId, botId]): [string, string][] =>
            sessionId && botId ? [[sessionId, botId]] : []
          )
      )
    }
    return this.bots
  }

  /** Written before the session exists, so its first launch already gets no tools. */
  begin(sessionId: string, botId: string): void {
    const bots = this.all()
    appendFileSync(this.path(), `\n${sessionId} ${botId}\n`, { mode: 0o600 })
    bots.set(sessionId, botId)
  }

  botOf(sessionId: string): string | null {
    return this.all().get(sessionId) ?? null
  }
}
