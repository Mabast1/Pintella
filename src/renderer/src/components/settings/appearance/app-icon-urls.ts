import classicIconUrl from '../../../../../../resources/icon.png?url'
import watercolorIconUrl from '../../../assets/app-icons/orca-watercolor-preview.webp?url'
import blueIconUrl from '../../../assets/app-icons/orca-blue-preview.webp?url'
import octotekClassicIconUrl from '../../../assets/app-icons/octotek-classic-preview.webp?url'
import octotekPinkIconUrl from '../../../assets/app-icons/octotek-pink-preview.webp?url'
import octotekIvoryIconUrl from '../../../assets/app-icons/octotek-ivory-preview.webp?url'
import {
  CUSTOM_APP_ICON_ID,
  DEFAULT_APP_ICON_ID,
  normalizeAppIconId,
  type BuiltInAppIconId
} from '#shared/app-lifecycle/identity/app-icon'

export const APP_ICON_URLS = {
  classic: classicIconUrl,
  watercolor: watercolorIconUrl,
  blue: blueIconUrl,
  octotekClassic: octotekClassicIconUrl,
  octotekPink: octotekPinkIconUrl,
  octotekIvory: octotekIvoryIconUrl
} satisfies Record<BuiltInAppIconId, string>

/** The built-in icon the app shows; a custom icon falls back to Classic, as main does when its file is gone. */
export function getBuiltInAppIconUrl(value: unknown): string {
  const id = normalizeAppIconId(value)
  return APP_ICON_URLS[id === CUSTOM_APP_ICON_ID ? DEFAULT_APP_ICON_ID : id]
}
