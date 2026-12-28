import { access } from 'node:fs/promises'
import { app, type BrowserWindow } from 'electron'
import classicIcon from '../../../../resources/icon.png?asset'
import classicDevIcon from '../../../../resources/icon-dev.png?asset'
import classicDevMacIcon from '../../../../resources/icon-dev-mac.png?asset'
import classicWinIcon from '../../../../resources/icon-win.png?asset'
import watercolorIcon from '../../../../resources/app-icons/orca-watercolor.png?asset'
import watercolorMacIcon from '../../../../resources/app-icons/orca-watercolor-mac.png?asset'
import watercolorWinIcon from '../../../../resources/app-icons/orca-watercolor-win.png?asset'
import blueIcon from '../../../../resources/app-icons/orca-blue.png?asset'
import blueWinIcon from '../../../../resources/app-icons/orca-blue-win.png?asset'
import octotekClassicIcon from '../../../../resources/app-icons/octotek-classic.png?asset'
import octotekClassicWinIcon from '../../../../resources/app-icons/octotek-classic-win.png?asset'
import octotekPinkIcon from '../../../../resources/app-icons/octotek-pink.png?asset'
import octotekPinkMacIcon from '../../../../resources/app-icons/octotek-pink-mac.png?asset'
import octotekPinkWinIcon from '../../../../resources/app-icons/octotek-pink-win.png?asset'
import octotekIvoryIcon from '../../../../resources/app-icons/octotek-ivory.png?asset'
import octotekIvoryWinIcon from '../../../../resources/app-icons/octotek-ivory-win.png?asset'
import {
  CUSTOM_APP_ICON_ID,
  normalizeAppIconId,
  type BuiltInAppIconId
} from '#shared/app-lifecycle/identity/app-icon'
import { getCustomAppIconPath } from './custom-app-icon'

const isMac = process.platform === 'darwin'

const isWindows = process.platform === 'win32'

// OctoTEK: same table as APP_ICON_PATHS (app-icon-paths.ts), read lazily so importing this stays free of
// electron's app; includes the OctoTEK icons and full-bleed Windows tiles.
function builtinIconPath(iconId: BuiltInAppIconId): string {
  const paths: Record<BuiltInAppIconId, string> = {
    classic: app?.isPackaged
      ? isWindows
        ? classicWinIcon
        : classicIcon
      : isMac
        ? classicDevMacIcon
        : classicDevIcon,
    watercolor: isMac ? watercolorMacIcon : isWindows ? watercolorWinIcon : watercolorIcon,
    blue: isWindows ? blueWinIcon : blueIcon,
    octotekClassic: isWindows ? octotekClassicWinIcon : octotekClassicIcon,
    octotekPink: isMac ? octotekPinkMacIcon : isWindows ? octotekPinkWinIcon : octotekPinkIcon,
    octotekIvory: isWindows ? octotekIvoryWinIcon : octotekIvoryIcon
  }
  return paths[iconId]
}

/** Resolve the window icon path without synchronous fs calls. */
export async function resolveAsyncWindowIconPath(value: unknown): Promise<string> {
  const iconId = normalizeAppIconId(value)
  if (iconId !== CUSTOM_APP_ICON_ID) {
    return builtinIconPath(iconId)
  }
  const customPath = getCustomAppIconPath()
  try {
    await access(customPath)
    return customPath
  } catch {
    return builtinIconPath('classic')
  }
}

/** Apply the configured app icon to a newly created non-macOS window asynchronously. */
export function applyAsyncWindowIcon(window: BrowserWindow, value: unknown): void {
  if (isMac) {
    return
  }
  void resolveAsyncWindowIconPath(value)
    .then((iconPath) => {
      if (!window.isDestroyed()) {
        window.setIcon(iconPath)
      }
    })
    .catch(() => {})
}
