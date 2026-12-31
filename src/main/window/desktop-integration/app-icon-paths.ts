import { app } from 'electron'
import type { BuiltInAppIconId } from '../../../shared/app-lifecycle/identity/app-icon'
import classicIcon from '../../../../resources/icon.png?asset'
import classicDevIcon from '../../../../resources/icon-dev.png?asset'
import classicDevMacIcon from '../../../../resources/icon-dev-mac.png?asset'
import watercolorIcon from '../../../../resources/app-icons/orca-watercolor.png?asset'
import watercolorMacIcon from '../../../../resources/app-icons/orca-watercolor-mac.png?asset'
import watercolorMacDockIcon from '../../../../resources/app-icons/orca-watercolor-mac.png?asset&asarUnpack'
import blueIcon from '../../../../resources/app-icons/orca-blue.png?asset'
import classicWinIcon from '../../../../resources/icon-win.png?asset'
import watercolorWinIcon from '../../../../resources/app-icons/orca-watercolor-win.png?asset'
import blueWinIcon from '../../../../resources/app-icons/orca-blue-win.png?asset'
import blueMacDockIcon from '../../../../resources/app-icons/orca-blue.png?asset&asarUnpack'
import octotekClassicIcon from '../../../../resources/app-icons/octotek-classic.png?asset'
import octotekClassicWinIcon from '../../../../resources/app-icons/octotek-classic-win.png?asset'
import octotekClassicMacDockIcon from '../../../../resources/app-icons/octotek-classic.png?asset&asarUnpack'
import octotekPinkIcon from '../../../../resources/app-icons/octotek-pink.png?asset'
import octotekPinkMacIcon from '../../../../resources/app-icons/octotek-pink-mac.png?asset'
import octotekPinkWinIcon from '../../../../resources/app-icons/octotek-pink-win.png?asset'
import octotekPinkMacDockIcon from '../../../../resources/app-icons/octotek-pink-mac.png?asset&asarUnpack'
import octotekIvoryIcon from '../../../../resources/app-icons/octotek-ivory.png?asset'
import octotekIvoryWinIcon from '../../../../resources/app-icons/octotek-ivory-win.png?asset'
import octotekIvoryMacDockIcon from '../../../../resources/app-icons/octotek-ivory.png?asset&asarUnpack'

const isMac = process.platform === 'darwin'

// The -mac variants sit in Apple's 824/1024 icon tile; Windows and Linux keep their larger tiles (#5357).
// Windows: the tile fills the frame like other taskbar icons, without the macOS-style margin.
const isWindows = process.platform === 'win32'
// Without Electron (unit tests, a plain Node backend) there is no `app`; the source icons are right there.
const isPackaged = (app as typeof app | undefined)?.isPackaged === true
export const APP_ICON_PATHS = {
  classic: isPackaged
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
} satisfies Record<BuiltInAppIconId, string>

export const MAC_DOCK_ICON_PATHS = {
  watercolor: watercolorMacDockIcon,
  blue: blueMacDockIcon,
  octotekClassic: octotekClassicMacDockIcon,
  octotekPink: octotekPinkMacDockIcon,
  octotekIvory: octotekIvoryMacDockIcon
} satisfies Record<Exclude<BuiltInAppIconId, 'classic'>, string>
