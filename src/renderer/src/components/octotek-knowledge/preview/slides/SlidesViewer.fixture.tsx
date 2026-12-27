import { strToU8, zipSync } from 'fflate'
import { defineFixture } from '../../../../component-fixtures/component-fixture'
import type { KnowledgePreviewPassage } from '../knowledge-preview-state'
import SlidesViewer from './SlidesViewer'

const NAMES =
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const rels = (...items: [string, string, string][]): string =>
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items
    .map(
      ([id, type, target]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`
    )
    .join('')}</Relationships>`

const place = (x: number, y: number, w: number, h: number): string =>
  `<a:xfrm><a:off x="${x * 9525}" y="${y * 9525}"/><a:ext cx="${w * 9525}" cy="${h * 9525}"/></a:xfrm>`
const lines = (texts: string[]): string =>
  texts.map((text) => `<a:p><a:r><a:t>${text}</a:t></a:r></a:p>`).join('')
const holder = (type: string, spPr: string, texts: string[]): string =>
  `<p:sp><p:nvSpPr><p:cNvPr id="2" name="${type}"/><p:cNvSpPr/><p:nvPr><p:ph type="${type}"/></p:nvPr></p:nvSpPr><p:spPr>${spPr}</p:spPr><p:txBody><a:bodyPr/>${lines(texts)}</p:txBody></p:sp>`
const step = (at: number, text: string): string =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${at + 10}" name="Step"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${place(80 + at * 260, 250, 280, 150)}<a:prstGeom prst="${at === 0 ? 'homePlate' : 'chevron'}"><a:avLst><a:gd name="adj" fmla="val 30000"/></a:avLst></a:prstGeom><a:solidFill><a:schemeClr val="accent1"><a:lumMod val="${100_000 - at * 18_000}"/></a:schemeClr></a:solidFill></p:spPr><p:txBody><a:bodyPr anchor="ctr"/><a:p><a:pPr algn="ctr"/><a:r><a:rPr sz="2000" b="1"><a:solidFill><a:schemeClr val="bg1"/></a:solidFill></a:rPr><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`
const table = (rows: string[][]): string =>
  `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="Table"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="${80 * 9525}" y="${200 * 9525}"/><a:ext cx="${800 * 9525}" cy="${200 * 9525}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1" bandRow="1"><a:tableStyleId>{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}</a:tableStyleId></a:tblPr><a:tblGrid>${rows[0]
    .map(() => `<a:gridCol w="${Math.round((800 / rows[0].length) * 9525)}"/>`)
    .join('')}</a:tblGrid>${rows
    .map(
      (cells) =>
        `<a:tr h="${50 * 9525}">${cells.map((text) => `<a:tc><a:txBody><a:bodyPr/>${lines([text])}</a:txBody><a:tcPr anchor="ctr"/></a:tc>`).join('')}</a:tr>`
    )
    .join('')}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`
const slide = (tag: string, shapes: string, rest = ''): string =>
  `<p:${tag} ${NAMES}><p:cSld>${rest}<p:spTree><p:nvGrpSpPr/><p:grpSpPr/>${shapes}</p:spTree></p:cSld>${
    tag === 'sldMaster'
      ? '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" hlink="hlink"/><p:txStyles><p:titleStyle><a:lvl1pPr><a:defRPr sz="3600" b="1"><a:solidFill><a:schemeClr val="tx2"/></a:solidFill></a:defRPr></a:lvl1pPr></p:titleStyle><p:bodyStyle><a:lvl1pPr marL="342900" indent="-342900"><a:spcBef><a:spcPts val="900"/></a:spcBef><a:buChar char="•"/><a:defRPr sz="2400"/></a:lvl1pPr></p:bodyStyle></p:txStyles>'
      : ''
  }</p:${tag}>`
const color = (slot: string, hex: string): string =>
  `<a:${slot}><a:srgbClr val="${hex}"/></a:${slot}>`

const SLIDES = [
  [
    holder('title', '', ['Moving to the new warehouse']),
    step(0, 'Pack'),
    step(1, 'Move'),
    step(2, 'Check')
  ].join(''),
  holder('title', '', ['What we agreed']) +
    holder('body', '', [
      'Open the doors on 1 June',
      'Keep the old site until August',
      'Review the costs every month'
    ]),
  holder('title', '', ['Costs by month']) +
    table([
      ['Item', 'May', 'June'],
      ['Rent', '4,200', '4,350'],
      ['Staff', '18,900', '21,250'],
      ['Power', '610', '540']
    ])
]

const NOTES: [string, string, string] = ['r2', 'notesSlide', '../notesSlides/notesSlide1.xml']

const DECK = zipSync(
  Object.fromEntries(
    Object.entries({
      '_rels/.rels': rels(['r1', 'officeDocument', 'ppt/presentation.xml']),
      'ppt/presentation.xml': `<p:presentation ${NAMES}><p:sldIdLst>${SLIDES.map((_, at) => `<p:sldId id="${256 + at}" r:id="s${at + 1}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${960 * 9525}" cy="${540 * 9525}"/></p:presentation>`,
      'ppt/_rels/presentation.xml.rels': rels(
        ...SLIDES.map((_, at): [string, string, string] => [
          `s${at + 1}`,
          'slide',
          `slides/slide${at + 1}.xml`
        ])
      ),
      ...Object.fromEntries(
        SLIDES.flatMap((shapes, at) => [
          [`ppt/slides/slide${at + 1}.xml`, slide('sld', shapes)],
          [
            `ppt/slides/_rels/slide${at + 1}.xml.rels`,
            rels(
              ['r1', 'slideLayout', '../slideLayouts/slideLayout1.xml'],
              ...(at === 1 ? [NOTES] : [])
            )
          ]
        ])
      ),
      'ppt/notesSlides/notesSlide1.xml': slide(
        'notes',
        holder('body', '', ['Thank the site team before going through the dates.'])
      ),
      'ppt/slideLayouts/slideLayout1.xml': slide('sldLayout', ''),
      'ppt/slideLayouts/_rels/slideLayout1.xml.rels': rels([
        'r1',
        'slideMaster',
        '../slideMasters/slideMaster1.xml'
      ]),
      'ppt/slideMasters/slideMaster1.xml': slide(
        'sldMaster',
        `<p:sp><p:nvSpPr><p:cNvPr id="9" name="Band"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${place(0, 0, 960, 14)}<a:prstGeom prst="rect"/><a:solidFill><a:schemeClr val="accent2"/></a:solidFill></p:spPr></p:sp>${holder('title', place(70, 60, 820, 90), ['Title'])}${holder('body', place(70, 180, 820, 300), ['Body'])}`,
        '<p:bg><p:bgPr><a:solidFill><a:schemeClr val="bg1"/></a:solidFill></p:bgPr></p:bg>'
      ),
      'ppt/slideMasters/_rels/slideMaster1.xml.rels': rels(['r1', 'theme', '../theme/theme1.xml']),
      'ppt/theme/theme1.xml': `<a:theme ${NAMES}><a:themeElements><a:clrScheme name="Made up">${color('dk1', '1F2933')}${color('lt1', 'FFFFFF')}${color('dk2', '12355B')}${color('lt2', 'EEF2F6')}${color('accent1', '1F7A8C')}${color('accent2', 'E07A5F')}${color('hlink', '1F5FBF')}</a:clrScheme><a:fontScheme name="Made up"><a:majorFont><a:latin typeface="Calibri"/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/></a:minorFont></a:fontScheme></a:themeElements></a:theme>`
    }).map(([name, xml]) => [name, strToU8(xml)])
  )
)

const CITED: KnowledgePreviewPassage = {
  chunkIndex: 4,
  heading: 'Costs by month',
  pageFrom: 3,
  pageTo: 3,
  content: '| Item | May | June |\n| Staff | 18,900 | 21,250 |'
}

const show = (passage: KnowledgePreviewPassage | null): React.JSX.Element => (
  <div className="h-[820px] border border-border">
    <SlidesViewer bytes={DECK} passage={passage} onError={() => {}} />
  </div>
)

export const deck = defineFixture({ width: 720, render: () => show(null) })
export const citedRow = defineFixture({ width: 720, render: () => show(CITED) })
