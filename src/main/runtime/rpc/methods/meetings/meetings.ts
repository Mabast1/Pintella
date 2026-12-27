// Pintella: meetings.* for the CLI: colleagues' calls and live demos as the signed-in owner has them.
// Who may invite a colleague, whose questions it answers, pairing a browser and deleting stay with
// people in the app.
import type { MeetingsActionResult } from '../../../../../shared/octotek/meetings'
import {
  planToInput,
  type DemoPlan,
  type DemoPlanInput
} from '../../../../../shared/octotek/meeting-demos'
import {
  MeetingsCallerParams,
  MeetingsColleagueParams,
  MeetingsConfigureParams,
  MeetingsFollowUpParams,
  MeetingsItemParams,
  MeetingsJoinParams,
  MeetingsLeaveParams,
  MeetingsListParams,
  MeetingsPreferBrowserParams,
  MeetingsRehearseParams,
  MeetingsSaveDemoParams,
  MeetingsStageControlParams,
  MeetingsStageParams,
  MeetingsStartDemoParams
} from '../../../../../shared/rpc-contract/meetings/meetings-params'
import {
  MEETINGS_DEMO_EXISTS,
  MEETINGS_NAME_COLLEAGUE,
  MEETINGS_NOT_SAVED,
  type ColleagueMeetingSettingsView
} from '../../../../../shared/rpc-contract/meetings/meetings-rpc'
import type { MeetingsForRpc } from '../../../../octotek/meetings/meetings-rpc-slot'
import { defineMethod } from '../../core'
import {
  colleagueOf,
  fail,
  forColleague,
  forOwner,
  forStage,
  method
} from './meetings-method-support'

const EMPTY_DEMO: DemoPlanInput = {
  title: '',
  summary: '',
  url: '',
  allow: [],
  opening: { title: '', subtitle: '' },
  talkingPoints: ''
}

const UNAVAILABLE = {
  'signed-out': 'signed_out',
  offline: 'offline',
  unsupported: 'unknown_colleague',
  unavailable: 'unavailable'
} as const

function settingsView(
  meetings: MeetingsForRpc,
  botId: string,
  status: Awaited<ReturnType<MeetingsForRpc['colleagueMeetingsStatus']>>
): MeetingsActionResult<ColleagueMeetingSettingsView> {
  if (!status.available) {
    return fail(UNAVAILABLE[status.reason])
  }
  const { available: _available, meetings: _meetings, ...settings } = status
  return { ok: true, value: { botId, name: meetings.localBot(botId)?.name ?? botId, ...settings } }
}

function changedDemo(
  before: DemoPlan | undefined,
  {
    openingTitle,
    openingSubtitle,
    ...changes
  }: {
    openingTitle?: string
    openingSubtitle?: string
  } & Partial<Omit<DemoPlanInput, 'opening'>>
): DemoPlanInput {
  const input = before ? planToInput(before) : EMPTY_DEMO
  return {
    ...input,
    ...changes,
    opening: {
      title: openingTitle ?? input.opening.title,
      subtitle: openingSubtitle ?? input.opening.subtitle
    }
  }
}

export const MEETINGS_METHODS = [
  defineMethod({
    ...method,
    name: 'meetings.list',
    callers: { phone: 'refused', teammate: 'refused' },
    params: MeetingsListParams,
    handler: (params, context) =>
      forOwner(params, context, async (meetings) => {
        try {
          const list = await meetings.listMeetings()
          return {
            ok: true,
            value: params.botId
              ? list.filter((entry) => entry.colleagues.some(({ botId }) => botId === params.botId))
              : list
          }
        } catch (error) {
          return meetings.failure(error)
        }
      })
  }),
  defineMethod({
    ...method,
    name: 'meetings.get',
    callers: { phone: 'refused', teammate: 'refused' },
    params: MeetingsItemParams,
    handler: (params, context) =>
      forOwner(params, context, (meetings) => meetings.meetingDetail(params.meetingId))
  }),
  defineMethod({
    ...method,
    name: 'meetings.join',
    callers: { phone: 'refused', teammate: 'refused' },
    params: MeetingsJoinParams,
    handler: (params, context) =>
      forOwner(params, context, async (meetings) => {
        const own = colleagueOf(params, context)
        const botIds = params.botIds.length > 0 ? params.botIds : own ? [own] : []
        if (botIds.length === 0) {
          return fail(MEETINGS_NAME_COLLEAGUE)
        }
        return meetings.joinMeeting({
          botIds,
          url: params.url,
          ...(params.title ? { title: params.title } : {})
        })
      })
  }),
  defineMethod({
    ...method,
    name: 'meetings.leave',
    callers: { phone: 'refused', teammate: 'refused' },
    params: MeetingsLeaveParams,
    handler: (params, context) =>
      forOwner(params, context, (meetings) => meetings.leaveMeeting(params.meetingId, params.botId))
  }),
  defineMethod({
    ...method,
    name: 'meetings.approve',
    callers: { phone: 'refused', teammate: 'refused' },
    params: MeetingsItemParams,
    handler: (params, context) =>
      forOwner(params, context, (meetings) => meetings.approveMeeting(params.meetingId))
  }),
  defineMethod({
    ...method,
    name: 'meetings.decline',
    callers: { phone: 'refused', teammate: 'refused' },
    params: MeetingsItemParams,
    handler: (params, context) =>
      forOwner(params, context, (meetings) => meetings.declineMeeting(params.meetingId))
  }),
  defineMethod({
    ...method,
    name: 'meetings.followUp',
    callers: { phone: 'refused', teammate: 'refused' },
    params: MeetingsFollowUpParams,
    handler: (params, context) =>
      forOwner(params, context, async (meetings) => {
        const detail = await meetings.meetingDetail(params.meetingId)
        if (!detail.ok) {
          return detail
        }
        const when = new Date(detail.value.start).toLocaleDateString(undefined, {
          dateStyle: 'full'
        })
        return meetings.meetingFollowUp(params.meetingId, params.fresh === true, when)
      })
  }),
  defineMethod({
    ...method,
    name: 'meetings.settings',
    callers: { phone: 'refused', teammate: 'refused' },
    params: MeetingsColleagueParams,
    handler: (params, context) =>
      forColleague(params, context, async (meetings, botId) =>
        settingsView(meetings, botId, await meetings.colleagueMeetingsStatus(botId))
      )
  }),
  defineMethod({
    ...method,
    name: 'meetings.configure',
    callers: { phone: 'refused', teammate: 'refused' },
    params: MeetingsConfigureParams,
    handler: (params, context) =>
      forColleague(params, context, async (meetings, botId) => {
        const { joinMessage, voiceId, speaking } = params
        const saved = settingsView(
          meetings,
          botId,
          await meetings.saveColleagueMeetingSettings(botId, { joinMessage, voiceId, speaking })
        )
        // The save reports the settings it reads back, also when the write itself failed.
        const kept =
          !saved.ok ||
          ((joinMessage === undefined || saved.value.joinMessage === joinMessage) &&
            (voiceId === undefined || saved.value.voiceId === voiceId) &&
            (speaking === undefined || saved.value.speaking === speaking))
        return kept ? saved : fail(MEETINGS_NOT_SAVED)
      })
  }),
  defineMethod({
    ...method,
    name: 'meetings.browsers',
    callers: { phone: 'refused', teammate: 'refused' },
    params: MeetingsCallerParams,
    handler: (params, context) =>
      forOwner(params, context, (meetings) => meetings.connectedBrowsers())
  }),
  defineMethod({
    ...method,
    name: 'meetings.preferBrowser',
    callers: { phone: 'refused', teammate: 'refused' },
    params: MeetingsPreferBrowserParams,
    handler: (params, context) =>
      forOwner(params, context, (meetings) => meetings.preferBrowser(params.device))
  }),
  defineMethod({
    ...method,
    name: 'meetings.demos',
    callers: { phone: 'refused', teammate: 'refused' },
    params: MeetingsColleagueParams,
    handler: (params, context) =>
      forColleague(params, context, async (meetings, botId) => {
        // A colleague's first look introduces it to the service, as opening its Meetings tab does.
        const known = settingsView(meetings, botId, await meetings.colleagueMeetingsStatus(botId))
        return known.ok ? meetings.demoPlans(botId) : known
      })
  }),
  defineMethod({
    ...method,
    name: 'meetings.saveDemo',
    callers: { phone: 'refused', teammate: 'refused' },
    params: MeetingsSaveDemoParams,
    handler: (params, context) =>
      forColleague(params, context, async (meetings, botId) => {
        const known = settingsView(meetings, botId, await meetings.colleagueMeetingsStatus(botId))
        if (!known.ok) {
          return known
        }
        const plans = await meetings.demoPlans(botId)
        if (!plans.ok) {
          return plans
        }
        const before = plans.value.find((plan) => plan.id === params.planId)
        if (params.create && before) {
          return fail(MEETINGS_DEMO_EXISTS)
        }
        if (!params.create && !before) {
          return fail('no_such_demo')
        }
        return meetings.saveDemoPlan(botId, params.planId, changedDemo(before, params.changes))
      })
  }),
  defineMethod({
    ...method,
    name: 'meetings.stage',
    callers: { phone: 'refused', teammate: 'refused' },
    params: MeetingsStageParams,
    handler: (params, context) =>
      forStage(params, context, (meetings, meetingId, botId) =>
        meetings.stageView(meetingId, botId)
      )
  }),
  defineMethod({
    ...method,
    name: 'meetings.startDemo',
    callers: { phone: 'refused', teammate: 'refused' },
    params: MeetingsStartDemoParams,
    handler: (params, context) =>
      forStage(params, context, (meetings, meetingId, botId) =>
        meetings.startDemo(meetingId, botId, params.planId)
      )
  }),
  defineMethod({
    ...method,
    name: 'meetings.stageControl',
    callers: { phone: 'refused', teammate: 'refused' },
    params: MeetingsStageControlParams,
    handler: (params, context) =>
      forStage(params, context, (meetings, meetingId, botId) =>
        meetings.stageControl(meetingId, botId, params.action)
      )
  }),
  defineMethod({
    ...method,
    name: 'meetings.rehearse',
    callers: { phone: 'refused', teammate: 'refused' },
    params: MeetingsRehearseParams,
    handler: (params, context) =>
      forStage({ ...params, rehearsal: true }, context, (meetings, meetingId, botId) =>
        meetings.rehearse(meetingId, botId, params.question, params.fresh === true)
      )
  })
]
