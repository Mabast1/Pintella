import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import type { KbLevel } from '../../../../shared/octotek/knowledge'
import { kbLevelHint, kbLevelLabel } from './knowledge-labels'

const LEVELS: readonly KbLevel[] = ['viewer', 'editor', 'manager']

export function KnowledgeLevelSelect({
  value,
  label,
  disabled,
  onChange
}: {
  value: KbLevel
  label: string
  disabled?: boolean
  onChange: (level: KbLevel) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Select
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        const level = LEVELS.find((candidate) => candidate === next)
        if (level) {
          onChange(level)
        }
      }}
    >
      <SelectTrigger size="sm" aria-label={label} className="w-28 shrink-0">
        <SelectValue>{kbLevelLabel(value, t)}</SelectValue>
      </SelectTrigger>
      <SelectContent align="end">
        {LEVELS.map((level) => (
          <SelectItem key={level} value={level} textValue={kbLevelLabel(level, t)}>
            <span className="flex flex-col">
              <span>{kbLevelLabel(level, t)}</span>
              <span className="text-xs text-muted-foreground">{kbLevelHint(level, t)}</span>
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
