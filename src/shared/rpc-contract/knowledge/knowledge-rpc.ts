// OctoTEK: what the CLI and the host both know about knowledge.* calls, without their param schemas.

/** Refusal when a colleague asks while working for someone other than its owner. */
export const KNOWLEDGE_OWNER_ONLY = 'knowledge_owner_only'
/** Refusal for a file path sent from another computer: paths name files on the host. */
export const KNOWLEDGE_HOST_FILES_ONLY = 'host_files_only'
/** Refusal to save over a file that is already there. */
export const KNOWLEDGE_DESTINATION_EXISTS = 'destination_exists'
/** Refusal to list the documents a chat used when the caller is no chat. */
export const KNOWLEDGE_NO_CHAT = 'no_chat'
/** Refusal to show a document when no app window is open here. */
export const KNOWLEDGE_NO_WINDOW = 'no_window'
/** Refusal to show a folder as a document. */
export const KNOWLEDGE_NOT_A_FILE = 'not_a_file'
/** Refusal to show a file that is in the trash. */
export const KNOWLEDGE_IN_TRASH = 'in_trash'
/** Refusal for a passage number the document does not have. */
export const KNOWLEDGE_PASSAGE_NOT_FOUND = 'passage_not_found'
