// OctoTEK: the synced look uses theme plugins this computer doesn't have yet; offer each one.
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { requestPluginPreview } from '@/store/plugins/navigation/plugin-preview-request'
import type { PluginMarketplaceHostListing } from '../../../../../../preload/api/plugins/plugin-host-api'
import { lookPluginKeys } from '../../../../../../shared/octotek/look-plugins'

async function findMissing(wanted: readonly string[]): Promise<PluginMarketplaceHostListing[]> {
  if (wanted.length === 0) {
    return []
  }
  const installed = new Set((await window.api.plugins.list()).map((entry) => entry.pluginKey))
  const missing = wanted.filter((key) => !installed.has(key))
  if (missing.length === 0) {
    return []
  }
  const listings = await window.api.plugins.listMarketplacePlugins()
  return missing.flatMap((key) => {
    const listing = listings.find((entry) => entry.pluginKey === key && !entry.blockedByKillList)
    return listing ? [listing] : []
  })
}

function openPluginPage(listing: PluginMarketplaceHostListing): void {
  requestPluginPreview({
    marketplaceSourceId: listing.marketplaceSourceId,
    pluginKey: listing.pluginKey
  })
  const state = useAppStore.getState()
  state.openSettingsTarget({ pane: 'plugins', repoId: null })
  state.openSettingsPage()
}

export function OctotekMissingLookPlugins(): React.JSX.Element | null {
  const t = useTranslate()
  const settings = useAppStoreKey('settings')
  const wanted = settings ? lookPluginKeys(settings).join('\n') : ''
  const [missing, setMissing] = useState<PluginMarketplaceHostListing[]>([])

  useEffect(() => {
    let live = true
    findMissing(wanted ? wanted.split('\n') : [])
      .then((found) => {
        if (live) {
          setMissing(found)
        }
      })
      .catch(() => {
        if (live) {
          setMissing([])
        }
      })
    return () => {
      live = false
    }
  }, [wanted])

  if (missing.length === 0) {
    return null
  }
  return (
    <div className="space-y-2">
      <p className="text-xs font-medium">
        {t(
          'settings.octotekSync.lookPluginsTitle',
          'Your look uses plugins this computer doesn’t have'
        )}
      </p>
      <ul className="space-y-1">
        {missing.map((listing) => (
          <li key={listing.pluginKey} className="flex flex-wrap items-center gap-2">
            <p className="min-w-0 flex-1 truncate text-sm">{listing.name ?? listing.pluginKey}</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => openPluginPage(listing)}
            >
              {t('settings.octotekSync.getPlugin', 'Get it')}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  )
}
