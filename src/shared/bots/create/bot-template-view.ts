import { BOT_NAME_MAX_LENGTH } from '../../bot-types'
import { foldSearchText } from '../../locale-lowercase-index'
import { botFolderName } from '../folders/bot-folder-name'
import { composioAppName } from '../../composio/composio-curated-apps'
import { sliceAtCodeUnitLimit } from '../../text/surrogate-safe-text-slice'
import {
  BOT_CONNECTOR_NAMES,
  BOT_TEMPLATE_CATEGORIES,
  BOT_TEMPLATES,
  type BotTemplate,
  type BotTemplateCategory,
  type BotTemplateSchedule,
  type BotTemplateSkill
} from './bot-templates'

/** What each of our skills teaches, as the template pages list it. */
export const BOT_TEMPLATE_SKILL_LINES: Record<BotTemplateSkill, string> = {
  'pr-review-checklist':
    'Read a diff for behaviour changes, missing tests and risky edits; cite each finding.',
  'bug-reproduction': 'Write down the exact steps that show the bug before looking for its cause.',
  'ci-failure-triage':
    'Tell a flaky check from a real failure or broken infrastructure, and find the commit that started it.',
  'release-readiness': 'What blocks a release and how to list it: checks, reviews, open blockers.',
  'release-notes-style':
    'Notes for users: new, fixed, changed; leave out refactors and code names.',
  'dependency-upgrade':
    'Upgrade one group at a time, read the changelog, run the tests, one pull request each.',
  'security-checklist':
    'Secrets, injection, auth checks and unsafe defaults to look for in a change.',
  'issue-triage': 'Label, find duplicates, ask for missing repro details in one comment.',
  'feedback-themes':
    'Group feedback into themes with counts and short quotes; link existing issues.',
  'status-brief': 'Changed, blocked, needs a decision: a brief in under ten lines.',
  'spec-format': 'A one-page spec: problem, decision, scope, open questions.',
  'incident-timeline': 'Keep a timestamped timeline, then draft a blameless write-up.',
  'workspace-hygiene':
    'When a workspace is done or abandoned, and what to check before removing it.',
  'submittal-review':
    'Compare a submittal with the spec and schedule tag by tag; cite the paragraph and page for each deviation.',
  'load-calc-check':
    'Check inputs, ventilation and ratios in a load calc, catch unit slips, and rank what to look at first.',
  'equipment-schedule':
    'Lay out an equipment schedule by type, source every value, cross-check the numbers and the tags.',
  'rfi-submittal-log':
    'Track RFIs and submittals: who holds each one, days open, due date, what is overdue.',
  'account-brief':
    'A one-screen meeting brief: the company, what is new, the people, your history, questions to ask.',
  'follow-up-email':
    'A short follow-up: what they said, next steps with owners and dates, one clear ask. Draft only.',
  'pipeline-hygiene':
    'Find deals with no next step, past close dates or no activity, and give the fix for each.',
  'proposal-outline':
    'Summary, scope, timeline, price table and next steps, using only confirmed prices.',
  'design-critique':
    'Judge a design against its goal: hierarchy, consistency, copy, states and accessibility, with a fix for each finding.',
  'research-synthesis':
    'Themes with participant counts and exact quotes; evidence kept apart from interpretation.',
  'handoff-spec':
    'Layout, tokens, components, states, interaction, copy and edge cases; open questions instead of guesses.',
  'it-ticket-triage':
    'Category, priority from impact and urgency, outage and security checks, and a first reply.',
  'runbook-format':
    'One action per step with the expected result, then verify, roll back and escalate.',
  'access-review':
    'Leavers, admins, missing MFA, shared accounts, guests and unused licenses, each with dated evidence.',
  'close-checklist':
    'Close tasks in order with owner, reviewer, due workday, dependencies and evidence.',
  'variance-analysis':
    'Rank variances, rule out errors, split into drivers that add up, and say timing or permanent.',
  'filing-summary':
    'The numbers with page references, what changed, guidance in exact words, and figures to check.'
}

/** A template event's name split into its trigger and what it does ("…: review it and post here"). */
export function botTemplateEventParts(name: string): { trigger: string; action: string | null } {
  const at = name.indexOf(': ')
  if (at === -1) {
    return { trigger: name, action: null }
  }
  const action = name.slice(at + 2)
  return { trigger: name.slice(0, at), action: action[0]?.toUpperCase() + action.slice(1) }
}

export type BotTemplateMatch = {
  showConnectors?: boolean
  schedule?: BotTemplateSchedule
}

/** Include the matching schedule or apps so the list can explain otherwise hidden matches. */
export function botTemplateMatch(
  template: BotTemplate,
  query: string,
  categoryLabel: (category: BotTemplateCategory) => string,
  // Why: translated pages still find a template by the words they show, and by its English.
  shownText: (english: string) => string = (english) => english
): BotTemplateMatch | null {
  const words = foldSearchText(query.trim()).split(/\s+/).filter(Boolean)
  if (words.length === 0) {
    return {}
  }
  const apps = [
    ...template.connectors.map((kind) => BOT_CONNECTOR_NAMES[kind]),
    ...(template.apps ?? []).map((slug) => composioAppName(slug))
  ].map((name) => foldSearchText(name))
  const text = foldSearchText(
    [
      template.name,
      template.line,
      shownText(template.name),
      shownText(template.line),
      categoryLabel(template.category),
      ...apps,
      ...template.skills
    ].join(' ')
  )
  const showConnectors = words.some(
    (word) => word.length >= 3 && apps.some((app) => app.includes(word))
  )
  const remaining = words.filter((word) => !text.includes(word))
  if (!remaining.length) {
    return { showConnectors }
  }
  const schedule = template.schedules.find(({ when, what }) => {
    const timing = foldSearchText([when, what, shownText(when), shownText(what)].join(' '))
    return remaining.every((word) => timing.includes(word))
  })
  return schedule ? { schedule, showConnectors } : null
}

export function botTemplateMatches(...args: Parameters<typeof botTemplateMatch>): boolean {
  return botTemplateMatch(...args) !== null
}

/** The category order, with the person's own role pack (when they have one) moved to the front. */
export function botTemplateCategoryOrder(
  first: BotTemplateCategory | null = null
): readonly BotTemplateCategory[] {
  return first
    ? [first, ...BOT_TEMPLATE_CATEGORIES.filter((category) => category !== first)]
    : BOT_TEMPLATE_CATEGORIES
}

/** The catalog in its category order, each category with the templates the search kept. */
export function botTemplateGroups(
  matches: (template: BotTemplate) => boolean,
  first: BotTemplateCategory | null = null
): { category: BotTemplateCategory; templates: BotTemplate[] }[] {
  return botTemplateCategoryOrder(first)
    .map((category) => ({
      category,
      templates: BOT_TEMPLATES.filter(
        (template) => template.category === category && matches(template)
      )
    }))
    .filter((group) => group.templates.length > 0)
}

/** The template's name, or "Name 2", "Name 3"… when a bot already has it. */
export function freeBotName(name: string, taken: readonly string[]): string {
  const used = new Set(taken.map((entry) => entry.trim().toLowerCase()))
  if (!used.has(name.toLowerCase())) {
    return name
  }
  for (let index = 2; ; index++) {
    // Kept within the name limit, so a long name still makes a bot.
    const candidate = `${sliceAtCodeUnitLimit(name, BOT_NAME_MAX_LENGTH - ` ${index}`.length)} ${index}`
    if (!used.has(candidate.toLowerCase())) {
      return candidate
    }
  }
}

/** The folder for a new bot. A template's bot still under the name the template proposed (`shownName`,
 *  in the client's language, numbered as freeBotName numbers it) is filed under the template's English
 *  name, so a translated name doesn't leave it in `bot`; any other name files under itself. */
export function templateBotFolderName(
  botName: string,
  template: Pick<BotTemplate, 'name'> | null,
  shownName: string | undefined
): string {
  const numbering =
    shownName && botName.startsWith(shownName) ? botName.slice(shownName.length) : null
  return botFolderName(
    template && numbering !== null && /^( \d+)?$/.test(numbering)
      ? template.name + numbering
      : botName
  )
}
