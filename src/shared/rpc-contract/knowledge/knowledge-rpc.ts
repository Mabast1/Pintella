// OctoTEK: what the CLI and the host both know about knowledge.* calls, without their param schemas.

/** Refusal when a colleague asks while working for someone other than its owner. */
export const KNOWLEDGE_OWNER_ONLY = 'knowledge_owner_only'
/** Refusal for a file path sent from another computer: paths name files on the host. */
export const KNOWLEDGE_HOST_FILES_ONLY = 'host_files_only'
/** Refusal to save over a file that is already there. */
export const KNOWLEDGE_DESTINATION_EXISTS = 'destination_exists'
