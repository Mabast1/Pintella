/** Gives the keyboard to the document once it is drawn, unless the person already moved on. */
export function focusViewer(scroller: HTMLElement | null): void {
  if (!scroller || !document.activeElement?.matches('[data-slot="sheet-content"]')) {
    return
  }
  // The person did not move here themselves, so a focus ring would only frame the document.
  scroller.style.outline = 'none'
  scroller.style.boxShadow = 'none'
  scroller.addEventListener(
    'blur',
    () => {
      scroller.style.outline = ''
      scroller.style.boxShadow = ''
    },
    { once: true }
  )
  scroller.focus({ preventScroll: true })
}
