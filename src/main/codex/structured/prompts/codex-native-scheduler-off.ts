/** What a Codex sign-in brings along that starts work later in the owner's ChatGPT account, where
 *  nothing they confirmed holds it and this app can't show or stop it: ChatGPT's Automations, and
 *  the schedules of its Sites app, whose other tools stay. Codex splits these keys on every dot, so
 *  the Sites tool goes by its title, not by its raw name `sites.create_schedule`. */
export const CODEX_NATIVE_SCHEDULER_OFF: Readonly<Record<string, unknown>> = {
  'apps.connector_openai_automations.enabled': false,
  'apps.connector_20205bf7d4e99a89d7154bb849718324.tools.create_schedule.enabled': false
}
