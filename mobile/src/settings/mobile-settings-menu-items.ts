import {
  Bell,
  Globe,
  Info,
  LifeBuoy,
  MessageSquare,
  Mic,
  MonitorSmartphone,
  Shield,
  SunMoon,
  Terminal,
  Wrench
} from 'lucide-react-native'
import type { MobileSettingsMenuItem } from './mobile-settings-menu'
import type { Translate } from '../i18n/mobile-i18n'
import { showsExternalLink } from '../../../src/shared/branding/upstream-links'

/** Settings' groups: paired hosts, how the app looks and sounds, its surfaces, then help. */
export function mobileSettingsMenuGroups({
  push,
  openExternal,
  appearanceValue,
  aboutValue,
  t
}: {
  push: (route: string) => void
  openExternal: (url: string) => void
  appearanceValue?: string
  aboutValue?: string
  t: Translate
}): [
  MobileSettingsMenuItem[],
  MobileSettingsMenuItem[],
  MobileSettingsMenuItem[],
  MobileSettingsMenuItem[]
] {
  const [hosts, looks, surfaces, help] = upstreamMenuGroups({
    push,
    openExternal,
    appearanceValue,
    aboutValue,
    t
  })
  // OctoTEK: no links to Orca's own sites.
  return [
    hosts,
    looks,
    surfaces,
    help.filter((item) => !UPSTREAM_ITEMS.has(item.id) || showsExternalLink(PRIVACY_URL))
  ]
}

const PRIVACY_URL = 'https://orca.dev/privacy'
const SUPPORT_URL = 'https://github.com/stablyai/orca/issues'
const UPSTREAM_ITEMS = new Set(['privacyPolicy', 'support'])

function upstreamMenuGroups({
  push,
  openExternal,
  appearanceValue,
  aboutValue,
  t
}: Parameters<typeof mobileSettingsMenuGroups>[0]): [
  MobileSettingsMenuItem[],
  MobileSettingsMenuItem[],
  MobileSettingsMenuItem[],
  MobileSettingsMenuItem[]
] {
  return [
    [
      {
        id: 'hosts',
        label: t('diagnostics.useTroubleshootDiagnostics.hosts', 'Computers'),
        icon: MonitorSmartphone,
        onPress: () => push('/host-settings')
      }
    ],
    [
      {
        id: 'appearance',
        label: t('settings.menuItems.appearance', 'Appearance'),
        icon: SunMoon,
        value: appearanceValue,
        onPress: () => push('/appearance-settings')
      },
      {
        id: 'notifications',
        label: t('settings.menuItems.notifications', 'Notifications'),
        icon: Bell,
        onPress: () => push('/notifications')
      },
      {
        id: 'voice',
        label: t('settings.menuItems.voice', 'Voice'),
        icon: Mic,
        onPress: () => push('/voice-settings')
      }
    ],
    [
      {
        id: 'terminal',
        label: t('settings.menuItems.terminal', 'Terminal'),
        icon: Terminal,
        onPress: () => push('/terminal-settings')
      },
      {
        id: 'nativeChat',
        label: t('settings.menuItems.chat', 'Chat'),
        icon: MessageSquare,
        onPress: () => push('/native-chat-settings')
      },
      {
        id: 'browser',
        label: t('settings.menuItems.browser', 'Browser'),
        icon: Globe,
        onPress: () => push('/browser-settings')
      }
    ],
    [
      {
        id: 'troubleshoot',
        label: t('settings.menuItems.troubleshooting', 'Troubleshooting'),
        icon: Wrench,
        onPress: () => push('/troubleshoot')
      },
      {
        id: 'about',
        label: t('settings.menuItems.about', 'About'),
        icon: Info,
        value: aboutValue,
        onPress: () => push('/about')
      },
      {
        id: 'privacyPolicy',
        label: t('settings.menuScreen.privacyPolicy', 'Privacy policy'),
        icon: Shield,
        external: true,
        onPress: () => openExternal(PRIVACY_URL)
      },
      {
        id: 'support',
        label: t('settings.menuScreen.support', 'Support'),
        icon: LifeBuoy,
        external: true,
        onPress: () => openExternal(SUPPORT_URL)
      }
    ]
  ]
}
