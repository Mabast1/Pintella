// Reads and presses for standing instructions, on the bot's own host.
import { useCallback, useEffect, useState } from 'react'
import { callBotRpc, type BotRef } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import type { RpcMethodName } from '../../../../../shared/rpc-contract/rpc-params-catalog.generated'
import type { StandingProposalView } from '../../../../../shared/bots/standing-instruction-proposal'
import type { StandingStepChoice } from '../../../../../shared/bots/standing-instruction-words'
import type { StandingListView } from '../../../../../shared/bots/standing-instruction-view'

export type StandingAnswerResult = { status: string; summary?: string }

/** Null until read, and from a host that has none of this. */
function useHostRead<T>(
  { hostId, id }: BotRef,
  method: RpcMethodName,
  params: { botId: string } | { id: string }
): { value: T | null; failed: boolean; reread: () => void } {
  const key = JSON.stringify(params)
  const [state, setState] = useState<{ key: string; value: T | null; failed: boolean }>({
    key,
    value: null,
    failed: false
  })
  const [asked, setAsked] = useState(0)
  useEffect(() => {
    let current = true
    const read = (): void => {
      void callBotRpc<T>({ hostId }, method, JSON.parse(key)).then(
        (value) => current && setState({ key, value, failed: false }),
        // Keeps what it last showed: a dropped connection is not a removed instruction.
        () =>
          current &&
          setState((before) => ({
            key,
            value: before.key === key ? before.value : null,
            failed: true
          }))
      )
    }
    read()
    const stop = onBotsChanged(read, hostId, { botId: id, kinds: ['lookAround'] })
    return () => {
      current = false
      stop()
    }
  }, [hostId, id, method, key, asked])
  const reread = useCallback(() => setAsked((count) => count + 1), [])
  return state.key === key
    ? { value: state.value, failed: state.failed, reread }
    : { value: null, failed: false, reread }
}

export const useStandingList = (bot: BotRef) =>
  useHostRead<StandingListView>(bot, 'bots.standing.list', { botId: bot.id })

export const useStandingProposal = (bot: BotRef, id: string) =>
  useHostRead<{ view: StandingProposalView | null }>(bot, 'bots.standing.proposal', { id })

export const confirmStanding = (
  bot: BotRef,
  params: { id: string; steps: StandingStepChoice[]; keys: Record<string, string> }
) => callBotRpc<{ instructionId: string }>(bot, 'bots.standing.confirm', params)

export const declineStanding = (bot: BotRef, id: string) =>
  callBotRpc(bot, 'bots.standing.decline', { id })

export const chooseStanding = (bot: BotRef, id: string, steps: StandingStepChoice[]) =>
  callBotRpc(bot, 'bots.standing.choose', { id, steps })

export const setStandingEnabled = (bot: BotRef, id: string, enabled: boolean) =>
  callBotRpc(bot, 'bots.standing.setEnabled', { id, enabled })

export const setAllStandingPaused = (bot: BotRef, paused: boolean) =>
  callBotRpc(bot, 'bots.standing.setAllPaused', { paused })

export const removeStanding = (bot: BotRef, id: string) =>
  callBotRpc(bot, 'bots.standing.remove', { id })

export const tryStandingNow = (bot: BotRef, id: string) =>
  callBotRpc(bot, 'bots.standing.tryNow', { id })

export const answerStanding = (
  bot: BotRef,
  key: string,
  answer: 'do' | 'skip',
  edited: Record<string, string> = {}
) =>
  callBotRpc<{ result: StandingAnswerResult }>(bot, 'bots.standing.answer', { key, answer, edited })
