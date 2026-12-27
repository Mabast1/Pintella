import { arc } from './custom-geometry'
import type { GuideValues } from './shape-guides'

export function pie(w: number, h: number, from: number, to: number, hole: number | null): string {
  const at = (angle: number, reach = 1): string => {
    const turn = (angle / 60_000) * (Math.PI / 180)
    return `${(w / 2) * (1 + reach * Math.cos(turn))} ${(h / 2) * (1 + reach * Math.sin(turn))}`
  }
  const sweep = (((to - from) % 21_600_000) + 21_600_000) % 21_600_000
  const large = sweep > 10_800_000 ? 1 : 0
  const outer = `A${w / 2} ${h / 2} 0 ${large} 1 ${at(to)}`
  return hole === null
    ? `M${w / 2} ${h / 2}L${at(from)}${outer}Z`
    : `M${at(from)}${outer}L${at(to, hole)}A${(w / 2) * hole} ${(h / 2) * hole} 0 ${large} 0 ${at(from, hole)}Z`
}

/** Shapes that are only lines, so nothing fills them. */
export function openPath(name: string, w: number, h: number, adjust: GuideValues): string | null {
  const bend = (w * (adjust.get('adj1') ?? 50_000)) / 100_000
  const s = Math.min(w, h)
  switch (name) {
    case 'line':
    case 'straightConnector1':
      return `M0 0L${w} ${h}`
    case 'bentConnector2':
      return `M0 0H${w}V${h}`
    case 'bentConnector3':
    case 'bentConnector4':
    case 'bentConnector5':
      return `M0 0H${bend}V${h}H${w}`
    case 'curvedConnector2':
      return `M0 0C${w / 2} 0 ${w} ${h / 2} ${w} ${h}`
    case 'curvedConnector3':
    case 'curvedConnector4':
    case 'curvedConnector5':
      return `M0 0C${bend} 0 ${bend} ${h} ${w} ${h}`
    case 'arc': {
      const whole = pie(w, h, adjust.get('adj1') ?? 16_200_000, adjust.get('adj2') ?? 0, null)
      return whole.replace(/^M[^L]*L/, 'M').replace(/Z$/, '')
    }
    case 'leftBracket':
      return `M${w} 0${arc(w, s * 0.08, 0, s * 0.08, 0, 0)}V${h - s * 0.08}${arc(w, s * 0.08, w, h, 0, 0)}`
    case 'rightBracket':
      return `M0 0${arc(w, s * 0.08, w, s * 0.08)}V${h - s * 0.08}${arc(w, s * 0.08, 0, h)}`
    case 'leftBrace':
      return `M${w} 0Q${w / 2} 0 ${w / 2} ${s * 0.08}V${h / 2 - s * 0.08}Q${w / 2} ${h / 2} 0 ${h / 2}Q${w / 2} ${h / 2} ${w / 2} ${h / 2 + s * 0.08}V${h - s * 0.08}Q${w / 2} ${h} ${w} ${h}`
    case 'rightBrace':
      return `M0 0Q${w / 2} 0 ${w / 2} ${s * 0.08}V${h / 2 - s * 0.08}Q${w / 2} ${h / 2} ${w} ${h / 2}Q${w / 2} ${h / 2} ${w / 2} ${h / 2 + s * 0.08}V${h - s * 0.08}Q${w / 2} ${h} 0 ${h}`
    default:
      return null
  }
}
