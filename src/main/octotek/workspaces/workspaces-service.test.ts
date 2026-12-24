import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { OctotekWorkspaces, type WorkspacesAccount } from './workspaces-service'

const PERSONAL = (userId: string) => ({
  id: userId,
  kind: 'personal',
  name: 'Personal',
  slug: null,
  status: 'active',
  planName: 'Individual',
  role: 'owner'
})
const ACME = {
  id: 'org-acme',
  kind: 'team',
  name: 'Acme',
  slug: 'acme',
  status: 'active',
  planName: 'Team',
  role: 'admin'
}

async function computer(statePath?: string) {
  const world: {
    userId: string | null
    apiBaseUrl: string
    status: number
    orgs: Record<string, unknown[]>
    calls: number
    opened: string[]
    clock: number
  } = {
    userId: 'user-1',
    apiBaseUrl: 'https://login.test',
    status: 200,
    orgs: { 'user-1': [PERSONAL('user-1'), ACME] },
    calls: 0,
    opened: [],
    clock: 1_000
  }
  const path = statePath ?? join(await mkdtemp(join(tmpdir(), 'octotek-workspaces-')), 'state.json')
  const account = (): WorkspacesAccount | null => {
    const userId = world.userId
    return userId === null
      ? null
      : {
          userId,
          apiBaseUrl: world.apiBaseUrl,
          withAccessToken: async (operation) => ({ value: await operation(`token-${userId}`) })
        }
  }
  const service = new OctotekWorkspaces({
    statePath: path,
    fetch: async (url, init) => {
      world.calls += 1
      expect(url).toBe(`${world.apiBaseUrl}/v1/orgs`)
      const token = new Headers(init.headers).get('authorization')?.replace('Bearer token-', '')
      return new Response(JSON.stringify({ organizations: world.orgs[token ?? ''] ?? [] }), {
        status: world.status
      })
    },
    getAccount: async () => account(),
    openExternal: async (url) => {
      world.opened.push(url)
    },
    now: () => world.clock
  })
  return { service, world, path }
}

describe('OctotekWorkspaces', () => {
  it('defaults to Personal, switches to a company and remembers it', async () => {
    const first = await computer()
    const loaded = await first.service.refresh()
    expect(loaded.workspaces.map((workspace) => workspace.id)).toEqual(['user-1', 'org-acme'])
    expect(loaded.activeWorkspaceId).toBe('user-1')

    expect((await first.service.select('org-nowhere')).activeWorkspaceId).toBe('user-1')
    expect((await first.service.select('org-acme')).activeWorkspaceId).toBe('org-acme')

    // A restart offline still shows the list and the choice.
    const second = await computer(first.path)
    second.world.status = 500
    const offline = await second.service.refresh()
    expect(offline.activeWorkspace?.name).toBe('Acme')
    expect(offline.problem).toBe('failed')
  })

  it('never carries one account’s choice or list to another', async () => {
    const { service, world, path } = await computer()
    await service.refresh()
    await service.select('org-acme')

    world.userId = 'user-2'
    world.orgs['user-2'] = [PERSONAL('user-2')]
    const before = await service.getStatus()
    expect(before.workspaces.map((workspace) => workspace.id)).toEqual(['user-2'])
    expect(before.activeWorkspaceId).toBe('user-2')
    const other = await service.refresh()
    expect(other.activeWorkspaceId).toBe('user-2')
    expect((await service.select('org-acme')).activeWorkspaceId).toBe('user-2')

    world.userId = null
    const signedOut = await service.getStatus()
    expect(signedOut.signedIn).toBe(false)
    expect(signedOut.workspaces).toEqual([])
    expect(signedOut.activeWorkspace).toBeNull()

    world.userId = 'user-1'
    expect((await service.getStatus()).activeWorkspaceId).toBe('org-acme')
    const saved = JSON.parse(await readFile(path, 'utf8'))
    expect(saved.accounts['user-1'].activeWorkspaceId).toBe('org-acme')
    expect(saved.accounts['user-2'].activeWorkspaceId).toBe('user-2')
  })

  it('goes back to Personal, and says why until the next choice, when the company is gone or suspended', async () => {
    const { service, world } = await computer()
    await service.refresh()
    await service.select('org-acme')

    world.orgs['user-1'] = [PERSONAL('user-1'), { ...ACME, status: 'suspended' }]
    const suspended = await service.refresh()
    expect(suspended.activeWorkspaceId).toBe('user-1')
    expect(suspended.fallback).toEqual({ name: 'Acme', reason: 'not-active' })
    expect((await service.select('org-acme')).activeWorkspaceId).toBe('user-1')
    expect((await service.refresh()).fallback).toEqual({ name: 'Acme', reason: 'not-active' })
    expect((await service.select('user-1')).fallback).toBeUndefined()

    world.orgs['user-1'] = [PERSONAL('user-1'), ACME]
    await service.refresh()
    await service.select('org-acme')
    world.orgs['user-1'] = [PERSONAL('user-1')]
    const removed = await service.refresh()
    expect(removed.activeWorkspaceId).toBe('user-1')
    expect(removed.fallback).toEqual({ name: 'Acme', reason: 'not-found' })
  })

  it('hides the feature when the service has it off, and keeps the choice for later', async () => {
    const { service, world } = await computer()
    await service.refresh()
    await service.select('org-acme')

    world.status = 404
    const off = await service.refresh()
    expect(off.available).toBe(false)
    expect(off.workspaces).toEqual([])
    expect(off.activeWorkspace).toBeNull()

    world.status = 200
    expect((await service.refresh()).activeWorkspaceId).toBe('org-acme')
  })

  it('shares one load between overlapping calls and waits ten minutes before another', async () => {
    const { service, world } = await computer()
    await Promise.all([service.refresh(), service.refresh(), service.getStatus()])
    expect(world.calls).toBe(1)

    world.clock += 9 * 60_000
    await service.getStatus()
    expect(world.calls).toBe(1)
    world.clock += 60_000
    await service.getStatus()
    await service.refresh()
    expect(world.calls).toBe(2)
  })

  it('opens the console only for a company’s owners and admins, over https', async () => {
    const { service, world } = await computer()
    world.orgs['user-1'] = [
      PERSONAL('user-1'),
      ACME,
      { ...ACME, id: 'org-beta', name: 'Beta', slug: 'beta', role: 'member' }
    ]
    await service.refresh()
    expect(await service.openConsole('org-acme')).toBe(true)
    expect(await service.openConsole('org-beta')).toBe(false)
    expect(await service.openConsole('user-1')).toBe(false)
    expect(await service.openConsole('org-unknown')).toBe(false)
    world.apiBaseUrl = 'http://login.test'
    expect(await service.openConsole('org-acme')).toBe(false)
    // Plain http is only for a service on this computer.
    world.apiBaseUrl = 'http://127.0.0.1:8788'
    expect(await service.openConsole('org-acme', 'groups')).toBe(true)
    world.apiBaseUrl = 'http://localhost.evil.test'
    expect(await service.openConsole('org-acme')).toBe(false)
    expect(world.opened).toEqual([
      'https://login.test/company/acme',
      'http://127.0.0.1:8788/company/acme/groups'
    ])
  })
})
