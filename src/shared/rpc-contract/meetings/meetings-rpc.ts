// Pintella: what the CLI and the host both know about meetings.* calls, without their param schemas.
import type { ColleagueMeetingsStatus } from '../../octotek/meetings'

/** Refusal when a colleague asks while working for someone other than its owner. */
export const MEETINGS_OWNER_ONLY = 'meetings_owner_only'
/** Refusal when no colleague was named and the caller is not one. */
export const MEETINGS_NAME_COLLEAGUE = 'name_a_colleague'
/** Refusals when no call was named and the colleague is in none, or in several. */
export const MEETINGS_NO_LIVE_CALL = 'no_live_call'
export const MEETINGS_SEVERAL_LIVE_CALLS = 'several_live_calls'
/** Refusal when changed settings did not reach the meetings service. */
export const MEETINGS_NOT_SAVED = 'settings_not_saved'
export const MEETINGS_DEMO_EXISTS = 'demo_exists'

/** A colleague's own meeting settings, without its meetings. */
export type ColleagueMeetingSettingsView = Omit<
  Extract<ColleagueMeetingsStatus, { available: true }>,
  'available' | 'meetings'
> & { botId: string; name: string }
