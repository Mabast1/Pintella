import { useEffect, useMemo, useState } from 'react'
import { Info } from 'lucide-react'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type { KnowledgePreviewPassage } from '../knowledge-preview-state'
import { officeErrorCode, type OfficeFileErrorCode } from '../office-zip'
import { citedRows } from './sheet-citations'
import { SheetGrid } from './SheetGrid'
import { MAX_COLUMNS, MAX_ROWS, openCsv, type SheetData, type SheetNotice } from './sheet-model'
import { openSheet, openWorkbook, type SheetRef, type Workbook } from './workbook'

const NOTHING_CITED: ReadonlySet<number> = new Set()

type Opened = { book: Workbook; csv: null } | { book: null; csv: SheetData }

function useNoticeText(): (notice: SheetNotice | 'chart_sheets') => string {
  const t = useTranslate()
  const locale = useIntlLocale()
  return (notice) => {
    switch (notice) {
      case 'rows_cut':
        return t(
          'octotek.knowledge.preview.sheets.rowsCut',
          'Only the first {{limit}} rows are shown. Download the file to see the rest.',
          { limit: MAX_ROWS.toLocaleString(locale) }
        )
      case 'columns_cut':
        return t(
          'octotek.knowledge.preview.sheets.columnsCut',
          'Only the first {{limit}} columns are shown. Download the file to see the rest.',
          { limit: MAX_COLUMNS.toLocaleString(locale) }
        )
      case 'hidden_rows':
        return t(
          'octotek.knowledge.preview.sheets.hiddenRows',
          'Rows hidden in the file aren’t shown.'
        )
      case 'hidden_columns':
        return t(
          'octotek.knowledge.preview.sheets.hiddenColumns',
          'Columns hidden in the file aren’t shown.'
        )
      case 'drawings':
        return t(
          'octotek.knowledge.preview.sheets.drawings',
          'Charts and pictures on this sheet aren’t shown.'
        )
      case 'chart_sheets':
        return t(
          'octotek.knowledge.preview.sheets.chartSheets',
          'Sheets that are only a chart aren’t shown.'
        )
    }
  }
}

export default function SheetsViewer({
  bytes,
  extension,
  passage,
  onError
}: {
  bytes: Uint8Array
  extension: string
  passage: KnowledgePreviewPassage | null
  onError: (code: OfficeFileErrorCode) => void
}): React.JSX.Element {
  const t = useTranslate()
  const noticeText = useNoticeText()
  const [chosen, setChosen] = useState<number | null>(null)
  const opened = useMemo((): Opened | { failed: OfficeFileErrorCode } => {
    try {
      return extension.toLowerCase().replace('.', '') === 'csv'
        ? { book: null, csv: openCsv(bytes) }
        : { book: openWorkbook(bytes), csv: null }
    } catch (error) {
      return { failed: officeErrorCode(error) }
    }
  }, [bytes, extension])
  const book = 'failed' in opened ? null : opened.book
  const citedPage = passage?.pageFrom ?? null

  // A new passage takes the reader to its sheet; after that they are free to look around.
  const [followed, setFollowed] = useState(passage)
  if (followed !== passage) {
    setFollowed(passage)
    setChosen(null)
  }

  const tabs = useMemo((): SheetRef[] => {
    const open = book?.sheets.filter(({ hidden, page }) => !hidden || page === citedPage) ?? []
    return open.length > 0 ? open : (book?.sheets ?? [])
  }, [book, citedPage])
  const active =
    tabs.find(({ page }) => page === chosen) ??
    tabs.find(({ page }) => page === citedPage) ??
    tabs[0] ??
    null
  const sheet = useMemo((): SheetData | { failed: OfficeFileErrorCode } | null => {
    if ('failed' in opened) {
      return opened
    }
    if (opened.csv) {
      return opened.csv
    }
    try {
      return active ? openSheet(opened.book, active) : null
    } catch (error) {
      return { failed: officeErrorCode(error) }
    }
  }, [opened, active])

  const failed = sheet && 'failed' in sheet ? sheet.failed : null
  useEffect(() => {
    if (failed) {
      onError(failed)
    }
  }, [failed, onError])

  const data = sheet && !('failed' in sheet) ? sheet : null
  const isCited = !active || citedPage === null || active.page === citedPage
  const cited = useMemo(
    () => (data && isCited ? citedRows(data, passage?.content) : NOTHING_CITED),
    [data, isCited, passage]
  )
  const notices = [
    ...(data?.notices ?? []),
    ...((book?.chartSheets ?? 0) > 0 ? (['chart_sheets'] as const) : [])
  ]
  const grid = data ? (
    data.rows.length > 0 ? (
      <SheetGrid
        key={active?.page ?? 0}
        data={data}
        cited={cited}
        jump={passage}
        label={active?.name ?? t('octotek.knowledge.preview.sheets.table', 'Table')}
      />
    ) : (
      <p className="flex flex-1 items-center justify-center p-6 text-sm text-muted-foreground">
        {t('octotek.knowledge.preview.sheets.empty', 'This sheet has no cells to show.')}
      </p>
    )
  ) : null

  return (
    <div className="flex h-full min-h-0 flex-col">
      {book && active ? (
        <div className="shrink-0 border-b border-border px-4">
          <Tabs value={String(active.page)} onValueChange={(page) => setChosen(Number(page))}>
            <TabsList
              variant="line"
              size="header"
              aria-label={t('octotek.knowledge.preview.sheets.tabs', 'Sheets')}
              className="scrollbar-none w-full justify-start overflow-x-auto group-data-[orientation=horizontal]/tabs:h-9"
            >
              {tabs.map((tab) => (
                <TabsTrigger key={tab.page} value={String(tab.page)} className="max-w-56">
                  <span className="truncate">{tab.name}</span>
                  {tab.hidden ? (
                    <span className="text-muted-foreground">
                      {t('octotek.knowledge.preview.sheets.hidden', '(hidden)')}
                    </span>
                  ) : null}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </div>
      ) : null}
      {grid}
      {data && notices.length > 0 ? (
        <p className="flex shrink-0 gap-2 border-t border-border bg-muted/40 px-4 py-2 text-xs text-muted-foreground">
          <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          <span>{notices.map(noticeText).join(' ')}</span>
        </p>
      ) : null}
    </div>
  )
}
