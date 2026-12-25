// Pintella: still pictures for the Artifacts grid. Every argument is checked here.
import { app } from 'electron'
import type { ArtifactPreviewPictureRequest } from '../../../shared/artifacts/artifact-preview-picture'
import {
  artifactPreviewPicture,
  cancelArtifactPreviewPicture
} from '../../artifacts/artifact-preview-pictures'
import type { Store } from '../../persistence/loading-store/store'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'

const MAX_TEXT = 2048
const isText = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= MAX_TEXT

function readRequest(value: unknown): ArtifactPreviewPictureRequest | null {
  if (
    !value ||
    typeof value !== 'object' ||
    !('slug' in value) ||
    !('updatedAt' in value) ||
    !('shareUrl' in value)
  ) {
    return null
  }
  const { slug, updatedAt, shareUrl } = value
  return isText(slug) && isText(updatedAt) && isText(shareUrl)
    ? { slug, updatedAt, shareUrl }
    : null
}

export function registerArtifactPreviewHandlers(
  store: Pick<Store, 'getSettings'>,
  ipc: IpcHandleRegistrar
): void {
  ipc.handle('artifacts:previewPicture', (_event, value: unknown) => {
    const request = readRequest(value)
    return request
      ? artifactPreviewPicture(request, {
          userDataPath: app.getPath('userData'),
          proxy: () => store.getSettings(),
          allowLoopback: !app.isPackaged
        })
      : null
  })
  ipc.handle('artifacts:cancelPreviewPicture', (_event, value: unknown) => {
    const request = readRequest(value)
    if (request) {
      cancelArtifactPreviewPicture(request)
    }
  })
}
