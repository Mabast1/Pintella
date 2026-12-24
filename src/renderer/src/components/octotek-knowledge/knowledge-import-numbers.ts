// OctoTEK: numbers and dates of imports, written the way the app's language writes them.
import { uiDateTimeFormat, uiNumberFormat } from '@/i18n/ui-intl-formatters'

const COUNT: Intl.NumberFormatOptions = {}
const WHEN: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' }

export const kbCount = (count: number): string => uiNumberFormat(COUNT).format(count)

export const kbImportWhen = (iso: string): string => {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '' : uiDateTimeFormat(WHEN).format(date)
}
