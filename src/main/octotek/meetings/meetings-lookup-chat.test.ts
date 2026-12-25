// Security boundary: a lookup chat acts for whoever started it, so a guest in the call must never
// continue the chat that acts for the owner.
import { expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: {}, BrowserWindow: {} }))

import { callChatKey } from './meetings-lookups'

it('keeps the owner and guests of a call in separate lookup chats', () => {
  const call = { meetingId: 'm1', botId: 'b1' }
  expect(callChatKey({ ...call, asOwner: true })).toBe('m1:b1:owner')
  expect(callChatKey({ ...call, asOwner: false })).toBe('m1:b1:guest')
})
