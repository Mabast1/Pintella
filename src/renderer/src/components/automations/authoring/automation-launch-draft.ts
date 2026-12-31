import { automationLegacyArguments } from '#shared/automations/launch/automation-legacy-arguments'
import { automationCanonicalLaunchSetup } from '#shared/automations/launch/automation-canonical-launch-setup'
import { hasModernAutomationLaunchSetup } from '#shared/automations/launch/automation-launch-setup'
import {
  foldAutomationSourceEdit,
  type AutomationLaunchEdit
} from '#shared/automations/launch/automation-launch-source-edits'
import { parseExtraAgentArgs } from '#shared/agent-launch/startup/automation-extra-agent-args'
import {
  AGENT_CHAT_ACCOUNT_OPTION_ID,
  encodeAgentChatAccount
} from '#shared/agent-session/options/accounts/agent-chat-account'
import type { AgentChoicePatch } from '#shared/agent-launch/choices/agent-launch-choices'
import type { AgentPickerDraft } from '#shared/agent-launch/picker/agent-launch-picker'
import { isTuiAgent } from '#shared/agent-launch/catalog/tui-agent-config'
import type { TuiAgent } from '#shared/agent-launch/catalog/tui-agent'
import type { AutomationDraft } from './AutomationEditorDialog'

export function editsSupplementalArguments(draft: AutomationDraft, modern: boolean): boolean {
  const input = draft.launchArgumentsInput
  return (
    modern &&
    !(
      input?.kind === 'legacy' &&
      isTuiAgent(draft.agentId) &&
      !parseExtraAgentArgs({ agent: draft.agentId, extraAgentArgs: input.value }).ok
    )
  )
}

/** The pick's account as a choice of the setup, when it differs from what the automation keeps. */
function withAutomationAccount(
  current: AutomationDraft,
  rebound: boolean,
  accepted: AgentPickerDraft | undefined,
  choices: AgentChoicePatch | undefined
): AgentChoicePatch | undefined {
  if (!accepted) {
    return choices
  }
  const kept = rebound
    ? undefined
    : current.launchPreferences?.options?.[AGENT_CHAT_ACCOUNT_OPTION_ID]
  const picked = accepted.account ? encodeAgentChatAccount(accepted.account) : null
  return picked === (kept ?? null)
    ? choices
    : { ...choices, options: { ...choices?.options, [AGENT_CHAT_ACCOUNT_OPTION_ID]: picked } }
}

export function pickAutomationLaunch(
  current: AutomationDraft,
  agentId: TuiAgent,
  accepted: AgentPickerDraft | undefined,
  pickedSurface: 'chat' | 'terminal' | undefined,
  modern: boolean,
  surface: 'chat' | 'terminal'
): AutomationDraft {
  const rebound = current.agentId !== agentId
  const edits = modern ? accepted?.acceptedEdits : undefined
  const choices = modern
    ? withAutomationAccount(current, rebound, accepted, edits?.choices)
    : undefined
  const choicesChanged =
    choices &&
    (choices.model !== undefined ||
      choices.permissionMode !== undefined ||
      Object.keys(choices.options ?? {}).length > 0)
  if (!rebound && !pickedSurface && !choicesChanged && edits?.arguments === undefined) {
    return current
  }
  let setup = automationCanonicalLaunchSetup(current)
  let patch: AutomationLaunchEdit = { ...current.launchSetupPatch }
  if (rebound) {
    const extraAgentArgs = editsSupplementalArguments(current, modern)
      ? current.extraAgentArgs
      : current.launchArgumentsInput?.kind === 'legacy'
        ? current.launchArgumentsInput.value
        : isTuiAgent(current.agentId)
          ? automationLegacyArguments(current.agentId, current)
          : undefined
    setup = { surface: pickedSurface ?? surface, ...(extraAgentArgs ? { extraAgentArgs } : {}) }
    patch =
      modern || hasModernAutomationLaunchSetup(current) || current.launchSetupPatch?.copy
        ? { copy: setup }
        : { arguments: { kind: 'legacy-extras', value: extraAgentArgs ?? '' } }
  }
  if (pickedSurface) {
    setup = { ...setup, surface: pickedSurface }
    patch.surface = pickedSurface
  }
  if (edits?.arguments !== undefined) {
    const folded = foldAutomationSourceEdit(agentId, setup, patch, {
      kind: 'arguments',
      value:
        edits.arguments === null ? { kind: 'empty' } : { kind: 'value', value: edits.arguments }
    })
    setup = folded.setup
    patch = folded.patch
  }
  if (choicesChanged) {
    const folded = foldAutomationSourceEdit(agentId, setup, patch, {
      kind: 'choices',
      value: choices
    })
    setup = folded.setup
    patch = folded.patch
  }
  const raw = current.launchArgumentsInput
  const keepRaw =
    !rebound &&
    raw &&
    edits?.arguments === undefined &&
    (!choicesChanged || !parseExtraAgentArgs({ agent: agentId, extraAgentArgs: raw.value }).ok)
  return {
    ...current,
    ...setup,
    agentId,
    extraAgentArgs: setup.extraAgentArgs ?? '',
    launchPreferences: setup.launchPreferences,
    agentArgs: setup.agentArgs,
    launchSetupPatch: patch,
    launchArgumentsInput: keepRaw ? raw : undefined
  }
}

export function editAutomationLegacyDraft(
  current: AutomationDraft,
  value: string,
  modern: boolean
): AutomationDraft {
  if (!isTuiAgent(current.agentId)) {
    return current
  }
  const kind = modern ? 'supplemental' : 'legacy'
  const { setup, patch } = foldAutomationSourceEdit(
    current.agentId,
    automationCanonicalLaunchSetup(current),
    current.launchSetupPatch,
    { kind, value }
  )
  return {
    ...current,
    ...setup,
    extraAgentArgs: setup.extraAgentArgs ?? '',
    launchPreferences: setup.launchPreferences,
    agentArgs: setup.agentArgs,
    launchSetupPatch: patch,
    launchArgumentsInput: { kind, value }
  }
}
