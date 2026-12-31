// The provider account over an agent's models: one quiet row, which swaps the models for the accounts.
import { Check, ChevronDown } from 'lucide-react'
import { CommandGroup, CommandItem } from '@/components/ui/command'
import { cn } from '@/lib/class-names'

export type AgentPickerAccount = {
  id: string
  label: string
  detail?: string | null
  current: boolean
  disabled?: boolean
}

export type AgentPickerAccounts = {
  /** The agent whose pane offers them. */
  agent: string
  /** What the choice is called, for screen readers. */
  title: string
  /** The one chosen now, as the closed row shows it. */
  label: string
  rows: readonly AgentPickerAccount[]
  /** What the choice reaches, under the list. */
  note?: string
  onPick: (id: string) => void
}

const valueOf = (account: AgentPickerAccount) => `account:${account.id}`

export function currentAccountRow({ rows }: AgentPickerAccounts): string | undefined {
  const current = rows.find((account) => account.current)
  return current && valueOf(current)
}

export function AgentPickerAccountRow({
  accounts: { title, label },
  open,
  disabled,
  onToggle
}: {
  accounts: AgentPickerAccounts
  open: boolean
  disabled?: boolean
  onToggle: () => void
}): React.JSX.Element {
  return (
    <div className="shrink-0 border-b border-border/60 p-1">
      <button
        type="button"
        aria-label={`${title}: ${label}`}
        aria-expanded={open}
        disabled={disabled}
        className="flex h-7 w-full min-w-0 items-center gap-1.5 rounded-md px-2 text-left text-xs text-muted-foreground outline-none hover:bg-foreground/6 hover:text-foreground focus-visible:bg-foreground/6 focus-visible:text-foreground disabled:pointer-events-none disabled:opacity-50"
        // Search keeps focus, so the arrow keys reach whichever list shows.
        onMouseDown={(event) => event.preventDefault()}
        onKeyDown={(event) => {
          // The list would take Enter as a pick of its highlighted row.
          if (event.key === 'Enter' || event.key === ' ') {
            event.stopPropagation()
          }
        }}
        onClick={onToggle}
      >
        <span className="min-w-0 truncate">{label}</span>
        <ChevronDown
          aria-hidden
          className={cn(
            'size-3 shrink-0 transition-transform motion-reduce:transition-none',
            open && 'rotate-180'
          )}
        />
      </button>
    </div>
  )
}

export function AgentPickerAccountList({
  accounts: { title, rows, note, onPick },
  disabled,
  onPicked
}: {
  accounts: AgentPickerAccounts
  disabled?: boolean
  onPicked: () => void
}): React.JSX.Element {
  return (
    <CommandGroup aria-label={title}>
      {rows.map((account) => (
        <CommandItem
          key={account.id}
          value={valueOf(account)}
          keywords={[account.label]}
          selection="palette"
          className="h-auto! py-1.5! leading-snug"
          disabled={disabled || account.disabled}
          aria-current={account.current || undefined}
          onSelect={() => {
            if (!account.current) {
              onPick(account.id)
            }
            onPicked()
          }}
          onMouseDown={(event) => event.preventDefault()}
        >
          <span className="min-w-0 flex-1">
            <span className="block truncate" title={account.label}>
              {account.label}
            </span>
            {account.detail ? (
              <span className="block truncate text-xs text-muted-foreground">{account.detail}</span>
            ) : null}
          </span>
          <span className="flex size-3.5 shrink-0 items-center justify-center">
            {account.current ? <Check className="size-3.5 text-muted-foreground" /> : null}
          </span>
        </CommandItem>
      ))}
      {note ? <p className="px-2 pt-1 pb-1.5 text-xs text-muted-foreground">{note}</p> : null}
    </CommandGroup>
  )
}
