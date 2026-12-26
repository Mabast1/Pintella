import { useId } from 'react'
import { kid } from '../office-zip'
import type { SlideContext } from './deck'
import type { ShapePath } from './custom-geometry'
import { readStroke, shapeShadow, type Paint } from './slide-paint'

export type Box = { x: number; y: number; w: number; h: number }

/** A shape's fill and line, with nothing written in it. */
export function ShapeOutline({
  paths,
  box,
  fill,
  spPr,
  style,
  context,
  flip
}: {
  paths: ShapePath[]
  box: Box
  fill: Paint | null
  spPr: readonly (Element | null)[]
  style: Element | null
  context: SlideContext
  flip: string | undefined
}): React.JSX.Element | null {
  const id = useId()
  const stroke = readStroke(
    spPr.map((each) => kid(each, 'ln')),
    style,
    context
  )
  if (!fill && !stroke) {
    return null
  }
  const angle = ((fill?.kind === 'gradient' ? (fill.angle ?? 0) : 0) * Math.PI) / 180
  const [dx, dy] = [Math.cos(angle) / 2, Math.sin(angle) / 2]
  const paint =
    fill?.kind === 'color' ? fill.color : fill?.kind === 'gradient' ? `url(#${id}-fill)` : 'none'
  const outline = paths.map((path) => path.d).join('')
  return (
    <svg
      aria-hidden
      className="pointer-events-none absolute inset-0 overflow-visible"
      width={Math.max(1, box.w)}
      height={Math.max(1, box.h)}
      style={{ transform: flip, filter: shapeShadow(spPr, style, context) }}
    >
      <defs>
        {fill?.kind === 'gradient' ? (
          fill.angle === null ? (
            <radialGradient id={`${id}-fill`}>
              {fill.stops.map((stop, at) => (
                <stop key={at} offset={stop.at} stopColor={stop.color} />
              ))}
            </radialGradient>
          ) : (
            <linearGradient
              id={`${id}-fill`}
              x1={0.5 - dx}
              y1={0.5 - dy}
              x2={0.5 + dx}
              y2={0.5 + dy}
            >
              {fill.stops.map((stop, at) => (
                <stop key={at} offset={stop.at} stopColor={stop.color} />
              ))}
            </linearGradient>
          )
        ) : null}
        {fill?.kind === 'picture' ? (
          <clipPath id={`${id}-clip`}>
            <path d={outline} />
          </clipPath>
        ) : null}
        {stroke?.start || stroke?.end
          ? (['arrow', 'dot'] as const).map((end) => (
              <marker
                key={end}
                id={`${id}-${end}`}
                viewBox="0 0 10 10"
                refX={end === 'arrow' ? 8 : 5}
                refY="5"
                markerWidth="4"
                markerHeight="4"
                orient="auto-start-reverse"
              >
                <path
                  d={end === 'arrow' ? 'M0 0L10 5L0 10Z' : 'M0 5A5 5 0 1 1 10 5A5 5 0 1 1 0 5Z'}
                  fill={stroke.color}
                />
              </marker>
            ))
          : null}
      </defs>
      {fill?.kind === 'picture' ? (
        <image
          href={fill.url}
          width={box.w}
          height={box.h}
          opacity={fill.opacity}
          preserveAspectRatio="none"
          clipPath={`url(#${id}-clip)`}
        />
      ) : null}
      {paths.map((path, at) => (
        <path
          key={at}
          d={path.d}
          fill={path.filled ? paint : 'none'}
          fillRule="evenodd"
          stroke={path.stroked ? (stroke?.color ?? 'none') : 'none'}
          strokeWidth={stroke?.width}
          strokeDasharray={stroke?.dash ?? undefined}
          markerStart={stroke?.start ? `url(#${id}-${stroke.start})` : undefined}
          markerEnd={stroke?.end ? `url(#${id}-${stroke.end})` : undefined}
        />
      ))}
    </svg>
  )
}
