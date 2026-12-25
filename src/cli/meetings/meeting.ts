// Pintella: `meeting` commands: colleagues in calls, for people and colleagues.
import {
  MEETING_VOICES,
  type MeetingDetail,
  type MeetingFollowUp,
  type MeetingSummary
} from '../../shared/octotek/meetings'
import type { ColleagueMeetingSettingsView } from '../../shared/rpc-contract/meetings/meetings-rpc'
import {
  getOptionalPositiveIntegerFlag,
  getOptionalStringFlag,
  getOptionalStringFlagAllowingEmpty,
  getRepeatedStringFlag,
  getRequiredStringFlag
} from '../arguments/flags'
import { callBots, findBot, type BotsListResult } from '../bots/bot'
import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { ask, botParam } from './meeting-cli-calls'
import {
  QUOTED_CALL_NOTE,
  formatFollowUp,
  formatMeeting,
  formatMeetingList,
  formatMeetingSettings,
  formatTranscript,
  meetingPhase
} from './meeting-format'

const PHASES = ['live', 'upcoming', 'past']
const SPEAKING: Record<string, 'addressed' | 'off'> = { 'when-named': 'addressed', never: 'off' }

async function botNames(ctx: HandlerContext): Promise<Map<string, string>> {
  const { result } = await callBots<BotsListResult>(ctx.client, 'bots.list')
  return new Map(result.bots.map((bot) => [bot.id, bot.name]))
}

const meetingId = (ctx: HandlerContext) => ({
  meetingId: getRequiredStringFlag(ctx.flags, 'meeting')
})

async function printOne(ctx: HandlerContext, method: string, params: object, done: string) {
  const response = await ask<MeetingSummary>(ctx, method, params)
  const bots = ctx.json ? new Map<string, string>() : await botNames(ctx)
  printResult(response, ctx.json, (meeting) => `${done}\n${formatMeetingList([meeting], bots)}`)
}

function voiceIdOf(voice: string): string | null {
  if (voice === 'default') {
    return null
  }
  const known = MEETING_VOICES.find((entry) => entry.key === voice || entry.id === voice)
  if (!known) {
    throw new RuntimeClientError(
      'invalid_argument',
      `No voice named ${voice}. \`meeting voices\` lists them.`
    )
  }
  return known.id
}

export const MEETING_HANDLERS: Record<string, CommandHandler> = {
  'meeting list': async (ctx) => {
    const state = getOptionalStringFlag(ctx.flags, 'state')
    if (state && !PHASES.includes(state)) {
      throw new RuntimeClientError('invalid_argument', `--state takes ${PHASES.join(', ')}`)
    }
    const limit = getOptionalPositiveIntegerFlag(ctx.flags, 'limit') ?? 20
    const response = await ask<MeetingSummary[]>(ctx, 'meetings.list', await botParam(ctx))
    const matching = response.result.filter((entry) => !state || meetingPhase(entry) === state)
    const shown = matching.slice(0, limit)
    const bots = ctx.json ? new Map<string, string>() : await botNames(ctx)
    printResult(
      { ...response, result: { note: QUOTED_CALL_NOTE, total: matching.length, meetings: shown } },
      ctx.json,
      ({ total, meetings }) =>
        [
          formatMeetingList(meetings, bots),
          ...(total > meetings.length
            ? [`${total - meetings.length} more; raise --limit to see them.`]
            : [])
        ].join('\n')
    )
  },
  'meeting get': async (ctx) => {
    const response = await ask<MeetingDetail>(ctx, 'meetings.get', meetingId(ctx))
    const bots = ctx.json ? new Map<string, string>() : await botNames(ctx)
    if (ctx.json) {
      const { transcript: _transcript, ...meeting } = response.result
      printResult({ ...response, result: { note: QUOTED_CALL_NOTE, ...meeting } }, true, () => '')
      return
    }
    printResult(response, false, (meeting) => formatMeeting(meeting, bots))
  },
  'meeting transcript': async (ctx) => {
    const last = getOptionalPositiveIntegerFlag(ctx.flags, 'last')
    const response = await ask<MeetingDetail>(ctx, 'meetings.get', meetingId(ctx))
    const lines = last ? response.result.transcript.slice(-last) : response.result.transcript
    printResult(
      { ...response, result: { note: QUOTED_CALL_NOTE, state: response.result.state, lines } },
      ctx.json,
      (value) => formatTranscript(value.lines)
    )
  },
  'meeting join': async (ctx) => {
    const url = getRequiredStringFlag(ctx.flags, 'link')
    const title = getOptionalStringFlag(ctx.flags, 'title')
    const botIds: string[] = []
    for (const selector of getRepeatedStringFlag(ctx.flags, 'bot')) {
      botIds.push((await findBot(ctx.client, selector)).id)
    }
    await printOne(
      ctx,
      'meetings.join',
      { botIds, url, ...(title ? { title } : {}) },
      'On the way to the call. `meeting get <meetingId>` shows when it is in.'
    )
  },
  'meeting leave': async (ctx) =>
    printOne(ctx, 'meetings.leave', { ...meetingId(ctx), ...(await botParam(ctx)) }, 'Leaving.'),
  'meeting approve': async (ctx) => printOne(ctx, 'meetings.approve', meetingId(ctx), 'Approved.'),
  'meeting decline': async (ctx) => printOne(ctx, 'meetings.decline', meetingId(ctx), 'Declined.'),
  'meeting follow-up': async (ctx) => {
    const fresh = ctx.flags.get('fresh') === true
    printResult(
      await ask<MeetingFollowUp>(ctx, 'meetings.followUp', { ...meetingId(ctx), fresh }),
      ctx.json,
      formatFollowUp
    )
  },
  'meeting settings': async (ctx) => {
    printResult(
      await ask<ColleagueMeetingSettingsView>(ctx, 'meetings.settings', await botParam(ctx)),
      ctx.json,
      formatMeetingSettings
    )
  },
  'meeting set': async (ctx) => {
    const voice = getOptionalStringFlag(ctx.flags, 'voice')
    const speaking = getOptionalStringFlag(ctx.flags, 'speaking')
    const joinMessage = getOptionalStringFlagAllowingEmpty(ctx.flags, 'join-message')
    if (voice === undefined && speaking === undefined && joinMessage === undefined) {
      throw new RuntimeClientError(
        'invalid_argument',
        'Nothing to change. Pass --voice, --speaking or --join-message.'
      )
    }
    if (speaking !== undefined && !SPEAKING[speaking]) {
      throw new RuntimeClientError('invalid_argument', '--speaking takes when-named or never')
    }
    const response = await ask<ColleagueMeetingSettingsView>(ctx, 'meetings.configure', {
      ...(await botParam(ctx)),
      ...(voice === undefined ? {} : { voiceId: voiceIdOf(voice) }),
      ...(speaking === undefined ? {} : { speaking: SPEAKING[speaking] }),
      ...(joinMessage === undefined ? {} : { joinMessage })
    })
    printResult(response, ctx.json, (view) => `Saved.\n${formatMeetingSettings(view)}`)
  },
  'meeting voices': async ({ json }) => {
    const voices = MEETING_VOICES.map((voice) => voice.key)
    if (json) {
      console.log(JSON.stringify({ ok: true, result: { voices } }, null, 2))
      return
    }
    console.log(voices.join('\n'))
  }
}
