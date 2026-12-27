import { kid, kids, num } from '../office-zip'
import { guideValues } from './shape-guides'

export type ShapePath = { d: string; filled: boolean; stroked: boolean }

export const arc = (rx: number, ry: number, x: number, y: number, large = 0, sweep = 1): string =>
  `A${rx} ${ry} 0 ${large} ${sweep} ${x} ${y}`

/** A shape drawn by the file itself, path by path. */
export function customPaths(geometry: Element, w: number, h: number): ShapePath[] {
  return kids(kid(geometry, 'pathLst'), 'path').map((path) => {
    const pw = num(path, 'w') || w * 9525
    const ph = num(path, 'h') || h * 9525
    // Guides count in the shape's own units, points in the path's.
    const guides = guideValues([kid(geometry, 'avLst'), kid(geometry, 'gdLst')], w * 9525, h * 9525)
    const value = (raw: string | null): number => {
      const direct = Number(raw)
      return raw !== null && raw !== '' && Number.isFinite(direct)
        ? direct
        : (guides.get(raw ?? '') ?? 0)
    }
    let at: [number, number] = [0, 0]
    const d = kids(path)
      .map((step) => {
        const points = kids(step, 'pt').map((point): [number, number] => [
          (value(point.getAttribute('x')) / pw) * w,
          (value(point.getAttribute('y')) / ph) * h
        ])
        if (step.localName === 'close') {
          return 'Z'
        }
        if (step.localName === 'arcTo') {
          const rx = (value(step.getAttribute('wR')) / pw) * w
          const ry = (value(step.getAttribute('hR')) / ph) * h
          const start = (value(step.getAttribute('stAng')) / 60_000) * (Math.PI / 180)
          const sweep = (value(step.getAttribute('swAng')) / 60_000) * (Math.PI / 180)
          const turn =
            Math.abs(sweep) >= Math.PI * 2 ? Math.sign(sweep) * (Math.PI * 2 - 0.001) : sweep
          const center = [at[0] - rx * Math.cos(start), at[1] - ry * Math.sin(start)] as const
          at = [center[0] + rx * Math.cos(start + turn), center[1] + ry * Math.sin(start + turn)]
          return arc(rx, ry, at[0], at[1], Math.abs(turn) > Math.PI ? 1 : 0, turn > 0 ? 1 : 0)
        }
        const command = { moveTo: 'M', lnTo: 'L', cubicBezTo: 'C', quadBezTo: 'Q' }[step.localName]
        const last = points.at(-1)
        if (!command || !last) {
          return ''
        }
        at = last
        return `${command}${points.map((point) => point.join(' ')).join(' ')}`
      })
      .join('')
    return {
      d,
      filled: path.getAttribute('fill') !== 'none',
      stroked: path.getAttribute('stroke') !== '0' && path.getAttribute('stroke') !== 'false'
    }
  })
}
