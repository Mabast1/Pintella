// Types for demo-core.js, for the Pintella™ app, which runs the same core in its own browser.
export declare const WIDTH: number
export declare const HEIGHT: number

export type DemoPage = {
  meetingId: string
  botId: string
  name: string
  url?: string
  tabId?: number
  earlier?: number[]
  /** Host-defined: which of the host's pages belong to this demo. */
  group?: number
}

export type DemoCoreHost = {
  service: string
  mac: boolean
  app?: boolean
  name: () => string
  token: () => Promise<string | null | undefined>
  forgetToken: () => Promise<unknown> | unknown
  openDemo: (demo: DemoPage) => Promise<{ tabId: number; group?: number }>
  prepare: (demo: DemoPage) => Promise<unknown> | unknown
  navigated: (demo: DemoPage) => Promise<unknown> | unknown
  ended: (demo: DemoPage) => Promise<unknown> | unknown
  joined: (demo: DemoPage, tabId: number) => Promise<unknown> | unknown
  alive: (tabId: number) => Promise<boolean> | boolean
  attach: (tabId: number) => Promise<unknown> | unknown
  /** Called once a page is attached and its sites are enforced. */
  attached?: (tabId: number) => Promise<unknown> | unknown
  detach: (tabId: number) => Promise<unknown> | unknown
  send: (tabId: number, method: string, params?: object) => Promise<unknown>
  fitPicture: (base64: string, width: number, height: number) => Promise<string> | string
  status: (state: { connected: boolean; demo: { name: string; url?: string } | null }) => void
}

export type DemoCore = {
  reconnect: (fresh?: boolean) => void
  pause: () => Promise<void>
  disconnect: () => Promise<void>
  stopDemo: (reason: string | null) => Promise<void>
  demo: () => DemoPage | null
  /** Whether the running demo may open this address. */
  allows: (url: string) => boolean
  connected: () => boolean
  onEvent: (tabId: number | undefined, method: string, params: unknown) => void
  onDetach: (tabId: number | undefined, reason: string) => void
  onTabCreated: (tabId: number | undefined, openerTabId: number | undefined) => void
  onTabRemoved: (tabId: number) => Promise<void> | void
}

export declare function createDemoCore(host: DemoCoreHost): DemoCore
