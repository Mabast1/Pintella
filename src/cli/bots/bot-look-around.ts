import type { CommandHandler } from '../dispatch/dispatch'
import {
  getOptionalStringFlag,
  getPresentStringFlag,
  getRequiredStringFlag
} from '../arguments/flags'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { callerChat } from '../automations/automation-caller-chat'
import { callBots, findBot } from './bot-client'

/** `--on` / `--off` style pairs; both at once is a mistake, not a choice. */
function choice(
  flags: Map<string, string | boolean>,
  yes: string,
  no: string
): boolean | undefined {
  const on = flags.get(yes) === true
  const off = flags.get(no) === true
  if (on && off) {
    throw new RuntimeClientError('invalid_argument', `Use --${yes} or --${no}, not both`)
  }
  return on ? true : off ? false : undefined
}

/** `--hours 8-20`: when reviews may start and stop, on the 24-hour clock. */
function reviewHours(value: string | undefined): { fromHour: number; toHour: number } | undefined {
  if (value === undefined) {
    return undefined
  }
  const [, from, to] = /^(\d{1,2})-(\d{1,2})$/.exec(value.trim()) ?? []
  const fromHour = Number(from)
  // An overnight window may end at midnight written either way.
  const toHour = Number(to) || 24
  if (from === undefined || to === undefined || fromHour > 23 || toHour > 24) {
    throw new RuntimeClientError(
      'invalid_argument',
      'Use --hours <from>-<to> on the 24-hour clock, such as 8-20'
    )
  }
  return { fromHour, toHour }
}

export const BOT_LOOK_AROUND_HANDLERS: Record<string, CommandHandler> = {
  'bot suggest': async ({ flags, client, json }) => {
    const link = getOptionalStringFlag(flags, 'link')
    const kind = getOptionalStringFlag(flags, 'kind')
    const confidence = getOptionalStringFlag(flags, 'confidence')
    const proof = getOptionalStringFlag(flags, 'proof')
    const result = await callBots<'bots.suggest', Record<string, unknown>>(client, 'bots.suggest', {
      ...callerChat(),
      title: getRequiredStringFlag(flags, 'title'),
      why: getRequiredStringFlag(flags, 'why'),
      ask: getRequiredStringFlag(flags, 'ask'),
      ...(link ? { link } : {}),
      ...(kind ? { kind } : {}),
      ...(confidence ? { confidence } : {}),
      ...(proof ? { proof } : {})
    })
    printResult(result, json, (value) => `Suggested: ${value.suggestion.title}`)
  },
  'bot brief': async ({ flags, client, json }) => {
    const result = await callBots<'bots.brief.set', Record<string, unknown>>(
      client,
      'bots.brief.set',
      {
        ...callerChat(),
        text: getRequiredStringFlag(flags, 'text')
      }
    )
    printResult(result, json, () => 'Brief saved.')
  },
  'bot insight close': async ({ flags, client, json }) => {
    const result = await callBots<'bots.insight.close', Record<string, unknown>>(
      client,
      'bots.insight.close',
      {
        ...callerChat(),
        title: getRequiredStringFlag(flags, 'title')
      }
    )
    printResult(result, json, () => 'Insight closed.')
  },
  'bot review full': async ({ client, json }) => {
    const result = await callBots<'bots.review.full', Record<string, unknown>>(
      client,
      'bots.review.full',
      callerChat()
    )
    printResult(result, json, () => 'A full review follows.')
  },
  'bot look-around set': async ({ flags, client, json }) => {
    const selector = getPresentStringFlag(flags, 'bot')
    const botId = selector ? (await findBot(client, selector)).id : undefined
    const every = getOptionalStringFlag(flags, 'every')
    const focus = flags.get('focus')
    const on = choice(flags, 'on', 'off')
    const weekdaysOnly = choice(flags, 'weekdays-only', 'every-day')
    const result = await callBots<'bots.lookAround.set', Record<string, unknown>>(
      client,
      'bots.lookAround.set',
      {
        ...callerChat(),
        ...(botId ? { botId } : {}),
        ...(on !== undefined ? { on } : {}),
        ...(every ? { every } : {}),
        ...(weekdaysOnly !== undefined ? { weekdaysOnly } : {}),
        // An empty --focus clears it.
        ...(typeof focus === 'string' ? { focus } : focus === true ? { focus: '' } : {})
      }
    )
    printResult(result, json, (value) => value.change)
  },
  'bot always-on set': async ({ flags, client, json }) => {
    const selector = getPresentStringFlag(flags, 'bot')
    const on = choice(flags, 'on', 'off')
    const everyDay = choice(flags, 'every-day', 'weekdays-only')
    const hours = reviewHours(getOptionalStringFlag(flags, 'hours'))
    if (on === undefined && everyDay === undefined && !hours) {
      throw new RuntimeClientError(
        'invalid_argument',
        'Say what to change: --on, --off, --weekdays-only, --every-day or --hours <from>-<to>'
      )
    }
    const botId = selector ? (await findBot(client, selector)).id : undefined
    const result = await callBots<'bots.alwaysOn.set', Record<string, unknown>>(
      client,
      'bots.alwaysOn.set',
      {
        ...callerChat(),
        ...(botId ? { botId } : {}),
        ...(on !== undefined ? { on } : {}),
        ...(everyDay !== undefined ? { days: everyDay ? 'every-day' : 'weekdays' } : {}),
        ...hours
      }
    )
    printResult(result, json, (value) => value.change)
  }
}
