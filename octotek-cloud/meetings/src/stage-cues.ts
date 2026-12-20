// Pointer cues a colleague writes into what it says while sharing, like "The retry is here
// [[point l42]] and it gives up [[highlight l50-l55]] after three tries." Cues are taken out
// before the words are voiced, and each fires on the Stage as the words before it are heard.

export type StageTarget = { el: string; to?: string } | { x: number; y: number }

export type StageCue =
  | { action: 'point'; target: StageTarget }
  | { action: 'click'; target: StageTarget }
  | { action: 'highlight'; target: StageTarget }
  | { action: 'underline'; target: StageTarget }
  | { action: 'zoom'; target: StageTarget }
  | { action: 'zoom-out' }
  | { action: 'clear' }
  | { action: 'next' }
  | { action: 'back' }
  | { action: 'scene'; index: number }
  | { action: 'scroll'; target: StageTarget }
  | { action: 'type'; target: StageTarget; text: string }

/** A cue and how far into its sentence it falls (0 at the start, 1 at the end). */
export type TimedCue = { cue: StageCue; at: number }

const CUE = /\s*\[\[([^\]]{1,200})\]\]/g
const ELEMENT = /^[a-z]{1,4}\d{0,6}(?:-\d{1,6})?$/i

/** "l12", "l12-l18" (a range), "e4" (an element in a browser tab), or "50%,30%" (a spot). */
export function parseTarget(raw: string): StageTarget | null {
  const spot = /^(\d{1,3})%\s*,\s*(\d{1,3})%$/.exec(raw)
  if (spot) {
    const x = Number(spot[1])
    const y = Number(spot[2])
    return x <= 100 && y <= 100 ? { x: x / 100, y: y / 100 } : null
  }
  const [from, to, extra] = raw.split(/\s*-\s*(?=[a-z])|\s*\.\.\s*|\s+to\s+/i)
  if (
    extra !== undefined ||
    !from ||
    !ELEMENT.test(from) ||
    (to !== undefined && !ELEMENT.test(to))
  ) {
    return null
  }
  return to ? { el: from, to } : { el: from }
}

export function parseCue(raw: string): StageCue | null {
  const [verb = '', ...rest] = raw.trim().split(/\s+/)
  const argument = rest.join(' ')
  switch (verb.toLowerCase()) {
    case 'point':
    case 'click':
    case 'highlight':
    case 'underline':
    case 'scroll':
    case 'zoom': {
      if (verb.toLowerCase() === 'zoom' && /^(out|reset)$/i.test(argument)) {
        return { action: 'zoom-out' }
      }
      const target = parseTarget(argument)
      return target ? ({ action: verb.toLowerCase(), target } as StageCue) : null
    }
    case 'type': {
      const match = /^(\S+)\s+"([^"]{1,200})"$/.exec(argument)
      const target = match ? parseTarget(match[1]!) : null
      return target ? { action: 'type', target, text: match![2]! } : null
    }
    case 'clear':
      return { action: 'clear' }
    case 'next':
      return { action: 'next' }
    case 'back':
      return { action: 'back' }
    case 'scene': {
      const index = Number(argument)
      return Number.isInteger(index) && index >= 1 && index <= 100
        ? { action: 'scene', index: index - 1 }
        : null
    }
    default:
      return null
  }
}

/** The words to voice, and the cues in them with where each falls. Unknown cues are dropped. */
export function splitCues(sentence: string): { text: string; cues: TimedCue[] } {
  const found: { cue: StageCue; offset: number }[] = []
  let text = ''
  let last = 0
  for (let match = CUE.exec(sentence); match; match = CUE.exec(sentence)) {
    text += sentence.slice(last, match.index)
    last = match.index + match[0].length
    // "and[[point e3]]this" still reads as two words.
    if (/\w$/.test(text) && /^\w/.test(sentence.slice(last))) {
      text += ' '
    }
    const cue = parseCue(match[1]!)
    if (cue) {
      found.push({ cue, offset: text.length })
    }
  }
  CUE.lastIndex = 0
  text = (text + sentence.slice(last))
    .replace(/\s+([,.!?;:])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim()
  const length = Math.max(1, text.length)
  return {
    text,
    cues: found.map(({ cue, offset }) => ({ cue, at: Math.min(1, offset / length) }))
  }
}

/**
 * Part ids (e12, l30) are for the colleague's tools, never for people's ears: any that slip into
 * a sentence ("Try e38 (menu)") are taken out before it is spoken.
 */
export function withoutPartIds(text: string): string {
  return text
    .replace(/\(\s*[el]\d{1,5}\s*\)/g, '')
    .replace(/\b(?:part|element|id)?\s*\b[el]\d{1,5}\b/g, '')
    .replace(/\s+([,.!?;:])/g, '$1')
    .replace(/([,;:])\1+/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s,.;:]+/, '')
    .trim()
}

/** A cue cut in half at the end of streamed text waits for the rest before a sentence is taken. */
export function endsInsideCue(buffer: string): boolean {
  const open = buffer.lastIndexOf('[[')
  return open !== -1 && buffer.indexOf(']]', open) === -1
}

// Working-out that slipped into what is said, from a colleague driving a browser tab: pixel
// positions, notes to itself about the tab or the share, tries and retries. People in the call
// only ever hear about what is on the screen, so these lines are kept silent.
const ASIDES = [
  /\(\s*\d{1,5}\s*,\s*\d{1,5}\s*\)/,
  /\b\d{2,5}\s*(?:px|pixels?)\b/i,
  /\b\d(?:\.\d)?x\b(?!\s*(?:faster|slower|speed))/i,
  /→|->/,
  /\b(?:screenshot|click_at|use_browser|coordinates?|css selectors?|the dom|part ids?|element ids?)\b/i,
  /\b(?:display scaling|scaling problem|the share\b|screen ?share\b|the stream\b|the extension\b|tab description|the parts list)/i,
  // A semicolon only when it joins a plan for the next move ("Still playing; try space").
  /;\s*(?:try|retry|click|press|scroll|hover|use|then|now|again|maybe)\b/i,
  /\b(?:before|in|for|during) (?:the|a) real (?:demo|call)\b/i,
  // Corrections of itself and reasoning about what a step did are for it, not the room.
  /^earlier,? i\b/i,
  /\b(?:shows|brings up|did|does) nothing,? so i'?ll\b/i,
  // An order with no reason for the room ("Click the video.") is a note to itself; "Click All to
  // see everything again" tells people how, and is said.
  /^(?:click|try|retry|press|tap|hover|scroll|re-?click|trying|attempting)\b(?!.*\b(?:to|so|and you|and it|and this|and that|and the|if you|here|there|up top|below|above|shows?|appears?)\b)/i,
  /^(?:try|retry|trying|attempting)\b/i,
  /^(?:(?:i'?ll|let me|i will|i'?m going to|i need to|need to|now)\s+)(?:try|retry|click|press|scroll|hover|re-?try)\b/i,
  /\b(?:didn'?t work|did not work|that failed|nothing changed)\b.*\b(?:try|again|instead)\b/i,
  // Clipped plan notes: "Unmute then play.", "Mute icon appears crossed." (no article, no one
  // spoken to).
  /^\s*(?:un)?(?:mute|play|pause|click|open|close|scroll|hover|seek|type|press|tap)\b[\w\s-]{0,20}?,?\s+then\s+(?:un)?(?:mute|play|pause|click|open|close|scroll|hover|seek|type|press|tap)\b[\w\s-]{0,20}[.!]?\s*$/i,
  /^\s*(?!(?:the|a|an|this|that|its|their|your|our|each|every)\s)[A-Za-z][\w-]*\s+(?:icon|button|dot|bar|toggle|control)\s+(?:appears|looks|seems)\s+\w+\s*[.!]?\s*$/i
]

/** Whether a line is the colleague's own working-out rather than something to say to the room. */
export function isAside(text: string): boolean {
  const words = text.trim()
  return words !== '' && ASIDES.some((pattern) => pattern.test(words))
}

/** Only the cues of a line, so an aside is dropped but anything it points at or presses still happens. */
export function cuesOnly(sentence: string): string {
  return (sentence.match(/\[\[[^\]]{1,200}\]\]/g) ?? []).join(' ')
}

/** The parts a browser tab description lists (id and the name written on screen). */
export function tabParts(description: string): { id: string; name: string }[] {
  const parts: { id: string; name: string }[] = []
  for (const line of description.split('\n')) {
    // Parts with no words on screen are listed without a quoted name, so they never match.
    const match = /^(e\d+) \S+ "(.+)" at \d+%,\d+%/.exec(line.trim())
    if (match) {
      parts.push({ id: match[1]!, name: match[2]! })
    }
  }
  return parts
}

/**
 * A sentence that names something on screen but carries no cue gets a point cue at it, so the
 * pointer follows the talk: the longest name said word for word wins, and short or common words
 * never count.
 */
export function withAutoPoint(sentence: string, parts: { id: string; name: string }[]): string {
  if (!parts.length || splitCues(sentence).cues.length) {
    return sentence
  }
  const said = ` ${sentence.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')} `
  let best: { id: string; name: string; at: number } | null = null
  for (const part of parts) {
    const name = part.name
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim()
    if (name.length < 4 || name.split(' ').length > 6 || COMMON.has(name)) {
      continue
    }
    const at = said.indexOf(` ${name} `)
    if (at >= 0 && (!best || name.length > best.name.length)) {
      best = { id: part.id, name, at }
    }
  }
  return best ? `[[point ${best.id}]] ${sentence}` : sentence
}

const COMMON = new Set([
  'home',
  'more',
  'menu',
  'next',
  'back',
  'close',
  'open',
  'search',
  'this',
  'that',
  'here',
  'there',
  'page',
  'video',
  'link',
  'button'
])
