import { describe, expect, it } from 'vitest'
import { shotToStage } from '../src/browser-demos'
import { browserMessage, describePage, parseBrowserAction, parsePage } from '../src/browser-link'
import { withoutPartIds } from '../src/stage-cues'
import { dropScreenshots } from '../src/voice-speech'

const JPEG = `/9j/${'A'.repeat(200)}`

describe('seeing and clicking the browser tab', () => {
  it('reads click_at spots and refuses ones off the picture', () => {
    expect(parseBrowserAction({ action: 'click_at', x: 1100, y: 64 })).toEqual({
      action: 'click_at',
      x: 1100,
      y: 64
    })
    expect(typeof parseBrowserAction({ action: 'click_at', x: -4, y: 10 })).toBe('string')
    expect(typeof parseBrowserAction({ action: 'click_at', x: 'left' })).toBe('string')
  })

  it('keeps a step result screenshot only when it is a sane JPEG', () => {
    const good = browserMessage(
      JSON.stringify({
        type: 'act-result',
        id: 'a1',
        ok: true,
        text: 'ok',
        shot: JPEG,
        shotW: 1152,
        shotH: 720
      }),
      0
    )
    expect(good).toMatchObject({ type: 'act-result', shot: { data: JPEG, w: 1152, h: 720 } })
    const bad = browserMessage(
      JSON.stringify({
        type: 'act-result',
        id: 'a1',
        ok: true,
        text: 'ok',
        shot: '<svg>',
        shotW: 1,
        shotH: 1
      }),
      0
    )
    expect(bad && 'shot' in bad).toBe(false)
  })

  it('puts a screenshot pixel where the Stage shows it', () => {
    // A 1152x720 view sits centered on the 1280x720 Stage.
    expect(shotToStage({ w: 1152, h: 720 }, 0, 360)).toEqual({ x: 64 / 1280, y: 0.5 })
  })

  it('never speaks part ids', () => {
    expect(withoutPartIds('Parts visible: e21 nav-button, e38 button at top left.')).toBe(
      'Parts visible: nav-button, button at top left.'
    )
    expect(withoutPartIds('The e-mail form is here.')).toBe('The e-mail form is here.')
  })

  it('sends only the newest screenshot', () => {
    const messages = [
      {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            content: [
              { type: 'text', text: 'Done' },
              { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: JPEG } }
            ]
          }
        ]
      }
    ]
    dropScreenshots(messages)
    expect(JSON.stringify(messages)).not.toContain('"image"')
  })
})

describe('acting like a presenter', () => {
  it('reads sideways scrolls, hover, choose and show', () => {
    expect(parseBrowserAction({ action: 'scroll', direction: 'right', element: 'e4' })).toEqual({
      action: 'scroll',
      d: 380,
      axis: 'x',
      el: 'e4'
    })
    expect(parseBrowserAction({ action: 'scroll', direction: 'up', amount: 'page' })).toEqual({
      action: 'scroll',
      d: -640,
      axis: 'y'
    })
    expect(parseBrowserAction({ action: 'hover', element: 'e9' })).toEqual({
      action: 'hover',
      el: 'e9'
    })
    expect(parseBrowserAction({ action: 'choose', element: 'e2', text: 'Expired' })).toEqual({
      action: 'choose',
      el: 'e2',
      text: 'Expired'
    })
    expect(parseBrowserAction({ action: 'show', element: 'e7' })).toEqual({
      action: 'reveal',
      el: 'e7'
    })
    expect(parseBrowserAction({ action: 'press', key: 'PageDown' })).toEqual({
      action: 'press',
      key: 'PageDown'
    })
  })

  it('tells the colleague what is cut off, covered or embedded', () => {
    const page = parsePage(
      {
        url: 'https://example.com/',
        title: 'Lesson',
        elements: [
          {
            id: 'e3',
            role: 'video',
            name: 'video, paused at 0:00',
            x: 0,
            y: 600,
            w: 900,
            h: 400,
            cut: true
          }
        ],
        text: '',
        frames: 1,
        dialog: 'Help center',
        scroll: { up: false, down: true }
      },
      0
    )
    const told = describePage(page)
    expect(told).toContain('(partly out of view)')
    expect(told).toContain('A dialog is open over the page: "Help center"')
    expect(told).toContain('embedded frame')
    expect(told).toContain('continues further down')
  })
})
