import type {
  Automation,
  AutomationCreateInput
} from '../../../shared/automations/automation-definition'

/** The fields a new automation keeps from how it was asked for: its retry key and its creator. */
export function automationCreateIdentity(
  input: Pick<AutomationCreateInput, 'creationKey' | 'createdBy' | 'standingInstructionId'>
): Pick<Automation, 'creationKey' | 'createdBy' | 'standingInstructionId'> {
  return {
    ...(input.creationKey ? { creationKey: input.creationKey } : {}),
    ...(input.createdBy ? { createdBy: input.createdBy } : {}),
    ...(input.standingInstructionId ? { standingInstructionId: input.standingInstructionId } : {})
  }
}
