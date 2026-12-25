import type { ComponentProps } from 'react'
import { ITEM_GRID_CLASS } from '@/components/item-grid/item-grid-classes'
import { useTranslate } from '@/i18n/use-translate'
import { ArtifactCard } from './ArtifactCard'
import type { ArtifactListRows } from './ArtifactListRows'

/** The same artifacts and actions as the list rows, as picture cards. */
export function ArtifactCardGrid({
  artifacts,
  deletingSlugs,
  deleteDisabled,
  selectedSlug,
  checkedSlugs,
  selectArtifact,
  toggleChecked,
  deleteArtifact
}: Omit<ComponentProps<typeof ArtifactListRows>, 'scrollElement' | 'hasMore'>): React.JSX.Element {
  const t = useTranslate()
  return (
    <div
      role="list"
      aria-label={t('auto.components.artifacts.ArtifactsPage.title', 'Artifacts')}
      className={ITEM_GRID_CLASS}
    >
      {artifacts.map((item) => (
        <ArtifactCard
          key={item.artifact.slug}
          item={item}
          deleting={deletingSlugs.has(item.artifact.slug)}
          deleteDisabled={deleteDisabled}
          isSelected={selectedSlug === item.artifact.slug}
          checked={checkedSlugs.has(item.artifact.slug)}
          selecting={checkedSlugs.size > 0}
          selectArtifact={selectArtifact}
          toggleChecked={toggleChecked}
          deleteArtifact={deleteArtifact}
        />
      ))}
    </div>
  )
}
