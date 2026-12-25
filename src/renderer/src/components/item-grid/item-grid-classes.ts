/** Cards fill the width in even columns; the gutter matches the page's other bands. */
export const ITEM_GRID_CLASS =
  'grid items-start grid-cols-[repeat(auto-fill,minmax(min(15rem,100%),1fr))] gap-4 px-(--rail-page-gutter) py-4'

// Why content-visibility: hundreds of cards stay in the page, but only those near the view are laid out and painted.
export const ITEM_CARD_CLASS =
  'group/item-card relative flex min-w-0 scroll-my-4 flex-col overflow-hidden rounded-xl border border-border/70 bg-card text-left text-card-foreground shadow-xs outline-none transition-[border-color,background-color] [contain-intrinsic-size:auto_15rem] [content-visibility:auto] hover:border-foreground/25 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 motion-reduce:transition-none'

export const ITEM_CARD_SELECTED_CLASS =
  'border-foreground/60 ring-1 ring-foreground/60 hover:border-foreground/60'

/** The picture area at the top of a card. */
export const ITEM_CARD_PICTURE_CLASS =
  'relative aspect-16/10 w-full shrink-0 overflow-hidden border-b border-border/60 bg-muted/50'

export const ITEM_GRID_SECTION_LABEL_CLASS = 'text-xs font-medium text-muted-foreground'
