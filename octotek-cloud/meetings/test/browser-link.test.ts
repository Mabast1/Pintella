import { describe, expect, it } from 'vitest'
import {
  allowedHosts,
  checkFrame,
  hostAllowed,
  isRiskyLabel,
  parseBrowserAction,
  parsePage,
  BrowserLink,
  type BrowserSocket
} from '../src/browser-link'

function frame(header: unknown, image: number[]): ArrayBuffer {
  const head = new TextEncoder().encode(JSON.stringify(header))
  const out = new Uint8Array(4 + head.length + image.length)
  new DataView(out.buffer).setUint32(0, head.length)
  out.set(head, 4)
  out.set(image, 4 + head.length)
  return out.buffer
}

describe('the owner browser link', () => {
  it('only passes JPEG frames that name a colleague', () => {
    const jpeg = [0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]
    expect(checkFrame(frame({ type: 'frame', m: 'preview-1', b: 'bot-a' }, jpeg))).toEqual({
      meetingId: 'preview-1',
      botId: 'bot-a'
    })
    expect(
      checkFrame(frame({ type: 'frame', m: 'preview-1', b: 'bot-a' }, [0x3c, 0x68, 1, 2]))
    ).toBeNull()
    expect(checkFrame(frame({ type: 'other', m: 'm', b: 'b' }, jpeg))).toBeNull()
    const lying = new Uint8Array(frame({ type: 'frame', m: 'm', b: 'b' }, jpeg))
    new DataView(lying.buffer).setUint32(0, 9_999)
    expect(checkFrame(lying.buffer)).toBeNull()
  })

  it('keeps a demo on its sites', () => {
    const allow = allowedHosts('https://app.acme.com/start', [
      '*.auth.acme.io',
      'javascript:alert(1)'
    ])
    expect(allow).toEqual(['app.acme.com', 'auth.acme.io'])
    expect(hostAllowed('https://app.acme.com/x', allow)).toBe(true)
    expect(hostAllowed('https://eu.app.acme.com/x', allow)).toBe(true)
    expect(hostAllowed('https://login.auth.acme.io/', allow)).toBe(true)
    expect(hostAllowed('https://evilapp.acme.com/', allow)).toBe(false)
    expect(hostAllowed('https://app.acme.com.evil.io/', allow)).toBe(false)
    expect(hostAllowed('javascript:alert(1)', allow)).toBe(false)
    expect(hostAllowed('file:///etc/passwd', ['etc'])).toBe(false)
  })

  it('never lets the colleague press what changes real things', () => {
    for (const name of [
      'Delete account',
      'Send invoice',
      'Pay now',
      'Place order',
      'Merge pull request'
    ]) {
      expect(isRiskyLabel(name)).toBe(true)
    }
    for (const name of ['Settings', 'Search', 'Open report', 'Next']) {
      expect(isRiskyLabel(name)).toBe(false)
    }
  })

  it('accepts only element ids and http pages from the colleague', () => {
    expect(parseBrowserAction({ action: 'click', element: 'e12' })).toEqual({
      action: 'click',
      el: 'e12'
    })
    expect(typeof parseBrowserAction({ action: 'click', element: 'e1"><script>' })).toBe('string')
    expect(typeof parseBrowserAction({ action: 'open', url: 'javascript:alert(1)' })).toBe('string')
    expect(
      typeof parseBrowserAction({
        action: 'open',
        url: 'https://u:p@acme.com/'
      })
    ).toBe('string')
    expect(typeof parseBrowserAction({ action: 'press', key: 'F12' })).toBe('string')
  })

  it('drops page parts it cannot trust', () => {
    const page = parsePage(
      {
        url: 'https://app.acme.com/',
        title: 'Acme',
        elements: [
          { id: 'e1', role: 'button', name: 'Go', x: 1, y: 2, w: 3, h: 4 },
          { id: 'e1', role: 'button', name: 'Dupe', x: 1, y: 2, w: 3, h: 4 },
          { id: '"><img>', role: 'x', name: 'Bad', x: 1, y: 2, w: 3, h: 4 },
          { id: 'e2', role: 'link', name: 'NaN', x: 'a', y: 2, w: 3, h: 4 }
        ]
      },
      1
    )
    expect(page?.elements.map((element) => element.id)).toEqual(['e1'])
    expect(parsePage({ url: 'javascript:alert(1)' }, 1)).toBeNull()
  })

  it('keeps how much of a player is really in sight', () => {
    const page = parsePage(
      {
        url: 'https://app.acme.com/',
        title: 'Acme',
        elements: [
          {
            id: 'e1',
            role: 'video',
            name: '',
            x: 1200,
            y: 0,
            w: 1000,
            h: 600,
            cut: true,
            seen: 48000
          },
          {
            id: 'e2',
            role: 'video',
            name: '',
            x: 10,
            y: 10,
            w: 300,
            h: 300,
            seen: 'lots'
          }
        ]
      },
      1
    )
    expect(page?.elements.map((element) => element.seen)).toEqual([48000, undefined])
  })

  it('keeps a demo in the browser it started in, and prefers the app browser for new ones', () => {
    const sent: string[] = []
    const sockets = [
      {
        attachment: { kind: 'browser' as const, device: 'chrome', at: 5 },
        send: () => sent.push('chrome')
      },
      {
        attachment: {
          kind: 'browser' as const,
          device: 'app',
          app: true,
          at: 1
        },
        send: () => sent.push('app')
      }
    ]
    const link = new BrowserLink(
      () => sockets,
      () => 'id'
    )
    const demo = {
      meetingId: 'm',
      botId: 'b',
      url: 'https://a.com',
      allow: ['a.com'],
      name: 'N',
      color: '#f24e6e'
    }
    link.start(demo)
    expect(sent).toEqual(['app'])
    // The app reconnects as a newer extension appears: the running demo stays where it started.
    sockets.reverse()
    void link.act('m', 'b', { action: 'look' })
    expect(sent).toEqual(['app', 'app'])
    link.stop('m', 'b')
    sockets.splice(
      sockets.findIndex((socket) => socket.attachment.device === 'app'),
      1
    )
    link.start(demo)
    expect(sent.at(-1)).toBe('chrome')
  })

  it('starts new demos in the browser the owner picked, over the app browser', () => {
    const sent: string[] = []
    const sockets: BrowserSocket[] = [
      {
        attachment: { kind: 'browser' as const, device: 'app', app: true, at: 9 },
        send: () => sent.push('app')
      },
      {
        attachment: { kind: 'browser' as const, device: 'chrome', preferred: true, at: 1 },
        send: () => sent.push('chrome')
      }
    ]
    const link = new BrowserLink(
      () => sockets,
      () => 'id'
    )
    link.start({ meetingId: 'm', botId: 'b', url: '', allow: [], name: 'N', color: '#f24e6e' })
    expect(sent).toEqual(['chrome'])
    // After hibernation the link is rebuilt from the sockets alone: steps still go where it runs.
    sockets[0]!.attachment = { ...sockets[0]!.attachment!, preferred: true }
    sockets[1]!.attachment = { ...sockets[1]!.attachment!, preferred: false }
    void new BrowserLink(
      () => sockets,
      () => 'id'
    ).act('m', 'b', { action: 'look' })
    expect(sent).toEqual(['chrome', 'chrome'])
    // Once the tab reports the demo ended, the next start picks a browser afresh.
    link.release('m', 'b')
    link.start({ meetingId: 'm', botId: 'b', url: '', allow: [], name: 'N', color: '#f24e6e' })
    expect(sent.at(-1)).toBe('app')
  })
})
