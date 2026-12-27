import { kids } from '../office-zip'

export type GuideValues = ReadonlyMap<string, number>

/** Works out a shape's named measures, which its outline refers to. */
export function guideValues(lists: readonly (Element | null)[], w: number, h: number): GuideValues {
  const s = Math.min(w, h)
  const values = new Map<string, number>([
    ['w', w],
    ['h', h],
    ['l', 0],
    ['t', 0],
    ['r', w],
    ['b', h],
    ['hc', w / 2],
    ['vc', h / 2],
    ['ss', s],
    ['ls', Math.max(w, h)],
    ['cd2', 10_800_000],
    ['cd4', 5_400_000],
    ['cd8', 2_700_000],
    ['3cd4', 16_200_000]
  ])
  for (const part of [2, 3, 4, 5, 6, 8, 10, 12, 16, 32]) {
    values.set(`wd${part}`, w / part)
    values.set(`hd${part}`, h / part)
    values.set(`ssd${part}`, s / part)
  }
  for (const guide of lists.flatMap((list) => kids(list, 'gd'))) {
    const name = guide.getAttribute('name')
    const [operation = '', ...words] = (guide.getAttribute('fmla') ?? '').trim().split(/\s+/)
    if (name) {
      const args = words.map((word) => values.get(word) ?? (Number(word) || 0))
      const value = evaluate(operation, args[0] ?? 0, args[1] ?? 0, args[2] ?? 0)
      values.set(name, Number.isFinite(value) ? value : 0)
    }
  }
  return values
}

const radians = (angle: number): number => (angle / 60_000) * (Math.PI / 180)

function evaluate(operation: string, x: number, y: number, z: number): number {
  switch (operation) {
    case 'val':
      return x
    case '*/':
      return (x * y) / z
    case '+-':
      return x + y - z
    case '+/':
      return (x + y) / z
    case '?:':
      return x > 0 ? y : z
    case 'abs':
      return Math.abs(x)
    case 'sqrt':
      return Math.sqrt(x)
    case 'min':
      return Math.min(x, y)
    case 'max':
      return Math.max(x, y)
    case 'pin':
      return Math.min(z, Math.max(x, y))
    case 'mod':
      return Math.hypot(x, y, z)
    case 'sin':
      return x * Math.sin(radians(y))
    case 'cos':
      return x * Math.cos(radians(y))
    case 'tan':
      return x * Math.tan(radians(y))
    case 'at2':
      return Math.atan2(y, x) * (180 / Math.PI) * 60_000
    case 'cat2':
      return x * Math.cos(Math.atan2(z, y))
    case 'sat2':
      return x * Math.sin(Math.atan2(z, y))
    default:
      return 0
  }
}
