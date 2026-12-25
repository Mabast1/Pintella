// Pintella: how meetings.* RPC methods reach the desktop's meetings modules. The headless backend runs
// the same methods without Electron, so the desktop installs the loader and others get none.
import type * as MeetingsModules from './meetings-for-rpc'

export type MeetingsForRpc = typeof MeetingsModules

let loader: (() => Promise<MeetingsForRpc>) | null = null

export function installMeetingsForRpc(load: () => Promise<MeetingsForRpc>): void {
  loader = load
}

/** Null on a host with no desktop sign-in, such as the headless server. */
export function meetingsForRpc(): Promise<MeetingsForRpc | null> {
  return loader ? loader() : Promise.resolve(null)
}
