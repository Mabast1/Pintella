// Pintella: `demo` commands: preparing, rehearsing and running a colleague's live demos.
import {
  demoPlanId,
  type ConnectedBrowser,
  type DemoPlan,
  type RehearsalTurn,
  type StageAction,
  type StageView
} from '../../shared/octotek/meeting-demos'
import { readTextOrFileFlag } from '../arguments/command-body-input'
import {
  getOptionalPositiveIntegerFlag,
  getOptionalStringFlag,
  getOptionalStringFlagAllowingEmpty,
  getRepeatedStringFlag,
  getRequiredStringFlag
} from '../arguments/flags'
import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { ask, botParam } from './meeting-cli-calls'
import {
  formatBrowsers,
  formatDemo,
  formatDemoList,
  formatRehearsal,
  formatStage
} from './meeting-format'

const PLAN_TEXT_FLAGS = {
  title: 'title',
  summary: 'summary',
  url: 'url',
  'opening-title': 'openingTitle',
  'opening-subtitle': 'openingSubtitle'
} as const

async function planChanges(ctx: HandlerContext): Promise<Record<string, unknown>> {
  const changes: Record<string, unknown> = {}
  for (const [flag, field] of Object.entries(PLAN_TEXT_FLAGS)) {
    const value = getOptionalStringFlagAllowingEmpty(ctx.flags, flag)
    if (value !== undefined) {
      changes[field] = value
    }
  }
  const allow = getRepeatedStringFlag(ctx.flags, 'allow')
  if (allow.length > 0) {
    changes.allow = allow
  }
  const talkingPoints = await readTextOrFileFlag(ctx.flags, ctx.cwd, 'talking-points', false)
  if (talkingPoints !== undefined) {
    changes.talkingPoints = talkingPoints
  }
  return changes
}

/** Which Stage a command is about; the host finds the one live call when neither flag names one. */
async function stageParams(ctx: HandlerContext) {
  const meetingId = getOptionalStringFlag(ctx.flags, 'meeting')
  const rehearsal = ctx.flags.get('rehearsal') === true
  if (meetingId && rehearsal) {
    throw new RuntimeClientError('invalid_argument', 'Use --meeting or --rehearsal, not both.')
  }
  return {
    ...(await botParam(ctx)),
    ...(meetingId ? { meetingId } : {}),
    ...(rehearsal ? { rehearsal: true } : {})
  }
}

const control =
  (action: (ctx: HandlerContext) => StageAction): CommandHandler =>
  async (ctx) => {
    const params = await stageParams(ctx)
    printResult(
      await ask<StageView>(ctx, 'meetings.stageControl', { ...params, action: action(ctx) }),
      ctx.json,
      (stage) => formatStage(stage, params.rehearsal === true)
    )
  }

const demoId = (ctx: HandlerContext) => ({ planId: getRequiredStringFlag(ctx.flags, 'demo') })

export const DEMO_HANDLERS: Record<string, CommandHandler> = {
  'demo list': async (ctx) => {
    printResult(
      await ask<DemoPlan[]>(ctx, 'meetings.demos', await botParam(ctx)),
      ctx.json,
      formatDemoList
    )
  },
  'demo show': async (ctx) => {
    const { planId } = demoId(ctx)
    const response = await ask<DemoPlan[]>(ctx, 'meetings.demos', await botParam(ctx))
    const plan = response.result.find((entry) => entry.id === planId)
    if (!plan) {
      throw new RuntimeClientError(
        'no_such_demo',
        `No demo ${planId}. \`demo list\` prints the ids of a bot's demos.`
      )
    }
    printResult({ ...response, result: plan }, ctx.json, formatDemo)
  },
  'demo create': async (ctx) => {
    const title = getRequiredStringFlag(ctx.flags, 'title')
    const response = await ask<DemoPlan>(ctx, 'meetings.saveDemo', {
      ...(await botParam(ctx)),
      planId: getOptionalStringFlag(ctx.flags, 'id') ?? demoPlanId(title),
      create: true,
      changes: await planChanges(ctx)
    })
    printResult(response, ctx.json, (plan) => `Prepared.\n${formatDemo(plan)}`)
  },
  'demo edit': async (ctx) => {
    const changes = await planChanges(ctx)
    if (Object.keys(changes).length === 0) {
      throw new RuntimeClientError(
        'invalid_argument',
        'Nothing to change. Pass what should change.'
      )
    }
    const response = await ask<DemoPlan>(ctx, 'meetings.saveDemo', {
      ...(await botParam(ctx)),
      ...demoId(ctx),
      changes
    })
    printResult(response, ctx.json, (plan) => `Saved.\n${formatDemo(plan)}`)
  },
  'demo rehearse': async (ctx) => {
    printResult(
      await ask<StageView>(ctx, 'meetings.startDemo', {
        ...(await botParam(ctx)),
        ...demoId(ctx),
        rehearsal: true
      }),
      ctx.json,
      (stage) => formatStage(stage, true)
    )
  },
  'demo ask': async (ctx) => {
    printResult(
      await ask<{ text: string; turns: RehearsalTurn[] }>(ctx, 'meetings.rehearse', {
        ...(await botParam(ctx)),
        question: getRequiredStringFlag(ctx.flags, 'question'),
        fresh: ctx.flags.get('fresh') === true
      }),
      ctx.json,
      formatRehearsal
    )
  },
  'demo start': async (ctx) => {
    printResult(
      await ask<StageView>(ctx, 'meetings.startDemo', {
        ...(await stageParams(ctx)),
        ...demoId(ctx)
      }),
      ctx.json,
      (stage) => formatStage(stage, false)
    )
  },
  'demo status': async (ctx) => {
    const params = await stageParams(ctx)
    printResult(await ask<StageView>(ctx, 'meetings.stage', params), ctx.json, (stage) =>
      formatStage(stage, params.rehearsal === true)
    )
  },
  'demo pause': control(() => ({ action: 'pause' })),
  'demo resume': control(() => ({ action: 'resume' })),
  'demo stop': control(() => ({ action: 'stop' })),
  'demo share': control(() => ({ action: 'share' })),
  'demo go': control((ctx) => {
    const part = getOptionalPositiveIntegerFlag(ctx.flags, 'part')
    if (!part) {
      throw new RuntimeClientError('invalid_argument', 'Name the part by its number, from 1.')
    }
    return { action: 'go', index: part - 1 }
  }),
  'demo browsers': async (ctx) => {
    printResult(await ask<ConnectedBrowser[]>(ctx, 'meetings.browsers'), ctx.json, formatBrowsers)
  },
  'demo use-browser': async (ctx) => {
    const browser = getRequiredStringFlag(ctx.flags, 'browser')
    printResult(
      await ask<true>(ctx, 'meetings.preferBrowser', {
        device: browser === 'auto' ? null : browser
      }),
      ctx.json,
      () => (browser === 'auto' ? 'Back to the default order.' : 'Demos start there first.')
    )
  }
}
