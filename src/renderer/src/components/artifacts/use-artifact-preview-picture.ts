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
    const request = { slug, updatedAt, shareUrl }
    // The latest ask still waiting for an answer; cleared once answered or canceled.
    let asking: symbol | null = null
    const cancel = (): void => {
      if (asking) {
        asking = null
        void window.api.orcaProfiles.cancelArtifactPreviewPicture(request).catch(() => {})
      }
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.at(-1)?.isIntersecting) {
          cancel()
          return
        }
        if (asking) {
          return
        }
        const ask = Symbol('ask')
        asking = ask
        void window.api.orcaProfiles
          .artifactPreviewPicture(request)
          .catch(() => null)
          .then((picture) => {
            if (asking !== ask) {
              return
            }
            asking = null
            if (picture) {
              observer.disconnect()
              setLoaded({ key, picture })
            }
          })
      },
      // Not rootMargin: the list scrolls inside the page, and rootMargin stops at its edge.
      { scrollMargin: NEAR_VIEW_MARGIN }
    )
    observer.observe(card)
    return () => {
      cancel()
      observer.disconnect()
    }
  }, [card, expired, key, shareUrl, slug, updatedAt])

  return { cardRef, picture: !expired && loaded?.key === key ? loaded.picture : null }
}
