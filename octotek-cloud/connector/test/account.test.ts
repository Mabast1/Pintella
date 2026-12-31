import { describe, expect, it } from 'vitest'
import { Account, type GitHubThread, type MentionRequest } from '../src/account'
import { readMention } from '../src/github-webhook'
import { MemoryKv } from '../src/kv'

const thread: GitHubThread = {
  installationId: '77',
  repoId: '5',
  repoFullName: 'acme/app',
  number: 12,
  kind: 'issue'
}

function setup() {
  let now = 1_800_000_000_000
  const posted: string[] = []
  const woken: string[] = []
  const account = new Account(new MemoryKv(), {
    account: 'acct-1',
    publicUrl: 'https://connector.example',
    mention: '@octotek-bots',
    now: () => now,
    wake: (mid) => woken.push(mid),
    github: {
      comment: async (_thread, body) => (posted.push(body), { id: `c${posted.length}` }),
      review: async (_thread, body) => (posted.push(body), { id: `v${posted.length}` })
    }
  })
  return { account, posted, woken, tick: (ms: number) => (now += ms) }
}

const hello = {
  v: 1,
  contract: 1,
  hostName: 'Mac',
  platform: 'darwin',
  runtime: 'desktop',
  orcaVersion: '1.0.0',
  promptKinds: [],
  features: ['trigger', 'connector-wake-v1'],
  sources: ['github'],
  bots: [
    {
      id: 'bot-ranger',
      name: 'Ranger',
      agent: 'claude',
      members: [],
      paused: false,
      handle: 'ranger',
      sharedAppWorkspaces: [{ source: 'github', workspaceId: '77', members: ['900'] }]
    }
  ]
}

function mention(authorId: string, handle?: string): MentionRequest {
  return {
    thread,
    title: 'Login fails',
    body: 'Steps…',
    comment: {
      id: '4',
      kind: 'issue',
      url: 'https://github.com/acme/app/issues/12#issuecomment-4',
      authorId,
      authorLogin: 'dana',
      createdAt: 1
    },
    ...(handle ? { handle } : {}),
    text: 'please look'
  }
}

describe('Account delivery queue', () => {
  it('hands a mention to its bot once, then forgets it when done', async () => {
    const { account, woken, tick } = setup()
    const said = await account.hello('mid-a', hello)
    const helloRev = (said.body as { helloRev: number }).helloRev
    expect(said.status).toBe(200)

    expect(await account.mention(mention('555', 'ranger'), ['555'])).toMatchObject({
      status: 'routed'
    })
    expect(woken).toEqual(['mid-a'])

    const first = await account.poll('mid-a', { v: 1, helloRev }, 0, true)
    const [delivery] = (
      first?.body as { deliveries: { deliveryId: string; kind: string; asker: { role: string } }[] }
    ).deliveries
    expect(delivery).toMatchObject({ kind: 'start', asker: { role: 'owner' } })
    // Leased: not handed out again until the lease ends.
    expect(await account.poll('mid-a', { v: 1, helloRev }, 0, false)).toBeNull()
    tick(31_000)
    const again = await account.poll('mid-a', { v: 1, helloRev }, 0, true)
    expect(
      (again?.body as { deliveries: { deliveryId: string }[] }).deliveries[0]?.deliveryId
    ).toBe(delivery!.deliveryId)

    await account.acks('mid-a', {
      v: 1,
      helloRev,
      acks: [{ deliveryId: delivery!.deliveryId, step: 'done', result: { outcome: 'accepted' } }]
    })
    tick(31_000)
    expect(await account.poll('mid-a', { v: 1, helloRev }, 0, false)).toBeNull()

    // The thread now has the bot's conversation: the next ask continues it.
    await account.mention(mention('555', 'ranger'), ['555'])
    const next = await account.poll('mid-a', { v: 1, helloRev }, 0, true)
    expect((next?.body as { deliveries: { kind: string }[] }).deliveries[0]?.kind).toBe('send')
  })

  it('refuses work under an older hello', async () => {
    const { account } = setup()
    const old = ((await account.hello('mid-a', hello)).body as { helloRev: number }).helloRev
    await account.hello('mid-a', hello)
    expect(await account.poll('mid-a', { v: 1, helloRev: old }, 0, true)).toEqual({
      status: 409,
      body: { error: 'hello_required' }
    })
  })

  it('lets only the owner and listed members ask', async () => {
    const { account } = setup()
    await account.hello('mid-a', hello)
    expect(await account.mention(mention('900', 'ranger'), ['555'])).toMatchObject({
      status: 'routed'
    })
    expect(await account.mention(mention('901', 'ranger'), ['555'])).toEqual({ status: 'no_bot' })
  })

  it('posts a reply once per replyId', async () => {
    const { account, posted } = setup()
    await account.hello('mid-a', hello)
    await account.mention(mention('555', 'ranger'), ['555'])
    const helloRev = 1
    const poll = await account.poll('mid-a', { v: 1, helloRev }, 0, true)
    const conversation = (poll?.body as { deliveries: { conversation: unknown }[] }).deliveries[0]!
      .conversation
    const reply = { v: 1, replyId: 'r-1', conversation, turnId: 5, text: 'Fixed in #13.' }
    const first = await account.replies('mid-a', reply)
    const second = await account.replies('mid-a', reply)
    expect(first.body).toEqual(second.body)
    expect(posted).toEqual(['Fixed in #13.'])
  })

  it('posts a reply event once, and skips the turn end that carries the same answer', async () => {
    const { account, posted } = setup()
    await account.hello('mid-a', hello)
    await account.mention(mention('555', 'ranger'), ['555'])
    const helloRev = 1
    const poll = await account.poll('mid-a', { v: 1, helloRev }, 0, true)
    const delivery = (poll?.body as { deliveries: { deliveryId: string; conversation: unknown }[] })
      .deliveries[0]!
    const reply = {
      kind: 'reply',
      conversation: delivery.conversation,
      deliveryIds: [delivery.deliveryId],
      answerDeliveryId: delivery.deliveryId,
      outcome: 'answered',
      prose: 'Hi from acme/app.',
      turnId: 7
    }
    const turnEnd = {
      kind: 'turn-ended',
      conversation: delivery.conversation,
      paneKey: 'p1',
      turnId: 7,
      at: 8,
      stopReason: 'end_turn',
      lastAssistantMessage: 'Hi from acme/app.',
      origin: 'delivery'
    }
    expect(
      (await account.events('mid-a', { v: 1, helloRev, seq: 1, events: [reply, turnEnd] })).status
    ).toBe(204)
    await account.events('mid-a', { v: 1, helloRev, seq: 2, events: [reply] })
    expect(posted).toEqual(['Hi from acme/app.'])
  })
})

describe('readMention', () => {
  it('reads the colleague and the request around the mention', () => {
    expect(readMention('@octotek-bots ranger, fix the login', 'octotek-bots')).toEqual({
      handle: 'ranger',
      text: 'fix the login'
    })
    expect(readMention('Hey @OctoTEK-Bots', 'octotek-bots')).toEqual({ text: 'Hey' })
    expect(readMention('mail me at x@octotek-bots.com', 'octotek-bots')).toBeNull()
    expect(readMention('@octotek-botsy hi', 'octotek-bots')).toBeNull()
  })
})
