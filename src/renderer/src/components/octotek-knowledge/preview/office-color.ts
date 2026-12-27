import { kid, kids, num } from './office-zip'

type Rgb = [number, number, number]

export type ColorSource = {
  /** The theme's colors by slot (dk1, lt1, accent1...), as RRGGBB. */
  theme: ReadonlyMap<string, string>
  /** What a slide calls bg1, tx1 and so on, to theme slots. */
  map: ReadonlyMap<string, string>
  /** What `phClr` stands for inside a theme style. */
  placeholder?: Element | null
}

function hexRgb(hex: string): Rgb | null {
  const part = (at: number): number => Number.parseInt(hex.slice(at, at + 2), 16) / 255
  return /^[0-9a-f]{6}$/i.test(hex) ? [part(0), part(2), part(4)] : null
}

const eachPart = ([r, g, b]: Rgb, edit: (part: number) => number): Rgb => [
  edit(r),
  edit(g),
  edit(b)
]

const clamp = (value: number): number => Math.min(1, Math.max(0, value))

function toHsl([r, g, b]: Rgb): Rgb {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  const d = max - min
  if (d === 0) {
    return [0, 0, l]
  }
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  const h =
    max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [h / 6, s, l]
}

function fromHsl([h, s, l]: Rgb): Rgb {
  const a = s * Math.min(l, 1 - l)
  const channel = (n: number): number => {
    const k = (n + h * 12) % 12
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))
  }
  return [channel(0), channel(8), channel(4)]
}

const linear = (value: number): number =>
  value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
const gamma = (value: number): number =>
  value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055

const PRESET_PREFIX: Record<string, string> = { dk: 'dark', lt: 'light', med: 'medium' }

function presetRgb(name: string): Rgb | null {
  const css = name.replace(/^(dk|lt|med)(?=[A-Z])/, (short) => PRESET_PREFIX[short] ?? short)
  const canvas = document.createElement('canvas').getContext('2d')
  if (!canvas || !/^[a-z]+$/i.test(css)) {
    return null
  }
  canvas.fillStyle = '#000000'
  canvas.fillStyle = css
  return hexRgb(String(canvas.fillStyle).slice(1))
}

const COLOR_NAMES = new Set(['srgbClr', 'schemeClr', 'sysClr', 'prstClr', 'hslClr', 'scrgbClr'])

export const colorElement = (parent: Element | null | undefined): Element | null =>
  kids(parent).find((child) => COLOR_NAMES.has(child.localName)) ?? null

function baseColor(
  element: Element,
  source: ColorSource,
  depth: number
): { rgb: Rgb; alpha: number } | null {
  const value = element.getAttribute('val') ?? ''
  const plain = (rgb: Rgb | null) => (rgb ? { rgb, alpha: 1 } : null)
  switch (element.localName) {
    case 'srgbClr':
      return plain(hexRgb(value))
    case 'sysClr':
      return plain(
        hexRgb(element.getAttribute('lastClr') ?? (value === 'window' ? 'ffffff' : '000000'))
      )
    case 'prstClr':
      return plain(presetRgb(value))
    case 'hslClr':
      return plain(
        fromHsl([
          (num(element, 'hue') ?? 0) / 21_600_000,
          (num(element, 'sat') ?? 0) / 100_000,
          (num(element, 'lum') ?? 0) / 100_000
        ])
      )
    case 'scrgbClr': {
      const part = (name: string): number => gamma(clamp((num(element, name) ?? 0) / 100_000))
      return plain([part('r'), part('g'), part('b')])
    }
    case 'schemeClr': {
      if (value === 'phClr') {
        return source.placeholder && depth < 3
          ? resolve(source.placeholder, source, depth + 1)
          : null
      }
      const slot = source.map.get(value) ?? value
      return plain(hexRgb(source.theme.get(slot) ?? ''))
    }
    default:
      return null
  }
}

function resolve(
  element: Element,
  source: ColorSource,
  depth = 0
): { rgb: Rgb; alpha: number } | null {
  const base = baseColor(element, source, depth)
  if (!base) {
    return null
  }
  let { rgb, alpha } = base
  for (const change of kids(element)) {
    const amount = (num(change, 'val') ?? 0) / 100_000
    const hsl = (edit: (value: Rgb) => Rgb): void => {
      const [h, s, l] = edit(toHsl(rgb))
      rgb = fromHsl([h, clamp(s), clamp(l)])
    }
    switch (change.localName) {
      case 'alpha':
        alpha = amount
        break
      case 'lumMod':
        hsl(([h, s, l]) => [h, s, l * amount])
        break
      case 'lumOff':
        hsl(([h, s, l]) => [h, s, l + amount])
        break
      case 'satMod':
        hsl(([h, s, l]) => [h, s * amount, l])
        break
      case 'shade':
        rgb = eachPart(rgb, (part) => gamma(linear(part) * amount))
        break
      case 'tint':
        rgb = eachPart(rgb, (part) => gamma(linear(part) * amount + 1 - amount))
        break
    }
  }
  return { rgb, alpha }
}

const css = ({ rgb, alpha }: { rgb: Rgb; alpha: number }): string => {
  const [r, g, b] = rgb.map((part) => Math.round(clamp(part) * 255))
  return alpha >= 1 ? `rgb(${r} ${g} ${b})` : `rgb(${r} ${g} ${b} / ${clamp(alpha).toFixed(3)})`
}

/** The color a color element names, as CSS; null when it names none. */
export function officeColor(
  element: Element | null | undefined,
  source: ColorSource
): string | null {
  const found = element ? resolve(element, source) : null
  return found ? css(found) : null
}

/** The color inside a fill or color holder such as `solidFill`. */
export const heldColor = (parent: Element | null | undefined, source: ColorSource): string | null =>
  officeColor(colorElement(parent), source)

export function themeColors(theme: Element | null): Map<string, string> {
  const colors = new Map<string, string>()
  for (const slot of kids(kid(theme, 'themeElements', 'clrScheme'))) {
    const color = colorElement(slot)
    const value = color?.getAttribute(color.localName === 'sysClr' ? 'lastClr' : 'val')
    if (value) {
      colors.set(slot.localName, value)
    }
  }
  return colors
}

/** Excel's tint: toward white when positive, toward black when negative. */
export function tintHex(hex: string, tint: number): string | null {
  const rgb = hexRgb(hex)
  if (!rgb) {
    return null
  }
  const [h, s, l] = toHsl(rgb)
  return css({
    rgb: fromHsl([h, s, clamp(tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint)]),
    alpha: 1
  })
}

/** Whether dark text reads on this `rgb(...)` color. */
export function isLightColor(color: string): boolean {
  const [r = 255, g = 255, b = 255] = (color.match(/[\d.]+/g) ?? []).map(Number)
  return (r * 299 + g * 587 + b * 114) / 1000 > 140
}
