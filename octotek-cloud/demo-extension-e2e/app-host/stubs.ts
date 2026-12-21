// Stand-ins for the app's sign-in and browser profiles: the local worker and a test JWT.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SERVICE = process.env.MEETINGS_URL || 'http://127.0.0.1:8787'
const JWT = readFileSync(process.env.JWT_FILE || join(__dirname, '..', 'jwt.txt'), 'utf8').trim()

export const meetingsServiceUrl = () => SERVICE
export const signedInAccount = async () => 'test-account'
export const meetings = () => ({
  async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const response = await fetch(SERVICE + path, {
      method,
      headers: { authorization: `Bearer ${JWT}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    })
    return (await response.json()) as T
  }
})
export const browserSessionRegistry = {
  getDefaultNewTabProfile: () => ({ id: 'default', partition: 'persist:demo-app-test' }),
  needsSessionInitialization: () => false,
  ensureSessionInitialized: async () => undefined
}
export function endDebuggerSessions(win: {
  webContents: { debugger: { isAttached(): boolean; detach(): void } }
}) {
  if (win.webContents.debugger.isAttached()) win.webContents.debugger.detach()
}
const state: { demoBrowserOff?: boolean } = {}
export const loadState = async () => state
export const saveState = async () => undefined
