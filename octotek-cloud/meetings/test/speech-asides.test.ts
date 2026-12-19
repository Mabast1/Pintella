import { describe, expect, it } from 'vitest'
import { cuesOnly, isAside } from '../src/stage-cues'
import { parseBrowserAction } from '../src/browser-link'

describe('working-out never spoken', () => {
  it('catches the lines heard in a live demo', () => {
    for (const line of [
      'Screenshot is 2x scale; card at about (435, 210) in 1227 pixels.',
      'Still playing; try keyboard space?',
      'Press Escape then click the video.',
      'Page scrolled; scroll up and click the video itself.',
      'Click the visible video area.',
      'So it might be a display scaling problem in the share.',
      'Let me try clicking the card instead.',
      'The button is at 640 px from the left.',
      'Image is 2x; circle at 906,401 → 453,200.',
      'Press Escape then click the video.'
    ]) {
      expect(isAside(line), line).toBe(true)
    }
  })
  it('lets presenter lines through', () => {
    for (const line of [
      'And with this button, teachers can share a link so students watch without logging in.',
      'Here is the lesson page for Scrappy the Dancing Robot.',
      'Let me check Jira.',
      "This is where you'd see every lesson in the course.",
      'The video is paused at four minutes in.',
      'Each of these sections opens up with the details.',
      'Click "All" to see everything again.',
      'Just click "Active."',
      'You can play it at 2x speed too.'
    ]) {
      expect(isAside(line), line).toBe(false)
    }
  })
  it('keeps the cues of a silent line', () => {
    expect(cuesOnly('Click the video [[click e12]].')).toBe('[[click e12]]')
    expect(cuesOnly('Page scrolled; scroll up.')).toBe('')
  })
})

describe('media steps', () => {
  it('parses play, pause, seek', () => {
    expect(parseBrowserAction({ action: 'media', control: 'pause' })).toEqual({
      action: 'media',
      control: 'pause'
    })
    expect(
      parseBrowserAction({ action: 'media', control: 'seek', seconds: 95, element: 'e4' })
    ).toEqual({
      action: 'media',
      control: 'seek',
      el: 'e4',
      seconds: 95
    })
    expect(typeof parseBrowserAction({ action: 'media', control: 'seek' })).toBe('string')
    expect(typeof parseBrowserAction({ action: 'media', control: 'explode' })).toBe('string')
  })
})
