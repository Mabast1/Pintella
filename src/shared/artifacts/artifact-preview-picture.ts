export const ARTIFACT_PREVIEW_IPC_CHANNELS = [
  'artifacts:previewPicture',
  'artifacts:cancelPreviewPicture'
] as const

/** One artifact's still picture for a grid card; a new `updatedAt` means a new picture. */
export type ArtifactPreviewPictureRequest = {
  slug: string
  updatedAt: string
  shareUrl: string
}

/** A data URL, or null when there is no picture to show. */
export type ArtifactPreviewPicture = string | null
