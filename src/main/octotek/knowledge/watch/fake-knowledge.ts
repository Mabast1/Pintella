// A small stand-in for the knowledge service, with the rules watched folders depend on.
import type { KbItem, KbResult } from '../../../../shared/octotek/knowledge'
import type { WatchCalls } from './watch-target'

type Row = {
  id: string
  parentId: string | null
  name: string
  kind: KbItem['kind']
  sha: string | null
  versions: number
  trashed: boolean
}

const no = (error: string): KbResult<never> => ({ ok: false, error })

export class FakeKnowledge {
  rows: Row[] = [
    {
      id: 'target',
      parentId: null,
      name: 'Operations',
      kind: 'department',
      sha: null,
      versions: 0,
      trashed: false
    }
  ]
  /** When set, every call answers this. */
  down: string | null = null
  log: string[] = []

  private next = 0
  private live = (id: string): Row | null => {
    const row = this.rows.find((candidate) => candidate.id === id)
    return row && !row.trashed && (row.parentId === null || this.live(row.parentId)) ? row : null
  }
  private item = (row: Row): KbItem =>
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the pass reads only these fields.
    ({
      id: row.id,
      parentId: row.parentId,
      name: row.name,
      kind: row.kind,
      trashedAt: this.live(row.id) ? null : '2026-01-01'
    }) as KbItem
  private child = (parentId: string, name: string): Row | undefined =>
    this.rows.find(
      (row) =>
        row.parentId === parentId && !row.trashed && row.name.toLowerCase() === name.toLowerCase()
    )

  /** Paths of what is there, below the target. */
  tree(): string[] {
    const path = (row: Row): string =>
      row.parentId === null || row.parentId === 'target'
        ? row.name
        : `${path(this.rows.find((parent) => parent.id === row.parentId)!)}/${row.name}`
    return this.rows
      .filter((row) => row.id !== 'target' && this.live(row.id))
      .map((row) => (row.kind === 'file' ? `${path(row)}@${row.versions}` : `${path(row)}/`))
      .sort()
  }

  add(parentId: string, name: string, kind: Row['kind'], sha: string | null = null): Row {
    const row: Row = {
      id: `item-${(this.next += 1)}`,
      parentId,
      name,
      kind,
      sha,
      versions: sha ? 1 : 0,
      trashed: false
    }
    this.rows.push(row)
    return row
  }

  calls: WatchCalls = async (operation) => {
    if (this.down) {
      return no(this.down)
    }
    return operation({
      get: async (id) => {
        const row = this.rows.find((candidate) => candidate.id === id)
        return row ? { ok: true, value: this.item(row) } : no('item_not_found')
      },
      list: async ({ parentId } = {}) => ({
        ok: true,
        value: this.rows.filter((row) => row.parentId === parentId && !row.trashed).map(this.item)
      }),
      createFolder: async (parentId, name) => {
        if (!parentId || !this.live(parentId)) {
          return no('item_not_found')
        }
        return this.child(parentId, name)
          ? no('name_taken')
          : { ok: true, value: this.item(this.add(parentId, name, 'folder')) }
      },
      upload: async (target, file) => {
        this.log.push(`upload ${file.name}`)
        let row: Row | undefined
        if ('itemId' in target) {
          row = this.live(target.itemId) ?? undefined
          if (!row) {
            return no('item_not_found')
          }
          if (row.sha === file.sha256) {
            return no('duplicate_file')
          }
          row.sha = file.sha256
          row.versions += 1
        } else {
          if (!this.live(target.parentId)) {
            return no('item_not_found')
          }
          if (
            this.rows.some(
              (other) =>
                other.parentId === target.parentId && !other.trashed && other.sha === file.sha256
            )
          ) {
            return no('duplicate_file')
          }
          if (this.child(target.parentId, file.name)) {
            return no('name_taken')
          }
          row = this.add(target.parentId, file.name, 'file', file.sha256)
        }
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the pass reads only the item.
        return { ok: true, value: { item: this.item(row) } } as Awaited<
          ReturnType<Parameters<Parameters<WatchCalls>[0]>[0]['upload']>
        >
      },
      rename: async (id, name) => {
        const row = this.live(id)
        if (!row) {
          return no('item_not_found')
        }
        const other = this.child(row.parentId!, name)
        if (other && other !== row) {
          return no('name_taken')
        }
        this.log.push(`rename ${row.name} ${name}`)
        row.name = name
        return { ok: true, value: this.item(row) }
      },
      move: async (id, parentId) => {
        const row = this.live(id)
        if (!row || !this.live(parentId)) {
          return no('item_not_found')
        }
        const other = this.child(parentId, row.name)
        if (other && other !== row) {
          return no('name_taken')
        }
        this.log.push(`move ${row.name}`)
        row.parentId = parentId
        return { ok: true, value: this.item(row) }
      },
      trash: async (id) => {
        const row = this.live(id)
        if (!row) {
          return no('item_not_found')
        }
        this.log.push(`trash ${row.name}`)
        row.trashed = true
        return { ok: true, value: this.item(row) }
      }
    })
  }
}
