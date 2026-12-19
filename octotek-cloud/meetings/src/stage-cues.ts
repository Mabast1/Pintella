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
