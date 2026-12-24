import { codexReadOnlyThreadConfig } from './codex-read-only-thread-config'

/** What a Codex sign-in brings along that starts work later in the owner's ChatGPT account, where
 *  nothing they confirmed holds it and this app can't show or stop it: ChatGPT's Automations, and
 *  the schedules of its Sites app, whose other tools stay. Codex splits these keys on every dot, so
 *  the Sites tool goes by its title, not by its raw name `sites.create_schedule`. */
export const CODEX_NATIVE_SCHEDULER_OFF: Readonly<Record<string, unknown>> = {
  'apps.connector_openai_automations.enabled': false,
  'apps.connector_20205bf7d4e99a89d7154bb849718324.tools.create_schedule.enabled': false
}

/** A thread's config: read-only threads keep theirs, a colleague's thread also turns the schedulers off. */
export function codexThreadConfigOf(
  readOnly: Parameters<typeof codexReadOnlyThreadConfig>[0] | null,
  botId: string | null,
  toolsConfig: Record<string, unknown> | null
): Record<string, unknown> | null {
  if (readOnly) {
    return codexReadOnlyThreadConfig(readOnly)
  }
  return botId === null ? toolsConfig : { ...CODEX_NATIVE_SCHEDULER_OFF, ...toolsConfig }
}
