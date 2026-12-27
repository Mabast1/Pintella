import { Component, memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { StickyNote } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { focusViewer } from '../focus-viewer'
import type { KnowledgePreviewPassage } from '../knowledge-preview-state'
import { kid, officeErrorCode, type OfficeFileErrorCode } from '../office-zip'
import {
  openDeck,
  openSlide,
  slideNotes,
  type Deck,
  type SlideContext,
  type SlideRef
} from './deck'
import { citedParts, citesSlide } from './slide-citations'
import { cssBackground, slideBackground } from './slide-paint'
import { ShapeTree } from './SlideShapes'
import '../knowledge-preview.css'

const NOTHING_CITED: ReadonlySet<Element> = new Set()

function SlideCanvas({
  context,
  cited
}: {
  context: SlideContext
  cited: ReadonlySet<Element>
}): React.JSX.Element {
  const { deck, slide, layout, master } = context
  const shows = (part: Element | undefined): boolean =>
    !['0', 'false'].includes(part?.getAttribute('showMasterSp') ?? '')
  const backdrops = [
    shows(slide.root) && shows(layout?.root) ? master : null,
    shows(slide.root) ? layout : null
  ]
  const background = useMemo(() => cssBackground(slideBackground(context)), [context])
  return (
    <div
      className="absolute left-0 top-0 origin-top-left overflow-hidden"
      style={{ width: deck.width, height: deck.height, ...background }}
    >
      {backdrops.map((part) =>
        part ? (
          <ShapeTree
            key={part.name}
            tree={kid(part.root, 'cSld', 'spTree')}
            context={{ ...context, owner: part.name }}
            cited={NOTHING_CITED}
            backdrop
          />
        ) : null
      )}
      <ShapeTree tree={kid(slide.root, 'cSld', 'spTree')} context={context} cited={cited} />
    </div>
  )
}

/** One slide's odd contents must not take the rest of the deck down with it. */
class SlideBoundary extends Component<
  { children: React.ReactNode; fallback: React.ReactNode },
  { failed: boolean }
> {
  state = { failed: false }

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }

  render(): React.ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

const Slide = memo(function Slide({
  deck,
  slide,
  scale,
  passage,
  drawn
}: {
  deck: Deck
  slide: SlideRef
  scale: number
  passage: KnowledgePreviewPassage | null
  drawn: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const opened = useMemo((): { context: SlideContext; notes: string[] } | null => {
    if (!drawn) {
      return null
    }
    try {
      return { context: openSlide(deck, slide), notes: slideNotes(deck, slide) }
    } catch {
      return null
    }
  }, [deck, slide, drawn])
  const cited = useMemo(
    () => (opened ? citedParts(passage, opened.context, deck, slide) : null),
    [opened, passage, deck, slide]
  )
  const isCited = citesSlide(passage, slide.number)
  const label = t('octotek.knowledge.preview.slides.number', 'Slide {{number}} of {{total}}', {
    number: slide.number,
    total: deck.slides.length
  })
  const broken = (
    <p className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-media-paper-muted">
      {t(
        'octotek.knowledge.preview.slides.broken',
        'This slide can’t be shown here. Download the file to see it.'
      )}
    </p>
  )
  return (
    <section
      data-slide={slide.number}
      aria-label={label}
      className="flex scroll-mt-4 flex-col gap-2"
    >
      <div
        data-slide-paper
        className={cn(
          'relative overflow-hidden rounded-sm bg-media-paper shadow-sm ring-1 ring-border',
          isCited && 'ring-2 ring-annotation-highlight'
        )}
        style={{ width: deck.width * scale, height: deck.height * scale }}
      >
        {opened ? (
          <SlideBoundary fallback={broken}>
            <div className="origin-top-left" style={{ transform: `scale(${scale})` }}>
              <SlideCanvas context={opened.context} cited={cited?.parts ?? NOTHING_CITED} />
            </div>
          </SlideBoundary>
        ) : drawn ? (
          broken
        ) : null}
      </div>
      <p className="flex items-center gap-2 text-xs tabular-nums text-muted-foreground">
        <span>{label}</span>
        {slide.hidden ? (
          <span>{t('octotek.knowledge.preview.slides.hidden', 'Hidden in the slide show')}</span>
        ) : null}
      </p>
      {opened && opened.notes.length > 0 ? (
        <div
          data-cited={cited?.notes ? '' : undefined}
          className={cn(
            'flex gap-2 rounded-md px-3 py-2 text-xs leading-relaxed text-muted-foreground',
            cited?.notes ? 'bg-annotation-highlight/15 text-foreground' : 'bg-muted/50'
          )}
        >
          <StickyNote aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          <div className="min-w-0 select-text whitespace-pre-wrap">
            <span className="sr-only">
              {t('octotek.knowledge.preview.slides.notes', 'Speaker notes')}
            </span>
            {opened.notes.join('\n')}
          </div>
        </div>
      ) : null}
    </section>
  )
})

/** Slides near the view are drawn, and stay drawn; the others keep their place. */
function useSlidesInView(
  root: React.RefObject<HTMLDivElement | null>,
  deck: Deck | null
): ReadonlySet<number> {
  const [seen, setSeen] = useState<ReadonlySet<number>>(() => new Set([1]))
  useEffect(() => {
    const scroller = root.current
    if (!scroller || !deck) {
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const near = entries
          .filter((entry) => entry.isIntersecting)
          .map((entry) => Number(entry.target.getAttribute('data-slide')))
        if (near.length > 0) {
          setSeen((before) =>
            near.every((number) => before.has(number)) ? before : new Set([...before, ...near])
          )
        }
      },
      { root: scroller, rootMargin: '800px 0px' }
    )
    for (const section of scroller.querySelectorAll('[data-slide]')) {
      observer.observe(section)
    }
    return () => observer.disconnect()
  }, [root, deck])
  return seen
}

export default function SlidesViewer({
  bytes,
  passage,
  onError
}: {
  bytes: Uint8Array
  passage: KnowledgePreviewPassage | null
  onError: (code: OfficeFileErrorCode) => void
}): React.JSX.Element {
  const rootRef = useRef<HTMLDivElement>(null)
  const [deck, setDeck] = useState<Deck | null>(null)
  const [width, setWidth] = useState(0)
  const seen = useSlidesInView(rootRef, width > 0 ? deck : null)

  useEffect(() => {
    try {
      const opened = openDeck(bytes)
      setDeck(opened)
      return () => opened.dispose()
    } catch (error) {
      setDeck(null)
      onError(officeErrorCode(error))
      return undefined
    }
  }, [bytes, onError])

  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root) {
      return
    }
    const observer = new ResizeObserver(([entry]) => {
      if (entry) {
        setWidth(entry.contentRect.width)
      }
    })
    observer.observe(root)
    return () => observer.disconnect()
  }, [])

  useEffect(() => focusViewer(rootRef.current), [])

  const citedSlide = passage?.pageFrom ?? null
  const ready = deck !== null && width > 0
  useEffect(() => {
    if (!ready || citedSlide === null) {
      return
    }
    const slide = rootRef.current?.querySelector(`[data-slide="${citedSlide}"]`)
    slide?.scrollIntoView({ block: 'start' })
    // The slide draws once it is near; only then are its cited parts there to go to.
    const frame = requestAnimationFrame(() =>
      requestAnimationFrame(() =>
        slide?.querySelector('[data-cited]')?.scrollIntoView({ block: 'nearest' })
      )
    )
    return () => cancelAnimationFrame(frame)
  }, [ready, citedSlide, passage])

  return (
    <div
      ref={rootRef}
      tabIndex={0}
      className="scrollbar-editor h-full min-h-0 overflow-y-auto bg-muted/30 px-5 py-5 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      {ready ? (
        <div className="flex flex-col gap-6">
          {deck.slides.map((slide) => (
            <Slide
              key={slide.part}
              deck={deck}
              slide={slide}
              scale={width / deck.width}
              passage={passage}
              drawn={seen.has(slide.number)}
            />
          ))}
        </div>
      ) : null}
    </div>
  )
}
