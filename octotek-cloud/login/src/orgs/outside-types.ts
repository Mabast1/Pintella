// Outside AI apps (Claude, ChatGPT and others): the contract with migration 0011. Re-exported by ./types.
import type { RequestContext, StaffActor } from './types'

/** `local` is any app that runs on the person's own computer. */
export type OutsideApp = 'claude' | 'chatgpt' | 'local'

export type OutsideConnection = {
  id: string
  app: OutsideApp
  /** What the app calls itself. Only a hint: anyone can pick any name. */
  clientName: string
  userId: string
  email: string | null
  createdAt: string
  lastUsedAt: string | null
  expiresAt: string
  requests: number
}

export type OutsideAccess = {
  /** Usable right now: OctoTEK and the organization both have it on. */
  on: boolean
  staffOn: boolean
  orgOn: boolean
  localOn: boolean
  /** The next three are for owners and admins; everyone else gets null. */
  requestedAt: string | null
  requestedBy: string | null
  departments: Array<{ id: string; name: string; keptOut: boolean }> | null
  /** Everyone's for owners and admins, otherwise only the caller's own. */
  connections: OutsideConnection[]
}

/** A sign-in an app has started and is waiting for the person's yes. */
export type OutsideSignIn = {
  id: string
  app: OutsideApp
  clientName: string
  returnHost: string
  /** Why this person may not connect it, or null when they may. */
  refusal: 'org_not_found' | 'outside_off' | 'forbidden' | 'app_not_allowed' | null
  /** Null for someone who is not in the organization. */
  orgName: string | null
  keepsSomeOut: boolean
}

export type SourcePassage = {
  chunkIndex: number
  heading: string | null
  pageFrom: number | null
  content: string
}
export type SourceView = { title: string; path: string[]; passages: SourcePassage[] }

/** Called as the signed-in person, like OrgStore. */
export interface OutsideStore {
  get(accessToken: string, orgId: string): Promise<OutsideAccess>
  /** Asks OctoTEK to switch it on. Owners and admins. */
  ask(
    accessToken: string,
    orgId: string,
    note: string,
    ctx?: RequestContext
  ): Promise<OutsideAccess>
  /** Owners and admins, once OctoTEK has it on. Switching something off ends its connections. */
  update(
    accessToken: string,
    orgId: string,
    settings: { on: boolean; local: boolean; keptOut: string[] },
    ctx?: RequestContext
  ): Promise<OutsideAccess>
  disconnect(
    accessToken: string,
    orgId: string,
    connectionId: string,
    ctx?: RequestContext
  ): Promise<OutsideAccess>
  signIn(accessToken: string, signInId: string): Promise<OutsideSignIn>
  approve(accessToken: string, signInId: string, codeHash: string): Promise<void>
  /** The part of a file an app's answer points to, with the person's own access. */
  source(accessToken: string, orgId: string, itemId: string, at: number): Promise<SourceView>
}

export type StaffOutsideState = {
  staffOn: boolean
  orgOn: boolean
  changedAt: string | null
  changedBy: string | null
  requestedAt: string | null
  requestedBy: string | null
  requestNote: string | null
  connections: number
}

export type StaffOutsideRequest = {
  orgId: string
  orgName: string
  requestedAt: string
  requestedBy: string | null
  requestNote: string | null
}

/** Called by the staff portal with the service's secret key. */
export interface StaffOutsideStore {
  get(orgId: string): Promise<StaffOutsideState | null>
  requests(): Promise<StaffOutsideRequest[]>
  set(staff: StaffActor, orgId: string, on: boolean): Promise<StaffOutsideState>
}
