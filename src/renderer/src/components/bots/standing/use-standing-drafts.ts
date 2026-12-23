// The permissions an owner is choosing, before they save them.
import { useState } from 'react'
import type { StandingStep } from '../../../../../shared/bots/standing-instruction'
import {
  standingDraftOf,
  type StandingStepChoice,
  standingStepChoices,
  type StandingStepDraft,
  typedPeople
} from '../../../../../shared/bots/standing-instruction-words'
import type { StandingDrafts } from './StandingTerms'

export function useStandingDrafts(steps: readonly StandingStep[]): {
  drafts: StandingDrafts
  change: (stepId: string, next: StandingStepDraft) => void
  reset: () => void
  changed: boolean
  /** Null while a step still needs something. */
  choices: StandingStepChoice[] | null
} {
  const [typed, setTyped] = useState<StandingDrafts>({})
  const drafts = Object.fromEntries(
    steps.map((step) => [step.id, typed[step.id] ?? standingDraftOf(step)])
  )
  return {
    drafts,
    change: (stepId, next) => setTyped((before) => ({ ...before, [stepId]: next })),
    reset: () => setTyped({}),
    changed: steps.some((step) => {
      const saved = standingDraftOf(step)
      const now = drafts[step.id]
      return (
        now.permission !== saved.permission ||
        typedPeople(now.people).join() !== typedPeople(saved.people).join()
      )
    }),
    choices: standingStepChoices(steps, drafts)
  }
}
