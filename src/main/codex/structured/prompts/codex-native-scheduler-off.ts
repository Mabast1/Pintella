/** ChatGPT's own Automations, which a Codex sign-in brings along: it runs in the owner's ChatGPT
 *  account, where nothing they confirmed holds it and this app can't show or stop it. */
export const CODEX_NATIVE_SCHEDULER_OFF: Readonly<Record<string, unknown>> = {
  'apps.connector_openai_automations.enabled': false
}
