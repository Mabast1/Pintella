// The exact commands a colleague needs in a call. Without them it guessed `orca google calendar list`
// (not a command then) and wrapped lookups in `timeout`, which macOS doesn't have, so the call-start
// brief came back without the calendar in most calls.

/** Said in every call lookup: run commands as they are, so none dies before it starts. */
export const LOOKUP_COMMAND_RULE =
  'Run commands directly: do not wrap them in `timeout` or `gtimeout` (not every computer has them); Pintella™ already stops a lookup that runs too long.'

/** The calendar read the call-start brief asks for, spelled exactly. */
export const BRIEF_CALENDAR_HINT =
  'For the calendar run `orca calendar list` exactly: with no flags it shows today and tomorrow in the calendar’s own time zone (add `--account <email>` only if it asks which account). If it fails, say why in one line and go on with the rest.'

/** One of the colleague's own tools, as its tools file names it. */
export type OwnTool = { name: string; url?: string; command?: string }

function where(tool: OwnTool): string {
  if (tool.url) {
    try {
      return ` (${new URL(tool.url).hostname})`
    } catch {
      return ''
    }
  }
  return ''
}

/** Points a lookup at the colleague's own MCP tools, which it skipped for the CLI in calls and then
 *  took the CLI's notes about the computer's shared list for its own tools being off. */
export function ownToolsHint(tools: readonly OwnTool[]): string {
  if (tools.length === 0) {
    return ''
  }
  return [
    `Your connected apps are your own MCP tools, and they are on: ${tools
      .map((tool) => `${tool.name}${where(tool)}`)
      .join(
        ', '
      )}. Their tool names start with mcp__<name>__. Check them first for anything in a connected app (Jira, CRM, Salesforce, email, chat and so on) and search their tools when unsure; Composio covers every app connected through it, such as Salesforce, Outlook or Teams.`,
    "If one you expect is missing from your tools, it may still be starting: look again once before saying it is not available. What `orca bot tools` says about the computer's shared MCP list, and an empty `orca jira connection`, say nothing about your own tools."
  ].join(' ')
}
