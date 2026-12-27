import type { HandlerGroup } from '../dispatch/handler-group-manifest'

export const KNOWLEDGE_HANDLER_GROUP: HandlerGroup = {
  name: 'knowledge',
  keys: [
    'knowledge status',
    'knowledge search',
    'knowledge read',
    'knowledge list',
    'knowledge get',
    'knowledge mkdir',
    'knowledge upload',
    'knowledge download',
    'knowledge sources',
    'knowledge open',
    'knowledge import',
    'knowledge imports',
    'knowledge import-status'
  ],
  load: async () => (await import('./knowledge.js')).KNOWLEDGE_HANDLERS
}
