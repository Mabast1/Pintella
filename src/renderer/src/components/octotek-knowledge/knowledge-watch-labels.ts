// OctoTEK: plain words for folders that are kept up to date.
import type { Translate } from '@/i18n/use-translate'
import type { KbWatchedFolder } from '../../../../shared/octotek/knowledge-watch'
import { kbErrorText } from './knowledge-labels'
import { kbCount, kbImportWhen } from './knowledge-import-numbers'

export type KbWatchErrorCode =
  | 'watch_already'
  | 'watch_overlaps'
  | 'watch_too_many'
  | 'watch_list_lost'
  | 'file_waiting'
  | 'drive_folder_gone'
  | 'drive_refused'
  | 'drive_not_connected'
  | 'drive_reconnect'
  | 'drive_gateway_off'
  | 'drive_blocked'

export function kbWatchErrorText(code: KbWatchErrorCode, t: Translate): string {
  switch (code) {
    case 'watch_already':
      return t('octotek.knowledge.watch.error.already', 'This folder is already kept up to date.')
    case 'watch_overlaps':
      return t(
        'octotek.knowledge.watch.error.overlaps',
        'This folder is inside, or holds, a folder that is already kept up to date.'
      )
    case 'watch_too_many':
      return t(
        'octotek.knowledge.watch.error.tooMany',
        'This computer keeps 10 folders up to date, which is the most it can. Stop one first.'
      )
    case 'watch_list_lost':
      return t(
        'octotek.knowledge.watch.error.listLost',
        'This computer lost the list of files it added. Move its folder in Knowledge to the Trash yourself, then stop it here once more.'
      )
    case 'file_waiting':
      return t(
        'octotek.knowledge.watch.error.fileWaiting',
        'A file is still being downloaded by the sync app. Check that it is running and online.'
      )
    case 'drive_folder_gone':
      return t(
        'octotek.knowledge.watch.error.driveFolderGone',
        'This Google Drive folder was deleted, or is no longer shared with you.'
      )
    case 'drive_refused':
      return t('octotek.knowledge.watch.error.driveRefused', 'Google Drive refused this request.')
    case 'drive_not_connected':
      return t(
        'octotek.knowledge.watch.error.driveNotConnected',
        'The Google account for this folder is no longer connected. Connect it again, or stop this folder.'
      )
    case 'drive_reconnect':
      return t(
        'octotek.knowledge.watch.error.driveReconnect',
        'Google ended the sign-in. Sign in to Google again to continue.'
      )
    case 'drive_gateway_off':
      return t(
        'octotek.knowledge.watch.error.driveGatewayOff',
        'The Google Drive MCP API is turned off in the Google project of this sign-in.'
      )
    case 'drive_blocked':
      return t(
        'octotek.knowledge.watch.error.driveBlocked',
        'Your Google admin does not allow this. Ask them to allow the Drive MCP server.'
      )
  }
}

const filesText = (count: number, t: Translate): string =>
  t('octotek.knowledge.watch.files', '{{shown}} files', {
    count,
    shown: kbCount(count),
    defaultValue_one: '{{shown}} file'
  })

/** One line on where a folder stands. */
export function kbWatchStateText(folder: KbWatchedFolder, t: Translate): string {
  const files = filesText(folder.files, t)
  switch (folder.state) {
    case 'pending':
      return t('octotek.knowledge.watch.state.pending', 'Waiting for its turn')
    case 'checking':
      return folder.progress
        ? t('octotek.knowledge.watch.state.updating', 'Updating {{done}} of {{total}} files', {
            done: kbCount(folder.progress.done),
            total: kbCount(folder.progress.total)
          })
        : t('octotek.knowledge.watch.state.checking', 'Checking for changes')
    case 'current':
      return folder.lastCheckedAt === null
        ? files
        : t('octotek.knowledge.watch.state.current', '{{files}} · checked {{when}}', {
            files,
            when: kbImportWhen(new Date(folder.lastCheckedAt).toISOString())
          })
    case 'paused':
      return t('octotek.knowledge.watch.state.paused', 'Paused · {{files}}', { files })
    case 'folder_missing':
      return folder.drive
        ? kbWatchErrorText('drive_folder_gone', t)
        : folder.provider === null
          ? t(
              'octotek.knowledge.watch.state.folderAway',
              'The folder is not on this computer right now. Nothing was removed from Knowledge.'
            )
          : t(
              'octotek.knowledge.watch.state.folderMissing',
              'The folder is not on this computer right now. Check that its sync app is running.'
            )
    case 'confirm_removal':
      return t(
        'octotek.knowledge.watch.state.confirmRemoval',
        '{{shown}} files are gone from this folder. Nothing was removed from Knowledge yet.',
        {
          count: folder.removalCount,
          shown: kbCount(folder.removalCount),
          defaultValue_one:
            '{{shown}} file is gone from this folder. Nothing was removed from Knowledge yet.'
        }
      )
    case 'target_gone':
      return t(
        'octotek.knowledge.watch.state.targetGone',
        'Its folder in Knowledge was deleted. Restore it from the Trash, or stop this folder.'
      )
    case 'signed_out':
      return t(
        'octotek.knowledge.watch.state.signedOut',
        'Sign in to the account that added this folder to continue.'
      )
    case 'ending':
      return t('octotek.knowledge.watch.state.ending', 'Moving its files to the Trash')
    case 'error':
      return kbErrorText(folder.error ?? '', t)
  }
}
