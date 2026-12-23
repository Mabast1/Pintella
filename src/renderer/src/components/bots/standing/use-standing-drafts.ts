// The permissions an owner is choosing, before they save them.
import { useState } from 'react'
import type { StandingStep } from '../../../../../shared/bots/standing-instruction'
import {
  aloneProblem,
  type StandingStepDraft,
  takesPeople,
  typedPeople
} from '../../../../../shared/bots/standing-instruction-words'
import type { StandingStepChoice } from './standing-client'
import type { StandingDrafts } from './StandingTerms'

const draftOf = (step: StandingStep): StandingStepDraft => ({
  permission: step.permission,
  people: step.people?.join(', ') ?? ''
})

export function useStandingDrafts(steps: readonly StandingStep[]): {
  drafts: StandingDrafts
  change: (stepId: string, next: StandingStepDraft) => void
  reset: () => void
  changed: boolean
  /** Null while a step still needs something. */
  choices: StandingStepChoice[] | null
} {
  const [typed, setTyped] = useState<StandingDrafts>({})
  const drafts = Object.fromEntries(steps.map((step) => [step.id, typed[step.id] ?? draftOf(step)]))
  const ready = steps.every(
    (step) =>
      drafts[step.id].permission !== 'do' || aloneProblem(step, drafts[step.id].people) === null
  )
  return {
    drafts,
    change: (stepId, next) => setTyped((before) => ({ ...before, [stepId]: next })),
    reset: () => setTyped({}),
    changed: steps.some((step) => {
      const saved = draftOf(step)
      const now = drafts[step.id]
      return (
        now.permission !== saved.permission ||
        typedPeople(now.people).join() !== typedPeople(saved.people).join()
      )
    }),
    choices: ready
      ? steps.map((step) => {
          const { permission, people } = drafts[step.id]
          return {
            id: step.id,
            permission,
            ...(takesPeople(step) && permission === 'do' ? { people: typedPeople(people) } : {})
          }
        })
      : null
  }
}
