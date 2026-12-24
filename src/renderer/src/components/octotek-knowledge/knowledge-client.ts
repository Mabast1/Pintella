// OctoTEK: the Knowledge page's way to the main process; fixtures swap the bridge for canned answers.
import type { KbItem, KbLevel } from '../../../../shared/octotek/knowledge'
import type { KbScope, OctotekKnowledgeApi } from '../../../../shared/octotek/knowledge-bridge'

export function kb(): OctotekKnowledgeApi {
  return window.api.orcaProfiles.octotekKnowledge
}

/** One step of the path shown above the list. */
export type KbCrumb = { id: string; name: string; level: KbLevel | null }

export const crumbOf = (item: KbItem): KbCrumb => ({
  id: item.id,
  name: item.name,
  level: item.level
})

const MAX_DEPTH = 24

/** The folders above an item, top first, as far up as the person may see. */
export async function kbTrailTo(scope: KbScope, item: KbItem): Promise<KbCrumb[]> {
  const trail: KbCrumb[] = []
  let parentId = item.parentId
  while (parentId && trail.length < MAX_DEPTH) {
    const parent = await kb().get(scope, parentId)
    if (!parent.ok) {
      break
    }
    trail.unshift(crumbOf(parent.value))
    parentId = parent.value.parentId
  }
  return trail
}
