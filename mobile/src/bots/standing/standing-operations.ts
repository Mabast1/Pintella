// The standing instruction RPCs the phone calls, all on its bot allowlist, and the read behind them.
import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'
import * as z from 'zod'
import { StandingInstructionSchema } from '../../../../src/shared/bots/standing-instruction'
import { StandingLogEntrySchema } from '../../../../src/shared/bots/standing-instruction-log-entry'
import { StandingProposalSchema } from '../../../../src/shared/bots/standing-instruction-proposal'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { bindDeferredRpcOperation, defineRpcOperation } from '../../transport/rpc/rpc-operation'
import { rpcResultVariant } from '../../transport/rpc/rpc-operation-result-reader'
import { startHostBotRefresh } from '../core/host-bot-refresh'

export const standingProposalRead = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'bots.standing.proposal',
    method: 'bots.standing.proposal',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant(
      'standing-proposal',
      z.looseObject({
        view: z
          .looseObject({
            proposal: StandingProposalSchema,
            keys: z.array(z.looseObject({ ref: z.string(), host: z.string() })),
            hookId: z.string().optional(),
            paused: z.literal(true).optional()
          })
          .nullable()
      })
    )
  })
)

export const standingListRead = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'bots.standing.list',
    method: 'bots.standing.list',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant(
      'standing-list',
      z.looseObject({
        paused: z.boolean(),
        readable: z.boolean(),
        instructions: z.array(StandingInstructionSchema),
        waiting: z.array(StandingLogEntrySchema),
        news: z.array(StandingLogEntrySchema).optional()
      })
    )
  })
)

export const standingConfirm = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'bots.standing.confirm',
    method: 'bots.standing.confirm',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('standing-confirm', z.unknown())
  })
)

export const standingDecline = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'bots.standing.decline',
    method: 'bots.standing.decline',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('standing-decline', z.unknown())
  })
)

export const standingSetEnabled = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'bots.standing.setEnabled',
    method: 'bots.standing.setEnabled',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('standing-set-enabled', z.unknown())
  })
)

export const standingAnswer = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'bots.standing.answer',
    method: 'bots.standing.answer',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant(
      'standing-answer',
      z.looseObject({
        result: z.looseObject({ status: z.string(), summary: z.string().optional() })
      })
    )
  })
)

/** Reads now and again on the host's notices; a failed read keeps what it last showed. */
export function useStandingRead<T>(
  client: RpcClient | null,
  botId: string,
  read: (client: RpcClient) => Promise<T>
): { value: T | null; failed: boolean; reread: () => void } {
  const [state, setState] = useState<{ value: T | null; failed: boolean }>({
    value: null,
    failed: false
  })
  const latest = useRef(read)
  useEffect(() => {
    latest.current = read
  })
  const again = useRef<() => void>(() => {})
  useEffect(() => {
    if (!client) {
      return
    }
    let current = true
    let landed = false
    const refresh = (): void => {
      void latest.current(client).then(
        (value) => {
          landed = true
          if (current) {
            setState({ value, failed: false })
          }
        },
        () => current && setState(({ value }) => ({ value, failed: true }))
      )
    }
    again.current = refresh
    const stop = startHostBotRefresh({
      client,
      appState: AppState,
      refresh,
      listed: () => landed,
      interest: () => ({ botId, kinds: ['lookAround'] })
    })
    return () => {
      current = false
      stop()
    }
  }, [client, botId])
  const reread = useCallback(() => again.current(), [])
  return { ...state, reread }
}
