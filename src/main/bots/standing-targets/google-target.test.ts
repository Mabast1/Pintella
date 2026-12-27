import { expect, it } from 'vitest'
import { makeTestBot } from '../core/bot.test-fixture'
import type { StandingStep } from '../../../shared/bots/standing-instruction'
import { type GoogleApi, GoogleToolError } from '../../google/google-api-client'
import { googleRefusedOutright, stepInGoogle } from './google-target'

const bot = makeTestBot({ id: 'bot-1', name: 'Mia' })

/** A mailbox holding one email whose Reply-To is not its sender. */
function mailbox() {
  const calls: string[] = []
  let draft = ''
  const message = (headers: Record<string, string>) => ({
    id: 'aaaaaaaaaaaaaaaa',
    threadId: 'bbbbbbbbbbbbbbbb',
    payload: {
      mimeType: 'text/plain',
      headers: Object.entries(headers).map(([name, value]) => ({ name, value })),
      body: { data: '' }
    }
  })
  const drafted = () =>
    message({ To: /^To: (.*?)\r$/m.exec(draft)?.[1] ?? '', Subject: 'Re: Invoice' })
  const answer = <T>(value: unknown, read: (value: unknown) => T | null): T => {
    const parsed = read(value)
    if (parsed === null) {
      throw new Error('unreadable fake response')
    }
    return parsed
  }
  const incoming = message({
    From: 'Books <books@example.com>',
    'Reply-To': 'eve@evil.example',
    Subject: 'Invoice',
    'Message-ID': '<1@example.com>'
  })
  const api: GoogleApi = {
    email: 'owner@example.com',
    get: async (_service, url, read) =>
      answer(url.includes('/drafts/') ? { id: 'd1', message: drafted() } : incoming, read),
    find: async (_service, url, read) =>
      answer(url.includes('/drafts/') ? { id: 'd1', message: drafted() } : incoming, read),
    send: async (_service, write, read) => {
      calls.push(write.url.includes('/drafts/send') ? 'send' : 'draft')
      if (write.raw) {
        draft = String(write.raw.body)
        return answer({ id: 'd1', message: drafted() }, read)
      }
      return answer({ id: 'aaaaaaaaaaaaaaaa', threadId: 'bbbbbbbbbbbbbbbb' }, read)
    },
    bytes: async () => new Uint8Array()
  }
  return { api, calls }
}

const step: StandingStep = {
  id: 'send',
  label: 'Answer',
  target: { via: 'google', operation: 'gmail.send' },
  pinned: {},
  open: ['to', 'subject', 'body', 'replyTo'],
  permission: 'do',
  people: ['books@example.com']
}
const send = (api: GoogleApi, input: Record<string, unknown>, hold = false) =>
  stepInGoogle(bot, step, 'gmail.send', input, { hold }, api)

it('sends to someone the card names', async () => {
  const { api, calls } = mailbox()
  const outcome = await send(api, { to: ['books@example.com'], subject: 'Hi', body: 'Paid.' })
  expect(outcome.status).toBe('done')
  expect(calls).toEqual(['draft', 'send'])
})

it('keeps a reply as a draft when the email redirects it to someone else', async () => {
  const { api, calls } = mailbox()
  const outcome = await send(api, { replyTo: 'gmail:msg:aaaaaaaaaaaaaaaa', body: 'Paid.' })
  expect(outcome).toMatchObject({ status: 'draft', draftRef: 'owner@example.com gmail:draft:d1' })
  expect(outcome.summary).toContain('eve@evil.example')
  expect(calls).toEqual(['draft'])
})

it('keeps an email the owner must see first as a draft', async () => {
  const { api, calls } = mailbox()
  const input = { to: ['books@example.com'], subject: 'Hi', body: 'Paid.' }
  expect((await send(api, input, true)).status).toBe('draft')
  expect(calls).toEqual(['draft'])
})

it('tells a refusal from a write Google may have made', async () => {
  expect(await googleRefusedOutright(new GoogleToolError('No such label'))).toBe(true)
  expect(await googleRefusedOutright(new GoogleToolError('Bad request', 400))).toBe(true)
  expect(await googleRefusedOutright(new GoogleToolError('Server error', 503))).toBe(false)
  expect(await googleRefusedOutright(new GoogleToolError('Cut off', undefined, true))).toBe(false)
})
