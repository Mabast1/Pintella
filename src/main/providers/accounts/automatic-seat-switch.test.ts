import { afterEach, expect, it, vi } from 'vitest'
import { installClaudeProfileRouter } from '../../claude-accounts/profiles/routing/claude-profile-installed-router'
import { HOST_TEST_SESSION as SESSION } from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import { eventually } from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig-provider.test-fixture'
import { createRenewalRig, HOUR, NOW } from './automatic-switch-renewal.test-fixture'

// The rig's adapter already starts on the seat's account but has no sign-in to prove it with.
vi.mock(
  '../../native-chat/agent-session-wire/acquisition/structured-agent-session-account-seat',
  () => ({ accountSeatTarget: () => undefined })
)

let open: Awaited<ReturnType<typeof createRenewalRig>> | undefined

afterEach(async () => {
  vi.restoreAllMocks()
  await open?.dispose()
  open = undefined
  installClaudeProfileRouter(undefined)
})

it.each(['codex', 'claude'] as const)(
  "passes over a stand-in that turns out signed out for a colleague's own %s account",
  async (provider) => {
    const t = (open = await createRenewalRig(
      provider,
      ['selected', 'a', 'b', 'c'],
      'selected',
      {},
      'a'
    ))
    vi.spyOn(Date, 'now').mockImplementation(t.now)
    t.updateSettings({ pausedAccounts: { [provider]: ['selected'] } })
    await t.stop(SESSION, NOW + HOUR, NOW + 10)
    t.enable()
    await t.sweep()
    await eventually(() => expect(t.sends()).toBe(1))
    expect(t.current()).toBe('b')
    await t.acceptLast(SESSION)
    await t.stop(SESSION, 'signed-out', NOW + 1001, false, 'refused-b', true)
    t.setClock(NOW + 2000)
    await t.sweep()
    await eventually(() => expect(t.sends()).toBe(2))
    expect(t.current()).toBe('c')

    // With no stand-in left it waits for its own account, and is back there at the reset.
    await t.acceptLast(SESSION)
    await t.stop(SESSION, 'signed-out', NOW + 2001, false, 'refused-c', true)
    t.setClock(NOW + 3000)
    await t.sweep()
    expect([t.sends(), t.current()]).toEqual([2, 'a'])
    t.setClock(NOW + HOUR + 3 * 60_000)
    await t.sweep()
    await eventually(() => expect(t.sends()).toBe(3))
    expect([t.current(), t.active(), t.moves]).toEqual(['a', 'selected', []])
  }
)
