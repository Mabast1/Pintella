import { getIntlLocale } from '@/i18n/i18n'

const BUILT_IN: Record<number, string> = {
  1: '0',
  2: '0.00',
  3: '#,##0',
  4: '#,##0.00',
  5: '$#,##0;($#,##0)',
  6: '$#,##0;[Red]($#,##0)',
  7: '$#,##0.00;($#,##0.00)',
  8: '$#,##0.00;[Red]($#,##0.00)',
  9: '0%',
  10: '0.00%',
  11: '0.00E+00',
  14: 'm/d/yyyy',
  15: 'd-mmm-yy',
  16: 'd-mmm',
  17: 'mmm-yy',
  18: 'h:mm AM/PM',
  19: 'h:mm:ss AM/PM',
  20: 'h:mm',
  21: 'h:mm:ss',
  22: 'm/d/yyyy h:mm',
  37: '#,##0;(#,##0)',
  38: '#,##0;[Red](#,##0)',
  39: '#,##0.00;(#,##0.00)',
  40: '#,##0.00;[Red](#,##0.00)',
  41: '#,##0;(#,##0);"-";@',
  42: '$#,##0;($#,##0);"-";@',
  43: '#,##0.00;(#,##0.00);"-";@',
  44: '$#,##0.00;($#,##0.00);"-";@',
  45: 'mm:ss',
  46: '[h]:mm:ss',
  47: 'mm:ss.0',
  48: '##0.0E+0',
  49: '@'
}

export const formatCode = (id: number, custom: ReadonlyMap<number, string>): string =>
  custom.get(id) ?? BUILT_IN[id] ?? 'General'

type Token = { kind: 'text' | 'mark' | 'elapsed'; value: string }
type Section = { tokens: Token[]; red: boolean; when: ((value: number) => boolean) | null }

const COMPARE: Record<string, (value: number, limit: number) => boolean> = {
  '<': (a, b) => a < b,
  '<=': (a, b) => a <= b,
  '>': (a, b) => a > b,
  '>=': (a, b) => a >= b,
  '=': (a, b) => a === b,
  '<>': (a, b) => a !== b
}

const sectionCache = new Map<string, Section[]>()

function sectionsOf(code: string): Section[] {
  const known = sectionCache.get(code)
  if (known) {
    return known
  }
  const fresh = (): Section => ({ tokens: [], red: false, when: null })
  const sections = [fresh()]
  const pieces = code.match(/"[^"]*"?|\\.|_.|\*.|\[[^\]]*\]|AM\/PM|A\/P|General|[\s\S]/gi) ?? []
  for (const piece of pieces) {
    const section = sections.at(-1)!
    const text = (value: string): number => section.tokens.push({ kind: 'text', value })
    if (piece === ';') {
      sections.push(fresh())
    } else if (piece[0] === '"') {
      text(piece.replace(/"/g, ''))
    } else if (piece[0] === '\\' && piece.length > 1) {
      text(piece[1])
    } else if (piece[0] === '_' && piece.length > 1) {
      text(' ')
    } else if (piece[0] === '*' && piece.length > 1) {
      continue
    } else if (piece[0] === '[') {
      const inner = piece.slice(1, -1)
      const limit = /^(<=|>=|<>|<|>|=)(-?[\d.]+)$/.exec(inner)
      if (inner[0] === '$') {
        text(inner.slice(1).split('-')[0])
      } else if (/^(h+|m+|s+)$/i.test(inner)) {
        section.tokens.push({ kind: 'elapsed', value: inner.toLowerCase() })
      } else if (limit) {
        section.when = (value) => COMPARE[limit[1]](value, Number(limit[2]))
      } else if (/^red$/i.test(inner)) {
        section.red = true
      }
    } else {
      section.tokens.push({ kind: 'mark', value: piece })
    }
  }
  sectionCache.set(code, sections)
  return sections
}

const isDate = (section: Section): boolean =>
  section.tokens.some(
    ({ kind, value }) => kind === 'elapsed' || (kind === 'mark' && /^[ymdhs]$/i.test(value))
  )

/** A number as the General format shows it, without cutting long whole numbers short. */
export function generalNumber(value: number): string {
  if (Number.isInteger(value) && Math.abs(value) < 1e15) {
    return String(value)
  }
  return String(Number(value.toPrecision(11))).replace('e', 'E')
}

const NAMES = {
  ddd: { weekday: 'short' },
  dddd: { weekday: 'long' },
  mmm: { month: 'short' },
  mmmm: { month: 'long' },
  mmmmm: { month: 'narrow' }
} as const satisfies Record<string, Intl.DateTimeFormatOptions>

// Making one of these is slow, and a sheet asks for thousands of dates.
const dateNames = new Map<string, Intl.DateTimeFormat>()

function dateText(tokens: Token[], serial: number, date1904: boolean): string | null {
  const days = serial + (date1904 ? 1462 : 0)
  // Excel counts a 29 February 1900 that never was, so its first two months sit a day off.
  const date = new Date(Math.round((days - 25569 + (days < 60 ? 1 : 0)) * 86_400) * 1000)
  if (serial < 0 || Number.isNaN(date.getTime())) {
    return null
  }
  const parts: Token[] = []
  for (const token of tokens) {
    const last = parts.at(-1)
    const runs = token.kind === 'mark' && /^[ymdhs0]$/i.test(token.value)
    if (
      runs &&
      last?.kind === 'mark' &&
      last.value[0].toLowerCase() === token.value.toLowerCase()
    ) {
      last.value += token.value.toLowerCase()
    } else {
      parts.push({ kind: token.kind, value: runs ? token.value.toLowerCase() : token.value })
    }
  }
  const pad = (value: number, size: number): string => String(value).padStart(size, '0')
  const name = (key: keyof typeof NAMES): string => {
    const locale = getIntlLocale()
    const known = dateNames.get(`${locale} ${key}`)
    const names = known ?? new Intl.DateTimeFormat(locale, { ...NAMES[key], timeZone: 'UTC' })
    if (!known) {
      dateNames.set(`${locale} ${key}`, names)
    }
    return names.format(date)
  }
  const half = parts.some(({ kind, value }) => kind === 'mark' && /^(AM\/PM|A\/P)$/i.test(value))
  const clock = parts.map(({ kind, value }) =>
    kind !== 'text' && /^[hms]/.test(value) ? value[0] : ''
  )
  const isMinute = (at: number): boolean =>
    clock.slice(0, at).findLast(Boolean) === 'h' || clock.slice(at + 1).find(Boolean) === 's'
  return parts
    .map(({ kind, value }, at) => {
      const size = value.length
      if (kind === 'text') {
        return value
      }
      if (kind === 'elapsed') {
        const unit = value[0] === 'h' ? 24 : value[0] === 'm' ? 1440 : 86_400
        return pad(Math.floor(serial * unit + 1e-6), size)
      }
      if (/^(AM\/PM|A\/P)$/i.test(value)) {
        const mark = date.getUTCHours() < 12 ? 'AM' : 'PM'
        return value.length === 3 ? mark[0] : mark
      }
      switch (value[0]) {
        case 'y':
          return size <= 2 ? pad(date.getUTCFullYear() % 100, 2) : String(date.getUTCFullYear())
        case 'd':
          return size <= 2 ? pad(date.getUTCDate(), size) : name(size === 3 ? 'ddd' : 'dddd')
        case 'h':
          return pad(half ? date.getUTCHours() % 12 || 12 : date.getUTCHours(), Math.min(size, 2))
        case 's':
          return pad(date.getUTCSeconds(), Math.min(size, 2))
        case 'm':
          if (size <= 2) {
            return pad(isMinute(at) ? date.getUTCMinutes() : date.getUTCMonth() + 1, size)
          }
          return size === 5 ? name('mmmmm') : name(size === 3 ? 'mmm' : 'mmmm')
        default:
          return value
      }
    })
    .join('')
}

const isDigit = ({ kind, value }: Token): boolean => kind === 'mark' && /^[0#?]$/.test(value)

/** Rounds the decimal digits a reader sees, not the binary ones just below them. */
function roundHalfUp(value: number, places: number): string {
  const plain = String(Number(value.toPrecision(15)))
  return plain.includes('e')
    ? value.toFixed(places)
    : Number(`${Math.round(Number(`${plain}e${places}`))}e-${places}`).toFixed(places)
}

function numberText(tokens: Token[], value: number): string {
  const percents = tokens.filter(({ kind, value: mark }) => kind === 'mark' && mark === '%').length
  const lastDigit = tokens.findLastIndex(isDigit)
  const exponent = tokens.findIndex(({ kind, value: mark }) => kind === 'mark' && mark === 'E')
  const point = tokens.findIndex(({ kind, value: mark }) => kind === 'mark' && mark === '.')
  const wholeEnd = point !== -1 ? point : exponent !== -1 ? exponent : tokens.length
  let scaled = Math.abs(value) * 100 ** percents
  const commas = tokens.flatMap(({ kind, value: mark }, at) =>
    kind === 'mark' && mark === ',' ? [at] : []
  )
  const lastWhole = tokens.findLastIndex((token, at) => at < wholeEnd && isDigit(token))
  const scaling = commas.filter((at) => at > lastWhole && (at < wholeEnd || at > lastDigit))
  scaled /= 1000 ** scaling.length
  const thousands = commas.some((at) => at < lastWhole)
  const decimals =
    point !== -1
      ? tokens.filter(
          (token, at) => at > point && (exponent === -1 || at < exponent) && isDigit(token)
        )
      : []
  if (exponent !== -1) {
    const [head, power] = scaled.toExponential(decimals.length).split('e')
    const digits = tokens.slice(exponent + 1).filter(isDigit).length
    const size = String(Math.abs(Number(power))).padStart(digits, '0')
    return `${head}E${Number(power) < 0 ? '-' : '+'}${size}`
  }
  const [whole, fraction = ''] = roundHalfUp(scaled, decimals.length).split('.')
  const least = decimals.findLastIndex((token) => token.value === '0') + 1
  let kept = fraction
  while (kept.length > least && kept.endsWith('0')) {
    kept = kept.slice(0, -1)
  }
  const slots = tokens.filter((token, at) => at < wholeEnd && isDigit(token))
  let left = whole === '0' ? '' : whole
  let placed = 0
  const group = (digit: string): string =>
    digit && thousands && placed > 0 && placed % 3 === 0 ? `${digit},` : digit
  const filled = slots
    .toReversed()
    .map((slot, index, all): string => {
      let out = ''
      do {
        const digit = left.slice(-1) || (out ? '' : slot.value === '0' ? '0' : '')
        left = left.slice(0, -1)
        out = group(digit) + out
        placed += 1
      } while (index === all.length - 1 && left)
      return out
    })
    .toReversed()
  let slot = 0
  let written = false
  return tokens
    .map((token, at) => {
      if (token.kind !== 'mark') {
        return token.value
      }
      if (at < wholeEnd && isDigit(token)) {
        return filled[slot++]
      }
      if (at === point) {
        written = true
        return kept || least > 0 ? `.${kept}` : ''
      }
      return (written && isDigit(token)) || token.value === ',' ? '' : token.value
    })
    .join('')
}

export type Shown = { text: string; red?: boolean }

/** A stored number the way the sheet's own format shows it. */
export function formatNumber(value: number, code: string, date1904: boolean): Shown {
  if (/^general$/i.test(code) || code === '') {
    return { text: generalNumber(value) }
  }
  const sections = sectionsOf(code)
  const numeric = sections.length > 3 ? sections.slice(0, 3) : sections
  const conditional = numeric.some(({ when }) => when)
  const section = conditional
    ? (numeric.find(({ when }) => when === null || when(value)) ?? numeric[0])
    : ((value < 0 ? numeric[1] : value === 0 ? numeric[2] : null) ?? numeric[0])
  const { tokens, red } = section
  if (tokens.length === 0) {
    return { text: '' }
  }
  if (isDate(section)) {
    return { text: dateText(tokens, value, date1904)?.trim() ?? generalNumber(value), red }
  }
  const whole = tokens.some(({ kind, value: mark }) => kind === 'mark' && /^general$/i.test(mark))
  if (whole || tokens.some(({ kind, value: mark }) => kind === 'mark' && /^[@/]$/.test(mark))) {
    const shown = tokens.map(({ kind, value: mark }) =>
      kind !== 'mark' ? mark : /^general$/i.test(mark) ? generalNumber(value) : ''
    )
    return { text: whole ? shown.join('').trim() : generalNumber(value), red }
  }
  const text = numberText(tokens, value).trim()
  const ownSign = section !== numeric[0]
  return { text: value < 0 && !ownSign && /[1-9]/.test(text) ? `-${text}` : text, red }
}
