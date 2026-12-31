import { useTranslate } from '@/i18n/use-translate'
import { useWorkModePolicy } from '@/work-mode/use-work-mode-policy'
import { simpleModeProjectNouns } from '@/work-mode/work-mode-nouns'

/** Names the list for what it shows, however it is grouped. */
export function useSidebarListTitle(threadListOnly: boolean): string {
  const t = useTranslate()
  const { showGit } = useWorkModePolicy()
  if (threadListOnly) {
    return t('threads.title', 'Threads')
  }
  return showGit
    ? t('dashboard.sidebar.workspaces', 'Workspaces')
    : simpleModeProjectNouns(t).plural
}
