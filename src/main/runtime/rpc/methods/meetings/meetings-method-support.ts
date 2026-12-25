// Pintella: what every meetings.* method shares: the owner gate, which colleague and which call.
import {
  isLiveMeeting,
  type MeetingSummary,
  type MeetingsActionResult
} from '../../../../../shared/octotek/meetings'
import { rehearsalMeetingId } from '../../../../../shared/octotek/meeting-demos'
import {
  MEETINGS_NAME_COLLEAGUE,
  MEETINGS_NO_LIVE_CALL,
  MEETINGS_OWNER_ONLY,
  MEETINGS_SEVERAL_LIVE_CALLS
} from '../../../../../shared/rpc-contract/meetings/meetings-rpc'
import { botOfToken } from '../../../../bots/access/bot-of-caller'
import {
  meetingsForRpc,
  type MeetingsForRpc as Meetings
} from '../../../../octotek/meetings/meetings-rpc-slot'
import type { RpcContext } from '../../core'

type Caller = { botToken?: string }

export const fail = (error: string): { ok: false; error: string } => ({ ok: false, error })

export const method = { permission: 'workspace', share: 'not-shared' } as const

export async function forOwner<T>(
  params: Caller,
  context: RpcContext,
  run: (meetings: Meetings) => Promise<MeetingsActionResult<T>>
): Promise<MeetingsActionResult<T>> {
  // The same check as organization knowledge: calls act with the signed-in owner's account.
  const { knowledgeCallerWorksForOwner } = await import('../knowledge/knowledge-owner-gate')
  if (!(await knowledgeCallerWorksForOwner(params, context))) {
    return fail(MEETINGS_OWNER_ONLY)
  }
  const meetings = await meetingsForRpc()
  return meetings ? run(meetings) : fail('not_available')
}

/** The named colleague, or the one calling. */
export function colleagueOf(
  params: Caller & { botId?: string },
  context: RpcContext
): string | null {
  if (params.botId) {
    return params.botId
  }
  const caller = botOfToken(context.runtime, params.botToken, context.pairedDeviceId)
  return caller.kind === 'bot' ? caller.bot.id : null
}

export async function forColleague<T>(
  params: Caller & { botId?: string },
  context: RpcContext,
  run: (meetings: Meetings, botId: string) => Promise<MeetingsActionResult<T>>
): Promise<MeetingsActionResult<T>> {
  return forOwner(params, context, async (meetings) => {
    const botId = colleagueOf(params, context)
    return botId ? run(meetings, botId) : fail(MEETINGS_NAME_COLLEAGUE)
  })
}

/** The one call a colleague is in right now; a refusal when that is not exactly one. */
export function onlyLiveCall(
  meetings: readonly Pick<MeetingSummary, 'id' | 'state' | 'colleagues'>[],
  botId: string
): MeetingsActionResult<string> {
  const live = meetings.filter(
    (meeting) =>
      isLiveMeeting(meeting.state) &&
      meeting.colleagues.some((entry) => entry.botId === botId && entry.state === 'in_call')
  )
  return live.length === 1
    ? { ok: true, value: live[0]!.id }
    : fail(live.length === 0 ? MEETINGS_NO_LIVE_CALL : MEETINGS_SEVERAL_LIVE_CALLS)
}

/** Runs on a colleague's Stage: a named call's, its rehearsal's, or the one call it is in. */
export async function forStage<T>(
  params: Caller & { botId?: string; meetingId?: string; rehearsal?: boolean },
  context: RpcContext,
  run: (meetings: Meetings, meetingId: string, botId: string) => Promise<MeetingsActionResult<T>>
): Promise<MeetingsActionResult<T>> {
  return forColleague(params, context, async (meetings, botId) => {
    if (params.rehearsal) {
      return run(meetings, rehearsalMeetingId(botId), botId)
    }
    if (params.meetingId) {
      return run(meetings, params.meetingId, botId)
    }
    try {
      const call = onlyLiveCall(await meetings.listMeetings(), botId)
      return call.ok ? await run(meetings, call.value, botId) : call
    } catch (error) {
      return meetings.failure(error)
    }
  })
}
