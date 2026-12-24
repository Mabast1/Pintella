import { sharedLook, sharedMascot, sharedPicturePng } from '../sharing/new-bot-from-share'
import {
  useNewBotHostLooks,
  useNewBotPicture,
  type NewBotPicture
} from '../avatars/use-new-bot-picture'
import type { NewBotDialogProps } from './new-bot-dialog-types'

/** New bot's picture: a shared bot's own, else the proposal's mascot, else one free on the host. */
export function useNewBotDialogStartPicture(
  hostId: Parameters<typeof useNewBotHostLooks>[0],
  fromShare: NewBotDialogProps['fromShare'],
  proposal: NewBotDialogProps['proposal']
): NewBotPicture {
  return useNewBotPicture(
    useNewBotHostLooks(hostId),
    fromShare ? sharedMascot(fromShare.review) : proposal?.mascot,
    fromShare && sharedPicturePng(fromShare.review),
    fromShare && sharedLook(fromShare.review)
  )
}
