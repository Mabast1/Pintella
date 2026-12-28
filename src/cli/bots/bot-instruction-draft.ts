// The file form of a standing instruction: what a colleague writes, and an existing one turned back
// into it so a change starts from what the owner confirmed.
import { errorMessage } from '../../shared/errors/error-message'
import type { StandingInstruction, StandingWatch } from '../../shared/bots/standing-instruction'
import {
  type StandingDraft,
  StandingDraftSchema
} from '../../shared/bots/standing-instruction-proposal'
import { formatAutomationSchedule } from '../../shared/automations/scheduling/automation-schedules'
import { formatAutomationEventTrigger } from '../automations/automation-event-trigger-spec'
import { RuntimeClientError } from '../runtime/connection/types'

type FileForm = Omit<StandingDraft, 'watch'>
type Entry = StandingInstruction['reads'][number] | StandingInstruction['steps'][number]

function entryForm({ id, label, target, pinned, open }: Entry): StandingDraft['reads'][number] {
  if (target.via === 'http' && target.auth) {
    const { header, prefix } = target.auth
    return { id, label, target: { ...target, auth: { header, prefix } }, set: pinned, open }
  }
  if (target.via === 'mcp' || target.via === 'composio') {
    const { definitionHash: _, ...named } = target
    return { id, label, target: named, set: pinned, open }
  }
  return { id, label, target, set: pinned, open }
}

export function instructionFileForm(instruction: StandingInstruction): FileForm {
  return {
    name: instruction.name,
    words: instruction.words,
    reads: instruction.reads.map(entryForm),
    steps: instruction.steps.map((step) => ({
      ...entryForm(step),
      permission: step.permission,
      ...(step.people ? { people: step.people } : {})
    }))
  }
}

/** The whole draft: the file's parts, and for a change whatever the file and flags leave out. */
export function instructionDraft(
  raw: string,
  watch: StandingWatch | undefined,
  before: StandingInstruction | undefined
): StandingDraft {
  let file: unknown
  try {
    file = JSON.parse(raw)
  } catch (error) {
    throw new RuntimeClientError('invalid_argument', `--file isn't JSON: ${errorMessage(error)}`)
  }
  if (typeof file !== 'object' || file === null || Array.isArray(file)) {
    throw new RuntimeClientError('invalid_argument', '--file holds one JSON object.')
  }
  const started = watch ?? before?.watch
  if (!started) {
    throw new RuntimeClientError(
      'invalid_argument',
      'Say what starts it: --on <event> (see `orca automations trigger-options --bot <name>`) or --trigger <schedule>.'
    )
  }
  const draft = StandingDraftSchema.safeParse({
    ...(before ? instructionFileForm(before) : {}),
    ...file,
    watch: started
  })
  if (!draft.success) {
    throw new RuntimeClientError(
      'invalid_argument',
      draft.error.issues
        .slice(0, 8)
        .map(({ path, message }) => (path.length ? `${path.join('.')}: ${message}` : message))
        .join('\n')
    )
  }
  return draft.data
}

export function watchText(watch: StandingWatch): string {
  return watch.kind === 'event'
    ? watch.triggers.map(formatAutomationEventTrigger).join(' or ')
    : `${formatAutomationSchedule(watch.rrule)} (${watch.timezone})`
}

const PERMISSION_TEXT = {
  do: 'without asking',
  ask: 'asks first',
  tell: 'only tells the owner'
} as const

export function instructionText(instruction: StandingInstruction): string {
  const { id, name, enabled, words, watch, steps, trialLeft } = instruction
  return [
    `${name}  id: ${id}  ${enabled ? 'on' : 'paused'}`,
    `  ${words}`,
    `  Starts on: ${watchText(watch)}`,
    ...steps.map((step) => `  - ${step.label}: ${PERMISSION_TEXT[step.permission]}`),
    ...(trialLeft > 0 ? [`  Its next ${trialLeft} action(s) ask first.`] : [])
  ].join('\n')
}
