import { findPassage } from './passage-match'

/** Must match the ::highlight() rules in knowledge-preview.css and InertDocumentFrame.tsx. */
export const CITED_HIGHLIGHT = 'knowledge-cited'

/** By kind, not class: a frame's nodes can be of the app's classes or of its own. */
const isText = (node: Node): node is Text => node.nodeType === Node.TEXT_NODE

/** The places of a passage in rendered text, found without touching the elements. */
export function passageRanges(root: Element, content: string, leastCovered?: number): Range[] {
  const document = root.ownerDocument
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, (node) =>
    /^(style|script)$/i.test(node.parentElement?.localName ?? '')
      ? NodeFilter.FILTER_REJECT
      : NodeFilter.FILTER_ACCEPT
  )
  const nodes: { node: Text; start: number }[] = []
  let text = ''
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (isText(node)) {
      nodes.push({ node, start: text.length })
      text += `${node.data}\n`
    }
  }
  const ranges: Range[] = []
  let index = 0
  for (const span of findPassage(text, content, leastCovered)) {
    while (index + 1 < nodes.length && nodes[index + 1].start <= span.start) {
      index += 1
    }
    // One range per text node, so nothing between them is painted.
    for (let at = index; at < nodes.length && nodes[at].start < span.end; at += 1) {
      const { node, start } = nodes[at]
      const range = document.createRange()
      range.setStart(node, Math.max(0, span.start - start))
      range.setEnd(node, Math.min(node.length, span.end - start))
      if (!range.collapsed) {
        ranges.push(range)
      }
    }
  }
  return ranges
}

/** Paints the ranges in the window they belong to; an empty list clears them. */
export function paintCited(view: Window & typeof globalThis, ranges: readonly Range[]): void {
  if (ranges.length === 0) {
    view.CSS.highlights.delete(CITED_HIGHLIGHT)
    return
  }
  const highlight = new view.Highlight()
  for (const range of ranges) {
    highlight.add(range)
  }
  view.CSS.highlights.set(CITED_HIGHLIGHT, highlight)
}

/** Brings a range to the upper part of its scroller, where the eye starts reading. */
export function scrollToRange(scroller: Element, range: Range): void {
  const top = range.getBoundingClientRect().top
  const isPage = scroller === scroller.ownerDocument.scrollingElement
  const from = isPage ? 0 : scroller.getBoundingClientRect().top
  scroller.scrollTop += top - from - scroller.clientHeight * 0.22
}
