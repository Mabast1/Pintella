// Invented page pictures for the Artifacts fixtures, drawn as SVG.
const page = (background: string, body: string): string =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500" font-family="Helvetica, Arial, sans-serif"><rect width="800" height="500" fill="${background}"/>${body}</svg>`
  )}`

const lines = (x: number, y: number, widths: number[], fill: string, gap = 22): string =>
  widths
    .map(
      (width, i) =>
        `<rect x="${x}" y="${y + i * gap}" width="${width}" height="8" rx="4" fill="${fill}"/>`
    )
    .join('')

const heading = (text: string, x: number, y: number, size: number, fill: string): string =>
  `<text x="${x}" y="${y}" font-size="${size}" font-weight="700" fill="${fill}">${text}</text>`

const markdown = (title: string, section: string): string =>
  page(
    '#ffffff',
    `${heading(title, 90, 92, 36, '#1f1b24')}${lines(90, 124, [560, 600, 420], '#d9d6de')}${heading(section, 90, 232, 24, '#1f1b24')}${[
      0, 1, 2, 3, 4
    ]
      .map(
        (i) =>
          `<circle cx="98" cy="${268 + i * 34}" r="4" fill="#8b7be8"/><rect x="116" y="${264 + i * 34}" width="${360 + ((i * 97) % 180)}" height="8" rx="4" fill="#d9d6de"/>`
      )
      .join('')}`
  )

const PICTURES: Record<string, string> = {
  a1: markdown('Product roadmap 2027', 'First quarter'),
  a2: page(
    '#16121f',
    `${heading('Simple pricing', 278, 96, 36, '#ffffff')}${lines(250, 122, [300], '#4b4358')}${[
      0, 1, 2
    ]
      .map((i) => {
        const x = 70 + i * 230
        const on = i === 1
        return `<rect x="${x}" y="170" width="200" height="270" rx="16" fill="${on ? '#f24e6e' : '#241e30'}"/>${heading(['$19', '$49', '$99'][i], x + 24, 232, 38, '#ffffff')}${lines(x + 24, 262, [120, 148, 104, 132], on ? '#ffb3c1' : '#4b4358', 26)}<rect x="${x + 24}" y="382" width="152" height="34" rx="17" fill="${on ? '#ffffff' : '#3a3249'}"/>`
      })
      .join('')}`
  ),
  a3: markdown('Onboarding checklist', 'Before day one'),
  a5: page(
    '#f5f6fa',
    `${heading('Q4 sales', 48, 72, 30, '#1c2333')}${[0, 1, 2]
      .map(
        (i) =>
          `<rect x="${48 + i * 240}" y="98" width="222" height="88" rx="12" fill="#ffffff"/>${heading(['$1.2M', '+18%', '342'][i], 68 + i * 240, 154, 32, '#1c2333')}`
      )
      .join('')}<rect x="48" y="206" width="702" height="250" rx="12" fill="#ffffff"/>${[
      90, 130, 110, 160, 150, 190, 170, 205
    ]
      .map(
        (height, i) =>
          `<rect x="${84 + i * 82}" y="${436 - height}" width="46" height="${height}" rx="6" fill="${i === 7 ? '#4f6bed' : '#c9d2fa'}"/>`
      )
      .join('')}`
  )
}

/** `a4` has no picture and `a6` has expired, so the drawn document shows for both. */
export function stubArtifactPictures(): void {
  Reflect.set(
    window.api.orcaProfiles,
    'artifactPreviewPicture',
    async ({ slug }: { slug: string }) => PICTURES[slug] ?? null
  )
  Reflect.set(window.api.orcaProfiles, 'cancelArtifactPreviewPicture', async () => {})
}
