import { access } from 'node:fs/promises'
import { join } from 'node:path'
import { app } from 'electron'
import { runAfterFirstWindowShown } from '../../../startup/main-window/first-window-deferral'

async function startWhenUsed(): Promise<void> {
  const list = join(app.getPath('userData'), 'octotek-knowledge-watch', 'folders.json')
  const used = await access(list).then(
    () => true,
    () => false
  )
  if (used) {
    await (await import('./desktop-knowledge-watch')).startKnowledgeWatch()
  }
}

/** OctoTEK: goes on watching folders once the first window is up; loads nothing when there are none. */
export function startKnowledgeWatchLater(fallbackMs: number): void {
  runAfterFirstWindowShown(() => {
    startWhenUsed().catch((error: unknown) =>
      console.warn('[octotek-knowledge] watching not started', error)
    )
  }, fallbackMs)
}
