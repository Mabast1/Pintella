import { describe, expect, it } from 'vitest'
import { cuesOnly, isAside, splitCues, tabParts, withAutoPoint } from '../src/stage-cues'
import { isDoneShowing } from '../src/voice-speech'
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

describe('pointer follows the talk', () => {
  const tab = [
    'Parts in view you can point at or use:',
    'e3 link "Active" at 40%,30%',
    'e4 link "Completed" at 50%,30%',
    'e7 button "Create Student link" at 80%,12%',
    'e9 button (no words on screen: see the screenshot) at 30%,70%'
  ].join('\n')
  it('points at a part it names', () => {
    expect(withAutoPoint('Active shows only what is left.', tabParts(tab))).toBe(
      '[[point e3]] Active shows only what is left.'
    )
    expect(
      withAutoPoint('The Create Student link button makes a sign-in link.', tabParts(tab))
    ).toMatch(/^\[\[point e7\]\]/)
  })
  it('leaves cued, unnamed and hidden-label lines alone', () => {
    expect(withAutoPoint('Here [[point e4]] are the done ones.', tabParts(tab))).toBe(
      'Here [[point e4]] are the done ones.'
    )
    expect(withAutoPoint('This is the second chapter 2 marker.', tabParts(tab))).not.toMatch(
      /point e9/
    )
    expect(withAutoPoint('Everything else stays put.', tabParts(tab))).toBe(
      'Everything else stays put.'
    )
  })
})

describe('closing lines end the share', () => {
  it('knows a goodbye from a new ask', () => {
    expect(isDoneShowing("Perfect, thanks Mark, that's all.")).toBe(true)
    expect(isDoneShowing("Great, that's all, thanks.")).toBe(true)
    expect(isDoneShowing("That's perfect, now open the Notes tab.")).toBe(false)
    expect(isDoneShowing('What does that button do?')).toBe(false)
    expect(isDoneShowing('Stop sharing now.')).toBe(true)
    expect(isDoneShowing("That's all for now, thanks.")).toBe(true)
    expect(isDoneShowing("That's perfect, now let's see the rest.")).toBe(false)
    expect(isDoneShowing("That's it for now.")).toBe(true)
  })
})

describe('round 6 lines', () => {
  it('says a pointed instruction and keeps words apart around cues', () => {
    expect(isAside('Click Active down here.')).toBe(false)
    expect(isAside('I need to click the checkbox for the first todo.')).toBe(true)
    expect(splitCues('Look at this one and[[point e3]]this one.').text).toBe(
      'Look at this one and this one.'
    )
  })
})

describe('round 8 lines', () => {
  it('says a real line with a semicolon, keeps rehearsal notes quiet', () => {
    expect(isAside("The lesson video is playing now; it's a short twenty-second clip.")).toBe(false)
    expect(isAside('Still playing; try keyboard space?')).toBe(true)
    expect(isAside("Before the real demo, it's worth checking the timeline dots.")).toBe(true)
  })
})

describe('round 9 lines', () => {
  it('keeps self-corrections and rehearsal notes quiet', () => {
    expect(isAside("So I'd want to check where feedback goes before a real demo.")).toBe(true)
    expect(
      isAside('Earlier I mentioned a Send feedback button here, but I cannot see one now.')
    ).toBe(true)
    expect(isAside("Hovering shows nothing, so I'll click one of those dots.")).toBe(true)
    expect(isAside('Earlier lessons in this unit build up to this one.')).toBe(false)
  })
})

describe('round 10 lines', () => {
  it('says how-to lines that describe what appears', () => {
    expect(
      isAside('Hover any task and this little red X shows up, which deletes just that one task.')
    ).toBe(false)
    expect(isAside('Click the video.')).toBe(true)
  })
})

describe('round 11 lines', () => {
  it('keeps clipped plan notes silent and says normal lines', () => {
    expect(isAside('Unmute then play.')).toBe(true)
    expect(isAside('Mute icon appears crossed.')).toBe(true)
    expect(isAside('The play button appears once you hover the video.')).toBe(false)
    expect(isAside('Pick a lesson, then press Start to begin.')).toBe(false)
    expect(isAside('First the overview, then the materials.')).toBe(false)
    expect(isAside('The button appears when you hover the video.')).toBe(false)
    expect(isAside('First overview, then materials.')).toBe(false)
    expect(isAside('Pause, then seek.')).toBe(true)
  })
})

describe('feature names', () => {
  it('says lines that name a visible selector', () => {
    expect(isAside('The color selector for the background changes the color.')).toBe(false)
    expect(isAside('The color selector changes the background.')).toBe(false)
    expect(isAside('The CSS selector for that button changed.')).toBe(true)
  })
})
