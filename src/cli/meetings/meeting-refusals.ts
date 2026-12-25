// Pintella: why a `meeting` or `demo` command was refused, as sentences a person or colleague can act on.
import { PRODUCT_DISPLAY_NAME } from '../../shared/branding/product-brand'
import {
  MEETINGS_DEMO_EXISTS,
  MEETINGS_NAME_COLLEAGUE,
  MEETINGS_NOT_SAVED,
  MEETINGS_NO_LIVE_CALL,
  MEETINGS_OWNER_ONLY,
  MEETINGS_SEVERAL_LIVE_CALLS
} from '../../shared/rpc-contract/meetings/meetings-rpc'

const NOT_FOUND =
  'Nothing there has that id. Find meetings with `meeting list` and demos with `demo list`.'

const REFUSALS: Record<string, string> = {
  [MEETINGS_OWNER_ONLY]:
    'Meetings and demos are only for work you do for your owner. This request is for someone else, or its origin could not be confirmed, so nothing was read or changed.',
  [MEETINGS_NAME_COLLEAGUE]: 'Name the bot with --bot <name>.',
  [MEETINGS_NO_LIVE_CALL]:
    'That bot is not in a call right now. Name the call with --meeting <meetingId>, or use --rehearsal.',
  [MEETINGS_SEVERAL_LIVE_CALLS]:
    'That bot is in several calls. Name one with --meeting <meetingId>; `meeting list --state live` prints them.',
  [MEETINGS_NOT_SAVED]: 'The settings could not be saved. Nothing changed. Try again in a moment.',
  [MEETINGS_DEMO_EXISTS]:
    'That bot already has a demo with this id. Change it with `demo edit`, or pass another --id.',
  signed_out: `Nobody is signed in. Sign in to ${PRODUCT_DISPLAY_NAME} on this computer, then try again.`,
  invalid_token: `The sign-in has ended. Sign in to ${PRODUCT_DISPLAY_NAME} again on this computer.`,
  offline:
    'The meetings service did not answer. Check the connection, then look at the current state before you try again.',
  not_available: `Meetings need the ${PRODUCT_DISPLAY_NAME} desktop app with someone signed in.`,
  unavailable: 'Meetings are not available right now. Try again in a moment.',
  unknown_colleague: 'Only bots that live on this computer can join calls and give demos.',
  invalid_colleague: 'Only bots that live on this computer can join calls and give demos.',
  invalid_link: 'That is not a Zoom, Google Meet or Microsoft Teams link.',
  not_found: NOT_FOUND,
  no_notes_yet: 'The notes of that call are not ready yet.',
  draft_failed: 'The email could not be drafted. Try again in a moment.',
  no_such_demo: 'That bot has no demo with this id. `demo list` prints them.',
  invalid_url: 'The start page must be a full https:// address.',
  title_required: 'Give the demo a title.',
  nothing_to_show: 'Add --url or --opening-title, so there is something to show.',
  too_many_plans: 'A bot can keep up to 20 demos.',
  stage_empty: 'Nothing is on the screen yet. Start a demo first.',
  no_reply_model: 'The bot could not answer just now. Try again in a moment.',
  rehearsal_failed: 'The bot could not answer just now. Try again in a moment.'
}

export function meetingsRefusalMessage(code: string): string {
  return REFUSALS[code] ?? `The meetings service refused this request (${code}).`
}
