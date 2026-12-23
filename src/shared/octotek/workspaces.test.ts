import { describe, expect, it } from 'vitest'
import {
  normalizeOctotekWorkspaces,
  octotekWorkspaceConsolePath,
  reconcileActiveWorkspace,
  type OctotekWorkspace
} from './workspaces'

const row = (over: Partial<OctotekWorkspace>): OctotekWorkspace => ({
  id: 'org-1',
  kind: 'team',
  name: 'Acme',
  slug: 'acme',
  role: 'member',
  status: 'active',
  planName: 'Team',
  ...over
})
const personal = row({ id: 'me', kind: 'personal', name: 'Personal', slug: null, role: 'owner' })

describe('normalizeOctotekWorkspaces', () => {
  it('puts Personal first, companies by name, and drops rows it cannot trust', () => {
    const list = normalizeOctotekWorkspaces(
      [
        row({ id: 'z', name: 'zeta' }),
        personal,
        { id: 'broken' },
        { ...row({ id: 'x' }), role: 'root' },
        { ...row({ id: 'y' }), status: 'paused' },
        row({ id: 'other', kind: 'personal', name: 'Someone else' }),
        row({ id: 'a', name: 'Alpha' }),
        row({ id: 'a', name: 'Alpha again' }),
        null
      ],
      'me'
    )
    expect(list.map((workspace) => workspace.id)).toEqual(['me', 'a', 'z'])
  })

  it('makes a Personal entry when the service sends none', () => {
    expect(normalizeOctotekWorkspaces({ not: 'a list' }, 'me')).toEqual([
      { ...personal, planName: '' }
    ])
    expect(normalizeOctotekWorkspaces([row({})], 'me').map((workspace) => workspace.kind)).toEqual([
      'personal',
      'team'
    ])
  })
})

describe('reconcileActiveWorkspace', () => {
  const acme = row({})
  it('defaults to Personal and keeps an active company', () => {
    expect(reconcileActiveWorkspace(null, [personal, acme])).toEqual({
      activeWorkspaceId: 'me',
      activeWorkspace: personal,
      fallback: null
    })
    expect(reconcileActiveWorkspace('org-1', [personal, acme])).toEqual({
      activeWorkspaceId: 'org-1',
      activeWorkspace: acme,
      fallback: null
    })
  })

  it('falls back to Personal, with the reason, when the company is gone or not active', () => {
    expect(reconcileActiveWorkspace('org-1', [personal])).toEqual({
      activeWorkspaceId: 'me',
      activeWorkspace: personal,
      fallback: { workspaceId: 'org-1', reason: 'not-found' }
    })
    for (const status of ['suspended', 'scheduled_deletion'] as const) {
      expect(reconcileActiveWorkspace('org-1', [personal, row({ status })])).toEqual({
        activeWorkspaceId: 'me',
        activeWorkspace: personal,
        fallback: { workspaceId: 'org-1', reason: 'not-active' }
      })
    }
  })
})

describe('octotekWorkspaceConsolePath', () => {
  it('is only for owners and admins of a company with a plain slug', () => {
    expect(octotekWorkspaceConsolePath(row({ role: 'admin' }))).toBe('/company/acme')
    expect(octotekWorkspaceConsolePath(row({ role: 'owner' }))).toBe('/company/acme')
    expect(octotekWorkspaceConsolePath(row({ role: 'member' }))).toBeNull()
    expect(octotekWorkspaceConsolePath(row({ role: 'admin', slug: '../admin' }))).toBeNull()
    expect(octotekWorkspaceConsolePath(row({ role: 'admin', slug: 'a/b?x' }))).toBeNull()
    expect(octotekWorkspaceConsolePath(personal)).toBeNull()
  })
})
