// OctoTEK: RPC groups that act with the signed-in owner's account. The host checks that the calling
// chat or worker works for that owner, so the CLI names it on every call.
const OWNER_ONLY_PREFIXES = ['knowledge.', 'meetings.']

export const isOwnerOnlyRpcMethod = (method: string): boolean =>
  OWNER_ONLY_PREFIXES.some((prefix) => method.startsWith(prefix))
