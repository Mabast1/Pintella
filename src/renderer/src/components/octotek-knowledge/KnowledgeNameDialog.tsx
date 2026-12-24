import React, { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogCancel, DialogError } from '@/components/ui/dialog-parts'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import type { KbResult } from '../../../../shared/octotek/knowledge'
import { KB_NAME_MAX_LENGTH } from '../../../../shared/octotek/knowledge-bridge'
import { kbErrorText } from './knowledge-labels'

/** Names a new folder or renames a row; a refusal shows under the field and keeps what was typed. */
export function KnowledgeNameDialog({
  title,
  description,
  label,
  initialName,
  submitLabel,
  onSubmit,
  onClose
}: {
  title: string
  description?: string
  label: string
  initialName: string
  submitLabel: string
  onSubmit: (name: string) => Promise<KbResult<unknown>>
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [name, setName] = useState(initialName)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const trimmed = name.trim()
  const unchanged = trimmed === initialName.trim()
  const errorId = React.useId()
  const submit = async (): Promise<void> => {
    if (saving || trimmed === '' || unchanged) {
      return
    }
    setSaving(true)
    setError(null)
    const result = await onSubmit(trimmed).catch(() => ({
      ok: false as const,
      error: 'server_error'
    }))
    if (result.ok) {
      onClose()
      return
    }
    setSaving(false)
    setError(result.error)
  }
  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent size="confirm" busy={saving}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className={description ? undefined : 'sr-only'}>
            {description ?? label}
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid min-w-0 gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
        >
          <Input
            autoFocus
            value={name}
            aria-label={label}
            placeholder={label}
            maxLength={KB_NAME_MAX_LENGTH}
            autoComplete="off"
            spellCheck={false}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            onFocus={(event) => {
              // A file keeps its ending: only the part before the last dot starts selected.
              const dot = event.target.value.lastIndexOf('.')
              event.target.setSelectionRange(0, dot > 0 ? dot : event.target.value.length)
            }}
            onChange={(event) => {
              setName(event.target.value)
              setError(null)
            }}
          />
          {error ? <DialogError id={errorId}>{kbErrorText(error, t)}</DialogError> : null}
          <DialogFooter>
            <DialogCancel />
            <Button type="submit" size="sm" disabled={saving || trimmed === '' || unchanged}>
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
