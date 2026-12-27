/** Fonts of the same width or look, for computers without Office. */
const FONT_STANDS_IN: Record<string, string> = {
  calibri: 'Carlito, "Segoe UI", "Helvetica Neue"',
  'calibri light': 'Calibri, Carlito, "Segoe UI Light", "Helvetica Neue"',
  aptos: 'Calibri, Carlito, "Segoe UI", "Helvetica Neue"',
  'aptos display': 'Calibri, Carlito, "Segoe UI", "Helvetica Neue"',
  cambria: 'Caladea, Georgia, serif',
  consolas: 'Menlo, monospace',
  'courier new': 'Courier, monospace',
  georgia: 'serif',
  'times new roman': 'Times, serif'
}

export const fontStandsIn = (name: string): string | undefined => FONT_STANDS_IN[name.toLowerCase()]

/** Adds the stand-ins after a CSS font list, by its first name. */
export function withFontStandsIn(list: string): string {
  const first =
    list
      .split(',')[0]
      ?.trim()
      .replace(/^['"]|['"]$/g, '') ?? ''
  const standsIn = fontStandsIn(first)
  return standsIn ? `${list.trim()}, ${standsIn}` : list
}
