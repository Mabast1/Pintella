// Pintella™ meetings: colleagues joining Zoom, Google Meet and Microsoft Teams calls. The shapes the
// meetings service (octotek-cloud/meetings) sends, and what the app's Meetings tab reads over IPC.

import type { StageLiveState } from './meeting-demos'

export const OCTOTEK_MEETINGS_EVENT_CHANNEL = 'octotekMeetings:event'
export const OCTOTEK_MEETINGS_IPC_CHANNELS = [
  'octotekMeetings:status',
  'octotekMeetings:detail',
  'octotekMeetings:join',
  'octotekMeetings:leave',
  'octotekMeetings:claimOwner',
  'octotekMeetings:approve',
  'octotekMeetings:decline',
  'octotekMeetings:remove',
  'octotekMeetings:saveColleague',
  'octotekMeetings:previewVoice',
  'octotekMeetings:setCharacter',
  'octotekMeetings:followUp',
  'octotekMeetings:removeAll',
  'octotekMeetings:openMail',
  'octotekMeetings:watch',
  'octotekMeetings:browsers',
  'octotekMeetings:connectBrowser',
  'octotekMeetings:removeBrowser',
  'octotekMeetings:preferBrowser',
  'octotekMeetings:appBrowser',
  'octotekMeetings:demoPlans',
  'octotekMeetings:saveDemoPlan',
  'octotekMeetings:removeDemoPlan',
  'octotekMeetings:stage',
  'octotekMeetings:stageControl',
  'octotekMeetings:startDemo',
  'octotekMeetings:rehearse',
  'octotekMeetings:openStagePreview'
] as const

export type MeetingPlatform = 'zoom' | 'google_meet' | 'microsoft_teams'
export type InvitePolicy = 'me' | 'my_domain' | 'anyone'

export function isInvitePolicy(value: unknown): value is InvitePolicy {
  return value === 'me' || value === 'my_domain' || value === 'anyone'
}

export type MeetingState =
  | 'needs_approval'
  | 'scheduled'
  | 'joining'
  | 'waiting_room'
  | 'in_call'
  | 'writing_notes'
  | 'ready'
  | 'failed'
  | 'cancelled'

export type AttendanceState =
  | 'scheduled'
  | 'joining'
  | 'waiting_room'
  | 'in_call'
  | 'left'
  | 'failed'
  | 'cancelled'

export type MeetingPerson = { email: string; name?: string }

export type MeetingAttendance = {
  botId: string
  state: AttendanceState
  detail?: string
  primary: boolean
  joinedAt?: number
  leftAt?: number
}

export type MeetingNotes = {
  summary: string
  decisions: string[]
  actionItems: { task: string; owner: string; due: string }[]
  openQuestions: string[]
  highlights: { at: string; text: string }[]
}

export type TranscriptLine = {
  seq: number
  speaker: string
  speakerId: string
  start: number
  end: number
  text: string
}

export type MeetingSummary = {
  id: string
  title: string
  platform: MeetingPlatform
  url: string
  start: number
  durationMs?: number
  source: 'link' | 'invite'
  invite?: { from: string }
  organizer?: MeetingPerson
  attendees: MeetingPerson[]
  colleagues: MeetingAttendance[]
  state: MeetingState
  problem?: string
  people: string[]
  /** The names in this call the owner said are them. */
  ownerSpeakers?: string[]
  transcriptLines: number
  hasNotes?: boolean
  createdAt: number
  updatedAt: number
  endedAt?: number
}

/** What a colleague noticed so far in a running call. */
export type MeetingNoticed = {
  decisions: string[]
  actionItems: { task: string; owner: string }[]
  openQuestions: string[]
  at: number
}

/** A follow-up email the owner edits and sends themselves. */
export type MeetingFollowUp = { subject: string; body: string; to: string[]; at: number }

/** A mailto: link for a follow-up the owner sends from their own mail app. */
export function followUpMailto(draft: Pick<MeetingFollowUp, 'to' | 'subject' | 'body'>): string {
  const query = `subject=${encodeURIComponent(draft.subject)}&body=${encodeURIComponent(draft.body)}`
  return `mailto:${draft.to.map(encodeURIComponent).join(',')}?${query}`
}

export type MeetingDetail = MeetingSummary & {
  notes?: MeetingNotes
  transcript: TranscriptLine[]
  /** What each colleague looked up about the call as it joined. */
  briefs?: { botId: string; text: string }[]
  noticed?: MeetingNoticed
}

/** 'addressed' answers out loud when spoken to by name; 'off' only listens and takes notes. */
export type SpeakingMode = 'addressed' | 'off'

export function isSpeakingMode(value: unknown): value is SpeakingMode {
  return value === 'addressed' || value === 'off'
}

/** Whose questions a colleague answers out loud: only its owner's, or anyone's in the call. */
export type AnswersMode = 'owner' | 'anyone'

export function isAnswersMode(value: unknown): value is AnswersMode {
  return value === 'owner' || value === 'anyone'
}

/** The voices a colleague can speak with; the meetings service lists the same ids. */
export const MEETING_VOICES = [
  { id: 'XrExE9yKIg1WjnnlVkGX', key: 'friendly_us_f' },
  { id: 'cjVigY5qzO86Huf0OWal', key: 'friendly_us_m' },
  { id: 'FGY2WhTYpPnrIDTdsKH5', key: 'upbeat_us_f' },
  { id: 'bIHbv24MWmeRgasZH58o', key: 'easygoing_us_m' },
  { id: 'cgSgspJ2msm6clMCkdW9', key: 'expressive_us_f' },
  { id: 'iP95p4xoKVk53GoZ742B', key: 'casual_us_m' },
  { id: 'EXAVITQu4vr4xnSDxMaL', key: 'soft_us_f' },
  { id: 'TX3LPaxmHKxFdv7VOQHJ', key: 'clear_us_m' },
  { id: 'pFZP5JQG7iQjIQuC4Bku', key: 'warm_uk_f' },
  { id: 'JBFqnCBsd6RMkjVDRZzb', key: 'warm_uk_m' },
  { id: 'Xb7hH8MSUJpSbSDYk0k2', key: 'confident_uk_f' },
  { id: 'IKne3meq5aSn9XLyUdCD', key: 'natural_au_m' }
] as const

export type MeetingVoiceKey = (typeof MEETING_VOICES)[number]['key']

export function isMeetingVoiceId(value: unknown): value is string {
  return MEETING_VOICES.some((voice) => voice.id === value)
}

/** The voice a colleague has until its owner picks one: the service makes the same pick. */
export function defaultMeetingVoice(botId: string): string {
  let hash = 2166136261
  for (let index = 0; index < botId.length; index++) {
    hash = Math.imul(hash ^ botId.charCodeAt(index), 16777619)
  }
  return MEETING_VOICES[(hash >>> 0) % MEETING_VOICES.length]!.id
}

/** What a colleague's Meetings tab shows. */
export type ColleagueMeetingsStatus =
  | { available: false; reason: 'signed-out' | 'unavailable' | 'offline' | 'unsupported' }
  | {
      available: true
      address: string
      invitePolicy: InvitePolicy
      joinMessage: string
      /** Its chosen voice; null lets the service pick one that stays the same every call. */
      voiceId: string | null
      speaking: SpeakingMode
      answers: AnswersMode
      meetings: MeetingSummary[]
    }

export type MeetingsActionResult<T = MeetingSummary> =
  | { ok: true; value: T }
  | { ok: false; error: string }

/** A live update for one meeting, as the meetings service sends it. */
export type MeetingLiveEvent = { meetingId: string } & (
  | { type: 'meeting'; meeting: MeetingSummary }
  | { type: 'line'; line: TranscriptLine; replace: boolean }
  | { type: 'partial'; speaker: string; text: string }
  | { type: 'speaking'; speaker: string; speaking: boolean }
  | { type: 'people'; people: string[] }
  | { type: 'voice'; botId: string; state: 'thinking' | 'checking' | 'speaking' | 'idle' }
  | { type: 'hush'; botId: string }
  | { type: 'noticed'; noticed: MeetingNoticed }
  | { type: 'stage'; botId: string; stage: StageLiveState }
)

const ACTIVE: ReadonlySet<MeetingState> = new Set(['joining', 'waiting_room', 'in_call'])
const PAST: ReadonlySet<MeetingState> = new Set(['writing_notes', 'ready', 'failed', 'cancelled'])

export function isLiveMeeting(state: MeetingState): boolean {
  return ACTIVE.has(state)
}

export function isPastMeeting(state: MeetingState): boolean {
  return PAST.has(state)
}

/** A colleague's own part in a meeting. */
export function attendanceOf(
  meeting: Pick<MeetingSummary, 'colleagues'>,
  botId: string
): MeetingAttendance | undefined {
  return meeting.colleagues.find((entry) => entry.botId === botId)
}

/** The live transcript after an update: a new line, or the last one grown. */
export function applyTranscriptLine(
  lines: readonly TranscriptLine[],
  line: TranscriptLine
): TranscriptLine[] {
  const index = lines.findIndex((entry) => entry.seq === line.seq)
  if (index !== -1) {
    return [...lines.slice(0, index), line, ...lines.slice(index + 1)]
  }
  return [...lines, line].sort((a, b) => a.seq - b.seq)
}

export function transcriptClock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds))
  const hours = Math.floor(whole / 3600)
  const minutes = Math.floor((whole % 3600) / 60)
  const secs = String(whole % 60).padStart(2, '0')
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${secs}` : `${minutes}:${secs}`
}

/** Notes as Markdown, as a colleague keeps them in its memory folder. */
export function meetingNotesMarkdown(meeting: MeetingDetail, when: string): string {
  const notes = meeting.notes
  const lines = [`# ${meeting.title}`, '', `${when}`]
  if (meeting.people.length > 0) {
    lines.push('', `People: ${meeting.people.join(', ')}`)
  }
  if (!notes) {
    return `${lines.join('\n')}\n`
  }
  lines.push('', '## Summary', '', notes.summary)
  const list = (title: string, items: string[]) => {
    if (items.length > 0) {
      lines.push('', `## ${title}`, '', ...items.map((item) => `- ${item}`))
    }
  }
  list('Decisions', notes.decisions)
  list(
    'Action items',
    notes.actionItems.map((item) =>
      [item.task, item.owner && `(${item.owner})`, item.due && `due ${item.due}`]
        .filter(Boolean)
        .join(' ')
    )
  )
  list('Open questions', notes.openQuestions)
  list(
    'Highlights',
    notes.highlights.map((item) => `${item.at} ${item.text}`)
  )
  return `${lines.join('\n')}\n`
}

export function meetingTranscriptMarkdown(meeting: MeetingDetail): string {
  const body = meeting.transcript
    .map((line) => `[${transcriptClock(line.start)}] ${line.speaker}: ${line.text}`)
    .join('\n')
  return `# ${meeting.title}: transcript\n\n${body}\n`
}

/** A short, safe file name for a meeting's notes: 2026-12-17-design-review. */
export function meetingFileStem(
  meeting: Pick<MeetingSummary, 'title' | 'start'>,
  zone?: string
): string {
  const day = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(meeting.start)
  const slug =
    meeting.title
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48)
      .replace(/-+$/g, '') || 'meeting'
  return `${day}-${slug}`
}
