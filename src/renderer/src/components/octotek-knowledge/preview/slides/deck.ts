import {
  kid,
  kids,
  num,
  OfficeFileError,
  openOfficeFile,
  relId,
  type OfficePackage
} from '../office-zip'
import { themeColors, type ColorSource } from '../office-color'

export const EMU_PER_PX = 9525
export const px = (emu: number | null | undefined): number => (emu ?? 0) / EMU_PER_PX

export type SlideRef = { part: string; number: number; hidden: boolean }

export type Deck = {
  pkg: OfficePackage
  width: number
  height: number
  slides: readonly SlideRef[]
  /** A picture in the file as a local address; null for kinds a browser cannot draw. */
  picture: (part: string) => string | null
  dispose: () => void
}

/** One part a slide is drawn from: itself, its layout or its master. */
export type SlidePart = { name: string; root: Element }

export type SlideContext = {
  deck: Deck
  slide: SlidePart
  layout: SlidePart | null
  master: SlidePart | null
  /** The part whose relationships the shapes being drawn use. */
  owner: string
  colors: ColorSource
  fonts: { major: string; minor: string }
  /** The theme's fill, line and background styles. */
  styles: Element | null
  number: number
}

const PICTURE_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  bmp: 'image/bmp',
  webp: 'image/webp'
}

/** Slides in the order the Knowledge service numbers them, which is how sources cite them. */
function slideOrder(pkg: OfficePackage): string[] {
  const numberOf = (name: string): number => Number(/(\d+)\.xml$/.exec(name)?.[1] ?? 0)
  const names = pkg.names
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((a, b) => numberOf(a) - numberOf(b))
  const rels = pkg.rels('ppt/presentation.xml')
  const ordered = kids(kid(pkg.xml('ppt/presentation.xml'), 'sldIdLst'), 'sldId')
    .map((entry) => rels.get(relId(entry) ?? '')?.target ?? '')
    .filter((name) => names.includes(name))
  return ordered.length === names.length ? ordered : names
}

function pictureUrl(pkg: OfficePackage, part: string, type: string): string | null {
  try {
    const data = pkg.bytes(part)
    // Copied so the picture owns a plain buffer of its own size.
    return data ? URL.createObjectURL(new Blob([data.slice()], { type })) : null
  } catch {
    return null
  }
}

export function openDeck(bytes: Uint8Array): Deck {
  const pkg = openOfficeFile(bytes)
  const order = slideOrder(pkg)
  if (order.length === 0) {
    throw new OfficeFileError('unreadable_file')
  }
  const size = kid(pkg.xml('ppt/presentation.xml'), 'sldSz')
  const urls = new Map<string, string | null>()
  return {
    pkg,
    width: px(num(size, 'cx') ?? 12_192_000),
    height: px(num(size, 'cy') ?? 6_858_000),
    slides: order.map((part, index) => ({
      part,
      number: index + 1,
      hidden: /<p:sld\b[^>]*\bshow="(0|false)"/.test(pkg.text(part).slice(0, 4000))
    })),
    picture: (part) => {
      let url = urls.get(part)
      if (url === undefined) {
        const type = PICTURE_TYPES[part.split('.').at(-1)?.toLowerCase() ?? '']
        url = type ? pictureUrl(pkg, part, type) : null
        urls.set(part, url)
      }
      return url
    },
    dispose: () => {
      for (const url of urls.values()) {
        if (url) {
          URL.revokeObjectURL(url)
        }
      }
      urls.clear()
    }
  }
}

function related(pkg: OfficePackage, name: string, type: string): SlidePart | null {
  const target = [...pkg.rels(name).values()].find((rel) => rel.type === type)?.target
  const root = target ? pkg.xml(target) : null
  return target && root ? { name: target, root } : null
}

export function openSlide(deck: Deck, ref: SlideRef): SlideContext {
  const { pkg } = deck
  const root = pkg.xml(ref.part)
  if (!root) {
    throw new OfficeFileError('unreadable_file')
  }
  const slide = { name: ref.part, root }
  const layout = related(pkg, ref.part, 'slideLayout')
  const master = layout ? related(pkg, layout.name, 'slideMaster') : null
  const theme = master ? (related(pkg, master.name, 'theme')?.root ?? null) : null
  const override =
    kid(root, 'clrMapOvr', 'overrideClrMapping') ??
    kid(layout?.root, 'clrMapOvr', 'overrideClrMapping')
  const mapping = override ?? kid(master?.root, 'clrMap')
  const map = new Map(
    mapping
      ? Array.from(mapping.attributes, (entry) => [entry.localName, entry.value] as const)
      : [
          ['bg1', 'lt1'],
          ['tx1', 'dk1'],
          ['bg2', 'lt2'],
          ['tx2', 'dk2']
        ]
  )
  const fontScheme = kid(theme, 'themeElements', 'fontScheme')
  const face = (kind: string): string =>
    kid(fontScheme, kind, 'latin')?.getAttribute('typeface') || 'Calibri'
  return {
    deck,
    slide,
    layout,
    master,
    owner: ref.part,
    colors: { theme: themeColors(theme), map },
    fonts: { major: face('majorFont'), minor: face('minorFont') },
    styles: kid(theme, 'themeElements', 'fmtScheme'),
    number: ref.number
  }
}

const shapes = (part: SlidePart | null): Element[] => kids(kid(part?.root, 'cSld', 'spTree'))

export const placeholderOf = (shape: Element): Element | null => {
  for (const holder of ['nvSpPr', 'nvPicPr', 'nvGraphicFramePr']) {
    const found = kid(shape, holder, 'nvPr', 'ph')
    if (found) {
      return found
    }
  }
  return null
}

const baseType = (type: string | null): string =>
  type === 'ctrTitle' || type === 'title'
    ? 'title'
    : type === 'dt' || type === 'ftr' || type === 'sldNum'
      ? type
      : 'body'

/** The layout and master shapes a slide's shape takes what it leaves out from, nearest first. */
export function inheritedShapes(shape: Element, context: SlideContext): Element[] {
  const own = placeholderOf(shape)
  if (!own) {
    return []
  }
  const index = own.getAttribute('idx')
  const type = own.getAttribute('type')
  const find = (part: SlidePart | null, test: (found: Element) => boolean): Element | null =>
    shapes(part).find((candidate) => {
      const found = placeholderOf(candidate)
      return found !== null && test(found)
    }) ?? null
  const inLayout =
    (index !== null
      ? find(context.layout, (found) => found.getAttribute('idx') === index)
      : null) ??
    find(context.layout, (found) => baseType(found.getAttribute('type')) === baseType(type))
  const masterType = baseType(
    type ?? (inLayout ? (placeholderOf(inLayout)?.getAttribute('type') ?? null) : null)
  )
  const inMaster = find(
    context.master,
    (found) => baseType(found.getAttribute('type')) === masterType
  )
  return [inLayout, inMaster].filter((found) => found !== null)
}

/** Which of the master's text styles a shape's words follow. */
export function textStyleOf(shape: Element, inherited: readonly Element[]): string {
  const types = [shape, ...inherited].map((each) => placeholderOf(each))
  if (!types[0]) {
    return 'otherStyle'
  }
  const type = types.map((found) => found?.getAttribute('type')).find(Boolean) ?? null
  const base = baseType(type)
  return base === 'title' ? 'titleStyle' : base === 'body' ? 'bodyStyle' : 'otherStyle'
}

/** Speaker notes, without the slide number, date and picture of the notes page. */
export function slideNotes(deck: Deck, ref: SlideRef): string[] {
  const notes = related(deck.pkg, ref.part, 'notesSlide')
  return shapes(notes)
    .filter((shape) => shape.localName === 'sp')
    .filter(
      (shape) =>
        !['sldNum', 'sldImg', 'dt', 'ftr', 'hdr'].includes(
          placeholderOf(shape)?.getAttribute('type') ?? ''
        )
    )
    .flatMap((shape) => kids(kid(shape, 'txBody'), 'p').map(paragraphText))
    .filter((line) => line.trim() !== '')
}

export const paragraphText = (paragraph: Element): string =>
  kids(paragraph)
    .map((run) => (run.localName === 'br' ? '\n' : (kid(run, 't')?.textContent ?? '')))
    .join('')
