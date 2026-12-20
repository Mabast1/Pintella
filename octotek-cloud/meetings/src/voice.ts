// A colleague speaking in a call: it hears its name, waits for the speaker to finish, thinks, and
// answers out loud through its tile, one sentence at a time. Hard rules: it only talks when spoken
// to, one answer at a time, and it stops the moment someone else talks over it or calls its name.
// What it had left to say is kept, so "go on" picks up right where it was cut off.
import type { BrowseAnswer } from './browser-demos'
import { isOwnerSpeaker } from './owner'
import { transcriptText, type TranscriptLine } from './transcript'
import type { Kv } from './kv'
import type { AccountSettings, ColleagueProfile, LiveEvent, Meeting } from './types'
import {
  addressedTo,
  callsSomeone,
  isQuestion,
  afterOpeningName,
  commandOf,
  isResume,
  isStop,
  lastCommand,
  mentions,
  type Addressee,
  type Addressing
} from './voice-addressing'
import type { ReplyWriter, Speaker } from './voice-speech'
import { splitCues, withoutPartIds, type StageCue } from './stage-cues'
import { defaultVoiceFor } from './voices'

export type VoiceDeps = {
  now: () => number
  productName: string
  reply: ReplyWriter | null
  speak: Speaker | null
  meeting: (id: string) => Promise<Meeting | undefined>
  colleague: (botId: string) => Promise<ColleagueProfile | undefined>
  settings: () => Promise<AccountSettings | undefined>
  transcript: (meetingId: string) => Promise<TranscriptLine[]>
  addSpokenLine: (meetingId: string, botId: string, name: string, text: string) => Promise<void>
  leave: (meetingId: string, botId: string) => Promise<void>
  send: (meetingId: string, event: LiveEvent) => void
  /** The owner's computer that has this colleague, to run lookups with its own tools; null when none
   *  is connected. */
  desktop: (botId: string) => DesktopLookup | null
  /** Keeps the object awake for work that outlives the request that started it. */
  keepAlive: (work: Promise<unknown>) => void
  /** Lasting storage: the object can sleep between two lines of a call, which empties its memory. */
  store: Kv
  log: (message: string, detail?: unknown) => void
  /** Each colleague's Stage, the screen it shares; null when sharing is not set up. */
  stage?: StageHooks | null
}

export type StageHooks = {
  describe: (meetingId: string, botId: string) => Promise<string | null>
  show: (
    meetingId: string,
    botId: string,
    scenes: unknown,
    mode: 'replace' | 'append'
  ) => Promise<string>
  stop: (meetingId: string, botId: string) => Promise<void>
  cue: (meetingId: string, botId: string, cue: StageCue, at: number) => void
  caption: (meetingId: string, botId: string, text: string, at: number, ms: number) => void
  /** One step in the owner's browser tab; resolves with what the tab shows after. */
  browse?: (meetingId: string, botId: string, action: unknown) => Promise<BrowseAnswer>
  /** The demos its owner prepared, as a list for the colleague; null when there are none. */
  plans?: (botId: string) => Promise<string | null>
  /** Starts one of them on its Stage; resolves with what is on screen and the path to walk. */
  startDemo?: (meetingId: string, botId: string, id: string) => Promise<string>
}

/** How long a speaker must stay quiet before a colleague answers them. The transcript only
 *  arrives once the speech service heard them stop, so this is on top of that pause. */
export const ANSWER_AFTER_QUIET_MS = 600
/** A finished question needs less waiting: they are done asking. */
export const ANSWER_QUESTION_AFTER_MS = 250
/** After it is spoken to or answers, a colleague stays in the conversation this long: whatever
 *  is said next may be for it without its name, and it decides whether to answer. */
const ENGAGED_MS = 90_000
/** A browser step starts this long before the words leading up to it are done. */
const BROWSE_LEAD_MS = 400
/** A lookup still running this long gets a short word in the call, so nobody thinks it froze. */
const STILL_CHECKING_MS = 20_000
/** Words someone must say over a colleague before it stops talking. */
const BARGE_IN_WORDS = 3
/** Its owner comes first: this many words from them and it stops to listen. */
const OWNER_BARGE_IN_WORDS = 2
/** Talking over it makes the next thing that person says, this soon, its to answer or clarify. */
const CUT_IN_FOLLOW_MS = 15_000
/** A sentence cut this close to its end still counts as unheard, and is said again on resume. */
const HEARD_MARGIN_MS = 300
/** "Go on" waits at most this long for a silenced answer to finish being written. */
const MUTED_WAIT_MS = 8_000
/** How long an answer that was cut off can still be picked up again. */
const RESUME_WITHIN_MS = 5 * 60_000
/** Without its name, "go ahead" may be for a person: it only resumes when it was cut off just now. */
const RESUME_UNNAMED_WITHIN_MS = 90_000
const CONTEXT_LINES = 80
const LEAVE_AFTER_GOODBYE_MS = 4_500

export type LookupRequest = {
  meetingId: string
  botId: string
  request: string
  speaker: string
  /** The speaker reads as the colleague's owner, so the lookup may act for them. */
  asOwner: boolean
  title: string
  people: string[]
  /** The last stretch of the call, "Name: words" per line. */
  recent: string
  /** 'brief': getting ready as it joins, before anyone asks anything. */
  purpose?: 'brief'
}

type Engaged = { botId: string; speaker: string; until: number }

const engagedKey = (meetingId: string) => `voice-engaged:${meetingId}`
const briefKey = (meetingId: string, botId: string) => `voice-brief:${meetingId}:${botId}`
const interruptedKey = (meetingId: string) => `voice-interrupted:${meetingId}`

/** An answer someone talked over: what was heard, and what it still had to say. */
export type Interrupted = {
  botId: string
  speaker: string
  question: string
  heard: string[]
  /** The sentence it was in the middle of, then the ones it had not reached. */
  rest: string[]
  /** It finished writing the answer, so `rest` is all of it; otherwise it writes the rest anew. */
  complete: boolean
  at: number
}

/** What a colleague gathers as it joins, so the questions it is likely to get need no lookup. */
function briefRequest(ownerName: string, meeting: Meeting): string {
  return [
    `You just joined the call "${meeting.title}"${meeting.people.length ? ` with ${meeting.people.join(', ')}` : ''}. Before anyone asks you anything, get ready for what you are most likely to be asked.`,
    `Gather: ${ownerName}'s calendar for today and tomorrow (times, titles, who), what you know about the people in this call and the topic, and open items about it in your files, notes from past meetings and connected apps.`,
    'Reply with plain facts only, under 250 words. Skip anything you could not find.'
  ].join(' ')
}

export type DesktopLookup = (request: LookupRequest, signal: AbortSignal) => Promise<string>

/** Speech runs at about this many words a second; a sentence is heard for roughly that long. */
const WORDS_PER_SECOND = 2.4
/** The call hears it a little after it is sent: it counts as talking this much longer. */
const PLAYBACK_TAIL_MS = 1_500
const RECENT_LINES = 30

type Pending = {
  botId: string
  speaker: string
  text: string
  intent: Addressing['intent']
  /** Said without its name while it is in the conversation: it answers only if it was meant for it. */
  maybe: boolean
  /** Picking up an answer that was cut off, instead of answering `text`. */
  resume?: Interrupted
  timer: ReturnType<typeof setTimeout>
}

type Asked = Omit<Pending, 'timer'>

type Active = {
  botId: string
  name: string
  answer: string
  abort: AbortController
  /** Checking: waiting on a lookup, which talk in the room never cuts short. */
  phase: 'thinking' | 'checking' | 'speaking'
  /** When the audio sent so far should have finished playing. */
  audibleUntil: number
  /** It already looked something up: talk in the room no longer throws that work away. */
  looked: boolean
  /** Each sentence sent to the call and when it should be heard, to tell what got through. */
  timeline: { text: string; start: number; end: number }[]
  /** Talked over mid-answer: nothing more is voiced, but the answer is still written, to resume. */
  mutedAt?: number
  unsaid: string[]
  /** Settles once the answer is done, written out to the end or stopped. */
  done: Promise<void>
  settle: () => void
  asked: Pending
  /** Every sentence sent to the call, in order. */
  said: string[]
  /** All of it is written; it may still be playing in the call. */
  written: boolean
  /** Its end was handled: notes, the next answer, or what is left to say. */
  closed: boolean
}

type Room = {
  pending?: Pending
  active?: Active
  engaged?: Engaged
  /** Colleagues already getting ready for this call. */
  prepared: Set<string>
  /** Said to a colleague while it was still working on its last answer; answered right after it. */
  queued?: Asked
  /** What each person has said since they last paused, so a name and its question join up. */
  turns: Map<string, { text: string; at: number }>
  /** The colleagues last seen in the call, to hear their names in speech still coming in. */
  colleagues: Addressee[]
  /** The last answer someone talked over, until it is picked up again or goes stale. */
  interrupted?: Interrupted | null
  /** An answer silenced mid-way that is still being written; "go on" waits for it. */
  muted?: Active
  /** Whether each speaker is the owner, known from their finished lines. */
  owners: Map<string, boolean>
  /** Who last talked over a colleague, so what they say next goes to it. */
  cutIn?: { botId: string; speaker: string; at: number }
}

export class VoiceDirector {
  private readonly rooms = new Map<string, Room>()
  private answers = 0

  constructor(private readonly deps: VoiceDeps) {}

  private room(meetingId: string): Room {
    let room = this.rooms.get(meetingId)
    if (!room) {
      room = { turns: new Map(), prepared: new Set(), colleagues: [], owners: new Map() }
      this.rooms.set(meetingId, room)
    }
    return room
  }

  /** The colleagues in this call that may answer out loud. */
  private async speakers(meeting: Meeting): Promise<ColleagueProfile[]> {
    const found: ColleagueProfile[] = []
    for (const attendance of meeting.colleagues) {
      if (attendance.state !== 'in_call') {
        continue
      }
      const colleague = await this.deps.colleague(attendance.botId)
      if (colleague) {
        found.push(colleague)
      }
    }
    return found
  }

  private async isOwner(meeting: Meeting, speaker: string): Promise<boolean> {
    const settings = await this.deps.settings()
    return isOwnerSpeaker(speaker, {
      ownerName: settings?.ownerName,
      claimed: meeting.ownerSpeakers ?? [],
      remembered: settings?.ownerCallNames ?? [],
      people: meeting.people
    })
  }

  /** A colleague is in the call: it gathers what it will likely be asked, once per call. */
  async joined(meetingId: string, botId: string): Promise<void> {
    const room = this.room(meetingId)
    if (room.prepared.has(botId)) {
      return
    }
    room.prepared.add(botId)
    const [meeting, colleague, settings, done] = await Promise.all([
      this.deps.meeting(meetingId),
      this.deps.colleague(botId),
      this.deps.settings(),
      this.deps.store.get<{ text: string }>(briefKey(meetingId, botId))
    ])
    const desktop = this.deps.desktop(botId)
    if (!meeting || !colleague || colleague.speaking === 'off' || done || !desktop) {
      if (!desktop) {
        // No computer yet: try again when someone next speaks.
        room.prepared.delete(botId)
      }
      return
    }
    const ownerName = settings?.ownerName || 'your owner'
    this.deps.keepAlive(
      desktop(
        {
          meetingId,
          botId,
          request: briefRequest(ownerName, meeting),
          speaker: ownerName,
          asOwner: true,
          title: meeting.title,
          people: meeting.people,
          recent: '',
          purpose: 'brief'
        },
        new AbortController().signal
      )
        .then((text) =>
          text.trim()
            ? this.deps.store.put(briefKey(meetingId, botId), { text: text.slice(0, 6000) })
            : undefined
        )
        .catch((error) =>
          this.deps.log('brief failed', error instanceof Error ? error.message : error)
        )
    )
  }

  private engage(meetingId: string, room: Room, engaged: Engaged): void {
    room.engaged = engaged
    void this.deps.store.put(engagedKey(meetingId), engaged).catch(() => undefined)
  }

  /** A finished stretch of speech from a person in the call. */
  async heard(meetingId: string, speaker: string, text: string): Promise<void> {
    if (!this.deps.reply || !this.deps.speak) {
      return
    }
    const meeting = await this.deps.meeting(meetingId)
    if (!meeting || meeting.state !== 'in_call') {
      return
    }
    const room = this.room(meetingId)
    const now = this.deps.now()
    const previous = room.turns.get(speaker)
    const turn =
      previous && now - previous.at < 6_000 ? `${previous.text} ${text}`.slice(-600) : text
    room.turns.set(speaker, { text: turn, at: now })

    const colleagues = await this.speakers(meeting)
    room.colleagues = colleagues.map(({ botId, name }) => ({ botId, name }))
    for (const colleague of colleagues) {
      if (!room.prepared.has(colleague.botId)) {
        void this.joined(meetingId, colleague.botId)
      }
    }
    room.engaged ??= await this.deps.store.get<Engaged>(engagedKey(meetingId))
    const owner = await this.isOwner(meeting, speaker)
    room.owners.set(speaker, owner)
    // "Stop" while one of them talks: it stops at once, whoever says it, name or not.
    const talker = room.active
    if (talker && talker.phase !== 'checking' && (isStop(text) || isStop(afterOpeningName(text)))) {
      this.cutInBy(meetingId, room, talker, speaker)
      room.queued = undefined
      room.turns.delete(speaker)
      this.clearPending(room)
      return
    }
    // A name late in a line with a command after it: "can you stop talking, Bosco, continue".
    let addressing: Addressing | null =
      lastCommand(turn, colleagues) ?? addressedTo(turn, colleagues)
    let maybe = false
    const cutIn = room.cutIn
    if (
      !addressing &&
      cutIn?.speaker === speaker &&
      now - cutIn.at < CUT_IN_FOLLOW_MS &&
      colleagues.some((entry) => entry.botId === cutIn.botId)
    ) {
      // They talked over it to say this: it is for it. Its owner gets an answer or a short
      // question back; anyone else only if it was meant for it.
      addressing = {
        botId: cutIn.botId,
        intent: commandOf(text) ?? commandOf(afterOpeningName(text)) ?? 'ask'
      }
      maybe = !owner
    }
    if (!addressing && room.pending?.speaker === speaker) {
      addressing = { botId: room.pending.botId, intent: room.pending.intent }
      maybe = room.pending.maybe
    }
    const engaged = room.engaged
    if (
      !addressing &&
      engaged &&
      engaged.until > now &&
      colleagues.some((entry) => entry.botId === engaged.botId)
    ) {
      const command = commandOf(text)
      addressing = { botId: engaged.botId, intent: command ?? 'ask' }
      maybe = !command && !(engaged.speaker === speaker && isQuestion(text))
    }
    // One colleague in the call and a line that calls a name nobody here has: likely its name,
    // misheard. It answers only if the line was meant for it.
    if (
      !addressing &&
      colleagues.length === 1 &&
      callsSomeone(turn, [...meeting.people, ...colleagues.map((entry) => entry.name)])
    ) {
      const command = commandOf(afterOpeningName(turn))
      addressing = { botId: colleagues[0]!.botId, intent: command ?? 'ask' }
      maybe = !command
    }
    // "Go on" right after it was cut off, even when it isn't otherwise in the conversation.
    if (!addressing && isResume(text)) {
      const cut = await this.interruptedFor(meetingId, room, undefined, RESUME_UNNAMED_WITHIN_MS)
      if (cut && colleagues.some((entry) => entry.botId === cut.botId)) {
        addressing = { botId: cut.botId, intent: 'resume' }
      }
    }
    if (!addressing) {
      this.wait(meetingId)
      return
    }
    const addressedBot = addressing.botId
    const target = colleagues.find((entry) => entry.botId === addressedBot)
    if (addressing.intent === 'ask' && target?.speaking === 'off') {
      return
    }
    // Anyone may tell it to be quiet; only its owner gets answers, unless it answers anyone.
    if (addressing.intent !== 'quiet' && target?.answers !== 'anyone' && !owner) {
      room.turns.delete(speaker)
      this.wait(meetingId)
      return
    }
    if (addressing.intent === 'quiet') {
      this.hush(meetingId, addressing.botId)
      room.queued = undefined
      room.turns.delete(speaker)
      this.clearPending(room)
      return
    }
    if (addressing.intent === 'resume' || (maybe && isResume(text))) {
      const cut = await this.interruptedFor(
        meetingId,
        room,
        addressing.botId,
        maybe ? RESUME_UNNAMED_WITHIN_MS : RESUME_WITHIN_MS
      )
      if (cut) {
        room.interrupted = null
        void this.deps.store.delete(interruptedKey(meetingId)).catch(() => undefined)
        this.engage(meetingId, room, { botId: addressing.botId, speaker, until: now + ENGAGED_MS })
        room.turns.delete(speaker)
        this.queue(
          meetingId,
          {
            botId: addressing.botId,
            speaker,
            text: turn,
            intent: 'ask',
            maybe: false,
            resume: cut
          },
          0
        )
        return
      }
      // Nothing was cut off: an ordinary line, answered from the call so far.
      addressing = { ...addressing, intent: 'ask' }
    }
    if (!maybe) {
      this.engage(meetingId, room, { botId: addressing.botId, speaker, until: now + ENGAGED_MS })
    }
    const asked: Asked = {
      botId: addressing.botId,
      speaker,
      text: turn,
      intent: addressing.intent,
      maybe
    }
    // Still thinking or checking for this colleague: never cut that short, answer this next.
    const active = room.active
    if (
      active?.botId === addressing.botId &&
      active.phase !== 'speaking' &&
      addressing.intent === 'ask'
    ) {
      if (!maybe || !room.queued || room.queued.maybe) {
        room.queued = asked
      }
      room.turns.delete(speaker)
      return
    }
    this.queue(
      meetingId,
      asked,
      /[?]\s*$/.test(turn) ? ANSWER_QUESTION_AFTER_MS : ANSWER_AFTER_QUIET_MS
    )
  }

  private queue(meetingId: string, asked: Asked, delayMs: number): void {
    const room = this.room(meetingId)
    this.clearPending(room)
    room.pending = { ...asked, timer: setTimeout(() => this.fire(meetingId), delayMs) }
    this.deps.send(meetingId, { type: 'voice', botId: asked.botId, state: 'thinking' })
    this.deps.keepAlive(new Promise((resolve) => setTimeout(resolve, delayMs + 50)))
  }

  /** Someone is still talking: an answer waits, and one being said stops if they talk over it. */
  partial(meetingId: string, speaker: string, text: string): void {
    const room = this.rooms.get(meetingId)
    if (!room) {
      return
    }
    this.wait(meetingId)
    const active = room.active
    if (!active || !speaker) {
      return
    }
    const words = text.trim().split(/\s+/).filter(Boolean).length
    const talking =
      (active.phase === 'thinking' && !active.looked) ||
      (active.phase === 'speaking' && active.audibleUntil + PLAYBACK_TAIL_MS > this.deps.now())
    // Its name, or "stop", at once (even between its sentences); its owner after a couple of
    // words; anyone else after a few. It stops and listens.
    const speaking = active.phase === 'speaking'
    const owner = room.owners.get(speaker)
    if (
      (speaking && (mentions(text, active.name) || isStop(text))) ||
      (talking && words >= (owner ? OWNER_BARGE_IN_WORDS : BARGE_IN_WORDS))
    ) {
      this.cutInBy(meetingId, room, active, speaker)
      return
    }
    if (talking && owner === undefined && words >= OWNER_BARGE_IN_WORDS) {
      // Not heard from them yet: if they are its owner, it gives way.
      void this.deps
        .meeting(meetingId)
        .then((meeting) => (meeting ? this.isOwner(meeting, speaker) : false))
        .then((isOwner) => {
          room.owners.set(speaker, isOwner)
          if (isOwner && room.active === active) {
            this.cutInBy(meetingId, room, active, speaker)
          }
        })
        .catch(() => undefined)
    }
  }

  private cutInBy(meetingId: string, room: Room, active: Active, speaker: string): void {
    room.cutIn = { botId: active.botId, speaker, at: this.deps.now() }
    this.hush(meetingId, active.botId)
  }

  /** The call ended or the colleague left: nothing more is said. */
  forget(meetingId: string): void {
    const room = this.rooms.get(meetingId)
    if (room) {
      this.clearPending(room)
      room.active?.abort.abort()
      this.rooms.delete(meetingId)
    }
  }

  private wait(meetingId: string): void {
    const pending = this.rooms.get(meetingId)?.pending
    if (pending) {
      clearTimeout(pending.timer)
      pending.timer = setTimeout(() => this.fire(meetingId), ANSWER_AFTER_QUIET_MS)
    }
  }

  private clearPending(room: Room): void {
    if (room.pending) {
      clearTimeout(room.pending.timer)
      room.pending = undefined
    }
  }

  private hush(meetingId: string, botId: string): void {
    const room = this.rooms.get(meetingId)
    if (room?.active?.botId === botId) {
      this.cutOff(meetingId, room.active, room)
      room.active = undefined
    }
    this.deps.send(meetingId, { type: 'hush', botId })
    this.deps.send(meetingId, { type: 'voice', botId, state: 'idle' })
  }

  /** Stops an answer. Mid-sentence it goes silent but keeps writing, so it can pick up again;
   *  before it said anything there is nothing to keep. */
  private cutOff(meetingId: string, active: Active, room: Room): void {
    if (active.phase === 'speaking' && active.mutedAt === undefined) {
      active.mutedAt = this.deps.now()
      if (active.written) {
        // Fully written and still playing: what is left is known now.
        void this.closeCut(meetingId, room, active)
      } else {
        room.muted = active
      }
    } else {
      active.abort.abort()
    }
  }

  /** The answer this colleague (or, with no colleague named, any) was cut off in, still fresh. */
  private async interruptedFor(
    meetingId: string,
    room: Room,
    botId?: string,
    withinMs = RESUME_WITHIN_MS
  ): Promise<Interrupted | undefined> {
    const muted = room.muted
    if (muted) {
      let timer: ReturnType<typeof setTimeout> | undefined
      await Promise.race([
        muted.done,
        new Promise((resolve) => (timer = setTimeout(resolve, MUTED_WAIT_MS)))
      ])
      clearTimeout(timer)
    }
    if (room.interrupted === undefined) {
      room.interrupted = (await this.deps.store.get<Interrupted>(interruptedKey(meetingId))) ?? null
    }
    const cut = room.interrupted
    if (!cut || (botId && cut.botId !== botId) || this.deps.now() - cut.at > withinMs) {
      return undefined
    }
    return cut.rest.length > 0 || !cut.complete ? cut : undefined
  }

  private keepInterrupted(meetingId: string, room: Room, cut: Interrupted): void {
    room.interrupted = cut
    void this.deps.store.put(interruptedKey(meetingId), cut).catch(() => undefined)
  }

  private fire(meetingId: string): void {
    const room = this.rooms.get(meetingId)
    const pending = room?.pending
    if (!room || !pending) {
      return
    }
    room.pending = undefined
    room.turns.delete(pending.speaker)
    this.deps.keepAlive(
      this.answer(meetingId, pending).catch((error) => {
        this.deps.log('answer failed', error instanceof Error ? error.message : error)
        this.deps.send(meetingId, { type: 'voice', botId: pending.botId, state: 'idle' })
      })
    )
  }

  private async answer(meetingId: string, pending: Pending): Promise<void> {
    const room = this.room(meetingId)
    const colleague = await this.deps.colleague(pending.botId)
    const meeting = await this.deps.meeting(meetingId)
    if (!colleague || !meeting || meeting.state !== 'in_call') {
      return
    }
    if (pending.intent !== 'leave' && colleague.speaking === 'off') {
      this.deps.send(meetingId, { type: 'voice', botId: pending.botId, state: 'idle' })
      return
    }
    if (room.active) {
      if (room.active.phase === 'speaking') {
        this.deps.send(meetingId, { type: 'hush', botId: room.active.botId })
      }
      this.cutOff(meetingId, room.active, room)
    }
    const active: Active = {
      botId: pending.botId,
      name: colleague.name,
      answer: `a${++this.answers}`,
      abort: new AbortController(),
      phase: 'thinking',
      audibleUntil: 0,
      looked: false,
      timeline: [],
      unsaid: [],
      done: Promise.resolve(),
      settle: () => {},
      asked: pending,
      said: [],
      written: false,
      closed: false
    }
    active.done = new Promise((resolve) => (active.settle = resolve))
    room.active = active
    const voiceId = colleague.voiceId ?? defaultVoiceFor(colleague.botId)
    const said = active.said
    /** `aside`: a word while it keeps checking, which leaves it checking. */
    const startedAt = this.deps.now()
    let wroteAt = 0
    const say = async (sentence: string, aside = false): Promise<void> => {
      if (active.abort.signal.aborted) {
        return
      }
      if (active.mutedAt !== undefined) {
        if (!aside) {
          active.unsaid.push(sentence)
        }
        return
      }
      // Pointer cues are silent: they fire on the Stage as the words before them are heard.
      const split = splitCues(sentence)
      const cues = split.cues
      const spoken = withoutPartIds(split.text)
      const stage = this.deps.stage
      if (!spoken) {
        const at = Math.max(active.audibleUntil, this.deps.now())
        for (const { cue } of cues) {
          stage?.cue(meetingId, pending.botId, cue, at)
        }
        return
      }
      wroteAt ||= this.deps.now()
      const audio = await this.deps.speak!(spoken, voiceId, {
        previous: said.at(-1),
        signal: active.abort.signal
      })
      if (active.abort.signal.aborted) {
        return
      }
      if (active.mutedAt !== undefined) {
        // Talked over while this sentence was being voiced: it was never heard.
        if (!aside) {
          active.unsaid.push(sentence)
        }
        return
      }
      if (!aside && active.phase !== 'speaking') {
        active.phase = 'speaking'
        this.deps.send(meetingId, { type: 'voice', botId: pending.botId, state: 'speaking' })
      }
      const seconds = spoken.split(/\s+/).length / WORDS_PER_SECOND + 0.4
      const start = Math.max(active.audibleUntil, this.deps.now())
      active.audibleUntil = start + seconds * 1000
      if (!aside) {
        active.timeline.push({ text: spoken, start, end: active.audibleUntil })
      }
      if (stage) {
        const span = active.audibleUntil - start
        for (const { cue, at } of cues) {
          stage.cue(meetingId, pending.botId, cue, start + at * span)
        }
        stage.caption(meetingId, pending.botId, spoken, start, span)
      }
      this.deps.send(meetingId, {
        type: 'say',
        botId: pending.botId,
        answer: active.answer,
        seq: said.length,
        text: spoken,
        audio: toBase64(audio)
      })
      if (said.length === 0) {
        // Where the wait goes: writing the first words, then voicing them.
        this.deps.log('timing', {
          written: wroteAt - startedAt,
          voiced: this.deps.now() - wroteAt,
          total: this.deps.now() - startedAt
        })
      }
      said.push(spoken)
    }

    try {
      if (pending.resume?.complete) {
        for (const sentence of pending.resume.rest) {
          await say(sentence)
        }
        return
      }
      if (pending.intent === 'leave') {
        await say("Sure thing. I'll head out now and send the notes after the call.")
        await new Promise((resolve) => setTimeout(resolve, LEAVE_AFTER_GOODBYE_MS))
        await this.deps.leave(meetingId, pending.botId)
        return
      }
      const settings = await this.deps.settings()
      const stage = this.deps.stage ?? null
      const lines = (await this.deps.transcript(meetingId)).slice(-CONTEXT_LINES)
      const ownerName = settings?.ownerName || 'my owner'
      const desktop = this.deps.desktop(pending.botId)
      const asOwner = await this.isOwner(meeting, pending.speaker)
      const lookup = desktop
        ? async (request: string, signal: AbortSignal): Promise<string> => {
            const still = setTimeout(() => {
              if (active.phase === 'checking' && !signal.aborted) {
                void say('Still checking, give me a moment.', true).catch(() => undefined)
              }
            }, STILL_CHECKING_MS)
            const found = await desktop(
              {
                meetingId,
                botId: pending.botId,
                request,
                speaker: pending.speaker,
                asOwner,
                title: meeting.title,
                people: meeting.people,
                recent: transcriptText(lines.slice(-RECENT_LINES))
              },
              signal
            ).finally(() => clearTimeout(still))
            if (!signal.aborted) {
              active.looked = true
              active.phase = 'thinking'
              this.deps.send(meetingId, { type: 'voice', botId: pending.botId, state: 'thinking' })
            }
            return found
          }
        : null
      await this.deps.reply!(
        {
          colleague: { name: colleague.name, role: colleague.role, soul: colleague.soul },
          ownerName,
          productName: this.deps.productName,
          title: meeting.title,
          people: meeting.people,
          transcript: transcriptText(lines),
          speaker: pending.speaker,
          asOwner,
          question: pending.text,
          maybe: pending.maybe,
          resume: pending.resume
            ? { question: pending.resume.question, said: pending.resume.heard.join(' ') }
            : undefined,
          brief: (await this.deps.store.get<{ text: string }>(briefKey(meetingId, pending.botId)))
            ?.text,
          ...(stage
            ? {
                stage: await stage.describe(meetingId, pending.botId),
                browser: !!stage.browse,
                demos: (await stage.plans?.(pending.botId)) ?? null
              }
            : {})
        },
        {
          onSentence: (sentence) => say(sentence),
          show: stage ? (scenes, mode) => stage.show(meetingId, pending.botId, scenes, mode) : null,
          stopSharing: stage ? () => stage.stop(meetingId, pending.botId) : null,
          startDemo: stage?.startDemo
            ? (id) => stage.startDemo!(meetingId, pending.botId, id)
            : null,
          browse: stage?.browse
            ? async (action) => {
                // The step lands as the words before it finish, not while they are still ahead.
                const wait = Math.min(8_000, active.audibleUntil - BROWSE_LEAD_MS - this.deps.now())
                if (wait > 0) {
                  await new Promise((resolve) => setTimeout(resolve, wait))
                }
                if (active.mutedAt !== undefined) {
                  return { text: 'You were interrupted, so nothing was done.' }
                }
                return stage.browse!(meetingId, pending.botId, action)
              }
            : null,
          leave: async () => {
            if (active.mutedAt !== undefined) {
              return
            }
            await new Promise((resolve) => setTimeout(resolve, LEAVE_AFTER_GOODBYE_MS))
            await this.deps.leave(meetingId, pending.botId)
          },
          onChecking: () => {
            // Silenced: no lookups nobody will hear about. What it wrote so far is kept.
            if (active.mutedAt !== undefined) {
              active.abort.abort()
              return
            }
            active.phase = 'checking'
            this.deps.send(meetingId, { type: 'voice', botId: pending.botId, state: 'checking' })
          },
          lookup
        },
        active.abort.signal
      )
    } catch (error) {
      if (!active.abort.signal.aborted) {
        throw error
      }
    } finally {
      active.written = true
      if (active.mutedAt !== undefined) {
        await this.closeCut(meetingId, room, active)
      } else if (room.active === active && active.audibleUntil > this.deps.now() + 150) {
        // Written, but still being heard: it counts as talking until its last words play out,
        // so talking over it or saying "stop" still cuts it off.
        const wait = active.audibleUntil - this.deps.now() + PLAYBACK_TAIL_MS
        this.deps.keepAlive(
          new Promise<void>((resolve) =>
            setTimeout(() => void this.release(meetingId, room, active).finally(resolve), wait)
          )
        )
      } else {
        await this.release(meetingId, room, active)
      }
      active.settle()
    }
  }

  /** An answer that ran to its end: notes, staying in the conversation, then what was asked next. */
  private async release(meetingId: string, room: Room, active: Active): Promise<void> {
    if (active.closed || active.mutedAt !== undefined) {
      return
    }
    active.closed = true
    const { asked, said } = active
    const current = room.active === active
    if (current) {
      room.active = undefined
      if (said.length > 0 || !asked.maybe) {
        this.engage(meetingId, room, {
          botId: asked.botId,
          speaker: asked.speaker,
          until: this.deps.now() + ENGAGED_MS
        })
      }
      this.deps.send(meetingId, { type: 'voice', botId: asked.botId, state: 'idle' })
    }
    if (said.length > 0) {
      await this.deps.addSpokenLine(meetingId, asked.botId, active.name, said.join(' '))
    }
    const next = room.queued
    if (current && next && !room.active && !room.pending && this.rooms.get(meetingId) === room) {
      room.queued = undefined
      this.queue(meetingId, next, 0)
    }
  }

  /** An answer someone talked over: keeps what was heard for the notes and the rest to go on with. */
  private async closeCut(meetingId: string, room: Room, active: Active): Promise<void> {
    if (active.closed || active.mutedAt === undefined) {
      return
    }
    active.closed = true
    const cutAt = active.mutedAt
    const heard = active.timeline.filter((line) => line.end + HEARD_MARGIN_MS <= cutAt)
    const spoken = heard.map((line) => line.text)
    const earlier = active.asked.resume
    this.keepInterrupted(meetingId, room, {
      botId: active.botId,
      speaker: active.asked.speaker,
      question: earlier?.question ?? active.asked.text,
      heard: [...(earlier?.heard ?? []), ...spoken],
      rest: [...active.timeline.slice(heard.length).map((line) => line.text), ...active.unsaid],
      complete: active.written && !active.abort.signal.aborted,
      at: this.deps.now()
    })
    if (room.muted === active) {
      room.muted = undefined
    }
    if (spoken.length > 0) {
      await this.deps.addSpokenLine(meetingId, active.botId, active.name, spoken.join(' '))
    }
  }
}

function toBase64(bytes: ArrayBuffer): string {
  const view = new Uint8Array(bytes)
  let binary = ''
  for (let index = 0; index < view.length; index += 0x8000) {
    binary += String.fromCharCode(...view.subarray(index, index + 0x8000))
  }
  return btoa(binary)
}
