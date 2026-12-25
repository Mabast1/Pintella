import { useEffect, useState } from 'react'
import type { ArtifactListItem } from '../../../../shared/artifacts/artifacts'

const NEAR_VIEW_MARGIN = '240px'

/** The card's still picture, asked for only once the card comes near the view. */
export function useArtifactPreviewPicture(
  { artifact, shareUrl }: ArtifactListItem,
  expired: boolean
): { cardRef: React.RefCallback<HTMLElement>; picture: string | null } {
  const { slug, updatedAt } = artifact
  const [card, cardRef] = useState<HTMLElement | null>(null)
  const key = `${slug}\n${updatedAt}`
  const [loaded, setLoaded] = useState<{ key: string; picture: string | null } | null>(null)

  useEffect(() => {
    if (!card || expired) {
      return
    }
    let current = true
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) {
          return
        }
        observer.disconnect()
        void window.api.orcaProfiles
          .artifactPreviewPicture({ slug, updatedAt, shareUrl })
          .catch(() => null)
          .then((picture) => {
            if (current) {
              setLoaded({ key, picture })
            }
          })
      },
      { rootMargin: NEAR_VIEW_MARGIN }
    )
    observer.observe(card)
    return () => {
      current = false
      observer.disconnect()
    }
  }, [card, expired, key, shareUrl, slug, updatedAt])

  return { cardRef, picture: !expired && loaded?.key === key ? loaded.picture : null }
}
