import { cn } from '@/lib/class-names'

export type DocumentArtworkKind = 'text' | 'pdf' | 'word' | 'sheet' | 'slides' | 'web' | 'file'

const ACCENT: Record<DocumentArtworkKind, string> = {
  text: 'var(--octotek-doc-text)',
  pdf: 'var(--octotek-doc-pdf)',
  word: 'var(--octotek-doc-word)',
  sheet: 'var(--octotek-doc-sheet)',
  slides: 'var(--octotek-doc-slides)',
  web: 'var(--octotek-doc-web)',
  file: 'var(--octotek-doc-text)'
}

/** Steady numbers from an id, so neighboring cards differ and one file always looks the same. */
function variation(seed: string): (index: number) => number {
  let hash = 2166136261
  for (let i = 0; i < seed.length; i += 1) {
    hash = Math.imul(hash ^ seed.charCodeAt(i), 16777619)
  }
  return (index) => {
    const mixed = Math.imul(hash ^ (index * 374761393), 668265263)
    return ((mixed ^ (mixed >>> 15)) >>> 0) / 4294967296
  }
}

const INK = 'fill-foreground/12'
const FAINT_INK = 'fill-foreground/7'
const SHEET = 'fill-(--octotek-doc-paper) stroke-foreground/12'

type ArtProps = { accent: string; vary: (index: number) => number }

function Page({ accent, vary }: ArtProps): React.JSX.Element {
  return (
    <>
      <rect x="66" y="22" width="108" height="150" rx="5" className={SHEET} />
      <rect x="78" y="36" width={38 + vary(0) * 26} height="6" rx="3" fill={accent} />
      {Array.from({ length: 9 }, (_, i) => {
        const gap = Math.floor(i / 4) * 7
        const last = i % 4 === 3
        const width = last ? 34 + vary(i + 1) * 24 : 74 + vary(i + 1) * 10
        return (
          <rect
            key={i}
            x="78"
            y={53 + i * 9 + gap}
            width={width}
            height="4"
            rx="2"
            className={INK}
          />
        )
      })}
    </>
  )
}

function Sheet({ accent, vary }: ArtProps): React.JSX.Element {
  const columns = [48, 90, 126, 162]
  return (
    <>
      <rect x="40" y="26" width="160" height="150" rx="5" className={SHEET} />
      <path d="M40 31a5 5 0 0 1 5-5h150a5 5 0 0 1 5 5v11H40z" fill={accent} opacity="0.85" />
      {Array.from({ length: 8 }, (_, row) => (
        <g key={row}>
          <rect x="40" y={57 + row * 15} width="160" height="1" className={FAINT_INK} />
          {columns.map((x, column) => (
            <rect
              key={x}
              x={x}
              y={48 + row * 15}
              width={(column === 0 ? 24 : 12) + vary(row * 4 + column) * (column === 0 ? 10 : 16)}
              height="4"
              rx="2"
              className={INK}
            />
          ))}
        </g>
      ))}
      {[84, 120, 156].map((x) => (
        <rect key={x} x={x} y="42" width="1" height="130" className={FAINT_INK} />
      ))}
    </>
  )
}

function Slides({ accent, vary }: ArtProps): React.JSX.Element {
  return (
    <>
      <rect x="52" y="20" width="136" height="80" rx="5" className={SHEET} opacity="0.55" />
      <rect x="42" y="30" width="156" height="92" rx="5" className={SHEET} />
      <rect x="54" y="43" width={44 + vary(0) * 24} height="6" rx="3" fill={accent} />
      {[0, 1, 2, 3].map((i) => (
        <rect
          key={i}
          x="54"
          y={60 + i * 11}
          width={34 + vary(i + 1) * 22}
          height="4"
          rx="2"
          className={INK}
        />
      ))}
      {[0, 1, 2, 3].map((i) => {
        const height = 16 + vary(i + 5) * 34
        return (
          <rect
            key={i}
            x={128 + i * 15}
            y={110 - height}
            width="10"
            height={height}
            rx="2"
            fill={i === 2 ? accent : undefined}
            className={i === 2 ? undefined : INK}
          />
        )
      })}
    </>
  )
}

function WebPage({ accent, vary }: ArtProps): React.JSX.Element {
  return (
    <>
      <rect x="36" y="24" width="168" height="150" rx="6" className={SHEET} />
      {[46, 53, 60].map((cx) => (
        <circle key={cx} cx={cx} cy="33" r="2" className={INK} />
      ))}
      <rect x="36" y="42" width="168" height="1" className={INK} />
      <rect x="48" y="54" width={56 + vary(0) * 26} height="7" rx="3.5" fill={accent} />
      <rect x="48" y="68" width={84 + vary(1) * 30} height="4" rx="2" className={INK} />
      <rect x="48" y="77" width={60 + vary(2) * 30} height="4" rx="2" className={INK} />
      {[48, 98, 148].map((x) => (
        <rect key={x} x={x} y="94" width="44" height="34" rx="4" className={FAINT_INK} />
      ))}
      {[48, 98, 148].map((x, i) => (
        <rect
          key={x}
          x={x}
          y="134"
          width={22 + vary(i + 3) * 18}
          height="4"
          rx="2"
          className={INK}
        />
      ))}
    </>
  )
}

/** A small drawn document that says what kind of file a card holds. Drawn here, never read from the file. */
export function DocumentArtwork({
  kind,
  seed,
  className
}: {
  kind: DocumentArtworkKind
  seed: string
  className?: string
}): React.JSX.Element {
  const Art =
    kind === 'sheet' ? Sheet : kind === 'slides' ? Slides : kind === 'web' ? WebPage : Page
  return (
    <svg
      viewBox="0 0 240 150"
      preserveAspectRatio="xMidYMin slice"
      aria-hidden="true"
      className={cn('absolute inset-0 size-full', className)}
    >
      <Art accent={ACCENT[kind]} vary={variation(seed)} />
    </svg>
  )
}
