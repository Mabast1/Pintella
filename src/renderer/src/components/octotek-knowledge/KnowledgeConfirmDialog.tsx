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
import { useTranslate } from '@/i18n/use-translate'
import type { KbResult } from '../../../../shared/octotek/knowledge'
import { kbErrorText } from './knowledge-labels'

/** A yes-or-no question before something that changes access or cannot be undone. */
export function KnowledgeConfirmDialog({
  title,
  description,
  confirmLabel,
  destructive = false,
  children,
  onConfirm,
  onClose
}: {
  title: string
  description: string
  confirmLabel: string
  destructive?: boolean
  children?: React.ReactNode
  onConfirm: () => Promise<KbResult<unknown>>
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const confirm = async (): Promise<void> => {
    setWorking(true)
    setError(null)
    const result = await onConfirm().catch(() => ({ ok: false as const, error: 'server_error' }))
    if (result.ok) {
      onClose()
      return
    }
    setWorking(false)
    setError(result.error)
  }
  return (
    <Dialog open onOpenChange={(open) => !open && !working && onClose()}>
      <DialogContent size="confirm" busy={working} initialFocus="cancel">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="break-words">{description}</DialogDescription>
        </DialogHeader>
        {children}
        {error ? <DialogError>{kbErrorText(error, t)}</DialogError> : null}
        <DialogFooter>
          <DialogCancel />
          <Button
            type="button"
            size="sm"
            variant={destructive ? 'destructive' : 'default'}
            disabled={working}
            onClick={() => void confirm()}
          >
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
