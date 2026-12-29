// Pintella™ meetings on this computer: tells the meetings service who each colleague is (name, role,
// picture, SOUL.md), sends them to calls, relays the live transcript to open windows, and files each
// meeting's notes into the colleague's memory folder once they are written.
import { app } from 'electron'
import { OCTOTEK_LOGIN_ACTIVE } from '../../../shared/branding/cloud-sign-in'
import type {
  ColleagueMeetingsStatus,
  MeetingDetail,
  MeetingFollowUp,
  MeetingsActionResult,
  MeetingSummary
} from '../../../shared/octotek/meetings'
import { MeetingsRequestError } from './meetings-client'
import {
  cloudColleagues,
  failure,
  listMeetings,
  localBot,
  meetings,
  signedInAccount
} from './meetings-session'
import { pushColleague, type ColleagueMeetingSettings } from './meetings-colleague-profile'
export { setColleagueCharacter } from './meetings-colleague-profile'
import { sweepNotesSoon } from './meetings-notes'
import { keepMeetingsLive, setMeetingsWatched } from './meetings-live'
import { mainProcessState as state } from '../../startup/main-process-state'

// ---- what the app asks -------------------------------------------------------------------------

export async function colleagueMeetingsStatus(botId: string): Promise<ColleagueMeetingsStatus> {
  if (!OCTOTEK_LOGIN_ACTIVE) {
    return { available: false, reason: 'unsupported' }
  }
  if (!(await signedInAccount())) {
    return { available: false, reason: 'signed-out' }
  }
  const bot = localBot(botId)
  if (!bot) {
    return { available: false, reason: 'unsupported' }
  }
  try {
    const current = (await cloudColleagues()).find((entry) => entry.botId === botId)
    const colleague = await pushColleague(bot, undefined, current)
    void keepMeetingsLive()
    const list = await listMeetings()
    sweepNotesSoon(list)
    return {
      available: true,
      address: colleague.address,
      invitePolicy: colleague.invitePolicy,
      joinMessage: colleague.joinMessage ?? '',
      voiceId: colleague.voiceId ?? null,
      speaking: colleague.speaking ?? 'addressed',
      answers: colleague.answers ?? 'owner',
      meetings: list.filter((meeting) => meeting.colleagues.some((entry) => entry.botId === botId))
    }
  } catch (error) {
    if (error instanceof MeetingsRequestError && error.status === 401) {
      return { available: false, reason: 'signed-out' }
    }
    if (error instanceof MeetingsRequestError && error.status === null) {
      return { available: false, reason: 'offline' }
    }
    console.warn('[pintella-meetings] status failed', error)
    return { available: false, reason: 'unavailable' }
  }
}

export async function meetingDetail(id: string): Promise<MeetingsActionResult<MeetingDetail>> {
  try {
    return {
      ok: true,
      value: await meetings().call<MeetingDetail>('GET', `/v1/meetings/${encodeURIComponent(id)}`)
    }
  } catch (error) {
    return failure(error)
  }
}

export async function joinMeeting(input: {
  botIds: string[]
  url: string
  title?: string
}): Promise<MeetingsActionResult> {
  try {
    const current = await cloudColleagues()
    for (const botId of input.botIds) {
      const bot = localBot(botId)
      if (bot) {
        await pushColleague(
          bot,
          undefined,
          current.find((entry) => entry.botId === botId)
        )
      }
    }
    const meeting = await meetings().call<MeetingSummary>('POST', '/v1/meetings', {
      url: input.url,
      botIds: input.botIds,
      ...(input.title ? { title: input.title } : {})
    })
    return { ok: true, value: meeting }
  } catch (error) {
    return failure(error)
  }
}

async function meetingAction(
  id: string,
  action: 'leave' | 'approve' | 'decline' | 'me',
  body?: unknown
): Promise<MeetingsActionResult> {
  try {
    return {
      ok: true,
      value: await meetings().call<MeetingSummary>(
        'POST',
        `/v1/meetings/${encodeURIComponent(id)}/${action}`,
        body ?? {}
      )
    }
  } catch (error) {
    return failure(error)
  }
}

export const leaveMeeting = (id: string, botId?: string) =>
  meetingAction(id, 'leave', botId ? { botId } : {})
/** The owner says a name in the call is them (or isn't), so their colleagues answer them. */
export const claimOwner = (id: string, speaker: string, mine: boolean) =>
  meetingAction(id, 'me', { speaker, mine })
export const approveMeeting = (id: string) => meetingAction(id, 'approve')
export const declineMeeting = (id: string) => meetingAction(id, 'decline')

export async function removeMeeting(id: string): Promise<MeetingsActionResult<true>> {
  try {
    await meetings().call('DELETE', `/v1/meetings/${encodeURIComponent(id)}`)
    return { ok: true, value: true }
  } catch (error) {
    return failure(error)
  }
}

/** Drafts (or returns the kept draft of) a follow-up email from the meeting's notes. */
export async function meetingFollowUp(
  id: string,
  fresh: boolean,
  when: string
): Promise<MeetingsActionResult<MeetingFollowUp>> {
  try {
    return {
      ok: true,
      value: await meetings().call<MeetingFollowUp>(
        'POST',
        `/v1/meetings/${encodeURIComponent(id)}/follow-up`,
        { fresh, when }
      )
    }
  } catch (error) {
    return failure(error)
  }
}

/** Deletes every meeting, transcript and note of this account in the cloud. */
export async function removeAllMeetings(): Promise<MeetingsActionResult<number>> {
  try {
    const answer = await meetings().call<{ removed: number }>('DELETE', '/v1/meetings')
    return { ok: true, value: answer.removed }
  } catch (error) {
    return failure(error)
  }
}

export async function saveColleagueMeetingSettings(
  botId: string,
  settings: ColleagueMeetingSettings
): Promise<ColleagueMeetingsStatus> {
  const bot = localBot(botId)
  if (bot) {
    try {
      const current = (await cloudColleagues()).find((entry) => entry.botId === botId)
      await pushColleague(bot, settings, current)
    } catch (error) {
      console.warn('[pintella-meetings] save settings failed', error)
    }
  }
  return colleagueMeetingsStatus(botId)
}

/** A colleague introducing itself in a voice, as base64 MP3, so its owner can hear it first. */
export async function previewVoice(
  voiceId: string,
  name: string
): Promise<MeetingsActionResult<string>> {
  try {
    const query = new URLSearchParams({ name })
    return {
      ok: true,
      value: await meetings().audio(
        `/v1/meetings/voices/${encodeURIComponent(voiceId)}/preview?${query.toString()}`
      )
    }
  } catch (error) {
    return failure(error)
  }
}

/** A window opened (true) or closed (false) a Meetings tab. */
export function watchMeetings(on: boolean): void {
  setMeetingsWatched(on)
}

/** On focus: file notes from meetings that ended while no Meetings tab was open, and keep the live
 *  socket for lookups while a colleague may be in a call. */
export function sweepMeetingNotes(): void {
  void signedInAccount().then(
    (account) => {
      if (account) {
        sweepNotesSoon()
      }
      void keepMeetingsLive()
    },
    () => undefined
  )
}

let started = false

/** Once, after startup settles: a colleague may be in a call before any window is focused. */
export function startMeetingsInBackground(): void {
  if (started) {
    return
  }
  started = true
  app.on('browser-window-focus', () => sweepMeetingNotes())
  const timer = setTimeout(() => {
    void keepMeetingsLive().catch(() => undefined)
    // A colleague made or synced here while the app runs reaches its calls' lookups right away.
    // Bot writes come in bursts: one check after they settle.
    let settle: ReturnType<typeof setTimeout> | null = null
    state.core.runtime?.parts.bots.onBotsWritten(() => {
      if (settle) {
        clearTimeout(settle)
      }
      settle = setTimeout(() => void keepMeetingsLive().catch(() => undefined), 2_000)
      settle.unref?.()
    })
  }, 15_000)
  timer.unref?.()
}
