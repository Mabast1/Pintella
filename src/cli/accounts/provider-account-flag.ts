import {
  isAccountProvider,
  type BotProviderAccountPick
} from '#shared/bots/settings/bot-provider-account'
import { getRequiredStringFlag } from '../arguments/flags'
import type { HandlerContext } from '../dispatch/dispatch'
import { RuntimeClientError } from '../runtime/connection/types'
import { findBotAccountId } from './account-selection'

/** `--account` for what runs on `agent`: null follows its computer, undefined when it wasn't passed. */
export async function readAccountPick(
  ctx: HandlerContext,
  agent: string,
  users: 'bots' | 'chats' | 'automations'
): Promise<BotProviderAccountPick | null | undefined> {
  if (!ctx.flags.has('account')) {
    return undefined
  }
  const query = getRequiredStringFlag(ctx.flags, 'account').trim()
  if (query.toLowerCase() === 'default') {
    return null
  }
  if (!isAccountProvider(agent)) {
    throw new RuntimeClientError(
      'invalid_argument',
      `--account is only for ${users} on claude or codex; this one runs on ${agent}.`
    )
  }
  return { provider: agent, accountId: await findBotAccountId(ctx, agent, query) }
}
