// OctoTEK: one row under a turn's final reply naming the Knowledge documents it came from.
import {
  knowledgeSourcesNoteBody,
  knowledgeSourcesNoteOf,
  type KnowledgeChatSource
} from '../../../shared/octotek/knowledge-sources'
import { structuredAgentSessionTurnReply } from '../../../shared/agent-session/requests/structured-agent-session-turn-reply'
import { isQuietBotResult } from '../../../shared/bot-quiet-result'
import type { AgentJournalPlainStatusItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { StructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { readTurnEndedItems } from '../../native-chat/agent-session-wire/structured-agent-session-turn-context'
import { chooseKnowledgeSources, type KnowledgeUsedDocument } from './knowledge-source-choice'
import { pendingKnowledgeUses, takeKnowledgeUses } from './knowledge-source-uses'

type Host = Pick<StructuredAgentSessionHost, 'subscribeTurnCompletions' | 'journalReads'>
type WriteNote = (
  sessionId: string,
  noteId: string,
  body: AgentJournalPlainStatusItem,
  turnItemId: string
) => Promise<void>
type EndedTurn = {
  turnId: string
  used: readonly KnowledgeUsedDocument[]
  written: string | null
  /** The writes of its row, one after another. */
  writes: Promise<void>
}

export function subscribeKnowledgeSourceNotes(host: Host, writeNote: WriteNote): void {
  // A sent message may still join a turn that ended, and the row is then written again in place.
  const waiting = new Map<string, EndedTurn>()
  const write = async (sessionId: string, turn: EndedTurn): Promise<void> => {
    const { items } = await readTurnEndedItems(
      await host.journalReads(sessionId),
      turn.turnId,
      null
    )
    const turnItemId = items.findLast(
      ({ body }) => body.kind === 'turn' && body.turnId === turn.turnId
    )?.itemId
    if (!turnItemId) {
      return
    }
    const { botProse, prose } = structuredAgentSessionTurnReply(items, turnItemId)
    const reply = botProse || prose
    const note = isQuietBotResult(reply) ? null : chooseKnowledgeSources(turn.used, reply)
    const written = note && JSON.stringify(note)
    if (note && written !== turn.written) {
      turn.written = written
      const id = `knowledge-sources:${turn.turnId}`
      await writeNote(sessionId, id, knowledgeSourcesNoteBody(note), turnItemId)
    }
  }
  const ended = (sessionId: string, turnId: string): EndedTurn | null => {
    const earlier = waiting.get(sessionId)
    const turn =
      earlier?.turnId === turnId
        ? earlier
        : { turnId, used: [], written: null, writes: Promise.resolve() }
    turn.used = takeKnowledgeUses(sessionId, turn.used)
    return turn.used.length > 0 ? turn : null
  }
  const settle = (sessionId: string, turn: EndedTurn): void => {
    turn.writes = turn.writes
      .then(() => write(sessionId, turn))
      .catch((error: unknown) =>
        console.warn('[octotek-knowledge] could not write the sources of a reply', error)
      )
  }
  host.subscribeTurnCompletions({
    id: 'octotek-knowledge-sources',
    includeHeld: true,
    onReplyWaits: (sessionId, turnId) => {
      const turn = ended(sessionId, turnId)
      if (turn) {
        waiting.set(sessionId, turn)
        settle(sessionId, turn)
      }
    },
    onClosed: (sessionId) => {
      waiting.delete(sessionId)
      takeKnowledgeUses(sessionId)
    },
    emit: (event) => {
      if (event.type !== 'completion') {
        return
      }
      const { sessionId, turnId, outcome } = event.completion
      const turn = ended(sessionId, turnId)
      waiting.delete(sessionId)
      if (turn && outcome === 'success') {
        settle(sessionId, turn)
      }
    }
  })
}

const RANK = { found: 0, opened: 1, source: 2 } as const

/** Every document this chat used, from the rows under its answers and the turn now running. */
export async function knowledgeSourcesOfChat(
  host: Pick<StructuredAgentSessionHost, 'journalReads'>,
  sessionId: string
): Promise<KnowledgeChatSource[]> {
  const sources = new Map<string, KnowledgeChatSource>()
  const add = (source: KnowledgeChatSource): void => {
    const key = `${source.orgId}:${source.itemId}`
    const known = sources.get(key)
    if (!known || RANK[source.use] >= RANK[known.use]) {
      sources.delete(key)
      sources.set(key, source)
    }
  }
  const reads = await host.journalReads(sessionId)
  const { snapshot } = await reads.operationWindow({
    afterSequence: 0,
    anchorsOnly: true,
    withoutToolOutput: true
  })
  for (const { body } of snapshot.items) {
    const note = knowledgeSourcesNoteOf(body)
    for (const document of note?.documents ?? []) {
      add({ ...document, use: note!.cited ? 'source' : 'found', usedAt: note!.usedAt })
    }
  }
  for (const { opened, passages, ...document } of pendingKnowledgeUses(sessionId)) {
    add({
      ...document,
      use: opened ? 'opened' : 'found',
      passages: passages
        .filter((passage) => !opened || passage.read)
        .map(({ chunkIndex, heading, pageFrom, pageTo }) => ({
          chunkIndex,
          heading,
          pageFrom,
          pageTo
        }))
    })
  }
  return [...sources.values()]
}
