import { isStandingAutomation } from './standing-instruction-automations'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'

const reconciled = new WeakSet<OrcaRuntimeService>()

/** Puts right what a crash left between an instruction and its watcher, on the first tick. */
export async function reconcileStandingInstructionsOnce(
  runtime: OrcaRuntimeService
): Promise<void> {
  if (reconciled.has(runtime)) {
    return
  }
  reconciled.add(runtime)
  if (
    runtime.parts.bots.standing.store.all().length === 0 &&
    !runtime.parts.commands.automations.listForScope().automations.some(isStandingAutomation)
  ) {
    return
  }
  try {
    const { standingDeskOf } = await import('./standing-instruction-desk-runtime')
    await standingDeskOf(runtime).reconcile()
  } catch (error) {
    reconciled.delete(runtime)
    throw error
  }
}
