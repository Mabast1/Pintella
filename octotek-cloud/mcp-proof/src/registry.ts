import { DurableObject } from 'cloudflare:workers'
import type { AppId } from './apps'
import type { OrgSlug } from './library'

const DAY = 86_400_000
export const TOTAL_DAYS = 90
export const IDLE_DAYS = 30
export const PER_MINUTE = 60
export const DOCS_PER_DAY = 500

export type Connection = {
  id: string
  org: OrgSlug
  person: string
  app: AppId
  clientId: string
  createdAt: number
  lastUsedAt: number
  requests: number
}

export type OrgSettings = { on: boolean; local: boolean; keptOut: string[]; blocked: string[] }
export type Refusal = 'ended' | 'off' | 'blocked'
export type Admission =
  | { ok: true; person: string; settings: OrgSettings }
  | { ok: false; reason: Refusal }
export type Event = { at: number; org: string; who: string; what: string }

const DEFAULTS: OrgSettings = { on: true, local: true, keptOut: ['pricing'], blocked: [] }

/** The record of truth. One object, so a disconnect counts from the very next request. */
export class Registry extends DurableObject {
  constructor(state: DurableObjectState, env: unknown) {
    super(state, env as never)
    state.storage.sql.exec(`
      create table if not exists connections (id text primary key, org text not null,
        person text not null, app text not null, client_id text not null,
        created_at integer not null, last_used_at integer not null, requests integer not null);
      create table if not exists settings (org text primary key, value text not null);
      create table if not exists reads (connection text not null, day integer not null,
        doc text not null, primary key (connection, day, doc));
      create table if not exists events (n integer primary key autoincrement, at integer not null,
        org text not null, who text not null, what text not null);`)
  }

  private get sql() {
    return this.ctx.storage.sql
  }

  settings(org: OrgSlug): OrgSettings {
    const [row] = this.sql.exec<{ value: string }>('select value from settings where org = ?', org)
    return row ? (JSON.parse(row.value) as OrgSettings) : structuredClone(DEFAULTS)
  }

  /** Turning access off, or an app type or person, ends the connections it covers for good. */
  saveSettings(org: OrgSlug, next: OrgSettings): void {
    this.sql.exec(
      'insert into settings values (?, ?) on conflict (org) do update set value = excluded.value',
      org,
      JSON.stringify(next)
    )
    for (const row of this.connections(org)) {
      if (!next.on || next.blocked.includes(row.person) || (row.app === 'local' && !next.local)) {
        this.disconnect(row.id, 'settings')
      }
    }
  }

  addConnection(entry: Pick<Connection, 'org' | 'person' | 'app' | 'clientId'>): string {
    const id = crypto.randomUUID()
    const now = Date.now()
    this.sql.exec(
      'insert into connections values (?, ?, ?, ?, ?, ?, ?, 0)',
      id,
      entry.org,
      entry.person,
      entry.app,
      entry.clientId,
      now,
      now
    )
    this.note(entry.org, `${entry.person} / ${entry.app}`, `connected as ${entry.clientId}`)
    return id
  }

  connections(org: OrgSlug): Connection[] {
    return this.sql
      .exec<Record<string, never>>(
        `select id, org, person, app, client_id as clientId, created_at as createdAt,
           last_used_at as lastUsedAt, requests from connections where org = ? order by created_at`,
        org
      )
      .toArray() as unknown as Connection[]
  }

  disconnect(id: string, by: string): void {
    const [row] = this.sql.exec<{ org: string; person: string; app: string }>(
      'delete from connections where id = ? returning org, person, app',
      id
    )
    if (row) {
      this.sql.exec('delete from reads where connection = ?', id)
      this.note(row.org, `${row.person} / ${row.app}`, `disconnected by ${by}`)
    }
  }

  /** Every request and every ticket renewal passes here. */
  admit(id: string, org: OrgSlug, now = Date.now()): Admission {
    const [row] = this.sql.exec<{ person: string; created_at: number; last_used_at: number }>(
      'select person, created_at, last_used_at from connections where id = ? and org = ?',
      id,
      org
    )
    if (!row) {
      return { ok: false, reason: 'ended' }
    }
    if (now > row.created_at + TOTAL_DAYS * DAY || now > row.last_used_at + IDLE_DAYS * DAY) {
      this.disconnect(id, 'time limit')
      return { ok: false, reason: 'ended' }
    }
    const settings = this.settings(org)
    if (!settings.on) {
      return { ok: false, reason: 'off' }
    }
    if (settings.blocked.includes(row.person)) {
      return { ok: false, reason: 'blocked' }
    }
    this.sql.exec('update connections set last_used_at = ? where id = ?', now, id)
    return { ok: true, person: row.person, settings }
  }

  /** Counts one tool use. False means the connection is over its speed limit. */
  use(id: string, org: OrgSlug, who: string, what: string, now = Date.now()): boolean {
    const recent = this.sql
      .exec<{ n: number }>(
        'select count(*) as n from events where who = ? and at > ?',
        `use ${id}`,
        now - 60_000
      )
      .one().n
    if (recent >= PER_MINUTE) {
      return false
    }
    this.sql.exec('update connections set requests = requests + 1 where id = ?', id)
    this.sql.exec(
      'insert into events (at, org, who, what) values (?, ?, ?, ?)',
      now,
      org,
      `use ${id}`,
      `${who}: ${what}`
    )
    return true
  }

  /** False once a connection has opened too many different documents in a day. */
  open(id: string, doc: string, limit = DOCS_PER_DAY, now = Date.now()): boolean {
    const day = Math.floor(now / DAY)
    this.sql.exec('insert or ignore into reads values (?, ?, ?)', id, day, doc)
    const { n } = this.sql
      .exec<{ n: number }>(
        'select count(*) as n from reads where connection = ? and day = ?',
        id,
        day
      )
      .one()
    return n <= limit
  }

  /** Ten wrong passcodes in ten minutes stop everyone, which is enough for a test service. */
  mayTryPasscode(now = Date.now()): boolean {
    const { n } = this.sql
      .exec<{ n: number }>(
        "select count(*) as n from events where who = 'passcode' and at > ?",
        now - 600_000
      )
      .one()
    return n < 10
  }

  wrongPasscode(): void {
    this.note('-', 'passcode', 'wrong passcode')
  }

  note(org: string, who: string, what: string): void {
    this.sql.exec(
      'insert into events (at, org, who, what) values (?, ?, ?, ?)',
      Date.now(),
      org,
      who,
      what.slice(0, 600)
    )
    this.sql.exec('delete from events where n <= (select max(n) from events) - 2000')
  }

  events(org: OrgSlug): Event[] {
    return this.sql
      .exec<Event>(
        "select at, org, who, what from events where org in (?, '-') order by n desc limit 60",
        org
      )
      .toArray()
  }
}
