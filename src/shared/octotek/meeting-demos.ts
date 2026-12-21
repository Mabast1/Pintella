// Pintella: colleagues sharing a screen in calls (the Stage) and the demos their owner prepares.
// Mirrors the meetings service (octotek-cloud/meetings src/demo-plans.ts and the Stage routes).

export type StageSharing = 'off' | 'starting' | 'on' | 'failed'

/** One part of a Stage, as the app lists it. */
export type StageSceneSummary = { kind: string; title?: string; url?: string }

export type StageLogEntry = { at: number; text: string }

/** A colleague's Stage in one call (or a rehearsal), as the service reports it. */
export type StageView = {
  scenes: StageSceneSummary[]
  index: number
  sharing: StageSharing
  problem?: string
  paused: boolean
  log: StageLogEntry[]
  /** Signed address of the Stage page, to watch it outside the call. */
  previewUrl: string
}

/** What the desktop hears when a Stage changes during a call. */
export type StageLiveState = Omit<StageView, 'log' | 'previewUrl'>

export type DemoPlan = {
  id: string
  title: string
  summary: string
  url?: string
  allow?: string[]
  scenes: { kind: string; title?: string; subtitle?: string }[]
  talkingPoints: string
  updatedAt: number
}

export type DemoPlanInput = {
  title: string
  summary: string
  url: string
  allow: string[]
  /** An opening slide's title and line; empty for none. */
  opening: { title: string; subtitle: string }
  talkingPoints: string
}

export type ConnectedBrowser = {
  device: string
  name: string
  addedAt: number
  seenAt?: number
  online: boolean
  /** Pintella™'s own browser rather than the Chrome extension. */
  app?: boolean
  /** Demos start here first while it is open. */
  preferred?: boolean
  /** This computer's own Pintella™ browser. */
  here?: boolean
}

/** Whether this computer's Pintella™ browser presents, and the browser profile it uses. */
export type AppDemoBrowser = { on: boolean; profileId: string }

export type StageAction =
  | { action: 'go'; index: number }
  | { action: 'stop' }
  | { action: 'share' }
  | { action: 'pause' }
  | { action: 'resume' }

export type RehearsalTurn = { who: 'owner' | 'colleague'; text: string }

/** A rehearsal Stage for a colleague: never shared into a call. */
export function rehearsalMeetingId(botId: string): string {
  return `preview-${botId.replace(/[^\w-]/g, '').slice(0, 60) || 'colleague'}`
}

/** A plan id from its title: lowercase words joined by dashes. */
export function demoPlanId(title: string): string {
  const slug = title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
  return slug || 'demo'
}

export function planToInput(plan: DemoPlan): DemoPlanInput {
  const opening = plan.scenes.find((scene) => scene.kind === 'title')
  return {
    title: plan.title,
    summary: plan.summary,
    url: plan.url ?? '',
    allow: plan.allow ?? [],
    opening: { title: opening?.title ?? '', subtitle: opening?.subtitle ?? '' },
    talkingPoints: plan.talkingPoints
  }
}

/** The body the service takes for a plan. */
export function inputToPlanBody(input: DemoPlanInput): Record<string, unknown> {
  return {
    title: input.title,
    summary: input.summary,
    ...(input.url ? { url: input.url } : {}),
    allow: input.allow,
    scenes: input.opening.title
      ? [
          {
            kind: 'title',
            title: input.opening.title,
            ...(input.opening.subtitle ? { subtitle: input.opening.subtitle } : {})
          }
        ]
      : [],
    talkingPoints: input.talkingPoints
  }
}
