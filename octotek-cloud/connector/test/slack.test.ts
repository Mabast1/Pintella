import { ConnectorPollResponseSchema } from '@orca-cloud/connector-contract'
import { describe, expect, it } from 'vitest'
import { Account, type SlackMessageInput } from '../src/account'
import { MemoryKv } from '../src/kv'
import { verifySlackSignature } from '../src/slack'

async function sign(secret: string, timestamp: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const mac = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`v0:${timestamp}:${body}`))
  )
  return `v0=${[...mac].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`
}

describe('Slack signatures', () => {
  it('takes only a fresh request signed with the app secret over the exact body', async () => {
    const now = 1_800_000_000_000
    const ts = String(now / 1000)
    const body = '{"type":"event_callback"}'
    const good = await sign('secret', ts, body)
    expect(await verifySlackSignature('secret', body, ts, good, now)).toBe(true)
    expect(await verifySlackSignature('other', body, ts, good, now)).toBe(false)
    expect(await verifySlackSignature('secret', `${body} `, ts, good, now)).toBe(false)
    expect(await verifySlackSignature('secret', body, ts, good, now + 6 * 60_000)).toBe(false)
    expect(await verifySlackSignature('secret', body, ts, null, now)).toBe(false)
  })
})

const hello = {
  v: 1,
  contract: 1,
  hostName: 'Mac',
  platform: 'darwin',
  runtime: 'desktop',
  orcaVersion: '1.0.0',
  promptKinds: [],
  features: [],
  sources: ['slack', 'github'],
  bots: [{ id: 'bot-echo', name: 'Echo', agent: 'claude', members: ['UMEMBER'], paused: false }]
}

function message(change: Partial<SlackMessageInput>): SlackMessageInput {
  return {
    appId: 'A1',
    botId: 'bot-echo',
    teamId: 'T1',
    installerUserId: 'UOWNER',
    channelId: 'C1',
    channelType: 'channel',
    ts: '1800000000.000100',
    userId: 'UOWNER',
    text: 'check the build',
    mentioned: true,
    ...change
  }
}

function setup() {
  const posts: { thread: unknown; text: string }[] = []
  const account = new Account(new MemoryKv(), {
    account: 'acct-1',
    publicUrl: 'https://connector.example',
    mention: '@octotek-bots',
    now: () => 1_800_000_000_000,
    github: {
      comment: async () => ({ id: 'c1' }),
      review: async () => ({ id: 'v1' })
    },
    slack: { post: async (thread, text) => (posts.push({ thread, text }), { id: 'C1:1' }) }
  })
  return { account, posts }
}

describe('Slack routing', () => {
  it('lets only the owner and listed members ask, and keeps a thread as one conversation', async () => {
    const { account, posts } = setup()
    const rev = ((await account.hello('mid-a', hello)).body as { helloRev: number }).helloRev

    expect(await account.slackMessage(message({ userId: 'USTRANGER' }))).toEqual({
      status: 'not_allowed'
    })
    // Not a mention, in a thread the colleague isn't in: not for it.
    expect(
      await account.slackMessage(message({ mentioned: false, threadTs: '1799999999.000001' }))
    ).toEqual({ status: 'ignored' })

    expect(await account.slackMessage(message({}))).toEqual({ status: 'routed' })
    expect(
      await account.slackMessage(
        message({
          userId: 'UMEMBER',
          mentioned: false,
          ts: '1800000001.000200',
          threadTs: '1800000000.000100'
        })
      )
    ).toEqual({ status: 'routed' })

    const poll = await account.poll('mid-a', { v: 1, helloRev: rev }, 0, true)
    const parsed = ConnectorPollResponseSchema.parse(poll?.body)
    expect(parsed.deliveries.map((delivery) => delivery.kind)).toEqual(['start', 'send'])
    const [start, send] = parsed.deliveries
    expect(start!.conversation).toEqual(send!.conversation)
    expect(start).toMatchObject({ asker: { role: 'owner', place: { kind: 'public_channel' } } })
    expect(send).toMatchObject({ asker: { role: 'member' } })

    const replied = await account.replies('mid-a', {
      v: 1,
      replyId: 'r1',
      turnId: 1_800_000_000_000,
      conversation: start!.conversation,
      text: 'Build is green.'
    })
    expect(replied.status).toBe(200)
    expect(posts).toEqual([
      {
        thread: { appId: 'A1', teamId: 'T1', channelId: 'C1', threadTs: '1800000000.000100' },
        text: 'Build is green.'
      }
    ])
  })
})
