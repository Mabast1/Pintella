import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import { runAfterFirstWindowShown } from '../../../startup/main-window/first-window-deferral'

/** OctoTEK: goes on watching folders once the first window is up; loads nothing when there are none. */
export function startKnowledgeWatchLater(fallbackMs: number): void {
  runAfterFirstWindowShown(() => {
    if (!existsSync(join(app.getPath('userData'), 'octotek-knowledge-watch', 'folders.json'))) {
      return
    }
    void import('./desktop-knowledge-watch')
      .then(({ startKnowledgeWatch }) => startKnowledgeWatch())
      .catch((error: unknown) => console.warn('[octotek-knowledge] watching not started', error))
  }, fallbackMs)
}
