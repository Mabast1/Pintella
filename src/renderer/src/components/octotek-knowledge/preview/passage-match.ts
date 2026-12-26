export type TextSpan = { start: number; end: number }

type Letters = { text: string; at: number[] }

const LETTER = /[\p{L}\p{N}]/u
const PIECE_LENGTH = 60
const MIN_PIECE_LENGTH = 6
const MAX_PLACES = 200

/** Letters and digits only: spacing, bullets, table bars and line ends differ between a file and its passage. */
function lettersOf(source: string): Letters {
  const at: number[] = []
  let text = ''
  for (let index = 0; index < source.length; index += 1) {
    const code = source.charCodeAt(index)
    if (code < 128) {
      const lower = code >= 65 && code <= 90 ? code + 32 : code
      if ((lower >= 97 && lower <= 122) || (code >= 48 && code <= 57)) {
        text += String.fromCharCode(lower)
        at.push(index)
      }
      continue
    }
    const pair = code >= 0xd800 && code <= 0xdbff
    for (const letter of source.slice(index, index + (pair ? 2 : 1)).normalize('NFKC')) {
      if (LETTER.test(letter)) {
        for (const unit of letter.toLowerCase().split('')) {
          text += unit
          at.push(index)
        }
      }
    }
    index += pair ? 1 : 0
  }
  return { text, at }
}

function piecesOf(passage: string): string[] {
  return passage.split('\n').flatMap((line) => {
    const { text } = lettersOf(line)
    const pieces: string[] = []
    for (let start = 0; start < text.length; start += PIECE_LENGTH) {
      pieces.push(text.slice(start, start + PIECE_LENGTH))
    }
    return pieces.filter((piece) => piece.length >= MIN_PIECE_LENGTH)
  })
}

type Hit = { piece: number; start: number; end: number }

/** The stretch of the document, about as long as the passage, that holds most of its pieces. */
function densest(hits: Hit[], reach: number): { hits: Hit[]; covered: number } {
  let best: { hits: Hit[]; covered: number } = { hits: [], covered: 0 }
  for (let first = 0; first < hits.length; first += 1) {
    const taken = new Map<number, Hit>()
    let covered = 0
    for (let index = first; index < hits.length; index += 1) {
      const hit = hits[index]
      if (hit.end - hits[first].start > reach) {
        break
      }
      if (!taken.has(hit.piece)) {
        taken.set(hit.piece, hit)
        covered += hit.end - hit.start
      }
    }
    if (covered > best.covered) {
      best = { hits: [...taken.values()], covered }
    }
  }
  return best
}

/** Where a passage stands in a text; empty when too little of it is there to be sure. */
export function findPassage(source: string, passage: string, leastCovered = 0.4): TextSpan[] {
  const wanted = lettersOf(passage).text
  const document = lettersOf(source)
  if (wanted.length === 0 || document.text.length === 0) {
    return []
  }
  const spanOf = (start: number, end: number): TextSpan => {
    const last = document.at[end - 1] + 1
    const closing = /^[.,;:!?)\]"'”’]{1,3}/.exec(source.slice(last, last + 3))
    return { start: document.at[start], end: last + (closing?.[0].length ?? 0) }
  }
  const whole = document.text.indexOf(wanted)
  if (whole !== -1) {
    return [spanOf(whole, whole + wanted.length)]
  }
  const hits: Hit[] = []
  for (const [piece, text] of piecesOf(passage).entries()) {
    let start = document.text.indexOf(text)
    for (let count = 0; start !== -1 && count < MAX_PLACES; count += 1) {
      hits.push({ piece, start, end: start + text.length })
      start = document.text.indexOf(text, start + text.length)
    }
  }
  hits.sort((left, right) => left.start - right.start)
  const found = densest(hits, wanted.length * 1.5 + 200)
  if (found.covered < wanted.length * leastCovered) {
    return []
  }
  const spans: { start: number; end: number }[] = []
  for (const { start, end } of found.hits) {
    const last = spans.at(-1)
    if (last && start - last.end <= MIN_PIECE_LENGTH) {
      last.end = Math.max(last.end, end)
    } else {
      spans.push({ start, end })
    }
  }
  return spans.map(({ start, end }) => spanOf(start, end))
}
