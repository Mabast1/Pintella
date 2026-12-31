// The provider account as one line of a model's setup card, where the models are listed beside it.
import { ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import type { AgentPickerAccounts } from './AgentPickerAccounts'

export function AgentPickerAccountMenu({
  accounts: { title, label, rows, note, onPick },
  disabled
}: {
  accounts: AgentPickerAccounts
  disabled?: boolean
}): React.JSX.Element {
  return (
    <div className="mb-1 flex min-h-6 items-center justify-between gap-3 text-xs last:mb-0">
      <span className="shrink-0">{title}</span>
      <DropdownMenu>
        <DropdownMenuTrigger asChild disabled={disabled}>
          <Button
            type="button"
            variant="ghost-muted"
            size="xs"
            aria-label={`${title}: ${label}`}
            className="-mr-2 min-w-0 shrink"
          >
            <span className="truncate" title={label}>
              {label}
            </span>
            <ChevronDown aria-hidden className="size-3 shrink-0" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" collisionPadding={8} className="max-w-72 min-w-56">
          <DropdownMenuRadioGroup
            aria-label={title}
            value={rows.find((account) => account.current)?.id ?? ''}
            onValueChange={onPick}
          >
            {rows.map((account) => (
              <DropdownMenuRadioItem
                key={account.id}
                value={account.id}
                disabled={account.disabled}
              >
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate">{account.label}</span>
                  {account.detail ? (
                    <span className="truncate text-xs text-muted-foreground">{account.detail}</span>
                  ) : null}
                </span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          {note ? (
            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
              {note}
            </DropdownMenuLabel>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
