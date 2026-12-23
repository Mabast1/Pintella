import { createHash } from 'node:crypto'

/** A tool as its server describes it: what the owner confirmed, by its hash. */
export type StandingToolDefinition = {
  name: string
  description: string
  inputSchema: unknown
  /** The server's own word, which only ever lets a tool be read from, never act alone. */
  readOnly: boolean
}

/** Changes when anything the owner's yes rested on does, however the server orders its keys. */
export function toolDefinitionHash(tool: StandingToolDefinition): string {
  const facts = [tool.name, tool.description, tool.inputSchema, tool.readOnly]
  return createHash('sha256').update(JSON.stringify(facts, sortedKeys)).digest('hex')
}

function sortedKeys(_key: string, value: unknown): unknown {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
    : value
}
