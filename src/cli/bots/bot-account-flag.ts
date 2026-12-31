import {
  isAccountProvider,
  type BotProviderAccountPick
} from '#shared/bots/settings/bot-provider-account'
import { findBotAccountId } from '../accounts/account-selection'
import { getRequiredStringFlag } from '../arguments/flags'
import type { HandlerContext } from '../dispatch/dispatch'
import { RuntimeClientError } from '../runtime/connection/types'

/** `--account` for a bot on `agent`: null follows its computer, undefined when it wasn't passed. */
export async function readAccountPick(
  ctx: HandlerContext,
  agent: string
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
      `--account is only for bots on claude or codex; this one runs on ${agent}.`
    )
  }
  return { provider: agent, accountId: await findBotAccountId(ctx, agent, query) }
}
