/** Notes what went wrong by its code alone: a message could quote a question or a document. */
export function logFailure(where: string, error: unknown): void {
  const text = error instanceof Error ? error.message : String(error)
  const code = /^upstream_\d+(?:_\w+)?|^[a-z_]+$/.exec(text)?.[0]
  console.error('mcp', where, code ?? (error instanceof Error ? error.name : 'unknown'))
}
