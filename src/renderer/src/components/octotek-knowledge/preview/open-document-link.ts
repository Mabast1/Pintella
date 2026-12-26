import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'

/** Opens beside the app: a tab inside it would open unseen, behind the preview. */
export function openDocumentLink(href: string): void {
  openAppHttpLink(href, { destination: 'system' })
}
