// Rehearsing a demo before any call: the owner types what someone might ask, and the colleague
// answers on a preview Stage exactly as it would in a call (scenes, pointer cues, browser steps),
// with captions in place of its voice. The owner watches it and fixes the plan before it is live.
import type { Kv } from './kv'
import { splitCues } from './stage-cues'
import type { StageHooks } from './voice'
import type { ReplyInput, ReplyWriter } from './voice-speech'

const WORDS_PER_SECOND = 2.4
const MAX_TURNS = 16
// A walkthrough runs many steps in one answer (up to six minutes in the writer).
const LIMIT_MS = 7 * 60_000
/** A browser step starts this long before the words leading up to it are done. */
const BROWSE_LEAD_MS = 400

export type RehearsalDeps = {
  writer: ReplyWriter
  stage: StageHooks
  store: Kv
  now: () => number
  sleep: (ms: number) => Promise<void>
}

export type RehearsalTurn = { who: 'owner' | 'colleague'; text: string }

const key = (meetingId: string, botId: string) => `rehearse:${meetingId}:${botId}`

/** How long a line takes to say, the same estimate the call uses. */
export function sayingMs(text: string): number {
  return (text.split(/\s+/).filter(Boolean).length / WORDS_PER_SECOND + 0.4) * 1000
}

export async function rehearse(
  deps: RehearsalDeps,
  input: {
    meetingId: string
    botId: string
    question: string
    colleague: ReplyInput['colleague']
    ownerName: string
    productName: string
  }
): Promise<{ text: string; turns: RehearsalTurn[] }> {
  const { meetingId, botId } = input
  const stage = deps.stage
  const turns = (await deps.store.get<RehearsalTurn[]>(key(meetingId, botId))) ?? []
  // Lines go on a clock as if spoken, so cues and browser steps land where they would in a call.
  let audibleUntil = deps.now()
  const said: string[] = []
  await deps.writer(
    {
      colleague: input.colleague,
      ownerName: input.ownerName,
      productName: input.productName,
      title: 'Rehearsal',
      people: [input.ownerName],
      transcript: turns
        .map(
          (turn) => `${turn.who === 'owner' ? input.ownerName : input.colleague.name}: ${turn.text}`
        )
        .join('\n'),
      speaker: input.ownerName,
      question: input.question,
      stage: await stage.describe(meetingId, botId),
      browser: !!stage.browse,
      demos: (await stage.plans?.(botId)) ?? null
    },
    {
      onSentence: async (sentence) => {
        const { text, cues } = splitCues(sentence)
        const start = Math.max(audibleUntil, deps.now())
        const span = text ? sayingMs(text) : 0
        audibleUntil = start + span
        for (const { cue, at } of cues) {
          stage.cue(meetingId, botId, cue, start + at * span)
        }
        if (text) {
          stage.caption(meetingId, botId, text, start, span)
          said.push(text)
        }
      },
      onChecking: () => undefined,
      lookup: null,
      leave: null,
      show: (scenes, mode) => stage.show(meetingId, botId, scenes, mode),
      stopSharing: () => stage.stop(meetingId, botId),
      startDemo: stage.startDemo ? (id) => stage.startDemo!(meetingId, botId, id) : null,
      browse: stage.browse
        ? async (action) => {
            const wait = Math.min(8_000, audibleUntil - BROWSE_LEAD_MS - deps.now())
            if (wait > 0) {
              await deps.sleep(wait)
            }
            return stage.browse!(meetingId, botId, action)
          }
        : null
    },
    AbortSignal.timeout(LIMIT_MS)
  )
  const text = said.join(' ')
  const next = [
    ...turns,
    { who: 'owner' as const, text: input.question.slice(0, 1000) },
    ...(text ? [{ who: 'colleague' as const, text: text.slice(0, 3000) }] : [])
  ].slice(-MAX_TURNS)
  await deps.store.put(key(meetingId, botId), next)
  return { text, turns: next }
}

export async function forgetRehearsal(store: Kv, meetingId: string, botId: string): Promise<void> {
  await store.delete(key(meetingId, botId))
}
