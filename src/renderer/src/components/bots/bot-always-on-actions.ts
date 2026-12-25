// Turning a bot's Always on on or off; turning it on starts its first review, so the owner sees
// what it does without waiting for the next scheduled hour.
import type { Bot } from '../../../../shared/bot-types'
import type { BotUpdateParams } from '../../../../shared/rpc-contract/bots-params'
import { lookNow } from './automations/bot-up-next-actions'

export async function setAlwaysOn(
  update: (updates: BotUpdateParams['updates']) => Promise<Bot | null>,
  on: boolean
): Promise<void> {
  const saved = await update({ alwaysOn: { on } })
  if (on && saved && saved.projectId && !saved.paused) {
    await lookNow(saved)
  }
}
