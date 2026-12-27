import type {
  ClaudeUsageDailyPoint,
  ClaudeUsageSummary
} from '../../../../shared/agent-usage/analytics/claude-usage-types'
import type {
  CodexUsageDailyPoint,
  CodexUsageSummary
} from '../../../../shared/agent-usage/analytics/codex-usage-types'
import { getIntlLocale, translate } from '@/i18n/i18n'
import { useIntlLocale, useTranslate, type Translate } from '@/i18n/use-translate'
import { GitHubIcon } from '@/components/icons/GitHubIcon'
import { PRODUCT_REPOSITORY_LABEL } from '../../../../shared/branding/product-brand'
import { formatTokens } from './usage-formatters'

export type ClaudeShareData = {
  provider: 'claude'
  summary: ClaudeUsageSummary
  daily: ClaudeUsageDailyPoint[]
}

export type CodexShareData = {
  provider: 'codex'
  summary: CodexUsageSummary
  daily: CodexUsageDailyPoint[]
}

export function formatCost(value: number | null): string {
  if (value === null) {
    return 'n/a'
  }
  return value < 0.01 ? `$${value.toFixed(4)}` : `$${value.toFixed(2)}`
}

export function formatDateRange(
  range: string,
  intlLocale: string = getIntlLocale(),
  t: Translate = translate
): string {
  const now = new Date()
  const end = now.toLocaleDateString(intlLocale, {
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  })
  if (range === 'all') {
    return t('auto.components.stats.share.card.utils.throughDate', 'Through {{date}}', {
      date: end
    })
  }
  const days = Number.parseInt(range)
  if (Number.isNaN(days)) {
    return end
  }
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1))
  const startStr = start.toLocaleDateString(intlLocale, { month: 'short', day: 'numeric' })
  return `${startStr} – ${end}`
}

// Same labels as the usage panes' range picker, so the card reads like the pane it came from.
export const RANGE_LABELS: Record<string, string> = {
  get '7d'() {
    return translate('auto.components.stats.ClaudeUsagePane.rangeLast7Days', 'Last 7 days')
  },
  get '30d'() {
    return translate('auto.components.stats.ClaudeUsagePane.rangeLast30Days', 'Last 30 days')
  },
  get '90d'() {
    return translate('auto.components.stats.ClaudeUsagePane.rangeLast90Days', 'Last 90 days')
  },
  get all() {
    return translate('auto.components.stats.ClaudeUsagePane.rangeAllTime', 'All time')
  }
}

export function getTotalTokens(
  usage: Omit<ClaudeUsageDailyPoint, 'day'> | Pick<CodexUsageDailyPoint, 'totalTokens'>
): number {
  if ('cacheReadTokens' in usage) {
    return usage.inputTokens + usage.outputTokens + usage.cacheReadTokens + usage.cacheWriteTokens
  }
  return usage.totalTokens
}

export type DailySegment = { key: string; value: number; color: string }

export function getDailySegments(
  entry: ClaudeUsageDailyPoint | CodexUsageDailyPoint
): DailySegment[] {
  // Preserve chart segment order in the bottom-aligned stack.
  if ('cacheReadTokens' in entry) {
    return [
      { key: 'cache-write', value: entry.cacheWriteTokens, color: 'rgba(217, 70, 239, 0.7)' },
      { key: 'cache-read', value: entry.cacheReadTokens, color: 'rgba(251, 191, 36, 0.7)' },
      { key: 'output', value: entry.outputTokens, color: 'rgba(52, 211, 153, 0.8)' },
      { key: 'input', value: entry.inputTokens, color: 'rgba(56, 189, 248, 0.8)' }
    ]
  }
  // Why: Codex input already counts cached input and output already counts reasoning.
  return [
    {
      key: 'input',
      value: Math.max(0, entry.inputTokens - entry.cachedInputTokens),
      color: 'rgba(56, 189, 248, 0.8)'
    },
    {
      key: 'output',
      value: Math.max(0, entry.outputTokens - entry.reasoningOutputTokens),
      color: 'rgba(52, 211, 153, 0.8)'
    },
    { key: 'cached', value: entry.cachedInputTokens, color: 'rgba(251, 191, 36, 0.7)' },
    { key: 'reasoning', value: entry.reasoningOutputTokens, color: 'rgba(217, 70, 239, 0.7)' }
  ]
}

export function getLegendItems(provider: 'claude' | 'codex', t: Translate = translate) {
  if (provider === 'claude') {
    return [
      {
        label: t('auto.components.stats.share.card.utils.c2d7b23d57', 'Input'),
        color: 'rgba(56, 189, 248, 0.8)'
      },
      {
        label: t('auto.components.stats.share.card.utils.33d38e2177', 'Output'),
        color: 'rgba(52, 211, 153, 0.8)'
      },
      {
        label: t('auto.components.stats.share.card.utils.cc28cb965e', 'Cache read'),
        color: 'rgba(251, 191, 36, 0.7)'
      },
      {
        label: t('auto.components.stats.share.card.utils.9d166247ee', 'Cache write'),
        color: 'rgba(217, 70, 239, 0.7)'
      }
    ]
  }
  return [
    {
      label: t('auto.components.stats.share.card.utils.c2d7b23d57', 'Input'),
      color: 'rgba(56, 189, 248, 0.8)'
    },
    {
      label: t('auto.components.stats.share.card.utils.33d38e2177', 'Output'),
      color: 'rgba(52, 211, 153, 0.8)'
    },
    {
      label: t('auto.components.stats.share.card.utils.4ee864629a', 'Cached input'),
      color: 'rgba(251, 191, 36, 0.7)'
    },
    {
      label: t('auto.components.stats.share.card.utils.7080aeaebb', 'Reasoning'),
      color: 'rgba(217, 70, 239, 0.7)'
    }
  ]
}

export function OrcaLogo(): React.JSX.Element {
  return (
    <svg
      width={26}
      height={26}
      viewBox="0 0 770 811"
      xmlns="http://www.w3.org/2000/svg"
      style={{ opacity: 0.9, verticalAlign: 'middle' }}
    >
      <path
        style={{ fill: '#ffffff' }}
        fillRule="evenodd"
        d="M179.241 0.464662C184.075 0.142922 189.813 0.106039 194.685 0.0589053L393.1 0.0698289L483.631 0.0466059C527.732 0.0390918 569.517 -1.33394 612.225 11.3908C645.799 21.5355 676.716 40.1896 701.389 65.1111C758.408 122.692 770.512 198.329 769.822 275.948C769.228 342.205 773.292 396.382 745.654 458.346C734.854 482.739 719.669 504.947 700.85 523.855C637.301 587.294 566.163 586.249 483.945 586.29L367.121 586.311L289.76 586.283C274.968 586.283 260.196 586.277 245.427 586.659C204.717 587.725 208.254 617.966 208.269 648.951L208.341 704.323C208.383 724.433 209.497 746.702 204.846 766.055C197.609 796.166 170.971 809.172 141.979 809.691C129.058 810.77 113.132 809.547 100.624 810.128C45.1206 812.71 0.848961 804.13 0.213679 737.952C0.0879885 724.843 0.0258295 707.547 0.0374422 693.448L0.0449678 617.351L0.0244548 382.687L0.0374422 246.037C0.00875206 222.136 -0.138788 198.301 0.447994 174.575C2.11544 107.19 33.7258 43.9589 97.9078 16.359C125.337 4.56394 149.896 1.48316 179.241 0.464662ZM232.704 161.627C243.928 160.536 272.475 161.312 284.816 161.316L389.972 161.36L494.527 161.336C526.27 161.332 566.566 156.803 592.483 177.388C617.245 197.06 615.749 229.427 615.674 258.022C615.647 270.639 615.661 283.216 615.667 295.812L615.688 338.869C615.688 354.341 616.173 369.094 612.996 384.386C610.558 396.478 605.216 407.797 597.422 417.36C583.111 434.677 566.027 439.335 544.721 441.296C521.236 442.539 494.95 441.965 471.192 441.965H350.132L272.272 441.958C253.878 441.952 235.256 442.648 216.992 440.073C182.332 435.182 161.836 409.067 160.489 374.839C159.465 347.551 159.758 320.387 159.916 293.009C160.064 267.338 158.526 239.961 162.163 214.532C163.645 204.174 169.294 192.18 176.187 184.288C191.537 166.71 210.584 162.983 232.704 161.627ZM292.623 326.207C319.017 324.373 343.037 339.755 348.509 366.233C351.536 380.879 327.825 374.114 320.772 373.127C315.01 372.323 309.206 371.85 303.389 371.711C285.768 371.418 270.541 373.66 253.193 375.632C251.813 375.789 249.584 374.853 248.627 373.944C241.459 367.123 251.406 352.078 255.987 345.919C265.206 334.303 278.051 327.838 292.623 326.207ZM473.972 326.194C486.985 325.457 498.188 327.558 509.179 335.256C519.227 342.565 527.698 353.404 529.993 365.824C530.949 370.983 528.142 375.763 522.547 375.638C516.365 375.498 509.937 374.107 503.762 373.213C497.546 372.346 491.282 371.838 485.004 371.691C473.05 371.606 456.942 372.051 445.125 374.629C418.607 380.412 427.378 358.873 437.317 345.905C445.986 334.585 459.429 327.866 473.972 326.194Z"
      />
    </svg>
  )
}

export function BackgroundGlows(): React.JSX.Element {
  return (
    <>
      <div
        style={{
          position: 'absolute',
          top: '-60%',
          right: '-20%',
          width: 300,
          height: 300,
          background: 'radial-gradient(circle, rgba(20, 71, 230, 0.08) 0%, transparent 70%)',
          pointerEvents: 'none'
        }}
      />
      <div
        style={{
          position: 'absolute',
          bottom: '-40%',
          left: '-10%',
          width: 250,
          height: 250,
          background: 'radial-gradient(circle, rgba(139, 92, 246, 0.05) 0%, transparent 70%)',
          pointerEvents: 'none'
        }}
      />
    </>
  )
}

export function CardFooter(props: {
  summary: { inputTokens: number; outputTokens: number }
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  return (
    <div
      style={{
        display: 'table',
        width: '100%',
        marginTop: 16,
        paddingTop: 12,
        borderTop: '1px solid rgba(255, 255, 255, 0.05)',
        position: 'relative',
        zIndex: 1
      }}
    >
      <div style={{ display: 'table-cell', verticalAlign: 'middle' }}>
        <span style={{ fontSize: 12, color: '#888' }}>
          <strong style={{ color: '#ccc' }}>
            {formatTokens(props.summary.inputTokens, intlLocale)}
          </strong>{' '}
          {t('auto.components.stats.share.card.utils.5d66fdd7c2', 'input')}
        </span>
        <span style={{ fontSize: 12, color: '#888', marginLeft: 16 }}>
          <strong style={{ color: '#ccc' }}>
            {formatTokens(props.summary.outputTokens, intlLocale)}
          </strong>{' '}
          {t('auto.components.stats.share.card.utils.d864fc5f98', 'output')}
        </span>
      </div>
      <div style={{ display: 'table-cell', verticalAlign: 'middle', textAlign: 'right' }}>
        <span style={{ display: 'inline-block', verticalAlign: 'middle' }}>
          <GitHubIcon
            width={13}
            height={13}
            fill="#888"
            style={{ opacity: 0.6, verticalAlign: 'middle' }}
          />
        </span>
        <span
          style={{
            fontSize: 11,
            color: '#888',
            letterSpacing: 0.2,
            verticalAlign: 'middle',
            marginLeft: 5
          }}
        >
          {PRODUCT_REPOSITORY_LABEL}
        </span>
      </div>
    </div>
  )
}
