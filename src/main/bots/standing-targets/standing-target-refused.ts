/** A read or step that never left the app, or that the other side refused outright: nothing changed.
 *  Any other error during a step counts as "may have happened". */
export class StandingTargetRefused extends Error {
  override name = 'StandingTargetRefused'
}
