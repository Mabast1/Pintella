import { expect, it } from 'vitest'
import type { AccountSeatChat } from '../../providers/accounts/account-seat'
import { HOST_TEST_LOCATION } from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import { makeTestBot } from '../core/bot.test-fixture'
import { createBotAccountSeats } from './bot-account-seat'

const saved = (id: string) => ({
  id,
  email: `${id}@home.example`,
  managedAuthPath: `/accounts/${id}`,
  createdAt: 1,
  updatedAt: 1,
  lastAuthenticatedAt: 1
})

function seats(bots = [makeTestBot({ id: 'scout', folderWorkspaceId: 'scout-home' })]) {
  return createBotAccountSeats({
    store: () => ({
      getBots: () => bots,
      getFolderWorkspace: () => undefined,
      peekWorktreeMetaForHost: () => undefined,
      getWorktreeLineage: () => undefined,
      getWorkspaceLineage: () => undefined,
      getCrossStoreWorkspaceLineage: () => undefined
    }),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a seat reads only the ids and sign-in state of these accounts.
    settings: () => ({ claudeManagedAccounts: [saved('work'), saved('home')] }) as never,
    rateLimits: () => null,
    memberBotId: () => null
  })
}

const chat = (patch: Partial<AccountSeatChat> = {}): AccountSeatChat => ({
  sessionId: 'chat-1',
  provider: 'claude',
  location: HOST_TEST_LOCATION,
  chatAccounts: { claude: 'home' },
  ...patch
})

it('seats a chat on its own account and leaves every other chat to the computer', () => {
  const { seatOf } = seats()
  expect(seatOf(chat())).toEqual({
    owner: 'chat:chat-1',
    provider: 'claude',
    accountId: 'home',
    chosenId: 'home'
  })
  expect(seatOf(chat({ chatAccounts: { claude: null } }))).toMatchObject({ accountId: null })
  expect(seatOf(chat({ chatAccounts: undefined }))).toBeUndefined()
  expect(seatOf(chat({ chatAccounts: { codex: 'home' } }))).toBeUndefined()
})

it('stops on a removed account instead of moving to another', () => {
  expect(seats().seatOf(chat({ chatAccounts: { claude: 'gone' } }))).toMatchObject({
    owner: 'chat:chat-1',
    chosenId: 'gone',
    unavailable: true
  })
})

it("follows the colleague in a colleague's chat, whatever the chat itself names", () => {
  const location = { ...HOST_TEST_LOCATION, workspaceId: 'folder:scout-home' }
  expect(seats().seatOf(chat({ location }))).toBeUndefined()
  const scout = makeTestBot({
    id: 'scout',
    folderWorkspaceId: 'scout-home',
    providerAccount: { provider: 'claude', accountId: 'work', email: 'work@home.example' }
  })
  expect(seats([scout]).seatOf(chat({ location }))).toMatchObject({
    owner: 'bot:scout',
    accountId: 'work'
  })
})

it('has no seat in WSL or on another machine', () => {
  const { seatOf } = seats()
  for (const location of [
    { ...HOST_TEST_LOCATION, wslDistro: 'Ubuntu' },
    { ...HOST_TEST_LOCATION, executionHostId: 'ssh:box' as const }
  ]) {
    expect(seatOf(chat({ location }))).toBeUndefined()
  }
})
