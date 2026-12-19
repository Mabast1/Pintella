// The exact commands a colleague needs in a call. Without them it guessed `orca google calendar list`
// (not a command then) and wrapped lookups in `timeout`, which macOS doesn't have, so the call-start
// brief came back without the calendar in most calls.

/** Said in every call lookup: run commands as they are, so none dies before it starts. */
export const LOOKUP_COMMAND_RULE =
  'Run commands directly: do not wrap them in `timeout` or `gtimeout` (not every computer has them); Pintella™ already stops a lookup that runs too long.'

/** The calendar read the call-start brief asks for, spelled exactly. */
export const BRIEF_CALENDAR_HINT =
  'For the calendar run `orca calendar list` exactly: with no flags it shows today and tomorrow in the calendar’s own time zone (add `--account <email>` only if it asks which account). If it fails, say why in one line and go on with the rest.'
