import { beforeEach, describe, expect, it, vi } from 'vitest'

const link = { account: 'old', token: 'aaa.bbb', device: 'device-123' }
let host: { token: () => Promise<string | null> } | null = null
const core = { reconnect: vi.fn(), pause: vi.fn(async () => undefined), allows: () => false }
let account: () => Promise<string | null> = async () => 'old'

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/pintella-demo-browser-test' },
  BrowserWindow: class {},
  nativeImage: {},
  safeStorage: {
    isEncryptionAvailable: () => true,
    decryptString: () => JSON.stringify(link),
    encryptString: (text: string) => Buffer.from(text)
  }
}))
let fileWrite: () => Promise<void> = async () => undefined
let call = vi.fn()
vi.mock('node:fs/promises', () => ({
  readFile: vi.fn(async () => Buffer.from('x')),
  writeFile: vi.fn(() => fileWrite()),
  mkdir: vi.fn(),
  rm: vi.fn()
}))
vi.mock('../../../../octotek-cloud/demo-extension/demo-core.js', () => ({
  WIDTH: 1280,
  HEIGHT: 720,
  createDemoCore: (h: typeof host) => {
    host = h
    return core
  }
}))
vi.mock('../../../shared/browser/guest-lifecycle/browser-guest-web-preferences', () => ({
  ORCA_BROWSER_GUEST_WEB_PREFERENCES: {}
}))
vi.mock('../../browser/sessions/profiles/browser-session-registry', () => ({
  browserSessionRegistry: { getDefaultNewTabProfile: () => ({ id: 'default' }) }
}))
vi.mock('../../browser/backends/offscreen-page-window-lifecycle', () => ({
  endDebuggerSessions: vi.fn()
}))
vi.mock('./meetings-client', () => ({ meetingsServiceUrl: () => 'https://meet.example' }))
vi.mock('./meetings-session', () => ({
  loadState: async () => ({}),
  saveState: async () => undefined,
  meetings: () => ({ call }),
  signedInAccount: () => account()
}))

const { keepDemoBrowser, demoBrowserSignedOut, demoBrowserSignedIn } =
  await import('./meetings-demo-browser')

describe('demo browser sign-out fence', () => {
  beforeEach(() => {
    account = async () => 'old'
    keepDemoBrowser(true)
  })

  it('reconnects nothing while revocation lags, until the next sign-in', async () => {
    expect(await host!.token()).toBe('aaa.bbb')
    await demoBrowserSignedOut()
    // Revocation is slow: the session still reports the old account.
    expect(await host!.token()).toBeNull()
    core.reconnect.mockClear()
    demoBrowserSignedIn()
    expect(core.reconnect).toHaveBeenCalled()
    expect(await host!.token()).toBe('aaa.bbb')
  })

  it('drops a token lookup that was already running when sign-out started', async () => {
    let release: (value: string) => void = () => undefined
    account = () => new Promise((resolve) => (release = resolve))
    const pending = host!.token()
    await demoBrowserSignedOut()
    release('old')
    expect(await pending).toBeNull()
    demoBrowserSignedIn()
  })

  it('drops a first pairing that was still saving when sign-out started', async () => {
    const { readFile } = await import('node:fs/promises')
    vi.mocked(readFile).mockRejectedValueOnce(new Error('not paired yet'))
    call = vi.fn(async () => ({
      url: 'https://meet.example/connect#ccc.ddd',
      device: 'device-456'
    }))
    let saved: () => void = () => undefined
    fileWrite = () => new Promise((resolve) => (saved = resolve))
    await demoBrowserSignedOut()
    demoBrowserSignedIn()
    const first = host!.token()
    await vi.waitFor(() => expect(call).toHaveBeenCalled())
    await demoBrowserSignedOut()
    // A reconnect after sign-out joins the pairing that is still saving.
    const joined = host!.token()
    saved()
    expect(await first).toBeNull()
    expect(await joined).toBeNull()
    fileWrite = async () => undefined
    demoBrowserSignedIn()
  })

  it('never gives a pairing from before sign-out to the next account', async () => {
    const { readFile } = await import('node:fs/promises')
    vi.mocked(readFile).mockRejectedValue(new Error('not paired yet'))
    call = vi.fn(async () => ({
      url: 'https://meet.example/connect#eee.fff',
      device: 'device-789'
    }))
    let saved: () => void = () => undefined
    fileWrite = () => new Promise((resolve) => (saved = resolve))
    await demoBrowserSignedOut()
    demoBrowserSignedIn()
    const old = host!.token()
    await vi.waitFor(() => expect(call).toHaveBeenCalled())
    await demoBrowserSignedOut()
    account = async () => 'new'
    demoBrowserSignedIn()
    // The new account's lookup must not join the old pairing still saving its link.
    call = vi.fn(async () => ({
      url: 'https://meet.example/connect#ggg.hhh',
      device: 'device-999'
    }))
    fileWrite = async () => undefined
    const fresh = host!.token()
    saved()
    expect(await old).toBeNull()
    expect(await fresh).toBe('ggg.hhh')
    vi.mocked(readFile).mockReset()
  })
})
