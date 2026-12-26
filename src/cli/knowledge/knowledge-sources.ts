// OctoTEK: `knowledge sources` and `knowledge open`: what a chat used, and showing it to the person.
import { kbSourceLine } from '../../shared/octotek/knowledge'
import {
  kbSourcePagesLabel,
  type KbSourceDocument,
  type KnowledgeChatSource
} from '../../shared/octotek/knowledge-sources'
import { inlineUntrusted } from '../../shared/quoted-text-fence'
import { getOptionalNonNegativeIntegerFlag, getRequiredStringFlag } from '../arguments/flags'
import type { CommandHandler } from '../dispatch/dispatch'
import { ask, print } from './knowledge-cli-calls'
import { QUOTED_DOCUMENT_NOTE } from './knowledge-format'

const USE_LABEL: Record<KnowledgeChatSource['use'], string> = {
  source: 'source of an answer',
  opened: 'opened in this turn',
  found: 'only found by a search'
}

function placeOf({ path, title, passages }: KbSourceDocument): string {
  const name = kbSourceLine({ path, title, heading: null, pageFrom: null, pageTo: null })
  const pages = kbSourcePagesLabel(passages)
  return inlineUntrusted(pages ? `${name}, ${pages}` : name, 400)
}

export function formatKnowledgeSources(sources: KnowledgeChatSource[]): string {
  if (sources.length === 0) {
    return 'This chat has not used any documents from Knowledge.'
  }
  return sources
    .map((source, index) =>
      [
        `${index + 1}. ${placeOf(source)}`,
        `   item ${source.itemId} · ${USE_LABEL[source.use]}${source.scope === 'private' ? ' · private library' : ''}`
      ].join('\n')
    )
    .join('\n')
}

export const KNOWLEDGE_SOURCE_HANDLERS: Record<string, CommandHandler> = {
  'knowledge sources': async (ctx) => {
    const response = await ask<KnowledgeChatSource[]>(ctx, 'knowledge.sources')
    print(ctx, response, formatKnowledgeSources, (documents) => ({
      note: QUOTED_DOCUMENT_NOTE,
      documents
    }))
  },
  'knowledge open': async (ctx) => {
    const chunkIndex = getOptionalNonNegativeIntegerFlag(ctx.flags, 'passage')
    const response = await ask<KbSourceDocument>(ctx, 'knowledge.open', {
      itemId: getRequiredStringFlag(ctx.flags, 'item'),
      ...(chunkIndex === undefined ? {} : { chunkIndex })
    })
    print(ctx, response, (document) => `Showing ${placeOf(document)} in the app.`)
  }
}
